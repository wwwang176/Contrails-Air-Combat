import { DataTexture, LinearFilter, RedFormat, RepeatWrapping } from 'three'
import { hash01 } from '../core/hash'

/** 泡沫雜訊圖的邊長，格。一格一個亂數，取樣座標走完這麼多格就重複 */
export const FOAM_NOISE_SIZE = 256

/** 每格一個 0…255 的亂數。格子之間沒有關聯，所以跨過邊緣與圖內沒有分別，不會有接縫 */
export function foamNoiseData(): Uint8Array {
  const data = new Uint8Array(FOAM_NOISE_SIZE * FOAM_NOISE_SIZE)
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(hash01(i) * 256)
  return data
}

let shared: Uint8Array | null = null

/** 沒有 mipmap：太細的顆粒由著色器照像素蓋住的水面淡掉 */
export function foamNoiseTexture(): DataTexture {
  shared ??= foamNoiseData()
  const t = new DataTexture(shared, FOAM_NOISE_SIZE, FOAM_NOISE_SIZE, RedFormat)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = t.minFilter = LinearFilter
  t.needsUpdate = true
  return t
}

/**
 * p 的一個單位是一格，回 0…1。四個角交給貼圖的線性過濾混合，一次取樣就好；
 * 小數先彎成柔和的曲線，格線才不會看出來。
 *
 * 每 FOAM_NOISE_SIZE 格重複一次。疊好幾層時每層的格子要不同大小、不同方向，
 * 重複的位置才對不起來
 */
export const FOAM_NOISE_GLSL = /* glsl */ `
  uniform sampler2D uFoamNoise;
  float foamNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    return textureLod(uFoamNoise, (i + f + 0.5) / ${FOAM_NOISE_SIZE}.0, 0.0).r;
  }
`
