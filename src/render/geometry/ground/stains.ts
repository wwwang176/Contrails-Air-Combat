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

/** Opel Blitz 卡車 */
export const BLITZ_SKIN: GroundSkinSpec = {
  paint: HUE.panzerGrey,
  rim: 0.235,
  door: { z: [-1.51, -0.7], y: [0.68, 1.945], sill: 1.57, rake: 0.42, pane: { z: [-1.35, -0.77], y: [1.595, 1.9] } },
  nodes: [
    ['BLZ_BedSide', SKIN.boards], ['BLZ_BedHead', SKIN.boards], ['BLZ_BedTail', SKIN.boards], ['BLZ_BedFloor', SKIN.boards],
    ['BLZ_Cab', SKIN.cab], ['BLZ_Hood', SKIN.louver], ['BLZ_Grille', SKIN.bars],
    ['BLZ_Crate', SKIN.wood], ['BLZ_Drum', SKIN.drum], ['BLZ_Hub', SKIN.hub],
  ],
  stains: [
    // 引擎室的油煙從散熱縫與底下冒出來
    ...pair([0.66, 1.2, -2.3], [0.66, 1.2, -1.7], 0.3, { grime: 0.5 }),
    ...pair([0.6, 0.8, -2.3], [0.6, 0.8, -1.7], 0.35, { grime: 0.7 }),
    // 踏板、門檻與門把
    ...pair([0.88, 0.56, -1.3], [0.88, 0.56, -0.8], 0.32, { wear: 1 }),
    ...pair([0.85, 1.42, -0.8], [0.85, 1.42, -1.0], 0.22, { grime: 0.3, wear: 0.8 }),
    // 擋泥板上緣與保險桿
    ...pair([0.7, 1.08, -2.4], [0.7, 1.05, -1.8], 0.28, { wear: 0.8 }),
    stain([-0.95, 0.66, -2.85], [0.95, 0.66, -2.85], 0.24, { wear: 0.9 }),
    // 裝卸貨磨到的尾板
    stain([-1, 1.83, 2.92], [1, 1.83, 2.92], 0.24, { wear: 0.7 }),
    stain([-1, 1.08, 2.95], [1, 1.08, 2.95], 0.2, { wear: 0.6 }),
    // 工具箱、輪軸的黃油、差速器
    stain([0.8, 1.0, 2.35], [0.8, 1.0, 2.35], 0.28, { grime: 0.4, wear: 0.8 }),
    ...pair([0.94, 0.46, -2.17], [0.94, 0.46, -2.17], 0.24, { grime: 0.8 }),
    ...pair([1.07, 0.46, 1.43], [1.07, 0.46, 1.43], 0.24, { grime: 0.8 }),
    stain([0, 0.46, 1.43], [0, 0.46, 1.43], 0.35, { grime: 0.9 }),
  ],
}

