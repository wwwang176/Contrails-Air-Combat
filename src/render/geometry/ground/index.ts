import type { BufferGeometry } from 'three'
import { GROUND_UNITS, type GroundUnit, type GroundUnitId } from '../../../specs/ground'
import { groundGlb, preloadGroundGlbs, type GroundGlbSource } from './glb'
import type { GroundTurretNodes } from './turret'
import { DEG } from '../../../core/math'
import { buildBoxcar, buildFlatcar, buildLocomotive, buildTender } from './train'
import { PLANT_BUILDERS } from './plant'
import { buildBombDump, buildFuelDump, FUEL_DUMP_LAYOUTS } from './dump'
import { bakeParkedAircraft } from './parked'
import type { GroundSkinSpec } from './skin'
import { BLITZ_SKIN, CCKW_SKIN, T34_SKIN, M4A3_SKIN, M1_SKIN, ZIS3_SKIN, PANZER4_SKIN, F18_SKIN, M16_SKIN, TIGER_SKIN, F38_SKIN, ZIS5_SKIN, Z15_SKIN, INFANTRY_SKIN, MORTAR_SKIN } from './stains'

/**
 * 地面單位的幾何來源：GLB 的路徑，或程式化的建構函數。兩條路的產物相同（一顆
 * 不共用頂點、帶頂點色的幾何），呼叫端用 `groundGeometry` 拿，不必分辨。
 *
 * GLB 共用快取幾何；程序化模型每次建構回傳可獨立釋放的幾何。
 */
export type GroundModel =
  | {
    readonly glb: string
    /**
     * 不納入命中盒的節點（名稱開頭，須與 GLB 的節點名一致）：砲管，以及砲塔轉到側面會伸出
     * 盒子的薄零件（座椅、防盾）。上下抬那一組（`turret.elevate` 的後代）本來就不算
     */
    readonly barrelNodes: readonly string[]
    /**
     * 會轉的砲塔：兩個轉軸節點的名字。有登記的，載入時拆成固定／水平轉／上下抬三塊
     * （`GUN_TURRET_KEY`），畫面照瞄準方向轉。**同一支 GLB 的每一筆登記要相同**
     */
    readonly turret?: GroundTurretNodes
  }
  | {
    readonly build: (variant: number) => BufferGeometry
    /** 有幾種擺法（`build` 收 0…n−1）。省略即只有一種 */
    readonly variants?: number
  }

export interface GroundModelSet {
  readonly model: GroundModel
  /** 用 `groundSkin.ts` 的表面，內容是使用痕跡與特別的零件（低模跟著用）。GLB 一定要登記，程序化的不用 */
  readonly skin?: GroundSkinSpec
  /**
   * 遠處用的低模。**省略即這一種沒有 LOD**，一律走 `model`。
   *
   * 【`real*` 與 `hull` 一律對著 `model` 量】低模只在遠處出現，而那兩項是
   * 尺寸與命中判定 —— 拿低模去對就會隨著低模的精簡程度漂。
   *
   * 【有砲塔的，低模的轉軸與砲口要和 `model` 同一個位置】砲口的位置只量 `model`，
   * 不同的話切換時砲管會跳、槍焰不在管口。
   */
  readonly lodModel?: GroundModel
}

/** 共用同一支 GLB 的單位用同一份節點名 —— 預載時會檢查一致 */
const F18_TURRET: GroundTurretNodes = { traverse: 'F18_Traverse', elevate: 'F18_Elevate' }
const T34_TURRET: GroundTurretNodes = { traverse: 'T34_Traverse', elevate: 'T34_Elevate' }
const F38_TURRET: GroundTurretNodes = { traverse: 'F38_Traverse', elevate: 'F38_Elevate' }
const M4_TURRET: GroundTurretNodes = { traverse: 'M4_Traverse', elevate: 'M4_Elevate' }
/** Flak 38 的座椅、防盾跟著砲塔轉，轉到側面會伸出盒子 —— 比照砲管不算命中 */
const F38_LOOSE = ['F38_Barrel_', 'F38_Seat_', 'F38_Shield']

