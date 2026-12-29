import { describe, expect, it } from 'vitest'
import { ShaderLib, type MeshBasicMaterial, type WebGLRenderer } from 'three'
import {
  SMOKE_TRAIL_CAPACITY, SMOKE_TRAIL_LIFE, SMOKE_TRAIL_NODES, createSmokeTrails, type SmokeTrails,
} from '../../src/render/smokeTrails'
import { DEBRIS_SMOKE_SECONDS_MAX } from '../../src/render/smoke'

const DT = 1 / 60
/** 一片碎片以 100 m/s 往 +X 飛 `seconds` 秒 */
function fly(p: SmokeTrails, key: number, seconds: number, z = 0): void {
  for (let t = DT; t < seconds; t += DT) {
    p.advance(key, t * 100, 50, z, 1 - t / seconds)
    p.step(DT)
  }
}
const drawn = (p: SmokeTrails): number => p.object.geometry.drawRange.count
/** 畫出來的每一個三角形，三個頂點的 X 差最多多少 */
function longest(p: SmokeTrails): number {
  const index = p.object.geometry.index!, at = p.object.geometry.getAttribute('position')
  let most = 0
  for (let i = 0; i < drawn(p); i += 3) {
    const x = [0, 1, 2].map((k) => at.getX(index.getX(i + k)))
    most = Math.max(most, Math.max(...x) - Math.min(...x))
  }
  return most
}

describe('碎片拖的煙帶', () => {
  it('從頭到尾連成一條，頭端貼著碎片', () => {
    const p = createSmokeTrails(8)
    fly(p, 3, DEBRIS_SMOKE_SECONDS_MAX)
    expect(p.live).toBe(1)
    const at = p.object.geometry.getAttribute('position'), index = p.object.geometry.index!
    let low = Infinity, high = -Infinity
    for (let i = 0; i < drawn(p); i++) {
      low = Math.min(low, at.getX(index.getX(i)))
      high = Math.max(high, at.getX(index.getX(i)))
    }
    expect(low).toBeLessThan(10)
    expect(high).toBeGreaterThan(DEBRIS_SMOKE_SECONDS_MAX * 100 - 10)
    // 沒有跨越整條的面，也就沒有缺口
    expect(longest(p)).toBeLessThan(15)
    expect(drawn(p) / 6).toBeLessThan(SMOKE_TRAIL_NODES)
  })

  it('同一格換了一片新的就另起一條，不會連過去', () => {
    const p = createSmokeTrails(8)
    fly(p, 3, 1)
    fly(p, 3, 1, 500)
    expect(p.live).toBe(2)
    const at = p.object.geometry.getAttribute('position'), index = p.object.geometry.index!
    for (let i = 0; i < drawn(p); i += 3) {
      const z = [0, 1, 2].map((k) => at.getZ(index.getX(i + k)))
      expect(Math.max(...z) - Math.min(...z)).toBeLessThan(100)
    }
  })

  it('停煙之後慢慢散掉，時間到就不畫', () => {
    const p = createSmokeTrails(8)
    fly(p, 0, 1)
    for (let t = 0; t < SMOKE_TRAIL_LIFE * 1.3; t += DT) p.step(DT)
    expect(p.live).toBe(0)
    expect(drawn(p)).toBe(0)
  })

  it('條數滿了蓋掉最舊的；換一場時清乾淨', () => {
    const p = createSmokeTrails(SMOKE_TRAIL_CAPACITY + 5)
    for (let n = 0; n < 4; n++) {
      for (let k = 0; k < SMOKE_TRAIL_CAPACITY + 5; k++) p.advance(k, n, k, 0, 1 - n * 0.1)
      p.step(DT)
    }
    expect(p.live).toBeLessThanOrEqual(SMOKE_TRAIL_CAPACITY)
    p.reset()
    p.step(DT)
    expect(p.live).toBe(0)
    expect(drawn(p)).toBe(0)
  })

  it('著色器的每一段都真的接上了', () => {
    const s = { uniforms: {}, vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader }
    ;(createSmokeTrails(1).object.material as MeshBasicMaterial).onBeforeCompile(s as never, null as unknown as WebGLRenderer)
    for (const word of ['attribute vec4 aShape', 'mvPosition.xyz += side']) expect(s.vertexShader).toContain(word)
    for (const word of ['float trailPuffs', 'diffuseColor.a = cover']) expect(s.fragmentShader).toContain(word)
  })
})
