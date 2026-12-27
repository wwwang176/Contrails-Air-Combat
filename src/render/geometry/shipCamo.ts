/**
 * # 船的迷彩：斜塊的多邊形 → 距離場
 *
 * 迷彩是幾種漆的斜塊。存成顏色的圖要很大才有利的邊；這裡存每一點離色塊邊界多遠，圖很小，
 * 著色器照像素的大小切，貼近看邊緣仍然是利的。
 *
 * 漆照深淺編號：0 淺、1 中、2 深。圖有兩個通道：離「1 以上」與離「2」的邊界多遠，裡面是負的
 */

/** 一塊漆：編號，與頂點（u，高度或橫向，m）。u 從艦尾 0 到艦首 1，伸出船外的部分沒有影響 */
export type ShipCamoPatch = readonly [tone: 0 | 1 | 2, points: readonly (readonly [u: number, across: number])[]]

/** 一種圖案：立面與甲板的底色，左舷、右舷、甲板各自的色塊；後面的疊在前面上 */
export interface ShipCamoPattern {
  readonly side: 0 | 1 | 2
  readonly deck: 0 | 1 | 2
  readonly port: readonly ShipCamoPatch[]
  readonly starboard: readonly ShipCamoPatch[]
  readonly top: readonly ShipCamoPatch[]
}

/** 圖的大小：沿船長、橫向 */
export const CAMO_WIDTH = 192
export const CAMO_HEIGHT = 48
/** 圖涵蓋的範圍，m：艦體座標的 z；立面的 y；甲板的 x */
export const CAMO_Z = [-54, 52] as const
export const CAMO_SIDE = [-2, 17] as const
export const CAMO_TOP = [-9, 9] as const
/** 一個通道的 0…1 是 −REACH…+REACH，m */
export const CAMO_REACH = 1.6
/** 一種圖案的層數：左舷、右舷、甲板 */
export const CAMO_FACES = 3

/** 點到多邊形的距離，裡面是負的 */
function polygonDistance(z: number, a: number, flat: Float64Array): number {
  let d = Infinity, inside = false
  const n = flat.length
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const x0 = flat[j]!, y0 = flat[j + 1]!, ex = flat[i]! - x0, ey = flat[i + 1]! - y0
    const t = Math.min(1, Math.max(0, ((z - x0) * ex + (a - y0) * ey) / (ex * ex + ey * ey)))
    d = Math.min(d, Math.hypot(z - x0 - ex * t, a - y0 - ey * t))
    if ((y0 > a) !== (flat[i + 1]! > a) && z < x0 + ex * (a - y0) / ey) inside = !inside
  }
  return inside ? -d : d
}

/** 每一種圖案三層，每一格兩個通道。`ends` 是艦尾與艦首的 z */
export function camoField(patterns: readonly ShipCamoPattern[], ends: readonly [stern: number, bow: number]): Uint8Array {
  const out = new Uint8Array(patterns.length * CAMO_FACES * CAMO_WIDTH * CAMO_HEIGHT * 2)
  let o = 0
  for (const p of patterns) {
    for (const [base, patches, [lo, hi]] of [
      [p.side, p.port, CAMO_SIDE], [p.side, p.starboard, CAMO_SIDE], [p.deck, p.top, CAMO_TOP],
    ] as const) {
      const shapes = patches.map(([tone, points]) => ({
        tone, flat: Float64Array.from(points.flatMap(([u, a]) => [ends[0] + u * (ends[1] - ends[0]), a])),
      }))
      for (let j = 0; j < CAMO_HEIGHT; j++) {
        const a = lo + (hi - lo) * (j + 0.5) / CAMO_HEIGHT
        for (let i = 0; i < CAMO_WIDTH; i++) {
          const z = CAMO_Z[0] + (CAMO_Z[1] - CAMO_Z[0]) * (i + 0.5) / CAMO_WIDTH
          let mid = base >= 1 ? -CAMO_REACH : CAMO_REACH, dark = base >= 2 ? -CAMO_REACH : CAMO_REACH
          for (const s of shapes) {
            const d = polygonDistance(z, a, s.flat)
            mid = s.tone >= 1 ? Math.min(mid, d) : Math.max(mid, -d)
            dark = s.tone >= 2 ? Math.min(dark, d) : Math.max(dark, -d)
          }
          for (const d of [mid, dark]) out[o++] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + 0.5 * d / CAMO_REACH)))
        }
      }
    }
  }
  return out
}