/** 兩噸半卡車 */
export const CCKW_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 0.4,
  rim: 0.23,
  rimPainted: true,
  star: { y: 0.98, z: -0.76, r: 0.17, hood: -1.95, ringed: true },
  serial: { y: 1.52, z: -1.9, height: 0.068, number: 4149106 },
  nodes: [
    ['CK_BedSide', SKIN.boards], ['CK_BedHead', SKIN.boards], ['CK_BedTail', SKIN.boards], ['CK_BedFloor', SKIN.boards],
    ['CK_CabSide', SKIN.cab], ['CK_Hood', SKIN.ridge], ['CK_Grille', SKIN.bars], ['CK_Hub', SKIN.hub],
    ['CK_Crate', SKIN.wood], ['CK_Drum', SKIN.drum], ['CK_JerryCan', SKIN.can],
    ['CK_WinchGear', SKIN.paint], ['CK_Winch', SKIN.winch], ['CK_LampBar', SKIN.paint], ['CK_LampGuard', SKIN.paint], ['CK_LampGlass', SKIN.lamp],
  ],
  stains: [
    // 引擎室的油煙從散熱縫與底下冒出來
    ...pair([0.55, 1.15, -2.4], [0.62, 1.15, -1.7], 0.26, { grime: 0.5 }),
    ...pair([0.45, 0.8, -2.5], [0.5, 0.8, -1.6], 0.35, { grime: 0.7 }),
    // 上下車踩的踏板、手扶的門框
    ...pair([0.86, 0.67, -1.2], [0.86, 0.67, -0.6], 0.3, { wear: 1 }),
    ...pair([0.74, 1.7, -1.2], [0.74, 1.4, -0.45], 0.2, { grime: 0.3, wear: 0.9 }),
    // 擋泥板上緣與保險桿
    ...pair([0.75, 1.18, -2.6], [0.8, 1.15, -2.0], 0.3, { wear: 0.8 }),
    ...pair([0.6, 0.88, -3.48], [0.9, 0.88, -3.48], 0.2, { wear: 0.6 }),
    // 絞盤與齒輪箱的油
    stain([-0.3, 0.9, -3.16], [0.35, 0.9, -3.16], 0.2, { grime: 0.6 }),
    // 裝卸貨磨到的尾板與側板上緣
    stain([-1, 1.67, 3.35], [1, 1.67, 3.35], 0.22, { wear: 0.9 }),
    stain([-1, 1.22, 3.38], [1, 1.22, 3.38], 0.2, { wear: 0.7 }),
    // 油箱蓋、輪軸的黃油、差速器
    stain([0.95, 1.16, 0.3], [1.0, 0.95, 0.3], 0.22, { grime: 0.8 }),
    ...pair([0.93, 0.46, -2.34], [0.93, 0.46, -2.34], 0.22, { grime: 0.8 }),
    ...pair([1.04, 0.46, 1.27], [1.04, 0.46, 1.27], 0.22, { grime: 0.8 }),
    ...pair([1.04, 0.46, 2.4], [1.04, 0.46, 2.4], 0.22, { grime: 0.8 }),
    stain([0, 0.46, 1.27], [0, 0.46, 2.4], 0.35, { grime: 0.9 }),
  ],
}

/** T-34-76 */
export const T34_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 1.2,
  star: { y: 2.1, z: 0.52, r: 0.17, color: 0x9e2a1c },
  nodes: [
    ['T34_Wheel_', SKIN.spoked], ['T34_Idler', SKIN.spoked], ['T34_Sprocket', SKIN.sprocket],
    ['T34_Drum_', SKIN.fuelTank], ['T34_EngineCover', SKIN.vents], ['T34_RearGrille', SKIN.mesh], ['T34_RearHatch', SKIN.manhole],
    ['T34_TurretR', SKIN.paint], ['T34_TurretP', SKIN.paint], ['T34_TurretV', SKIN.paint], ['T34_Turret', SKIN.cast],
    ['T34_MantletSleeve', SKIN.steel], ['T34_Mantlet', SKIN.cast], ['T34_HullMGBall', SKIN.cast],
    ['T34_Fender_', SKIN.fender], ['T34_Hatch_', SKIN.hatch], ['T34_HeadlampGlass', SKIN.lamp],
  ],
  stains: [
    // 砲口、同軸機槍、車頭機槍
    stain([0, 2.15, -3.2], [0, 2.15, -2.95], 0.7, { grime: 1 }),
    stain([0, 2.1, -1.45], [0, 2.1, -1.2], 0.25, { grime: 0.5 }),
    stain([0.57, 1.35, -2.0], [0.57, 1.35, -1.9], 0.24, { grime: 0.8 }),
    // 排氣管往後噴，煙灰蓋住車尾
    ...pair([0.47, 1.25, 3.25], [0.47, 1.3, 3.0], 0.5, { grime: 1 }),
    stain([-0.4, 0.9, 3.4], [0.4, 0.9, 3.4], 0.4, { grime: 0.6 }),
    // 引擎室頂蓋與散熱網：油污、檢修踩踏
    stain([0, 1.78, 1.2], [0, 1.78, 1.9], 0.4, { grime: 0.6, wear: 0.7 }),
    stain([-0.4, 1.68, 2.25], [0.4, 1.68, 2.25], 0.35, { grime: 0.6 }),
    // 油桶蓋附近漏的油
    ...pair([1.26, 1.55, 1.6], [1.26, 1.4, 1.6], 0.24, { grime: 0.8 }),
    // 艙口：進出踩踏、手抓
    ...pair([0.3, 2.46, 0.1], [0.3, 2.46, 0.1], 0.4, { wear: 1 }),
    stain([-0.3, 1.4, -1.6], [-0.3, 1.2, -1.9], 0.4, { wear: 0.9 }),
    // 砲塔頂：艙蓋周圍與通風罩積的油泥、開火的煙從通風罩飄出來
    ...pair([0.3, 2.42, -0.2], [0.3, 2.42, -0.2], 0.26, { grime: 0.75 }),
    ...pair([0.3, 2.42, 0.44], [0.3, 2.42, 0.44], 0.24, { grime: 0.75 }),
    stain([0, 2.42, -0.3], [0, 2.42, 0.3], 0.16, { grime: 0.8 }),
    stain([0, 2.45, 0.62], [0, 2.41, 0.95], 0.42, { grime: 0.9 }),
    // 砲塔座圈前後積的泥
    stain([-0.6, 1.68, 0.95], [0.6, 1.68, 0.95], 0.3, { grime: 0.7 }),
    stain([-0.6, 1.66, -0.85], [0.6, 1.66, -0.85], 0.25, { grime: 0.6 }),
    // 步兵攀爬與坐的地方：扶手、車身上緣、擋泥板
    ...pair([1.02, 1.6, -0.75], [1.02, 1.6, 1.35], 0.18, { wear: 1 }),
    ...pair([0.9, 1.65, 0.0], [0.9, 1.65, 1.4], 0.3, { wear: 0.6 }),
    ...pair([1.2, 1.15, -2.2], [1.4, 1.15, -1.0], 0.3, { wear: 0.8 }),
    ...pair([1.3, 1.1, 3.3], [1.3, 1.1, 3.3], 0.35, { wear: 0.7 }),
    // 輪轂滲出來的黃油
    ...[2.44, 1.53, 0.65, -0.37, -1.35, -2.1, 3.18].flatMap((z) => pair([1.47, z > 3 || z < -2 ? 0.62 : 0.45, z], [1.47, z > 3 || z < -2 ? 0.62 : 0.45, z], 0.17, { grime: 0.7 })),
  ],
}

