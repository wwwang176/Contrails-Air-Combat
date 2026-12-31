import { hash01 } from '../core/hash'

/**
 * # 立體雲的資料
 *
 * 一種雲形是一格一格的「離雲面多遠」（裡面是負的），視線在空的地方一次跨過去，碰到雲才走細步。
 * 雲不動，所以太陽穿過多少雲、看得到多少天空都先算好存成另一份，一個太陽方向一份。
 * 純函數，在背景執行緒算（`cloudVolume.worker.ts`）；種子一樣就一樣。
 */

/** 一種雲形幾格、幾種雲形 */
export const NX = 128, NY = 64, NZ = 128, SHAPES = 6
/** 前幾種是平底；後面的底是圓的，給疊在別朵上面的雲用：平底會在下面那朵身上切出一條直線 */
export const FLAT_SHAPES = 3
/** 受光那一份幾格 */
export const LX = 64, LY = 32, LZ = 64
export const NOISE = 64
/** 盒子半寬、底、高，倍雲的半徑；一格 0.02 倍半徑 */
export const HALF = 1.28, LOW = -0.1, TALL = 1.28
const CELL = 0.02
/** 滿天的積層雲：一塊接一塊重複，格子高度比單朵少一半 */
export const SHEET_NY = 32, SHEET_TALL = SHEET_NY * CELL, SPAN = 2 * HALF
/** 距離存到正負多少，倍半徑 */
export const BAND = 0.16
/** 每走一個半徑的濃雲擋光多少 */
export const SIGMA = 9
/** 擋光存成 exp(−擋光 × 這個)，暗處才有位數 */
const KEEP = 0.2

export type SunDir = readonly [number, number, number]

/** 平滑的亂數場，0～1 */
function soft(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), u = x - ix, v = y - iy, w = z - iz
  const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), c = w * w * (3 - 2 * w), at = (i: number, j: number, k: number): number => hash01(seed * 7919 + (ix + i) * 37 + (iy + j) * 1009 + (iz + k) * 9173)
  const row = (j: number, k: number): number => at(0, j, k) * (1 - a) + at(1, j, k) * a
  return (row(0, 0) * (1 - b) + row(1, 0) * b) * (1 - c) + (row(0, 1) * (1 - b) + row(1, 1) * b) * c
}

/** 雲被啃掉多深，倍半徑：少了它，輪廓是一顆顆完整的圓球，看起來像實心的 */
const EATEN = 0.3

