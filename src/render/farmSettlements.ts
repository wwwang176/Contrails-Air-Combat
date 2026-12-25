import { villageSite } from './flora'
import { type FloraSource } from '../core/floraBuffer'
import { regionAt, regionSeed, trackGap, trackWidthAt, REGION_SPACING, type RegionSample } from './fields'
import { settlementLayout, type Yard } from './settlements'
import { steppeLayout, type Blast, type GardenStrip, type LaneVillage, type StreetRibbon } from './steppeVillage'
import { FIELD_COLORS, type Season } from './season'
import type { Place } from '../world/landFeatures'

/**
 * # 程序生成的內陸地圖的村與小聚落
 *
 * 村的站址是區塊格的站址（`flora.ts` 的 `villageSite`），田圍著它們長
 * （`fields.ts` 的 `FIELD_REACH`）。每一個站址用洛伊納那一套生成器
 * （`settlements.ts`）蓋成一個 1944 年德國中部的村：三合院農莊、教堂、果園，團狀村
 * 與綠地村各半。每個村旁邊的田裡再撒零到兩個兩三座農莊的小聚落。
 *
 * 【位置只由區塊格決定】名字（生成器的種子）由格的索引組成，與畫到哪一格無關。
 */

/** 小聚落離村的站址多遠，m。田最窄也伸到 840 m（`FIELD_REACH` × 0.7 × 0.8），落在田裡 */
const HAMLET_RING = [500, 820] as const
/** 一個村旁邊最多幾個小聚落 */
const HAMLETS_MAX = 2
/** 村的人口（決定村的大小，`settlementRadius`） */
const VILLAGE_POP = [150, 900] as const
/**
 * 房子離凹路的邊至少多遠，用 `trackGap` 表示：它是離路心的兩倍（`flora.ts` 的
 * `LANE_BAND`），所以 16 是 8 m
 */
const LANE_CLEAR = 16
/** 村心離凹路的中心多遠，m。教堂連留地要整個在路旁 */
const CENTRE_OFFSET = 45

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}

/** `half` 見方的半邊以內的村與小聚落 */
export function farmPlaces(half: number): Place[] {
  return farmLaneVillages(half).map((v) => v.place)
}

/**
 * 同 `farmPlaces`，另外給每個村的站址（凹路上）與凹路的走向。**小聚落的站址與走向
 * 沿用它所屬的村**。草原街村（`steppeVillage.ts`）沿凹路排房子，要這兩個
 */
export function farmLaneVillages(half: number): LaneVillage[] {
  const out: LaneVillage[] = []
  const site = { x: 0, z: 0 }
  const seed = { x: 0, z: 0 }
  const n = Math.ceil(half / REGION_SPACING) + 1
  for (let j = -n; j <= n; j++) {
    for (let i = -n; i <= n; i++) {
      if (!villageSite(i, j, site)) continue
      if (Math.abs(site.x) > half || Math.abs(site.z) > half) continue
      // 【村心挪到路旁】站址在凹路正中間（兩顆種子的垂直平分線上），教堂放在那裡會
      // 被「不蓋在路上」擋掉。往這一格的種子挪 —— 那個方向正好垂直於路
      regionSeed(i, j, seed)
      const dl = Math.hypot(seed.x - site.x, seed.z - site.z) || 1
      const cx = site.x + ((seed.x - site.x) / dl) * CENTRE_OFFSET
      const cz = site.z + ((seed.z - site.z) / dl) * CENTRE_OFFSET
      const h = mix((i * 73856093) ^ (j * 19349663))
      const pop = VILLAGE_POP[0] + ((h & 0xffff) / 65536) * (VILLAGE_POP[1] - VILLAGE_POP[0])
      // 凹路的走向垂直於站址到種子的方向
      const lane = Math.atan2((seed.x - site.x) / dl, -(seed.z - site.z) / dl)
      const village = {
        place: { name: `v${i},${j}`, kind: 'village', x: cx, z: cz, pop: Math.round(pop) } as Place,
        siteX: site.x, siteZ: site.z, lane,
      }
      out.push(village)
      const hamlets = (h >>> 16) % (HAMLETS_MAX + 1)
      for (let k = 0; k < hamlets; k++) {
        const g = mix(h ^ (k * 0x9e3779b1))
        const a = ((g & 0xffff) / 65536) * Math.PI * 2
        const d = HAMLET_RING[0] + ((g >>> 16) / 65536) * (HAMLET_RING[1] - HAMLET_RING[0])
        out.push({
          place: { name: `h${i},${j},${k}`, kind: 'hamlet', x: site.x + Math.cos(a) * d, z: site.z + Math.sin(a) * d } as Place,
          siteX: site.x, siteZ: site.z, lane,
        })
      }
    }
  }
  return out
}

const REG: RegionSample = { r1: 0, r2: 0, ax: 0, az: 0, bx: 0, bz: 0, id: 0, angle: 0, cellW: 0, cellH: 0, tone: 0 }

/**
 * 村與小聚落的建築與樹，當成一個散佈器。**建地形時跑一次**（`settlementLayout` 預先
 * 算好、依 tile 分桶）。房子不蓋在凹路上
 */
export function farmSettlementFlora(half: number): FloraSource {
  return farmSettlements(half).flora
}


/** 村與小聚落的產出 */
export interface Settlements {
  /** 建築與樹 */
  readonly flora: FloraSource
  /** 每棟房子周圍的院子（草原街村沒有）。**機場與河道旁被清掉的房子也在裡面**，用 `standingYards` 濾 */
  readonly yards: readonly Yard[]
  /** 屋後的菜園（只有草原街村有） */
  readonly gardens: readonly GardenStrip[]
  /** 支路與岔路的土路帶（只有草原街村有） */
  readonly streets: readonly StreetRibbon[]
  /** 燒毀房子底下的彈坑貼片（只有草原街村有） */
  readonly blasts: readonly Blast[]
}

/**
 * 村與小聚落。
 *
 * @param season 草原格局（`FIELD_COLORS[season].layout === 'steppe'`）是俄國的大村；其餘是德國中部的團狀村與綠地村
 * @param war 戰場：不准蓋房子的地方、各村房子燒毀的比例、哪個村是大村（`world/rzhev.ts`）。
 *            只有草原村讀它；不是大村的畫成小村
 */
export function farmSettlements(
  half: number, season: Season = 'summer',
  war?: {
    readonly keepOut: (x: number, z: number) => boolean
    readonly burnRate: (name: string) => number
    readonly large?: (name: string) => boolean
  },
): Settlements {
  const onLane = (x: number, z: number): boolean => {
    regionAt(x, z, REG)
    return trackGap(x, z, REG) < trackWidthAt(x, z) + LANE_CLEAR
  }
  if (FIELD_COLORS[season].layout === 'steppe') {
    return { ...steppeLayout(farmLaneVillages(half), onLane, war?.keepOut, war?.burnRate, war?.large), yards: [] }
  }
  // 團狀村與綠地村各半：由站址座標的雜湊挑（`eastOfSaale` 在這裡只是村形的開關）
  const angerdorf = (x: number, z: number): boolean => (mix(Math.imul(Math.round(x), 73856093) ^ Math.round(z)) & 1) === 0
  const { flora, yards } = settlementLayout(farmPlaces(half), onLane, angerdorf)
  return { flora, yards, gardens: [], streets: [], blasts: [] }
}