/** M1 90 mm 高射砲 */
export const M1_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 0.7, grubby: 0.6,
  nodes: [
    ['M1_PlatformLeg', SKIN.paint], ['M1_Platform', SKIN.deck], ['M1_Outrigger', SKIN.outrigger], ['M1_CradleTray', SKIN.tray],
    ['M1_CradleHood', SKIN.hood], ['M1_Cheek', SKIN.cheek], ['M1_SightBox', SKIN.sight], ['M1_SightWheel', SKIN.handwheel],
    ['M1_Turntable', SKIN.turntable], ['M1_Barrel_', SKIN.tube], ['M1_FuzeSetterArm', SKIN.paint], ['M1_FuzeSetter', SKIN.fuzer],
    ['M1_EquilibratorCap', SKIN.cast], ['M1_Equilibrator', SKIN.fuelTank], ['M1_Recuperator', SKIN.fuelTank],
    ['M1_GearHousing', SKIN.cast], ['M1_GearBox', SKIN.cast], ['M1_SightGear', SKIN.cast],
  ],
  stains: [
    // 砲口
    stain([0, 1.78, -4.1], [0, 1.78, -3.95], 0.4, { grime: 0.8 }),
    // 砲尾與送彈槽：油污，砲彈推進去磨亮
    stain([0, 1.85, 0.7], [0, 2.0, 0.0], 0.28, { grime: 0.7, wear: 0.8 }),
    // 砲身在滑槽上前後滑
    stain([0, 1.72, -2.0], [0, 1.7, -1.0], 0.2, { grime: 0.7, wear: 0.4 }),
    // 砲耳、俯仰齒弧
    ...pair([0.4, 1.5, 0.5], [0.4, 1.5, 0.5], 0.24, { grime: 0.75 }),
    stain([0, 1.0, 0.0], [0, 1.5, 0.4], 0.2, { grime: 0.7 }),
    // 迴旋盤滲出來的油
    ...pair([0.5, 0.68, -0.3], [0.5, 0.68, 0.3], 0.26, { grime: 0.75 }),
    stain([-0.3, 0.42, 0.6], [0.3, 0.42, 0.6], 0.28, { grime: 0.6 }),
    // 平台：裝填手來回踩的後半圈與兩側操作手站的地方磨亮
    stain([-0.8, 0.41, 1.3], [0.8, 0.41, 1.3], 0.6, { wear: 1 }),
    ...pair([1.15, 0.41, -0.3], [1.15, 0.41, 0.4], 0.45, { wear: 0.9 }),
    // 手輪、座椅、信管裝定機
    ...pair([0.72, 1.3, -0.2], [0.72, 1.3, -0.2], 0.2, { wear: 1 }),
    stain([-0.62, 1.03, -0.9], [-0.62, 1.03, -0.9], 0.24, { wear: 1 }),
    stain([-0.5, 1.34, 0.45], [-0.5, 1.34, 0.3], 0.2, { wear: 0.9, grime: 0.4 }),
    // 支腳末端插在泥裡，把手常被抓
    ...pair([4.5, 0.15, 0], [4.5, 0.15, 0], 0.35, { wear: 0.8 }),
    stain([0, 0.15, 4.5], [0, 0.15, 4.5], 0.35, { wear: 0.8 }),
    stain([0, 0.15, -4.5], [0, 0.15, -4.5], 0.35, { wear: 0.8 }),
  ],
}

