import './render/heightFogInstall'
import { createReelSmoke } from './app/reel/reelSmoke'
import { createReelFireColumns } from './app/reel/reelFireColumns'
import { createOrderTelemetry } from './app/orderTelemetry'
import { createMissionHud } from './hud/missionFeed'
import { createBattleInspection } from './app/battleInspection'
import { createSceneryInspection } from './app/sceneryInspection'
import { createContactFeed } from './hud/contactFeed'
import { createPlayerControl } from './app/playerControl'
import { createBattleEventPresentation } from './app/battleEventPresentation'
import type { BattleConfig } from './battle/battleConfig'
import type { Battle } from './battle/battleState'
import { createEffectStepper } from './render/effectStepper'
import { createSteamEmission } from './render/steamEmission'
import { createBlastPresentation, CRASH_BLAST_HEIGHT } from './render/blastPresentation'
import { createBattleScenery } from './render/battleScenery'
import { createSceneWeather } from './render/sceneWeather'
import { Euler, Quaternion, Vector3, Vector4, type Color, type Object3D, type ShaderMaterial } from 'three'
import { createGraphicsDiagnostics } from './app/graphicsDiagnostics'
import {
  CLOUD_ATLAS_URL, CLOUD_BACKLIT_UNIFORM, cloudFieldSpecs, type CloudSpec,
} from './render/clouds'
import { skySun } from './render/sky'
import { createCloudSky } from './render/solidClouds'
import { skirmishCloudField } from './world/cloudField'
import { REEL_WIND, SMOKE_WIND, windOf } from './render/wind'
import { FixedStepAccumulator, MAX_FRAME_SECONDS, clampFrameSeconds } from './core/loop'
import { createPerfOverlay } from './core/perf'
import { createRangeProbe } from './hud/rangeProbe'
import { createScene } from './render/scene'
import type { HdrOptions } from './render/hdrFrame'
import type { AutoExposureParams } from './render/autoExposure'
import { hdrPeakStats } from './render/hdrProbe'
import { GLOW_GAIN, syncGlowGains, type GlowKind } from './render/glowGain'
import { SKIN_DETAIL } from './render/geometry/skinDetail'
import {
  GLOSS_FINISH, METAL_FINISH, REFLECTION, enableReflection, reflectionState, refreshReflection,
} from './render/environment'
import {
  effectiveAntialias, effectsRequested, fineRiverFor, readAntialias, readPostFx, readQuality, saveAntialias, savePostFx,
  saveQuality, solidSmokeAvailable, type Antialias, type SolidSmoke,
} from './render/quality'
import { readVolume, saveVolume } from './audio/volume'
import { createAudioEngine } from './audio/engine'
import { createCannonAudio } from './audio/cannonAudio'
import { createFlightAudio } from './audio/flightAudio'
import { createAircraftLoopAudio } from './audio/aircraftLoopAudio'
import { createGroundVehicleAudio } from './audio/groundVehicleAudio'
import { createListenerMotion } from './audio/listenerMotion'
import { createBattleAudioCues } from './audio/battleAudioCues'
import { STRIKE_HEIGHT, applyFlash, createStorm, stepStorm } from './render/storm'
import { rollThunder } from './audio/thunderVoice'
import { createRain, RAIN_VELOCITY } from './render/rain'
import { createLensRain } from './render/lensRain'
import { SkySight } from './world/skySight'
import { DAY_PALETTES, paletteOf, paletteSunDir, applyTimeOfDay, type TimeOfDay } from './render/timeOfDay'
import { flatSeaCrashPolicy } from './world/seaCrash'
import { arenaKills, createArenaState, SKIRMISH_ARENA, stepArena, type ArenaBounds } from './world/arena'
import { createTerrain, preloadTerrainScenery, type TerrainGfx, type TerrainKind } from './render/terrain'
import { createObjectiveRing } from './render/objectiveRing'
import { createCameraSmoke } from './render/cameraSmoke'
import { boardRevealed, timeScale } from './battle/mission'
import { advancePropBlur } from './render/propBlur'
import { TRACER_GLOW, createTracers } from './render/tracers'
import { MUZZLE_MAX, createMuzzles, createTurretMuzzles } from './render/muzzle'
import { createTurretBarrels } from './render/turretBarrels'
import { createSparks } from './render/sparks'
import { createBulletHoles } from './render/bulletHoles'
import { SHELL_DIRT_SCALE, createDirtImpacts, dirtSurfaceOf } from './render/dirtImpact'
import { createBlastSparks } from './render/blastSparks'
import { createSplashes } from './render/splash'
import { TextureLoader } from 'three'
import { createBombs, createTorpedoes } from './render/bombs'
import { createTexturedFireChunks } from './render/fireSurface'
import { createMuzzleBlast } from './render/muzzleBlast'
import { createFirePuff } from './render/firePuff'
import { JET_RISE, createWaterJets } from './render/waterJets'
import {
  BLAST_PACE, LAND_BLAST, WATER_BLAST,
  createBlastSmoke, createDust, createEmberSmoke, createFireGlow, createWaterMist,
  emitBlast, emitEmber, emitFlakBlasts, emitMist, resetFlakBlastSeed,
  type BlastPools,
} from './render/blast'
import { MORTAR_BLAST_SCALE } from './render/mortarBlast'
import { createFireball } from './render/fireball'
import { createSolidEffects } from './render/solidEffects'
import { createFlatBlasts } from './render/flatBlasts'
import { createFlakBursts, emitFlakBursts, resetFlakBurstSeed } from './render/flakBursts'
import { createFlareLights } from './render/flares'
import { createShipModels } from './render/ships'
import { shipModelTop } from './render/shipAssets'
import { createGroundModels, GROUND_TURRET_NAME } from './render/groundTargets'
import { GROUND_SKIN } from './render/groundSkin'
import { SHIP_SKIN_ON } from './render/shipSkin'
import { BEAM_LOOK, createSearchlights, makeGlareTexture } from './render/searchlights'
import { spawnFlare } from './world/flares'
import { createGroundBattle } from './render/groundBattle'
import { BATTLE_FOG } from './render/heightFog'
import { settleGroundTargets } from './world/groundTargets'
import { settleBalloons } from './world/balloons'
import { balloonHills, syncBalloonHills, type BalloonHillSet } from './world/balloonHills'
import { createBalloonModels } from './render/balloons'
import type { TerrainSource } from './ai/terrainSense'
import { clearBursts, createBursts, pushBurst } from './world/flak'
import { createShipFireSmoke, createSteam } from './render/smoke'
import { addSmokeLighting } from './render/smokeLighting'
import { createBlastLights } from './render/blastLights'
import { battleLights } from './battle/battleLights'
import { createShipFires, lightShipFire, stepShipFires } from './render/shipFires'
import {
  createGroundFires, lightGroundFire, stepGroundFires,
} from './render/groundFires'
import { createFireCrowd, updateFireCrowd } from './render/fireCrowd'
import { hash01 } from './core/hash'
import { createSpray, WATER_COLOR } from './render/spray'
import { createVortex } from './render/vortex'
import { createOrderMarkers } from './render/orderMarkers'
import { DEBRIS_CAPACITY, createDebris } from './render/debris'
import { createSmokeTrails } from './render/smokeTrails'
import {
  createWrecks, WRECK_FIRE_SCALE, WRECK_FIRE_SMOKE_COLOR, WRECK_FIRE_SMOKE_COLOR_2,
  WRECK_FIRE_SMOKE_SCALE,
} from './render/wrecks'
import { bodyColorOf } from './render/geometry/buildAircraft'
import { clearImpacts, createImpacts, pushImpact } from './world/events'
import { preloadLiveryVariants } from './render/geometry/buildAircraft'
import { createCockpitView } from './app/cockpitView'
import { createAircraftVisuals } from './render/aircraftVisuals'
import { Hud } from './hud/Hud'
import { readHud, saveHud } from './hud/hudPreferences'
import { createAudioMeter, type AudioMeter } from './hud/audioMeter'
import type { MeterSample } from './audio/meter'
import { createHudFrame } from './hud/types'
import {
  type MarkerObjectives, type MarkerProject, type ShipMarkerTop,
} from './hud/markerFeed'
import type { DisplayPositionPool } from './core/displayPositionPool'
import { createScoreboard } from './ui/scoreboard'
import { createBattleScoreboard } from './app/battleScoreboard'
import { missionCompletion } from './app/missionCompletion'
import { buildAfterAction } from './app/afterAction'
import { resetGEffect } from './hud/widgets/gEffect'
import { TORPEDO_RUN_SAMPLES } from './world/torpedo'
import { resetDamageMarks } from './hud/damageMarks'
import { CameraRig, DEFAULT_CAMERA_OPTIONS, thirdPersonFor } from './camera/CameraRig'
import { createMissionIntroDirector } from './app/missionIntroDirector'
import { skirmishIntro } from './app/skirmishIntro'
import { nearestGroundIndex, type IntroScene } from './app/missionIntro'
import type { BombState, Impact } from './world/bomb'
import { resetBombBay, type BombBay } from './weapons/bomb'
import type { Loadout } from './weapons/stores'
import { wireBattleAi } from './app/wireBattleAi'
import { createWakes } from './render/wake'
import { createShipWakes } from './render/shipWakes'
import { shipFoamTexture } from './render/shipFoamTexture'
import {
  createGodCameraState,
  type GodCameraInput,
} from './camera/godCamera'
import { createCameraBlend } from './camera/cameraBlend'
import { addCannonShake, applyCameraShake, createCameraShake } from './camera/cameraShake'
import { createInputState } from './input/InputState'
import { attachInput } from './input/bindings'
import { attachTouch } from './input/touch'
import { enterFullscreen } from './input/fullscreen'
import { AimAssist } from './input/aimAssist'
import { readAimAssist, saveAimAssist } from './input/aimAssistPreferences'
import { readMouseSensitivity, saveMouseSensitivity } from './input/mouseSensitivity'
import { centreStick } from './input/mouseStick'
import {
  readControlMode, readStickRecenter, saveControlMode, saveStickRecenter,
} from './input/controlPreferences'
import { readCockpitFov, readHeadTilt, saveCockpitFov, saveHeadTilt } from './input/cockpitPreferences'
import { teamSlot } from './world/team'
import type { Combatant } from './world/combatant'
import type { World } from './world/World'
import { PlayerController } from './control/PlayerController'
import { clearStick } from './control/Controller'
import { AiController } from './ai/AiController'
import { recoveryWorkerFailure } from './ai/recoveryWorkerClient'
import { blockForRecoveryWorker } from './ui/recoveryBlocker'
import { VETERAN } from './ai/profile'
import { createPilot } from './ai/pilot'
import { HEAD_ON } from './battle/entry'
import { NEUTRAL_TUNING } from './battle/mission'
import { BF109K4 } from './specs/bf109k4'
import { P51D } from './specs/p51d'
import { DEFAULT_DOCTRINE } from './ai/doctrine'
import { createBattle } from './battle/createBattle'
import { resetBattle, stepBattle } from './battle/battleRuntime'
import { settleAtSpawn } from './battle/flightSpawn'
import {
  isObjectiveAircraft, isObjectiveGround, isObjectiveShip,
} from './battle/objectiveQueries'
import { getLang, onLangChange, readLang, saveLang, setLang, t } from './i18n'
import { applyStaticText } from './i18n/dom'
import { lineAbreast, sideSummary } from './battle/order'
import {
  battleConfigFrom, DEFAULT_SKIRMISH, MAX_COMBATANTS, type SkirmishSetup,
} from './battle/skirmish'
import { missionConfigFrom, type ReadyMissionCard } from './battle/missions'
import { createMenu } from './ui/menu'
import { uiSound } from './ui/menuSound'
import { renderHangarFrame } from './app/hangarFrame'
import { createMenuBackgroundFrame } from './app/menuBackgroundFrame'
import { createLoadingScreen, fileFraction } from './ui/loading'
import {
  readSeenTutorials, tutorialsFor, unseenTutorials, type Tutorial,
} from './ui/tutorials'
import { nextScreen, type Screen } from './ui/screens'
import { createMenuReel, type MenuReel, type ReelSiteRequest } from './app/menuReel'
import type { ReelTerrainKind } from './app/reelShots'
import { createShowcase, type Showcase } from './app/showcase'
import { preloadStartupAssets } from './app/startupAssets'
import {
  updateBattleCameraFrame,
  type BattleCameraFrameDependencies,
  type BattleCameraFrameOutput,
  type BattleCameraFrameScratch,
} from './app/battleCameraFrame'
import {
  updateBattleSceneFrame,
  type BattleSceneFrameDependencies,
} from './app/battleSceneFrame'
import {
  updateBombSightHud,
  type BombSightHudDependencies,
  type BombSightHudScratch,
} from './app/bombSightHud'
import {
  updateBattleFlightHud,
  type BattleFlightHudDependencies,
} from './app/battleFlightHud'
import {
  updateBattleHudMarkers,
  type BattleHudMarkersDependencies,
} from './app/battleHudMarkers'
import { warmBattleGraphics } from './app/battleWarmup'
import { BATTLE_LOAD_STEPS, battleLoadPlan, type BattleLoadStep } from './app/battleLoadPlan'
import { drawEachOnceNow } from './render/drawEachOnce'
import { assetUrl } from './core/asset'
import { createBattleAudioController } from './app/battleAudioController'

const canvas = document.getElementById('scene') as HTMLCanvasElement
const ctx = createScene(canvas, 'noon', { effects: effectsRequested(location.search) })
const perf = createPerfOverlay(ctx.renderer)
const rangeProbe = createRangeProbe()
/**
 * 聽者的位置。音訊引擎與各音效模組共用這一個物件，`battleAudioController` 每幀寫入
 * （自己在飛時是自機，其餘是鏡頭）；朝向一律讀鏡頭
 */
const audioEar = new Vector3()
const audio = createAudioEngine(ctx.camera, audioEar)
const cannonAudio = createCannonAudio(audio, audioEar)
const noteGroundShot = cannonAudio.noteGroundShot
audio.setVolume(readVolume())

/**
 * 目前的地形。**一律經過這個變數存取** —— 撞地判定、水柱、殘骸與零件
 * 入水都讀它的 `heightAt`。
 *
 * 【為什麼不能把 heightAt 抓進閉包快取】換地形之後那一處就還在讀舊的
 * 高度場，而症狀（飛機撞到看不見的海面）離成因非常遠（M10 spec §5.2）。
 */
/**
 * 目前地形的種類。**只有開場那一行日誌讀它** —— 但那一行是「同一場逐位元
 * 重跑」的鑰匙的一部分，而有波次的「重新開始」不重建地形卻要重印那一行。
 */
let terrainKind: Parameters<typeof createTerrain>[0] = 'archipelago'
/** 選單短片畫在農地上的廠區是哪一段的；null = 沒有廠區。戰鬥的地形一律是 null */
let terrainSiteKey: string | null = null
/**
 * 建地形時給的 GPU 資源。**每次建都重讀檔位** —— 內圈半徑跟著玩家目前選的
 * 畫質走，換檔位時另由 `onQuality` 直接調現有地形的
 */
const terrainGfx = (): TerrainGfx => ({ renderer: ctx.renderer, fineRiver: fineRiverFor(readQuality()) })
let terrain = createTerrain(terrainKind, terrainGfx())
/**
 * AI 看到的地形。**平常就是 `terrain`**；有防空氣球的那一場多了幾座只有 AI
 * 看得到的山（`world/balloonHills.ts` 的 `balloonHills`）—— 高度場、撞地與畫面都
 * 不動。每一場在地形接上之後重算（`startWorld`）。
 */
let aiTerrain: TerrainSource = terrain
/** 氣球的山。每幀依氣球的死活就地改高度（`syncBalloonHills`）；沒有氣球是 null */
let balloonHillSet: BalloonHillSet | null = null
const sceneWeather = createSceneWeather(ctx.scene, { createStorm, createRain })
/**
 * 畫出來的地面高度：地形與海面取高的那一個（`Terrain.heightAt`）。地上水花落在這裡，
 * 跟機鏡頭也墊在它上面。**模組層一顆函式**，每幀傳進去不配置閉包
 */
const rainGroundAt = (x: number, z: number): number => terrain.heightAt(x, z, elapsed)

/**
 * 雷聲：從閃電打下的地方發出。音波走到鏡頭才響、遠的更悶更小，由音訊引擎
 * 對定位音源照常處理；播放速度、低通與音量另外隨機（`rollThunder`）。疊一層
 * 同庫的另一支，隆隆聲才有層次。
 *
 * 【位置以鏡頭為中心】閃電打在「玩家看得到的那一片天」，不是固定在地圖上。
 *
 * 【模組層函數，不是每幀一個閉包】`stepStorm` 每幀都拿它當回呼。
 */
function playThunder(distance: number, bearing: number): void {
  const cam = ctx.camera.position
  const v = rollThunder(Math.random)
  audio.playPool(
    'thunder', 'thunder',
    cam.x + Math.sin(bearing) * distance, STRIKE_HEIGHT, cam.z + Math.cos(bearing) * distance,
    true, v.extraDb, true, v.rate, v.cutoffHz,
  )
}
/**
 * 撤離點的 3D 圓環。**生命週期比照 `terrain`：每一場都重建**（`enterBattle`）。
 *
 * 【沒有波次的「重新開始」不重建】那條路走 `resetBattle` 而不是 `startWorld`
 * （見 `restartBattle`）—— 那時 rules、撤離點、幾何與場景歸屬都沒有換，環
 * 必須留在場景裡而且下一幀照常更新。有波次的那條走 `startWorld`，比照換場。
 */
let objectiveRing = createObjectiveRing()
ctx.scene.add(terrain.object)
// 【剔除掛在 render 的開頭】three 在這裡已經更新過場景與相機的矩陣，而自己的
// 視錐剔除還沒開始。戰鬥、機庫、選單都畫這一個 scene，三個畫面都走得到 ——
// 每個呼叫 render 的地方各自記得呼叫的話，漏掉一處就是那個畫面少一塊海。
// 讀的是當下的 `terrain`，換場之後自然跟上
ctx.scene.onBeforeRender = (_renderer, _scene, camera) => { terrain.cull(camera) }

const tracers = createTracers()
ctx.scene.add(tracers.object)
/** 探照燈眩光的十字貼圖：畫一次、每一場共用 */
const glareTexture = makeGlareTexture()

const input = createInputState()
input.mouseSensitivity = readMouseSensitivity()
input.controlMode = readControlMode()
input.stickRecenter = readStickRecenter()
input.cockpitFov = readCockpitFov()
input.headTilt = readHeadTilt()
const bindings = attachInput(canvas, input)
const touch = attachTouch(document.getElementById('touch') as HTMLElement, input)

/** 開場導覽的黑邊與跳過提示；觸控時點這一層就是跳過 */
const introEl = document.getElementById('intro') as HTMLElement
introEl.addEventListener('click', () => { input.skipRequested = true })
const missionIntro = createMissionIntroDirector(introEl, DEFAULT_CAMERA_OPTIONS.fovBase, {
  // 【鏡位排的砲擊交給地面戰的戲】沒有地面戰的關什麼都不做
  aim(fire) {
    const gb = battleScenery.groundBattle
    if (gb === null) return
    const s = nearestGroundIndex(world.groundTargets, fire.from.x, fire.from.z)
    const j = nearestGroundIndex(world.groundTargets, fire.to.x, fire.to.z)
    if (s >= 0 && j >= 0) gb.aimAt(s, j)
  },
  fire(fire) {
    const gb = battleScenery.groundBattle
    if (gb === null) return
    const s = nearestGroundIndex(world.groundTargets, fire.from.x, fire.from.z)
    const j = nearestGroundIndex(world.groundTargets, fire.to.x, fire.to.z)
    if (s >= 0 && j >= 0) gb.scriptShot(world.groundTargets, s, j, fire.miss.x, fire.miss.z, world.groundAt)
  },
})
/** 導覽拍得到的東西。讀當下這一場的 `world`（每一場重建），所以是 getter，不每幀造物件 */
const introScene: IntroScene = {
  get groundTargets() { return world.groundTargets },
  get ships() { return world.ships },
  get combatants() { return world.combatants },
  get player() { return player },
  aircraftPose: (c) => visuals.get(c),
  groundAt: (x, z) => world.groundAt(x, z),
}

/**
 * 這一場的開場導覽。**每次進關卡都播**（出擊、再打一場、重新開始）；任務卡沒有
 * 鏡位的關不播；遭遇戰依當場編組建立兩個跟拍鏡位
 */
function beginMissionIntro(): void {
  introEl.classList.toggle('touch', touch.active)
  missionIntro.begin(
    mode === 'mission' ? pendingMission?.battle.intro : skirmishIntro(world.combatants, player, battle.flights),
    input, player.aircraft.state.orientation,
  )
}

const playerController = new PlayerController(input)
/** 瞄準輔助。開關來自設定頁（`readAimAssist`） */
const aimAssist = new AimAssist()
aimAssist.enabled = readAimAssist()

/** 目前的畫面。與 `ui/screens.ts` 的狀態機是同一組值 */
let screen: Screen = 'landing'
/** 戰鬥是否暫停。只有 `screen === 'battle'` 時才有意義。**只經由 `setPausedState` 改** */
let paused = false

/**
 * 暫停與繼續的唯一入口：同時改 `paused` 並通知音訊。
 *
 * 【為什麼要一個入口】寫入點散在 Esc、教學卡、重新開始、換畫面好幾處；
 * 漏掉任何一處，那條路徑上的聲音就不會停（`audio-wiring.test.ts` 守這一條）。
 * 分頁藏起來時也算暫停。
 */
function setPausedState(v: boolean): void {
  paused = v
  audio.setPaused(v || document.hidden)
}
document.addEventListener('visibilitychange', () => audio.setPaused(paused || document.hidden))
/** 遭遇戰的設定。設定頁改它，「開始戰鬥」與「再打一場」都讀它 */
let setup: SkirmishSetup = { ...DEFAULT_SKIRMISH }

