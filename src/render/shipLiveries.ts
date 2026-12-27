import { ESSEX_GUN_MOUNTS } from '../specs/essexGunMounts'
import { LST_GUN_MOUNTS } from '../specs/lstGunMounts'
import type { ShipClassId } from '../world/ships'
import type { ShipLiveryLayout, ShipPartKind } from './shipLivery'
import type { ShipNumbersDef } from './shipNumbers'
import type { ShipSkinSpec } from './geometry/shipSkin'
import { LST_CAMO } from './lstCamo'

/**
 * # 各艦級的塗裝
 *
 * 版面、材質角色、細部顏色與零件種類表。套用的程式在 `ships.ts` 的
 * `applyShipLivery`，版面與零件的算法在 `shipLivery.ts`，貼圖由
 * `tools/livery/ship_<艦級>.py` 畫。
 *
 * **零件的色階在 0.6 … 1.4 之間（±40%，畫面亮度），起始值，由截圖裁定。**
 * 上層結構偏亮、砲械偏暗：大塊的淺面墊底，砲、機砲、桅這些細件壓深，疊在上面
 * 才讀得出輪廓。
 *
 * 零件種類的框是零件重心的範圍（遊戲座標：X 橫向、Y 上、艦首 −Z；`x` 比 |x|）。
 * 框與各艦 GLB 的零件位置一致，GLB 換了要跟著對。依順序取第一個符合的。
 */

/** GLB 材質在塗裝裡的角色：船身與甲板吃貼圖，細部換成單色 */
export type ShipMaterialKind = 'body' | 'deck' | 'accent'

export interface ShipLiveryDef {
  readonly layout: ShipLiveryLayout
  /** GLB 材質名 → 角色。沒列到的材質照 GLB 原樣 */
  readonly kinds: Readonly<Record<string, ShipMaterialKind>>
  /** 細部的顏色（sRGB） */
  readonly accentColor: number
  /**
   * 網格名 → 那個網格的零件種類表（見 `shipLivery.ts` 的 `partTones`）。列到的網格
   * 每一塊零件都要認得出種類；同材質沒列到的網格（船殼）維持原色。
   *
   * 【一個網格一張表】砲桶與坐在桶裡的 20 mm 重心幾乎重合，混成一張表的話先列的
   * 那一種會把兩者都吃掉。
   */
  readonly parts: Readonly<Record<string, readonly ShipPartKind[]>>
  /**
   * 同一種版面的其他圖案（貼圖路徑）。**省略 = 只有 `layout.url` 那一種。**
   * 每一艘照 `liveryVariant` 選一種；UV 與零件深淺不變，只換貼圖。
   */
  readonly variants?: readonly string[]
  /** 舷號或甲板號碼（貼花，見 `shipNumbers.ts`）。**省略 = 不畫** */
  readonly numbers?: ShipNumbersDef
  /** 用 `shipSkin.ts` 逐像素的表面，不讀塗裝貼圖。**省略 = 吃 `layout` 的貼圖** */
  readonly skin?: ShipSkinSpec
  /** 遠處換成這一支低模：路徑，與離鏡頭多遠開始換（m）。零件種類表與正式模型共用。**省略 = 不換** */
  readonly far?: { readonly url: string; readonly distance: number }
}

/**
 * 第 `index` 艘船用第幾種圖案（0 = `layout.url`，1 起是 `variants`）。
 *
 * 【輪流而不是亂數】編號相鄰的船在場上多半擺在一起（灘頭的 LST 兩三艘一組），
 * 輪流保證相鄰的兩艘不同；亂數會讓兩艘並排的船偶爾一模一樣。
 */
export function liveryVariant(index: number, count: number): number {
  return count <= 1 ? 0 : ((index % count) + count) % count
}

// ── Fletcher ────────────────────────────────────────────

const FLETCHER_SUPER_PARTS: readonly ShipPartKind[] = [
  // 艦橋、駕駛室、舷側翼台
  { name: 'bridge', tone: 1.3, boxes: [{ x: [0, 1], y: [8, 13], z: [-22, -19] }] },
  // 20 mm 環（艦橋前平台、翼台）與艦尾 40 mm 的桶
  { name: 'tub', tone: 1.25, boxes: [
    { x: [3, 5], y: [6, 11], z: [-27, -17] },
    { x: [0, 1], y: [6.5, 11], z: [25.5, 27] },
    { x: [0, 1.2], y: [8, 12], z: [20, 24] },
  ] },
  { name: 'boat', tone: 1.4, boxes: [{ x: [4, 5], z: [-16, -10] }] },
  { name: 'funnel', tone: 0.75, boxes: [
    { x: [0, 1], y: [9, 12], z: [-11, -7] },
    { x: [0, 1], y: [9, 12], z: [3, 7] },
  ] },
  // 五段甲板室、前甲板室、艦橋前平台
  { name: 'house', tone: 1.15, boxes: [{ x: [0, 2.5], y: [3.5, 7], z: [-35, 35] }] },
  { name: 'fitting', tone: 1.2, boxes: [{ x: [0, 3.2], y: [2.4, 9], z: [-46, 47] }] },
]