/** M4A3 雪曼 */
export const M4A3_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 1.2,
  star: { y: 1.5, z: -0.55, r: 0.24 },
  serial: { y: 1.47, z: 1.75, height: 0.085, number: 3081247 },
  nodes: [
    ['M4_Wheel_', SKIN.roller], ['M4_Return_', SKIN.roller], ['M4_Idler', SKIN.spoked], ['M4_Sprocket', SKIN.sprocket],
    ['M4_Upper', SKIN.glacis], ['M4_Hull', SKIN.nose], ['M4_Turret', SKIN.turret], ['M4_Mantlet', SKIN.mantlet],
    ['M4_BogieArm', SKIN.paint], ['M4_Bogie_', SKIN.bogie], ['M4_CupolaHatch', SKIN.hatch], ['M4_Cupola', SKIN.cupola],
    ['M4_Hatch', SKIN.hatch], ['M4_DriverHatch', SKIN.hatch], ['M4_BowMG', SKIN.cast], ['M4_Vent', SKIN.cast],
    ['M4_Lamp_', SKIN.lamp], ['M4_Fender', SKIN.fender], ['M4_RearFlap', SKIN.fender],
  ],
  stains: [
    // 砲口、同軸機槍、車頭機槍
    stain([0, 2.24, -3.0], [0, 2.24, -2.8], 0.4, { grime: 0.9 }),
    stain([-0.27, 2.27, -1.15], [-0.27, 2.27, -1.15], 0.2, { grime: 0.6 }),
    stain([0.52, 1.47, -2.2], [0.52, 1.47, -2.1], 0.22, { grime: 0.7 }),
    // 排氣從車尾導板下面出來，煙灰往上蓋
    stain([-0.5, 1.05, 2.9], [0.5, 1.05, 2.9], 0.4, { grime: 1 }),
    // 引擎室的柵門：油污、檢修踩踏；兩側加油口漏的油
    stain([0, 1.72, 1.3], [0, 1.6, 2.4], 0.45, { grime: 0.6, wear: 0.7 }),
    ...pair([1.02, 1.7, 0.98], [1.02, 1.65, 1.25], 0.26, { grime: 0.8 }),
    // 艙口與指揮塔：進出踩踏、手抓
    ...pair([0.52, 1.9, -1.34], [0.52, 1.9, -1.34], 0.4, { wear: 1 }),
    stain([0.43, 2.72, 0.24], [0.43, 2.72, 0.24], 0.45, { wear: 0.9 }),
    stain([-0.4, 2.62, 0.22], [-0.4, 2.62, 0.22], 0.4, { wear: 0.9, grime: 0.4 }),
    // 砲塔座圈前後積的泥
    stain([-0.6, 1.88, 0.95], [0.6, 1.85, 0.95], 0.28, { grime: 0.7 }),
    // 上車踩的地方：車首、前斜板、擋泥板
    stain([-0.7, 1.2, -2.5], [0.7, 1.2, -2.5], 0.3, { wear: 0.8 }),
    ...pair([0.8, 1.3, -2.3], [0.8, 1.8, -1.75], 0.28, { wear: 0.6 }),
    ...pair([1.1, 1.2, -2.6], [1.1, 1.2, -2.6], 0.3, { wear: 0.7 }),
    // 輪轂滲出來的黃油
    ...[1.67, 0.89, 0.24, -0.54, -1.19, -1.97].flatMap((z) => pair([1.17, 0.35, z], [1.17, 0.35, z], 0.13, { grime: 0.7 })),
    ...pair([1.27, 0.69, -2.5], [1.27, 0.69, -2.5], 0.18, { grime: 0.6 }),
    ...pair([1.17, 0.73, 2.37], [1.17, 0.73, 2.37], 0.17, { grime: 0.6 }),
  ],
}