/**
 * 這一場是從哪裡進來的。
 *
 * 【為什麼不由 `battle.cfg.rules` 推導】遭遇戰與殲滅任務的 `rules`
 * **完全相同**（任務框架 spec §5）—— 差別只在來路。它決定 HUD 畫不畫
 * 目標列、結算的第二顆按鈕回哪裡。
 */
let mode: 'skirmish' | 'mission' = 'skirmish'
/**
 * 玩家點的那一張卡。`mode === 'mission'` 時才有意義。
 *
 * 【型別是 `ReadyMissionCard`】選單只把有戰鬥設定的那幾張接上點擊，所以到得了
 * 這裡的卡一定打得起來 —— 下游因此不需要任何 null 檢查。
 */
let pendingMission: ReadyMissionCard | null = null

/**
 * 目前這一場。**只有 `screen === 'battle'` 時才有值。**
 *
 * 【為什麼用定值斷言而不是 `Battle | null`】`stepAndDrawBattle` 裡有三十
 * 幾處讀它，改成可為空只是把同一個不變式重複寫三十遍。不變式由一個地方
 * 保證：進入 `battle` 這個畫面的唯一途徑是 `fight` 事件，而那個事件的
 * 處理器一定先呼叫 `enterBattle()`（見下方的 `onEvent`）。日後若多開一條
 * 進入戰鬥的路徑，那條路徑也必須先呼叫 `enterBattle()`。
 */
let battle!: Battle

// 【語言最先定】之後畫的每一段字都查表；`index.html` 裡寫死的是中文
setLang(readLang())
applyStaticText(document)
/**
 * 換語言時選單以外要跟著換的：`index.html` 的固定文字、結算板、HUD 的打字機。
 * 選單與觸控按鈕各自訂閱。HUD 每幀查表，不必處理
 */
onLangChange(() => {
  applyStaticText(document)
  scoreboard.refresh()
  setMissionHudLanguageTime(elapsed)
  if (battle !== undefined) hudFrame.reportTypedBefore = battle.world.time
})

/** 蓋住畫面的載入進度（`index.html` 的 `#loading`）。開場就蓋著 */
const loading = createLoadingScreen()
/**
 * 正在非同步建一場戰鬥（`loadBattle`）。**為真時 `frame` 不推進、不畫戰鬥** ——
 * 第一場的 `battle` 那時還不存在。
 */
let loadingBattle = false
/** 載入完、第一幀畫完之後要依序彈的教學卡。空 = 不彈。見 `ui/tutorials.ts` */
let tutorialPending: Tutorial[] = []
/** 教學卡開著：暫停中，放開指標不算玩家按了暫停 */
let tutorialOpen = false
/**
 * 下一次「指標鎖掉了」是教學卡自己放開的，不是玩家按了 Esc。
 *
 * 【光靠 `tutorialOpen` 擋不住】`exitPointerLock` 是非同步的，放開要過一會兒
 * 才真的發生。玩家在那之前就按掉卡片的話，`tutorialOpen` 已經是 false，
 * 遲到的那一次放開會被讀成按了 Esc —— 暫停選單蓋上來，遊戲卡在第一幀。
 */
let ignoreNextUnlock = false
let world!: World
/**
 * 玩家目前開的那一架。
 *
 * 【為什麼不是 const】接手僚機會換一架（M9 spec §7.2）。每幀比對
 * `battle.player`，變了就把觀測用 AI、第一人稱眼點與相機一起搬過去。
 */
let player!: Combatant

/**
 * 自機的 AI（`I`）。純觀測用：讓同一顆腦袋同時開兩台，從外面看它怎麼打。
 *
 * 【為什麼要獨立一個實例而不是共用戰場裡的某一個】`AiController` 持有跨格
 * 狀態（遲滯閂鎖、最小停留、10 Hz 節流、跟蹤計時器、目標記憶）。共用的話
 * 兩架會互相踩掉對方的決策狀態，看到的行為不是任何一架真正的行為。
 */
const playerAi = new AiController()

/**
 * 玩家的戰場邊界。**只有玩家有** —— AI 沒有絕對的牽引，界若對它生效，
 * 整隊會在開打前先自爆。見 `world/arena.ts` 與 `docs/backlog.md` §10.2。
 */
const arena = createArenaState()

/** 這一場的界：任務讀卡片，遭遇戰用 `SKIRMISH_ARENA`。由 `resetArena` 換 */
let arenaBounds: ArenaBounds = SKIRMISH_ARENA

/**
 * 開一場新的（或重開一場）時把界歸零，並換上這一場的界。
 *
 * 【兩個進場點都要呼叫】`restartBattle` 是「再打一場」，`enterBattle` 是
 * 由選單進來 —— 只接前者的話，爆炸之後回選單再開一場會沿用已經 expired
 * 的狀態，玩家一進場就爆。
 */
function resetArena(): void {
  Object.assign(arena, createArenaState())
  arenaBounds = mode === 'mission' && pendingMission !== null ? pendingMission.battle.arena : SKIRMISH_ARENA
  hudFrame.arenaShow = true
  hudFrame.arenaX = arenaBounds.x
  hudFrame.arenaZ = arenaBounds.z
  hudFrame.arenaRadius = arenaBounds.radius
}

/**
 * 【選單期間要藏起來】`stepAndDrawBattle` 不跑，HUD 畫布會停在最後一幀。
 * **兩張都要藏** —— 遮罩那一張留著的話，選單上會蓋著最後一幀的暗角。
 */
const hudCanvas = document.getElementById('hud') as HTMLCanvasElement
const hudMaskCanvas = document.getElementById('hud-mask') as HTMLCanvasElement
const hud = new Hud(hudCanvas, hudMaskCanvas)
hud.shown = readHud()
/**
 * 音訊錶。**預設關著** —— `__audioMeter(true)` 打開（見 `hud/audioMeter.ts`）。
 * 除錯用的疊圖，不進 `HudFrame`，也不吃暫停。
 */
let audioMeter: AudioMeter | null = null
const METER_SAMPLE: MeterSample = {
  peakDb: -60, reductionDb: 0, loudestDb: -60, voices: 0, cuts: 0, lagMs: 0,
}
const hudFrame = createHudFrame()
const hudAttitude = { pitch: 0, roll: 0 }
const boardEl = document.getElementById('board') as HTMLElement
const boardActions = boardEl.querySelector('#board-actions') as HTMLElement
/** 結算的兩個回頭出口。依 `mode` 擇一顯示 —— 見 `stepAndDrawBattle` 尾端 */
const backToSetup = boardActions.querySelector('[data-act="toSetup"]') as HTMLElement
const backToMission = boardActions.querySelector('[data-act="toMission"]') as HTMLElement
/** 暫停選單的兩個出口。依 `mode` 擇一顯示，與結算板同一個做法 */
const pauseEl = document.getElementById('pause') as HTMLElement
const pauseToMenu = pauseEl.querySelector('[data-act="toMenu"]') as HTMLElement
const pauseAbandon = pauseEl.querySelector('[data-act="abandon"]') as HTMLElement
const scoreboard = createScoreboard(boardEl)
const battleScoreboard = createBattleScoreboard(scoreboard, (endedAt) => buildAfterAction(
  battle, world.combatants, mode, pendingMission, endedAt - battleStartedAt,
), (outcome) => missionCompletion.record(mode === 'mission' ? pendingMission?.id ?? null : null, outcome))

const aircraftVisuals = createAircraftVisuals(ctx.scene)
const visuals = aircraftVisuals.visuals

const bulletHoles = createBulletHoles((c) => {
  const v = visuals.get(c)
  return v === undefined || v.wrecked ? null : v.model.group
})
ctx.scene.add(bulletHoles.object)

/**
 * 動態模糊這一幀的來源（`hdr.setMotion`）：會動的飛機與其中鏡頭跟著的那一架。幀迴圈
 * 開頭清空、放進擊墜碎片，戰鬥、選單短片與機庫再各自填；不配置記憶體
 */
const motionMovers: Object3D[] = []
const motionOwn: Object3D[] = []

/**
 * 戰鬥中會動的不透明東西：在飛的飛機、殘骸、槍管、炸彈與魚雷（漏掉的在 `full` 被當成
 * 靜止的世界，在清楚的飛機旁邊拉出條紋）。`followsPlayer`：鏡頭跟著玩家那一架（不是
 * 上帝視角或任務導覽），它在畫面上應該是清楚的
 */
function fillBattleMotion(followsPlayer: boolean): void {
  const list = world.combatants
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!
    const v = visuals.get(c)
    if (v === undefined || v.wrecked || (c === player && cockpit.active)) continue
    motionMovers.push(v.model.group)
    if (v.lod !== null) motionMovers.push(v.lod.group)
    if (!followsPlayer || c !== player) continue
    motionOwn.push(v.model.group)
    if (v.lod !== null) motionOwn.push(v.lod.group)
  }
  wrecks.fillMovers(motionMovers)
  motionMovers.push(turretBarrels.object, bombVisuals.object, torpedoVisuals.object)
}

// 【三個特效各一個 InstancedMesh】總共多 3 個 draw call（M7 spec §9）
// 【容量照滿編訂而不是照這一場的架數】池子是基礎設施，建一次永不重建
const muzzles = createMuzzles(MAX_COMBATANTS)
ctx.scene.add(muzzles.object)
// 【砲塔的槍管與槍焰各一個池】槍管必須跟著砲塔轉 —— 烘進機身的靜態槍管，
// 在砲塔轉向時彈流會從管子旁邊飛出去，而砲塔的重點就是它會轉。
const turretBarrels = createTurretBarrels(MAX_COMBATANTS)
ctx.scene.add(turretBarrels.object)
const turretMuzzles = createTurretMuzzles(MAX_COMBATANTS)
ctx.scene.add(turretMuzzles.object)
const sparks = createSparks()
ctx.scene.add(sparks.object)
const blastSparks = createBlastSparks()
ctx.scene.add(blastSparks.object)
const splashes = createSplashes()
ctx.scene.add(splashes.object)
const bombVisuals = createBombs()
ctx.scene.add(bombVisuals.object)
const torpedoVisuals = createTorpedoes()
ctx.scene.add(torpedoVisuals.object)

// 【每幀重用，不得配置】solveImpact 每幀跑一次，最壞 11,498 步
const BOMB_IMPACT: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
const BOMB_START: BombState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }
const BOMB_EYE = new Vector3()
const BOMB_POINT = new Vector3()
const BOMB_NDC = new Vector3()
/**
 * 投雷時的機首**水平**方向。熱路徑不得配置，所以放在模組層。
 *
 * 【為什麼要它】垂直入水那種退化情況下，水中的航向沿用它 —— 那件事不能
 * 從退化的速度反推。
 */
const NOSE_H = new Vector3()
/**
 * 機首的水平方向，**就地寫進 `out`**。
 *
 * 【為什麼投放與 HUD 共用一支】兩邊各寫一份的話會在垂直下墜那一點分家 ——
 * 症狀是「航跡線指一邊、雷跑另一邊」，而那個幾何看不到也測不到。
 */
function noseHorizontal(q: Quaternion, out: Vector3): Vector3 {
  out.set(0, 0, -1).applyQuaternion(q)
  out.y = 0
  if (out.lengthSq() < 1e-12) out.set(0, 0, -1)
  else out.normalize()
  return out
}
/** 航跡線：航向、取樣點的世界座標與投影，全部預先配置 */
const TORP_DIR = new Float64Array(2)
const RUN_WORLD = new Vector3()
const RUN_NDC = new Vector3()
/**
 * 取樣點投影後的 NDC z。
 *
 * 【為什麼要留一條】`runFrontCount` 要一次看完全部的 z 才判得出「從 0 起
 * 連續在相機前方幾個」，而 `HudFrame` 上只有 `runX` / `runY`。少了這一條
 * 就只剩兩條路：每幀生一個陣列，或在這裡另寫一份判斷讓那支測過的純函數
 * 變成沒人呼叫的死護欄。
 */
const RUN_Z = new Float64Array(TORPEDO_RUN_SAMPLES)

/**
 * 玩家的彈艙。**就是 `player.bombBay`，不是另一份。**
 *
 * 【為什麼不能各持一份】AI 的投放走 `World.releaseBombs`，讀的是
 * `Combatant.bombBay`。這裡若自己再開一個，玩家投完按 `I` 代飛時 AI 會拿
 * 另一個滿艙再投一次 —— 而且代飛不會停掉既有的連投佇列，兩條路會同時投。
 *
 * 【投放也與 AI 同一條路】`World.releaseBombs` 從質心投，與 `bombPoint` 差
 * 兩三公尺，落在殺傷半徑的雜訊裡。
 */
function playerBay(): BombBay {
  return player.bombBay
}
/**
 * 玩家這一趟掛什麼。`null` = 掛不了東西。
 *
 * 【為什麼要記在這裡】投彈的那一段每幀都要它的 `kind` 與 `damage`；換飛機時
 * 從那一架身上抄一次就夠（`syncBombLoad`）。
 */
let playerLoadout: Loadout | null = null

/**
 * 玩家換了一台飛機：重算掛彈量與瞄具眼點。
 *
 * 【掛載讀那一架自己的】`World` 在進場與換機種時已經照這一關的複寫定好了
 * （整隊的 `blueLoadout`、依機種的 `loadouts`）。這裡另外查一次的話，只認得
 * 其中一種複寫的那一份會靜靜地落回預設表 —— 症狀是掛了彈卻按不出來。
 *
 * 【換到不能投彈的飛機要強制退出】少了這一條，重生成戰鬥機之後相機會卡在
 * 一個沒有 `bombPoint` 的模式裡。
 *
 * 【有瞄具的走投彈視角，沒有的直接投彈（掛彈戰鬥機、Ju 87）】見 `InputState.bombRelease`
 */
function syncBombLoad(): void {
  const m = visuals.get(player)!.model
  playerLoadout = player.loadout
  input.bombCapable = m.bombPoint !== null && playerLoadout !== null
  input.bombRelease = m.bombPoint === null && playerLoadout?.kind === 'bomb'
  if (m.bombPoint !== null) rig.options.bombPoint.copy(m.bombPoint)
  if (!input.bombCapable && input.viewMode === 'bomb') input.viewMode = 'third'
  resetBombBay(player.bombBay, playerLoadout)
}

/** 備好玩家這一架的座艙內裝。沒備好之前按 C 留在機外 */
function prepareCockpit(): Promise<void> {
  const { spec } = player.aircraft
  return cockpit.prepare(spec, battle.cfg.liveries?.[spec.id])
}

// 【擊墜表現：+4 個 draw call】火球、黑煙、噴濺、零件。殘骸接管既有的
// AircraftModel，所以它 +0；水柱沿用 M7 的池子，也是 +0（M8 spec §11）
/**
 * 煙團的不透明度貼圖。爆炸那一組與船火的煙柱共用。
 *
 * 【`load` 不 `await`】它同步回傳一個 Texture，圖到了自己填進去。第一次
 * 爆炸離開場有好幾秒，貼圖早就在了；真的沒到的話 alphaMap 是空的，那一批
 * 粒子透明 —— 不會壞，只是看不見。
 */
const smokeTexture = new TextureLoader().load(assetUrl('/textures/smoke.png'))
const cameraSmoke = createCameraSmoke(smokeTexture)
/** 鏡頭上的雨水。扭曲畫面要有畫面效果 */
const lensRain = ctx.hdr === null ? null : createLensRain()
// 【畫面效果開著時與場景同一趟畫】見 `cameraSmoke.attach`
if (ctx.hdr !== null) cameraSmoke.attach(ctx.scene)

/**
 * 高砲的黑雲。**跨場重用的池**，與火球、煙同一個生命週期。
 *
 * 【為什麼不是煙霧池的一部分】壽命、上升與尺寸是整池共用的建立期設定，
 * 而高砲雲要四秒、幾乎不上升、6→14 m。見 `render/flakBursts.ts`。
 * 貼圖與其他的煙同一張，畫面裡才是同一種質感。
 */
const flakBursts = createFlakBursts(undefined, smokeTexture)
ctx.scene.add(flakBursts.object)
/** 子彈打進地面的土柱、土塊與煙塵。四池一組，建一次；換地圖只換顏色 */
const dirt = createDirtImpacts(undefined, smokeTexture)
for (const p of Object.values(dirt.pools)) ctx.scene.add(p.object)
// 【照明彈的燈由開戰時決定掛不掛】光源數變動會讓每一個材質重編著色器，所以只在
// `startWorld` 依 `battleLights` 掛上或拿掉 —— 卡頓留在載入那一刻，戰鬥中燈數不變。
// 燈就算強度 0 也照算，用不到就不掛。
const flareLights = createFlareLights(smokeTexture)
/**
 * 爆炸的閃光：炸彈、魚雷、擊墜、地面目標、艦上砲位、高射砲。**開場就掛、恆掛**
 * —— 擊墜與高砲每一關都有。煙池建在它之後，煙的著色器讀它的 uniform。
 */
const blastLights = createBlastLights()
ctx.scene.add(blastLights.object)

const fireball = createFireball()
ctx.scene.add(fireball.object)
/**
 * 船火的煙柱。**與通用煙池分開** —— 這一份壽命 20 秒、上升約 10 m/s，
 * 柱高 200 m；通用的那一份是 2.5 秒、3 m/s，柱高 7.5 m，在 1,000 m 的
 * 投彈高度上看不見。
 */
const shipFireSmoke = createShipFireSmoke(undefined, smokeTexture)
const shipFireSmokeLighting = addSmokeLighting(
  shipFireSmoke,
  ctx.lights.sun.position,
  ctx.lights.sun.color,
  ctx.lights.sun.intensity,
  undefined,
  blastLights.smokeUniforms,
)
/** 短片燃燒佈景沿用地面火災的煙；分池僅為切鏡前預先發展，不快轉戰場其他特效。 */
const reelFireSmoke = createShipFireSmoke(4096, smokeTexture)
ctx.scene.add(reelFireSmoke.object)
const reelFireSmokeLighting = addSmokeLighting(
  reelFireSmoke, ctx.lights.sun.position, ctx.lights.sun.color, ctx.lights.sun.intensity,
  undefined, blastLights.smokeUniforms,
)
/**
 * 殘骸的引擎火冒的煙。**與船火分開一份池子** —— 顏色是逐池的，燒的東西
 * 不一樣就要有自己的一份（見 `WRECK_FIRE_SMOKE_COLOR`）。
 */
const wreckFireSmoke = createShipFireSmoke(
  undefined, smokeTexture, WRECK_FIRE_SMOKE_COLOR, WRECK_FIRE_SMOKE_COLOR_2,
)
ctx.scene.add(wreckFireSmoke.object)
ctx.scene.add(shipFireSmoke.object)
/** 廠區的白煙：煙囪與冷卻塔頂持續冒的蒸汽（`emitPlantSteam`） */
const steam = createSteam(undefined, smokeTexture)
ctx.scene.add(steam.object)
const steamEmission = createSteamEmission(steam)
const spray = createSpray(WATER_COLOR)
ctx.scene.add(spray.object)
const vortex = createVortex()
ctx.scene.add(vortex.object)
/**
 * 船身上的火點。**只有位置與計時，粒子由上面兩個池生。**
 *
 * 它與粒子池一起進 `POOLS` —— `reset()` 這個名字就是為了那份清單。
 */
const shipFires = createShipFires()
const groundFires = createGroundFires()
/** 擠在一起的火少冒一點煙。**兩個池合在一起算**，見 `render/fireCrowd.ts` */
const fireCrowd = createFireCrowd(groundFires, shipFires)
/**
 * 附近的爆炸把鏡頭搖一下。**火焰那一串小爆炸不進來**（見 `cameraShake.ts`）
 */
const cameraShake = createCameraShake()
/**
 * 魚雷的航跡。**貼著浪面的一條白帶，不是粒子** —— 粒子池畫的是團狀的東西，
 * 這是一條線（理由見 `render/wake.ts`，與凝結尾同一條）。水花仍然照噴，它
 * 負責線上的閃爍。
 */
const wakes = createWakes()
ctx.scene.add(wakes.object)
// 【不進 POOLS】它沒有粒子狀態要在換場時歸零 —— 每一幀由指揮層的命令
// 重新填滿，上一場的內容活不過一幀
const orderMarkers = createOrderMarkers()
ctx.scene.add(orderMarkers.object)
const debris = createDebris()

// ── 爆炸 ────────────────────────────────────────────────
//
// 【七個池一組】球塊火球、光暈、交棒煙、爆炸煙柱、揚塵、水冠、水霧。
// 配方在 `render/blast.ts`，`/tools/blast.html` 是它的調校台。
const blastChunks = createTexturedFireChunks(BLAST_PACE, (x, y, z, vx, vy, vz, d, slot) => {
  emitEmber(blastEmber, slot, x, y, z, vx, vy, vz, d)
})
ctx.scene.add(blastChunks.object)
const blastGlow = createFireGlow(undefined, BLAST_PACE)
ctx.scene.add(blastGlow.object)
const blastEmber = createEmberSmoke(undefined, BLAST_PACE, smokeTexture)
ctx.scene.add(blastEmber.object)
const muzzleBlast = createMuzzleBlast(blastEmber)
ctx.scene.add(muzzleBlast.object)
const blastSmoke = createBlastSmoke(undefined, BLAST_PACE, smokeTexture)
ctx.scene.add(blastSmoke.object)
// 爆炸煙保留黑 → 深灰的年齡曲線，所以只做乘法式迎／背光與核心遮蔽，
// 不額外加入固定亮色。否則剛從火球交棒的黑煙會在那一幀突然變亮。
const blastEmberLighting = addSmokeLighting(
  blastEmber,
  ctx.lights.sun.position,
  ctx.lights.sun.color,
  ctx.lights.sun.intensity,
  0,
  blastLights.smokeUniforms,
)
const blastSmokeLighting = addSmokeLighting(
  blastSmoke,
  ctx.lights.sun.position,
  ctx.lights.sun.color,
  ctx.lights.sun.intensity,
  0,
  blastLights.smokeUniforms,
)
/** 碎片拖的煙帶。加進場景要早於 `fireClouds`：火球蓋在煙帶的起點上 */
const debrisTrails = createSmokeTrails(DEBRIS_CAPACITY, blastLights.smokeUniforms)
ctx.scene.add(debrisTrails.object)
/** 平面版的火球與土柱，圖用到才下載。什麼時候下載見 `readyBlasts` */
const flatBlasts = createFlatBlasts(ctx.renderer, blastLights.smokeUniforms)
const fireClouds = flatBlasts.fire, dirtBursts = flatBlasts.dirt
ctx.scene.add(fireClouds.object, dirtBursts.object)
/**
 * 立體的爆炸、火與煙。資料在背景下載，還沒好或關掉時自動走上面那些平面的池。
 * 沒有畫面效果的裝置畫不了，一律平面
 */
