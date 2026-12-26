import { Vector3 } from 'three'
import type { GlbAircraft } from './glb'
import { FLUSH_RIVETS } from './skinDetail'

/**
 * He 111 H-6 的 GLB 外型 —— 真機全長 16.40 m、翼展 22.60 m、每具螺旋槳直徑 3.50 m。
 *
 * 座標是機體座標：X 翼展、Y 上、Z 機尾，原點在主翼四分之一弦線。
 *
 * 材質名與下面 `materials` 的鍵一致（與 `he111.glb` 的約定，GLB 換了要跟著對）；
 * `HE111_Inner` 是窗後的內殼。螺旋槳節點 `HE111_Prop1`／`HE111_Prop2`。
 */
export const HE111_MODEL: GlbAircraft = {
  url: '/models/he111.glb',
  realLength: 16.40,

  // 駕駛座在玻璃機首的後上方、偏左（真機的駕駛座偏左，機首機槍座偏右）
  eyePoint: new Vector3(-0.25, 0.85, -1.95),

  // 右翼尖弦的中點
  wingTip: new Vector3(11.300, 0.884, 2.02),

  // 機腹中央（量測值，見 `belly-point.probe.ts`）
  bombPoint: new Vector3(0, -0.84, 0),

  bodyColor: 0x5a6350,
  accentColor: 0x2b3128,
  // 貼圖由 tools/livery/he111.py 畫。低模 he111_lod2 共用同一份版面與貼圖
  livery: { url: '/textures/he111.png', scale: 44, planZ: 4.90, sideY: 0.70 },
  skin: {
    ao: '/textures/he111_ao.png', glass: '/textures/he111_glass.png', bodyHalf: 0.95,
    seams: {
      rivets: FLUSH_RIVETS,
      bodyTop: 1.6,
      frames: [],
      // 機身一圈一圈的蒙皮，到垂尾前緣為止
      rings: { from: -1.0, step: 0.75, count: 15 },
      plan: {
        panels: [
          // 前樑、襟翼與副翼的鉸鏈線、內外翼與翼尖的接合、襟翼與副翼之間
          [0.95, 0.15, 10.5, 1.4], [0.95, 2.7, 3.3, 2.8], [3.3, 2.8, 10.5, 2.68],
          [3.3, -0.98, 3.3, 3.85], [6.9, -0.11, 6.9, 3.6], [10.5, 0.85, 10.5, 3.22],
          // 平尾：升降舵
          [0.45, 11.55, 3.8, 11.55],
        ],
        lines: [[5.1, 0.69, 5.1, 2.77], [8.7, 1.16, 8.7, 2.71], [2.0, 10.21, 2.0, 11.55]],
      },
      side: {
        // 方向舵
        panels: [[11.6, 0.1, 11.6, 2.64]],
        // 機身的縱向搭接、尾段的隔框、垂尾翼肋
        lines: [[-1.0, 0.8, 9.5, 0.42], [-1.0, -0.38, 10.3, -0.34], [10.3, 0.4, 10.3, -0.6], [10.4, 1.2, 11.6, 1.2]],
      },
    },
    pods: {
      x: [2.6, 2.6], y: [-0.01, -0.01], front: [-2.59, -2.59], half: 0.68, deep: 1.65,
      rings: [0.3, 0.95, 1.5], flaps: false,
      // 排氣管在引擎艙兩側、軸心高度，煙從機翼前緣上下兩面往後拖，上面比較多
      soot: { front: 0.45, back: 1.4, x: 0.62, y: 0.05, length: 2.4, top: 0.7, bottom: 0.3, side: 0.85 },
    },
    walk: { inner: 1.0, outer: 1.75, front: -0.4, back: 2.3 },
  },

  /** GLB 材質名 → 遊戲材質 */
  materials: {
    HE111_Body: 'body',
    HE111_Accent: 'accent',
    HE111_Glass: 'glass',
    HE111_Cockpit: 'cockpit',
    HE111_Frame: 'frame',
    HE111_Inner: 'inner',
  },

  /**
   * 兩具螺旋槳，掛在機翼上 x = ±2.6。轉軸高 −0.01、槳盤
   * Z −2.64、半徑 1.75（真機每具 VDM 三葉槳直徑 3.50 m）。
   */
  props: [
    { node: 'HE111_Prop1', hubX: 2.6, hubY: -0.01, hubZ: -2.64, radius: 1.75 },
    { node: 'HE111_Prop2', hubX: -2.6, hubY: -0.01, hubZ: -2.64, radius: 1.75 },
  ],
}
