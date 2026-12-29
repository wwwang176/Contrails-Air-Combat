import { Box3, BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Vector3 } from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { LEAF_CELLS, LeafCell, rng } from './floraLeaves'
import type { Season } from './season'

/**
 * # 最近一級的樹
 *
 * 一棵樹是樹幹與枝、幾顆暗色的團（樹冠的裡層）、表面一片片葉叢（照葉叢貼圖挖空的四邊形）。
 *
 * 【一個池三個造型，不多一次繪製】三個造型的頂點數與三角形完全相同，只有位置、法線、葉叢座標不同，
 * 各存一組屬性；頂點著色器由實例位置的雜湊挑一組（`floraDetail.ts`）。所以每種樹的枝、團、葉片
 * 數量是固定的（`BUDGET`），用不到的縮成一點。
 *
 * 【光照用團的法線】葉片的法線由團心與樹冠中心往外，不是葉片自己的 —— 用自己的話每一片一種
 * 亮度，整棵樹會變成雜訊。
 *
 * 【尺寸】縮放 1 時喬木最高 30 m、樹冠半徑不超過 `specs/flora.ts` 的常數。底面在 y = 0。
 */
export const VARIANTS = 3

/** `aLeaf` 的 z：部位 */
export const LeafPart = { trunk: 0, card: 1, core: 2 } as const

export type TreePool = 'broad' | 'cone' | 'bush'
/** 一種樹的主幹段數、枝數、團數、葉片數 */
const BUDGET: Readonly<Record<TreePool, readonly [number, number, number, number]>> = {
  broad: [4, 5, 6, 132],
  cone: [4, 5, 6, 132],
  bush: [0, 0, 4, 64],
}

interface Lump { readonly c: Vector3; readonly r: Vector3 }
const lump = (x: number, y: number, z: number, rx: number, ry: number, rz = rx): Lump =>
  ({ c: new Vector3(x, y, z), r: new Vector3(rx, ry, rz) })

/** 蓋一個造型。先蓋的先佔頂點，`finish` 把沒用完的額度補成縮成一點的面 */
class Builder {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly leaf: number[] = []
  readonly idx: number[] = []
  private tubes = 0
  /** 樹幹的樹皮：0 褐、1 白樺。寫在樹幹頂點的 `aLeaf.y` */
  bark = 0
  private lumps = 0
  private cards = 0
  constructor(private readonly budget: readonly [number, number, number, number], private readonly at: Vector3) {}

  private vert(p: Vector3, n: Vector3, u: number, v: number, part: number): void {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.leaf.push(u, v, part)
  }