const solid = createSolidEffects({
  scene: ctx.scene, renderer: ctx.renderer, blast: blastLights.smokeUniforms, eye: ctx.camera.position,
  fireClouds, dirtBursts, splashes, groundFires, shipFires,
  // 【轉一手】殘骸池建得比這裡晚
  anchors: { frame: (i, p, q) => wrecks.anchors.frame(i, p, q) }, wrecks: MAX_COMBATANTS,
})

/** 立體的爆炸與煙這一刻該用哪個檔次 */
function wantedSolid(): SolidSmoke {
  return ctx.hdr !== null && solidSmokeAvailable() ? readPostFx().solidSmoke : 'off'
}

/**
 * 照設定備好爆炸：立體的備好就用立體的；關掉或備不成才下載平面的圖。
 * 【圖到了才關掉立體的】先關的話，下載期間的爆炸看不見；下載失敗就繼續用立體的，下次進場再試
 */
async function readyBlasts(onFile?: (done: number, total: number) => void): Promise<void> {
  const want = wantedSolid()
  if (want !== 'off') {
    solid.choose(want)
    await solid.load()
    if (solid.active) return
  }
  if (await flatBlasts.load(onFile) && want === 'off') solid.choose('off')
}

/**
 * 設定頁換了煙的檔次。要下載或編著色器的蓋著載入畫面做完，回到遊戲時已經換好；
 * 備過的直接換。
 */
async function switchBlasts(): Promise<void> {
  const want = wantedSolid(), fresh = want === 'off' ? !flatBlasts.ready : solid.parts === null
  // 手機的爆炸一律平面，雲照設定
  clouds.choose(readPostFx().solidSmoke)
  if (!fresh) { solid.choose(want); return }
  loading.show(true)
  try {
    await loading.hold()
    await loading.step('loading.effects', 0, { to: 0.7, seconds: 3 })
    await readyBlasts((done, total) => loading.set('loading.effects', 0.8 * fileFraction(done, total)))
    await clouds.load()
    await loading.step('loading.view', 0.8, { to: 0.95, seconds: 1 })
    // 【排到兩次繪製之間】預演的爆炸畫在玩家看得到的畫布上；這樣下一幀上螢幕前，主迴圈會先蓋掉它
    await new Promise((resolve) => setTimeout(resolve))
    const endRehearsal = solid.active ? solid.rehearse(ctx.camera) : null
    ctx.draw(ctx.scene, ctx.camera)
    endRehearsal?.()
    // 讀回像素才會等顯示卡做完，否則收掉載入畫面的那一幀會卡
    const gl = ctx.renderer.getContext()
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    await loading.finish('loading.done')
  } finally {
    loading.hide()
  }
}

const fireSmokeLighting = [
  solid.lighting,
  fireClouds.lighting,
  dirtBursts.lighting,
  debrisTrails.lighting,
  shipFireSmokeLighting,
  reelFireSmokeLighting,
  blastEmberLighting,
  blastSmokeLighting,
]

function syncFireSmokeLighting(): void {
  fireClouds.lighting.setAmbient(ctx.lights.hemi.color, ctx.lights.hemi.intensity)
  dirtBursts.lighting.setAmbient(ctx.lights.hemi.color, ctx.lights.hemi.intensity)
  solid.lighting.setAmbient(ctx.lights.hemi.color, ctx.lights.hemi.intensity)
  debrisTrails.lighting.setAmbient(ctx.lights.hemi.color, ctx.lights.hemi.intensity)
  for (const lighting of fireSmokeLighting) {
    lighting.setLight(
      ctx.lights.sun.position,
      ctx.lights.sun.color,
      ctx.lights.sun.intensity,
    )
  }
}
const blastDust = createDust(undefined, BLAST_PACE, smokeTexture)
ctx.scene.add(blastDust.object)
/** 短片開動的車在車尾揚起的塵：與地面戰的行進揚塵同一個配方（壽命倍率 1，見 `render/groundBattle.ts`） */
const reelTrackDust = createDust(256, 1, smokeTexture)
ctx.scene.add(reelTrackDust.object)
/**
 * 天上的靜止雲朵（`render/solidClouds.ts`，畫不了立體的走 `render/clouds.ts`）。戰鬥由建場（`buildBattleTerrain`）鋪這一場的雲場；
 * 短片換段時由舞台的 `setClouds` 換一批
 */
const clouds = createCloudSky(ctx.renderer, new TextureLoader().load(assetUrl(CLOUD_ATLAS_URL)), skySun(ctx.sky),
  (ctx.sky.material as ShaderMaterial).uniforms['horizon']!.value as Color)
ctx.scene.add(clouds.object)
const blastMist = createWaterMist(undefined, BLAST_PACE, smokeTexture)
ctx.scene.add(blastMist.object)
const blastJets = createWaterJets({
  capacity: 256, life: 1.5 * BLAST_PACE, rise: JET_RISE, alphaFrom: 0.8,
  onFade: (x, y, z, height, radius, slot) => {
    emitMist(blastMist, slot, WATER_BLAST.mistPerJet, WATER_BLAST.mistSize,
      x, y, z, height, radius)
  },
})
ctx.scene.add(blastJets.object)

// 【煙以全解析度直接畫在主場景，不走半解析度通道】那種通道要先把整個場景畫進 4× MSAA 離屏圖、解析顏色與深度、再複製回
// 畫布合成：Iris Xe 上每幀固定多花約 13 ms（深度解析就佔約 5 ms），航母大火與
// 油廠集火實測全解析度都快一倍。而且離屏的 sRGB 圖在線性空間做抗鋸齒混色，
// 遠方細碎的地面會整片變亮，與直接畫到畫布的顏色對不上。

/**
 * 給 `emitBlast` 的那一組。每幀都是同一個物件 —— 熱路徑不配置。
 *
 * 【`splashEvents` 是它自己的，不是 `world` 的】那一格只在**沒有** `jets`
 * 池時才會被寫（`emitCrown` 的退路），而這裡永遠有 —— 給它一個專用的空
 * 通道比接上世界的那一條安全：`world` 要到 `startWorld()` 才存在。
 */
// 【殘骸池要排在火焰之前】引擎火吸附在它的格子上，建回呼時就要拿到錨點
const wrecks = createWrecks(MAX_COMBATANTS, (m) => {
  ctx.scene.remove(m.group)
  m.dispose()
})

const BLAST_POOLS: BlastPools = {
  fireball: blastChunks,
  smoke: blastSmoke,
  dust: blastDust,
  spray,
  splashEvents: createImpacts(),
  glow: blastGlow,
  jets: blastJets,
}
const battleAudioCues = createBattleAudioCues(audio, audioEar, CRASH_BLAST_HEIGHT, playerController)
const blastPresentation = createBlastPresentation({
  BLAST_POOLS, cameraPosition: ctx.camera.position, cameraShake,
  blastLights, muzzleBlast, blastSparks, debris, groundFires,
  fireClouds: solid.fire, dirtBursts: solid.soil, solid,
})

/**
 * 地面戰的小爆炸（砲彈擊中、迫擊砲彈落地）：畫面是 `emitMortarBlast`，聲音是一般爆炸聲
 * （`CUE.Explosion`，與飛機、炸彈同一條路），**當量與畫面同一個 `MORTAR_BLAST_SCALE`** ——
 * 畫面縮小、聲音沒跟著縮的話，一發砲彈聽起來像一顆炸彈。事件在下一幀的 `playCues` 播。
 */
const onGroundImpact = (x: number, y: number, z: number): void => {
  blastPresentation.emitMortarBlast(x, y, z)
  battleAudioCues.queueExplosion(x, y, z, MORTAR_BLAST_SCALE)
}

/** 砲彈落地的暫存：一次一發，`dirt.emit` 吃事件表。模組層建一次，熱路徑不配置 */
const shellLanding = createImpacts(1)
const shellRiverSplash = createImpacts(1)
/**
 * 地面戰的戰車與反坦克砲打偏、砲彈落地：與戰鬥機機槍打到地面**同一套**土柱（`dirt.emit`）——
 * 同一個剔除距離、同一個雪地顏色，落在河面以下就是水柱。大小是機槍的 `SHELL_DIRT_SCALE` 倍
 */
const onShellLanded = (x: number, y: number, z: number): void => {
  // 打偏的土柱與命中爆炸共用落點震動，視覺效果仍走原本的土柱／水花。
  addCannonShake(cameraShake, 'impact', x, y, z, ctx.camera.position)
  pushImpact(shellLanding, x, y, z, 0, 1, 0)
  const c = ctx.camera.position
  dirt.emit(shellLanding, c.x, c.y, c.z, terrain.waterAt, shellRiverSplash, SHELL_DIRT_SCALE)
  solid.splashes.emit(shellRiverSplash, terrain.waterAt, elapsed)
  // 落在河裡：打到水面的聲音；落在地上：彈著聲（都在下一幀的 `playFrame` 播）
  battleAudioCues.noteWaterHits(shellRiverSplash)
  if (terrain.waterAt(x, z) < y) battleAudioCues.noteGroundFireHit(x, y, z, true)
  clearImpacts(shellLanding)
  clearImpacts(shellRiverSplash)
}

/** 槍彈落在河裡的暫存：一次一發，`noteWaterHits` 吃事件表。模組層建一次，熱路徑不配置 */
const bulletLanding = createImpacts(1)
/**
 * 地面戰的步兵槍彈打偏、落地：落在地上是彈著聲，落在河裡是打到水面的聲音（都在下一幀的 `playFrame`
 * 播）。塵土由地面戰自己揚
 */
const onBulletLanded = (x: number, y: number, z: number): void => {
  const w = terrain.waterAt(x, z)
  if (w < y) {
    battleAudioCues.noteGroundFireHit(x, y, z, false)
    return
  }
  pushImpact(bulletLanding, x, w, z, 0, 1, 0)
  battleAudioCues.noteWaterHits(bulletLanding)
  clearImpacts(bulletLanding)
}

/**
 * 一朵火災的迷你爆炸。**船火與地面火共用這一支** —— 配方在
 * `render/firePuff.ts`，靶場（`tools/range.ts`）接的也是它。
 *
 * **在模組層建一次** —— 幀迴圈裡宣告閉包是每幀一次配置。
 */
const emitFirePuff = createFirePuff(BLAST_POOLS, shipFireSmoke)
/** 戰場上久燒的煙：立體的開著就接到煙柱，否則放平面的一朵。**在模組層建一次**，理由同上 */
const burnLong = (x: number, y: number, z: number, age: number): void => {
  if (!solid.smolder(x, y, z, age)) emitFirePuff(x, y, z)
}
const reelFireColumns = createReelFireColumns(BLAST_POOLS, reelFireSmoke)
const battleScenery = createBattleScenery(ctx.scene, {
  glareTexture, smokeTexture, burn: burnLong, impact: onGroundImpact, fired: noteGroundShot,
  landed: onShellLanded, bulletLanded: onBulletLanded,
  gunFired: blastPresentation.emitMuzzleBlast, shelled: blastPresentation.emitShelling,
}, {
  createShipModels, createShipWakes, shipFoamTexture, createGroundModels,
  createSearchlights, createGroundBattle, createBalloonModels,
})

/**
 * 殘骸的引擎火。**同一份配方、小一號** —— 燒的是一具發動機艙，不是整艘
 * 燃燒的軍艦。
 */
const emitWreckSmoke = createFirePuff(
  BLAST_POOLS, wreckFireSmoke, WRECK_FIRE_SCALE, WRECK_FIRE_SMOKE_SCALE, wrecks.anchors,
)
/** 只有火苗：煙由立體的長煙負責 */
const emitWreckFlame = createFirePuff(
  BLAST_POOLS, { ...wreckFireSmoke, emit() {} }, WRECK_FIRE_SCALE, WRECK_FIRE_SMOKE_SCALE, wrecks.anchors,
)
const emitWreckFirePuff: typeof emitWreckSmoke = (x, y, z, anchor = -1) => {
  if (solid.trail(anchor, x, y, z)) emitWreckFlame(x, y, z, anchor)
  else emitWreckSmoke(x, y, z, anchor)
}

const stepEffects = createEffectStepper({
  sparks, dirt, blastSparks, wrecks, debris, emitWreckFirePuff, debrisTrails, spray, BLAST_POOLS,
  splashes: solid.splashes, fireball, steam, shipFireSmoke, wreckFireSmoke, blastJets,
  blastChunks, blastGlow, muzzleBlast, blastEmber, blastSmoke, blastDust, blastMist, flakBursts, blastLights,
  fireClouds, dirtBursts, solid,
})

/**
 * 燒著往下掉的氣球放一朵火。與殘骸的引擎火同一份小號配方，但不吸附錨點 ——
 * 氣球的位置每幀由 `render/balloons.ts` 給。**在模組層建一次**，理由同上。
 */
const burnBalloon = (x: number, y: number, z: number, index: number): void => {
  if (solid.balloon(index, x, y, z)) emitWreckFlame(x, y, z)
  else emitWreckSmoke(x, y, z)
}

/**
 * 每一場結束時要歸零的粒子池。**清單只有這一份。**
 *
 * 【為什麼要有這個陣列與 `resetPools`】換一場有**兩個**入口 ——
 * `enterBattle()`（設定頁的「開始戰鬥」、結算的「再打一場」）與
 * `restartBattle()`（暫停選單的「重新開始」）。原本只有前者列了七行
 * `xxx.reset()`，後者一行都沒有，於是按「重新開始」之後上一場的煙與碎片
 * 會飄在舊位置上等自己過期。
 *
 * **那幾秒不是重點**，重點是「兩個入口、兩份清單」這個結構：下一個人加第
 * 八個池的時候會加到其中一份。抽成一份之後，加池子只要動這個陣列，兩個
 * 入口自動跟上。`test/unit/pool-reset-entrypoints.test.ts` 釘住這件事 ——
 * 它連「入口裡不准再出現 `xxx.reset()`」都一起守，否則兩份清單會再長出來。
 *
 * 【殘骸不在這裡】殘骸池持有飛機模型，必須在 `visuals` 清空**之前**還回去，
 * 那是 `releaseVisuals()` 的責任、順序也不同（見 `enterBattle` 的註解）。
 */
const POOLS = [
  fireball, spray, sparks, dirt, blastSparks, splashes, debris, vortex, flakBursts, wakes,
  blastChunks, blastGlow, muzzleBlast, blastEmber, blastSmoke, blastDust, blastMist, blastJets, reelTrackDust,
  fireClouds, dirtBursts, debrisTrails, solid,
  // 【船火那兩份也在這裡】漏清煙池的話上一場的煙殘留 12 秒；漏清 `shipFires`
  // 更糟 —— 上一場的火點會用同一個船索引附到新一場的船上，燒滿 60 秒
  shipFireSmoke, wreckFireSmoke, shipFires, groundFires, steam, reelFireColumns,
  // 【鏡頭震動也在這裡】跨場狀態、`reset()` 的簽章一樣。漏清的話上一場
  // 最後那一顆炸彈的餘震會接在新一場的第一幀上
  cameraShake, cameraSmoke, bulletHoles,
]

function resetPools(): void {
  for (const p of POOLS) p.reset()
  resetFlakBurstSeed()
  resetFlakBlastSeed()
}

ctx.scene.add(debris.object)

/** combatant 索引 → 機身色。零件用它上色 —— `World` 不需要知道有塗裝這回事。 */
const debrisColorOf = (index: number): number =>
  bodyColorOf(world.combatants[index]!.aircraft.spec)

const presentBattleEvents = createBattleEventPresentation({
  camera: ctx.camera, damageMarks: hudFrame.damageMarks, nearMarks: hudFrame.nearMarks, battleAudioCues,
  sparks, dirt, splashes: solid.splashes, solid, blastPresentation, debris, debrisColorOf, shipFires, groundFires,
  spray, flakBursts, BLAST_POOLS, bulletHoles,
})

// 【依 c.index 索引的內插姿態】直接持有 Visual 的 Vector3/Quaternion 參考，
// 不複製 —— 每幀的內插迴圈寫進那些物件，這裡自然就是最新的。
const renderPositions = aircraftVisuals.positions
const renderQuaternions = aircraftVisuals.quaternions

const rig = new CameraRig()
const cockpit = createCockpitView(ctx)
/** 上一幀鏡頭在不在座艙裡 */
let wasSeated = false

const godCam = createGodCameraState()
/** G 進出兩個方向共用的鏡頭過渡 */
const godBlend = createCameraBlend()
/**
 * 餵給 `stepGodCamera` 的輸入。**重用，不每幀配置** —— 與 `probe`、
 * `relPos` 那一組同一個做法。
 */
const godInput: GodCameraInput = {
  forward: false, back: false, left: false, right: false,
  up: false, down: false, boost: false, lookX: 0, lookY: 0,
}
const { stepPlayerControl, leaveGodView, resetDeathState } = createPlayerControl({
  input, bindings, camera: ctx.camera, rig, playerAi, playerController, aimAssist,
  visuals, godCam, godBlend, godInput, damageMarks: hudFrame.damageMarks, nearMarks: hudFrame.nearMarks, touch,
})
/** 上帝視角的注視點。重用，理由同上 */
const godTarget = new Vector3()
const battleCameraFrameScratch: BattleCameraFrameScratch = {
  bombImpact: BOMB_IMPACT,
  bombStart: BOMB_START,
  bombEye: BOMB_EYE,
  bombPoint: BOMB_POINT,
  godInput,
}
const battleCameraFrameDeps: BattleCameraFrameDependencies = {
  ctx, rig, godCam, godTarget, godBlend, cameraShake,
  scratch: battleCameraFrameScratch,
  surfaceAt: rainGroundAt, cockpit,
  // 【一顆固定的函式】導覽建得比這裡晚
  cameraTaken: () => missionIntro.busy,
}
const battleCameraFrameOutput: BattleCameraFrameOutput = {
  attitude: hudAttitude,
  agl: 0,
  alphaCrit: 0,
  bombState: 'off',
  bombTarget: null,
  releaseOk: false,
  releaseEnv: null,
}
const battleSceneFrameDeps: BattleSceneFrameDependencies = {
  ctx,
  fireCrowd,
  groundFires,
  shipFires,
  steamEmission,
  muzzles,
  turretBarrels,
  turretMuzzles,
  flareLights,
  stepEffects,
  battleScenery,
  blastPresentation,
  wakes,
  vortex,
  spray,
  orderMarkers,
  getObjectiveRing: () => objectiveRing,
  sceneWeather,
  solid,
  emitFirePuff,
  burnBalloon,
  rainGroundAt,
  isStillCamera,
  renderPositions,
  renderQuaternions,
}

/** HUD 投影用的暫存向量；投影距離取 1000 m，遠到視差可以忽略。 */
const probe = new Vector3()
const HUD_PROJECT_DISTANCE = 1000
const fillContacts = createContactFeed({
  hudFrame, camera: ctx.camera, visuals, projectDistance: HUD_PROJECT_DISTANCE,
  // 讀當下的 `battle.rules`：返航節拍換掉規則之後就沒有主要目標
  isObjective: (c) => isObjectiveAircraft(c, battle.rules, world.groundTargets),
  isUnaware: (c, me) => c.controller instanceof AiController && !c.controller.aware(me.index),
  sky: () => world.sky,
})
const bombSightHudScratch: BombSightHudScratch = {
  probe,
  bombNdc: BOMB_NDC,
  noseH: NOSE_H,
  torpedoDirection: TORP_DIR,
  runWorld: RUN_WORLD,
  runNdc: RUN_NDC,
  runZ: RUN_Z,
  bombPoint: BOMB_POINT,
}
const bombSightHudDeps: BombSightHudDependencies = {
  ctx,
  scratch: bombSightHudScratch,
  noseHorizontal,
  projectDistance: HUD_PROJECT_DISTANCE,
}
const battleFlightHudDeps: BattleFlightHudDependencies = {
  ctx,
  probe,
  cameraShake,
  godCam,
  playerAi,
  touch,
  arena,
  projectDistance: HUD_PROJECT_DISTANCE,
  playerController,
}

/**
 * `fillMarkers` 的投影回呼。**綁在模組層建一次** —— 幀迴圈裡宣告一個閉包
 * 是每幀一次配置，與 `World.dropOne` 綁成欄位是同一條理由。
 */
const projectMarker: MarkerProject = (x, y, z, out) => {
  probe.set(x, y, z).project(ctx.camera)
  out.x = probe.x * ctx.camera.aspect
  out.y = probe.y
  return probe.z >= 1
}
/** 餵給 `fillMarkers` 的池清單。就地換內容，不每幀造一個陣列 */
const MARKER_POOLS: DisplayPositionPool[] = []
/**
 * 船的標記畫在模型的最高點。**桅杆不在任何碰撞盒裡** —— 用
 * `world/ships.ts` 推出來的高度只有模型的三分之一到一半。
 */
const shipMarkerTop: ShipMarkerTop = (s) => shipModelTop(s.cls.id)
/**
 * 主要目標的判定與量距基準點。判定讀 `battle.rules`（返航節拍會換掉它）；
 * `ref` 每幀抄一次，與接觸點的 `refPos` 相同
 */
