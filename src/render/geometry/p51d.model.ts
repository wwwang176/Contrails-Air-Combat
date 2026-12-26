import { Vector3 } from 'three'
import type { GlbAircraft } from './glb'
import { FLUSH_RIVETS } from './skinDetail'

/**
 * P-51D Mustang 的 GLB 外型 —— 真機全長 9.83 m、翼展 11.286 m、螺旋槳直徑 3.40 m。
 *
 * 網格：翼尖站位 x ±5.640、機身末端（方向舵鉸鏈）z 5.85、方向舵後緣最後到 z 6.488；整流罩是
 * 暗色，機鼻那段引擎罩與機身同色（真機如此）。
 *
 * 材質名與下面 `materials` 的鍵一致（與 `p51d.glb` 的約定，GLB 換了要跟著對）；
 * 螺旋槳節點 `P51_Prop`。
 *
 * 座標是機體座標：X 翼展、Y 上、Z 機尾，原點在主翼四分之一弦線。
 */
export const P51D_MODEL: GlbAircraft = {
  url: '/models/p51d.glb',
  realLength: 9.83,

  // 眼點：艙緣 0.520 上方 0.28（肩膀齊艙緣），罩頂在 z 0.66 為 1.045、
  // 頭部餘裕 0.24；z 0.70 落在風擋底框（0.10）後方 0.6 m
  eyePoint: new Vector3(0, 0.80, 0.70),

  // 右翼尖弦的中點：翼尖站位 x 5.640，前緣 −0.115、後緣 0.400，
  // y 是上反角 5° 到翼尖的高度
  wingTip: new Vector3(5.640, -0.1441, 0.1425),

  /** 掛不了彈 */
  bombPoint: null,

  bodyColor: 0x9aa7b4,
  accentColor: 0x2f3a46,
  bareMetal: true,
  // 貼圖由 tools/livery/p51d.py 畫。平尾（part wing2）搬到主翼後緣與機身之間的空位
  livery: {
    url: '/textures/p51d.png', scale: 88, planZ: 1.75, sideY: 0.25,
    moves: [{ part: 'wing2', plan: [0.5, -1.85] }],
  },

  skin: {
    ao: '/textures/p51d_ao.png', glass: '/textures/p51d_glass.png', bodyHalf: 0.5,
    seams: {
      rivets: FLUSH_RIVETS,
      smoothWing: true,
      // 防火牆、座艙後緣、後機身接合處
      frames: [-0.35, 2.5, 3.85],
      plan: {
        panels: [
          // 主樑、襟翼與副翼的鉸鏈線、翼尖
          [0.5, 0.35, 5.1, 0.22], [0.5, 1.35, 3.35, 0.88], [3.35, 0.88, 5.1, 0.6],
          [5.1, -0.4, 5.1, 1.1], [1.9, -0.6, 1.9, 1.12], [3.35, 0.88, 3.35, 1.4],
          // 平尾：升降舵
          [0.1, 5.32, 1.97, 5.25],
        ],
        // 槍艙蓋、平尾翼尖
        lines: [[1.9, 0.72, 3.55, 0.7], [3.55, 0.27, 3.55, 0.7], [1.75, 4.5, 1.75, 5.26]],
      },
      side: {
        // 機身中段的縱向接縫；整流罩在排氣管上下各一條
        panels: [[-0.35, 0.0, 3.85, 0.1], [5.85, -0.03, 5.85, 1.94]],
        lines: [
          [-2.6, 0.3, -0.35, 0.32], [-2.6, -0.03, -0.35, -0.03], [-1.25, -0.03, -1.25, -1],
          [1.1, 0.03, 1.1, -1.1], [5.0, -0.3, 5.0, 0.8],
        ],
      },
    },
    exhaust: { front: -2.5, back: -1.42, y: 0.12, length: 1.6, drift: -0.03 },
    walk: { inner: 0.42, outer: 1.0, front: 0.1, back: 1.95 },
  },

  /** GLB 材質名 → 遊戲材質 */
  materials: {
    P51_Body: 'body',
    P51_Accent: 'accent',
    P51_Glass: 'glass',
    P51_Cockpit: 'cockpit',
    P51_Frame: 'frame',
  },

  /**
   * 螺旋槳。轉軸高度＝整流罩軸心 0.008；槳盤 Z −2.82；半徑 1.70
   * （真機直徑 3.40 m）。
   */
  props: [{ node: 'P51_Prop', hubY: 0.008, hubZ: -2.82, radius: 1.70 }],
}