const FLETCHER_GUN_PARTS: readonly ShipPartKind[] = [
  // 五座 5 吋砲塔與砲管。y 上限擋掉坐在更高處的 40 mm
  { name: 'gun', tone: 0.85, boxes: [
    { x: [0, 1], y: [2, 9.6], z: [-44, -28] },
    { x: [0, 1], y: [2, 9.6], z: [14, 44] },
  ] },
  // 20 mm（砲身、砲管）與 40 mm（砲架、兩根砲管）
  { name: 'aa', tone: 0.6, boxes: [
    { x: [3, 6], z: [-27, -18] },
    { x: [0, 1], y: [9.6, 12], z: [23, 28] },
    { x: [4, 6], y: [3, 5], z: [13.5, 17.5] },
  ] },
  // Mk37 射控台與雷達板
  { name: 'director', tone: 1.0, boxes: [{ x: [0, 1], y: [12, 19], z: [-22, -19] }] },
  // 前桅與桁
  { name: 'mast', tone: 0.65, boxes: [{ x: [0, 5], y: [17, 28], z: [-17, -14] }] },
  { name: 'torpedo', tone: 0.7, boxes: [
    { x: [0, 1], y: [5, 7.5], z: [-8, 0] },
    { x: [0, 1], y: [5, 8], z: [8, 14.5] },
  ] },
  // 煙囪口
  { name: 'mouth', tone: 0.6, boxes: [{ x: [0, 0.5], y: [12, 15], z: [-10, 7] }] },
  { name: 'searchlight', tone: 1.0, boxes: [{ x: [2, 3.2], y: [9.5, 12], z: [3, 5] }] },
  { name: 'davit', tone: 0.8, boxes: [{ x: [4.8, 5.8], y: [4, 9], z: [-16, -9] }] },
  // 艦尾兩條深水炸彈軌、兩舷的拋射器
  { name: 'rack', tone: 0.6, boxes: [
    { x: [2.4, 3.9], z: [47.5, 58] },
    { x: [3.8, 5], y: [2.5, 4], z: [22, 31] },
  ] },
  { name: 'anchor', tone: 0.7, boxes: [{ x: [0.3, 3], y: [4, 6], z: [-55, -52.5] }] },
  // 艦尾兩舷護著螺旋槳的欄架
  { name: 'guard', tone: 0.8, boxes: [{ x: [3.9, 5.5], y: [1, 3], z: [48.5, 53] }] },
  { name: 'fitting', tone: 0.75, boxes: [{ x: [0, 5], y: [2, 7], z: [-52, 49] }] },
]

/**
 * Fletcher：Measure 21（立面一律 5-N 海軍藍、水平面 20-B 甲板藍）。細部是立面，
 * 所以也是 5-N：規範的孟塞爾 5PB 3.4/3 換成 sRGB 是 (70, 81, 103)。
 * 範圍包住整個船身與甲板：船殼 z −57.0 … 56.9、y −4.0 … 6.4，上層結構頂到 14.8，
 * 甲板半寬 6.0。17 px/m 是約 6 cm 一格。
 */