const markerObjectives: MarkerObjectives & { ref: Vector3 } = {
  ship: (s) => isObjectiveShip(s, battle.rules),
  ground: (t) => isObjectiveGround(t, battle.rules),
  ref: new Vector3(),
  // 每次讀當下的鏡頭：望遠會改 FOV
  get tanHalfFov() { return Math.tan((ctx.camera.fov * Math.PI) / 360) },
}
const battleHudMarkersDeps: BattleHudMarkersDependencies = {
  markerPools: MARKER_POOLS,
  markerObjectives,
  projectMarker,
  shipMarkerTop,
}
/** 世界目標照常讀當下戰局，彈藥標記與模型共用這一幀的內插位置。 */
const battleMarkerWorld = {
  get ships() { return world.ships },
  get groundTargets() { return world.groundTargets },
  bombs: bombVisuals.frame,
  torpedoes: torpedoVisuals.frame,
}

let propRotation = 0

/**
 * 重生：重置飛機並把瞄準點放回機首。
 *
 * 【只在開新的一場或重新開始時呼叫】玩家陣亡不重生 —— M9 起改為接手僚機。
 */
function respawnPlayer() {
  const p = battle.player
  // 【速度讀這一席的 `spawnTas`，高度讀 cfg】開局速度逐機種（見 `setup.ts`
  // 的 `openingTas`），`cfg.tas` 只是戰鬥機的那一個值 —— 拿它重生轟炸機會
  // 超過 vne。高度是全場一個值，沒有逐機種的版本
  p.aircraft.respawn(input.aimWorld, battle.cfg.altitude, p.spawnTas)
  // 【位置、機首與速度回到開局的那一組】reset 一律朝 −Z；藍隊朝別的方向出生時（德 M3 朝東、
  // 德 M4 朝南）少了這一步，玩家開場就背對目標。瞄準點跟著機首
  settleAtSpawn(battle, p)
  input.aimWorld.set(0, 0, -1).applyQuaternion(p.aircraft.state.orientation)
  // 【搖桿放回中心】新的一場與兩條重開路徑都經過這裡，而它們直接把玩家控制器裝上座位，
  // 不經過 `playerControl` 的交還分支 —— 上一場最後壓著的桿量會接著飛
  centreStick(input)
  p.hp = p.aircraft.spec.hp
  p.alive = true
  p.cooldowns.fill(0)
  // 清掉墜海前那一下扭轉留在相機上的落後量與自由視角角度
  rig.snapTo(input.aimWorld)
  // 撞海前八成正在拉大 G；不清掉的話重生後畫面還是黑的
  resetGEffect()
  // 上一條命的紅邊不屬於這一條命
  resetDamageMarks(hudFrame.damageMarks)
  resetDamageMarks(hudFrame.nearMarks)
}

/** 由顯示資源管理器與殘骸池各自釋放持有的模型。 */
function releaseVisuals(): void {
  aircraftVisuals.clear(wrecks)
}

/**
 * 整批重建模型。換一場與 R 重開都走這裡。
 *
 * 【為什麼 R 也要整批重建，而不是只把 `wrecked` 旗標清掉】殘骸池**仍然
 * 持有**上一批被接管的模型，而且會在它們沉到水下時呼叫回收回呼 ——
 * 那時那個模型已經是一架活著的飛機的模型了，於是活人的飛機憑空消失。
 * 這是 M9 留下的缺陷；`wrecks.reset()` 到 M10 才存在，這裡才修得掉。
 */
function rebuildVisuals(): void {
  releaseVisuals()
  aircraftVisuals.sync(world.combatants, battle.cfg.liveries)
  for (const [c, v] of visuals) bulletHoles.prepare(c.aircraft.spec.id, v.model.group)
  syncBombLoad()
  fitCameraToPlayer()
}

/**
 * 把還沒有模型的座位補上。**只建新的那幾具**，場上既有的一律不動。
 *
 * 【為什麼不能沿用 `rebuildVisuals`】那一支會先 `releaseVisuals()` ——
 * 戰鬥進行到一半呼叫它，殘骸池持有的模型會被抽走（正在冒煙的殘骸憑空消失）、
 * 全場的內插暫存換成新物件、玩家的相機重新對焦。增援只是多了幾個座位，
 * 那三件事一件都不該發生。
 *
 * 【判準是長度差而不是 `reinforce` 的回傳值】增援只從尾端加座位，所以
 * 「哪幾個座位還沒有模型」比兩個長度就答得出來。而 `reinforce` 是
 * `stepBeats` 在 `stepBattle` 裡面呼叫的 —— 要把那組索引傳出來，得在
 * 物理層開一條只為畫面存在的回呼。
 *
 * 【必須在下一個物理子步之前做完】幀尾的內插迴圈是 `visuals.get(c)!` ——
 * 少一具模型不是畫面缺一架，是當場拋錯。
 */
function syncVisuals(): void {
  aircraftVisuals.sync(world.combatants, battle.cfg.liveries)
}

/**
 * 第三人稱的距離與高度跟著機種的翼展走（見 `thirdPersonFor`）。
 *
 * 【為什麼與眼點分開一個函式】眼點來自**幾何**（量出來的座艙位置），
 * 距離來自**氣動 spec**（翼展）。兩者的來源不同，換機時要一起做但理由
 * 各自成立 —— 合成一行的話，日後有人只改其中一邊就會靜靜地漏掉另一邊。
 */
function fitCameraToPlayer(): void {
  const fit = thirdPersonFor(player.aircraft.spec.wing.span)
  rig.options.thirdDistance = fit.distance
  rig.options.thirdHeight = fit.height
}

function leaveBattle(): void {
  cockpit.leave(input)
  cameraSmoke.reset()
  audio.stopAll()
  missionIntro.stop()
  battleAudioCues.clear()
  resetAudioState()
  tutorialPending = []
  tutorialOpen = false
  ignoreNextUnlock = false
  releaseVisuals()
  battleScenery.releaseGroundBattle()
  // 【圓環要移出場景】不移的話回到主選單，那個環還浮在選單的背景海上
  ctx.scene.remove(objectiveRing.object)
  // 【記分板要一起收】`stepAndDrawBattle` 不再跑，結算板會就這樣留在
  // 選單上面 —— 從結算按「回設定頁」時看得最清楚
  input.scoreboardHeld = false
  scoreboard.setVisible(false)
  boardActions.hidden = true
  boardEl.classList.remove('finished')
  clearBattleScenery()
  // 短片下一幀換段時放它自己的雲；機庫沒有雲
  clouds.clear()
  // 回到選單：短片的風
  Object.assign(SMOKE_WIND, REEL_WIND)
}

/**
 * 收掉這一場的船、地面單位、探照燈、氣球與雨。**下一場開打時本來就會重建**，
 * 這裡只是不讓它們留在選單的短片裡 —— 上一場的艦隊會開進短片的畫面。
 */
function clearBattleScenery(): void {
  dryLens()
  battleScenery.clearModels()
  sceneWeather.clear()
}

/**
 * 選單短片要的地形：與現在的不同才重建。短片每換一段都叫它（在暗場裡），
 * 所以從戰鬥回到選單也由它換回來
 */
function setMenuTerrain(kind: ReelTerrainKind, site?: ReelSiteRequest): void {
  const siteKey = site?.key ?? null
  if (terrainKind === kind && terrainSiteKey === siteKey) return
  terrainKind = kind
  terrainSiteKey = siteKey
  ctx.scene.remove(terrain.object)
  terrain.dispose()
  terrain = createTerrain(terrainKind, terrainGfx(), site?.layout)
  ctx.scene.add(terrain.object)
}

/**
 * 重開這一場：同樣的設定、同樣的座位，名字重抽、戰績歸零。
 *
 * 暫停選單的「重新開始」走這裡。
 *
 * 【為什麼不是直接呼叫 `enterBattle`】那會換掉整個 `Battle` 與地形。
 * `resetBattle` 重抽名字、戰績歸零、把被接手過的座位還給 AI；留在同一場的好處
 * 是玩家的座位與設定原封不動，而且不必繞一圈選單。
 *
 * 【與新建一場不等價】AI 控制器的目標、決策計時與規則閂鎖不歸零，第二場的
 * AI 帶著第一場的狀態開打（`docs/backlog.md` §2.22）。
 *
 * 【重開整場而不是只重生自機】20v20 裡「只有我復活、戰場停在半場」是一個
 * 說不通的狀態。
 */
function restartBattle(): void {
  // 【重開也要有橫幅】橫幅在換成另一句時才出現，上一場留下的要清掉
  resetMissionBanner()
  // 物理時間從頭算，上一場換語言的時刻對這一場沒有意義
  hudFrame.reportTypedBefore = -1
  // 【上一場的聲音不帶過來】爆炸的尾巴、延遲中的遠方爆炸、裝填的邊緣都清掉
  audio.stopAll()
  battleAudioCues.clear()
  resetAudioState()
  // 【有波次的一場整個重建】`resetBattle` 只把飛機放回出生點：已經進場的
  // 增援會留在場上，而節拍狀態全部是 `done` —— 第二波不會再來，第二輪
  // 因此是一場從頭就滿編、什麼都不會發生的仗。
  // 所以是重建，不是截斷。
  //
  // 【地形不重建】它是關卡設計的一部分，這一場並沒有換關卡。
  if (battle.beatStates.length > 0) {
    releaseVisuals()
    resetPools()
    resetArena()
    startWorld(battle.cfg)
    // 【強制清，理由與下面那條相同】`playerAi` 跨場重用，而地形沒換 ——
    // 參考比對會跳過它
    wireBattleAi(world, battle.cfg.tuning, player, playerAi, aiTerrain, true)
    beginMissionIntro()
    return
  }
  resetBattle(battle)
  playerAi.pilot = createPilot(battle.seed, battle.playerSeat)
  // 【砲塔回正前方】這一條路不重建地面模型，上一場最後的砲塔角度會留著
  battleScenery.groundModels?.resetTurrets()
  // 【池子也要清】少了這一行，上一場的煙（最多 3.1 s）、碎片（1.5–2 s）、
  // 水柱（~2.1 s）會飄在舊位置上等自己過期。殘骸不在其中 —— 下面的
  // `rebuildVisuals` 會把殘骸池持有的模型還回去。
  resetPools()
  setPlayer(battle.player)
  // 【模型整批重建】只把 `wrecked` 旗標清掉是不夠的 —— 見 `rebuildVisuals`
  rebuildVisuals()
  leaveGodView()
  respawnPlayer()
  // 【強制清，不能靠參考比對】重開一場不換 terrain，所以 wireBattleAi 的
  // ctl.terrain === terrain 會跳過 —— 上一場「我正在繞第 17 座島」的承諾
  // 就這樣帶進了新的一場
  wireBattleAi(world, battle.cfg.tuning, player, playerAi, aiTerrain, true)
  resetArena()
  beginMissionIntro()
}

/**
 * 重建整場戰鬥。設定頁的「開始戰鬥」與結算的「再打一場」都走這裡。
 *
 * 【順序不可調換】先把上一場的東西還回去（殘骸池持有模型，必須在
 * `visuals` 清空之前歸零），再建新的世界，最後才建模型 —— 模型是依
 * 新的 `combatants` 建的（M10 spec §5.3、§5.5）。
 */
function enterBattle(): void {
  // 【再打一場也要有橫幅】橫幅在換成另一句時才出現，上一場留下的要清掉；
  // 結算的「再打一場」走的是這裡，不是 `restartBattle`
  resetMissionBanner()
  hudFrame.reportTypedBefore = -1
  // 1. 上一場的模型全部還回去（殘骸池持有的也在裡面）
  releaseVisuals()
  // 2. 其餘的池子歸零
  resetPools()
  buildBattleTerrain()
  startWorld(battleConfig())
  beginMissionIntro()
}

/**
 * 同一件事的非同步版本：**每一段之間蓋著載入畫面、讓瀏覽器畫一次進度**，最後
 * 先把整個場景的著色器編好，第一幀就不會再卡一下。
 *
 * 【為什麼 `loadingBattle` 要蓋整段】`frame` 在載入期間照樣每幀跑，而第一場
 * 的 `battle` 要到 `startWorld` 才存在 —— 沒擋的話那幾幀會對 undefined 推進戰鬥。
 */
/** 這一場玩家那架飛機的全部教學卡。機種與掛載在 `startWorld` 之後才定 */
function playerTutorials(): Tutorial[] {
  return tutorialsFor(player.aircraft.spec.role, playerLoadout?.kind ?? null, input.bombRelease)
}

/** 進戰鬥、重新開始時世界的聲音從靜音淡入的長度，s */
const BATTLE_FADE_IN = 1

/** 這一場的進度分配，`loadBattle` 開頭照地圖定 */
let loadPlan = battleLoadPlan('sea')

/** 這台電腦比 `battleLoadPlan` 的時間慢幾倍。每進一場照實際花的時間重估，給下一場用 */
let loadPace = 1.5

function battleLoadStep(label: BattleLoadStep): Promise<void> {
  const { from, to, ms } = loadPlan[label]
  // 滑到九成就停著等：預估得太快時，滿格不該先到
  return loading.step(label, from, { to: from + (to - from) * 0.9, seconds: ms * loadPace / 1000 })
}

/** 這一步裡面走了幾成（0…1） */
function battleLoadWithin(label: BattleLoadStep, f: number): void {
  const { from, to } = loadPlan[label]
  loading.set(label, from + (to - from) * f)
}

/** 座艙在載入畫面後面畫一次，第一次按 C 才不會卡。沒有內裝的機種不做事 */
function drawCockpitOnce(position: Vector3, orientation: Quaternion): void {
  if (!cockpit.ready(player.aircraft.spec)) return
  cockpit.update(player, position, orientation, 0, sceneWeather.rain !== null, 0)
  // 彈孔在座艙裡用自己的一份材質；不先畫過，坐在裡面第一次中彈會卡兩百毫秒。下一幀就換回真的
  cockpit.showHoles(bulletHoles.sample, bulletHoles.pitMaterial)
  cockpit.seat(ctx.camera, position, orientation)
  if (ctx.hdr !== null) ctx.draw(ctx.scene, ctx.camera, cockpit.overlay)
  else cockpit.overlay(null, null)
}

async function loadBattle(): Promise<void> {
  loadingBattle = true
  tutorialPending = []
  loadPlan = battleLoadPlan(battleTerrainKind())
  const started = performance.now()
  loading.show()
  try {
    await loading.hold()
    await battleLoadStep('loading.clear')
    // 與 `enterBattle` 同樣的第 1、2 段
    resetMissionBanner()
    hudFrame.reportTypedBefore = -1
    releaseVisuals()
    resetPools()
    // 【佈景 GLB 進場才載】見 `preloadTerrainScenery`。只有洛伊納與波爾塔瓦
    // 要等，其餘地形是 no-op
    await battleLoadStep('loading.scenery')
    await preloadTerrainScenery(battleTerrainKind())
    await battleLoadStep('loading.terrain')
    buildBattleTerrain()
    await battleLoadStep('loading.forces')
    // 【任務卡指定的塗裝變體先載好】`buildAircraft(spec, variant)` 是同步的，樣板要在 `startWorld`
    // 建模型之前就在快取裡；沒指定的任務與遭遇戰是 no-op
    const cfg = battleConfig()
    await preloadLiveryVariants(cfg.liveries)
    startWorld(cfg)
    await battleLoadStep('loading.cockpit')
    await prepareCockpit()
    // 【地面與植被在載入畫面裡備好】田色的三張貼圖第一次烘、烘圖的著色器第一次編，
    // 植被每幀只補十幾格 —— 留到開場的話第一幀卡半秒，接著兩秒樹一片片長出來。
    // 以玩家的出生點（開場第一幀地形跟著的那一點）先更新一次、把植被排乾
    await battleLoadStep('loading.fields')
    const spawn = player.aircraft.state.position
    terrain.update(elapsed, spawn.x, spawn.z)
    await battleLoadStep('loading.vegetation')
    terrain.settle?.()
    // 【機種與掛載在 startWorld 之後才知道】這架飛機還沒看過的卡；暫停時的
    // 「教學」按鈕看不看得到也在這時決定
    tutorialPending = unseenTutorials(playerTutorials(), readSeenTutorials())
    menu.setTutorialHelp(playerTutorials().length > 0)
    // 【音效在開場就開始背景下載】大多數時候這裡已經載完，等一下就過。
    // 沒載完時這是唯一還要連網的一步，所以進度條給它一整段，每載完一支推一格
    await battleLoadStep('loading.audio')
    await audio.load((done, total) => {
      battleLoadWithin('loading.audio', fileFraction(done, total))
    })
    // 【立體煙的資料要在編著色器之前到】晚到的話第一次爆炸才編，那一幀會卡
    await readyBlasts(() => loading.set('loading.effects', loadPlan['loading.audio'].to))
    await clouds.load()
    await battleLoadStep('loading.shaders')
    // 船與地面單位擺到定位，會動的砲塔這時才有數量；數量是 0 的東西畫了等於沒畫
    battleScenery.shipModels?.update(world.ships, () => {}, 0, undefined, spawn)
    battleScenery.groundModels?.update(world.groundTargets, spawn, 0, null, battleScenery.searchlights)
    ctx.camera.position.copy(spawn)
    ctx.camera.quaternion.copy(player.aircraft.state.orientation)
    const endRehearsal = solid.rehearse(ctx.camera)
    clouds.prepare(ctx.scene, ctx.camera, visuals.get(player) === undefined ? [] : [visuals.get(player)!.model.group])
    await warmBattleGraphics(ctx, battle.cfg, spawn, player.aircraft.state.orientation, cameraSmoke,
      () => battleLoadStep('loading.view'), (f) => battleLoadWithin('loading.view', f),
      () => drawCockpitOnce(spawn, player.aircraft.state.orientation))
    endRehearsal()
    const planned = BATTLE_LOAD_STEPS.reduce((n, s) => n + loadPlan[s].ms, 0)
    loadPace = Math.min(8, Math.max(0.5, (performance.now() - started) / planned))
    await loading.finish('brief.go')
  } finally {
    loadingBattle = false
    loading.hide()
  }
  // 【載入畫面收掉才淡入】載入期間 context 開著；在前面淡的話，戰場出現時
  // 淡入已經走完，引擎聲還是一下子衝出來
  audio.fadeIn(BATTLE_FADE_IN)
  beginMissionIntro()
}

/**
 * 這一場的地形種類。
 *
 * 【任務的地形是關卡設計的一部分】它寫在卡片上：太平洋那幾關要海面、帝國本土
 * 那一關要內陸。共用遭遇戰那一個「上一次選了什麼」的話，打完一場純海面遭遇戰
 * 再點任務卡，任務會靜靜地變成海面
 */
function battleTerrainKind(): TerrainKind {
  return mode === 'mission' && pendingMission !== null
    ? pendingMission.battle.terrain
    : setup.terrain
}

/**
 * 建場的第 3 段：地形、時段與界。
 *
 * 【佈景 GLB 要先載好】洛伊納與波爾塔瓦的地形同步地從快取拿佈景；`loadBattle`
 * 先 await `preloadTerrainScenery`。同步的 `enterBattle`（只有 `__drill` 在用）
 * 沒有那一步，換成那兩種地形會當場丟「還沒載入」。
 */
function buildBattleTerrain(): void {
  // 3. 地形重建。種類沒變也重建 —— 那條路徑因此每一場都在走，不是一條
  //    等著被第一次使用的死碼（M10 spec §5.3）
  terrainKind = battleTerrainKind()
  terrainSiteKey = null
  ctx.scene.remove(terrain.object)
  terrain.dispose()
  terrain = createTerrain(terrainKind, terrainGfx())
  ctx.scene.add(terrain.object)
  // 【時段與地形同一個來源】任務讀卡片（省略 = 正午），遭遇戰讀玩家在編組頁
  // 選的那一格。天空、霧、三盞燈與海一次換完 —— 分開叫的話漏掉海的症狀是
  // 「黃昏的天配中午的海」，而且不會有東西報錯
  const timeOfDay = mode === 'mission' && pendingMission !== null
    ? pendingMission.battle.timeOfDay ?? 'noon'
    : setup.timeOfDay
  applyTimeOfDay(ctx, terrain, timeOfDay, terrainKind)
  // 換了一個場景：自動曝光直接取這一場的亮度，不從上一幕慢慢適應過來
  ctx.hdr?.exposure.snap()
  // 子彈打進地面的顏色跟著地圖：雪原噴雪粉夾泥土，其他噴土
  dirt.setSurface(dirtSurfaceOf(terrainKind))
  sceneWeather.reset(timeOfDay)
  // 煙的材質不是 three 內建受光材質；時段換完要把同一顆太陽同步進 shader。
  syncFireSmokeLighting()
  resetArena()
  // 【風在建地圖時定一次】只吹煙與塵、只是畫面。重開不重建地形，風也不換
  windOf((Math.random() * 0x100000000) >>> 0, SMOKE_WIND)
  // 雲場鋪在這一場的界上，所以排在 `resetArena` 換好 `arenaBounds` 之後
  const card = mode === 'mission' ? pendingMission : null
  battleClouds = cloudFieldSpecs(
    card !== null ? card.battle.clouds : skirmishCloudField(terrainKind, timeOfDay),
    arenaBounds,
    card !== null ? card.id : `skirmish:${terrainKind}:${timeOfDay}`,
  )
  clouds.set(battleClouds, paletteOf(timeOfDay, terrainKind))
}

/** 這一場鋪的雲（世界座標）。只給量測出口 `__clouds` 讀 */
let battleClouds: readonly CloudSpec[] = []

/** 這一場的雲（**量測出口**）：雲底中心與半徑，m。拍逆光要把雲擺在鏡頭與太陽之間 */
;(window as unknown as Record<string, unknown>)['__clouds'] = (): readonly CloudSpec[] => battleClouds

/** 雲的逆光（**量測出口**）：`rim`、`power`、`dark` 就地改（`CLOUD_BACKLIT`），回傳目前的值 */
;(window as unknown as Record<string, unknown>)['__cloudBack'] = (
  next?: { rim?: number; power?: number; dark?: number },
) => {
  const v = CLOUD_BACKLIT_UNIFORM.value
  v.set(next?.rim ?? v.x, next?.power ?? v.y, next?.dark ?? v.z)
  return { rim: v.x, power: v.y, dark: v.z }
}

