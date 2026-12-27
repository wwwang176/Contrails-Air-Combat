import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three'
import { hash01 } from '../core/hash'

/** 小波紋貼圖的邊長，px。必須是 2 的冪：取樣相位用位元遮罩折回 */
export const RIPPLE_SIZE = 256

/** 疊幾道波、每道在一張貼圖裡繞幾圈。上限遠低於半個邊長，8 位元加 mipmap 才不會糊掉 */
const RIPPLE_WAVES = 48
const RIPPLE_CYCLES_MIN = 4
const RIPPLE_CYCLES_MAX = 20

/**
 * 小波紋：R、G 是兩軸坡度，B 是高低，都把 −1…1 編成 0…255，0 落在 128。
 *
 * 每道波在兩軸上都繞整數圈，所以上下左右接得起來。方向在 ±75° 之內散開：
 * 有主方向才像風浪，四面八方一樣多的話像雜訊
 */
export function rippleData(): Uint8Array {
  const n = RIPPLE_SIZE, mask = n - 1
  const sin = new Float32Array(n)
  for (let i = 0; i < n; i++) sin[i] = Math.sin((i / n) * 2 * Math.PI)
  const field = new Float32Array(n * n * 3)
  for (let w = 0; w < RIPPLE_WAVES; w++) {
    const cycles = RIPPLE_CYCLES_MIN * (RIPPLE_CYCLES_MAX / RIPPLE_CYCLES_MIN) ** hash01(w * 3)
    const dir = (hash01(w * 3 + 1) - 0.5) * (150 / 180) * Math.PI
    const kx = Math.round(cycles * Math.cos(dir)), kz = Math.round(cycles * Math.sin(dir))
    const k = Math.hypot(kx, kz)
    if (k === 0) continue
    // 波越短越矮，坡度大致一樣
    const amp = 1 / k
    const phase = Math.floor(hash01(w * 3 + 2) * n)
    for (let j = 0, o = 0; j < n; j++) {
      for (let i = 0; i < n; i++, o += 3) {
        const at = (kx * i + kz * j + phase) & mask
        const slope = sin[(at + n / 4) & mask]!
        field[o] = field[o]! + slope * amp * kx
        field[o + 1] = field[o + 1]! + slope * amp * kz
        field[o + 2] = field[o + 2]! + sin[at]! * amp
      }
    }
  }
  // 兩軸坡度用同一個倍率，方向才不會歪；高低另外一個
  let slopeMax = 0, heightMax = 0
  for (let o = 0; o < field.length; o += 3) {
    slopeMax = Math.max(slopeMax, Math.abs(field[o]!), Math.abs(field[o + 1]!))
    heightMax = Math.max(heightMax, Math.abs(field[o + 2]!))
  }
  const data = new Uint8Array(n * n * 4)
  for (let o = 0, d = 0; o < field.length; o += 3, d += 4) {
    data[d] = Math.round(128 + (field[o]! / slopeMax) * 127)
    data[d + 1] = Math.round(128 + (field[o + 1]! / slopeMax) * 127)
    data[d + 2] = Math.round(128 + (field[o + 2]! / heightMax) * 127)
    data[d + 3] = 255
  }
  return data
}

let shared: Uint8Array | null = null

/** 遠處靠 mipmap 平均成平的，不會閃 */
export function rippleTexture(): DataTexture {
  shared ??= rippleData()
  const t = new DataTexture(shared, RIPPLE_SIZE, RIPPLE_SIZE, RGBAFormat)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

/**
 * 小波紋的取樣，兩層：同一張圖、不同大小與方向、各自流動，重複的花樣才對不起來。
 * 回 (x 坡度, z 坡度, 高低)，都在 −1…1
 */
export const OCEAN_RIPPLE_GLSL = /* glsl */ `
  uniform sampler2D uRippleMap;
  uniform float uRippleSlope;
  uniform float uRippleTint;
  vec3 oceanRipple(vec2 xz) {
    const mat2 turn = mat2(0.777, 0.629, -0.629, 0.777);
    vec3 a = texture2D(uRippleMap, (xz - uTime * vec2(5.0, 1.0)) / 290.0).xyz * 2.0 - 1.00392;
    vec3 b = texture2D(uRippleMap, (turn * xz - uTime * vec2(3.1, 0.0)) / 97.0).xyz * 2.0 - 1.00392;
    b.xy = b.xy * turn;
    return 0.6 * a + 0.4 * b;
  }
`