const FLETCHER: ShipLiveryDef = {
  layout: {
    url: '/textures/ship_fletcher.png', scale: 17,
    zMin: -57.5, zMax: 57.5, yMin: -4.2, yMax: 15, halfBeam: 6.2,
  },
  kinds: { FLETCHER_Body: 'body', FLETCHER_Deck: 'deck', FLETCHER_Accent: 'accent' },
  accentColor: 0x465167,
  parts: { FLETCHER_Super: FLETCHER_SUPER_PARTS, FLETCHER_Guns: FLETCHER_GUN_PARTS },
  /**
   * 艦首兩舷的白色舷號（1943 年 Measure 21 的照片：深色船身上的白字）。號碼是
   * Fletcher 級的頭六艘 DD-445…450 —— 1942–43 年都在所羅門群島。位置與字高是
   * **起始值**：艦首往後 11 m；那一段甲板緣高 5.4 m，字心放在防污帶（0.45 m）與
   * 甲板緣的正中
   */
  numbers: {
    values: ['445', '446', '447', '448', '449', '450'],
    mesh: 'FLETCHER_Hull_1',
    marks: [
      { view: 'starboard', z: -46, y: 3.0, height: 1.8 },
      { view: 'port', z: -46, y: 3.0, height: 1.8 },
    ],
    color: 0xecece8,
  },
  skin: {
    paint: 0x4c586f, deck: 0x3b4d68, aftGuns: 23,
    rafts: [[-22, 5.6, 3.5], [-28.6, 5.6, 3.5]], chain: [0.2, -47.9, 0.6, -52.6],
    ports: [11.1, 0.14, 0.62, 4.0], anchor: [-54.2, 4.7],
    items: [
      ['hatch', 0.7, -44.9], ['hatch', 0.5, 45.8], ['capstan', 0, -47.6], ['reel', 0, 35.35],
      ['locker', 2.63, 8.0], ['locker', 2.73, 20.3], ['locker', 2.03, 25.7],
      ['bollard', 2.55, -46.95], ['bollard', 2.62, -46.35], ['bollard', 4.32, 46.3], ['bollard', 4.28, 46.9],
      ['vent', 1.35, -7.15], ['vent', 1.2, 42.3], ['vent', 0, 48.75], ['canister', 0.85, 48.4], ['canister', 0.8, 48.75],
      ['reel', 4.55, -5.2], ['winch', 4.55, -4.7],
    ],
  },
  far: { url: '/models/fletcher_lod2.glb', distance: 1000 },
}

// ── Wichita ─────────────────────────────────────────────

const WICHITA_SUPER_PARTS: readonly ShipPartKind[] = [
  { name: 'funnel', tone: 0.75, boxes: [
    { x: [0, 1], y: [13.5, 18], z: [-7, -1.5] },
    { x: [0, 1], y: [13.5, 18], z: [4, 9] },
  ] },
  // 艏樓 20 mm 的環、40 mm 八個桶、開放式 5 吋四個桶、甲板邊與塔側的 20 mm 桶
  { name: 'tub', tone: 1.25, boxes: [
    { x: [0, 2], y: [6, 8.5], z: [-88, -83] },
    { x: [5.5, 7], y: [9.5, 11.5], z: [-14, -10.5] },
    { x: [5.5, 8.5], y: [6, 7.2], z: [-33, -27] },
    { x: [4, 5.5], y: [8, 9], z: [29, 33] },
    { x: [5, 6.2], y: [6, 7.2], z: [86, 88] },
    { x: [7.5, 8.5], y: [5.4, 6.2], z: [11.5, 25.5] },
    { x: [2.4, 3.2], y: [16.5, 17.5], z: [-14, -12] },
    { x: [2.4, 3.4], y: [11.5, 12.2], z: [27, 28.2] },
  ] },
  { name: 'boat', tone: 1.4, boxes: [{ x: [7, 8], y: [6, 7.5], z: [-1.5, 1.5] }] },
  // 三座主砲塔的砲座與艦尾吊車的基座
  { name: 'barbette', tone: 1.05, boxes: [
    { x: [0, 1], y: [5.5, 8], z: [-51, -48] },
    { x: [0, 1], y: [6.5, 8.5], z: [-39, -36.5] },
    { x: [0, 1], y: [5.5, 7], z: [48, 50] },
    { x: [0, 1], y: [6, 7.5], z: [86, 88.5] },
  ] },
  // 艦橋各層與前射控塔；艦尾射控塔與後塔
  { name: 'bridge', tone: 1.3, boxes: [
    { x: [0, 1], y: [10.5, 22], z: [-24, -10] },
    { x: [0, 1], y: [11, 16.5], z: [25, 39] },
  ] },
  // 甲板室、小艇甲板、通風筒、箱子、探照燈平台
  { name: 'house', tone: 1.15, boxes: [{}] },
]

