/**
 * # 膝蓋曲線
 *
 * 畫面效果開著時，輸出趟（`hdrFrame.ts`）把半浮點畫面解碼成線性之後套這條曲線：
 *
 *   x ≤ k：f(x) = x
 *   x > k：f(x) = k + (1 − k)(1 − e^{−(x − k)/(1 − k)})
 *
 * 膝點以下完全不動，所以現有的時段、霧、植被亮度都不必重調；膝點以上平滑壓到 1，超過 1
 * 的亮度（爆炸頂面、之後的燈）不會整片爆白。膝點處連續、斜率連續（都是 1）。
 *
 * 逐通道套用：亮的飽和色會往白偏一點。
 */

/** 預設膝點（線性）。sRGB 231/255 以下不變 */
export const KNEE_DEFAULT = 0.8

/** 單一通道的膝蓋曲線（與 `KNEE_GLSL` 同一條式子；給測試與量表用） */
export function kneeCurve(x: number, k: number): number {
  if (x <= k) return x
  const span = 1 - k
  return k + span * (1 - Math.exp(-(x - k) / span))
}

/** 同一條式子的 GLSL 版，逐通道 */
export const KNEE_GLSL = /* glsl */ `
vec3 hdrKnee( vec3 c, float k ) {
  float span = 1.0 - k;
  vec3 over = k + span * ( 1.0 - exp( -( c - k ) / span ) );
  return mix( c, over, step( vec3( k ), c ) );
}
`
