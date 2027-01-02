export const DEG = Math.PI / 180
export const RAD = 180 / Math.PI
export const G0 = 9.80665

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * 平面與空間的長度。**熱路徑用這兩支，不用 `Math.hypot`** —— 那一支每叫一次就把每個引數與結果各包成
 * 一個物件，一場戰鬥每秒幾十萬次，全是要回收的垃圾
 */
export function hypot2(x: number, y: number): number { return Math.sqrt(x * x + y * y) }
export function hypot3(x: number, y: number, z: number): number { return Math.sqrt(x * x + y * y + z * z) }

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}