const WICHITA_GUN_PARTS: readonly ShipPartKind[] = [
  // 煙囪口的黑底
  { name: 'mouth', tone: 0.6, boxes: [{ x: [0, 1], y: [18.5, 21.2], z: [-6, 8.5] }] },
  // 三座 8 吋三聯裝：砲塔、各三根砲管與頂上的測距鏡罩
  { name: 'turret', tone: 0.85, boxes: [
    { x: [0, 4], y: [6, 12.6], z: [-62, -33.5] },
    { x: [0, 4], y: [6.4, 10], z: [44, 60.5] },
  ] },
  // 40 mm 八座、20 mm 十八座的砲身與砲管
  { name: 'aa', tone: 0.6, boxes: [
    { x: [5, 8], y: [10.5, 13], z: [-15.5, -10] },
    { x: [4, 6.5], y: [7.5, 9.5], z: [-6, 5] },
    { x: [0.8, 3.5], y: [6.5, 9], z: [-88, -83] },
    { x: [5.5, 9.2], y: [6.5, 8.2], z: [-33.5, -27.5] },
    { x: [4, 5.8], y: [8.4, 10], z: [28.5, 33] },
    { x: [5, 6.2], y: [7, 8.2], z: [84, 88] },
    { x: [2.5, 4.1], y: [16.5, 18], z: [-14.5, -12.5] },
    { x: [2.5, 4.1], y: [11.7, 13], z: [26.5, 28.5] },
    { x: [5, 6.3], y: [6.4, 7.5], z: [76.5, 77.6] },
  ] },
  // 前後各一座方形射控與圓塔頂的測距儀
  { name: 'director', tone: 1.0, boxes: [
    { x: [0, 1], y: [18.5, 22.5], z: [-23, -14] },
    { x: [0, 1], y: [12, 17.2], z: [30.8, 39] },
  ] },
  // 前桅、主桅、桁與天線桿
  { name: 'mast', tone: 0.65, boxes: [
    { x: [0, 5], y: [20, 40], z: [-14, -5] },
    { x: [0, 5], y: [18.5, 32], z: [25, 31] },
  ] },
  { name: 'catapult', tone: 0.7, boxes: [{ x: [5, 7], y: [6.5, 9], z: [66, 82] }] },
  // 艦尾吊車：立柱、吊臂、背拉桿
  { name: 'crane', tone: 0.7, boxes: [{ x: [0, 1], y: [7.8, 15.5], z: [78, 92] }] },
  // 探照燈、繫纜樁、絞盤、錨、護俥架與甲板上的小件
  { name: 'fitting', tone: 0.9, boxes: [{}] },
]

/**
 * Wichita：Measure 22（1943–45 年的照片）。一條水平分界線，線下 5-N 海軍藍、線上
 * 5-H 霧灰；水平面 20-B 甲板藍。細部都在線上，所以是霧灰：孟塞爾 5PB 6/2 換成
 * sRGB 是 (141, 148, 159)。
 * 範圍：船殼 z −92.6 … 91.3、y −7.5 … 7.6，上層結構頂到 21.3，連砲桶半寬 10.0。
 * 10.8 px/m 是約 9 cm 一格。
 */
const WICHITA: ShipLiveryDef = {
  layout: {
    url: '/textures/ship_wichita.png', scale: 10.8,
    zMin: -92.9, zMax: 91.5, yMin: -7.7, yMax: 21.5, halfBeam: 10.2,
  },
  kinds: { WICHITA_Body: 'body', WICHITA_Deck: 'deck', WICHITA_Accent: 'accent' },
  accentColor: 0x8d949f,
  parts: {
    WICHITA_Super: WICHITA_SUPER_PARTS, WICHITA_Guns: WICHITA_GUN_PARTS,
    // 5 吋砲每座是獨立的節點
    ...Object.fromEntries(['p1', 's1', 'p2', 's2', 'p3', 's3', 'p4', 's4'].flatMap(id =>
      ['', '_barrel'].map(suffix => [`WICHITA_5in_${id}${suffix}`, [{ name: 'secondary', tone: 0.8, boxes: [{}] }]]))),
  },
  skin: {
    paint: 0x465167, deck: 0x374865, high: { paint: 0x8d949f, above: 5.5 }, wood: true, aftGuns: 42,
    rafts: [[31.6, 6.6, 5.3], [36.6, 6.6, 5.3], [-20.5, 6.5, 8.4]], chain: [1.1, -71.6, 1.75, -80.2],
    ports: [15.85, 0.17, 0.8, 1.0], anchor: [-84.2, 4.7], scuttles: [4.35, 2.5], rails: [60.5, 86],
    items: [
      ['capstan', 1.05, -70.9], ['hatch', 1.4, -75.45], ['hatch', 4.8, 55.1], ['hatch', 1.7, 64.1],
      ['vent', 3.55, -65.6], ['vent', 3.6, -57.6], ['vent', 5.15, -43], ['vent', 5.3, 46.3], ['vent', 4.8, 58],
      ['vent', 3.6, 67.5], ['vent', 6.05, 70.6], ['vent', 0, 12.45], ['vent', 0, 15.25], ['vent', 0, 18.05],
      ['locker', 5.35, -5.45], ['locker', 5.35, 3.5], ['locker', 6.45, 18.1], ['winch', 0, 58.4],
      ['reel', 0, 13.85], ['reel', 5.1, 60.75],
      ['bollard', 4.85, -53.8], ['bollard', 4.85, -53.2], ['bollard', 3.1, -80], ['bollard', 3.1, -79.4],
      ['bollard', 8.25, 51.4], ['bollard', 8.25, 52], ['bollard', 7.4, 67.8], ['bollard', 7.4, 68.4],
    ],
  },
  far: { url: '/models/wichita_lod2.glb', distance: 1200 },
}