/** ZiS-3 反坦克砲 */
export const ZIS3_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 0.8, grubby: 0.95, rim: 0.25, rimPainted: true,
  nodes: [
    ['ZIS3_Hub_', SKIN.hub], ['ZIS3_ShieldBox', SKIN.paint], ['ZIS3_ShieldStay', SKIN.paint], ['ZIS3_Shield', SKIN.shield],
    ['ZIS3_BarrelBrake', SKIN.brake], ['ZIS3_BreechGuard', SKIN.paint], ['ZIS3_Breech', SKIN.breech], ['ZIS3_Recuperator', SKIN.fuelTank],
  ],
  stains: [
    // 砲口
    stain([0, 0.98, -2.6], [0, 0.98, -2.5], 0.35, { grime: 0.6 }),
    // 砲閂與裝填的地方：油污，砲彈推進去磨亮
    stain([0, 0.98, 0.5], [0, 0.85, 0.85], 0.3, { grime: 0.75, wear: 0.8 }),
    // 砲身在搖架上前後滑
    stain([0, 0.93, -1.15], [0, 0.93, 0.1], 0.13, { grime: 0.7, wear: 0.4 }),
    // 耳軸、俯仰與方向的手輪
    ...pair([0.17, 0.95, 0], [0.17, 0.95, 0], 0.18, { grime: 0.6 }),
    stain([-0.29, 0.86, 0.34], [-0.29, 0.72, 0.46], 0.18, { wear: 1 }),
    // 架腳：鉸鏈的油、抬砲的把手、砲手踩的地方；駐鋤整個插進土裡
    ...pair([0.33, 0.47, 0.33], [0.33, 0.47, 0.33], 0.2, { grime: 0.7 }),
    ...pair([1.24, 0.6, 2.38], [1.36, 0.42, 2.7], 0.22, { wear: 1 }),
    ...pair([0.7, 0.46, 1.1], [1.1, 0.4, 2.0], 0.2, { wear: 0.6 }),
    ...pair([1.46, 0.15, 2.9], [1.46, 0.15, 2.9], 0.3, { wear: 0.9 }),
    // 防盾下緣與輪子旁邊
    ...pair([0.3, 0.6, 0.08], [0.7, 0.75, 0.15], 0.2, { wear: 0.5, grime: 0.3 }),
  ],
}

