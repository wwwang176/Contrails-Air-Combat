import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RedFormat, UnsignedByteType } from 'three'
import { WOOD_GRID } from './fields'

/**
 * # 烘進地面的林子的顆粒
 *
 * 6 km 外的林子是地面上的一塊顏色，圈內是一株一株的樹：同樣的平均亮度，平的那一塊看起來
 * 就是另一種東西。這裡畫一張可以拼接的俯視林子，記樹冠的明暗：每一株不同，中間亮、邊緣暗，
 * 空隙是 0。
 *
 * 著色器用的是與整張平均的**差**（`canopyGrainGlsl`），所以林子的平均亮度不變。遠處與低角度
 * 靠 mipmap 與各向異性過濾把一個像素蓋到的樹平均掉，顆粒自己變淡，移動時不閃
 */

/** 貼圖一邊幾格 */
const N = 256
/** 一邊幾株；與林子的格點同一個間距 */
const TREES = 64
/** 貼圖蓋多寬，m */
export const CANOPY_GRAIN_SPAN = TREES * WOOD_GRID
/** 樹冠半徑，格距的幾倍：最小與最大 */
const RADIUS = [0.32, 0.56] as const
/** 一格裡每邊取幾個樣本 */
const SAMPLES = 2

/**
 * 顆粒的強度：背光（太陽在身後）與迎光。1 = 空隙全黑。迎光看到的是背光面夾著被照亮的頂，
 * 同一株樹上的明暗差比較大。兩個值照同一片林子畫成點時的明暗起伏量出來
 */
const GAIN = [1.2, 2.6] as const

/** 由格子編號算的固定亂數，[0, 1) */
function hash(i: number, j: number, k: number): number {
  const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
  return s - Math.floor(s)
}

/** 貼圖內容（8 位元，列優先）與它的平均（0～1） */
export function canopyGrainData(): { readonly data: Uint8Array; readonly mean: number } {
  const data = new Uint8Array(N * N)
  const wrap = (v: number): number => ((v % TREES) + TREES) % TREES
  let sum = 0
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let g = 0
      for (let s = 0; s < SAMPLES * SAMPLES; s++) {
        const u = ((x + ((s % SAMPLES) + 0.5) / SAMPLES) / N) * TREES
        const v = ((y + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES) / N) * TREES
        let best = 0
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const i = Math.floor(u) + di
            const j = Math.floor(v) + dj
            const a = wrap(i)
            const b = wrap(j)
            const rad = RADIUS[0] + (RADIUS[1] - RADIUS[0]) * hash(a, b, 2)
            const d = Math.hypot(u - i - 0.2 - 0.6 * hash(a, b, 0), v - j - 0.2 - 0.6 * hash(a, b, 1)) / rad
            if (d < 1) best = Math.max(best, (0.55 + 0.45 * hash(a, b, 3)) * (1 - 0.45 * d * d))
          }
        }
        g += best
      }
      const v = Math.round((g / (SAMPLES * SAMPLES)) * 255)
      data[y * N + x] = v
      sum += v
    }
  }
  return { data, mean: sum / (N * N * 255) }
}

/** 一張地形一份。`mean` 給 `canopyGrainGlsl` 用 */
export function createCanopyGrain(anisotropy: number): { readonly texture: DataTexture; readonly mean: number } {
  const { data, mean } = canopyGrainData()
  const texture = new DataTexture(data, N, N, RedFormat, UnsignedByteType)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = anisotropy
  texture.needsUpdate = true
  return { texture, mean }
}

/**
 * `float canopyGrain(vec2 w, vec2 gx, vec2 gy, float facing)`：樹冠那一份光要乘的倍率，平均是 1。
 * `w` 是世界座標，`gx`、`gy` 是它的螢幕導數（呼叫端在分支外算）；`facing` 是水平視線與太陽水平
 * 方向的夾角餘弦（迎光 1、背光 −1）
 */
export function canopyGrainGlsl(mean: number): string {
  const span = CANOPY_GRAIN_SPAN.toFixed(1)
  return `
uniform sampler2D uCanopyGrain;
float canopyGrain(vec2 w, vec2 gx, vec2 gy, float facing) {
  float g = textureGrad(uCanopyGrain, w / ${span}, gx / ${span}, gy / ${span}).r / ${mean.toFixed(5)} - 1.0;
  return max(0.0, 1.0 + g * mix(${GAIN[0].toFixed(2)}, ${GAIN[1].toFixed(2)}, facing * 0.5 + 0.5));
}
`
}