// ── Essex ───────────────────────────────────────────────

const ESSEX_ISLAND_PARTS: readonly ShipPartKind[] = [
  { name: 'funnel', tone: 0.75, boxes: [{ y: [31, 34], z: [-6, -3], dz: [8, 10] }] },
  // 40 mm 三個桶、單座 20 mm 三個桶（最前面那個連柱子）
  { name: 'tub', tone: 1.25, boxes: [
    { y: [28, 29], z: [-22, -20.8], dz: [5, 6] },
    { y: [23.9, 24.4], z: [9, 10] },
    { y: [22.4, 23.2], z: [18, 19] },
    { y: [27.4, 27.9], z: [-26, -25] },
    { y: [23.4, 24], z: [14, 15] },
    { y: [20, 24], z: [-34, -33] },
  ] },
  // 艦島右側兩段 20 mm 走廊
  { name: 'gallery', tone: 1.1, boxes: [{ x: [15.3, 16.2], y: [20.5, 21.5] }] },
  // 前後射控儀底下的圓塔
  { name: 'director', tone: 1.0, boxes: [
    { y: [29.8, 33], z: [-17, -15], dz: [2.5, 3.5] },
    { y: [28.5, 31], z: [3, 4.2], dz: [2.5, 3.5] },
  ] },
  // 雙聯裝 5 吋的圓座與甲板邊的外凸平台
  { name: 'barbette', tone: 1.05, boxes: [
    { y: [17, 20.3], z: [-47, -36] },
    { y: [17, 20.3], z: [23.5, 34] },
  ] },
  { name: 'bridge', tone: 1.3, boxes: [{}] },
]

/** 不會轉的細件。遠處低模的 5 吋與 40 mm 也在這個網格裡，所以同一張表也認它們。 */
const ESSEX_GUN_PARTS: readonly ShipPartKind[] = [
  // 煙囪口的黑底
  { name: 'mouth', tone: 0.6, boxes: [{ x: [12, 13.4], y: [34.4, 34.9], z: [-7, -2] }] },
  // 右舷甲板邊的五座無線電塔
  { name: 'radio', tone: 0.65, boxes: [
    { x: [14.5, 16.2], y: [18, 28], z: [-127, -50] },
    { x: [14.5, 16.2], y: [18, 28], z: [70, 124] },
  ] },
  { name: 'radar', tone: 0.7, boxes: [
    { x: [10, 15.2], y: [38.6, 45], z: [-6.2, -5] },
    { x: [12, 13.4], y: [38.6, 41], z: [-13, -11.6] },
    { x: [12, 13.4], y: [44.5, 45.6], z: [-10.2, -9.2] },
  ] },
  { name: 'director', tone: 1.0, boxes: [
    { x: [11.5, 14], y: [33.2, 36.6], z: [-16.5, -15.2] },
    { x: [11.5, 14], y: [31, 34.4], z: [3, 4.3] },
  ] },
  { name: 'mast', tone: 0.65, boxes: [{ x: [11, 14.4], y: [32, 43], z: [-13, 1.2] }] },
  { name: 'gun', tone: 0.85, boxes: [
    { x: [12, 16.5], y: [19.5, 22.7], z: [-48, -36] },
    { x: [12, 16.5], y: [19.5, 22.7], z: [23, 34.2] },
    { x: [16, 20], y: [15, 16.5], z: [-97, -86] },
    { x: [16, 20], y: [15, 16.5], z: [98, 109] },
  ] },
  { name: 'aa', tone: 0.6, boxes: [
    { x: [0, 1.6], y: [12, 14.5], z: [-131.5, -129] },
    { x: [3.5, 5], y: [13, 15], z: [-130, -128] },
    { x: [0, 1], y: [13, 15], z: [129, 131] },
    { x: [3, 4], y: [9.5, 10.2], z: [129.5, 131] },
    { x: [12, 13.6], y: [27.5, 29.5], z: [-26, -21] },
    { x: [12, 13.6], y: [23.3, 25], z: [9, 19] },
    { x: [12, 13.6], y: [23, 24.7], z: [-34, -33] },
    { x: [17, 23], y: [9.5, 16.5] },
  ] },
  { name: 'anchor', tone: 0.8, boxes: [{ x: [3, 5.5], y: [8, 9.9], z: [-126, -123] }] },
  // 纜索捲筒、起錨機、繫纜樁、艦島外側的排汽管
  { name: 'fitting', tone: 0.9, boxes: [{}] },
]

