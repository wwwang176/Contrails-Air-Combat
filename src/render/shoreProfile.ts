import type { HeightFieldData } from '../world/heightfield'

/**
 * # 岸邊的長短與岩石
 *
 * 岸越緩沙灘越長，越陡越短、換成岩石。每個地面頂點帶兩個值（`aShore`）：沙灘頂的高度與岩石的份量，
 * 著色器在頂點之間內插（`landDetail.ts`）。
 */

/** 一張地圖的沙灘長短：坡度 `gentle` 以下長 `long`，`steep` 以上長 `short`，中間平滑過渡。長度是水平距離，m */
export interface BeachSpec {
  readonly gentle: number
  readonly steep: number
  readonly long: number
  readonly short: number
  /** 沙灘頂的高度上限，m。平坦的岸邊沒有它的話，沙會一路鋪進內陸 */
  readonly maxTop: number
}

/** 坡度（高度差／水平距離）從哪裡開始變岩石、到哪裡全是岩石 */
export const ROCK_FROM = 0.27
export const ROCK_FULL = 0.4
/** 全是岩石的岸，岩石比沙灘頂再往上爬多少，m。陡坡上的水平長度很短，不爬高遠看只剩一條線 */
const ROCK_CLIMB = 6
/** 沙灘頂至少這麼高，m：再低就被海浪蓋住 */
const MIN_TOP = 2.4

/** 量坡度的頂點：水線上下這個高度之內，m */
const NEAR_LOW = -4
const NEAR_HIGH = 9
/** 坡度沿著海岸抹平的半徑，m。長短的過渡靠它，太小的話沙灘會一格寬一格窄 */
const SMOOTH_RADIUS = 160
const SMOOTH_PASSES = 3

function smooth01(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 這個坡度的岸：沙灘頂的高度，m */
export function beachTop(slope: number, b: BeachSpec): number {
  const length = b.long + (b.short - b.long) * smooth01(b.gentle, b.steep, slope)
  return Math.min(b.maxTop, Math.max(MIN_TOP, length * slope))
}

/** 這個坡度的岸：岩石的份量，0..1 */
export function rockiness(slope: number): number {
  return smooth01(ROCK_FROM, ROCK_FULL, slope)
}

/** 一列或一行的滑動平均（沒有除以格數；坡度與份量除的是同一個數，相除時消掉） */
function boxPass(src: Float32Array, dst: Float32Array, n: number, r: number, step: number, line: number): void {
  for (let l = 0; l < n; l++) {
    const base = l * line
    let sum = 0
    for (let i = 0; i <= Math.min(r, n - 1); i++) sum += src[base + i * step]!
    for (let i = 0; i < n; i++) {
      dst[base + i * step] = sum
      if (i + r + 1 < n) sum += src[base + (i + r + 1) * step]!
      if (i - r >= 0) sum -= src[base + (i - r) * step]!
    }
  }
}

/** 每個格點附近的岸有多陡，沿海岸抹平過。附近沒有岸的格點是 0。載入期跑一次 */
export function shoreSlopes(field: HeightFieldData): Float32Array {
  const { size, cell, data } = field
  const slope = new Float32Array(size * size)
  const weight = new Float32Array(size * size)
  for (let r = 1; r < size - 1; r++) {
    for (let c = 1; c < size - 1; c++) {
      const k = r * size + c
      const h = data[k]!
      if (h < NEAR_LOW || h > NEAR_HIGH) continue
      weight[k] = 1
      slope[k] = Math.hypot(data[k + 1]! - data[k - 1]!, data[k + size]! - data[k - size]!) / (2 * cell)
    }
  }
  const r = Math.max(1, Math.round(SMOOTH_RADIUS / cell))
  const norm = 1 / (2 * r + 1) ** 2
  const spare = new Float32Array(size * size)
  const blur = (a: Float32Array): void => {
    boxPass(a, spare, size, r, 1, size)
    boxPass(spare, a, size, r, size, 1)
    for (let i = 0; i < a.length; i++) a[i] = a[i]! * norm
  }
  for (let p = 0; p < SMOOTH_PASSES; p++) {
    blur(slope)
    blur(weight)
  }
  for (let i = 0; i < slope.length; i++) slope[i] = weight[i]! > 1e-4 ? slope[i]! / weight[i]! : 0
  return slope
}

/** 著色器用的兩個值，格點逐一對應高度場：沙灘頂高度、岩石份量 */
export function shoreAttribute(field: HeightFieldData, beach: BeachSpec): Float32Array {
  const slopes = shoreSlopes(field)
  const out = new Float32Array(slopes.length * 2)
  for (let i = 0; i < slopes.length; i++) {
    const rock = rockiness(slopes[i]!)
    out[i * 2] = beachTop(slopes[i]!, beach) + ROCK_CLIMB * rock
    out[i * 2 + 1] = rock
  }
  return out
}