/** 四號戰車 */
export const PANZER4_SKIN: GroundSkinSpec = {
  paint: HUE.sandYellow,
  used: 1.12,
  star: { y: 1.48, z: -1.0, r: 0.17, cross: true },
  nodes: [
    ['PZ4_Wheel_', SKIN.roller], ['PZ4_SpareWheel', SKIN.roller], ['PZ4_Return', SKIN.roller],
    ['PZ4_Sprocket', SKIN.sprocket], ['PZ4_Idler', SKIN.spoked],
    ['PZ4_Grille', SKIN.grate], ['PZ4_Engine', SKIN.louver], ['PZ4_Cupola', SKIN.cupola], ['PZ4_DriverVisor', SKIN.visor],
    ['PZ4_HullMGBall', SKIN.cast], ['PZ4_Super', SKIN.cab], ['PZ4_LampGlass', SKIN.lamp],
  ],
  stains: [
    // 砲口制退器；同軸機槍與車頭機槍
    stain([0, 1.99, -3.6], [0, 1.99, -3.3], 0.7, { grime: 1 }),
    stain([0.27, 1.99, -0.95], [0.27, 1.99, -0.85], 0.22, { grime: 0.7 }),
    stain([0.52, 1.45, -1.95], [0.52, 1.45, -1.7], 0.24, { grime: 0.7 }),
    // 車尾橫放的消音器：燒過的鏽與煙灰
    stain([-0.2, 1.05, 2.75], [0.7, 1.05, 2.75], 0.4, { grime: 0.8 }),
    stain([-0.52, 1.0, 2.65], [-0.52, 1.0, 2.65], 0.3, { grime: 0.7 }),
    // 引擎室頂板：油污、檢修踩踏
    stain([0, 1.7, 1.3], [0, 1.66, 2.2], 0.4, { grime: 0.6, wear: 0.7 }),
    ...pair([0.62, 1.67, 1.4], [0.62, 1.66, 1.9], 0.35, { grime: 0.45 }),
    // 艙口、側門與指揮塔：進出踩踏、手抓
    ...pair([0.58, 1.72, -1.02], [0.58, 1.72, -1.02], 0.4, { wear: 1 }),
    ...pair([0.82, 1.9, 0.27], [0.8, 2.1, 0.27], 0.35, { wear: 0.8, grime: 0.35 }),
    stain([0, 2.62, 0.86], [0, 2.62, 0.86], 0.45, { wear: 0.9 }),
    stain([-0.3, 2.35, 0.3], [0.3, 2.35, 0.3], 0.3, { grime: 0.6 }),
    // 上車踩的地方：車頭斜板、擋泥板
    stain([-0.7, 1.2, -2.0], [0.7, 1.2, -2.0], 0.4, { wear: 0.8 }),
    ...pair([1.3, 1.2, -2.0], [1.3, 1.2, 2.2], 0.25, { wear: 0.7 }),
    // 輪轂滲出來的黃油
    ...[-1.76, -1.25, -0.75, -0.25, 0.25, 0.75, 1.25, 1.76].flatMap((z) => pair([1.38, 0.3, z], [1.38, 0.3, z], 0.12, { grime: 0.7 })),
    ...pair([1.38, 0.76, -2.28], [1.38, 0.76, -2.28], 0.2, { grime: 0.7 }),
    ...pair([1.38, 0.56, 2.44], [1.38, 0.56, 2.44], 0.17, { grime: 0.6 }),
  ],
}

/** 虎式戰車 */
export const TIGER_SKIN: GroundSkinSpec = {
  paint: HUE.sandYellow,
  used: 1.25,
  nodes: [
    ['TIG_Wheel_', SKIN.roller], ['TIG_Sprocket', SKIN.sprocket], ['TIG_Idler', SKIN.sprocket],
    ['TIG_Grille', SKIN.grate], ['TIG_ExhaustGuard', SKIN.scorched],
  ],
  stains: [
    // 砲口制退器；同軸機槍與車頭機槍
    stain([0, 2.2, -5.25], [0, 2.2, -4.85], 1.1, { grime: 1 }),
    stain([0.5, 2.25, -1.6], [0.5, 2.25, -1.6], 0.25, { grime: 0.7 }),
    stain([0.52, 1.55, -2.45], [0.52, 1.55, -2.45], 0.28, { grime: 0.7 }),
    // 排氣管往上噴，煙灰落在車尾與引擎蓋板後段
    ...pair([0.32, 1.95, 2.85], [0.32, 1.85, 2.45], 0.6, { grime: 0.9 }),
    stain([-0.4, 1.2, 2.7], [0.4, 1.2, 2.7], 0.6, { grime: 0.6 }),
    // 引擎蓋板加油、檢修滴的油
    stain([0, 1.85, 1.7], [0, 1.85, 2.2], 0.45, { grime: 0.6, wear: 0.6 }),
    ...pair([1.05, 1.82, 1.05], [1.05, 1.82, 2.5], 0.5, { grime: 0.35 }),
    // 艙口與指揮塔：進出踩踏、手抓
    ...pair([0.89, 1.85, -1.86], [0.89, 1.85, -1.86], 0.45, { wear: 1 }),
    stain([-0.54, 2.92, 0.31], [-0.54, 2.92, 0.31], 0.55, { wear: 0.9 }),
    stain([0.64, 2.72, 0], [0.64, 2.72, 0], 0.38, { wear: 0.9 }),
    // 上車踩的地方：車頭斜板、擋泥板前後端
    stain([-1.2, 1.35, -2.7], [1.2, 1.35, -2.7], 0.45, { wear: 0.8 }),
    ...pair([1.7, 1.5, -1.6], [1.7, 1.5, 1.8], 0.22, { wear: 0.7 }),
    ...pair([1.3, 1.0, 2.8], [1.3, 1.0, 2.8], 0.4, { wear: 0.7 }),
    // 輪轂滲出來的黃油
    ...pair([1.68, 0.5, -1.98], [1.68, 0.5, -1.98], 0.2, { grime: 0.7 }),
    ...pair([1.68, 0.5, -0.95], [1.68, 0.5, -0.95], 0.2, { grime: 0.7 }),
    ...pair([1.68, 0.5, 0.08], [1.68, 0.5, 0.08], 0.2, { grime: 0.7 }),
    ...pair([1.68, 0.5, 1.12], [1.68, 0.5, 1.12], 0.2, { grime: 0.7 }),
    ...pair([1.68, 0.73, -2.66], [1.68, 0.73, -2.66], 0.25, { grime: 0.7 }),
  ],
}