/**
 * Essex：Measure 21。1944 年漆的是 Measure 32/6-10D 迷彩，1945 年 3 月之前改漆成
 * Measure 21（NavSource 的照片說明）；太平洋艦隊 1945-01-01 起只准 12、21、22。
 * 立面 5-N 海軍藍、水平面與木飛行甲板 20-B 甲板藍（飛行甲板用的 Flight Deck Stain 21
 * 與 20-B 同色）。細部是立面，所以是 5-N。
 *
 * 範圍：船殼與飛行甲板 z −132.8 … 132.7、y −9.5 … 18.3，桅頂到 47；甲板條要包住左舷的
 * 舷側升降機（伸到 x −25.0）。5.9 px/m 是約 17 cm 一格 —— 艦島把側條撐到 57 m 高，
 * 三條要擠進 1024。
 */
const ESSEX: ShipLiveryDef = {
  layout: {
    url: '/textures/ship_essex.png', scale: 5.8,
    zMin: -133, zMax: 133, yMin: -9.7, yMax: 47.3, halfBeam: 25.3,
  },
  kinds: { ESSEX_Body: 'body', ESSEX_Deck: 'deck', ESSEX_Accent: 'accent' },
  accentColor: 0x465167,
  parts: {
    ESSEX_Island: ESSEX_ISLAND_PARTS,
    ESSEX_Guns: ESSEX_GUN_PARTS,
    ESSEX_Hangar: [{ name: 'hangar', tone: 1.0, boxes: [{}] }],
    ESSEX_Boats: [{ name: 'boat', tone: 1.4, boxes: [{}] }],
    ...Object.fromEntries(Object.values(ESSEX_GUN_MOUNTS).flatMap(mount =>
      ['', '_barrel'].map(suffix => [mount.modelNode! + suffix, [{
        name: mount.tier === 'flak' ? 'gun' : 'aa',
        tone: mount.tier === 'flak' ? 0.85 : 0.6, boxes: [{}],
      }]]))),
    // 走廊是一段段矩形平台、舷台是掛在舷側的砲座平台，各自一種
    ESSEX_Gallery: [{ name: 'gallery', tone: 1.1, boxes: [{}] }],
    ESSEX_Sponsons: [{ name: 'sponson', tone: 1.2, boxes: [{}] }],
  },
  /**
   * 飛行甲板兩端的「9」：深色字、淺色細邊，兩個都是字頂朝艦首 —— 從艦尾進場讀得正
   * （1945-05-20 的兩張空拍；Essex 級的俯視圖兩端各一個）。甲板兩端在 z −131 與
   * 129.4，字心各往內 24 m；字高是**起始值**
   */
  numbers: {
    values: ['9'],
    mesh: 'ESSEX_Deck',
    marks: [
      { view: 'deck', z: -107.5, x: 0, height: 22 },
      { view: 'deck', z: 105.5, x: 0, height: 22 },
    ],
    color: 0x262a32,
    outline: 0x767f8b,
    opacity: 0.72,
  },
  skin: {
    paint: 0x465167, deck: 0x374865, aftGuns: -200, scuttles: [6.6, 4.0],
    rafts: [], chain: [1.6, -111.9, 2.9, -125.5], ports: [28.75, 0.2, 0.75, 2.3], anchor: [-124.3, 8.2],
    grid: { step: 0.45, top: 36 },
    flight: {
      y: 18.3,
      port: [-74, -62, 79, 90, 15.5, 19.4], starboard: [-56, -54, 56, 58, 14.2, 14.8],
      lifts: [[-70, 0, 7.3, 6.7], [40.8, 0, 7.3, 6.7]], stripes: [-14, 0, 12.7, -93, 92],
      wires: [62, 118, 7, 14], catapults: [6.2, -128, -96],
      doorY: [9.1, 14.1],
      doors: [
        [-5.6, -0.8, 1, 0.75], [21, 27, 1, 0], [33.6, 60, 1, 1], [69, 76, 1, 0.55], [84, 91.5, 1, 1], [-52, -40, 1, 0],
        [-23.2, -7.2, -1, 1], [24, 38, -1, 0.3], [-56, -44, -1, 0], [58, 72, -1, 1],
      ],
    },
    items: [
      ['capstan', 1.6, -110.8], ['capstan', 4.35, -111.75],
      ['reel', 6.0, -118.8], ['reel', 7.1, -114.5], ['reel', 9.7, 121.4], ['reel', 6.3, 124.2],
      ['bollard', 7.58, -118.65], ['bollard', 7.58, -117.8], ['bollard', 10.58, -109.35], ['bollard', 10.58, -108.5],
      ['bollard', 12.88, -99.35], ['bollard', 12.88, -98.5],
    ],
  },
  far: { url: '/models/essex_lod2.glb', distance: 1200 },
}

