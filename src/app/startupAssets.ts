import type { MessageKey } from '../i18n'
import { AIRCRAFT_MODEL_COUNT, preloadAircraftModels } from '../render/geometry/buildAircraft'
import { GLB_TEMPLATE_PARTS } from '../render/geometry/glb'
import { groundModelUrls, preloadGroundModels } from '../render/geometry/ground'
import { SHIP_LOAD_PARTS, preloadShipModels } from '../render/shipAssets'
import { BALLOON_MODEL_COUNT, preloadBalloonModel } from '../render/balloons'
import { FLORA_MODEL_COUNT, preloadFloraModels } from '../render/floraModels'
import { fileFraction, type LoadingScreen } from '../ui/loading'

/**
 * 每一類佔整條的多少，加起來是 1。照實際花的時間分，不照檔數：地面單位的檔數最多，
 * 但都很小，照檔數的話最後那一瞬間會衝過大半條。
 */
export const STARTUP_SHARE = { aircraft: 0.4, ships: 0.4, ground: 0.15, flora: 0.05 } as const

/**
 * 啟動時備妥同步建模需要的樣板。載入畫面在 HTML 裡已蓋著，全部完成才收。
 * 任務專用的廠區與機場佈景在進關卡時載入，不阻擋選單啟動。
 */
export async function preloadStartupAssets(loading: Pick<LoadingScreen, 'set' | 'step' | 'hold' | 'finish'>): Promise<void> {
  const shipIds = ['essex', 'wichita', 'fletcher', 'lst'] as const
  let base = 0
  /** 載一類：`count` 是 `run` 會回報幾次 */
  async function group(
    label: MessageKey, share: number, count: number, run: (part: () => void) => Promise<void>,
  ): Promise<void> {
    let done = 0
    await loading.step(label, base)
    await run(() => loading.set(label, base + share * fileFraction(++done, count)))
    base += share
  }

  await loading.hold()
  await group('loading.aircraft', STARTUP_SHARE.aircraft, AIRCRAFT_MODEL_COUNT * GLB_TEMPLATE_PARTS,
    (part) => preloadAircraftModels(undefined, part))
  // 同步建船需要四種樣板；任一種漏載會讓使用該艦級的關卡無法進場。
  await group('loading.ships', STARTUP_SHARE.ships, shipIds.length * SHIP_LOAD_PARTS,
    (part) => preloadShipModels(shipIds, undefined, part))
  await group('loading.ground', STARTUP_SHARE.ground, groundModelUrls().length + BALLOON_MODEL_COUNT, async (part) => {
    await preloadGroundModels(undefined, part)
    await preloadBalloonModel(part)
  })
  // 植被近距離兩級的模型。沒載的話地形照樣建得起來，近處的樹退回程序幾何
  await group('loading.flora', STARTUP_SHARE.flora, FLORA_MODEL_COUNT, (part) => preloadFloraModels(undefined, part))
  await loading.finish('loading.done')
}
