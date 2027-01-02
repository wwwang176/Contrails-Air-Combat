import { Quaternion, Vector3, type PerspectiveCamera } from 'three'
import { DEG, smoothstep, hypot2 } from '../core/math'
import type { SceneContext } from '../render/scene'
import type { HudFrame } from '../hud/types'
import type { InputState } from '../input/InputState'
import type { Combatant } from '../world/combatant'
import type { Battle } from '../battle/battleState'
import type { AiController } from '../ai/AiController'
import type { CameraShake } from '../camera/cameraShake'
import type { GodCameraState } from '../camera/godCamera'
import type { TouchControls } from '../input/touch'
import type { ArenaState } from '../world/arena'
import { indicatedAirspeed } from '../core/airspeed'
import { headingFromOrientation } from '../core/attitude'
import { hudShakeAngle, hudShakeShiftX, hudShakeShiftY } from '../camera/cameraShake'
import { aircraftName } from '../i18n/names'
import { extendReason } from '../ai/rules'
import { aliveCount } from '../battle/objectiveQueries'
import { playerFlight } from '../battle/battleRuntime'
import type { PlayerController } from '../control/PlayerController'
import { GUN_HEAT_BLINK_HZ, gunHeatLevel, type GunHeat } from '../control/gunHeat'
import { PERFORMANCE } from '../specs/feel'

export interface BattleFlightHudDependencies {
  readonly ctx: Pick<SceneContext, 'camera'>
  readonly probe: Vector3
  readonly cameraShake: CameraShake
  readonly godCam: Pick<GodCameraState, 'yaw' | 'position'>
  readonly playerAi: Pick<AiController, 'intent' | 'mode' | 'hudPhase' | 'hudOverride' | 'rules'>
  readonly touch: Pick<TouchControls, 'visible'>
  readonly arena: Pick<ArenaState, 'outside' | 'remaining'>
  readonly projectDistance: number
  /** 玩家的控制器：前機槍的熱度住在它身上 */
  readonly playerController: Pick<PlayerController, 'gunHeat'>
}

type Aircraft = Combatant['aircraft']

/**
 * 前機槍熱度 → 十字準星的狀態。不在座位上（代飛、上帝視角）時恆為冷 —— 那時開槍的不是玩家。
 * 閃爍吃物理時間，暫停時不閃。
 */
export function fillGunHeatHud(
  hudFrame: Pick<HudFrame, 'gunHeat' | 'gunHeatBlink'>, heat: GunHeat, away: boolean, time: number,
): void {
  hudFrame.gunHeat = away ? 'cool' : gunHeatLevel(heat)
  hudFrame.gunHeatBlink = Math.floor(time * 2 * GUN_HEAT_BLINK_HZ) % 2 === 0
}

/**
 * 滑鼠搖桿 → HUD 幀。搖桿模式下不畫滑鼠圓圈（它表示瞄準方向，這個模式沒有；瞄準點被放在
 * 機首，畫出來會是一個疊在十字上、沒有意義的圈），改畫搖桿指示。代飛與上帝視角不畫搖桿 ——
 * 那時搖桿不在飛這架飛機
 */
export function fillStickHud(
  hudFrame: Pick<HudFrame, 'stickMode' | 'stickX' | 'stickY' | 'aimVisible'>,
  input: Pick<InputState, 'stickActive' | 'stickX' | 'stickY' | 'godView' | 'playerAi'>,
): void {
  hudFrame.stickMode = input.stickActive && !input.godView && !input.playerAi
  hudFrame.stickX = input.stickX
  hudFrame.stickY = input.stickY
  if (input.stickActive) hudFrame.aimVisible = false
}

/** 座艙裡機首離瞄準點多少度開始出現虛線、到多少度完全出現。以內時畫面上看得到瞄準具 */
const LINK_FROM = 45 * DEG, LINK_FULL = 50 * DEG
/** 機首在畫面外時虛線畫多長，螢幕半高。超寬螢幕也到得了畫面邊緣 */
const LINK_REACH = 4
const TO_CAMERA = new Quaternion(), AIM = new Vector3(), NOSE = new Vector3()

/**
 * 座艙裡的虛線：瞄準點連向機首，看得出飛機會從哪一邊轉過來。
 *
 * 【機首在鏡頭後面也要對】轉過 90° 後機首的投影會翻到畫面另一側，不能直接連過去；改用兩個方向
 * 之間的大圓在瞄準點上的走向，過了 90° 仍然連續
 */
