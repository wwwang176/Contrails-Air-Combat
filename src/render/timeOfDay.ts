import { Color, Vector3 } from 'three'
import { SKY_GRADIENT_POWER, SKY_HORIZON, SKY_ZENITH, SUN_DISC } from './sky'
import { SEA_COLOR, SEA_HORIZON_COLOR } from './oceanStyle'
import { FOG_DENSITY, MARITIME_FOG_DENSITY } from './fog'
import type { TerrainKind } from '../world/terrainKind'
import type { TimeOfDay } from '../world/timeOfDay'
// 【只匯入型別】這兩支都要用這裡的值，值匯入會成環

/**
 * # 時段
 *
 * 光照的設定值。任務由卡片指定（`MissionBattle.timeOfDay`，省略 = 正午）、
 * 遭遇戰由玩家在編組頁選（`SkirmishSetup.timeOfDay`）。
 *
 * 【不是日夜循環】場上的光照開局後固定不變 —— 遠處植被的亮度是烘進頂點色
 * 的（見 `lighting.ts`），會隨時間變的光照要把那一份也一起重烘。
 *
 * 【聯集本身住在 `world/`】見 `world/timeOfDay.ts`。這裡再匯出，既有的
 * import 站點不用動 —— 與 `TerrainKind` 同一個安排。
 */
export type { TimeOfDay }

/**
 * 【`novemberNoon`、`storm`、`winterMorning` 排最後】它們進工具頁的時段按鈕，
 * **不進遭遇戰選單** —— `ui/menu.ts` 的那份清單是手寫的四筆，任務卡才會選它們。
 */
export const TIME_OF_DAY_IDS: readonly TimeOfDay[] = [
  'dawn', 'noon', 'dusk', 'night', 'novemberNoon', 'storm', 'winterMorning',
]

/**
 * 一個時段的完整光照設定。
 *
 * **顏色一律是 sRGB 的十六進位字面值**，與 `sky.ts` / `ocean.ts` 的常數
 * 同一個慣例 —— `new Color(hex)` 會轉進線性工作空間，而天空著色器末端的
 * `colorspace_fragment` 再轉回去。
 */
export interface DayPalette {
  readonly id: TimeOfDay
  readonly name: string
  /** 天空漸層的兩端與指數，語意見 `sky.ts` 的 `SKY_HORIZON`。 */
  readonly skyHorizon: number
  readonly skyZenith: number
  readonly skyPower: number
  /** 星點強度，0 = 沒有星星。只有上半球看得到。 */
  readonly stars: number
  /** 由地面**指向光源**的方向，不必先正規化。夜間指的是月亮。 */
  readonly sunDir: readonly [number, number, number]
  readonly sunColor: number
  readonly sunIntensity: number
  /**
   * 天空上太陽本體與日暈的亮度（線性，乘在 `sunColor` 上；見 `sky.ts` 的 `SUN_DISC`）。
   * 0 = 看不到太陽。夜間是月亮
   */
  readonly sunDisc: number
  readonly hemiSky: number
  readonly hemiGround: number
  readonly hemiIntensity: number
  readonly ambientColor: number
  readonly ambientIntensity: number
  /** 海的本色，與 `ocean.ts` 的 `SEA_COLOR` 同一個位置。 */
  readonly seaColor: number
  /** 海面接近地平線時融向的顏色。 */
  readonly seaHorizon: number
  /**
   * 海面碎光的強度倍率，`ocean.ts` 的 `SPARKLE_STRENGTH` 乘上它。正午 = 1。
   *
   * 【為什麼是倍率而不是絕對值】碎光的形狀由 `ocean.ts` 那十幾個常數決定，
   * 那是另一份調校。這裡只管「這個時段的海該閃多亮」。
   *
   * 【夜間非壓不可】碎光是加色的，總量與光照強度無關 —— 暗海上同一批亮面
   * 會變成整片白色多邊形，而不是水面的閃爍。
   */
  readonly sparkle: number
  /**
   * 遠處植被（點池）材質色的倍率。正午 = 1。
   *
   * **不改變點的亮度**：點的亮度由視角係數表照三盞燈算（`viewShade.ts`），表把這個倍率與
   * `foliageTint` 除掉
   */
  readonly foliage: number
  /** 點池材質色的染色，sRGB；省略時不染色。與 `foliage` 一樣在視角係數表裡除掉 */
  readonly foliageTint?: number
  /** 地面與植被額外混入霧色的比例，0～1；不改全場距離霧與物件光照。 */
  readonly groundHaze?: number
  readonly fogDensity: number
}