  /** 一段漸細的管子，5 邊。主幹 `BUDGET` 段，其餘是枝 */
  tube(a: Vector3, b: Vector3, ra: number, rb: number): void {
    const S = 5, base = this.pos.length / 3
    const d = b.clone().sub(a).normalize()
    const u = Math.abs(d.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
    u.addScaledVector(d, -u.dot(d)).normalize()
    const w = new Vector3().crossVectors(d, u)
    for (let i = 0; i < S; i++) {
      const t = (i / S) * Math.PI * 2
      const n = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(w, Math.sin(t))
      this.vert(a.clone().addScaledVector(n, ra), n, 0, this.bark, LeafPart.trunk)
      this.vert(b.clone().addScaledVector(n, rb), n, 0, this.bark, LeafPart.trunk)
    }
    for (let i = 0; i < S; i++) {
      const p = base + i * 2, q = base + ((i + 1) % S) * 2
      this.idx.push(p, q, q + 1, p, q + 1, p + 1)
    }
    this.tubes++
  }

  core(l: Lump): void {
    const base = this.pos.length / 3
    for (let i = 0; i < ICO.count; i++) {
      const n = new Vector3(ICO.p[i * 3]!, ICO.p[i * 3 + 1]!, ICO.p[i * 3 + 2]!)
      this.vert(n.clone().multiply(l.r).add(l.c), n, 0, 0, LeafPart.core)
    }
    for (const i of ICO.idx) this.idx.push(base + i)
    this.lumps++
  }

  /** 一片葉叢：中心 `p`、半寬向量 `u`、半高向量 `v`、法線 `n`、貼圖的格 */
  card(p: Vector3, u: Vector3, v: Vector3, n: Vector3, cell: number): void {
    const base = this.pos.length / 3
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      this.vert(p.clone().addScaledVector(u, x).addScaledVector(v, y), n,
        (cell + 0.5 + x * 0.49) / LEAF_CELLS, 0.5 + y * 0.49, LeafPart.card)
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    this.cards++
  }

  /** 還沒用的額度補滿。**順序固定**：管子、團、葉片，三個造型的索引才會相同 */
  fillTubes(): void {
    while (this.tubes < this.budget[0] + this.budget[1]) this.tube(this.at, this.at.clone().add(new Vector3(0, 1e-4, 0)), 0, 0)
  }
  fillLumps(): void { while (this.lumps < this.budget[2]) this.core({ c: this.at, r: new Vector3() }) }
  fillCards(): void {
    const o = new Vector3(), n = new Vector3(0, 1, 0)
    while (this.cards < this.budget[3]) this.card(this.at, o, o, n, 0)
  }
  get cardsLeft(): number { return this.budget[3] - this.cards }
}

const ICO = (() => {
  const g = new IcosahedronGeometry(1, 0)
  g.deleteAttribute('normal'); g.deleteAttribute('uv')
  const m = mergeVertices(g)
  const p = Float32Array.from(m.getAttribute('position').array)
  return { p, count: p.length / 3, idx: Array.from(m.getIndex()!.array) }
})()

/** 在幾顆團的表面撒葉片。`size` 是葉叢的邊長；落在別團裡面的重抽 */
function clothe(b: Builder, lumps: readonly Lump[], heart: Vector3, size: number, seed: number): void {
  const r = rng(seed), n = b.cardsLeft
  const area = lumps.map((l) => (l.r.x * l.r.y + l.r.y * l.r.z + l.r.x * l.r.z) / 3)
  const total = area.reduce((a, v) => a + v, 0)
  const p = new Vector3(), d = new Vector3()
  const nth = lumps.map(() => 0)
  for (let k = 0; k < n; k++) {
    let at = ((k + 0.5) / n) * total, i = 0
    while (i < lumps.length - 1 && at > area[i]!) { at -= area[i]!; i++ }
    const l = lumps[i]!
    for (let t = 0; t < 14; t++) {
      // 【每一團各自照黃金角排】純亂數會留下沒葉子的洞，看得到裡層的球
      const q = (nth[i]!++ * 0.618034 + 0.31) % 1
      const y = 1 - 1.8 * q + (r() - 0.5) * 0.12, a = nth[i]! * 2.399963 * 1.7 + r() * 0.5, h = Math.sqrt(Math.max(0, 1 - y * y))
      d.set(Math.cos(a) * h, y, Math.sin(a) * h)
      p.copy(d).multiply(l.r).add(l.c)
      if (!lumps.some((o) => o !== l && Math.hypot((p.x - o.c.x) / o.r.x, (p.y - o.c.y) / o.r.y, (p.z - o.c.z) / o.r.z) < 0.88)) break
    }
    const face = d.clone().add(new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.7)).normalize()
    const v = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5)
    v.addScaledVector(face, -v.dot(face)).normalize()
    const u = new Vector3().crossVectors(v, face)
    const s = (size / 2) * (0.8 + 0.45 * r())
    const out = p.clone().sub(heart).normalize()
    b.card(p.addScaledVector(d, -0.18 * size), u.multiplyScalar(s), v.multiplyScalar(s), d.clone().multiplyScalar(0.65).addScaledVector(out, 0.6).normalize(), LeafCell.broad)
  }
}