/** 新增單位時，型別檢查要求同時提供模型；物理規格不依賴此表。 */
export const GROUND_MODELS: Readonly<Record<GroundUnitId, GroundModelSet>> = {
  tank: {
    model: { glb: '/models/t34.glb', barrelNodes: ['T34_Gun'], turret: T34_TURRET },
    skin: T34_SKIN,
    lodModel: { glb: '/models/t34_lod2.glb', barrelNodes: ['T34_Gun'], turret: T34_TURRET },
  },
  tankDug: {
    model: { glb: '/models/t34.glb', barrelNodes: ['T34_Gun'], turret: T34_TURRET },
    skin: T34_SKIN,
    lodModel: { glb: '/models/t34_lod2.glb', barrelNodes: ['T34_Gun'], turret: T34_TURRET },
  },
  // 蘇軍支援砲與德軍反坦克砲共用 ZiS-3 的模型
  atGun: {
    model: {
      glb: '/models/zis3.glb', barrelNodes: ['ZIS3_Barrel'],
      turret: { traverse: 'ZIS3_Traverse', elevate: 'ZIS3_Elevate', yawLimit: 27 * DEG },
    },
    skin: ZIS3_SKIN,
    lodModel: {
      glb: '/models/zis3_lod2.glb', barrelNodes: ['ZIS3_Barrel'],
      turret: { traverse: 'ZIS3_Traverse', elevate: 'ZIS3_Elevate', yawLimit: 27 * DEG },
    },
  },
  panzer4: {
    model: { glb: '/models/panzer4.glb', barrelNodes: ['PZ4_Gun'], turret: { traverse: 'PZ4_Traverse', elevate: 'PZ4_Elevate' } },
    skin: PANZER4_SKIN,
    lodModel: { glb: '/models/panzer4_lod2.glb', barrelNodes: ['PZ4_Gun'], turret: { traverse: 'PZ4_Traverse', elevate: 'PZ4_Elevate' } },
  },
  tiger: {
    model: { glb: '/models/tiger.glb', barrelNodes: ['TIG_Gun'], turret: { traverse: 'TIG_Traverse', elevate: 'TIG_Elevate' } },
    skin: TIGER_SKIN,
    lodModel: { glb: '/models/tiger_lod2.glb', barrelNodes: ['TIG_Gun'], turret: { traverse: 'TIG_Traverse', elevate: 'TIG_Elevate' } },
  },
  // 兩隊共用一支，軍服的顏色照隊伍換（`livery.ts` 的 `uniformGeometry`）
  infantry: {
    model: { glb: '/models/infantry.glb', barrelNodes: [] },
    skin: INFANTRY_SKIN,
    lodModel: { glb: '/models/infantry_lod2.glb', barrelNodes: [] },
  },
  mortar: {
    model: { glb: '/models/mortar.glb', barrelNodes: [] },
    skin: MORTAR_SKIN,
    lodModel: { glb: '/models/mortar_lod2.glb', barrelNodes: [] },
  },
  truck: {
    model: { glb: '/models/zis5.glb', barrelNodes: [] },
    skin: ZIS5_SKIN,
    lodModel: { glb: '/models/zis5_lod2.glb', barrelNodes: [] },
  },
  deTruck: {
    model: { glb: '/models/opel_blitz.glb', barrelNodes: [] },
    skin: BLITZ_SKIN,
    lodModel: { glb: '/models/opel_blitz_lod2.glb', barrelNodes: [] },
  },
  flakHeavy: {
    model: { glb: '/models/flak18.glb', barrelNodes: ['F18_Barrel'], turret: F18_TURRET },
    skin: F18_SKIN,
    // 盟 M2 一關 48 門
    lodModel: { glb: '/models/flak18_lod2.glb', barrelNodes: ['F18_Barrel'], turret: F18_TURRET },
  },
  flakLight: {
    model: { glb: '/models/flak38.glb', barrelNodes: F38_LOOSE, turret: F38_TURRET },
    skin: F38_SKIN,
    lodModel: { glb: '/models/flak38_lod2.glb', barrelNodes: F38_LOOSE, turret: F38_TURRET },
  },
  usTank: {
    model: { glb: '/models/m4a3.glb', barrelNodes: ['M4_Gun'], turret: M4_TURRET },
    skin: M4A3_SKIN,
    lodModel: { glb: '/models/m4a3_lod2.glb', barrelNodes: ['M4_Gun'], turret: M4_TURRET },
  },
  usTruck: {
    model: { glb: '/models/cckw.glb', barrelNodes: [] },
    skin: CCKW_SKIN,
    lodModel: { glb: '/models/cckw_lod2.glb', barrelNodes: [] },
  },
  usFlakTrack: {
    model: {
      glb: '/models/m16.glb', barrelNodes: ['M16_Barrel_'],
      turret: { traverse: 'M16_Traverse', elevate: 'M16_Elevate' },
    },
    skin: M16_SKIN,
    lodModel: { glb: '/models/m16_lod2.glb', barrelNodes: ['M16_Barrel_'], turret: { traverse: 'M16_Traverse', elevate: 'M16_Elevate' } },
  },
  usFlakHeavy: {
    model: { glb: '/models/m1_90mm.glb', barrelNodes: ['M1_Barrel_'], turret: { traverse: 'M1_Traverse', elevate: 'M1_Elevate' } },
    skin: M1_SKIN,
    lodModel: { glb: '/models/m1_90mm_lod2.glb', barrelNodes: ['M1_Barrel_'], turret: { traverse: 'M1_Traverse', elevate: 'M1_Elevate' } },
  },
  locomotive: { model: { build: buildLocomotive } },
  tender: { model: { build: buildTender } },
  boxcar: { model: { build: buildBoxcar } },
  flatcar: { model: { build: buildFlatcar } },
  hydroTower: { model: { build: PLANT_BUILDERS.hydroTower } },
  chimney: { model: { build: PLANT_BUILDERS.chimney } },
  boilerHouse: { model: { build: PLANT_BUILDERS.boilerHouse } },
  oilTank: { model: { build: PLANT_BUILDERS.oilTank } },
  gasHolder: { model: { build: PLANT_BUILDERS.gasHolder } },
  coolingTower: { model: { build: PLANT_BUILDERS.coolingTower } },
  // 遠處減少停機坪的三角形數，近處仍用正式模型；距離門檻與飛行模型共用。
  parkedB17: {
    model: { build: () => bakeParkedAircraft('b17g') },
    lodModel: { build: () => bakeParkedAircraft('b17g_lod2') },
  },
  fuelDump: { model: { build: buildFuelDump, variants: FUEL_DUMP_LAYOUTS.length } },
  bombDump: { model: { build: buildBombDump } },
  // 光束在 `render/searchlights.ts`，燈筒跟著它轉
  searchlight: {
    model: { glb: '/models/z15_4.glb', barrelNodes: [], turret: { traverse: 'Z15_Traverse', elevate: 'Z15_Elevate' } },
    skin: Z15_SKIN,
    lodModel: { glb: '/models/z15_4_lod2.glb', barrelNodes: [], turret: { traverse: 'Z15_Traverse', elevate: 'Z15_Elevate' } },
  },
  // 槳葉獨立，停機線暖機時可慢轉。
  parkedP51: { model: { build: () => bakeParkedAircraft('p51d', true) } },
}