/**
 * 四個時段。
 *
 * 【`noon` 是恆等】它的每一個欄位都直接引用 `sky.ts` / `ocean.ts` 的模組層
 * 常數，所以「沒有指定時段」的關卡與所有既有的基準線完全不受影響。
 * **要改正午請改那些常數，不要在這裡寫第二份數字。**
 *
 * 【三個新時段的太陽都很低】清晨與黃昏的仰角約 7°，逆光時海面的鏡面反射
 * 因此撐起大部分亮度 —— 那正是這兩個時段看起來與正午不同的主因，不是天空色。
 *
 * 【夜間是有月光的夜，不是全黑】史實的夜襲確實接近全黑，但那樣玩家看不到
 * 艦隊也看不到海平面。月亮放在高仰角、冷色、強度 0.35。
 */
export const DAY_PALETTES: Readonly<Record<TimeOfDay, DayPalette>> = {
  dawn: {
    id: 'dawn',
    name: '清晨',
    skyHorizon: 0xffd9b4,
    skyZenith: 0x2b5586,
    skyPower: 0.7,
    stars: 0,
    sunDir: [-0.62, 0.13, 0.77],
    sunColor: 0xffc79a,
    sunIntensity: 1.5,
    sunDisc: 10,
    hemiSky: 0xa8c2dc,
    hemiGround: 0x2b3138,
    hemiIntensity: 0.6,
    ambientColor: 0xdfe8f4,
    ambientIntensity: 0.12,
    seaColor: 0x16293c,
    seaHorizon: 0x51637a,
    sparkle: 0.75,
    foliage: 0.6,
    fogDensity: 0.8e-5,
  },
  noon: {
    id: 'noon',
    name: '正午',
    skyHorizon: SKY_HORIZON,
    skyZenith: SKY_ZENITH,
    skyPower: SKY_GRADIENT_POWER,
    stars: 0,
    sunDir: [-0.4, 0.8, 0.45],
    sunColor: 0xfff2e0,
    sunIntensity: 2.2,
    sunDisc: SUN_DISC,
    hemiSky: 0xbfd8ee,
    hemiGround: 0x2a3a48,
    hemiIntensity: 0.9,
    ambientColor: 0xffffff,
    ambientIntensity: 0.15,
    seaColor: SEA_COLOR,
    seaHorizon: SEA_HORIZON_COLOR,
    sparkle: 1,
    foliage: 1,
    fogDensity: FOG_DENSITY,
  },
  dusk: {
    id: 'dusk',
    name: '黃昏',
    skyHorizon: 0xff9a52,
    skyZenith: 0x1e3c70,
    skyPower: 0.62,
    stars: 0.15,
    sunDir: [0.72, 0.1, 0.68],
    sunColor: 0xff9645,
    sunIntensity: 1.7,
    sunDisc: 10,
    hemiSky: 0x8c9ab8,
    hemiGround: 0x2c2622,
    hemiIntensity: 0.5,
    ambientColor: 0xe8d2c0,
    ambientIntensity: 0.1,
    seaColor: 0x13243a,
    seaHorizon: 0x6e5468,
    sparkle: 0.85,
    foliage: 0.32,
    foliageTint: 0xffc6ae,
    fogDensity: 0.9e-5,
  },
  night: {
    id: 'night',
    name: '夜間',
    skyHorizon: 0x1d3149,
    skyZenith: 0x050a15,
    skyPower: 0.9,
    stars: 1,
    sunDir: [0.35, 0.62, -0.5],
    sunColor: 0xc2d2ee,
    sunIntensity: 0.38,
    // 月亮：剛過光暈門檻，只有一小圈
    sunDisc: 2.5,
    hemiSky: 0x2b3c58,
    hemiGround: 0x070a10,
    hemiIntensity: 0.26,
    ambientColor: 0xa8bcdc,
    ambientIntensity: 0.05,
    seaColor: 0x070d17,
    seaHorizon: 0x1b2736,
    sparkle: 0.18,
    foliage: 0.16,
    fogDensity: 1.1e-5,
  },
  /**
   * 深秋的正午：51°N 的十一月，太陽仰角只有二十幾度、天色灰白、遠處泛霧。
   * 洛伊納（`world/leuna.ts`）的色盤是為它調的。海色照抄正午 —— 內陸用不到。
   * **起始值，拿眼睛校。**
   *
   * 【`name` 與其他四個時段一樣是四個字以內】展示區的分頁窄，更長的會直排。
   */
  novemberNoon: {
    id: 'novemberNoon',
    name: '秋天正午',
    skyHorizon: 0xd9d9d6,
    skyZenith: 0x7f93a8,
    skyPower: 0.9,
    stars: 0,
    // 仰角 ≈ 25°
    sunDir: [-0.55, 0.42, 0.72],
    sunColor: 0xfff0dc,
    sunIntensity: 1.5,
    sunDisc: 18,
    hemiSky: 0xb9c2cc,
    hemiGround: 0x3a3630,
    hemiIntensity: 0.8,
    ambientColor: 0xdfe3e8,
    ambientIntensity: 0.22,
    seaColor: SEA_COLOR,
    seaHorizon: SEA_HORIZON_COLOR,
    sparkle: 0.6,
    foliage: 0.85,
    // 【秋霾】比正午濃得多：15 km 化掉四分之一、30 km 化掉三分之二，地平線上的
    // 遠海全化進天色。5 km 的纏鬥距離上只淡 3%
    fogDensity: 3.5e-5,
  },
  /**
   * 雷雨的午後：整片低垂的積雨雲，沒有直射的太陽，遠處被雨幕吃掉。**不下雨**
   * —— 閃電與雷聲在 `render/storm.ts`，它每幀把燈與天空往亮處推一下再放回來，
   * 基準就是這一組。海色照抄正午再壓暗。**起始值，拿眼睛校。**
   *
   * 【太陽很弱但不是零】陰天仍然有方向：雲底比較亮的那一側。完全拿掉的話
   * 低多邊形的面分不出明暗，地形整片糊成一色。
   */
  storm: {
    id: 'storm',
    name: '雷雨',
    skyHorizon: 0x6a7179,
    skyZenith: 0x2f353d,
    skyPower: 0.8,
    stars: 0,
    sunDir: [-0.3, 0.85, 0.4],
    sunColor: 0xc9ced6,
    sunIntensity: 0.55,
    // 整片積雨雲擋著，看不到太陽
    sunDisc: 0,
    hemiSky: 0x8b939c,
    hemiGround: 0x22272b,
    hemiIntensity: 0.75,
    ambientColor: 0xb9c1ca,
    ambientIntensity: 0.2,
    seaColor: 0x12202b,
    seaHorizon: 0x444e57,
    sparkle: 0.15,
    foliage: 0.55,
    /**
     * 【雨幕】15 km 外蓋掉三分之二、25 km 外幾乎全白 —— 場地外的遠景陸地是低模，
     * 要讓它化進天色裡（`render/leyteGround.ts`）。5 km 的纏鬥距離上敵機只淡一成。
     */
    fogDensity: 7.0e-5,
  },
  /**
   * 十一月下旬的清晨，雪原：太陽只有 10° 高、陽光冷白，天空與地平線是灰白，**霧也是白的**
   * （霧色等於地平線的天色）。
   *
   * 【雪的反光】`hemiGround` 調到很亮 —— 地面是雪，朝下的光不是暗的，而是接近天空的亮度。不補的話
   * 白色的地只有直射光照亮，背光面是一片髒灰。
   *
   * 【照度與起伏】朝上的面總照度要約 2（正午約 2.7）雪才讀得出是白的，低了就是一片灰、高了整片過曝、田塊
   * 與地物的對比被吃掉。太陽只有 10° 高，朝上的面只吃到 `sunIntensity × 0.17`；但丘陵的向陽坡與背陽坡
   * 吃到的差就靠這一項，所以它要夠大（4.5），地面的起伏才看得出來；其餘照度由 `hemiIntensity` 補。
   *
   * 【霧比正午濃】冷空氣裡的水氣與雪粉；遠景一片白，近處還看得出戰場。
   */
  winterMorning: {
    id: 'winterMorning',
    name: '冬季清晨',
    skyHorizon: 0xe4e9ee,
    skyZenith: 0x9fb1c4,
    skyPower: 0.8,
    stars: 0,
    // 仰角 ≈ 10°
    sunDir: [0.93, 0.174, 0.32],
    sunColor: 0xe8eefc,
    sunIntensity: 4.5,
    sunDisc: 12,
    hemiSky: 0xdce4ec,
    hemiGround: 0xaab4be,
    hemiIntensity: 1.5,
    ambientColor: 0xdfe8f2,
    ambientIntensity: 0.3,
    seaColor: SEA_COLOR,
    seaHorizon: SEA_HORIZON_COLOR,
    sparkle: 1,
    foliage: 1,
    fogDensity: 4.0e-5,
  },
}

