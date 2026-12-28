import type { Color } from 'three'
import type { OceanHeightUniforms } from './wake'

/** 泡沫的顏色與最濃時蓋住多少。海面與沙灘共用，否則岸線兩側會有一階 */
export const SHORE_FOAM_COLOR = 'vec3(0.79, 0.89, 0.91)'
export const SHORE_FOAM_OPACITY = 0.83
/** 遠處的白沫從哪裡開始淡、到哪裡全沒了，m */
export const FOAM_FAR = [3500, 8500] as const

/** 濕沙與濕岩石的顏色倍率：變深、偏暖 */
export const WET_TINT = 'vec3(0.52, 0.49, 0.46)'
/** 岸邊岩石的顏色 */
export const ROCK_HEX = 0x73757a

/** 沙灘要畫泡沫時向海面借的東西：浪高的 uniform 與泡沫的雜訊圖 */
export interface ShoreSea {
  readonly height: OceanHeightUniforms
  readonly foamNoise: { value: unknown }
}

/** 淺水底下看得到的沙 */
export interface SeaBed {
  readonly sand: Color
}

/**
 * 岸邊的碎泡沫，回 0…1。**海面與沙灘畫同一支**：`rise` 是地面比當下的海面高多少（m，水裡是負的），
 * 花紋釘在世界座標上，所以跨過岸線是連續的，看不出兩個面的交線。
 *
 * 要先有 `foamNoise`。`pixel` 是一個像素蓋住多大一塊地（m），太細的花紋照它平均掉，不然會閃
 */
export const SHORE_FOAM_GLSL = /* glsl */ `
  float shoreFoam(vec2 xz, float rise, float pixel, float time) {
    // 泡沫最高沖到 1.225 m（下面 top 的最大值），水深 1.7 m 以外沒有
    if (rise >= 1.225 || rise <= -1.7) return 0.0;
    // 浪一進一退：每一段海岸的時間錯開，沖上來的前緣高高低低
    float bend = foamNoise(xz / 37.0);
    float surge = 0.5 + 0.5 * sin(time * 0.6 + 9.4 * bend);
    float lobes = foamNoise(xz / 6.5 + vec2(3.7, 1.9) + 0.6 * bend);
    float top = mix(0.12, 0.7, surge) * (0.25 + 1.5 * lobes);
    float amount = (1.0 - smoothstep(0.0, top, rise)) * smoothstep(-1.7, -0.25, rise);
    if (amount <= 0.0) return 0.0;

    // 泡沫是一張破網：雜訊的中間值那一圈是線，兩端是洞
    const mat2 turn = mat2(0.777, 0.629, -0.629, 0.777);
    vec2 at = xz + vec2(0.35, -0.2) * sin(time * 0.6 + 9.4 * bend);
    float wide = 1.0 - abs(2.0 * foamNoise(at / 2.3 + 1.8 * lobes) - 1.0);
    // 比像素細的花紋已經平均掉，不必取樣
    float thin = pixel < 1.6 ? 1.0 - abs(2.0 * foamNoise(turn * at / 0.8 + 1.3 * wide) - 1.0) : 0.5;
    float web = mix(0.55 * wide + 0.45 * thin, 0.5, smoothstep(0.4, 1.6, pixel));
    // 細泡泡把網的邊緣咬碎，不然像剪紙
    float fizz = pixel < 0.25
      ? mix(foamNoise(at.yx / 0.21 + 2.0 * thin), 0.5, smoothstep(0.05, 0.25, pixel)) : 0.5;
    web = 0.62 * web + 0.16 * lobes + 0.22 * fizz;
    float gate = mix(0.86, 0.56, amount);
    float soft = 0.16 + 0.12 * smoothstep(0.1, 1.2, pixel);
    return smoothstep(gate - soft, gate + soft, web) * mix(0.3, 0.8, amount);
  }
`
