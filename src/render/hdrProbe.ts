/**
 * # 半浮點畫面的亮度統計（量測用）
 *
 * 讀回來的半浮點畫面存的是 sRGB 編碼值、不夾在 1（見 `hdrChunks.ts`）。這裡解碼成線性，
 * 統計有多少像素的亮度超過各個門檻，給光暈的門檻與上限定值用。不在每幀的路徑上。
 */

/** IEEE 754 半精度 → 數字 */
export function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1
  const exp = (h >> 10) & 0x1f
  const frac = h & 0x3ff
  if (exp === 0) return sign * frac * 2 ** -24
  if (exp === 31) return frac === 0 ? sign * Infinity : Number.NaN
  return sign * (1 + frac / 1024) * 2 ** (exp - 15)
}

/** sRGB 編碼值 → 線性，延伸到 1 以上（與著色器的 `sRGBTransferEOTF` 同式，負值當 0） */
function srgbToLinear(v: number): number {
  if (v <= 0) return 0
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

export interface HdrPeakStats {
  pixels: number
  /** 各門檻（線性亮度）以上的像素數，嚴格大於 */
  over: number[]
  maxLuminance: number
  /** 單一通道的最大線性值 */
  maxChannel: number
  /** 透明度低於 1 的像素數：光暈的記號（`bloom.ts`），只有海面碎光該有 */
  marked: number
}

/**
 * @param data RGBA 半精度，一個像素四個值
 * @param thresholds 線性亮度門檻
 */
export function hdrPeakStats(data: Uint16Array, thresholds: readonly number[]): HdrPeakStats {
  const over = thresholds.map(() => 0)
  let maxLuminance = 0
  let maxChannel = 0
  let marked = 0
  const pixels = Math.floor(data.length / 4)
  for (let i = 0; i < pixels; i++) {
    // 半精度在 1 底下的間距是 2^-11，這裡取比它大的餘量
    if (halfToFloat(data[i * 4 + 3]!) < 0.999) marked++
    const r = srgbToLinear(halfToFloat(data[i * 4]!))
    const g = srgbToLinear(halfToFloat(data[i * 4 + 1]!))
    const b = srgbToLinear(halfToFloat(data[i * 4 + 2]!))
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if (y > maxLuminance) maxLuminance = y
    const m = Math.max(r, g, b)
    if (m > maxChannel) maxChannel = m
    for (let k = 0; k < thresholds.length; k++) if (y > thresholds[k]!) over[k]!++
  }
  return { pixels, over, maxLuminance, maxChannel, marked }
}