/**
 * 建場的第 4 段要的設定。【兩條路各自有唯一的設定入口】遭遇戰走
 * `battleConfigFrom`、任務走 `missionConfigFrom` —— 難度 VETERAN 都在那兩個
 * 函數裡套
 */
function battleConfig(): BattleConfig {
  return drillConfig !== null
    ? drillConfig
    : mode === 'mission' && pendingMission !== null
      ? missionConfigFrom(pendingMission)
      : battleConfigFrom(setup)
}

/**
 * 依一份設定建起新的世界，並接好所有跨場重用的東西。
 *
 * **`enterBattle` 與有波次的「重新開始」共用這一段。**地形與界不在裡面 ——
 * 重開一場不換地形，而換場才需要重建它。
 */
function startWorld(cfg: BattleConfig): void {
  resetAudioState()
  battle = createBattle(playerController, cfg)
  // 【點光源在開場掛好，整場不變】見 `battle/battleLights.ts`。`add` 對已經掛著
  // 的物件是冪等的，`remove` 對沒掛的也是
  if (battleLights(cfg).flares) ctx.scene.add(flareLights.object)
  else ctx.scene.remove(flareLights.object)
  blastLights.reset()
  battleStartedAt = elapsed
  battleScoreboard.reset()
  world = battle.world
  /**
   * 撞地判定，套用於**所有**飛機。
   *
   * 【M5 起擴及全部】M2 到 M4 只對玩家做，理由是「靶機在固定高度巡航，
   * 不會撞海」。20v20 裡總有人會被打到失控——不補的話會出現在海面下
   * 繼續飛的飛機（M5 spec §1.1）。
   *
   * 判定高度讀 `terrain.collisionHeightAt`：海面是平的、**不吃時間**，浪只是
   * 視覺。所以撞海與幀率、海浪動畫都無關。
   */
  const seaCrash = flatSeaCrashPolicy(terrain.collisionHeightAt)
  world.crashPolicy = (c) => {
    // 【比 combatant，不是比 controller】玩家按 I 交給 AI、或進上帝視角時，
    // 這一架的 `controller` 會被換成 `playerAi` —— 比 controller 的話那時候
    // 倒數歸零殺不掉人
    if (arenaKills(arena, c === player)) return true
    return seaCrash(c)
  }
  // 【彈丸的陸地】撞到山就爆火花並回收。玩家、AI 與砲塔的槍全部走同一個
  // 彈丸池，所以這一行就涵蓋三者
  world.land = terrain.land
  // 【雲與太陽擋視線】與畫面上同一批雲、同一顆太陽；暴風雨的太陽在雲上面，夜裡那顆是月亮
  const sightTime = mode === 'mission' && pendingMission !== null ? pendingMission.battle.timeOfDay ?? 'noon' : setup.timeOfDay
  const sightPalette = paletteOf(sightTime, terrainKind)
  world.sky = new SkySight({
    clouds: battleClouds, cover: sightPalette.id === 'storm',
    sun: sightPalette.id === 'storm' || sightPalette.id === 'night' ? null : paletteSunDir(sightPalette, new Vector3()),
  })
  // 【炸彈的地面與水面】與 `crashPolicy` 同一個注入方式：規則的權威在
  // `render/terrain.ts`，`World` 不抄第二份。放在這裡就自動涵蓋換地形 ——
  // 這一段每一場都重跑
  world.groundAt = terrain.collisionHeightAt
  world.waterAt = terrain.waterAt
  // 【地面目標要在地形接上之後才落地】建戰鬥時 groundAt 還是 0
  settleGroundTargets(world.groundTargets, world.groundAt)
  // 【氣球同一個理由】地面絞車的錨點照地形取高度；AI 的山跟著這一場的氣球建
  settleBalloons(world.balloons, world.groundAt)
  balloonHillSet = world.balloons.length > 0 ? balloonHills(world.balloons, terrain.islands) : null
  aiTerrain = balloonHillSet === null
    ? terrain
    : { islands: balloonHillSet.islands, land: terrain.land }
  setPlayer(battle.player)
  rebuildVisuals()

  battleScenery.rebuild(world, pendingMission?.battle.theater, battle.cfg.groundLivery, pendingMission?.battle.ambientFog)

  // 5. 撤離圓環。【比照地形每一場都重建】那條路徑因此每一場都在走，不是
  //    一條等著被第一次使用的死碼。沒有撤離點的一場就是建了不加進場景 ——
  //    `hasTarget` 是唯一的判準，`mode` 不參與（殲滅任務也沒有環）
  ctx.scene.remove(objectiveRing.object)
  objectiveRing.dispose()
  objectiveRing = createObjectiveRing()
  if (battle.mission.hasTarget) ctx.scene.add(objectiveRing.object)

  playerAi.board = battle.board
  playerAi.selfIndex = player.index
  playerAi.setDecisionPhase(player.index / world.combatants.length)
  /**
   * 【難度也要給】`createBattle` 的接線迴圈只走 `combatants` 上的
   * `AiController`，而玩家座位掛的是**手動**控制器 —— 代飛這一顆從來不在
   * 那個迴圈裡。漏掉的話它留在 `AiController` 的預設 `ACE`（反應延遲 0），
   * 場上其他每一架卻是關卡指定的 `VETERAN`（0.3 s）。
   *
   * 【為什麼這個漏接很難發現】它不會報錯、不會掉幀，只是讓代飛比友軍反應
   * 快三成秒。實測代價是**離線探針與遊戲跑出兩條完全不同的軌跡** —— 探針
   * 把 `AiController` 當成玩家座位的 controller 傳進 `createBattle`，於是
   * 它拿得到 `VETERAN`。同一張卡、同樣從 t=0 代飛，一邊谷底低 263 m、
   * 一邊低 697 m，而我一度以為那是混沌。
   */
  playerAi.profile = cfg.aiProfile
  playerAi.pilot = createPilot(battle.seed, battle.playerSeat)
  // 【任務目標也要給代飛】玩家座位的手動控制器不經過 createBattle 的 AI 接線。
  // 省略時寫回 null，避免跨關沿用上一張卡的地面優先目標。
  playerAi.priorityGroundUnit = cfg.tuning.priorityGroundUnit ?? null
  playerAi.airOnly = cfg.tuning.airOnly === true
  // 【戰術狀態也要清】`playerAi` 是跨關卡重用的同一顆。少了這一行，上一場
  // 【重現一場戰鬥的鑰匙】種子是 `Math.random()` 抽的，不印出來就永遠
  // 找不回這一場。（設定, 種子, 秒數, 座位）四樣湊齊，無頭環境就能把
  // 同一場逐位元重跑 —— 人工試飛回報異常行為時，那是唯一的復現途徑。
  //
  // 【種子決定飛行員】名字與每一架 AI 的個性（`createPilot`）都由它來，它是
  // `createBattle` 唯一的非決定性輸入。
  //
  // 【印 `battle.cfg` 而不是 `setup`】任務模式下 `setup` 是**遭遇戰**的設定，
  // 與這一場毫無關係 —— 那會讓這把鑰匙在最需要它的時候（任務出問題）失效。
  console.log(
    `[戰鬥] 種子 ${battle.seed}　${mode === 'mission' ? pendingMission?.id ?? '?' : '遭遇戰'}`
    + `　藍 ${sideSummary(battle.cfg.units, 'blue')}`
    + `　紅 ${sideSummary(battle.cfg.units, 'red')}`
    + `　規則 ${battle.cfg.rules.kind}　玩家座位 #${player.index}`
    // 【場地與開場高度也是鑰匙的一部分】兩者都是設定，而且都會改變這一場
    // 長什麼樣 —— 少了它們，「同一場逐位元重跑」就不成立
    + `　場地 ${terrainKind}　開場 ${battle.cfg.altitude} m`,
  )
  telemetryAt = 0
  // 【命令的計數也要歸零】不歸零的話「第 87 張」會跨場累積，那個數字
  // 從此不能拿來比較
  orderTelemetry.reset()
  respawnPlayer()
  resetDeathState()
  // 【殘留的旗標要清】它是單幀旗標，但只有戰鬥中的分支會消費它 ——
  // 留著的話新的一場開頭第一幀就被彈進暫停選單
  input.pointerLockLost = false
  input.pauseRequested = false
  // 【吸住的目標是上一場的索引】
  aimAssist.reset()
  // 【上帝視角的殘留同理】上一場按著 G 進主選單的話，新的一場會直接開在
  // 上帝視角、鏡頭停在舊世界的座標上
  leaveGodView()
}

/**
 * 每 `TELEMETRY_PERIOD` 秒印一行玩家那一架的狀態。
 *
 * 【印的是玩家那一架，不是全場】全場 40 行會把 console 淹掉，而回報者
 * 看的永遠是自己跟拍的那一架。要看別架就用（種子, 秒數）重跑。
 *
 * 【AI 代飛時才有意圖可印】玩家自己飛的時候 `controller` 不是
 * `AiController`，那幾欄留白 —— 這也順便標示出「這一段是誰在飛」。
 */
function logTelemetry(): void {
  const a = player.aircraft
  const v = a.state.velocity
  const speed = v.length()
  const gamma = speed > 1e-3 ? Math.asin(Math.max(-1, Math.min(1, v.y / speed))) * (180 / Math.PI) : 0
  const ctl = player.controller
  const ai = ctl instanceof AiController ? ctl : null
  console.log(
    `[t=${elapsed.toFixed(0)}s] #${player.index}`
    + `　${(a.diag.aero.tas * 3.6).toFixed(0)} km/h`
    + `　${a.state.position.y.toFixed(0)} m`
    + `　航跡 ${gamma.toFixed(0)}°`
    + (ai === null ? '　（玩家操縱）' : `　${ai.intent}/${ai.mode}`
      + `　目標 ${ai.target === null ? '無' : '#' + world.combatants.findIndex((c) => c.aircraft === ai.target)}`
      + `　命令 ${orderTelemetry.label(ai.order, elapsed, a.state.position, player.index, battle.flights, battle.commandUnits)}`),
  )
}

// 【上限 12 步】20 fps 以上世界照原速走，更慢才變成慢動作
const loop = new FixedStepAccumulator({ stepHz: 240, maxSubsteps: 12, maxFrameSeconds: MAX_FRAME_SECONDS })
let lastTime = performance.now()
let elapsed = 0
const {
  fillMissionHud, resetMissionBanner, holdMissionBanner, setMissionHudLanguageTime,
} = createMissionHud(hudFrame, audio, t)
/** 這一場從 `elapsed` 的哪一刻開始 —— `elapsed` 是全域幀鐘，跨場不歸零 */
let battleStartedAt = 0
/** 分出勝負之後經過的真實秒數（不放慢）；打鬥中是 0。慢動作與結算板的時機看它 */
let sinceBattleEnd = 0
/**
 * 下一次印遙測的時間，s。
 *
 * 【為什麼是週期而不是按鍵】人工試飛看到異常時，手已經在操縱上了 ——
 * 要他再按一個鍵去標記，那一刻就過去了。定期印讓他事後往回捲就找得到。
 */
let telemetryAt = 0
const TELEMETRY_PERIOD = 15

const orderTelemetry = createOrderTelemetry()

// ── 音效 ─────────────────────────────────────────────────────────────
//
// 【子步只記、每幀才播】世界的事件在物理子步裡就被清掉，所以要在子步裡讀；
// 但 240 Hz 裡不碰 Web Audio —— `queueAudioCues` 只寫五個數字進佇列，
// `updateAudio` 每一幀在鏡頭定位之後才播（距離、延遲、低通都量到 `audioEar`）。

const listenerMotion = createListenerMotion()
const camVel = listenerMotion.velocity
const aircraftLoopAudio = createAircraftLoopAudio(audio, audioEar, camVel)
const groundVehicleAudio = createGroundVehicleAudio(audio, audioEar)
const flightAudio = createFlightAudio(audio, audioEar, input, {
  playHeavyHit: battleAudioCues.playHeavyHit, teamSlot, gun: playerController,
})

/**
 * 上一幀的狀態全部歸零。開戰、離開、接手僚機時呼叫 —— 不歸零的話，
 * 上一架正在裝填、新的這一架沒有，會誤播「裝填完成」。
 */
const battleAudio = createBattleAudioController({
  audio, cannonAudio, listenerMotion, flightAudio, aircraftLoopAudio, groundVehicleAudio, battleAudioCues,
  cameraPosition: ctx.camera.position, ear: audioEar, renderPositions,
})
function resetAudioState(): void {
  battleAudio.reset()
}
/**
 * `player` 的唯一寫入點。**齊射分組與槍焰的邊緣狀態跟著換** —— 新的這一架武裝不同，
 * 沿用上一架的分組會播錯庫，或者整組沒聲音，而且兩種都不會報錯。
 */
function setPlayer(c: Combatant): void {
  player = c
  battleAudio.setPlayer(c)
}
/**
 * 每一幀、鏡頭定位之後呼叫：播佇列、引擎、開火、砲塔、艦砲、擦過、呼嘯、
 * 受創、晃動、風切、警告、裝填。
 */
function updateAudio(worldSeconds: number): void {
  battleAudio.update(world, player, elapsed, worldSeconds,
    input.godView || missionIntro.busy, hudFrame.arenaShow && arena.outside,
    0.5 + 0.5 * missionIntro.returnWeight)
}
/**
 * 上帝視角與開場導覽的鏡頭當作架著不動的攝影機：它的移動不是風，雨絲與鏡頭上的水照沒有風的
 * 樣子落下。導覽結束滑回玩家的那一段也算，那時鏡頭一秒飛好幾公里
 */
function isStillCamera(): boolean {
  return input.godView || missionIntro.busy
}
/** 鏡頭上的水屬於哪個鏡頭：導覽的第幾個、-1 = 跟著玩家、-2 = 上帝視角、-10 以下 = 選單短片的鏡頭。換了就把舊的水拿掉 */
let lensShot = -1
const lensWind = new Vector3()
/** 選單短片的鏡頭上一幀在哪 */
const reelEye = new Vector3()
function dryLens(): void {
  lensShot = NaN
  lensRain?.clear()
  ctx.hdr?.setLensRain(null)
}
/** 照 `lensWind` 推進鏡頭上的水 */
function wetLens(seconds: number): void {
  lensRain!.update(lensWind, ctx.camera, seconds)
  lensRain!.render(ctx.renderer, canvas.width, canvas.height)
  ctx.hdr!.setLensRain(lensRain!.texture)
}
/** 選單短片：剪接的那一幀不知道鏡頭多快，先不畫水，下一幀開始就是淋濕的 */
function updateReelLensRain(seconds: number): void {
  if (lensRain === null || sceneWeather.rain === null) return
  const eye = ctx.camera.position, shot = -10 - menuReel.cut
  if (shot !== lensShot) {
    dryLens()
    lensShot = shot
  } else if (seconds > 0) {
    lensWind.subVectors(reelEye, eye).divideScalar(seconds)
    wetLens(seconds)
  }
  reelEye.copy(eye)
}
/** 下雨時鏡頭會淋濕。坐在座艙裡時鏡頭在玻璃後面，是乾的 */
function updateLensRain(worldSeconds: number): void {
  if (lensRain === null) return
  if (sceneWeather.rain === null || cockpit.active) {
    dryLens()
    return
  }
  const shot = input.godView ? -2 : missionIntro.shotIndex
  if (shot !== lensShot) lensRain.clear()
  lensShot = shot
  // 雨相對鏡頭的速度扣掉雨自己落下的，剩下的就是風
  if (isStillCamera()) lensWind.set(0, 0, 0)
  else lensWind.copy(sceneWeather.rain.uniforms.uRel.value).sub(RAIN_VELOCITY)
  wetLens(worldSeconds)
}
/** 把戰場畫到畫布，坐在座艙裡時再疊上座艙。暫停時只重畫也走這裡 */
function drawBattle(): void {
  const overlay = cockpit.active ? cockpit.overlay : null
  solid.prepare(ctx.camera)
  clouds.prepare(ctx.scene, ctx.camera, motionMovers)
  if (ctx.hdr !== null) {
    ctx.draw(ctx.scene, ctx.camera, overlay)
    return
  }
  // 【沒有畫面效果時煙是另外一趟】座艙要蓋在煙上面
  ctx.draw(ctx.scene, ctx.camera)
  cameraSmoke.render(ctx.renderer)
  overlay?.(null, null)
}

/**
 * 戰鬥中的一幀：推進、內插、特效、HUD、記分板。
 *
 * 【為什麼抽出來】選單期間這一整段都不該跑（沒有 `Battle`）。抽成函數
 * 之後 `frame` 只剩下一個分支，而搬家本身沒有改任何一行內容 ——
 * `main.ts` 沒有測試護著，這一步必須看得出來只是搬家。
 *
 * @param frameSeconds 這一幀的時間。餵物理迴圈、上帝視角的移動與 HUD
 * @param worldSeconds 這一幀世界前進的時間（`loop.worldSeconds`）。煙、火、
 *   爆炸、殘骸、尾流、螺旋槳與鏡頭吃這個 —— 低於 20 fps 時世界變慢，它們
 *   要一起慢，否則在慢的電腦上特效比世界快
 */
