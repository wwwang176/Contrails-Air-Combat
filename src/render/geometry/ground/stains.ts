import { HUE } from './palette'
import { SKIN, type GroundSkinSpec, type SkinStain } from './skin'

/**
 * # 每一種車輛與砲的表面登記：使用痕跡在哪裡、哪些零件用特別的表面
 *
 * 座標是整台靜止姿勢（砲管朝 −Z、不抬）的模型座標，m。模型換了尺寸要跟著改，否則痕跡落在空氣裡。
 */

type P = readonly [number, number, number]
const stain = (from: P, to: P, radius: number, amount: Pick<SkinStain, 'grime' | 'wear'>): SkinStain =>
  ({ from, to, radius, ...amount })
/** 左右對稱的一對 */
const pair = (from: P, to: P, radius: number, amount: Pick<SkinStain, 'grime' | 'wear'>): SkinStain[] =>
  [stain(from, to, radius, amount), stain([-from[0], from[1], from[2]], [-to[0], to[1], to[2]], radius, amount)]

/** 8.8 cm Flak 18 */
export const F18_SKIN: GroundSkinSpec = { paint: HUE.sandYellow, stains: [
  // 砲口
  stain([0, 1.81, -3.95], [0, 1.81, -3.5], 1.3, { grime: 1 }),
  // 砲閂與裝填盤：油污，砲彈推進去磨亮
  stain([0, 1.8, 0.7], [0, 1.6, 1.35], 0.5, { grime: 0.85, wear: 0.9 }),
  // 砲身在搖架上前後滑
  stain([0, 1.74, -1.1], [0, 1.74, 0.4], 0.28, { grime: 0.75, wear: 0.4 }),
  // 俯仰齒弧、耳軸
  stain([0.13, 1.4, 0.2], [0.13, 1.5, 1.0], 0.3, { grime: 0.7, wear: 0.4 }),
  ...pair([0.33, 1.81, 0.6], [0.33, 1.81, 0.6], 0.3, { grime: 0.8 }),
  // 旋轉座的油從接縫滲出來
  ...pair([0.35, 0.95, -0.3], [0.35, 0.95, 0.3], 0.28, { grime: 0.7 }),
  // 砲手站在底座與腳架上
  ...pair([0.3, 0.5, 0], [1.5, 0.46, 0], 0.5, { wear: 1 }),
  stain([0, 0.5, 0.3], [0, 0.47, 1.6], 0.5, { wear: 1 }),
  stain([0, 0.5, -0.3], [0, 0.47, -1.2], 0.45, { wear: 0.8 }),
  // 腳架末端的千斤頂
  ...pair([2.47, 0.45, 0], [2.47, 0.65, 0], 0.32, { grime: 0.6, wear: 0.7 }),
  stain([0, 0.45, 2.47], [0, 0.65, 2.47], 0.32, { grime: 0.6, wear: 0.7 }),
  stain([0, 0.45, -2.47], [0, 0.65, -2.47], 0.32, { grime: 0.6, wear: 0.7 }),
  // 引信測合機、手輪、座椅
  stain([-0.5, 1.5, -0.2], [-0.5, 1.5, 0.15], 0.32, { grime: 0.35, wear: 0.9 }),
  stain([0.62, 1.14, -0.4], [0.62, 1.14, 0.24], 0.3, { wear: 1 }),
  ...pair([0.74, 0.93, -0.12], [0.74, 0.93, -0.12], 0.3, { wear: 1 }),
] }

