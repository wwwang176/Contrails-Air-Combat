import { Quaternion, Vector3, type BufferGeometry, type Material, type PerspectiveCamera } from 'three'
import type { SceneContext } from '../render/scene'
import type { SceneOverlay } from '../render/hdrFrame'
import type { AircraftSpec } from '../specs/types'
import type { InputState } from '../input/InputState'
import type { GlassHits } from '../render/bulletHoles'
import type { Combatant } from '../world/combatant'
import { buildAircraft } from '../render/geometry/buildAircraft'
import { createPit, type Pit, type PitReadings } from '../render/cockpit/pit'
import { COCKPITS } from '../render/cockpit/planes'
import { indicatedAirspeed } from '../core/airspeed'
import { attitudeFromOrientation, headingFromOrientation } from '../core/attitude'
import { DEG } from '../core/math'
import { PilotHead, type SeatLook } from '../camera/pilotHead'

/**
 * # 座艙視角：載入、坐進去、每幀的鏡頭與第二趟
 *
 * 內裝只給玩家自己的那一架，進場或換飛機時載一次。還沒載好、或這一型沒有內裝，就留在機外。
 */
export interface CockpitView {
  /** 鏡頭這一幀在座艙裡（`place` 寫） */
  readonly active: boolean
  /** 這一幀坐進去的飛機有沒有瞄準具：有的話 HUD 不畫綠色十字 */
  readonly hasSight: boolean
  /** 座艙裡畫了細模型的那一座砲塔是第幾座；沒有是 −1。世界那一趟的三角柱要藏起來 */
  readonly gunTurret: number
  /** 備好這一型的內裝；已經是它就什麼都不做。沒有內裝的機種把手上的放掉 */
  prepare(spec: AircraftSpec, variant?: string): Promise<void>
  /** 坐得進這一架嗎 */
  ready(spec: AircraftSpec): boolean
  /**
   * 鏡頭放到飛行員眼睛的位置、朝瞄準點。`magnification` 是望遠倍率。
   *
   * @param viewBase 寫入不含右鍵轉頭的畫面姿態：下一幀滑鼠照畫面的上下左右移動瞄準點
   */
  place(
    camera: PerspectiveCamera, input: InputState, position: Vector3, orientation: Quaternion,
    magnification: number, viewBase: Quaternion, seconds: number,
  ): void
  /** 鏡頭放到飛行員眼睛的位置、朝機頭，不算坐進去。載入時先畫一次用 */
  seat(camera: PerspectiveCamera, position: Vector3, orientation: Quaternion): void
  /** 這一幀不在座艙裡 */
  leave(input: InputState): void
  /** 更新儀表、操縱裝置與玻璃上的雨水，並記下這一幀的姿態給 `overlay` 畫 */
  update(
    me: Combatant, position: Vector3, orientation: Quaternion, propRotation: number, raining: boolean, seconds: number,
  ): void
  /** 自己機身上的彈孔，機體座標；沒有就給 null */
  showHoles(geometry: BufferGeometry | null, material: Material): void
  /** 自己的玻璃中了哪些彈；沒有就給 null */
  showGlass(hits: GlassHits | null): void
  /** 疊在世界上面的那一趟；固定的一顆函式，交給 `ctx.draw` */
  readonly overlay: SceneOverlay
}

