import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, UnsignedByteType } from 'three'

/**
 * # 葉叢貼圖
 *
 * 橫排五格，各 `LEAF_CELL` 見方：闊葉的一叢、針葉的一枝、椰子的一段羽狀葉、落葉後的一把枯枝、一叢高草。R 是深淺、A 是有沒有
 * 葉子。開場用 CPU 畫，拍遠處那張圖（`floraImpostor.ts`）時也讀它。
 */
export const LEAF_CELL = 256
export const LEAF_CELLS = 5
export const LeafCell = { broad: 0, needle: 1, palm: 2, twig: 3, grass: 4 } as const

/** 可重現的亂數 */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 一片葉子：兩頭尖的橢圓，沿 `(dx, dy)` 長 `len`、寬 `wid`，像素 */
function leaf(d: Uint8Array, x0: number, cx: number, cy: number, dx: number, dy: number, len: number, wid: number, tone: number): void {
  const r = Math.ceil(len / 2) + 1
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(LEAF_CELL - 1, cy + r); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(LEAF_CELL - 1, cx + r); x++) {
      const u = ((x - cx) * dx + (y - cy) * dy) / (len / 2)
      const v = (-(x - cx) * dy + (y - cy) * dx) / (wid / 2)
      const edge = 1 - u * u
      if (edge <= 0 || Math.abs(v) > edge) continue
      const i = (y * LEAF_CELL * LEAF_CELLS + x0 + x) * 4
      const t = Math.max(0, Math.min(255, Math.round(tone * (1 + 0.14 * v) * 255)))
      d[i] = d[i + 1] = d[i + 2] = t
      d[i + 3] = 255
    }
  }
}

let pixels: Uint8Array<ArrayBuffer> | null = null
/** 葉叢貼圖的像素（`LEAF_CELLS × LEAF_CELL` 寬、`LEAF_CELL` 高），第一次要用時才算 */
export function leafPixels(): Uint8Array<ArrayBuffer> {
  if (pixels !== null) return pixels
  const d = new Uint8Array(LEAF_CELL * LEAF_CELL * 4 * LEAF_CELLS)
  // 沒有葉子的地方也給深淺：縮小時混進來的顏色才不會是黑的
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 120
  const mid = LEAF_CELL / 2
  const r = rng(7)
  // 闊葉：往外長的葉子，裡面的先畫、比較暗
  const twigs = Array.from({ length: 26 }, () => [r() * Math.PI * 2, 0.15 + 0.8 * Math.sqrt(r())] as const)
  for (let k = 0; k < 1150; k++) {
    const [ta, tq] = twigs[k % 26]!
    const f = k / 1150, ox = Math.cos(ta) * tq + (r() + r() - 1) * 0.26, oy = Math.sin(ta) * tq + (r() + r() - 1) * 0.26
    const a = Math.atan2(oy, ox), q = Math.min(1, Math.hypot(ox, oy))
    const lump = 1
    const t = a + (r() - 0.5) * 1.6
    leaf(d, 0, mid + Math.cos(a) * q * mid * 0.86 * lump, mid + Math.sin(a) * q * mid * 0.86 * lump,
      Math.cos(t), Math.sin(t), 13 + r() * 8, 7 + r() * 4, 0.12 + 0.42 * f + 0.4 * r())
  }
  // 針葉：枝根在 v = 0、枝尖在 v = 1；兩側小枝斜向枝尖，小枝上一排針
  for (let k = 0; k < 34; k++) {
    const along = k / 34, y = LEAF_CELL * (0.02 + 0.9 * along)
    leaf(d, LEAF_CELL, mid, y, 0, 1, 16, 5, 0.25)
    for (const s of [-1, 1]) {
      const reach = mid * 0.95 * Math.min(1, 0.45 + along * 2) * (1 - along ** 2.2) * (0.75 + 0.25 * r()) + 8
      const a = 0.55 + 0.25 * r(), n = Math.max(3, Math.round(reach / 6))
      for (let j = 0; j < n; j++) {
        const q = (j / n) * reach
        for (const w of [-0.7, 0.7]) {
          leaf(d, LEAF_CELL, mid + s * q * Math.cos(a), y + q * Math.sin(a),
            s * Math.cos(a + w), Math.sin(a + w), 16, 4.5, 0.2 + 0.4 * (q / mid) + 0.35 * r())
        }
      }
    }
  }
  // 椰子葉：葉軸在中間，兩側一片片細長的小葉斜向葉尖。上下接得起來，一片葉用好幾段
  for (let k = -3; k < 22; k++) {
    for (const s of [-1, 1]) {
      const y = (k + 0.5 * r()) * (LEAF_CELL / 20), a = 0.42
      leaf(d, LEAF_CELL * 2, mid + s * mid * 0.47, y + mid * 0.47 * Math.tan(a), s * Math.cos(a), Math.sin(a), mid * 1.04, 11, 0.4 + 0.4 * r())
    }
  }
  for (let y = 0; y < LEAF_CELL; y += 6) leaf(d, LEAF_CELL * 2, mid, y, 0, 1, 18, 9, 0.75)
  // 枯枝：由下緣中央一路分岔
  const twig = (x: number, y: number, a: number, len: number, wid: number, deep: number): void => {
    const X = x + Math.cos(a) * len, Y = y + Math.sin(a) * len
    leaf(d, LEAF_CELL * LeafCell.twig, (x + X) / 2, (y + Y) / 2, Math.cos(a), Math.sin(a), len * 1.35, wid, 0.35 + 0.35 * r())
    if (deep === 0) return
    const n = deep === 5 ? 3 : 2
    for (let i = 0; i < n; i++) twig(X, Y, a + (i - (n - 1) / 2) * 0.62 + (r() - 0.5) * 0.5, len * (0.72 + 0.16 * r()), Math.max(2.6, wid * 0.62), deep - 1)
  }
  twig(mid, 0, Math.PI / 2, 56, 10, 5)
  // 高草：由下緣往上張開的細長葉，尖端彎出去
  for (let k = 0; k < 170; k++) {
    const x0 = mid + (r() + r() - 1) * mid * 0.6, a = Math.PI / 2 - (x0 - mid) / mid * 0.55 + (r() - 0.5) * 0.4
    const h = LEAF_CELL * (0.5 + 0.42 * r()), tone = 0.2 + 0.55 * r()
    leaf(d, LEAF_CELL * LeafCell.grass, x0 + Math.cos(a) * h / 2, Math.sin(a) * h / 2, Math.cos(a), Math.sin(a), h, 6.5, tone)
  }
  pixels = d
  return d
}

let texture: DataTexture | null = null
export function leafTexture(): DataTexture {
  if (texture !== null) return texture
  const t = new DataTexture(leafPixels(), LEAF_CELL * LEAF_CELLS, LEAF_CELL, RGBAFormat, UnsignedByteType)
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  texture = t
  return t
}