function stepAndDrawBattle(frameSeconds: number, worldSeconds: number): void {
  const orderController = player.controller
  orderTelemetry.track(orderController instanceof AiController ? orderController.order : null, elapsed)
  // 【開場導覽排在玩家控制之前】導覽中把這一幀的操縱蓋掉，飛機直直往前飛
  missionIntro.frameStart(input, ctx.camera, worldSeconds)
  const dying = stepPlayerControl(battle, player, world, worldSeconds)

  // 【hitsDealt 必須在回呼裡累加】World.step 在每個**物理步**開頭把它歸零，
  // 而一幀可能跑好幾步。若在幀尾才讀 player.hitsDealt，最後一步沒命中就整幀
  // 漏掉——連射時 X 標記會閃爍不定。
  let hitsThisFrame = 0
  // 【必須在物理之前】接在幀尾的話，新的一場第一幀的 AI 是用「沒有地形」
  // 在飛 —— 而那一幀正好是最可能有人貼著島出生的時候
  wireBattleAi(world, battle.cfg.tuning, player, playerAi, aiTerrain)
  // 【破掉的氣球不再是山】AI 不必繞一座不存在的山；重開一場長回來
  if (balloonHillSet !== null) syncBalloonHills(world.balloons, balloonHillSet)
  const alpha = loop.advance(frameSeconds, (dt) => {
    perf.beginPhysics()
    stepBattle(battle, dt)
    // 【緊接在物理步之後】增援是 `stepBattle` 裡的節拍加進去的，而幀尾的
    // 內插迴圈假設每個座位都有模型。空手而回時這一行只是一次整數比較
    syncVisuals()
    // 【在物理步裡推，不在幀尾】一幀可能跑好幾個物理步，而倒數吃的是
    // 物理時間 —— 在幀尾推的話界外的秒數會隨幀率漂
    const pp = player.aircraft.state.position
    stepArena(arena, arenaBounds, pp.x, pp.y, pp.z, dt)
    hitsThisFrame += player.hitsDealt
    // 【傳 `battle.player`】接手僚機發生在 `stepBattle` 裡，`player` 要到幀尾才換。
    // 這一幀剩下的子步裡新那架打中的、被打中的都算自己的
    presentBattleEvents(world, battle.player, terrain, elapsed, input.godView || missionIntro.busy)
    perf.endPhysics()
  })

  // 【玩家陣亡不再重生】M9 起改為接手僚機（`stepBattle` 的 takeover），
  // 舊機體於是像所有人一樣被殘骸池接管 —— M8 spec §10 預告的那件事現在
  // 自動成立了。
  if (battle.player !== player) {
    setPlayer(battle.player)
    // 【界的倒數跟著機體】出界爆炸後 `expired` 是單向的；不清的話接手的僚機在界內
    // 也會在下一個物理步被 `crashPolicy` 殺掉
    Object.assign(arena, createArenaState())
    playerAi.selfIndex = player.index
    playerAi.setDecisionPhase(player.index / world.combatants.length)
    // 換了機體就換了位置，上一個座位的地形承諾不再適用
    playerAi.clearTerrainState()
    syncBombLoad()
    void prepareCockpit()
    fitCameraToPlayer()
    // 【瞄準點要放回機首】不放的話它還指著舊機體墜落前指的地方（多半是
    // 海面），接手的第一瞬間新機就被硬扯下去 —— 與 `I` 交還操縱時把瞄準點
    // 留在機首是同一條理由。必須排在 snapTo 之前，相機吃的是它。
    input.aimWorld.set(0, 0, -1).applyQuaternion(player.aircraft.state.orientation)
    // 【跟瞄歷史一起清】新機的指揮儀還留著那一席 AI 的跟瞄歷史（`resetTrack`）
    player.aircraft.director.resetTrack()
    // 【相機要瞬移過去】不 snap 的話會從舊機體的位置一路飛到新機體，
    // 那是一段跨越幾百公尺的鏡頭
    rig.snapTo(input.aimWorld)
    // 接手前八成正在拉大 G；不清掉的話接手後畫面還是黑的
    resetGEffect()
    // 打死上一架的那些方向不屬於新的這一架
    resetDamageMarks(hudFrame.damageMarks)
    resetDamageMarks(hudFrame.nearMarks)
    // 上一架的 HP、裝填狀態不屬於新的這一架
    resetAudioState()
  }

  // reset 會把 prevPosition 一併設為新位置，因此重置不會被內插成一條
  // 橫跨半個地圖的殘影。
  propRotation += worldSeconds * (8 + input.throttle * 60)
  aircraftVisuals.update(
    world.combatants, alpha, ctx.camera.position, propRotation,
    battle.cfg.liveries, wrecks, vortex, rig.magnification,
  )
  const renderPos = visuals.get(player)!.position
  const renderQuat = visuals.get(player)!.quaternion
  // 【地形跟著**鏡頭**走】海面網格是以中心點捲動的（`ocean.ts`），跟著
  // 飛機的話鏡頭飛遠之後畫面上會看到網格的邊。
  //
  // 【這不影響物理】`terrain.heightAt(x, z, time)` 只吃世界座標與時間，
  // 與 `update` 的中心點無關 —— 撞地判定因此不會被鏡頭改到
  if (input.godView) terrain.update(elapsed, godCam.position.x, godCam.position.z)
  // 導覽的鏡位離飛機好幾公里：跟著鏡頭（上一幀的位置）
  else if (missionIntro.active) terrain.update(elapsed, ctx.camera.position.x, ctx.camera.position.z)
  else terrain.update(elapsed, renderPos.x, renderPos.z)
  // 【閃電吃世界時間】暫停時 `worldSeconds` 是 0，天也不打雷
  if (sceneWeather.storm !== null) {
    applyFlash(ctx.lights, ctx.sky, DAY_PALETTES.storm, stepStorm(sceneWeather.storm, worldSeconds, playThunder))
    sceneWeather.rain?.setSky(ctx.sky)
  }

  const aircraft = player.aircraft
  const bombPoint = visuals.get(player)!.model.bombPoint
  updateBattleCameraFrame(
    battleCameraFrameDeps,
    frameSeconds,
    worldSeconds,
    input,
    world,
    terrain,
    loop.stepSeconds,
    player,
    playerLoadout,
    renderPos,
    renderQuat,
    bombPoint,
    battleCameraFrameOutput,
  )
  // 【玩家的鏡頭照常算，導覽在後面覆寫】結束後由最後的鏡位滑回時，滑回的目的地
  // 就是這一幀照常算出來的鏡頭
  missionIntro.applyCamera(ctx.camera, introScene, worldSeconds)
  // 導覽鏡頭不承受玩家飛機的超速震動；滑回時隨交接權重恢復。
  cameraShake.sustained *= missionIntro.returnWeight
  // 所有鏡位與轉場確定後只套用一次，避免導覽的 lookAt 覆蓋震動。
  applyCameraShake(cameraShake, ctx.camera)
  const {
    attitude: att,
    agl,
    alphaCrit,
    bombState,
    releaseOk,
    releaseEnv,
  } = battleCameraFrameOutput
  updateAudio(worldSeconds)
  audio.setInsideCabin(cockpit.active)
  if (cockpit.active !== wasSeated) {
    wasSeated = cockpit.active
    // 鏡頭瞬間換了位置，上一幀的畫面不能拿來算速度
    ctx.hdr?.resetMotion()
  }
  if (cockpit.active) {
    // 【自己的外觀只在座艙那一趟畫】世界這一趟的近平面會把它切開
    const mine = visuals.get(player)!
    mine.model.group.visible = false
    if (mine.lod !== null) mine.lod.group.visible = false
    cockpit.update(player, renderPos, renderQuat, propRotation, sceneWeather.rain !== null, worldSeconds)
  }
  bulletHoles.update(ctx.camera.position, rig.magnification)
  if (cockpit.active) {
    const mine = visuals.get(player)!.model.group
    cockpit.showHoles(bulletHoles.geometryOf(mine), bulletHoles.pitMaterial)
    cockpit.showGlass(bulletHoles.glassOf(mine))
  }
  turretBarrels.conceal(cockpit.active ? player.index : -1, cockpit.gunTurret)
  hudFrame.cockpit = cockpit.active
  hudFrame.cockpitSight = cockpit.active && cockpit.hasSight

  tracers.update(world.projectiles)
  bombVisuals.update(world.bombs, alpha)
  torpedoVisuals.update(world.torpedoes, alpha)
  // 【火災走畫面時間，不是物理子步】它是純裝飾 —— 與 `sparks.step` 同一條
  // 【排在兩支 step 之前】這一幀的間隔倍率要先算好，否則兩支火用到的是
  // 上一幀的值；剛熄掉的格子也會慢一幀才歸位
  updateBattleSceneFrame(
    battleSceneFrameDeps,
    frameSeconds,
    worldSeconds,
    elapsed,
    input,
    battle,
    world,
    terrain,
    terrainKind,
  )

  cameraSmoke.update(ctx.scene, ctx.camera, frameSeconds, worldSeconds)
  updateLensRain(worldSeconds)
  fillBattleMotion(!input.godView && !missionIntro.active)
  drawBattle()

  // 兩個準星都從**內插後的機身位置**往外投影 1000 m，所以它們的分離距離
  // 就是指揮儀正在追的角度誤差，而不是被相機視差污染過的東西。
  const bay = playerBay()
  updateBombSightHud(
    bombSightHudDeps,
    hudFrame,
    input,
    renderPos,
    renderQuat,
    player,
    terrain,
    playerLoadout,
    bombState,
    releaseOk,
    releaseEnv,
    agl,
    bay,
  )

  updateBattleFlightHud(
    battleFlightHudDeps,
    hudFrame,
    input,
    battle,
    player,
    aircraft,
    renderPos,
    renderQuat,
    dying,
    att,
    alphaCrit,
  )

  // 【導覽中量距基準是鏡頭】與上帝視角同一條：鏡頭離飛機好幾公里，任務目標框的
  // 大小要照鏡頭到目標的距離算，否則貼地拍的卡車外面只有最小的那一號框
  const refPos = fillContacts(
    world.combatants, player, battle.flights, renderPos,
    input.godView || missionIntro.active, missionIntro.active ? ctx.camera.position : godCam.position,
  )

  // ── 彈藥與艦船的標記 ────────────────────────────────
  //
  // 【為什麼不塞進 `contacts`】接觸點那一格帶著預瞄環、分隊、目標框半徑、
  // 小地圖座標 —— 這三種東西一個都用不到，而池子只有 48 格：64 顆彈就把
  // 飛機全擠掉了。
  //
  // 彈藥標記讀取模型剛更新的內插位置，與飛機及鏡頭使用同一個顯示時間。
  updateBattleHudMarkers(
    battleHudMarkersDeps,
    hudFrame,
    battleMarkerWorld,
    player,
    refPos,
    hitsThisFrame,
    frameSeconds,
  )

  hudFrame.report = battle.report
  hudFrame.reportTime = world.time

  // 【導覽期間橫幅停在中央】結束後才接著滑進任務列
  if (missionIntro.active) holdMissionBanner(elapsed)
  fillMissionHud(battle, mode, pendingMission, elapsed, mode === 'skirmish' && missionIntro.shotIndex === 0)
  if (hudFrame.objectiveHasTarget) {
    const target = battle.mission.target
    hudFrame.objectivePoint.behind = projectMarker(target.x, target.y, target.z, hudFrame.objectivePoint)
  }
  hudFrame.intro = missionIntro.active

  hud.render(hudFrame, frameSeconds)
  if (audioMeter !== null) {
    audio.meter(METER_SAMPLE)
    audioMeter.draw(METER_SAMPLE, frameSeconds)
  }

  // 【結算板等慢動作降完才出現】見 `mission.ts` 的 `END_BOARD_DELAY_SECONDS`
  const revealed = boardRevealed(battle.outcome, sinceBattleEnd)
  // 【結算板出現就放開指標鎖】它的兩顆按鈕要點得到，而指標鎖定期間
  // 游標是被抓住的。解鎖會讓下一幀的 `pointerLockLost` 為真，但那個分支
  // 只在 `outcome === 'fighting'` 時才暫停 —— 所以不會誤觸
  if (revealed && document.pointerLockElement === canvas) document.exitPointerLock()
  battleScoreboard.update(battle.roster, world.combatants, battle.outcome, input.scoreboardHeld, elapsed, sinceBattleEnd)
  // 【結算時才讓那兩顆按鈕出現，而且 #board 這時要能點】按住 TAB 看戰績
  // 的期間它是 pointer-events: none —— 那時它只是看
  boardActions.hidden = !revealed
  // 【兩個出口依模式擇一】不逐幀改 `data-act` —— 它是選單那一層唯一的協定
  // （`menu.ts` 的事件委派註解），改它等於讓一個 DOM 屬性變成隱性狀態
  backToSetup.hidden = mode !== 'skirmish'
  backToMission.hidden = mode !== 'mission'
  pauseToMenu.hidden = mode !== 'skirmish'
  pauseAbandon.hidden = mode !== 'mission'
  boardEl.classList.toggle('finished', revealed)
}

/** 主要指標是手指：手機、平板 */
const PHONE_POINTER = window.matchMedia('(pointer: coarse)')

/**
 * 要求指標鎖定，被拒絕就算了。手機改成進全螢幕。
 *
 * 【為什麼一定要接住 rejection】瀏覽器在使用者按 ESC 解除鎖定之後有一段
 * 冷卻期（Chrome 約 1.25 s）會拒絕新的請求 —— 而「按 ESC 暫停、立刻按
 * 繼續」正好落在那段時間裡。`void` 不會接住 rejection，主控台於是冒出一個
 * 沒人處理的 promise 錯誤。鎖不上本身不是問題：玩家點一下畫面就會鎖上
 * （見 `bindings.ts` 的 canvas click）。
 *
 * 【為什麼包一層 `Promise.resolve`】舊的瀏覽器與舊的型別定義裡
 * `requestPointerLock()` 回傳 `void`，直接 `.catch` 會炸。
 */
function grabPointer(): void {
  // 【在手勢裡解鎖音訊】瀏覽器要使用者手勢才肯出聲；這裡就是出擊、繼續的那一下
  audio.unlock()
  // 【觸控操作不鎖指標】觸控層直接收 pointer 事件。手機改進全螢幕 —— 網址列與工具列會吃掉
  // 一截橫放的畫面；觸控筆電的主要指標是滑鼠，不進
  if (touch.active) {
    if (PHONE_POINTER.matches) enterFullscreen(document.documentElement, document)
    return
  }
  void Promise.resolve(canvas.requestPointerLock()).catch(() => {})
}

/**
 * 機庫的展示場。**只在機庫那一頁存在** —— 離開就整個丟掉。
 *
 * 【為什麼不常駐】它掛著一架完整的機體幾何與四個實例池。玩家大多數時候
 * 不在機庫，那些東西不該一直佔著場景與顯示卡的記憶體。
 */
let showcase: Showcase | null = null

/** 短片的高砲：一朵雲走與戰鬥同一條路（黑雲池 + 爆點小火球 + 閃光） */
const REEL_BURSTS = createBursts(1)

/** 短片現在的時段。雲色照它（`setClouds` 在 `setTimeOfDay` 之後呼叫） */
let menuTimeOfDay: TimeOfDay = 'noon'

/** 開場與主選單的左欄 */
const reelRows = Array.from(document.querySelectorAll<HTMLElement>('#landing .rows, #menu .rows'))
/** 選單頁的主角位置（畫面寬度的成數）；開場與主選單每次重量，量到之前用這個值 */
let reelSubjectRight = 0.7

// 開場就是選單：短片的風（進戰鬥時建地圖換成那一張的風、離開戰鬥換回來）
Object.assign(SMOKE_WIND, REEL_WIND)

/** 送去編的著色器是不是都好了 */
function shadersReady(): boolean {
  return ctx.renderer.info.programs!.every((p) => (p as unknown as { isReady(): boolean }).isReady())
}

/**
 * 主選單背景的短片（`app/menuReel.ts`）。選單類畫面都在放；進機庫與戰鬥時停下。
 */
const menuReel: MenuReel = createMenuReel({
  scene: ctx.scene,
  camera: ctx.camera,
  terrain: () => terrain,
  setTerrain: setMenuTerrain,
  setTimeOfDay(tod) {
    setMenuTimeOfDay(tod)
  },
  setClouds(list) {
    if (list.length === 0) clouds.clear()
    else clouds.set(list, paletteOf(menuTimeOfDay, terrainKind))
  },
  fade: document.getElementById('reel-fade') as HTMLElement,
  subjectX() {
    // 所有選單頁一律落在左欄（開場與主選單的 `.rows`，兩頁同寬）右緣與畫面右緣的中間。
    // 左欄只在這兩頁量得到，其他頁沿用上一次量到的值 —— 換頁時主角才不會動
    for (const rows of reelRows) {
      const right = rows.getBoundingClientRect().right
      if (right > 0 && window.innerWidth > 0) {
        reelSubjectRight = (right + window.innerWidth) / 2 / window.innerWidth
        break
      }
    }
    return reelSubjectRight
  },
  light: window.matchMedia('(pointer: coarse)').matches,
  compile() {
    // 對著場景平常畫進去的畫面編，見 `warmBattleGraphics`
    ctx.renderer.setRenderTarget(ctx.hdr?.target ?? null)
    ctx.renderer.compile(ctx.scene, ctx.camera)
    ctx.renderer.setRenderTarget(null)
  },
  compiled: shadersReady,
  drawEach: () => drawEachOnceNow(ctx.renderer, ctx.scene, ctx.hdr?.target ?? null),
  fx: {
    kill(model, spec, vx, vy, vz, seed, blast) {
      // 【殘骸池的回收回呼從場景移除】模型要直接掛在場景上，回收時才拆得掉
      ctx.scene.attach(model.group)
      if (blast) {
        const p = model.group.position
        blastPresentation.reelKill(p.x, p.y, p.z, vx, vy, vz, seed)
      }
      wrecks.adopt(model, spec, vx, vy, vz, seed)
    },
    flak(x, y, z) {
      // 雲的大小、閃光的尺度都用艦砲的預設值
      pushBurst(REEL_BURSTS, x, y, z, 1)
      const flat = solid.flak(REEL_BURSTS)
      emitFlakBursts(flakBursts, flat)
      emitFlakBlasts(BLAST_POOLS, flat)
      blastLights.flash(x, y, z, REEL_BURSTS.shake[0]!, ctx.camera.position, false)
      clearBursts(REEL_BURSTS)
    },
    smoke: createReelSmoke(wreckFireSmoke),
    plume: (seat, x, y, z, burning) => solid.plume(seat, x, y, z, burning),
    fireColumns(points) {
      if (!solid.active) { reelFireColumns.start(points); return }
      reelFireColumns.reset()
      for (const p of points) lightGroundFire(groundFires, p.x, p.y, p.z, p.age)
    },
    stepFireColumns: (dt) => reelFireColumns.step(dt),
    fire(x, y, z) {
      emitWreckFirePuff(x, y, z)
    },
    bomb(x, y, z, water, sparkBursts) {
      blastPresentation.reelBomb(x, y, z, water, terrain, elapsed, sparkBursts)
    },
    torpedoSplash(x, z) {
      blastPresentation.reelTorpedoSplash(x, z)
    },
    torpedoWake(slot, x, z, serial) {
      wakes.emit(slot, x, z, serial)
    },
    torpedoHit(x, z) {
      blastPresentation.reelTorpedoHit(x, z, terrain, elapsed)
    },
    shipHit(x, y, z) {
      blastPresentation.reelShipHit(x, y, z, terrain, elapsed)
    },
    vortex(seat, loadFactor, lx, ly, lz, rx, ry, rz) {
      vortex.emit(seat, loadFactor, lx, ly, lz, rx, ry, rz)
    },
    hits(events) {
      const c = ctx.camera.position
      sparks.emit(events, c.x, c.y, c.z)
    },
    burnShip(ship, x, y, z) {
      if (!solid.active) return false
      lightShipFire(shipFires, ship, x, y, z)
      return true
    },
    shipFire(x, y, z) {
      emitFirePuff(x, y, z)
    },
    trackDust(x, y, z) {
      reelTrackDust.emit(x, y, z, 0, 0.8, 0, 0.6)
    },
    stepTrackDust: (dt) => reelTrackDust.step(dt),
    groundKill(x, y, z, fires) {
      blastPresentation.reelGroundKill(x, y, z, fires)
    },
    blast(x, y, z, size) {
      blastPresentation.reelBlast(x, y, z, size, terrain, elapsed)
    },
    clear() {
      wrecks.reset()
      resetPools()
      // 【閃光不在 `POOLS` 裡】停在一團爆炸的閃光上進機庫的話，光源與煙的受光一直亮著
      blastLights.reset()
    },
  },
})

/**
 * 選單期間的時段與天氣。雷雨的段要有雨與閃電；換到別的時段就收掉 ——
 * 留著的話機庫裡也在下雨
 */
function setMenuTimeOfDay(tod: TimeOfDay): void {
  menuTimeOfDay = tod
  applyTimeOfDay(ctx, terrain, tod, terrainKind)
  ctx.hdr?.exposure.snap()
  syncFireSmokeLighting()
  sceneWeather.set(tod)
  // 機庫沒有自己的雨水更新，留著的話展示的飛機前面還掛著水
  dryLens()
}

window.addEventListener('resize', () => menuReel.relayout())

/** 選單期間的一幀：放短片、推進特效池 */
const drawMenuBackground = createMenuBackgroundFrame({
  ctx, menuReel, getTerrain: () => terrain, getTerrainKind: () => terrainKind,
  sceneWeather, stepEffects, spray, vortex,
  steamEmission, fireCrowd, groundFires, shipFires, wakes, emitFirePuff, solid, clouds,
  rainGroundAt, updateFireCrowd, stepGroundFires, playThunder, updateLensRain: updateReelLensRain, motionMovers,
})

/** 機庫的一幀裡，展示機以外的整個場景 */
function stepHangarScene(seconds: number): void {
  stepEffects(seconds, elapsed, terrain, elapsed)
  spray.step(seconds)
  vortex.step(seconds)
  wakes.bindOcean(terrain.oceanHeight)
  wakes.step(seconds, elapsed, terrain.heightAt)
  solid.prepare(ctx.camera)
  clouds.prepare(ctx.scene, ctx.camera, motionMovers)
}

/**
 * 載入畫面收掉之前把短片的第一段備好、畫過一次。立體煙也要等它到：短片開始播才到的話，
 * 上傳貼圖與編著色器全擠在那一幀，畫面會頓一下。下載失敗時 `load` 照樣回來，用平面的煙
 */
async function prepareMenuBackground(): Promise<void> {
  await solid.load()
  motionMovers.length = 0
  drawMenuBackground(0, elapsed)
  await clouds.load()
  clouds.prepare(ctx.scene, ctx.camera, motionMovers)
  while (!shadersReady()) await new Promise((resolve) => setTimeout(resolve, 10))
  const endRehearsal = solid.rehearse(ctx.camera)
  ctx.draw(ctx.scene, ctx.camera)
  endRehearsal()
  // 這一次會把短片用到的東西各畫一遍，再畫出開頭的畫面
  motionMovers.length = 0
  drawMenuBackground(0, elapsed)
  // 讀回像素才會等顯示卡做完，否則選單的第一幀仍會等在後面
  const gl = ctx.renderer.getContext()
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
}

/**
 * 演練場設定。**非 null 時 `enterBattle` 用它取代正常的關卡設定。**
 * 只有 `__drill` 這個量測出口會寫它 —— 玩家沒有任何路徑碰得到。
 */
let drillConfig: BattleConfig | null = null
/** 演練場的靶機。每幀把血量釘回去（「打不死」的全部意思） */
let drillDrone: Combatant | null = null

/**
 * 選單按鈕的聲音。**自己掛一個事件委派，不走 `menu.ts` 的那一個** —— 那一支
 * 是畫面轉換的協定，聲音掛進去等於把音訊接進 UI 層；兩個監聽器互不影響。
 *
 * 【在這裡解鎖音訊】瀏覽器要使用者手勢才肯出聲，而第一次點按鈕通常遠早於
 * 出擊那一下。少了它，整個選單在第一次出擊之前都是靜音的。
 *
 * 【走 `playUi` 而不是 `playFile`】暫停選單上那幾顆是暫停時唯一按得到的
 * 東西，而暫停會把世界那個 context 整個 suspend。
 */
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button')
  if (b === null || b.disabled) return
  audio.unlock()
  audio.playUi(uiSound(b.dataset['act']))
})