/** M16 防空半履帶車 */
export const M16_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 0.6,
  rim: 0.23,
  rimPainted: true,
  door: { z: [-0.62, -0.05], y: [0.9, 1.7], sill: 1.54 },
  star: { y: 1.26, z: 2.05, r: 0.2, hood: -1.45 },
  serial: { y: 1.27, z: -1.7, height: 0.09, number: 4062718 },
  nodes: [
    ['M16_Track_', SKIN.rubberTrack], ['M16_WheelF', SKIN.tire], ['M16_Wheel_', SKIN.roller],
    ['M16_Sprocket', SKIN.sprocket], ['M16_Idler_', SKIN.sprocket], ['M16_HubF', SKIN.hub],
    ['M16_AmmoBox', SKIN.wood], ['M16_Seat', SKIN.canvas], ['M16_WinchArm', SKIN.paint], ['M16_WinchCross', SKIN.paint], ['M16_WinchFrame', SKIN.paint], ['M16_WinchGear', SKIN.paint], ['M16_Winch', SKIN.winch], ['M16_Frame', SKIN.paint], ['M16_M45Seat', SKIN.canvas], ['M16_JerryCan', SKIN.can], ['M16_M45Ammo', SKIN.ammo],
    ['M16_Hood', SKIN.bonnet], ['M16_CabWallDoor', SKIN.cab], ['M16_CabWallLow', SKIN.plate], ['M16_BedWall', SKIN.plate], ['M16_BedTail', SKIN.plate],
  ],
  stains: [
    // 四個槍口、機匣與拋殼口
    ...pair([0.6, 1.96, 0.56], [0.6, 1.96, 0.8], 0.4, { grime: 1 }),
    ...pair([0.47, 2.19, 0.56], [0.47, 2.19, 0.8], 0.4, { grime: 1 }),
    ...pair([0.6, 1.96, 1.8], [0.6, 1.96, 2.5], 0.2, { grime: 0.8, wear: 0.8 }),
    ...pair([0.47, 2.19, 1.6], [0.47, 2.19, 2.2], 0.2, { grime: 0.8, wear: 0.8 }),
    // 彈箱一直換，上緣與外側磨亮
    ...pair([0.67, 2.5, 1.64], [0.81, 2.27, 1.9], 0.22, { wear: 0.9 }),
    // 槍座的轉盤與傳動
    stain([0, 1.32, 1.5], [0, 1.32, 2.3], 0.5, { grime: 0.6, wear: 0.5 }),
    // 裝填手站的車斗、掉滿彈殼的地板
    stain([-0.7, 1.12, 0.9], [0.7, 1.12, 0.9], 0.5, { wear: 1 }),
    ...pair([0.8, 1.12, 1.4], [0.8, 1.12, 2.7], 0.35, { wear: 1 }),
    // 車斗上緣、車尾踏板與梯子
    ...pair([1.0, 1.56, 0.3], [1.0, 1.56, 2.8], 0.16, { wear: 0.8 }),
    stain([-0.9, 1.55, 2.9], [0.9, 1.55, 2.9], 0.2, { wear: 0.8 }),
    stain([0, 0.66, 3], [0, 0.66, 3], 0.4, { wear: 1 }),
    // 車門：把手與上緣
    ...pair([0.96, 1.4, -0.15], [0.94, 1.54, -0.5], 0.24, { grime: 0.25, wear: 0.9 }),
    // 引擎：水箱百葉、底下的油
    stain([-0.4, 1.0, -2.45], [0.4, 1.0, -2.45], 0.35, { grime: 0.5 }),
    stain([0, 0.6, -2.3], [0, 0.6, -1.0], 0.45, { grime: 0.8 }),
    // 擋泥板踩踏、保險桿與絞盤
    ...pair([0.8, 1.1, -2.2], [0.85, 0.95, -1.4], 0.32, { wear: 0.8 }),
    stain([-0.9, 0.8, -3.38], [0.9, 0.8, -3.38], 0.24, { wear: 1 }),
    // 絞盤的油滴在平台上
    stain([-0.35, 0.8, -2.75], [0.3, 0.8, -2.75], 0.22, { grime: 0.7, wear: 0.5 }),
    // 輪軸的黃油
    ...pair([0.98, 0.47, -2.17], [0.98, 0.47, -2.17], 0.2, { grime: 0.7 }),
    ...pair([0.95, 0.59, 0.26], [0.95, 0.59, 0.26], 0.2, { grime: 0.6 }),
    ...pair([0.95, 0.57, 2.25], [0.95, 0.57, 2.25], 0.2, { grime: 0.6 }),
    ...pair([0.95, 0.4, 1.28], [0.95, 0.4, 1.28], 0.3, { grime: 0.6 }),
  ],
}