/** 落葉的樹冠：一把把枯枝由團裡往外、往上張開 */
function twigs(b: Builder, lumps: readonly Lump[], heart: Vector3, size: number, seed: number): void {
  const r = rng(seed), n = b.cardsLeft
  for (let k = 0; k < n; k++) {
    const l = lumps[k % lumps.length]!, q = (k * 0.618034) % 1, y = 1 - 1.5 * q, a = k * 2.399963 + r(), h = Math.sqrt(Math.max(0, 1 - y * y))
    const d = new Vector3(Math.cos(a) * h, y, Math.sin(a) * h)
    const root = d.clone().multiply(l.r).multiplyScalar(0.25 + 0.2 * r()).add(l.c)
    const v = d.clone().addScaledVector(root.clone().sub(heart).normalize(), 0.5).add(new Vector3(0, 0.45, 0)).normalize()
    const u = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5)
    u.addScaledVector(v, -u.dot(v)).normalize()
    // 枝尖剛好到團的表面
    const s = Math.min(size, (l.r.x + l.r.y + l.r.z) / 3 * 0.95) / 2
    b.card(root.addScaledVector(v, s), u.multiplyScalar(s), v.clone().multiplyScalar(s), v.multiplyScalar(0.8).add(new Vector3(0, 0.3, 0)).normalize(), LeafCell.twig)
  }
}

/** 一叢叢立著的高草，`height` m 高、散在半徑 `wide` 裡 */
function tufts(b: Builder, height: number, wide: number, seed: number): void {
  const r = rng(seed), n = b.cardsLeft
  b.fillLumps()
  for (let k = 0; k < n; k++) {
    const q = Math.sqrt((k + 0.5) / n) * wide, a = k * 2.399963, t = r() * Math.PI
    const h = (height / 2) * (0.65 + 0.5 * r()) * (1 - 0.35 * (q / wide))
    const up = new Vector3(Math.cos(a) * 0.22 * (q / wide), 1, Math.sin(a) * 0.22 * (q / wide)).normalize()
    b.card(new Vector3(Math.cos(a) * q, 0, Math.sin(a) * q).addScaledVector(up, h), new Vector3(Math.cos(t), 0, Math.sin(t)).multiplyScalar(h * 0.95), up.clone().multiplyScalar(h),
      new Vector3(Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35).normalize(), LeafCell.grass)
  }
}

/** 主幹長到 `top`，`fork` 以上才分枝，枝由主幹斜著伸進各團 */
function broadleaf(
  b: Builder, top: number, fork: number, girth: number, lean: number, lumps: readonly Lump[], size: number, seed: number, bare = false,
): void {
  const on = (y: number): Vector3 => { const t = y / top; return new Vector3(lean * t * t, y, lean * 0.4 * t * t) }
  const thick = (y: number): number => girth * (1 - 0.8 * (y / top)) * (y === 0 ? 1.3 : 1)
  for (let i = 0; i < 4; i++) b.tube(on((top * i) / 4), on((top * (i + 1)) / 4), thick((top * i) / 4), thick((top * (i + 1)) / 4))
  for (const l of lumps.slice(0, 5)) {
    const y = Math.max(fork, Math.min(top * 0.9, l.c.y - 5.5))
    b.tube(on(y), l.c, thick(y) * 0.62, 0.16)
  }
  b.fillTubes()
  // 落葉的樹沒有裡層：看得穿
  if (!bare) for (const l of lumps) b.core({ c: l.c, r: l.r.clone().multiplyScalar(0.74) })
  b.fillLumps()
  const heart = lumps.reduce((s, l) => s.add(l.c), new Vector3()).divideScalar(lumps.length)
  heart.y -= 2
  if (bare) twigs(b, lumps, heart, size, seed)
  else clothe(b, lumps, heart, size, seed)
}