const menu = createMenu(document.getElementById('ui') as HTMLElement, {
  onEvent(event) {
    const from = screen
    screen = nextScreen(screen, event)
    // 換畫面那一幀的鏡頭跟上一幀無關，不糊
    if (screen !== from) ctx.hdr?.resetMotion()
    // 【走遭遇戰那條路就要把模式換回來】少了這一行，打過一關任務之後再打
    // 遭遇戰，HUD 會留著上一關的目標列、結算的出口也會回到任務列表
    if (event === 'skirmish' || event === 'toSetup') {
      mode = 'skirmish'
      pendingMission = null
    }
    // 【選單背景音樂】按「開始遊戲」才開始（開場頁不播）；點擊已經先解鎖音訊
    if (event === 'start') audio.music.start()
    // 【短片只在選單類畫面放】機庫有自己的展示場、戰鬥有自己的場景。停下時連共用的
    // 特效池一起清 —— 機庫不推進那些池，留著的黑雲會凍在天上
    // 【聲音也一起停】短片的雷聲要等音波走 3～15 秒才響，不停的話落在下一場的開頭。
    // 結算的「再打一場」也走這裡，上一場的尾巴同樣清掉。背景音樂不受影響
    if (screen === 'hangar' || screen === 'battle') {
      menuReel.stop()
      audio.stopAll()
    }
    // 【機庫一律正午】短片換過時段，停在黃昏的話機庫的飛機是剪影
    if (screen === 'hangar' && from !== 'hangar') setMenuTimeOfDay('noon')
    // 【`fight` 一律重建】不管是從設定頁進來還是結算的「再打一場」
    if (event === 'fight' && screen === 'battle') {
      // 【先鎖指標再載入】瀏覽器只准在點擊的當下要指標鎖定；等載入完再要會被拒絕
      grabPointer()
      setPausedState(false)
      // 音樂在載入畫面上淡出，戰鬥中不播
      audio.music.stop()
      void loadBattle()
    }
    // 【離開戰鬥要清場】不清的話回到主選單還看得到上一場的戰場
    if (from === 'battle' && screen !== 'battle') {
      setPausedState(false)
      leaveBattle()
      audio.music.start()
    }
    // 【離開機庫也要清場】展示機與它的彈留在場景裡的話，主選單的海上會
    // 有一架飛機在遠處繞圈
    if (from === 'hangar' && screen !== 'hangar' && showcase !== null) {
      showcase.dispose()
      showcase = null
    }
    menu.show(screen)
    menu.setPaused(false)
    // 【換頁之後重量】回到開場或主選單時左欄才量得到
    menuReel.relayout()
  },
  onSetup(next) {
    setup = next
    menu.renderSetup(setup)
  },
  /**
   * 【`menu.ts` 保證這個先於 `onEvent('fight')`】所以 `enterBattle` 讀得到
   * 這一關。雙方飛什麼、打在哪一種地形，卡片自己說。
   */
  /**
   * 【為什麼在這裡建展示場而不是在 `onEvent`】選單進機庫時會先送這一個
   * （`renderHangar` 的尾巴），順序因此比畫面事件更早也更可靠 —— 而且
   * 「換一架」走的是同一條路。
   */
  onAircraft(spec) {
    if (showcase === null) {
      showcase = createShowcase(
        ctx.scene,
        document.getElementById('hangar-view') as HTMLElement,
        document.getElementById('hangar-stage') as HTMLElement,
      )
    }
    showcase.setAircraft(spec)
  },
  onMission(card) {
    mode = 'mission'
    pendingMission = card
    // 【再打同一關也要有橫幅】橫幅在換成另一句時才出現，上一場留下的要清掉
    resetMissionBanner()
  },
  onResume() {
    setPausedState(false)
    menu.setPaused(false)
    grabPointer()
  },
  onRestart() {
    restartBattle()
    setPausedState(false)
    // 【排在 setPausedState(false) 之後】那一下會排一段恢復用的短淡入，後叫的才算數
    audio.fadeIn(BATTLE_FADE_IN)
    menu.setPaused(false)
    grabPointer()
  },
  onHelp() {
    // 【暫停中重看，看完回到暫停選單】不解除暫停、不鎖指標；全部重看，
    // 不管看過沒有
    menu.showTutorials(playerTutorials(), () => {})
  },
  onQuality(pixelRatio) {
    ctx.setQuality(pixelRatio)
    saveQuality(pixelRatio)
    terrain.setFineRiver?.(fineRiverFor(pixelRatio))
    // 【自己重畫】選單不記得目前的檔位，按鈕的選中狀態要由這裡再餵一次
    menu.renderQuality(pixelRatio)
  },
  onReload(antialias) {
    // 【選單已經問過了】它只在玩家按下「儲存並重新載入」之後才送這個事件。
    // 沒有畫面效果時多重取樣是建立 context 時決定的，換不了，所以只能整個重來一次
    saveAntialias(antialias)
    location.reload()
  },
  // 【沒有畫面效果時只存】那時只剩 FXAA 與關互換，兩者畫出來一樣
  onAntialias(antialias) {
    saveAntialias(antialias)
    ctx.hdr?.setOptions({ aa: antialias })
    menu.renderAntialias(shownAntialias(antialias))
  },
  // 【沒有畫面效果時只存不套】這一次沒有半浮點畫面，細項都沒有東西可套
  onPostFx(fx) {
    savePostFx(fx)
    if (ctx.hdr !== null) {
      ctx.hdr.setOptions({ bloom: fx.bloom, motionBlur: fx.motionBlur })
      syncGlowGains(fx.bloom)
      enableReflection(fx.reflection)
      void switchBlasts()
    }
    menu.renderPostFx(fx)
  },
  onVolume(db) {
    audio.setVolume(db)
    saveVolume(db)
    menu.renderVolume(db)
  },
  onHud(on) {
    hud.shown = on
    saveHud(on)
    menu.renderHud(on)
  },
  onAimAssist(on) {
    aimAssist.enabled = on
    aimAssist.reset()
    saveAimAssist(on)
    menu.renderAimAssist(on)
  },
  onMouseSensitivity(v) {
    input.mouseSensitivity = v
    saveMouseSensitivity(v)
    menu.renderMouseSensitivity(v)
  },
  // 【戰鬥中換也成立】`playerControl` 下一幀看到有效模式換了，搖桿歸零、改走另一條分支
  onControl(mode, recenter) {
    input.controlMode = mode
    input.stickRecenter = recenter
    saveControlMode(mode)
    saveStickRecenter(recenter)
    menu.renderControl(mode, recenter)
  },
  onCockpitView(fov, tilt) {
    input.cockpitFov = fov
    input.headTilt = tilt
    saveCockpitFov(fov)
    saveHeadTilt(tilt)
    menu.renderCockpitView(fov, tilt)
  },
  onLang(lang) {
    saveLang(lang)
    setLang(lang)
    menu.renderLang(lang)
  },
})
// 【先套用再畫選單】兩邊讀同一個值，按鈕標的才是畫面實際用的檔位
const startQuality = readQuality()
ctx.setQuality(startQuality)
menu.renderQuality(startQuality)
/**
 * 設定頁標的抗鋸齒：這一次實際畫出來的那一種。存檔留玩家選的 —— 多重取樣在這台裝置退成
 * FXAA、或沒有畫面效果時 FXAA 等於關，標成存檔的值的話，選單亮的與畫面對不上，玩家點了
 * 實際那一格也沒反應；預設的按鈕套下去還會把存檔靜靜改掉
 */
function shownAntialias(saved: Antialias): Antialias {
  return ctx.hdr !== null ? ctx.hdr.options.aa : effectiveAntialias(saved, false)
}
// 抗鋸齒在 `createScene` 就讀過並套用了，這裡只是把按鈕標成實際的值
menu.renderAntialias(shownAntialias(readAntialias()))
// 裝置畫不了畫面效果時細項按不下去
menu.renderEffectsAvailable(ctx.hdr !== null)
menu.renderPostFx(readPostFx())
menu.renderVolume(readVolume())
menu.renderHud(hud.shown)
menu.renderAimAssist(aimAssist.enabled)
menu.renderMouseSensitivity(input.mouseSensitivity)
menu.renderControl(input.controlMode, input.stickRecenter)
menu.renderCockpitView(input.cockpitFov, input.headTilt)
menu.renderLang(getLang())
menu.renderSetup(setup)
menu.show(screen)

function frame(now: number) {
  const recoveryFailure = recoveryWorkerFailure()
  if (recoveryFailure !== null) {
    blockForRecoveryWorker(recoveryFailure)
    return
  }
  // 【在源頭夾】戰鬥、機庫與選單吃的都是這一個值，理由見 `MAX_FRAME_SECONDS`。
  // 各處自己夾的話，機庫的飛機與海面會吃到不同長度的時間而對不上
  const frameSeconds = clampFrameSeconds((now - lastTime) / 1000)
  lastTime = now
  perf.begin(now)
  motionMovers.length = 0
  motionOwn.length = 0
  // 擊墜與命中的碎片戰鬥與選單短片共用一個池。一片都沒有時不畫：池子有一千多格
  if (debris.live > 0) motionMovers.push(debris.object)
  ctx.hdr?.setMotion(frameSeconds, motionMovers, motionOwn)
  bindings.tick(frameSeconds, touch.hold)
  // 【螺旋槳殘影每一幀都轉】選單短片、機庫也有。戰鬥中照遊戲的流速（暫停不動、結算慢動作一起慢）。
  // 【載入中當成戰鬥外】第一場載入時畫面已經是 battle，但 `battle` 還沒建
  const inBattle = screen === 'battle' && !loadingBattle
  const propBlurSeconds = !inBattle ? frameSeconds : paused ? 0 : frameSeconds * timeScale(battle.outcome, sinceBattleEnd)
  advancePropBlur(propBlurSeconds)
  touch.sync(
    screen === 'battle' && !loadingBattle && !paused && battle.outcome === 'fighting',
  )
  hudCanvas.hidden = screen !== 'battle' || loadingBattle
  hudMaskCanvas.hidden = hudCanvas.hidden

  // 【演練場的靶機打不死】血量每幀釘回滿 —— 幀內的彈著扣不到 0，就永遠
  // 不會走進擊墜路徑。轉向已由 `__drill` 換上直飛控制器，這裡只管活著。
  if (drillDrone !== null && screen === 'battle') {
    drillDrone.hp = drillDrone.aircraft.spec.hp * 1e6
  }
  if (loadingBattle) {
    // 【載入中什麼都不推進、不畫】載入畫面蓋著整個畫面，而場景正被一段一段
    // 換掉；第一場的 `battle` 也還不存在
    //
    // 【滑鼠位移丟掉，指標照樣鎖著】出擊時就鎖了指標，載入中動滑鼠會一直累加
    // 到準星位移，而那要等戰鬥第一幀才消費 —— 一進場就被甩一個大彎
    input.aimDeltaX = 0
    input.aimDeltaY = 0
  } else if (screen === 'battle') {
    // 【暫停時所有模擬時間都不前進】只停飛機的話，畫面上是一批定格的
    // 飛機浮在繼續起伏的海上 —— 那看起來像當掉（M10 spec §8.1）
    // 【觸控的暫停鈕走同一條路】沒有指標鎖就不會有 `pointerLockLost`
    if (input.pointerLockLost || input.pauseRequested) {
      const unlocked = input.pointerLockLost
      input.pointerLockLost = false
      input.pauseRequested = false
      // 分出勝負之後不再暫停 —— 結算板本身就是出口
      // 【教學卡自己放開的那一次不算】見 `ignoreNextUnlock`；卡開著時卡上的
      // 「了解」就是出口，也不疊暫停選單
      if (unlocked && ignoreNextUnlock) {
        ignoreNextUnlock = false
      } else if (battle.outcome === 'fighting' && !tutorialOpen) {
        setPausedState(true)
        menu.setPaused(true)
        // 【暫停時記分板一定要收掉】`stepAndDrawBattle` 不跑，記分板的
        // 顯示狀態就凍結在按下暫停前的那一刻 —— 玩家若正按著 TAB，
        // 那張板子會一直疊在暫停選單上（M10 spec §8.1）
        input.scoreboardHeld = false
        scoreboard.setVisible(false)
      }
    }
    if (!paused) {
      // 【分出勝負之後慢慢降到超級慢動作】理由與流速的定值見 `mission.ts` 的
      // `timeScale`。結算板背後的戰場繼續，只是慢下來。
      //
      // 【結束後的秒數由勝負推導】打鬥中歸零、分出勝負後累加真實的幀秒數 —— 每一條重開的
      // 路徑都不必記得重設它
      //
      // 【為什麼是縮放 dt，而不是像暫停那樣整個跳過 `stepAndDrawBattle`】
      // 結算板、兩顆按鈕、放開指標鎖**全部**在那支函數的尾巴。跳過它就得
      // 記一個「已經畫過結算了嗎」的旗標，而那種鏡射狀態要求每一條重開的
      // 路徑都記得重設它 —— 漏掉任何一條就留下一個永遠不消失的幽靈。
      // 由 `battle.outcome` 推導不必維護任何東西（與 `stepCommandLayer` 用
      // `instanceof` 推導、編制每步重算是同一條紀律）。
      //
      // 【`elapsed` 也要一起慢】海浪與地形讀的就是它，見 `timeScale` 的註解。
      // 低於 20 fps 時物理丟時間，它也丟同樣多（`worldSeconds`）
      sinceBattleEnd = battle.outcome === 'fighting' ? 0 : sinceBattleEnd + frameSeconds
      const scale = timeScale(battle.outcome, sinceBattleEnd)
      const sim = frameSeconds * scale
      // 聲音也跟著慢
      audio.setTimeScale(scale)
      const world = loop.worldSeconds(sim)
      elapsed += world
      stepAndDrawBattle(sim, world)
      // 【第一幀畫完才彈教學】鏡頭與 HUD 要先就位，卡片後面才是這一場的戰場，
      // 不是上一個畫面。暫停之後主迴圈只重畫這一幀
      // 【開場導覽播完、鏡頭滑回玩家才彈】導覽是看任務目標，教學卡是教操作，先看再學
      if (tutorialPending.length > 0 && !missionIntro.busy) {
        setPausedState(true)
        tutorialOpen = true
        // 【看完才放行】最後一張按「了解」才解除暫停、把指標鎖回來
        menu.showTutorials(tutorialPending, () => {
          tutorialOpen = false
          setPausedState(false)
          grabPointer()
        })
        tutorialPending = []
        // 【放開指標】卡上的按鈕要點得到；「了解」再鎖回來
        if (document.pointerLockElement === canvas) {
          ignoreNextUnlock = true
          document.exitPointerLock()
        }
      }
      if (elapsed >= telemetryAt) {
        telemetryAt = elapsed + TELEMETRY_PERIOD
        logTelemetry()
      }
    } else {
      // 【暫停時也要】雲裡的飛機靠這一份名單變淡，空的話整架跳到雲前面
      fillBattleMotion(!input.godView && !missionIntro.active)
      drawBattle()
    }
  } else {
    // 【短片定格時全域時間也停】海浪與火星讀的是它，照走的話截到的不是那一秒
    if (screen === 'hangar' || !menuReel.hold) elapsed += frameSeconds
    // 【展示場還沒建好就照畫海天】進機庫的第一幀有可能落在 `onAircraft`
    // 之前，那一幀畫成黑的會閃一下。**這一幀不放短片** —— 放的話它會從暗場重新開一段
    if (screen === 'hangar') {
      if (showcase !== null) {
        renderHangarFrame(frameSeconds, elapsed, showcase, ctx, terrain, motionMovers, motionOwn, () => stepHangarScene(frameSeconds))
      } else ctx.draw(ctx.scene, ctx.camera)
    } else {
      drawMenuBackground(frameSeconds, elapsed)
    }
  }

  perf.endFrame(loop.lastSubstepCount)
  rangeProbe.update(ctx.camera, terrain, elapsed)
  requestAnimationFrame(frame)
}

// 【GLB 機種要在進迴圈前載完】`buildAircraft` 是同步的（`main.ts`、四個工具
// 頁、node 單元測試都同步呼叫它），所以非同步只能關在這一行。
const initialRecoveryFailure = recoveryWorkerFailure()
if (initialRecoveryFailure !== null) {
  blockForRecoveryWorker(initialRecoveryFailure)
} else {
  // 跟模型同時下載。立體煙要畫進半浮點畫面，沒有畫面效果的裝置改下載平面的圖
  void readyBlasts()
  if (ctx.hdr !== null) clouds.choose(readPostFx().solidSmoke)
  await preloadStartupAssets(loading, prepareMenuBackground)
  // 【不擋開場】選單先出來，音效在背景下載；進戰鬥時 `loadBattle` 才等它
  void audio.load()
  requestAnimationFrame(frame)
}

/**
 * **凍結畫面的量測出口**：暫停、把鏡頭釘在指定的姿態、把世界時間釘死。
 *
 * 【為什麼需要它】「改完畫面不能有任何差異」這種要求，唯一的答案是**逐像素
 * 比對**，而逐像素比對需要一個兩次執行會產生一模一樣像素的場景。實際戰鬥
 * 不是 —— 飛機在哪、浪走到哪、參照物撒在哪，每一次都不同。
 *
 * 這個出口固定以下變因：
 *
 * ```
 *   鏡頭   直接寫 position 與 quaternion。暫停時主迴圈只呼叫 render，
 *          不會有人把它改回去（見 `frame` 裡 `paused` 那一支）
 *   視野   預設為基準視野角，也可用第七個參數指定；不沿用進場時隨速度變動的值
 *   時間   `elapsed` 只在 `!paused` 時前進，所以設一次就凍住 —— 海浪的
 *          相位、碎光的漂移全部固定
 *   海面   `terrain.update` 在暫停時不跑，網格會停在暫停前的位置上。
 *          這裡主動叫一次，讓它對齊新的鏡頭
 *   植被   引擎每幀只生四格，光靠一次 `update` 會拍到一片還沒補完的地。
 *          `terrain.settle()` 一次排乾
 * ```
 *
 * 飛機與參照物仍然是隨機的 —— 比對時用 `__gfx` 把它們關掉。
 *
 * 【不呼叫 `menu.setPaused`】那會把暫停選單疊上來蓋住畫面。這裡要的是
 * 「模擬停下來」而不是「玩家按了暫停」。
 */
;(window as unknown as Record<string, unknown>)['__still'] = (
  yawDeg = 0, pitchDeg = 0, altitude = 3000, time = 0, x = 0, z = 0,
  fov = DEFAULT_CAMERA_OPTIONS.fovBase,
) => {
  setPausedState(true)
  elapsed = time
  ctx.camera.position.set(x, altitude, z)
  ctx.camera.fov = fov
  ctx.camera.updateProjectionMatrix()
  // YXZ：先繞 Y 偏航、再繞 X 俯仰，與飛行姿態同一個慣例
  ctx.camera.quaternion.setFromEuler(
    new Euler((pitchDeg * Math.PI) / 180, (yawDeg * Math.PI) / 180, 0, 'YXZ'))
  ctx.camera.updateMatrixWorld(true)
  terrain.update(elapsed, ctx.camera.position.x, ctx.camera.position.z)
  // 【一定要排乾】少了它，定格拍到的是還在補格的植被 —— 而且每次拍到的
  // 進度都不一樣，`pixel-identical` 會變成隨機紅
  terrain.settle?.()
  // 暫停時地面單位與探照燈不更新：近處會停在低模，眩光與白紗會照著定格之前的鏡頭位置
  battleScenery.searchlights?.update(elapsed, world.combatants, ctx.camera.position)
  battleScenery.groundModels?.update(world.groundTargets, ctx.camera.position, 0, null, battleScenery.searchlights)
  battleScenery.shipModels?.update(world.ships, () => {}, 0, undefined, ctx.camera.position)
  // 自動曝光從這一個畫面重來、停住：倍率剛好是 1，跟前面拍過哪些姿勢、等了多久無關
  ctx.hdr?.exposure.snap()
  ctx.hdr?.exposure.hold(true)
  ctx.hdr?.resetMotion()
  return { yawDeg, pitchDeg, altitude, time, x, z, fov }
}

/** `__still` 之後讓模擬接著跑（**量測出口**）。同一頁要定格好幾次時，每次之間先叫它 */
;(window as unknown as Record<string, unknown>)['__resume'] = () => {
  setPausedState(false)
  ctx.hdr?.exposure.hold(false)
}

/** 模擬原地停下、鏡頭不動（**量測出口**）：槍焰、曳光彈這種隨機出現的東西，看到了就停 */
;(window as unknown as Record<string, unknown>)['__freeze'] = () => { setPausedState(true) }

/**
 * 畫面效果的**量測出口**：換曲線、膝點、曝光、抗鋸齒，回傳實際生效的設定（多重取樣
 * 不支援時會退到 FXAA）。畫面效果沒開時回 null。`samples` 是想要的取樣數，實際的在
 * `target.samples`。
 */
;(window as unknown as Record<string, unknown>)['__hdr'] = (next?: Partial<HdrOptions>) => {
  if (ctx.hdr === null) return null
  if (next !== undefined) {
    ctx.hdr.setOptions(next)
    syncGlowGains(ctx.hdr.options.bloom)
  }
  return { ...ctx.hdr.options }
}

/**
 * 發光增益（**量測出口**）：不給參數回四類目前寫進 uniform 的值（編碼值倍率）；給
 * `(類別, 線性增益)` 只改那一類，逐類驗證接線用。改過的值在下一次 `__hdr(…)` 時被蓋回預設。
 */
;(window as unknown as Record<string, unknown>)['__glow'] = (kind?: GlowKind, linear?: number) => {
  if (kind !== undefined && linear !== undefined) GLOW_GAIN[kind].value = linear ** (1 / 2.4)
  return Object.fromEntries(Object.entries(GLOW_GAIN).map(([k, u]) => [k, u.value]))
}

/**
 * 天空上的太陽（**量測出口**）：本體亮度（線性）、角半徑（rad）、日暈 [內圈, 內圈次方, 外圈,
 * 外圈次方]，只改此刻的天空、換時段時亮度蓋回色盤的值。回傳目前的值
 */
;(window as unknown as Record<string, unknown>)['__sun'] = (
  next?: { disc?: number; radius?: number; aureole?: [number, number, number, number] },
) => {
  const u = (ctx.sky.material as ShaderMaterial).uniforms
  if (next?.disc !== undefined) u['sunDisc']!.value = next.disc
  if (next?.radius !== undefined) u['sunRadius']!.value = next.radius
  if (next?.aureole !== undefined) (u['sunAureole']!.value as Vector4).fromArray(next.aureole)
  return {
    disc: u['sunDisc']!.value as number,
    radius: u['sunRadius']!.value as number,
    aureole: (u['sunAureole']!.value as Vector4).toArray(),
    dir: (u['sunDir']!.value as Vector3).toArray(),
  }
}

/**
 * 自動曝光（**量測出口**）：給參數就地改（`autoExposure.ts` 的 `AUTO_EXPOSURE` 各欄），回傳此刻
 * 適應到的亮度與曝光倍率。畫面效果沒開時回 null；關掉用 `__hdr({ autoExposure: false })`
 */
;(window as unknown as Record<string, unknown>)['__exposure'] = (next?: Partial<AutoExposureParams>) => {
  if (ctx.hdr === null) return null
  if (next !== undefined) Object.assign(ctx.hdr.exposure.params, next)
  const [adapted, factor, baseline] = ctx.hdr.exposure.read()
  return { ...ctx.hdr.exposure.params, adapted, factor, baseline, on: ctx.hdr.options.autoExposure }
}

/** 槍焰在光暈開著時取最大值（**量測出口**）：給 false 改回加法，同一格比較。回傳目前的值 */
;(window as unknown as Record<string, unknown>)['__muzzle'] = (max?: boolean) => {
  if (max !== undefined) MUZZLE_MAX.on = max
  return MUZZLE_MAX.on
}

/**
 * 曳光彈的光暈依粗細調（**量測出口**）：給參數就改 `TRACER_GLOW`，下一幀生效。回傳目前的值
 */
;(window as unknown as Record<string, unknown>)['__tracer'] = (
  next?: Partial<Record<keyof typeof TRACER_GLOW, number>>,
) => {
  for (const [k, v] of Object.entries(next ?? {})) TRACER_GLOW[k as keyof typeof TRACER_GLOW].value = v
  return Object.fromEntries(Object.entries(TRACER_GLOW).map(([k, u]) => [k, u.value]))
}

/**
 * 環境反射（**量測出口**）：給強度就改、立刻套用；`on` 整個關掉或開回來（金屬一起）；
 * `metalness`／`roughness` 改裸金屬，`glossRoughness` 改光面漆。回傳目前的值。畫面效果關著時沒有反射
 */