type TerrainPaletteOverrides = Partial<Record<TimeOfDay, Partial<DayPalette>>>

const MARITIME_OVERRIDES: TerrainPaletteOverrides = {
  noon: { fogDensity: MARITIME_FOG_DENSITY },
}

/** 地形只列出要覆寫的欄位；未列出的時段與欄位沿用基本設定。 */
const TERRAIN_OVERRIDES: Partial<Record<TerrainKind, TerrainPaletteOverrides>> = {
  sea: MARITIME_OVERRIDES,
  archipelago: MARITIME_OVERRIDES,
  leyte: MARITIME_OVERRIDES,
  leuna: {
    // 洛伊納的一般正午沿用美 M2 原本的秋天正午完整色盤，任務與遭遇戰共用。
    noon: DAY_PALETTES.novemberNoon,
    // 清晨與黃昏只比照正午霧量，保留各自的天空與光照色調。
    dawn: { fogDensity: DAY_PALETTES.novemberNoon.fogDensity },
    dusk: { fogDensity: DAY_PALETTES.novemberNoon.fogDensity },
  },
  rzhev: {
    // 雪原正午沿用德 M4 已調好的冬季色調、雪地反光與白霧。
    noon: DAY_PALETTES.winterMorning,
    // 夜間沿用晚秋內陸光照與距離霧，雪地與植被混入同一份夜霧色，降低近處反差。
    night: { groundHaze: 0.35, foliage: 0.085, foliageTint: 0xbfd4ff },
  },
  autumnFarmland: {
    // 晨霧偏冷灰，保留清晨的暖光與低太陽角度。
    dawn: {
      skyHorizon: 0xd8cbc1, skyZenith: 0x64788c, skyPower: 0.8,
      sunColor: 0xf3ceaa, sunIntensity: 1.25,
      hemiSky: 0xadb7c3, hemiGround: 0x353430,
      ambientColor: 0xd6dce3, fogDensity: 4.0e-5,
    },
    noon: DAY_PALETTES.novemberNoon,
    // 夕陽保留暖色，降低天空飽和度，霧比清晨稍淡。
    dusk: {
      skyHorizon: 0xd5ad98, skyZenith: 0x59677f, skyPower: 0.7,
      sunColor: 0xefb080, sunIntensity: 1.4,
      hemiSky: 0xa2a4b4, hemiGround: 0x342c27,
      ambientColor: 0xdfcbbd, fogDensity: 3.8e-5,
    },
    // 晚秋雷雨只加濃雨霧，沿用原本的雷雨色調與光照。
    storm: { fogDensity: 8.5e-5 },
  },
}