/** 雲杉：一輪輪往外垂的枝。`base` 是最低一輪的高度、`wide` 最低一輪的枝長 */
function spruce(b: Builder, height: number, base: number, wide: number, seed: number): void {
  const r = rng(seed)
  for (let i = 0; i < 4; i++) b.tube(new Vector3(0, (height * i) / 4.15, 0), new Vector3(0, (height * (i + 1)) / 4.15, 0), 0.62 - 0.15 * i, 0.47 - 0.15 * i)
  b.fillTubes()
  for (let i = 0; i < 5; i++) {
    const t = ((i + 0.35) / 5) * 0.84
    b.core(lump(0, base + (height - base) * t, 0, wide * 0.5 * (1 - t) ** 1.2, (height - base) * 0.14))
  }
  b.fillLumps()
  const n = b.cardsLeft
  let ring = 0, used = 0
  for (let k = 0; k < n; k++) {
    // 越往上一輪的枝越少
    const t = 1 - Math.sqrt(1 - ((k + 0.5) / n) * 0.9995)
    const len = (wide * (1 - t) ** 0.85 + 0.9) * (0.8 + 0.35 * r())
    const a = (used++) * 2.399963 + ring * 0.3 + r() * 0.3
    const y = base + (height - base) * t + (r() - 0.5) * 0.9
    const droop = 0.42 - 0.5 * t - 0.9 * t ** 6 + (r() - 0.5) * 0.3
    const dir = new Vector3(Math.cos(a) * Math.cos(droop), -Math.sin(droop), Math.sin(a) * Math.cos(droop))
    const side = new Vector3(-Math.sin(a), 0, Math.cos(a)), up = new Vector3().crossVectors(dir, side).negate()
    if (up.y < 0) up.negate()
    // 枝面往一側斜一點：平視時才看得到面，不是一條線
    const roll = (r() - 0.5) * 1.7
    side.multiplyScalar(Math.cos(roll)).addScaledVector(up, Math.sin(roll))
    const out = new Vector3(Math.cos(a) * 0.85, 0.5 + 0.3 * t, Math.sin(a) * 0.85).normalize()
    b.card(new Vector3(0, y, 0).addScaledVector(dir, len / 2), side.multiplyScalar(Math.min(1.9, len * 0.36)), dir.multiplyScalar(len / 2), out, LeafCell.needle)
    if (used % 12 === 0) ring++
  }
}

/** 椰子樹：彎的主幹、一圈往下彎的羽狀葉 */
function palm(b: Builder, height: number, lean: number, reach: number, seed: number): void {
  const r = rng(seed)
  const at = (t: number): Vector3 => new Vector3(lean * t * t, height * t, lean * 0.35 * t)
  for (let i = 0; i < 4; i++) b.tube(at(i / 4), at((i + 1) / 4), i === 0 ? 0.62 : 0.42 - 0.04 * i, 0.38 - 0.04 * i)
  b.fillTubes()
  const c = at(1)
  for (let i = 0; i < 3; i++) b.core(lump(c.x + Math.cos(i * 2.1) * 0.5, c.y - 0.5, c.z + Math.sin(i * 2.1) * 0.5, 0.5, 0.55))
  b.fillLumps()
  fronds(b, c, reach, 2.1, 1.15, -1.5, r)
}

/** 一圈羽狀葉，由 `c` 長出來；`rise` 是最新一片的仰角，`fall` 是最老一片再低多少 */
function fronds(b: Builder, c: Vector3, reach: number, wide: number, rise: number, fall: number, r: () => number): void {
  const SEG = 4, n = Math.floor(b.cardsLeft / (SEG * 2))
  for (let f = 0; f < n; f++) {
    const a = f * 2.399963 + r() * 0.3
    // 新葉往上、老葉往下垂
    let pitch = rise + fall * (f / n) + (r() - 0.5) * 0.2
    const len = reach * (0.85 + 0.25 * r()), side = new Vector3(-Math.sin(a), 0, Math.cos(a))
    const p = c.clone()
    for (let s = 0; s < SEG; s++) {
      const dir = new Vector3(Math.cos(a) * Math.cos(pitch), Math.sin(pitch), Math.sin(a) * Math.cos(pitch))
      const up = new Vector3().crossVectors(side, dir)
      if (up.y < 0) up.negate()
      const w = wide * [0.8, 1, 0.85, 0.45][s]!
      // 兩半各一片，中間高、兩側垂
      for (const k of [-1, 1]) {
        const fold = side.clone().multiplyScalar(k * 0.9).addScaledVector(up, -0.42)
        const q = p.clone().addScaledVector(dir, len / SEG / 2)
        const base = b.pos.length / 3
        b.card(q.addScaledVector(fold, w / 2), fold.clone().multiplyScalar((w / 2) * k), dir.clone().multiplyScalar((len / SEG) * 0.52),
          up.clone().multiplyScalar(0.8).addScaledVector(fold, 0.35).addScaledVector(dir, 0.2).normalize(), LeafCell.palm)
        // 一半只用貼圖的那一側：葉軸接在中線上
        for (let i = 0; i < 4; i++) {
          const x = (i === 0 || i === 3 ? 0 : 1) + (k > 0 ? 1 : 0)
          b.leaf[(base + i) * 3] = (LeafCell.palm + 0.01 + x * 0.49) / LEAF_CELLS
        }
      }
      p.addScaledVector(dir, len / SEG)
      pitch -= 0.42 + 0.1 * s
    }
  }
}