;(window as unknown as Record<string, unknown>)['__env'] = (
  next?: Partial<typeof REFLECTION> & { on?: boolean; metalness?: number; roughness?: number; glossRoughness?: number },
) => {
  if (next !== undefined) {
    const { on, metalness, roughness, glossRoughness, ...strength } = next
    Object.assign(REFLECTION, strength)
    if (metalness !== undefined) METAL_FINISH.metalness = metalness
    if (roughness !== undefined) METAL_FINISH.roughness.value = roughness
    if (glossRoughness !== undefined) GLOSS_FINISH.roughness = glossRoughness
    if (on === undefined) refreshReflection()
    else enableReflection(on)
  }
  return {
    ...REFLECTION, metalness: METAL_FINISH.metalness, roughness: METAL_FINISH.roughness.value,
    glossRoughness: GLOSS_FINISH.roughness, ...reflectionState(),
  }
}

/**
 * 高砲空爆（**量測出口**）：在鏡頭前方 `dist` m、左右上下 `spread` m 內排 `n` 發，殺傷半徑與
 * 傷害都是 0，閃光、黑雲、震動照正常的表現路徑出。要在模擬走著的時候叫（事件在下一步消費）
 */
;(window as unknown as Record<string, unknown>)['__flak'] = (n = 6, dist = 800, spread = 150) => {
  const c = ctx.camera.position
  const f = new Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion)
  const r = new Vector3(1, 0, 0).applyQuaternion(ctx.camera.quaternion)
  const u = new Vector3(0, 1, 0).applyQuaternion(ctx.camera.quaternion)
  for (let k = 0; k < n; k++) {
    const a = (hash01(k * 7919 + 3) * 2 - 1) * spread
    const b = (hash01(k * 7919 + 4) * 2 - 1) * spread * 0.5
    pushBurst(world.burstEvents,
      c.x + f.x * dist + r.x * a + u.x * b, c.y + f.y * dist + r.y * a + u.y * b, c.z + f.z * dist + r.z * a + u.z * b,
      player.team === 'blue' ? 0 : 1, 0, 0)
  }
  return world.burstEvents.count
}

/**
 * 在鏡頭前方 `dist` m 點 `n` 枚照明彈（**量測出口**），左右散開 `spread` m。回傳池裡的枚數
 */
;(window as unknown as Record<string, unknown>)['__flare'] = (n = 3, dist = 1500, spread = 400) => {
  const c = ctx.camera.position
  const f = new Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion)
  const r = new Vector3(1, 0, 0).applyQuaternion(ctx.camera.quaternion)
  for (let k = 0; k < n; k++) {
    const a = n > 1 ? (k / (n - 1) - 0.5) * 2 * spread : 0
    spawnFlare(world.flares, c.x + f.x * dist + r.x * a, c.y + f.y * dist, c.z + f.z * dist + r.z * a, k * 1.1)
  }
  return world.flares.count
}

/** 飛機蒙皮、車輛與船表面的細節開關（**量測出口**）：同一個畫面拍前後對照 */
;(window as unknown as Record<string, unknown>)['__skin'] = (on: boolean, soot = on) => { SKIN_DETAIL.on.value = GROUND_SKIN.on.value = SHIP_SKIN_ON.value = on ? 1 : 0; SKIN_DETAIL.soot.value = soot ? 1 : 0 }

/** 第一架活著的 `specId` 機種的位置，或第一個在場的那一種地面單位，或第一艘那個艦級的船（多一個艏向）（**量測出口**），沒有就回 null */
;(window as unknown as Record<string, unknown>)['__find'] = (specId: string) => {
  const c = world.combatants.find((k) => k.alive && k.aircraft.spec.id === specId)
  if (c !== undefined) return c.aircraft.state.position.toArray()
  const t = world.groundTargets.find((g) => g.alive && !g.dormant && g.unit.id === specId)
  if (t !== undefined) return t.position.toArray()
  const s = world.ships.find((k) => k.alive && k.cls.id === specId)
  return s === undefined ? null : [...s.position.toArray(), s.heading]
}

/** 把玩家的飛機搬到 (x, y, z)，速度不變（**量測出口**）。回傳新位置 */
;(window as unknown as Record<string, unknown>)['__teleport'] = (x: number, y: number, z: number) => {
  player.aircraft.state.position.set(x, y, z)
  return player.aircraft.state.position.toArray()
}

/**
 * 探照燈光束（**量測出口**）：給參數就改 `BEAM_LOOK`，下一幀生效。回傳目前的值與各座燈的位置
 */
;(window as unknown as Record<string, unknown>)['__beam'] = (
  next?: Partial<Record<keyof typeof BEAM_LOOK, number>>,
) => {
  for (const [k, v] of Object.entries(next ?? {})) BEAM_LOOK[k as keyof typeof BEAM_LOOK].value = v
  return {
    ...Object.fromEntries(Object.entries(BEAM_LOOK).map(([k, u]) => [k, u.value])),
    sites: world.groundTargets.filter((t) => t.unit.id === 'searchlight')
      .map((t) => ({ x: t.position.x, y: t.position.y, z: t.position.z, alive: t.alive })),
  }
}

/**
 * 半浮點畫面此刻的亮度統計（**量測出口**）：讀回上一幀畫好的整張畫面，回傳各線性亮度門檻
 * 以上的像素數與最亮值（`hdrProbe.ts`）。畫面效果沒開時回 null。
 */
;(window as unknown as Record<string, unknown>)['__hdrPeak'] = (thresholds: number[] = [1, 1.5, 2.05, 4]) => {
  if (ctx.hdr === null) return null
  const t = ctx.hdr.target
  const data = new Uint16Array(t.width * t.height * 4)
  ctx.renderer.readRenderTargetPixels(t, 0, 0, t.width, t.height, data)
  return hdrPeakStats(data, thresholds)
}

/**
 * 覆蓋層此刻顯示的 FPS。**量測出口**：探針拿它與自己由 rAF 時間戳量到的
 * 真實幀率比對，兩者對不上就是覆蓋層量錯了東西。
 */
;(window as unknown as Record<string, unknown>)['__perfFps'] = (): number => perf.fps
/**
 * 換解析度檔位（**量測出口**）：與設定頁按確定同一條路，只是不存檔。回傳實際給 renderer 的
 * pixel ratio（夾過螢幕的上限）
 */
;(window as unknown as Record<string, unknown>)['__quality'] = (pixelRatio: number): number => {
  ctx.setQuality(pixelRatio)
  terrain.setFineRiver?.(fineRiverFor(pixelRatio))
  return ctx.renderer.getPixelRatio()
}
/**
 * 主選單短片的**量測出口**：不給參數回目前放到哪；給 `(段名, 秒)` 就跳過去，
 * 事件從頭重放到那一刻。`hold` = 跳過去之後定格（截圖驗收分鏡用）。
 */
;(window as unknown as Record<string, unknown>)['__reel'] = (shot?: string, at = 0, hold = false) => {
  if (shot !== undefined) {
    menuReel.hold = hold
    menuReel.seek(shot, at, (dt) => {
      elapsed += dt
      const covered = solid.fires(menuReel.ships, dt)
      stepShipFires(shipFires, menuReel.ships, dt, emitFirePuff, undefined, covered?.ship)
      stepGroundFires(groundFires, dt, emitFirePuff, undefined, covered?.ground)
      stepEffects(dt, elapsed, terrain, elapsed)
      spray.step(dt)
      vortex.step(dt)
    })
  }
  return menuReel.status
}

// 探針在呼叫時才解析物件，換場後會取到新模型；正常逐幀迴圈不呼叫它們。
Object.assign(window, createGraphicsDiagnostics({
  scene: ctx.scene,
  renderer: ctx.renderer,
  terrain: () => terrain,
  groups: {
    particles: () => [debrisTrails.object, fireball.object, spray.object, splashes.object, sparks.object],
    blastSparks: () => [blastSparks.object],
    tracers: () => [tracers.object, muzzles.object, turretMuzzles.object],
    vortex: () => [vortex.object],
    aircraft: () => [...visuals.values()]
      .flatMap((v) => (v.lod === null ? [v.model.group] : [v.model.group, v.lod.group])),
    battleProps: () => [turretBarrels.object, orderMarkers.object, debris.object, objectiveRing.object],
    ships: () => (battleScenery.shipModels === null ? [] : [battleScenery.shipModels.object]),
    ground: () => (battleScenery.groundModels === null ? [] : [battleScenery.groundModels.object]),
    // 拆開的砲塔（一台多兩次繪製）：關掉它量得到拆塊的成本上限
    groundTurrets: () => battleScenery.groundModels?.object.getObjectsByProperty('name', GROUND_TURRET_NAME) ?? [],
    balloons: () => (battleScenery.balloonModels === null ? [] : [battleScenery.balloonModels.object]),
    rain: () => (sceneWeather.rain === null ? [] : [sceneWeather.rain.object]),
    clouds: () => [clouds.object],
    rainLines: () => (sceneWeather.rain === null ? [] : sceneWeather.rain.object.children.slice(0, 1)),
    rainSplash: () => (sceneWeather.rain === null ? [] : sceneWeather.rain.object.children.slice(1, 2)),
    beach: () => (terrainKind === 'leyte' ? terrain.object.children.slice(4) : []),
  },
}))

/**
 * **打法設定的消融開關**，逐欄蓋掉 `DEFAULT_DOCTRINE`，回蓋完的值。
 * 與離線探針的 `DP` 環境變數是同一件事 —— 那一個走 `process.env`，瀏覽器
 * 裡沒有那條路。
 *
 * 【必須在開戰之前呼叫】`AiController` 每步都讀這顆物件，中途改等於換規則，
 * 那條軌跡兩邊都不是。
 */
;(window as unknown as Record<string, unknown>)['__doctrine'] = (
  patch: Record<string, number>,
) => {
  Object.assign(DEFAULT_DOCTRINE, patch)
  return { ...DEFAULT_DOCTRINE }
}

/**
 * **1v1 演練場**，量測出口。驗收場景是「一台打不死的靶機（永遠直飛）
 * 跟我機面對面 1v1」。
 *
 * 【它做三件事】換設定（109 對 P-51、5000 m 對頭 3 km）、開戰、把紅方那一架
 * 換成直飛控制器。血量的釘回在主迴圈（見 `drillDrone`）。
 *
 * 【靶機的控制器不做任何機動】維持出生航向、機首水平、八成油門 —— 與
 * `band-drill.probe.ts` 的 `Idle` 同一個角色：它是一把尺，不是對手。
 * 離線探針逐步把狀態釘回直線，這裡放給物理自己飛 —— 有頭驗收看的是
 * 「AI 繞著一個真實的目標怎麼轉」，尺直不直差幾公尺無所謂。
 *
 * 【代飛要另外按】與遊戲相同：`KeyI`。e2e 腳本在呼叫本函式的同一個 tick
 * dispatch —— `leaveGodView` 會在開戰時把 `input.playerAi` 清掉，先按無效。
 */
/**
 * 觀察者鏡頭的直接定位。**要先按 `G` 進上帝視角**，否則寫進去的姿態下一幀
 * 就被飛行鏡頭蓋掉。
 *
 * 【為什麼不用鍵盤飛過去】按著 `W` 數秒鐘的位移取決於那幾秒跑了幾幀 ——
 * 量測本身會改變它，兩輪停的地方不一樣，而「同一個機位」正是 A/B 的前提。
 */
Object.assign(window, createSceneryInspection({
  groundTargets: () => world.groundTargets,
  battleScenery, visuals, cameraPosition: ctx.camera.position, fog: BATTLE_FOG,
}))

/** 音訊錶當下的讀數。**除錯與探針用** —— 與錶上畫的是同一組數字 */
;(window as unknown as Record<string, unknown>)['__audioRead'] = () => {
  audio.meter(METER_SAMPLE)
  return { ...METER_SAMPLE }
}

/**
 * 音訊錶：`__audioMeter(true)` 打開、`false` 關掉。
 *
 * 顯示輸出峰值（黃線是限幅器的天花板）、限幅器壓了幾 dB、HDR 的最響值與
 * 不衰減區的下緣（藍線），以及六秒的歷史曲線。**限幅壓超過 6 dB 會轉紅**
 * —— 那代表音量本來就太熱，不是某一層壞掉。
 */
;(window as unknown as Record<string, unknown>)['__audioMeter'] = (on = true) => {
  if (on && audioMeter === null) {
    audioMeter = createAudioMeter()
    document.body.appendChild(audioMeter.canvas)
  } else if (!on && audioMeter !== null) {
    audioMeter.canvas.remove()
    audioMeter = null
  }
  return audioMeter !== null
}

/**
 * **量測出口**：滑鼠搖桿。給 `(x, y)` 時直接放搖桿位置（−1…1）。
 *
 * 【為什麼要能直接放】無頭瀏覽器取得指標鎖的那一下會補送一個很大的 `movementX/Y`，
 * 搖桿一下被推到底；e2e 先把它放回中心再開始量。回傳的三軸是玩家座位這一步的指令
 */
;(window as unknown as Record<string, unknown>)['__stick'] = (x?: number, y?: number) => {
  if (x !== undefined && y !== undefined) {
    input.stickX = x
    input.stickY = y
  }
  const cmd = player.command
  return {
    mode: input.controlMode, active: input.stickActive,
    x: +input.stickX.toFixed(4), y: +input.stickY.toFixed(4),
    manual: cmd.manual,
    roll: +cmd.stickRoll.toFixed(4), pitch: +cmd.stickPitch.toFixed(4), yaw: cmd.stickYaw,
    // 鏡頭上方的世界 y 分量：跟著滾的話帶坡度時小於 1
    camUp: +ctx.camera.up.y.toFixed(3),
    // 迎角與臨界迎角，度
    alpha: +((player.aircraft.diag.aero.alpha * 180) / Math.PI).toFixed(1),
    alphaCrit: +((player.aircraft.spec.lift.alphaCrit * 180) / Math.PI).toFixed(1),
  }
}

;(window as unknown as Record<string, unknown>)['__godcam'] = (
  x: number, y: number, z: number, yawDeg = 0, pitchDeg = 0,
) => {
  godCam.position.set(x, y, z)
  // 搬過去就停在那裡，不帶著原本的滑行
  godCam.velocity.set(0, 0, 0)
  godCam.yaw = (yawDeg * Math.PI) / 180
  godCam.pitch = (pitchDeg * Math.PI) / 180
  return { x, y, z, yawDeg, pitchDeg }
}

/**
 * 打一片彈幕：`n` 顆落在 (`cx`, `cz`) 附近 `spread` 公尺內，走的是與炸彈
 * 落地**逐字相同**的那一支 `emitBlast(LAND_BLAST)`。省略座標時以地面目標
 * 的形心為準。
 *
 * `full`：改走選單短片的 `reelBomb`，連閃光、碎片、火星、地面火一起（陸上配方，
 * 落在水面也噴火星）。只有 `emitBlast` 的那一路不噴火星
 */
;(window as unknown as Record<string, unknown>)['__bombs'] = (
  n = 48, spread = 700, fires = false, cx?: number, cz?: number, full = false,
) => {
  if (fires) {
    for (const t of world.groundTargets) {
      const top = t.impactY - t.position.y
      lightGroundFire(groundFires, t.position.x, t.position.y + top * 0.3, t.position.z)
    }
  }
  let ax = 0
  let az = 0
  for (const t of world.groundTargets) { ax += t.position.x; az += t.position.z }
  const m = Math.max(1, world.groundTargets.length)
  const ox = cx ?? ax / m
  const oz = cz ?? az / m
  for (let k = 0; k < n; k++) {
    const bx = ox + (hash01(k * 7919 + 1) * 2 - 1) * spread
    const bz = oz + (hash01(k * 7919 + 2) * 2 - 1) * spread
    if (full) blastPresentation.reelBomb(bx, world.groundAt(bx, bz), bz, false, terrain, elapsed)
    else emitBlast(BLAST_POOLS, LAND_BLAST, bx, world.groundAt(bx, bz), bz, k * 97, 0, 0, 0)
  }
  return {
    at: { x: +ox.toFixed(0), z: +oz.toFixed(0) },
    smoke: blastSmoke.live,
    dust: blastDust.live,
    glow: blastGlow.live,
    // 【地面火的煙走另一個池】容量 16384，是彈幕煙池的八倍 —— 煙牆真要堆
    // 得起來只可能在這裡
    fireSmoke: shipFireSmoke.live,
  }
}

/**
 * 子彈打進地面的**量測出口**。
 *
 * - `strafe(n, x, z)`：從 (x, z) 西邊 500 m、高 290 m（30° 俯角）往那一點射 `n` 發，
 *   落點散在 4 m 內。走真正的彈丸 → `projectileHits` → 事件 → 渲染那條路；射手是
 *   自機，所以打中敵方地面目標一樣算命中。每一發起點往後錯開一個子步的距離，
 *   落地分散在不同子步 —— 擠在同一步會超過事件緩衝的 64 筆。
 * - `targets()`：存活地面目標的位置，對準它們驗「打到目標仍是火花」。
 * - `live()`：各池與火花的存活數。
 */
;(window as unknown as Record<string, unknown>)['__dirt'] = {
  strafe(n = 40, x = 0, z = 0) {
    const ty = world.groundAt(x, z)
    const ox = x - 500
    const oy = ty + 290
    const speed = 887
    const step = speed / 240
    for (let k = 0; k < n; k++) {
      const tx = x + (hash01(k * 7919 + 11) * 2 - 1) * 4
      const tz = z + (hash01(k * 7919 + 12) * 2 - 1) * 4
      const dx = tx - ox, dy = ty - oy, dz = tz - z
      const len = Math.hypot(dx, dy, dz)
      const back = k * step
      world.projectiles.spawn(
        ox - (dx / len) * back, oy - (dy / len) * back, z - (dz / len) * back,
        (dx / len) * speed, (dy / len) * speed, (dz / len) * speed,
        10, player.index, player.team === 'blue' ? 0 : 1, 2, 12.7,
      )
    }
    return { x, y: +ty.toFixed(1), z, n }
  },
  targets() {
    return world.groundTargets.filter((t) => t.alive)
      .map((t) => ({ x: +t.position.x.toFixed(0), z: +t.position.z.toFixed(0), team: t.team }))
  },
  /** 各池目前活著幾顆，加上火花 */
  live() {
    const p = dirt.pools
    return {
      clods: p.clods.live, mixClods: p.mixClods.live, spout: p.spout.live, dust: p.dust.live,
      sparks: sparks.live,
    }
  },
}

;(window as unknown as Record<string, unknown>)['__drill'] = (altitude = 5000) => {
  drillConfig = {
    units: lineAbreast(HEAD_ON, BF109K4, 1, P51D, 1),
    altitude,
    tas: 180,
    entryRange: 3000,
    schwarmSpacing: 800,
    lateralOffset: 0,
    altitudeSpread: 0,
    aiProfile: VETERAN,
    rules: { kind: 'annihilate' },
    tuning: NEUTRAL_TUNING,
  }
  try {
    mode = 'skirmish'
    pendingMission = null
    screen = 'battle'
    // 【與選單進戰鬥同一條】短片不停的話，離場清掉的雲它不會再鋪回來
    menuReel.stop()
    audio.music.stop()
    enterBattle()
    setPausedState(false)
    menu.show(screen)
  } finally {
    // 【一場一次】離開演練再開新戰鬥要拿到正常設定
    drillConfig = null
  }
  const drone = world.combatants.find((c) => c.team === 'red') ?? null
  drillDrone = drone
  if (drone !== null) {
    const level = new Vector3()
    drone.controller = {
      update(self, _dt, out2) {
        const v = self.state.velocity
        const h = Math.hypot(v.x, v.z)
        if (h > 1e-3) level.set(v.x / h, 0, v.z / h)
        else level.set(0, 0, -1).applyQuaternion(self.state.orientation)
        out2.aimWorld.copy(level)
        out2.throttle = 0.8
        out2.brake = 0
        out2.firing = false
        out2.bombing = false
        out2.upright = false
        out2.pull = false
        out2.trackTurn = false
        out2.releaseFloor = 0
        clearStick(out2)
      },
    }
  }
  return { seat: player.index, drone: drone?.index ?? -1 }
}

/**
 * 立體煙的**量測出口**：給 true／false 就當場切換立體（中）與平面，給檔次就換那一檔。回傳立體特效、這一場的世界與
 * 爆炸的發射口，讓腳本在指定的地方引爆
 */
;(window as unknown as Record<string, unknown>)['__solid'] = (on?: boolean | SolidSmoke) => {
  if (on !== undefined) { solid.choose(on === true ? 'medium' : on === false ? 'off' : on); void (on === false || on === 'off' ? flatBlasts.load() : solid.load()) }
  return { solid, world, blast: blastPresentation, terrain, camera: ctx.camera, renderer: ctx.renderer, scene: ctx.scene }
}

/** **量測出口**：這一場的風（m/s，只吹煙與塵） */
;(window as unknown as Record<string, unknown>)['__wind'] = () => ({ ...SMOKE_WIND })

/**
 * **量測出口**：這一場的界與倒數狀態。給 `(x, z)` 時先把玩家水平搬過去（高度不動），
 * 驗界外警告、倒數與接手僚機用
 */
;(window as unknown as Record<string, unknown>)['__arena'] = (x?: number, z?: number) => {
  if (screen !== 'battle' || loadingBattle) return null
  if (x !== undefined && z !== undefined) {
    const p = player.aircraft.state.position
    p.x = x
    p.z = z
  }
  const p = player.aircraft.state.position
  return {
    bounds: { ...arenaBounds }, outside: arena.outside, remaining: arena.remaining, expired: arena.expired,
    seat: player.index, alive: player.alive, x: p.x, z: p.z,
  }
}

// 只在外部探針呼叫時讀取當前戰局，不參與遊戲幀迴圈。
Object.assign(window, createBattleInspection({
  readState: () => ({ screen, player, world, battle }),
  input, playerAi, hudFrame, aimAssist, loop, getObjectiveRing: () => objectiveRing,
}))