/** 2 cm Flakvierling 38 */
export const F38_SKIN: GroundSkinSpec = { paint: HUE.sandYellow, stains: [
  // 四個砲口
  ...pair([0.38, 0.94, -1.7], [0.38, 0.94, -1.5], 0.65, { grime: 1 }),
  ...pair([0.38, 1.28, -1.7], [0.38, 1.28, -1.5], 0.65, { grime: 1 }),
  // 砲管根部的防盾被火藥氣燻到
  ...pair([0.38, 0.95, -0.55], [0.38, 1.3, -0.55], 0.34, { grime: 0.6 }),
  // 機匣與拋殼口：油污
  ...pair([0.36, 0.93, -0.1], [0.36, 0.93, 0.55], 0.26, { grime: 0.8, wear: 0.9 }),
  ...pair([0.36, 1.28, -0.1], [0.36, 1.28, 0.55], 0.26, { grime: 0.8, wear: 0.9 }),
  // 彈匣一直換，手抓的外端磨亮
  ...pair([0.85, 0.94, -0.06], [0.85, 1.28, -0.06], 0.3, { wear: 1 }),
  // 彈匣架上緣
  ...pair([0.7, 0.76, -0.2], [0.7, 0.76, 0.1], 0.3, { wear: 0.9 }),
  // 裝填手站的轉盤
  ...pair([0.55, 0.34, 0.45], [0.7, 0.34, -0.1], 0.45, { wear: 1 }),
  stain([-0.4, 0.34, 0.6], [0.4, 0.34, 0.6], 0.4, { wear: 1 }),
  // 轉盤與傳動箱的油
  stain([-0.25, 0.4, -0.65], [0.25, 0.4, -0.65], 0.3, { grime: 0.7 }),
  stain([0, 0.36, 0.55], [0, 0.6, 0.55], 0.3, { grime: 0.6 }),
  // 手輪、座椅
  ...pair([0.18, 1.28, 0.66], [0.18, 1.28, 0.66], 0.28, { wear: 1 }),
  ...pair([0.8, 0.74, 0.42], [0.8, 0.74, 0.42], 0.3, { wear: 1 }),
  stain([0, 0.76, 1.02], [0, 0.95, 1.18], 0.3, { wear: 1 }),
  // 千斤頂
  ...pair([0.92, 0.2, -0.64], [0.92, 0.38, -0.64], 0.28, { grime: 0.6, wear: 0.7 }),
  stain([0, 0.2, 1.12], [0, 0.38, 1.12], 0.28, { grime: 0.6, wear: 0.7 }),
] }

/** ZIS-5 卡車 */
export const ZIS5_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  rim: 0.235,
  door: { z: [-1.24, -0.5], y: [0.79, 1.93], sill: 1.45 },
  nodes: [
    ['ZIS5_BedSide', SKIN.boards], ['ZIS5_BedHead', SKIN.boards], ['ZIS5_BedTail', SKIN.boards], ['ZIS5_BedFloor', SKIN.boards],
    ['ZIS5_CabRoof', SKIN.paint], ['ZIS5_Cab', SKIN.planks], ['ZIS5_Hood', SKIN.louver],
    ['ZIS5_Crate', SKIN.wood], ['ZIS5_Drum', SKIN.drum], ['ZIS5_Grille', SKIN.mesh],
    ['ZIS5_HubF', SKIN.hub], ['ZIS5_HubR', SKIN.hub],
  ],
  stains: [
    // 引擎室的油煙從散熱縫與底下冒出來
    ...pair([0.62, 1.1, -2.2], [0.62, 1.1, -1.5], 0.3, { grime: 0.55 }),
    ...pair([0.39, 0.7, -2.3], [0.39, 0.7, -1.4], 0.35, { grime: 0.8 }),
    // 踏板、車門下緣與門把
    ...pair([0.86, 0.52, -1.3], [0.86, 0.52, -0.4], 0.35, { wear: 1 }),
    ...pair([0.74, 1.35, -0.25], [0.74, 1.35, -1.25], 0.22, { grime: 0.3, wear: 0.7 }),
    // 擋泥板上緣
    ...pair([0.8, 1.1, -2.6], [0.8, 1.05, -2.0], 0.34, { wear: 0.8 }),
    // 裝卸貨磨到的尾板與邊板上緣
    stain([-1, 1.7, 3], [1, 1.7, 3], 0.24, { wear: 0.65 }),
    ...pair([1.1, 1.72, 0.2], [1.1, 1.72, 2.8], 0.18, { wear: 0.6 }),
    // 油桶漏出來的油
    stain([-0.7, 1.1, 0.3], [0.7, 1.1, 0.3], 0.35, { grime: 0.6 }),
    // 輪軸的黃油、差速器
    ...pair([0.88, 0.46, -2.37], [0.88, 0.46, -2.37], 0.25, { grime: 0.8 }),
    ...pair([1.05, 0.46, 1.44], [1.05, 0.46, 1.44], 0.25, { grime: 0.8 }),
    stain([0, 0.46, 1.44], [0, 0.46, 1.44], 0.35, { grime: 0.9 }),
  ],
}