/** 預載 GLB 依單位登記順序去重，保持載入順序與進度回報。 */
export function groundModelUrls(): string[] {
  return [...new Set(glbSources().map((s) => s.url))]
}

/** 每一種單位的 GLB，低模排在它的正式模型後面 */
function glbSources(): GroundGlbSource[] {
  const sources: GroundGlbSource[] = []
  for (const u of GROUND_UNITS) {
    const { model, lodModel, skin } = GROUND_MODELS[u.id]
    if (!('glb' in model)) continue
    // 沒有表面資料的幾何進了車輛的合批，顏色會是錯的而且不報錯
    if (skin === undefined) throw new Error(`${u.id} 是 GLB，但沒有登記 skin`)
    const turret = model.turret === undefined ? {} : { turret: model.turret }
    sources.push({ url: model.glb, ...turret, skin })
    if (lodModel !== undefined && 'glb' in lodModel) sources.push({ url: lodModel.glb, ...turret, skinOf: model.glb })
  }
  return sources
}

/** 開場 await 一次；每載好一支 GLB 回報一次，之後同步取用幾何。 */
export async function preloadGroundModels(
  fetcher?: (url: string) => Promise<ArrayBuffer>,
  onLoaded?: () => void,
): Promise<void> {
  await preloadGroundGlbs(glbSources(), fetcher, onLoaded)
}

/**
 * GLB 回共用幾何，程序化模型回新幾何；呼叫端不可改動共用幾何。
 * `variant` 只對有多種擺法的程序化模型有作用（`groundVariants`），其餘忽略
 */
export function groundGeometry(unit: GroundUnit, variant = 0): BufferGeometry {
  const { model } = GROUND_MODELS[unit.id]
  return 'glb' in model ? groundGlb(model.glb) : model.build(variant)
}

/** 這一種單位有幾種擺法；GLB 與沒登記的都是 1 */
export function groundVariants(unit: GroundUnit): number {
  const { model } = GROUND_MODELS[unit.id]
  return 'build' in model ? model.variants ?? 1 : 1
}

/** 無低模或全域地面 LOD 開關關閉時回 null。 */
export function groundLodGeometry(unit: GroundUnit): BufferGeometry | null {
  const m = GROUND_MODELS[unit.id].lodModel
  if (m === undefined) return null
  if ((globalThis as Record<string, unknown>)['__PARKED_LOD'] === false) return null
  return 'glb' in m ? groundGlb(m.glb) : m.build(0)
}