function buildShape(seed: number): Float32Array {
  let n = seed * 5077
  const rnd = (): number => hash01(++n)
  const balls: number[] = []
  const put = (x: number, y: number, z: number, r: number, level: number): void => {
    balls.push(x, y, z, r)
    if (level === 2) return
    const kids = level === 0 ? 13 : 6
    for (let k = 0; k < kids; k++) {
      const a = rnd() * Math.PI * 2, up = -0.15 + 1.15 * rnd(), flat = Math.sqrt(Math.max(0, 1 - up * up)), s = r * (0.28 + 0.2 * rnd())
      put(x + Math.cos(a) * flat * r * 0.86, y + up * r * 0.86, z + Math.sin(a) * flat * r * 0.86, s, level + 1)
    }
  }
  // 三種樣子輪流：普通、高塔、扁平；各自往不同方向拉長。【轉向要烘在雲形裡】受光照固定的太陽算好，畫的時候再轉，亮面會跟著轉
  const style = (seed - 1) % 3, tall = [0.8, 1.3, 0.5][style]!, narrow = [1, 0.9, 1][style]!, wide = [0.62, 0.8, 0.55][style]! + 0.2 * rnd()
  const lean = rnd() * Math.PI, c = Math.cos(lean), d = Math.sin(lean)
  // 黃金角一圈一圈往外排，中間大而高、外圍小而低
  for (let k = 0; k < 34; k++) {
    const a = k * 2.39996 + rnd() * 0.5, far = Math.sqrt((k + 0.5) / 34) * 0.9 * narrow, r = (0.3 - 0.19 * far) * (0.75 + 0.5 * rnd()), u = Math.cos(a) * far, v = Math.sin(a) * far * wide
    put(u * c - v * d, r * 0.35 + (1 - far * far) * 0.26 * tall * rnd(), u * d + v * c, r, 0)
  }
  // 高塔往上收窄
  const heads = style === 1 ? 3 : 2
  for (let k = 0; k < heads; k++) {
    const off = style === 1 ? 0.16 - 0.06 * k : 0.2, r = style === 1 ? 0.23 - 0.05 * k : (0.17 + 0.07 * rnd()) * (style === 2 ? 0.8 : 1)
    put(Math.cos(lean + k * 2) * off, style === 1 ? 0.4 + 0.2 * k : 0.42 * tall + 0.1 * rnd(), Math.sin(lean + k * 2) * off, r, 0)
  }

  const sdf = new Float32Array(NX * NY * NZ).fill(BAND)
  for (let b = 0; b < balls.length; b += 4) {
    const bx = balls[b]!, by = balls[b + 1]!, bz = balls[b + 2]!, r = balls[b + 3]!, reach = r + BAND
    const x0 = Math.max(0, Math.ceil((bx - reach + HALF) / CELL - 0.5)), x1 = Math.min(NX - 1, Math.floor((bx + reach + HALF) / CELL - 0.5))
    const y0 = Math.max(0, Math.ceil((by - reach - LOW) / CELL - 0.5)), y1 = Math.min(NY - 1, Math.floor((by + reach - LOW) / CELL - 0.5))
    const z0 = Math.max(0, Math.ceil((bz - reach + HALF) / CELL - 0.5)), z1 = Math.min(NZ - 1, Math.floor((bz + reach + HALF) / CELL - 0.5))
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5) * CELL + LOW - by, dz = (z + 0.5) * CELL - HALF - bz, q = dy * dy + dz * dz
      for (let x = x0, i = (z * NY + y) * NX + x0; x <= x1; x++, i++) {
        const dx = (x + 0.5) * CELL - HALF - bx, d = Math.sqrt(dx * dx + q) - r
        if (d < sdf[i]!) sdf[i] = d
      }
    }
  }
  // 啃出缺口；離表面遠的不用算
  for (let z = 0, i = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++, i++) {
    if (sdf[i]! >= BAND) continue
    const px = x * CELL, py = y * CELL * 1.4, pz = z * CELL
    const bite = 0.62 * soft(px * 3.1, py * 3.1, pz * 3.1, seed) + 0.38 * soft(px * 7.3, py * 7.3, pz * 7.3, seed + 50)
    sdf[i] = sdf[i]! + Math.max(0, bite - 0.36) * EATEN / 0.4
  }
  // 平底微微起伏；圓底往邊緣翹起來、起伏大
  const round = seed > FLAT_SHAPES
  for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
    const px = (x + 0.5) * CELL - HALF, pz = (z + 0.5) * CELL - HALF, wave = Math.sin(x * 0.13 + seed) * Math.cos(z * 0.11 + seed * 2), fine = Math.sin(x * 0.31 + z * 0.27)
    const floor = round ? 0.04 + 0.42 * (px * px + pz * pz) + 0.06 * wave + 0.02 * fine : 0.02 + 0.018 * wave + 0.01 * fine
    for (let y = 0; y < NY; y++) {
      const i = (z * NY + y) * NX + x, d = floor - ((y + 0.5) * CELL + LOW)
      sdf[i] = Math.max(-BAND, Math.min(BAND, Math.max(sdf[i]!, d)))
    }
  }
  return sdf
}