const heart = (y: number): Vector3 => new Vector3(0, y, 0)

type Shape = (b: Builder) => void
const OAK: Shape = (b) => { broadleaf(b, 21, 8.5, 1.05, 0.5, [
  lump(0.5, 23, 0, 5.8, 5.6), lump(5, 18, 1.5, 4.6, 4.2), lump(-4.8, 18.6, 2.4, 4.8, 4.4),
  lump(-1.6, 17, -5, 4.8, 4), lump(2.6, 16, 4.8, 4.4, 3.8), lump(4, 22, -3, 4.2, 4),
], 4.8, 11) }
const ELM: Shape = (b) => { broadleaf(b, 24, 6, 0.75, 0, [
  lump(2.3, 12.2, -0.7, 3.6, 4.2, 3.8), lump(-2.3, 15.3, -2, 3.9, 4.6, 3.8), lump(0.4, 17.3, 2.4, 3.8, 4.6, 3.9),
  lump(0.9, 21.9, -1.4, 3.7, 4.5), lump(-0.3, 26.2, 0.3, 3, 3.8, 2.9),
], 4.2, 23) }
const SPREAD: Shape = (b) => { broadleaf(b, 19, 5.5, 1.1, 0, [
  lump(4.8, 15.5, -0.8, 5, 3.7, 4.8), lump(-0.6, 16.8, -3.9, 4.6, 3.6, 4.4), lump(-4, 17.1, 1.1, 3.9, 3.2, 4),
  lump(1.1, 15.1, 4.2, 4.2, 3.4, 4.3), lump(0.9, 19.9, -0.1, 5.1, 4.1),
], 4.7, 37) }
const PINE: Shape = (b) => { broadleaf(b, 27, 13, 0.75, 0.2, [
  lump(3.1, 17.5, -1, 3.5, 1.9), lump(-2.9, 19.7, -1.1, 3.8, 2.1, 3.7), lump(1.1, 21.6, 2.4, 3.7, 2.3, 3.6),
  lump(0.9, 24.8, -1.6, 3.7, 2.4, 3.6), lump(-0.6, 27.3, 0.3, 3.1, 2.7, 3),
], 3.5, 51) }
const bush = (l: readonly Lump[], seed: number): Shape => (b) => {
  for (const q of l) b.core({ c: q.c, r: q.r.clone().multiplyScalar(0.76) })
  b.fillLumps()
  clothe(b, l, heart(1.5), 2.9, seed)
}
const BUSHES: readonly Shape[] = [
  bush([lump(-1.2, 4, 0, 3.6, 3.6), lump(2.8, 2.8, 1, 2.8, 2.7), lump(0.4, 2.6, -3, 2.7, 2.5), lump(-2, 2.4, 3, 2.6, 2.4)], 61),
  bush([lump(0, 3.4, 0, 3, 3.6), lump(3.4, 2.2, -0.8, 2.3, 2.1), lump(-3.4, 2.4, 0.6, 2.4, 2.3), lump(0.6, 2, 2.8, 2.4, 2)], 67),
  bush([lump(0.4, 4.6, 0.2, 2.7, 3.2), lump(-1.6, 2.6, 1.4, 2.7, 2.6), lump(1.8, 2.4, -1.6, 2.7, 2.4), lump(1.2, 2, 2.4, 2.2, 2)], 71),
]
const SPRUCE: Shape = (b) => { spruce(b, 30, 4.5, 6.6, 81) }
const SLIM: Shape = (b) => { spruce(b, 28, 3, 4.7, 83) }
const PALM: Shape = (b) => { palm(b, 19, 2.6, 8.2, 91) }
const PALM_LOW: Shape = (b) => { palm(b, 14, -4, 7.6, 93) }
/** 白楊：枝貼著主幹往上長，一根細高的柱子 */
const POPLAR_LUMPS = [
  lump(0.2, 26, 0, 2, 4), lump(0.3, 21, 0.4, 2.7, 4.6), lump(-0.4, 16, -0.3, 3, 4.8), lump(0.2, 11, 0.3, 2.9, 4.6), lump(0, 6.6, 0, 2.3, 3.4),
]
const POPLAR: Shape = (b) => { broadleaf(b, 27, 3, 0.7, 0, POPLAR_LUMPS, 3.3, 101) }
const RAIN_TREE: Shape = (b) => { broadleaf(b, 24, 14, 1.1, 0.8, [
  lump(0.5, 26, 0, 5.4, 3.4), lump(5.4, 23, 1.2, 4.4, 2.8), lump(-5, 22.6, 2, 4.8, 2.9),
  lump(-1.5, 22, -5.2, 4.7, 2.8), lump(2.4, 21.4, 5, 4.6, 2.7),
], 4.6, 103) }
const bareOf = (top: number, fork: number, girth: number, l: readonly Lump[], seed: number, bark = 0): Shape => (b) => {
  b.bark = bark
  broadleaf(b, top, fork, girth, 0, l, 6.4, seed, true)
}
const BARE_ELM = bareOf(26, 6, 0.75, [
  lump(2.3, 13, -0.7, 3.8, 4.4), lump(-2.5, 15.6, -2, 4, 4.7), lump(0.6, 17.6, 2.6, 4, 4.7), lump(0.9, 22, -1.4, 3.8, 4.5), lump(-0.3, 25.8, 0.3, 3.2, 4),
], 107)
const BARE_SPREAD = bareOf(18, 5.5, 1.05, [
  lump(4.8, 16, -0.8, 5, 4.6), lump(-0.6, 17, -4.2, 4.8, 4.5), lump(-4.4, 17.4, 1.1, 4.6, 4.4), lump(1.1, 15.8, 4.6, 4.6, 4.4), lump(0.9, 20.4, -0.1, 5, 4.4),
], 109)
const BIRCH = bareOf(27, 8, 0.5, [
  lump(1.7, 14.6, 0.8, 2.9, 4), lump(-1.8, 17, -0.9, 3, 4.2), lump(0.6, 20, -1.6, 2.9, 4.2), lump(-0.3, 22.6, 1.5, 2.8, 4), lump(0.1, 26, 0, 2.3, 3.8),
], 113, 1)
const BARE_BUSH: Shape = (b) => {
  b.fillLumps()
  twigs(b, [lump(-1.4, 1.6, 0, 3.4, 4.4), lump(2.4, 1.2, 1, 3, 3.6), lump(0.4, 1, -2.4, 3, 3.4), lump(-0.4, 1, 2.6, 3, 3.2)], heart(-1), 4.4, 127)
}
const TALL_GRASS: Shape = (b) => { tufts(b, 4.6, 4.6, 131) }
const LOW_PALM: Shape = (b) => {
  b.fillLumps()
  fronds(b, new Vector3(0, 0.3, 0), 6.2, 1.9, 1.45, -0.75, rng(137))
}
const [BUSH_A, BUSH_B, BUSH_C] = BUSHES as readonly [Shape, Shape, Shape]