export function createCockpitView(ctx: Pick<SceneContext, 'renderer' | 'camera' | 'lights' | 'hdr'>): CockpitView {
  const head = new PilotHead()
  const look: SeatLook = { right: 0, up: 0, carried: false }
  let pit: Pit | null = null
  /** 手上這一份是哪一型、哪個塗裝；`wanted` 是最近一次要的 */
  let loaded = '', wanted = ''
  let loadedId = ''
  let gunTurret = -1
  let active = false
  const body = new Quaternion(), at = new Vector3(), eye = new Vector3()
  const attitude = { pitch: 0, roll: 0 }
  const readings: PitReadings = {
    ias: 0, altitude: 0, climb: 0, throttle: 0, pitch: 0, bank: 0, heading: 0, turnRate: 0, slip: 0,
    aileron: 0, elevator: 0, rudder: 0,
  }

  function drop(): void {
    pit?.dispose()
    pit = null
    loaded = loadedId = ''
    gunTurret = -1
  }

  async function prepare(spec: AircraftSpec, variant?: string): Promise<void> {
    const key = `${spec.id}#${variant ?? ''}`
    if (wanted === key) return
    wanted = key
    const cfg = COCKPITS[spec.id]
    if (cfg === undefined) { drop(); return }
    let next: Pit
    try {
      next = await createPit(spec.id, cfg, buildAircraft(spec, variant), ctx.lights)
      ctx.renderer.setRenderTarget(ctx.hdr?.target ?? null)
      const compiled = next.compile(ctx.renderer)
      ctx.renderer.setRenderTarget(null)
      await compiled
    } catch (e) {
      // 載不到時留在機外照樣能飛；下一次進場再試
      console.warn(`cockpit ${spec.id}`, e)
      if (wanted === key) { wanted = ''; drop() }
      return
    }
    // 等的時候又換了一架
    if (wanted !== key) { next.dispose(); return }
    drop()
    pit = next
    loaded = key
    loadedId = spec.id
    gunTurret = spec.turrets.findIndex((t) => t.id === cfg.gun)
  }

  return {
    get active() { return active },
    get hasSight() { return COCKPITS[loadedId]?.sight !== undefined },
    get gunTurret() { return gunTurret },
    prepare,
    ready: (spec) => pit !== null && loaded === wanted && loadedId === spec.id,
    place(camera, input, position, orientation, magnification, viewBase, seconds) {
      const [x, y, z] = COCKPITS[loadedId]!.eye
      look.right = input.seatLookRight
      look.up = input.seatLookUp
      input.seatLookRight = input.seatLookUp = 0
      // 搖桿與代飛的瞄準點就是機首，轉頭跟著座艙走；滑鼠瞄準的視線固定在世界裡
      look.carried = input.stickActive || input.playerAi
      head.update(
        orientation, input.aimWorld, input.lookActive ? look : null, input.headTilt,
        active ? seconds : 0, camera.quaternion, viewBase,
      )
      camera.position.set(x, y, z).applyQuaternion(orientation).add(position)
      camera.fov = 2 * Math.atan(Math.tan(input.cockpitFov * DEG / 2) / magnification) / DEG
      camera.updateProjectionMatrix()
      input.seated = true
      active = true
    },
    seat(camera, position, orientation) {
      const [x, y, z] = COCKPITS[loadedId]!.eye
      camera.position.set(x, y, z).applyQuaternion(orientation).add(position)
      camera.quaternion.copy(orientation)
      camera.updateMatrixWorld(true)
    },
    leave(input) {
      active = false
      input.seated = false
      input.seatLookRight = input.seatLookUp = 0
    },
    update(me, position, orientation, propRotation, raining, seconds) {
      if (pit === null) return
      body.copy(orientation)
      at.copy(position)
      const { aircraft } = me
      const { state, diag, surfaces } = aircraft
      attitudeFromOrientation(orientation, attitude)
      const w = state.angularVelocity
      readings.ias = indicatedAirspeed(diag.aero.tas, diag.air.sigma)
      readings.altitude = position.y
      readings.climb = state.velocity.y
      readings.throttle = aircraft.controls.throttle
      readings.pitch = attitude.pitch
      readings.bank = attitude.roll
      readings.heading = headingFromOrientation(orientation)
      // 機體角速度換成繞世界垂直軸的分量
      eye.set(0, 1, 0).applyQuaternion(orientation)
      const upY = eye.y
      eye.set(1, 0, 0).applyQuaternion(orientation)
      readings.turnRate = -w.y * upY - w.x * eye.y
      readings.slip = diag.aero.beta
      readings.aileron = surfaces.aileron
      readings.elevator = surfaces.elevator
      readings.rudder = surfaces.rudder
      pit.update(readings, seconds)
      pit.rain(raining, diag.aero.tas, seconds)
      const gun = me.turretStates[gunTurret]
      if (gun !== undefined) pit.aimGun(gun.aim)
      pit.setPropSpin(propRotation, me.command.throttle > 0.15, me.command.throttle)
    },
    showHoles(geometry, material) { pit?.showHoles(geometry, material) },
    showGlass(hits) { pit?.showGlass(hits) },
    overlay(under, world) {
      if (pit === null) return
      const { camera } = ctx
      // 鏡頭的震動已經套在相機上，座艙跟著晃
      pit.render(
        ctx.renderer, under, world, body, camera.quaternion, eye.copy(camera.position).sub(at), camera.fov, camera.aspect,
      )
    },
  }
}
