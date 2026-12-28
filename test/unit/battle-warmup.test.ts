import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Object3D, PerspectiveCamera, Quaternion, Scene, Texture, Vector3 } from 'three'
import type { SceneContext } from '../../src/render/scene'
import type { HdrFrame } from '../../src/render/hdrFrame'
import type { BattleConfig } from '../../src/battle/setup'
import { warmBattleGraphics } from '../../src/app/battleWarmup'

const texturesFor = vi.hoisted(() => vi.fn())
vi.mock('../../src/render/geometry/buildAircraft', () => ({ liveryTexturesFor: texturesFor }))

const drawEach = vi.hoisted(() => vi.fn())
vi.mock('../../src/render/drawEachOnce', () => ({ drawEachOnce: drawEach }))

beforeEach(() => { texturesFor.mockReset(); drawEach.mockReset() })

function fixture(withHdr = false) {
  const scene = new Scene()
  const camera = new PerspectiveCamera()
  const culled = new Object3D()
  const unculled = new Object3D()
  unculled.frustumCulled = false
  scene.add(culled, unculled)
  const calls: string[] = []
  const readPixels = vi.fn(() => calls.push('read'))
  const target = { name: 'hdr-target' }
  const outputScene = new Scene()
  let current: unknown = null
  const renderer = {
    setRenderTarget: vi.fn((t: unknown) => { current = t }),
    compileAsync: vi.fn(async (s: unknown) => {
      if (s === scene) calls.push(current === target ? 'compile@hdr' : 'compile')
      else if (s === outputScene) calls.push(current === null ? 'compile-output' : 'compile-output@hdr')
      else calls.push('compile-other')
    }),
    initTexture: vi.fn(() => calls.push('texture')),
    getContext: () => ({ RGBA: 6408, UNSIGNED_BYTE: 5121, readPixels }),
  }
  const draw = vi.fn(() => {
    calls.push('draw')
    scene.traverse((o) => expect(o.frustumCulled).toBe(false))
    expect(camera.position.toArray()).toEqual([1, 2, 3])
    expect(camera.matrixWorld.elements[12]).toBe(1)
    // 畫完回到畫布，readPixels 讀的才是畫布
    current = null
  })
  const hdr = withHdr
    ? { target, outputScene, outputCamera: camera } as unknown as HdrFrame
    : null
  const ctx = {
    scene, camera, renderer: renderer as unknown as SceneContext['renderer'], draw, hdr,
  }
  drawEach.mockImplementation(async (_r: unknown, _s: unknown, t: unknown) => { calls.push(t === null ? 'each' : 'each@hdr') })
  const smoke = { compile: vi.fn(async () => { calls.push('smoke') }) }
  return { ctx, renderer, culled, unculled, calls, readPixels, smoke, current: () => current }
}

describe('戰鬥進場 GPU 暖機', () => {
  it('先編譯與預傳增援貼圖，再完整繪製、還原剔除並等待 GPU', async () => {
    const f = fixture()
    const texture = new Texture()
    texturesFor.mockResolvedValue([texture])
    const cfg = {
      beats: [
        { kind: 'reinforce', flight: { members: [{ id: 'p51d' }, { id: 'bf109k4' }] } },
        { kind: 'message' },
        { kind: 'reinforce', flight: { members: [{ id: 'p51d' }] } },
      ],
      liveries: { p51d: 'example' },
    } as unknown as BattleConfig
    const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.7)
    await warmBattleGraphics(f.ctx, cfg, new Vector3(1, 2, 3), orientation, f.smoke)
    expect(texturesFor).toHaveBeenCalledWith(['p51d', 'bf109k4', 'p51d'], cfg.liveries)
    expect(f.renderer.initTexture).toHaveBeenCalledWith(texture)
    expect(f.calls).toEqual(['compile', 'smoke', 'texture', 'draw', 'each', 'read'])
    expect(f.ctx.camera.quaternion.equals(orientation)).toBe(true)
    expect(f.culled.frustumCulled).toBe(true)
    expect(f.unculled.frustumCulled).toBe(false)
    expect(f.readPixels).toHaveBeenCalledWith(0, 0, 1, 1, 6408, 5121, new Uint8Array(4))
  })

  /**
   * 畫面效果開著：場景要在半浮點畫面為目標時編譯（目標決定程式的參數，在畫布上編的程式
   * 第一幀會再編一次）；輸出趟在畫布上編；最後畫一次完整的一幀再讀畫布
   */
  it('畫面效果開著時，場景對著半浮點畫面編譯、輸出趟對著畫布編譯', async () => {
    const f = fixture(true)
    texturesFor.mockResolvedValue([])
    await warmBattleGraphics(f.ctx, {}, new Vector3(1, 2, 3), new Quaternion(), f.smoke)
    expect(f.calls).toEqual(['compile@hdr', 'smoke', 'compile-output', 'draw', 'each@hdr', 'read'])
    expect(f.current()).toBe(null)
  })

  it('編譯尚未完成時，不預傳或繪製；沒有波次也完成暖機', async () => {
    const f = fixture()
    let finish!: () => void
    f.renderer.compileAsync.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    texturesFor.mockResolvedValue([])
    const pending = warmBattleGraphics(f.ctx, {}, new Vector3(1, 2, 3), new Quaternion(), f.smoke)
    expect(texturesFor).not.toHaveBeenCalled()
    expect(f.ctx.draw).not.toHaveBeenCalled()
    finish()
    await pending
    expect(texturesFor).toHaveBeenCalledWith([], undefined)
    expect(f.calls).toEqual(['smoke', 'draw', 'each', 'read'])
  })
})