/** 滿天那一層的一塊：前後左右都接得起來 */
function buildSheet(): Float32Array {
  let n = 90001
  const rnd = (): number => hash01(++n), sdf = new Float32Array(NX * SHEET_NY * NZ)
  const lumps: number[] = [], side = 7
  for (let i = 0; i < side * side; i++) {
    const x = ((i % side) + 0.15 + 0.7 * rnd()) / side * SPAN, z = (((i / side) | 0) + 0.15 + 0.7 * rnd()) / side * SPAN, r = 0.15 + 0.11 * rnd()
    lumps.push(x, 0.1 + 0.05 * rnd(), z, r)
    for (let k = 0; k < 9; k++) {
      const a = rnd() * Math.PI * 2, up = 0.1 + 0.85 * rnd(), flat = Math.sqrt(1 - up * up)
      lumps.push(x + Math.cos(a) * flat * r * 0.9, 0.12 + up * r * 0.85, z + Math.sin(a) * flat * r * 0.9, r * (0.25 + 0.2 * rnd()))
    }
  }
  for (let z = 0; z < NZ; z++) for (let y = 0; y < SHEET_NY; y++) for (let x = 0; x < NX; x++) sdf[(z * SHEET_NY + y) * NX + x] = Math.abs((y + 0.5) * CELL + LOW - 0.12) - 0.045
  for (let b = 0; b < lumps.length; b += 4) {
    const bx = lumps[b]!, by = lumps[b + 1]!, bz = lumps[b + 2]!, r = lumps[b + 3]!, reach = Math.ceil((r + BAND) / CELL), cx = Math.floor(bx / CELL), cz = Math.floor(bz / CELL)
    for (let gz = cz - reach; gz <= cz + reach; gz++) for (let gx = cx - reach; gx <= cx + reach; gx++) {
      const dx = (gx + 0.5) * CELL - bx, dz = (gz + 0.5) * CELL - bz, q = dx * dx + dz * dz, col = ((gx % NX) + NX) % NX, row = ((gz % NZ) + NZ) % NZ
      if (q > (r + BAND) ** 2) continue
      for (let y = 0; y < SHEET_NY; y++) {
        const dy = (y + 0.5) * CELL + LOW - by, d = Math.sqrt(q + dy * dy) - r, i = (row * SHEET_NY + y) * NX + col
        if (d < sdf[i]!) sdf[i] = d
      }
    }
  }
  for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
    const a = x / NX * Math.PI * 2, c = z / NZ * Math.PI * 2, floor = 0.045 + 0.022 * Math.sin(a * 3 + 1.7 * Math.sin(c * 2)) * Math.cos(c * 4) + 0.012 * Math.sin(a * 7 + c * 5)
    for (let y = 0; y < SHEET_NY; y++) {
      const i = (z * SHEET_NY + y) * NX + x
      sdf[i] = Math.max(-BAND, Math.min(BAND, Math.max(sdf[i]!, floor - ((y + 0.5) * CELL + LOW))))
    }
  }
  return sdf
}

/** 每一格往太陽、往天空走一趟，記下穿過多少雲 */
function bakeLight(sdf: Float32Array, sun: SunDir, out: Uint8Array<ArrayBuffer>, at: number, LY = NY / 2, wrap = false): void {
  const NY = LY * 2, thick = new Float32Array(LX * LY * LZ)
  for (let z = 0; z < LZ; z++) for (let y = 0; y < LY; y++) for (let x = 0; x < LX; x++) {
    let s = 0
    for (let k = 0; k < 8; k++) s += Math.min(1, Math.max(0, 0.5 - sdf[((z * 2 + (k >> 2)) * NY + y * 2 + ((k >> 1) & 1)) * NX + x * 2 + (k & 1)]! / 0.03))
    thick[(z * LY + y) * LX + x] = s / 8
  }
  const size = CELL * 2
  const through = (x: number, y: number, z: number, dx: number, dy: number, dz: number): number => {
    let sum = 0, t = 0.6, step = 1
    for (let k = 0; k < 26; k++) {
      const fy = y + dy * t, iy = Math.floor(fy)
      let fx = x + dx * t, fz = z + dz * t
      // 接起來的那一塊從另一邊繞回來；最後一格不內插到對面，差半格看不出來
      if (wrap) { fx -= Math.floor(fx / (LX - 1)) * (LX - 1); fz -= Math.floor(fz / (LZ - 1)) * (LZ - 1) }
      const ix = Math.floor(fx), iz = Math.floor(fz)
      if (ix < 0 || iy < 0 || iz < 0 || ix >= LX - 1 || iy >= LY - 1 || iz >= LZ - 1) break
      const a = fx - ix, b = fy - iy, c = fz - iz, i = (iz * LY + iy) * LX + ix, j = i + LX * LY
      sum += step * ((1 - c) * ((1 - b) * ((1 - a) * thick[i]! + a * thick[i + 1]!) + b * ((1 - a) * thick[i + LX]! + a * thick[i + LX + 1]!))
        + c * ((1 - b) * ((1 - a) * thick[j]! + a * thick[j + 1]!) + b * ((1 - a) * thick[j + LX]! + a * thick[j + LX + 1]!)))
      t += step
      step *= 1.08
    }
    return Math.exp(-sum * size * SIGMA * KEEP)
  }
  const sky = [[0, 1, 0], [0.75, 0.66, 0], [-0.75, 0.66, 0], [0, 0.66, 0.75], [0, 0.66, -0.75]] as const
  for (let z = 0; z < LZ; z++) for (let y = 0; y < LY; y++) for (let x = 0; x < LX; x++) {
    const i = (at + (z * LY + y) * LX + x) * 2
    let open = 0
    for (const [a, b, c] of sky) open += through(x, y, z, a, b, c)
    out[i] = Math.round(through(x, y, z, sun[0], sun[1], sun[2]) * 255)
    out[i + 1] = Math.round(open / sky.length * 255)
  }
}