/**
 * 各氣候各池的三個造型，一株抽到哪一個的機會相同；重複列就是多種一點。
 *
 * - `summer`：西歐與德國東部的夏天。平原的針葉林以松樹為主
 * - `autumn`：同一帶的十一月到一月。闊葉落光，只有橡樹留著枯葉
 * - `heath`：比利時坎彭的冬天。沙地上的松林，夾著白樺與橡樹
 * - `steppe`：烏克蘭的夏天。以橡樹為主，夾著細高的白楊，田邊有高草
 * - `snow`：勒熱夫的冬天。白樺與雲杉，雪裡露出枯草
 * - `tropic`：所羅門與菲律賓。群島的林子整片在針葉那一池、雷伊泰整片在闊葉那一池，所以兩池都有椰子
 */
const SHAPES = {
  summer: { broad: [OAK, ELM, SPREAD], cone: [PINE, SPRUCE, PINE], bush: [BUSH_A, BUSH_B, BUSH_C] },
  autumn: { broad: [BARE_ELM, OAK, BARE_SPREAD], cone: [PINE, SPRUCE, SLIM], bush: [BUSH_A, BARE_BUSH, BUSH_C] },
  heath: { broad: [BIRCH, OAK, BARE_SPREAD], cone: [PINE, PINE, PINE], bush: [BARE_BUSH, TALL_GRASS, BUSH_C] },
  steppe: { broad: [OAK, POPLAR, SPREAD], cone: [PINE, PINE, SPRUCE], bush: [BUSH_A, TALL_GRASS, BUSH_C] },
  snow: { broad: [BIRCH, BARE_SPREAD, BIRCH], cone: [SPRUCE, SLIM, SPRUCE], bush: [BUSH_A, BARE_BUSH, TALL_GRASS] },
  tropic: { broad: [RAIN_TREE, PALM, SPREAD], cone: [PALM, RAIN_TREE, PALM_LOW], bush: [LOW_PALM, BUSH_B, TALL_GRASS] },
} satisfies Record<string, Readonly<Record<TreePool, readonly Shape[]>>>
export type Climate = keyof typeof SHAPES