// ── LST ─────────────────────────────────────────────────

/**
 * `lst.glb` 的船身材質包含整艘船的船體凸出與甲板上的東西。
 * 細件（立柱、蘑菇通風口、艇架）散在各處，認尺寸。
 */
const LST_BODY_PARTS: readonly ShipPartKind[] = [
  // 船殼、兩扇艏門、艏樓防浪牆
  { name: 'hull', tone: 1.0, boxes: [
    { dz: [90, 110] },
    { x: [4, 8], y: [3, 5], z: [-49, -47], dy: [6, 9] },
    { z: [-48, -45], dy: [2, 2.5], dz: [10, 11] },
  ] },
  // 艏錨（錨冠、錨桿、兩個錨爪，兩舷各一組）
  { name: 'anchor', tone: 0.8, boxes: [{ x: [4.5, 5.6], y: [4, 5.6], z: [-45.2, -43] }] },
  // 艏頂蓋、兩舷 40 mm（連底下的柱子）、兩舷 20 mm、艏樓 20 mm、艉 40 mm、艉甲板兩舷 40 mm（連底下的柱子）的砲桶
  { name: 'tub', tone: 1.25, boxes: [
    { x: [0, 0.5], y: [9.5, 11], z: [-48, -45.5], dx: [4, 6] },
    { x: [2.5, 3.5], y: [8.5, 9.6], z: [-44, -42.5] },
    { x: [4.5, 5.6], y: [8, 9.8], z: [-39.5, -35.5] },
    { x: [5.5, 6.2], y: [7, 7.6], z: [-27, -26] },
    { x: [0, 0.5], y: [8.5, 9.8], z: [46.5, 48], dx: [5, 6] },
    { x: [5, 5.6], y: [7.5, 9.6], z: [41, 42], dx: [1.5, 3.2] },
  ] },
  // 艦橋與指揮塔
  { name: 'bridge', tone: 1.3, boxes: [{ x: [0, 0.5], y: [9.5, 13.5], z: [23, 27] }] },
  // 前後兩段甲板室、升降機艙口。限長度：繞甲板一圈的欄杆重心也落在這裡
  { name: 'house', tone: 1.15, boxes: [{ x: [0, 0.5], y: [6.5, 8], z: [10, 32], dz: [3, 17] }] },
  // 艉砲座底下絞盤間的牆與前柱
  { name: 'winchroom', tone: 1.1, boxes: [{ x: [1.8, 2.6], y: [7, 8.2], z: [45, 50], dy: [1.8, 2.2] }] },
  // 主桅（桅杆、橫桁、瞭望台）、艏艉各一座指揮桶塔（四腳、平台、圓桶）
  { name: 'mast', tone: 0.65, boxes: [
    { x: [0, 0.5], y: [17, 24], z: [31, 33] },
    { x: [0, 1.1], y: [8, 13.5], z: [41, 44] },
    { x: [0, 1.1], y: [9, 12.5], z: [-43, -40.8] },
  ] },
  { name: 'boat', tone: 1.4, boxes: [{ x: [6, 7], y: [8.5, 9.5], z: [29, 31] }] },
  // 艉甲板兩舷 40 mm 的砲身與砲管（固定的）
  { name: 'gun', tone: 0.8, boxes: [{ x: [5, 6.4], y: [9, 10.6], z: [41, 42.5] }] },
  // 螺旋槳護欄與斜撐、雙舵與舵桿、艉錨與撐架
  { name: 'stern', tone: 0.9, boxes: [
    { x: [4, 7.6], y: [2.3, 3.6], z: [40.5, 48.5] },
    { x: [2.4, 2.8], y: [-0.5, 2], z: [45, 46.5] },
    { x: [0, 1], y: [2.5, 5.5], z: [50, 51] },
  ] },
  // 絞盤、繫纜樁、艉欄杆
  { name: 'fitting', tone: 0.7, boxes: [
    { x: [0, 0.5], y: [6.8, 8], z: [47, 50.5] },
    { x: [5, 5.4], y: [6.8, 7.2], z: [44, 45.5] },
  ] },
  // 兩舷欄杆、立柱、蘑菇通風口（柱與帽）、甲板室前緣的通風管、艇架
  { name: 'fitting', tone: 0.7, boxes: [
    { dz: [80, 90] },
    { dx: [0, 0.2], dy: [0.9, 1.1], dz: [0, 0.2] },
    { x: [4.5, 6], y: [7, 8.3], z: [-29, -19] },
    { x: [0, 2.5], y: [8, 8.6], z: [17.5, 18.7] },
    { x: [5, 6.5], y: [10, 13], z: [27.5, 33.5] },
  ] },
]