/** Z-15-4 探照燈 */
export const Z15_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  used: 0.6, grubby: 0.4,
  nodes: [
    ['Z15_DrumShell', SKIN.drumShell], ['Z15_DrumLens', SKIN.searchGlass], ['Z15_DrumVent', SKIN.ventHood], ['Z15_Wheel_', SKIN.diskWheel],
    ['Z15_JunctionBox', SKIN.socketBox], ['Z15_YokeGear', SKIN.cast], ['Z15_YokeMotor', SKIN.cast], ['Z15_YokeBox', SKIN.paint],
    ['Z15_Yoke', SKIN.yoke], ['Z15_Turntable', SKIN.swivel],
  ],
  stains: [
    // 通風罩排出來的熱煙
    stain([0, 2.6, 0.0], [0, 2.5, 0.35], 0.32, { grime: 0.8 }),
    // 兩側的耳軸與傳動
    ...pair([1.0, 1.6, 0], [1.0, 1.6, 0.15], 0.26, { grime: 0.7, wear: 0.4 }),
    // 轉座滲出來的油
    ...pair([0.42, 0.5, -0.3], [0.42, 0.5, 0.3], 0.26, { grime: 0.7 }),
    // 接線箱常開
    stain([-0.31, 0.64, -0.7], [0.31, 0.64, -0.7], 0.2, { wear: 0.8 }),
    // 車架踩踏的地方
    ...pair([0.48, 0.36, -0.5], [0.48, 0.36, 0.7], 0.2, { wear: 0.8 }),
    // 輪軸的黃油
    ...pair([0.74, 0.28, -0.87], [0.74, 0.28, -0.87], 0.14, { grime: 0.8 }),
    ...pair([0.74, 0.28, 0.87], [0.74, 0.28, 0.87], 0.14, { grime: 0.8 }),
  ],
}

/** 步兵班：趴著射擊的五個人 */
export const INFANTRY_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  nodes: [['INF_Body', SKIN.uniform], ['INF_Leg', SKIN.uniform], ['INF_Helmet', SKIN.helmet], ['INF_Rifle', SKIN.rifle]],
  stains: [],
}

/** 迫擊砲班：一門砲與蹲著的三個人 */
export const MORTAR_SKIN: GroundSkinSpec = {
  paint: HUE.armyGreen,
  nodes: [['MTR_Body', SKIN.uniform], ['MTR_Leg', SKIN.uniform], ['MTR_Helmet', SKIN.helmet], ['MTR_Tube', SKIN.mortarTube], ['MTR_Bipod', SKIN.mortarTube]],
  stains: [stain([0, 1.1, -0.26], [0, 1.0, -0.2], 0.16, { grime: 0.8 })],
}