/** 沒有另外指定時，季節對到哪一種氣候 */
export const SEASON_CLIMATE: Readonly<Record<Season, Climate>> = { summer: 'summer', lateAutumn: 'autumn', winterSteppe: 'snow' }

/**
 * 一種樹最近一級的池幾何。第 0 個造型是 `position`、`normal`、`aLeaf`，第 1、2 個是同名加
 * `1`、`2`。`color` 是樹幹或樹冠的顏色
 */
export function treeGeometry(pool: TreePool, climate: Climate, trunkHex: number, crownHex: number): BufferGeometry {
  const at = heart(pool === 'bush' ? 2 : 12)
  const built = SHAPES[climate][pool].map((shape) => {
    const b = new Builder(BUDGET[pool], at)
    shape(b)
    b.fillCards()
    return b
  })
  const geo = new BufferGeometry()
  built.forEach((b, i) => {
    if (b.pos.length !== built[0]!.pos.length || b.idx.length !== built[0]!.idx.length) throw new Error(`${pool} 的造型 ${i} 頂點數不同`)
    const s = i === 0 ? '' : String(i)
    geo.setAttribute(`position${s}`, new BufferAttribute(new Float32Array(b.pos), 3))
    geo.setAttribute(`normal${s}`, new BufferAttribute(new Float32Array(b.nor), 3))
    geo.setAttribute(`aLeaf${s}`, new BufferAttribute(new Float32Array(b.leaf), 3))
  })
  const n = built[0]!.pos.length / 3
  const col = new Float32Array(n * 3), t = new Color(trunkHex), c = new Color(crownHex)
  for (let i = 0; i < n; i++) (built[0]!.leaf[i * 3 + 2] === LeafPart.trunk ? t : c).toArray(col, i * 3)
  geo.setAttribute('color', new BufferAttribute(col, 3))
  geo.setIndex(built[0]!.idx)
  // 剔除的盒子讀這個。three 自己算的話只看第一個造型，比它高的造型會在畫面邊緣整格消失
  const box = new Box3(), one = new Box3()
  for (let s = 0; s < VARIANTS; s++) box.union(one.setFromBufferAttribute(geo.getAttribute(`position${s === 0 ? '' : s}`) as BufferAttribute))
  geo.boundingBox = box
  geo.computeBoundingSphere()
  return geo
}