/** 會接起來的細節：一團一團的突起 */
function buildNoise(size: number): Uint8Array<ArrayBuffer> {
  const sum = new Float32Array(size ** 3)
  for (const [cells, share] of [[5, 0.62], [11, 0.38]] as const) {
    const spot = new Float32Array(cells ** 3 * 3).map((_, i) => hash01(i * 13 + cells * 101))
    for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const px = x / size * cells, py = y / size * cells, pz = z / size * cells, cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz)
      let best = 9
      for (let k = 0; k < 27; k++) {
        const gx = cx + k % 3 - 1, gy = cy + ((k / 3) | 0) % 3 - 1, gz = cz + ((k / 9) | 0) - 1
        const s = ((((gz + cells) % cells) * cells + (gy + cells) % cells) * cells + (gx + cells) % cells) * 3
        const dx = gx + spot[s]! - px, dy = gy + spot[s + 1]! - py, dz = gz + spot[s + 2]! - pz, d = dx * dx + dy * dy + dz * dz
        if (d < best) best = d
      }
      sum[(z * size + y) * size + x]! += share * Math.min(1, Math.sqrt(best))
    }
  }
  return Uint8Array.from(sum, (v) => Math.round(Math.min(1, v) * 255))
}

export interface CloudShapes {
  /** 離雲面多遠，幾種雲形沿 z 接在一起 */
  readonly far: Uint8Array<ArrayBuffer>
  /** 滿天那一層的一塊 */
  readonly sheet: Uint8Array<ArrayBuffer>
  readonly noise: Uint8Array<ArrayBuffer>
}

export function createCloudBaker() {
  const shapes = Array.from({ length: SHAPES }, (_, i) => buildShape(i + 1)), sheet = buildSheet()
  return {
    shapes(): CloudShapes {
      const far = new Uint8Array(NX * NY * NZ * SHAPES)
      shapes.forEach((sdf, k) => { for (let i = 0, o = k * NX * NY * NZ; i < sdf.length; i++) far[o + i] = Math.round((sdf[i]! / BAND * 0.5 + 0.5) * 255) })
      return { far, sheet: Uint8Array.from(sheet, (d) => Math.round((d / BAND * 0.5 + 0.5) * 255)), noise: buildNoise(NOISE) }
    },
    /** 這個太陽方向的受光：兩個通道是太陽、天空各剩多少。`whole` 是滿天那一層的 */
    light(sun: SunDir, whole = false): Uint8Array<ArrayBuffer> {
      if (whole) {
        const out = new Uint8Array(LX * SHEET_NY / 2 * LZ * 2)
        bakeLight(sheet, sun, out, 0, SHEET_NY / 2, true)
        return out
      }
      const out = new Uint8Array(LX * LY * LZ * SHAPES * 2)
      shapes.forEach((sdf, k) => { bakeLight(sdf, sun, out, k * LX * LY * LZ) })
      return out
    },
  }
}
