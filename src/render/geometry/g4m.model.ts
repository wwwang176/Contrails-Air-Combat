import { Vector3 } from 'three'
import type { GlbAircraft } from './glb'
import { FLUSH_RIVETS } from './skinDetail'

/**
 * G4M2 一式陸攻（二四型）的 GLB 外型 —— 真機全長 19.63 m、翼展 24.89 m、翼面積 78.13 m²、
 * 每具四葉槳直徑 3.40 m。
 *
 * 網格：翼展 24.89、全長 19.75（機首 z −6.10、機尾 13.65）。機腹沒有凸出的炸彈艙。
 * 發動機艙軸在 (±2.95, −0.24)。
 *
 * 材質約定（與 `g4m.glb` 的材質名一致，GLB 換了要跟著對）：
 *   `G4M_Body`     機身、主翼、尾翼、發動機艙
 *   `G4M_Accent`   槳葉
 *   `G4M_Glass`    座艙、機首罩、尾砲座、機背砲塔與腰窗
 *   `G4M_Cockpit`  座艙切面的暗色，透過玻璃看是黑色艙內
 *   `G4M_Frame`    玻璃框條
 * 螺旋槳節點 `G4M_Prop1`／`G4M_Prop2`。
 *
 * 座標是機體座標：X 翼展、Y 上、Z 機尾，原點在主翼四分之一弦線。
 */
export const G4M_MODEL: GlbAircraft = {
  url: '/models/g4m.glb',
  realLength: 19.63,

  // 駕駛座：座艙玻璃 z −3.51…−0.62 的前半、偏左（真機正駕駛在左），罩頂最高 1.29
  eyePoint: new Vector3(-0.35, 1.02, -2.0),

  // 右翼尖：翼尖扇的頂點（x 12.445、翼尖站中弦高 0.865、前後緣中點往後 0.10 → z 1.15）
  wingTip: new Vector3(12.445, 0.865, 1.15),

  // 機腹中央（量測值，見 `belly-point.probe.ts`）
  bombPoint: new Vector3(0, -1.33, 0),

  bodyColor: 0x4b5a44,
  accentColor: 0x262829,
  // 貼圖由 tools/livery/g4m.py 畫。低模 g4m_lod2 共用同一份版面與貼圖
  livery: {
    url: '/textures/g4m.png', scale: 40, planZ: 3.80, sideY: 1.10,
    // 槳帽的側面與機身側面投到同一塊，搬到機首前面的空位
    moves: [{ node: 'G4M_Spinner', plan: [0, -4.5], side: [-4.5, 0] }],
    intake: { x: 2.95, y: -0.24, r: 0.9, back: -2.6 },
  },
  skin: {
    ao: '/textures/g4m_ao.png', glass: '/textures/g4m_glass.png', bodyHalf: 1.03,
    seams: {
      rivets: FLUSH_RIVETS,
      bodyTop: 1.15,
      frames: [],
      // 機身一圈一圈的蒙皮
      rings: { from: -3.9, step: 0.85, count: 20 },
      plan: {
        panels: [
          // 前樑、襟翼與副翼的鉸鏈線、內外翼與翼尖的接合、襟翼與副翼之間
          [0.95, -0.505, 11.5, 0.54], [0.95, 2.475, 11.5, 1.455],
          [4.9, -0.665, 4.9, 2.89], [6.5, 1.938, 6.5, 2.61], [11.5, 0.325, 11.5, 1.775],
          // 平尾：升降舵
          [0.3, 11.75, 4.93, 11.75],
        ],
        lines: [[8.6, 0.253, 8.6, 1.735], [2.5, 10.79, 2.5, 11.75]],
      },
      side: {
        // 方向舵
        panels: [[12.0, 0.8, 12.0, 3.5]],
        // 機身的縱向搭接、垂尾翼肋
        lines: [[-0.5, 0.72, 9.5, 0.72], [-3.9, -0.6, 12.0, -0.2], [9.55, 1.9, 12.0, 1.9], [10.4, 2.8, 12.0, 2.8]],
      },
    },
    pods: {
      x: [2.95, 2.95], y: [-0.24, -0.24], front: [-3.08, -3.08], half: 0.82, deep: 2.1,
      rings: [1.05, 1.42, 1.9], flaps: true,
      // 排氣管在引擎罩後緣繞著一圈，煙從機翼上下面與艙側往後拖
      soot: { front: 1.46, back: 1.72, x: 0.6, y: -0.1, length: 2.4, top: 0.6, bottom: 0.6, side: 0.8 },
    },
    walk: { inner: 1.1, outer: 1.85, front: -0.4, back: 2.3 },
  },

  /** GLB 材質名 → 遊戲材質 */
  materials: {
    G4M_Body: 'body',
    G4M_Accent: 'accent',
    G4M_Cockpit: 'cockpit',
    G4M_Glass: 'glass',
    G4M_Frame: 'frame',
  },

  /**
   * 兩具螺旋槳，掛在發動機艙上 x = ±2.95。轉軸高 −0.24、槳盤 Z −3.37、半徑 1.70
   * （史實四葉槳直徑 3.40 m）。
   */
  props: [
    { node: 'G4M_Prop1', hubX: 2.95, hubY: -0.24, hubZ: -3.37, radius: 1.70 },
    { node: 'G4M_Prop2', hubX: -2.95, hubY: -0.24, hubZ: -3.37, radius: 1.70 },
  ],
}
