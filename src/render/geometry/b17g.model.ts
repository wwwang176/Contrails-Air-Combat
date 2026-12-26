import { Vector3 } from 'three'
import type { GlbAircraft } from './glb'

/**
 * B-17G Flying Fortress 的 GLB 外型 —— 真機全長 22.66 m、翼展 31.62 m、
 * 每具三葉槳直徑 3.53 m。
 *
 * 網格：翼展 31.62、17,384 個三角形。
 *
 * 座標是機體座標：X 翼展、Y 上、Z 機尾，原點在主翼四分之一弦線。
 *
 * 材質約定（與 `b17g.glb` 的材質名一致，GLB 換了要跟著對）：
 *   `B17_Body`／`B17_Accent`  機身色與深色件
 *   `B17_Glass`               座艙、機首罩、腰窗等玻璃
 *   `B17_Cockpit`             透過玻璃看到的暗色內面
 *   `B17_Frame`               玻璃框（機身色）
 *   `B17_Inner`               窗後的內殼。少了它，從一側的窗直接看穿到另一側的天空
 *
 * 節點約定：螺旋槳是 `B17_Prop1`…`B17_Prop4`。槳轂整流罩**不能取名
 * `B17_PropN`** —— `glb.ts` 的 isNamed 認「名字 + 可有可無的分隔符 + 數字」，
 * 取那個名字就會被歸進轉軸底下，`multi-engine-glb.test.ts` 檢查「每一具正好三片
 * 槳葉」那一格會讀到 4。
 */
export const B17G_MODEL: GlbAircraft = {
  url: '/models/b17g.glb',
  realLength: 22.66,

  // 正駕駛在座艙的左座
  eyePoint: new Vector3(-0.38, 1.05, -2.90),

  // 右翼尖弦的中點（`B17_Wing` 的翼尖環）
  wingTip: new Vector3(15.810, 0.985, 1.765),

  // 機腹中央（`B17_Fuselage` 機體 z ≈ 0 的最低頂點）
  bombPoint: new Vector3(0, -0.742, 0),

  bodyColor: 0x8d9299,
  accentColor: 0x3c4147,
  bareMetal: true,
  // 駕駛艙往後的機背兩側各一條長稜，夾角 46°～54°
  creaseFade: 15,
  // 貼圖由 tools/livery/b17g.py 畫。低模 b17g_lod2 共用同一份版面與貼圖
  livery: { url: '/textures/b17g.png', scale: 32, planZ: 5.05, sideY: 2.20 },
  skin: {
    ao: '/textures/b17g_ao.png', glass: '/textures/b17g_glass.png', bodyHalf: 1.2,
    seams: {
      bodyTop: 1.75,
      frames: [],
      // 機身一圈一圈的蒙皮
      rings: { from: -5.0, step: 0.95, count: 22 },
      plan: {
        panels: [
          // 前後樑、襟翼與副翼的鉸鏈線、內外翼與翼尖的接合、樑之間的蒙皮
          [1.15, -0.5, 15.2, 1.0], [1.15, 1.9, 15.2, 2.0], [1.15, 3.15, 7.9, 2.8], [7.9, 2.8, 14.6, 2.5],
          [7.9, -0.45, 7.9, 3.75], [14.6, 0.45, 14.6, 3.1], [4.85, -0.105, 4.85, 1.926], [11.2, 0.573, 11.2, 1.972],
          // 平尾：升降舵
          [0.5, 13.05, 6.4, 12.95],
        ],
        lines: [[3.0, 11.3, 3.0, 13.0]],
      },
      side: {
        // 方向舵
        panels: [[14.35, 1.45, 13.7, 5.4]],
        // 機身的縱向搭接、垂尾根部與翼肋
        lines: [[-5.2, 0.95, 13.0, 0.95], [-5.2, 0.15, 9.5, 0.15], [9.5, 1.75, 14.3, 1.75], [12.0, 2.6, 14.15, 2.6], [12.5, 4.9, 13.8, 4.9]],
      },
    },
    pods: {
      x: [3.05, 6.571], y: [0.0, 0.257], front: [-3.18, -2.78], half: 0.8, deep: 2.0,
      rings: [0.95, 1.25, 1.7], flaps: true, glare: 0x52503a,
      // 排氣從艙底的渦輪增壓器出來，燻在機翼下面；上面只有散熱片後面一點油煙
      soot: { front: 2.6, back: 3.3, x: 0, y: -0.3, length: 2.6, top: 0.3, bottom: 1, side: 0.25 },
    },
    walk: { inner: 1.2, outer: 2.1, front: -0.9, back: 2.9 },
  },

  /** GLB 材質名 → 遊戲材質 */
  materials: {
    B17_Body: 'body',
    B17_Accent: 'accent',
    B17_Glass: 'glass',
    B17_Cockpit: 'cockpit',
    B17_Frame: 'frame',
    B17_Inner: 'inner',
  },

  /**
   * 四具螺旋槳。內艙 x = ±3.050、外艙 ±6.571；
   * 槳盤在各自艙首站前 0.18（內 −3.36、外 −2.96）；轉軸高跟著艙心走
   * （內 0.002、外 0.257，外艙整個高 0.25 是機翼上反角）；半徑 1.765。
   */
  props: [
    { node: 'B17_Prop1', hubX: 3.050, hubY: 0.002, hubZ: -3.36, radius: 1.765 },
    { node: 'B17_Prop2', hubX: 6.571, hubY: 0.257, hubZ: -2.96, radius: 1.765 },
    { node: 'B17_Prop3', hubX: -3.050, hubY: 0.002, hubZ: -3.36, radius: 1.765 },
    { node: 'B17_Prop4', hubX: -6.571, hubY: 0.257, hubZ: -2.96, radius: 1.765 },
  ],
}
