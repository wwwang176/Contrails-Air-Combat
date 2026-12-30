import { hash01 } from '../core/hash'

/**
 * 立體煙的資料：下載、解壓縮、接成顯示卡要的樣子。**在背景執行緒跑**（`smokeVolume.worker.ts`）——
 * 逐格掃過幾千萬格，放在主執行緒會讓畫面停住半秒。
 */
export interface VolumeMeta { frames: number; columns: number; density: number; light: number; radius: number[]; centre?: number[]
  /** 只有煙柱有：高的方向幾格、循環幾秒、整柱多高、底部半寬、頂端再加多寬、格子往底部擠多少、寬度隨高度的次方 */
  tall?: number; loop?: number; height?: number; base?: number; flare?: number; bend?: number; power?: number }

/** 五種資料。前四種是方盒，疊成一張；最後一種是瘦高的煙柱 */
export const VOLUME_NAMES = ['dirt', 'fire', 'water', 'puff', 'plume'] as const
export const CUBES = 4
export const NOISE_SIZE = 32

/** 每一份都是可以直接上傳的位元組；`filled` 是逐塊的濃度與離煙多遠 */
export interface VolumeData {
  readonly metas: readonly VolumeMeta[]
  readonly density: Uint8Array; readonly light: Uint8Array; readonly filled: Uint8Array
  readonly tallDensity: Uint8Array; readonly tallLight: Uint8Array; readonly tallFilled: Uint8Array
  readonly noise: Uint8Array
  /** 方盒的每一格時間，煙真正佔的範圍（`boundsOf`），照種類接起來 */
  readonly bounds: Float32Array
}