/** 每個地形與時段組合只合成一次，不修改共用的基本色盤。 */
const TERRAIN_PALETTES = new Map<string, DayPalette>()

export function paletteOf(tod: TimeOfDay, terrain?: TerrainKind): DayPalette {
  const base = DAY_PALETTES[tod]
  const override = terrain === undefined ? undefined : TERRAIN_OVERRIDES[terrain]?.[tod]
  if (override === undefined) return base
  const key = `${terrain}:${tod}`
  let palette = TERRAIN_PALETTES.get(key)
  if (palette === undefined) {
    palette = { ...base, ...override }
    TERRAIN_PALETTES.set(key, palette)
  }
  return palette
}

/**
 * 天空在某個視線仰角上的顏色，**CPU 的那一份**，任意 palette 版。
 *
 * `sky.ts` 的 `skyColorAt` 是這一支綁在正午上的特例；霧色由它推導。
 */
export function paletteSkyColorAt(dirY: number, p: DayPalette, out: Color): Color {
  const t = Math.pow(Math.min(Math.max(dirY * 0.5 + 0.5, 0), 1), p.skyPower)
  return out.lerpColors(new Color(p.skyHorizon), new Color(p.skyZenith), t)
}

/** 正規化過的光源方向。呼叫端不必自己算。 */
export function paletteSunDir(p: DayPalette, out: Vector3): Vector3 {
  return out.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize()
}

/**
 * 把時段套到整個畫面上：天空、霧、三盞燈、海。
 *
 * 【為什麼要有這一支】天空那一半在 `SceneContext`、海那一半在 `Ocean`，兩者
 * 沒有共同的擁有者。呼叫端各叫各的話，漏掉海的症狀是「黃昏的天配中午的海」
 * —— 看得出來但不會有任何東西報錯。
 */
export function applyTimeOfDay(
  ctx: PaletteTarget,
  world: PaletteTarget | null,
  tod: TimeOfDay,
  terrain?: TerrainKind,
): void {
  const p = paletteOf(tod, terrain)
  ctx.setPalette(p)
  world?.setPalette(p)
}

/** `Terrain` 與 `Ocean` 都符合這個形狀。 */
export interface PaletteTarget {
  setPalette(p: DayPalette): void
}
