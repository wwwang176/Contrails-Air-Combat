import type { Object3D } from 'three'
import type { SceneContext } from '../render/scene'
import type { Terrain, TerrainKind } from '../render/terrain'
import type { MenuReel } from './menuReel'
import type { createEffectStepper } from '../render/effectStepper'
import type { createSceneWeather } from '../render/sceneWeather'
import type { createSpray } from '../render/spray'
import type { createVortex } from '../render/vortex'
import type { createSteamEmission } from '../render/steamEmission'
import type { createWakes } from '../render/wake'
import type { createGroundFires } from '../render/groundFires'
import { stepShipFires, type createShipFires } from '../render/shipFires'
import type { createFireCrowd } from '../render/fireCrowd'
import type { CloudSky } from '../render/solidClouds'
import type { SolidEffects } from '../render/solidEffects'
import { DAY_PALETTES } from '../render/timeOfDay'
import { applyFlash, stepStorm } from '../render/storm'

export interface MenuBackgroundFrameDeps {
  readonly ctx: SceneContext
  readonly menuReel: MenuReel
  getTerrain(): Terrain
  getTerrainKind(): TerrainKind
  readonly sceneWeather: ReturnType<typeof createSceneWeather>
  readonly stepEffects: ReturnType<typeof createEffectStepper>
  readonly spray: ReturnType<typeof createSpray>
  readonly vortex: ReturnType<typeof createVortex>
  readonly steamEmission: ReturnType<typeof createSteamEmission>
  readonly fireCrowd: ReturnType<typeof createFireCrowd>
  readonly groundFires: ReturnType<typeof createGroundFires>
  readonly shipFires: ReturnType<typeof createShipFires>
  readonly wakes: ReturnType<typeof createWakes>
  /** 立體的爆炸與火。省略 = 一律平面的 */
  readonly solid?: Pick<SolidEffects, 'fires' | 'prepare' | 'steam'>
  readonly clouds?: Pick<CloudSky, 'prepare'>
  readonly emitFirePuff: (x: number, y: number, z: number) => void
  readonly rainGroundAt: (x: number, z: number) => number
  readonly updateFireCrowd: typeof import('../render/fireCrowd').updateFireCrowd
  readonly stepGroundFires: typeof import('../render/groundFires').stepGroundFires
  readonly playThunder: (distance: number, bearing: number) => void
  /** 鏡頭上的雨水。`seconds` 是這一幀短片走了多久 */
  readonly updateLensRain: (seconds: number) => void
  /** 動態模糊的來源（`hdr.setMotion` 給的那一個陣列）；幀迴圈開頭已經清空 */
  readonly motionMovers: Object3D[]
}

/** 推進並渲染一幀主選單背景短片，不碰戰鬥狀態 */
export function createMenuBackgroundFrame(deps: MenuBackgroundFrameDeps) {
  const {
    ctx, menuReel, getTerrain, getTerrainKind, sceneWeather, stepEffects, spray, vortex,
    steamEmission, fireCrowd, groundFires, shipFires, wakes, emitFirePuff,
    rainGroundAt, updateFireCrowd, stepGroundFires, playThunder, updateLensRain, motionMovers, solid, clouds,
  } = deps

  return function drawMenuBackground(frameSeconds: number, elapsed: number): void {
    menuReel.update(frameSeconds, elapsed)
    // 短片可能在 update 裡換場；此時才讀取，不能保留已釋放的地形。
    const terrain = getTerrain()
    const terrainKind = getTerrainKind()
    // 【定格時特效也停】只停短片的話，殘骸與煙照樣往下掉、往外散，截到的不是那一秒
    // 【慢動作時特效也慢】短片變速時，煙、火、曳光照畫面秒數散開的話，只有飛機在慢
    const fx = menuReel.hold || menuReel.preparing ? 0 : frameSeconds * menuReel.rate
    stepEffects(fx, elapsed, terrain, elapsed)
    spray.step(fx)
    vortex.step(fx)
    // 短片地上的煙囪與冷卻塔冒白煙（炸毀的就停）
    // 【備東西時不點立體的】地形還是上一段的，廠區的煙囪會留到下一段
    if (menuReel.preparing || solid?.steam(menuReel.props, terrainKind) !== true) steamEmission.emitPlantSteam(fx, menuReel.props, terrainKind)
    // 短片投下的炸彈點的地面火、魚雷的航跡。【擠在一起的火少冒煙】短片的地面火也要
    // 照密度節流，不然一串炸彈的火全速冒煙。船火只有立體的走這個池，平面的由短片自己冒
    updateFireCrowd(fireCrowd, groundFires, shipFires, menuReel.ships, fx)
    const covered = solid?.fires(menuReel.ships, fx)
    stepShipFires(shipFires, menuReel.ships, fx, emitFirePuff, fireCrowd.ship, covered?.ship)
    stepGroundFires(groundFires, fx, emitFirePuff, fireCrowd.ground, covered?.ground)
    wakes.bindOcean(terrain.oceanHeight)
    wakes.step(fx, elapsed, terrain.heightAt)
    terrain.update(elapsed, ctx.camera.position.x, ctx.camera.position.z)
    if (sceneWeather.storm !== null) {
      applyFlash(ctx.lights, ctx.sky, DAY_PALETTES.storm, stepStorm(sceneWeather.storm, fx, playThunder))
      sceneWeather.rain?.setSky(ctx.sky)
    }
    if (sceneWeather.rain !== null) {
      sceneWeather.rain.roofs.gather(ctx.camera.position, menuReel.props, menuReel.ships)
      sceneWeather.rain.update(ctx.camera.position, fx, frameSeconds, false, rainGroundAt)
    }
    // 短片換段在 `update` 裡：要在它之後才收，不然收到的是已經拆掉的演員
    menuReel.fillMovers(motionMovers)
    if (menuReel.preparing) return
    updateLensRain(fx)
    solid?.prepare(ctx.camera)
    clouds?.prepare(ctx.scene, ctx.camera, motionMovers)
    ctx.draw(ctx.scene, ctx.camera)
  }
}