async function load(url: string): Promise<Uint8Array> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url} ${r.status}`)
  return new Uint8Array(await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

/** 可無縫重複的立體雜訊：rgb 用來把取樣點推歪、a 用來把邊緣咬碎 */
export function noiseBytes(): Uint8Array {
  const N = NOISE_SIZE, data = new Uint8Array(N ** 3 * 4)
  const lattice = (n: number, seed: number) => {
    const g = Array.from({ length: n ** 3 }, (_, i) => hash01(i * 7 + seed * 7919))
    return (x: number, y: number, z: number): number => {
      const c = [x, y, z].map((v) => { const f = v * n / N, i = Math.floor(f), t = f - i; return [i, t * t * (3 - 2 * t)] as const })
      let sum = 0
      for (let k = 0; k < 8; k++) {
        const i = c.map(([b], a) => (b + (k >> a & 1)) % n), w = c.reduce((m, [, t], a) => m * (k >> a & 1 ? t : 1 - t), 1)
        sum += w * g[(i[2]! * n + i[1]!) * n + i[0]!]!
      }
      return sum
    }
  }
  const push = [1, 2, 3].map((s) => [lattice(8, s), lattice(16, s + 10)] as const), bite = [lattice(8, 21), lattice(16, 22), lattice(32, 23)]
  for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o += 4) {
    push.forEach(([a, b], k) => { data[o + k] = 255 * (0.62 * a(x, y, z) + 0.38 * b(x, y, z)) })
    data[o + 3] = 255 * (0.5 * bite[0]!(x, y, z) + 0.3 * bite[1]!(x, y, z) + 0.2 * bite[2]!(x, y, z))
  }
  return data
}

/** 第二個通道：離最近一塊有煙的有幾塊遠（三個方向取大的），空的地方才能一步跨過去 */
function away(top: Uint8Array, out: Uint8Array, w: number, h: number, B: number, U: number): void {
  const FAR = 12, d = new Uint8Array(top.length).map((_, i) => top[i]! > 3 ? 0 : FAR)
  // 三個方向各掃一次；x、y 不可以跨到別的時間格
  const sweep = (step: number, size: number, starts: (visit: (i: number) => void) => void): void => {
    const line = new Uint8Array(size)
    starts((first) => {
      for (let i = 0; i < size; i++) {
        let v = FAR
        for (let j = Math.max(0, i - FAR); j <= Math.min(size - 1, i + FAR); j++) v = Math.min(v, Math.max(Math.abs(i - j), d[first + j * step]!))
        line[i] = v
      }
      for (let i = 0; i < size; i++) d[first + i * step] = line[i]!
    })
  }
  sweep(1, B, (go) => { for (let i = 0; i < top.length; i += B) go(i) })
  sweep(w, U, (go) => { for (let z = 0; z < B; z++) for (let y = 0; y < h; y += U) for (let x = 0; x < w; x++) go((z * h + y) * w + x) })
  sweep(w * h, B, (go) => { for (let i = 0; i < w * h; i++) go(i) })
  for (let i = 0; i < d.length; i++) out[i * 2 + 1] = d[i]!
}

/** 每 4 格一塊，記那一塊與四周鄰塊裡最濃的煙。取樣點會被雜訊推歪，所以要把鄰塊也算進來 */
function filled(data: Uint8Array, meta: VolumeMeta): Uint8Array {
  const V = meta.density, B = V / 4, U = (meta.tall ?? V) / 4, W = V * meta.columns, H = U * 4 * meta.frames / meta.columns
  const w = B * meta.columns, h = U * meta.frames / meta.columns
  const top = new Uint8Array(w * h * B), out = new Uint8Array(top.length * 2)
  for (let z = 0, o = 0; z < V; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++, o += 2) {
    const i = ((z >> 2) * h + (y >> 2)) * w + (x >> 2), v = Math.max(data[o]!, data[o + 1]!)
    if (v > top[i]!) top[i] = v
  }
  for (let z = 0; z < B; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0
    for (let c = Math.max(0, z - 1); c <= Math.min(B - 1, z + 1); c++) for (let b = y - 1; b <= y + 1; b++) for (let a = x - 1; a <= x + 1; a++) {
      // 鄰塊不可以跨到別的時間格
      if (b < 0 || a < 0 || Math.floor(b / U) !== Math.floor(y / U) || Math.floor(a / B) !== Math.floor(x / B)) continue
      v = Math.max(v, top[(c * h + b) * w + a]!)
    }
    out[((z * h + y) * w + x) * 2] = v
  }
  away(top, out, w, h, B, U)
  return out
}

/** 沿 y 疊起來。資料的順序是 z、y、x，所以要一片一片接 */
export function joinCubes(parts: readonly Uint8Array[], depth: number): Uint8Array {
  const slab = parts[0]!.length / depth, out = new Uint8Array(parts[0]!.length * parts.length)
  for (let z = 0; z < depth; z++) for (let k = 0; k < parts.length; k++) out.set(parts[k]!.subarray(z * slab, (z + 1) * slab), (z * parts.length + k) * slab)
  return out
}

/** 比這更淡的格子算沒有煙：著色器的雜訊會把它咬掉 */
const EMPTY = 10
/** `boundsOf` 每一格時間幾個數字 */
export const BOUND = 7

/** 每一格時間裡有煙的範圍，盒子邊長的幾分之幾：最小的 x、y、z，最大的 x、y、z，
 *  以及從這個範圍的中心到最遠的煙多遠（煙是圓的，方的範圍角落還是空的）。x、z 以盒子中心為 0，y 以底面為 0。
 *  整格都是空的就回最小大於最大。盒子裡多半是空的，視線只走這個範圍，成本才不會花在空的地方 */
export function boundsOf(data: Uint8Array, meta: VolumeMeta): Float32Array {
  const V = meta.density, W = V * meta.columns, H = V * meta.frames / meta.columns, out = new Float32Array(meta.frames * BOUND)
  for (let f = 0; f < meta.frames; f++) out.fill(Infinity, f * BOUND, f * BOUND + 3).fill(-Infinity, f * BOUND + 3, f * BOUND + 6)
  for (const far of [false, true]) for (let z = 0, o = 0; z < V; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++, o += 2) {
    if (data[o]! <= EMPTY && data[o + 1]! <= EMPTY) continue
    const i = (Math.floor(y / V) * meta.columns + Math.floor(x / V)) * BOUND, a = (x % V) / V - 0.5, b = (y % V) / V, c = z / V - 0.5, one = 1 / V
    if (far) {
      const h = one / 2, r = Math.hypot(a + h - (out[i]! + out[i + 3]!) / 2, b + h - (out[i + 1]! + out[i + 4]!) / 2, c + h - (out[i + 2]! + out[i + 5]!) / 2) + one * 0.87
      if (r > out[i + 6]!) out[i + 6] = r
      continue
    }
    if (a < out[i]!) out[i] = a
    if (b < out[i + 1]!) out[i + 1] = b
    if (c < out[i + 2]!) out[i + 2] = c
    if (a + one > out[i + 3]!) out[i + 3] = a + one
    if (b + one > out[i + 4]!) out[i + 4] = b + one
    if (c + one > out[i + 5]!) out[i + 5] = c + one
  }
  return out
}

export async function prepareVolumeData(folder: string): Promise<VolumeData> {
  const [metas, density, light] = await Promise.all([
    Promise.all(VOLUME_NAMES.map((k) => fetch(`${folder}/${k}-volume.json`).then((r) => r.json() as Promise<VolumeMeta>))),
    Promise.all(VOLUME_NAMES.map((k) => load(`${folder}/${k}-density.bin`))),
    Promise.all(VOLUME_NAMES.map((k) => load(`${folder}/${k}-light.bin`))),
  ])
  const one = metas[0]!, joined = joinCubes(density.slice(0, CUBES), one.density)
  return {
    metas, density: joined, light: joinCubes(light.slice(0, CUBES), one.light),
    filled: filled(joined, { ...one, frames: one.frames * CUBES }),
    tallDensity: density[CUBES]!, tallLight: light[CUBES]!, tallFilled: filled(density[CUBES]!, metas[CUBES]!),
    noise: noiseBytes(), bounds: boundsOf(joined, { ...one, frames: one.frames * CUBES }),
  }
}
