import { describe, expect, it, vi } from 'vitest'
import { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { P51D } from '../../src/specs/p51d'
import { createInputState } from '../../src/input/InputState'
import { createCameraBlend } from '../../src/camera/cameraBlend'
import { createCameraShake } from '../../src/camera/cameraShake'
import { DEFAULT_GOD_CAMERA, createGodCameraState } from '../../src/camera/godCamera'
import type { CameraRig } from '../../src/camera/CameraRig'
import {
  createBattleCameraFrameOutput, createBattleCameraFrameScratch,
  updateBattleCameraFrame, type BattleCameraFrameDependencies,
} from '../../src/app/battleCameraFrame'

function fixture() {
  const camera = new PerspectiveCamera(65, 16 / 9, 1, 60000)
  const rig = { update: vi.fn<CameraRig['update']>(), magnification: 1, viewBase: new Quaternion() }
  const deps: BattleCameraFrameDependencies = {
    ctx: { camera }, rig,
    godCam: createGodCameraState(), godTarget: new Vector3(),
    godBlend: createCameraBlend(), cameraShake: createCameraShake(),
    scratch: createBattleCameraFrameScratch(), surfaceAt: () => 0,
  }
  const output = createBattleCameraFrameOutput()
  const input = createInputState()
  const aircraft = new Aircraft(P51D)
  const player = { aircraft, muzzleFlash: new Float32Array(2) }
  const world = { bombDrag: 0, groundAt: () => 0, land: null }
  const terrain = { collisionHeightAt: () => 20 }
  const position = new Vector3(10, 1000, 20)
  const quaternion = new Quaternion()
  function step(bombPoint: Vector3 | null = null, frameSeconds = 1 / 60, worldSeconds = 1 / 60) {
    updateBattleCameraFrame(
      deps, frameSeconds, worldSeconds, input, world, terrain, 1 / 240,
      player, null, position, quaternion, bombPoint, output,
    )
  }
  return { deps, output, input, aircraft, player, rig, world, position, quaternion, step }
}

describe('戰鬥幀的鏡頭', () => {
  it('內插後的姿態直接寫進既有的 HUD 輸出物件', () => {
    const f = fixture()
    const attitude = f.output.attitude
    f.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 6)
    f.step()
    expect(f.output.attitude).toBe(attitude)
    expect(attitude.pitch).toBeCloseTo(Math.PI / 6)
    expect(attitude.roll).toBeCloseTo(0)
    expect(f.output.agl).toBe(980)
    expect(f.output.releaseOk).toBe(false)
    expect(f.output.releaseEnv).toBeNull()
    f.quaternion.identity()
    f.step()
    expect(attitude.pitch).toBeCloseTo(0)
    expect(attitude.roll).toBeCloseTo(0)
  })

  it('重用解出的落點；瞄準器關掉時清掉過期的目標', () => {
    const f = fixture()
    f.input.viewMode = 'bomb'
    const mount = new Vector3(0, -2, 0)
    f.step(mount)
    expect(f.output.bombState).toBe('solved')
    expect(f.output.bombTarget).toBe(f.deps.scratch.bombPoint)
    expect(f.deps.scratch.bombStart.y).toBe(998)
    expect(f.rig.update.mock.calls[0]![9]).toBe(f.output.bombTarget)
    f.input.viewMode = 'third'
    f.step(mount)
    expect(f.output.bombState).toBe('solved')
    expect(f.output.bombTarget).toBeNull()
    f.step()
    expect(f.output.bombState).toBe('off')
    expect(f.output.bombTarget).toBeNull()
  })

  /** 【望遠】按鍵交給相機；自由視角靈敏度照相機的放大倍率縮小，上帝視角不縮 */
  it('望遠：交給相機、自由視角靈敏度除以倍率；上帝視角回到 1', () => {
    const f = fixture()
    f.input.zoom = true
    f.rig.magnification = 2
    f.step()
    expect(f.rig.update.mock.calls[0]![10]).toBe(true)
    expect(f.input.lookScale).toBe(0.5)
    f.input.godView = true
    f.step()
    expect(f.input.lookScale).toBe(1)
  })

  it('任何一挺槍口在亮就算開火，熄了之後自己收掉', () => {
    const f = fixture()
    f.step()
    expect(f.deps.cameraShake.gunfire).toBe(0)
    f.player.muzzleFlash[1] = 0.03
    f.step()
    expect(f.deps.cameraShake.gunfire).toBe(1)
    f.player.muzzleFlash[1] = 0
    for (let i = 0; i < 30; i++) f.step()
    expect(f.deps.cameraShake.gunfire).toBe(0)
  })

  it('模擬暫停時，自由鏡頭照幀時間移動', () => {
    const f = fixture()
    f.deps.godCam.position.set(0, 1000, 0)
    f.input.godView = true
    f.input.godMove.forward = true
    f.deps.cameraShake.sustained = 1
    f.step(new Vector3(), 0.1, 0)
    expect(f.deps.godCam.position.z).toBeLessThan(0)
    expect(f.deps.ctx.camera.position).toEqual(f.deps.godCam.position)
    expect(f.rig.update).not.toHaveBeenCalled()
    expect(f.deps.cameraShake.sustained).toBe(0)
    expect(f.output.bombState).toBe('off')
    expect(f.output.bombTarget).toBeNull()
  })

  /**
   * 【兩種鏡頭各墊各的地面】跟機鏡頭離地只墊幾公尺，要墊在畫出來的浪上；上帝視角墊
   * 20 m，用判定用的平海面 —— 用浪的話停在海上的鏡頭會跟著浪起伏
   */
  it('跟機鏡頭拿畫面上的地面，上帝視角拿判定用的地面', () => {
    const f = fixture()
    f.step()
    expect(f.rig.update.mock.calls[0]![11]).toBe(f.deps.surfaceAt)
    f.world.groundAt = () => 500
    f.deps.godCam.position.set(0, 100, 0)
    f.input.godView = true
    f.step()
    expect(f.deps.godCam.position.y).toBe(500 + DEFAULT_GOD_CAMERA.minHeight)
  })

  /** 【只有自己用搖桿飛的時候跟著滾】代飛、死亡鏡頭、滑鼠瞄準都維持水平 */
  it('鏡頭跟著滾：滑鼠搖桿而且是玩家自己在飛', () => {
    const f = fixture()
    const follow = () => f.rig.update.mock.calls.at(-1)![12]
    f.step()
    expect(follow()).toBe(false)
    f.input.stickActive = true
    f.step()
    expect(follow()).toBe(true)
    f.input.playerAi = true
    f.step()
    expect(follow()).toBe(false)
    f.input.playerAi = false
    f.input.dead = true
    f.step()
    expect(follow()).toBe(false)
  })

  it('瞄準器解不出來時回報無解，不留著上一次的落點', () => {
    const f = fixture()
    f.input.viewMode = 'bomb'
    f.input.bombRelease = true
    f.step()
    expect(f.output.bombState).toBe('solved')
    expect(f.deps.scratch.bombEye).toEqual(f.position)
    f.world.groundAt = () => -1e9
    f.step()
    expect(f.output.bombState).toBe('none')
    expect(f.output.bombTarget).toBeNull()
  })
})

describe('座艙視角', () => {
  it('備好內裝才坐進去；投彈瞄具、陣亡、開場導覽時在機外', () => {
    const f = fixture()
    const cockpit = { ready: vi.fn(() => false), place: vi.fn(), leave: vi.fn() }
    let taken = false
    Object.assign(f.deps, { cockpit, cameraTaken: () => taken })
    const seated = (): boolean => { cockpit.place.mockClear(); f.step(); return cockpit.place.mock.calls.length > 0 }
    f.input.cockpit = true
    expect(seated()).toBe(false)
    cockpit.ready.mockReturnValue(true)
    expect(seated()).toBe(true)
    f.input.viewMode = 'bomb'
    expect(seated()).toBe(false)
    f.input.viewMode = 'third'
    taken = true
    expect(seated()).toBe(false)
    taken = false
    f.input.dead = true
    expect(seated()).toBe(false)
    expect(cockpit.leave).toHaveBeenCalled()
  })
})