export function fillSeatedLink(
  hudFrame: Pick<HudFrame, 'cockpit' | 'aimVisible' | 'linkX' | 'linkY' | 'linkAlpha'>,
  camera: Pick<PerspectiveCamera, 'quaternion' | 'fov'>, aimWorld: Vector3, orientation: Quaternion,
): void {
  hudFrame.linkAlpha = 0
  if (!hudFrame.cockpit || !hudFrame.aimVisible) return
  NOSE.set(0, 0, -1).applyQuaternion(orientation)
  const alpha = smoothstep(LINK_FROM, LINK_FULL, NOSE.angleTo(aimWorld))
  TO_CAMERA.copy(camera.quaternion).invert()
  AIM.copy(aimWorld).applyQuaternion(TO_CAMERA)
  NOSE.applyQuaternion(TO_CAMERA)
  const dx = AIM.x * NOSE.z - NOSE.x * AIM.z, dy = AIM.y * NOSE.z - NOSE.y * AIM.z
  const len = Math.sqrt(dx * dx + dy * dy)
  // 正對機尾時每個方向都一樣近，沒有線可畫
  if (alpha <= 0 || AIM.z >= 0 || len < 1e-4) return
  const half = Math.tan(camera.fov * DEG / 2)
  const x = AIM.x / (-AIM.z * half), y = AIM.y / (-AIM.z * half)
  let reach = LINK_REACH + Math.sqrt(x * x + y * y)
  if (NOSE.z < 0) reach = Math.min(reach, hypot2(NOSE.x / (-NOSE.z * half) - x, NOSE.y / (-NOSE.z * half) - y))
  hudFrame.linkX = x + dx / len * reach
  hudFrame.linkY = y + dy / len * reach
  hudFrame.linkAlpha = alpha
}

/** 把飛行數據與操控狀態寫進已經配置好的 HUD 幀 */
export function updateBattleFlightHud(
  deps: BattleFlightHudDependencies,
  hudFrame: HudFrame,
  input: Pick<InputState,
    'aimWorld' | 'godView' | 'playerAi' | 'flightReadouts' | 'stickActive' | 'stickX' | 'stickY'>,
  battle: Battle,
  player: Combatant,
  aircraft: Aircraft,
  renderPos: Vector3,
  renderQuat: Quaternion,
  dying: boolean,
  attitude: { pitch: number; roll: number },
  alphaCrit: number,
): void {
  const { ctx, probe, cameraShake, godCam, playerAi, touch, arena, projectDistance, playerController } = deps
  fillGunHeatHud(hudFrame, playerController.gunHeat, input.playerAi || input.godView, battle.world.time)

  probe.copy(input.aimWorld)
    .multiplyScalar(projectDistance).add(renderPos).project(ctx.camera)
  hudFrame.aimX = probe.x * ctx.camera.aspect
  hudFrame.aimY = probe.y
  hudFrame.aimVisible = probe.z < 1
  fillStickHud(hudFrame, input)
  fillSeatedLink(hudFrame, ctx.camera, input.aimWorld, renderQuat)

  hudFrame.tas = aircraft.diag.aero.tas
  hudFrame.ias = indicatedAirspeed(aircraft.diag.aero.tas, aircraft.diag.air.sigma)
  hudFrame.vneRatio = hudFrame.ias / aircraft.spec.limits.vne
  hudFrame.mach = aircraft.diag.aero.mach
  hudFrame.altitude = renderPos.y
  hudFrame.verticalSpeed = aircraft.state.velocity.y
  hudFrame.heading = input.godView ? godCam.yaw : headingFromOrientation(renderQuat)
  hudFrame.roll = attitude.roll
  hudFrame.pitch = attitude.pitch
  hudFrame.loadFactor = dying ? 1 : aircraft.diag.loadFactor
  hudFrame.gTolerance = PERFORMANCE[battle.cfg.performance ?? 'standard'].g
  hudFrame.alpha = aircraft.diag.aero.alpha
  hudFrame.alphaCrit = alphaCrit
  hudFrame.ps = aircraft.specificExcessPowerActual
  hudFrame.es = aircraft.specificEnergy
  hudFrame.throttle = aircraft.controls.throttle
  hudFrame.powerW = aircraft.diag.powerW
  hudFrame.arenaOutside = arena.outside
  hudFrame.arenaRemaining = arena.remaining
  hudFrame.worldX = input.godView ? godCam.position.x : renderPos.x
  hudFrame.worldZ = input.godView ? godCam.position.z : renderPos.z
  hudFrame.aircraftName = aircraftName(aircraft.spec)
  hudFrame.aircraftId = aircraft.spec.id
  hudFrame.hp = player.hp
  hudFrame.hpMax = player.aircraft.spec.hp
  hudFrame.aiFlying = input.playerAi
  if (input.playerAi) {
    hudFrame.aiIntent = playerAi.intent
    hudFrame.aiMode = playerAi.mode
    hudFrame.aiPhase = playerAi.hudPhase
    hudFrame.aiOverride = playerAi.hudOverride
    hudFrame.aiExtendWhy = playerAi.intent === 'extend'
      ? extendReason(playerAi.rules) : ''
  }
  hudFrame.flightReadouts = !touch.visible && input.flightReadouts
  hudFrame.godView = input.godView
  hudFrame.touch = touch.visible
  hudFrame.shakeAngle = hudShakeAngle(cameraShake)
  hudFrame.shakeX = hudShakeShiftX(cameraShake)
  hudFrame.shakeY = hudShakeShiftY(cameraShake)
  hudFrame.controlAuthority = aircraft.diag.controlAuthority
  hudFrame.blueAlive = aliveCount(battle.blue)
  hudFrame.redAlive = aliveCount(battle.red)
  const flight = playerFlight(battle)
  hudFrame.flightAlive = flight?.count ?? 0
  hudFrame.flightSize = flight?.roster.length ?? 0
}