/**
 * LST：Measure 31 綠色迷彩。海軍 1944-06 替 LST-1 級出過 Design 18L；LST-942 在
 * 1944 年底的彩色照片（Design 8L 或 18L）看得到右舷的圖案。
 *
 * 漆色照規範的孟塞爾值換成 sRGB：5-HG 霧綠 5GY 6/2 (143, 151, 124)、5-OG 海綠
 * 5GY 5/2 (118, 125, 101)、5-NG 海軍綠 10GY 3/2 (61, 75, 62)。圖案在 `lstCamo.ts`。細部（砲）取海軍綠。兩棲艦的迷彩連甲板一起做，甲板
 * 與水平面是海軍綠底加海綠斑塊。
 *
 * 範圍：船身 z −50.7 … 50.8、y −1.5 … 26.7（桅頂），甲板與跳板 z −53.5 … 50.3，
 * 半寬 7.6（螺旋槳護欄 7.7）。13 px/m 是約 8 cm 一格。
 */
const LST: ShipLiveryDef = {
  layout: {
    url: '/textures/ship_lst.png', scale: 13,
    zMin: -54, zMax: 51, yMin: -1.7, yMax: 27, halfBeam: 7.7,
  },
  kinds: { LST_Body: 'body', LST_Deck: 'deck', LST_Steel: 'accent', LST_Raft: 'accent', LST_Hold: 'accent' },
  accentColor: 0x3d4b3e,
  // 【三種圖案輪流】灘頭十艘兩三艘一組並排，同一種的話看起來是複製的。另兩種不是
  // 史實的設計，照同一套手法排（見 `ship_lst.py`）
  variants: ['/textures/ship_lst_b.png', '/textures/ship_lst_c.png'],
  /**
   * 艦首與艦尾兩舷的白色舷號（LST-942 1944 年的照片：艦尾那一段、船殼半高）。
   * **號碼是示意的**，不是雷伊泰灘頭那十艘的真實編號。位置與字高是起始值
   */
  numbers: {
    values: ['458', '470', '552', '618', '664', '688', '704', '737', '741', '942'],
    mesh: 'LST_Body_merged',
    largestPartOnly: true,
    marks: [
      { view: 'starboard', z: -37.5, y: 5.0, height: 1.6 },
      { view: 'port', z: -37.5, y: 5.0, height: 1.6 },
      { view: 'starboard', z: 38, y: 5.0, height: 1.6 },
      { view: 'port', z: 38, y: 5.0, height: 1.6 },
    ],
    color: 0xecece8,
  },
  parts: {
    LST_Body_merged: LST_BODY_PARTS,
    LST_Raft_merged: [{ name: 'raft', tone: 1, boxes: [{}] }],
    // 艏門裡的通道，與甲板室、艦橋前面的黑色開口
    LST_Hold_merged: [{ name: 'hold', tone: 1, boxes: [{}] }],
    // 遠處低模固定的砲
    LST_Steel_merged: [{ name: 'aa', tone: 0.8, boxes: [{}] }],
    // 四座 40 mm（砲架、兩根砲管）與四座 20 mm（柱、砲管、護盾）
    ...Object.fromEntries(Object.values(LST_GUN_MOUNTS).flatMap(mount =>
      ['', '_barrel'].map(suffix => [mount.modelNode! + suffix, [{ name: 'aa', tone: 0.8, boxes: [{}] }]]))),
  },
  skin: {
    paint: 0x3d4b3e, deck: 0x3d4b3e, aftGuns: 30,
    rafts: [], chain: [0, -1000, 0, -1001], ports: [-100, 0.1, 1, 1], anchor: [-44.2, 4.3],
    landing: {
      colors: [0x8f977c, 0x767d65, 0x3d4b3e], camo: LST_CAMO, ends: [50.4, -50.7],
      deckFloor: 3, strake: [1.9, -43, -24.5], sockets: [-34, 17],
    },
    items: [['reel', 0, 47.7], ['bollard', 5.2, 45], ['bollard', 5.2, 44.4]],
  },
  far: { url: '/models/lst_lod2.glb', distance: 1100 },
}

/** 有塗裝貼圖的艦級。**沒列到的照 GLB 的單色材質。** */
export const SHIP_LIVERIES: Partial<Record<ShipClassId, ShipLiveryDef>> = {
  fletcher: FLETCHER,
  wichita: WICHITA,
  essex: ESSEX,
  lst: LST,
}
