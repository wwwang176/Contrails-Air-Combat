import { BufferAttribute, BufferGeometry, Matrix4, Ray, Triangle, Vector3, type Mesh, type Object3D } from 'three'

/**
 * # 座艙玻璃的網格
 *
 * 拿外觀模型的玻璃，留下從眼睛看得到的朝內那幾片，切細，每個頂點記下離窗框多遠（積垢照它畫）。
 *
 * 頂點資料：
 * - `rim`：離最近的框邊多遠（m）、貼著下方角落的程度、貼著下緣的程度（後兩項 0…1）
 * - `uv`、`along`：貼圖位置（m）與貼圖橫軸在機體座標的方向
 * - `curved`：把玻璃當成平滑曲面時，從眼睛看過去同一個方向上的那一點。水痕照它走，跨過折線才不會折
 *
 * 【離框邊多遠要算好幾秒】所以算好存在 `public/cockpit/<id>_glass.bin`，開頭四個位元組是模型、眼睛
 * 與下面常數的校驗碼。對不上就當場重算：畫面一樣，只是那一次載入久很多。模型或常數改了，跑
 * `BAKE_GLASS=1 npx vitest run test/unit/cockpit-glass.test.ts` 重新存檔。
 */
export interface GlassParts {
  /** 外觀模型的玻璃 */
  readonly glass: readonly Mesh[]
  /** 藏起來不畫的外觀窗框。它比內裝的寬，藏起來之後玻璃搆不到內裝的窗框，要拿來補 */
  readonly hidden: readonly Mesh[]
  /** 機身蒙皮：有些機種的窗柱與窗下緣是蒙皮做的，跟內裝的窗框錯開幾公分，也要補 */
  readonly skin: readonly Mesh[]
  /** 從座艙裡看，玻璃的邊：窗框與側壁上緣 */
  readonly frames: readonly Mesh[]
  /** 存檔的內容；null = 沒有 */
  readonly saved: Uint8Array | null
}

export interface GlassGeometry {
  readonly geometry: BufferGeometry
  /** 可以原樣存成 `<id>_glass.bin` 的內容 */
  readonly baked: Uint8Array
  /** 用上了存檔（沒有重算） */
  readonly fromSaved: boolean
}

/** 演算法改了、存檔不能再用時加一 */
const VERSION = 6
/** 玻璃切到多細，m。太粗積垢會糊成一片 */
const CELL = 0.0125
/** 離眼睛這麼遠以內的玻璃才做，m */
const REACH = 3
/** 只補玻璃旁邊這麼遠，m；再過去都在側壁後面 */
const NEARBY = 0.3
/** 離框比這個遠就當成沒有框，m */
const FAR = 0.1
/** 刮痕照多彎的曲面畫：0 = 原本的平面 */
const BULGE = 0.75
/** 水痕照多彎的曲面走。0.5 時相鄰兩片正好接成同一個圓弧，再多交界會往回凹 */
const ROUND = 0.5
/** 折角小於這個就當成同一個曲面，與機身的平滑門檻相同 */
const CREASE = Math.cos(50 * Math.PI / 180)

type Tri = readonly [Vector3, Vector3, Vector3]
type Weights = readonly [number, number, number]

/** 一片三角形攤平後：`p` 落在 (u, v)，`t`、`b` 是貼圖兩軸在機體座標的方向 */
interface Flat { p: Vector3; u: number; v: number; t: Vector3; b: Vector3 }
interface Rim { near: number; corner: number; low: number }

/** 同一個點的編號，精度 1 mm */
const keyOf = (v: Vector3): string => `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)},${Math.round(v.z * 1000)}`
const triangle = ([a, b, c]: Tri): Triangle => new Triangle(a, b, c)

/**
 * 把玻璃像紙盒一樣攤平，刮痕跨過轉角才接得起來。攤不平的地方一定要剪開：先接看得見的長邊，
 * 剪開的就落在窗框底下。
 */
function unfold(panes: readonly Tri[], distance: (v: Vector3) => number): Flat[] {
  const byEdge = new Map<string, { tri: number; a: Vector3; b: Vector3 }[]>()
  panes.forEach((t, tri) => {
    for (let i = 0; i < 3; i++) {
      const a = t[i]!, b = t[(i + 1) % 3]!
      const key = [keyOf(a), keyOf(b)].sort().join('|')
      const list = byEdge.get(key)
      if (list === undefined) byEdge.set(key, [{ tri, a, b }])
      else list.push({ tri, a, b })
    }
  })
  const links = [...byEdge.values()].filter((e) => e.length === 2).map(([x, y]) => {
    let shown = 0
    for (let i = 0; i < 9; i++) if (distance(x!.a.clone().lerp(x!.b, (i + 0.5) / 9)) > 0.012) shown++
    return { i: x!.tri, j: y!.tri, a: x!.a, b: x!.b, weight: shown / 9 * x!.a.distanceTo(x!.b) }
  }).sort((x, y) => y.weight - x.weight)
  const flat: (Flat | undefined)[] = panes.map(() => undefined)
  const normal = panes.map((t) => triangle(t).getNormal(new Vector3()))
  for (let seed = 0; seed < panes.length; seed++) {
    if (flat[seed] !== undefined) continue
    const [a, b] = panes[seed]!
    const t = b.clone().sub(a).normalize()
    flat[seed] = { p: a, u: a.x + a.z, v: a.y - a.z, t, b: normal[seed]!.clone().cross(t) }
    for (;;) {
      const link = links.find((e) => (flat[e.i] === undefined) !== (flat[e.j] === undefined))
      if (link === undefined) break
      const [from, to] = flat[link.i] !== undefined ? [link.i, link.j] : [link.j, link.i]
      const f = flat[from]!, n = normal[to]!
      const e = link.b.clone().sub(link.a).normalize()
      const c = e.dot(f.t), s = e.dot(f.b), across = n.clone().cross(e)
      const d = link.a.clone().sub(f.p)
      const u = f.u + d.dot(f.t), v = f.v + d.dot(f.b)
      const along = e.multiplyScalar(c).addScaledVector(across, -s)
      flat[to] = { p: link.a, u, v, t: along, b: n.clone().cross(along) }
    }
  }
  return flat as Flat[]
}

/**
 * 查一個點離框邊多遠。內裝的窗框比玻璃靠近眼睛，擋住的範圍要從眼睛看過去才知道：把框投到以眼睛為
 * 中心的單位球上，在球面上量距離，再乘回玻璃的遠近。
 */
function rimFrom(bars: readonly Tri[], eye: Vector3): (v: Vector3) => Rim {
  const list: { t: Triangle; c: Vector3; r: number }[] = []
  const add = (a: Vector3, b: Vector3, c: Vector3): void => {
    // 太大的三角形投到球面上會陷下去，切到夠小
    const ab = a.angleTo(b), bc = b.angleTo(c), ca = c.angleTo(a), widest = Math.max(ab, bc, ca)
    if (widest > 0.15) {
      const [p, q, o] = widest === ab ? [a, b, c] : widest === bc ? [b, c, a] : [c, a, b]
      const half = p.clone().add(q).multiplyScalar(0.5)
      add(p, half, o); add(half, q, o)
      return
    }
    const t = new Triangle(a.clone().normalize(), b.clone().normalize(), c.clone().normalize())
    const o = t.getMidpoint(new Vector3())
    list.push({ t, c: o, r: Math.max(o.distanceTo(t.a), o.distanceTo(t.b), o.distanceTo(t.c)) })
  }
  for (const [a, b, c] of bars) add(a.clone().sub(eye), b.clone().sub(eye), c.clone().sub(eye))
  const u = new Vector3(), p = new Vector3(), mid = new Vector3()
  // 照方向與搜尋範圍分格，每一格只留搆得到的框；0.87 是格子對角線的一半
  const GRID = 24
  const cells = new Map<number, typeof list>()
  const nearby = (max: number): typeof list => {
    const x = Math.round(u.x * GRID), y = Math.round(u.y * GRID), z = Math.round(u.z * GRID), q = Math.ceil(max * 25)
    const key = ((q * 64 + x + 32) * 64 + y + 32) * 64 + z + 32
    let found = cells.get(key)
    if (found === undefined) {
      mid.set(x, y, z).divideScalar(GRID)
      const reach = 0.87 / GRID + q / 25
      found = list.filter((e) => mid.distanceToSquared(e.c) < (e.r + reach) ** 2)
      cells.set(key, found)
    }
    return found
  }
  return (v) => {
    const range = u.subVectors(v, eye).length(), max = FAR / range
    u.divideScalar(range)
    // 每一項都取全部框的最大值，不看「最近的是哪一道」：換框的地方才不會跳，積垢的邊才不會破碎
    let near = FAR, low = 0, below = 0, beside = 0, hit = false
    for (const e of nearby(max)) {
      const s = max + e.r
      if (u.distanceToSquared(e.c) > s * s) continue
      e.t.closestPointToPoint(u, p)
      const d = p.distanceTo(u)
      if (d >= max) continue
      hit = true
      p.sub(u).divideScalar(Math.max(d, 1e-6))
      const m = d * range, w = Math.exp(-m / 0.024), down = Math.max(0, -p.y)
      near = Math.min(near, m)
      low = Math.max(low, Math.exp(-m / 0.016) * down * down)
      below = Math.max(below, w * down)
      beside = Math.max(beside, w * Math.hypot(p.x, p.z))
    }
    if (!hit) return { near: FAR, corner: 0, low: 0 }
    // 一道斜的框自己就有一半在下、一半在旁，扣掉才是真的角落
    const one = Math.exp(-near / 0.024)
    return { near, corner: Math.max(0, 2 * below * beside - one * one), low }
  }
}

/**
 * 被框擋住的頂點量不到方向，下緣與角落的值是 0，跟旁邊內插會變成鋸齒：用附近看得見的頂點補上再抹平。
 *
 * 【照空間距離找鄰點，不照三角形】相鄰兩片玻璃的頂點不共用，照三角形抹會在交界留下折線
 */
function spread(rim: number[], pos: readonly number[]): void {
  const R = 0.025, n = rim.length / 3
  const cells = new Map<number, number[]>()
  const src = Float32Array.from(rim)
  const id = (x: number, y: number, z: number): number => ((x + 512) * 1024 + y + 512) * 1024 + z + 512
  const cell = Int32Array.from(pos, (v) => Math.floor(v / R))
  for (let i = 0; i < n; i++) {
    if (src[i * 3]! <= 5e-4) continue
    const key = id(cell[i * 3]!, cell[i * 3 + 1]!, cell[i * 3 + 2]!)
    const list = cells.get(key)
    if (list === undefined) cells.set(key, [i])
    else list.push(i)
  }
  for (let i = 0; i < n; i++) {
    if (src[i * 3]! >= FAR) continue
    let w = 0, a = 0, b = 0
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      const list = cells.get(id(cell[i * 3]! + x, cell[i * 3 + 1]! + y, cell[i * 3 + 2]! + z))
      if (list === undefined) continue
      for (const j of list) {
        const dx = pos[j * 3]! - pos[i * 3]!, dy = pos[j * 3 + 1]! - pos[i * 3 + 1]!, dz = pos[j * 3 + 2]! - pos[i * 3 + 2]!
        const d = dx * dx + dy * dy + dz * dz
        if (d > R * R) continue
        const q = Math.exp(-d / 2e-4) * (1 - d / (R * R))
        w += q; a += q * src[j * 3 + 1]!; b += q * src[j * 3 + 2]!
      }
    }
    if (w > 1e-6) { rim[i * 3 + 1] = a / w; rim[i * 3 + 2] = b / w }
  }
}

/** 每片三個角的平滑法線與貼圖方向：同一點上折角不大的幾片取平均，反光才會順著曲面走 */
function smooth(panes: readonly Tri[], flat: readonly Flat[]): { n: Vector3; t: Vector3 }[][] {
  const normal = panes.map((t) => triangle(t).getNormal(new Vector3()))
  const at = new Map<string, { k: number; angle: number }[]>()
  panes.forEach((t, k) => t.forEach((v, i) => {
    const angle = t[(i + 1) % 3]!.clone().sub(v).angleTo(t[(i + 2) % 3]!.clone().sub(v))
    const key = keyOf(v), list = at.get(key)
    if (list === undefined) at.set(key, [{ k, angle }])
    else list.push({ k, angle })
  }))
  return panes.map((pane, k) => pane.map((v) => {
    const n = new Vector3(), t = new Vector3()
    for (const o of at.get(keyOf(v))!) {
      if (normal[o.k]!.dot(normal[k]!) < CREASE) continue
      n.addScaledVector(normal[o.k]!, o.angle)
      // 剪開的兩邊貼圖方向不同，不能平均
      if (flat[o.k]!.t.dot(flat[k]!.t) > 0.6) t.addScaledVector(flat[o.k]!.t, o.angle)
    }
    return { n: n.normalize(), t: t.normalize() }
  }))
}

/** 一個網格的三角形，機體座標 */
function trianglesOf(mesh: Mesh, inverse: Matrix4): Tri[] {
  const p = mesh.geometry.getAttribute('position'), { index } = mesh.geometry
  const m = new Matrix4().multiplyMatrices(inverse, mesh.matrixWorld)
  const at = (i: number): Vector3 => new Vector3().fromBufferAttribute(p, index === null ? i : index.getX(i)).applyMatrix4(m)
  const out: Tri[] = []
  for (let i = 0, n = index?.count ?? p.count; i < n; i += 3) out.push([at(i), at(i + 1), at(i + 2)])
  return out
}

/**
 * 【存檔照查詢的順序存】讀的時候要照同樣的順序拿，所以下面查詢的先後改了就要把 `VERSION` 加一、
 * 重新存檔。
 *
 * @param root 機體的原點；底下的矩陣要是新的
 */
export function glassGeometry(parts: GlassParts, root: Object3D, eye: Vector3): GlassGeometry {
  const { saved } = parts
  const inverse = root.matrixWorld.clone().invert()
  const [glass, hidden, skin, frames] = [parts.glass, parts.hidden, parts.skin, parts.frames]
    .map((l) => l.flatMap((m) => trianglesOf(m, inverse))) as [Tri[], Tri[], Tri[], Tri[]]

  let sum = 2166136261
  const hash = (v: number): void => { sum = Math.imul(sum ^ Math.round(v * 1e4), 16777619) >>> 0 }
  for (const v of [VERSION, CELL, REACH, NEARBY, FAR, eye.x, eye.y, eye.z, glass.length, hidden.length, skin.length, frames.length]) hash(v)
  for (const l of [glass, hidden, skin, frames]) for (const t of l) for (const v of t) { hash(v.x); hash(v.y); hash(v.z) }
  const fromSaved = saved !== null && saved.length > 4
    && new DataView(saved.buffer, saved.byteOffset).getUint32(0) === sum

  const live = fromSaved ? null : rimFrom(frames, eye)
  const out = [sum >>> 24, sum >>> 16 & 255, sum >>> 8 & 255, sum & 255]
  let cursor = 4
  const byte = (v: number): number => Math.round(Math.min(1, v) * 255)
  // 重算時也讀回存進去的那個位元組：兩條路的網格才會一模一樣
  const rimAt = (v: Vector3): Rim => {
    if (live !== null) {
      const e = live(v)
      out.push(byte(e.near / FAR), byte(e.corner), byte(e.low))
    }
    const from = live === null ? saved! : out
    const e = { near: from[cursor]! / 255 * FAR, corner: from[cursor + 1]! / 255, low: from[cursor + 2]! / 255 }
    cursor += 3
    return e
  }

  const mid = new Vector3(), tmp = new Vector3()
  /** 朝外的面背對眼睛（從裡面看得到的那一側）、不太遠、也不是退化的 */
  const facing = (t: Tri, side: 1 | -1): boolean => {
    const q = triangle(t)
    q.getMidpoint(mid).sub(eye)
    return q.getArea() > 1e-7 && q.closestPointToPoint(eye, tmp).distanceTo(eye) < REACH && q.getNormal(tmp).dot(mid) * side > 0
  }
  const panes = glass.filter((t) => facing(t, 1))
  const own = panes.length
  const ray = new Ray(eye)
  const covered = (v: Vector3, upto: number): boolean => {
    ray.lookAt(v)
    for (let i = 0; i < upto; i++) if (ray.intersectTriangle(...panes[i]!, false, tmp) !== null) return true
    return false
  }
  const walls = live === null ? [] : skin.filter((t) => facing(t, -1))
  const walled = (v: Vector3): boolean => {
    ray.lookAt(v)
    const reach = v.distanceTo(eye) + 0.05
    return walls.some((t) => ray.intersectTriangle(...t, false, tmp) !== null && tmp.distanceTo(eye) < reach)
  }
  const real = live === null ? [] : panes.map(triangle)
  const beside = (v: Vector3): boolean =>
    real.some((t) => t.closestPointToPoint(v, tmp).distanceToSquared(v) < NEARBY * NEARBY)
  /**
   * 這個方向不必補：前 `upto` 片玻璃已經蓋住、有機身擋在前面（補了髒污會畫在機身上），或離玻璃太遠
   */
  const taken = (v: Vector3, upto: number): boolean => {
    if (live !== null) out.push(covered(v, upto) || walled(v) || !beside(v) ? 1 : 0)
    return (live === null ? saved! : out)[cursor++] === 1
  }

  // 補洞：只補看得到、後面又沒有玻璃的地方，不然會疊兩層。橫在機首的隔板不是窗柱，不要
  const post = (t: Tri): boolean => Math.abs(triangle(t).getNormal(tmp).z) <= 0.95
  for (const t of [...hidden.filter((q) => facing(q, 1)), ...skin.filter((q) => facing(q, 1)).filter(post)]) {
    let open = false
    for (let i = 0; i <= 8 && !open; i++) for (let j = 0; j <= i && !open; j++) {
      const v = t[0].clone().multiplyScalar(1 - i / 8).addScaledVector(t[1], (i - j) / 8).addScaledVector(t[2], j / 8)
      open = rimAt(v).near > 0 && !taken(v, own)
    }
    if (open) panes.push(t)
  }

  const flat = unfold(panes, (v) => rimAt(v).near)
  const soft = smooth(panes, flat)
  const pos: number[] = [], nor: number[] = [], rim: number[] = [], uvs: number[] = [], tan: number[] = [], curved: number[] = [], index: number[] = []
  const d = new Vector3()
  panes.forEach((pane, k) => {
    const [a, b, c] = pane
    const f = flat[k]!, corner = soft[k]!
    const face = triangle(pane)
    // 遠的玻璃看起來小，不必切那麼細
    const limit = 1.4 * CELL * Math.max(1, face.closestPointToPoint(eye, d).distanceTo(eye) / 0.7)
    const normal = face.getNormal(new Vector3())
    const spot = (w: Weights): Vector3 => a.clone().multiplyScalar(w[0]).addScaledVector(b, w[1]).addScaledVector(c, w[2])
    const mix = (key: 'n' | 't', w: Weights): Vector3 => d.set(0, 0, 0)
      .addScaledVector(corner[0]![key], w[0]).addScaledVector(corner[1]![key], w[1]).addScaledVector(corner[2]![key], w[2]).normalize()
    const made = new Map<string, number>()
    const off = new Vector3(), look = new Vector3()
    const point = (w: Weights): number => {
      const id = w.join()
      const had = made.get(id)
      if (had !== undefined) return had
      const v = spot(w), e = rimAt(v)
      // 玻璃本身不動，邊緣才貼得住窗框；刮痕照「鼓成曲面之後從眼睛看過去」的位置畫，折線才會變成弧線
      off.set(0, 0, 0)
      for (let i = 0; i < 3; i++) {
        const n = corner[i]!.n
        off.addScaledVector(n, -d.subVectors(v, pane[i]!).dot(n) * w[i]!)
      }
      look.copy(v).sub(eye).normalize()
      // 用平滑的法線算：相鄰兩片在共用的邊上才會得到同一點
      const facing = mix('n', w).dot(look), lift = ROUND * off.dot(d) / (Math.sign(facing) * Math.max(0.3, Math.abs(facing)))
      curved.push(v.x + look.x * lift, v.y + look.y * lift, v.z + look.z * lift)
      off.multiplyScalar(BULGE)
      const slant = normal.dot(look)
      off.addScaledVector(look, -off.dot(normal) / (Math.sign(slant) * Math.max(0.3, Math.abs(slant))))
      const at = pos.length / 3
      pos.push(v.x, v.y, v.z)
      mix('n', w); nor.push(d.x, d.y, d.z)
      mix('t', w); tan.push(d.x, d.y, d.z)
      rim.push(e.near, e.corner, e.low)
      d.subVectors(v, f.p).sub(off)
      uvs.push(f.u + d.dot(f.t), f.v + d.dot(f.b))
      made.set(id, at)
      return at
    }
    // 每次從最長的邊切成兩半，細長的三角形才不會切出一大堆
    const cut = (p: Weights, q: Weights, r: Weights): void => {
      const P = spot(p), Q = spot(q), R = spot(r)
      const pq = P.distanceTo(Q), qr = Q.distanceTo(R), rp = R.distanceTo(P), longest = Math.max(pq, qr, rp)
      if (longest <= limit) {
        if (k >= own && taken(P.add(Q).add(R).divideScalar(3), k)) return
        const at = [point(p), point(q), point(r)]
        if (k < own || at.some((i) => rim[i * 3]! > 0)) index.push(...at)
        return
      }
      const [x, y, z] = longest === pq ? [p, q, r] : longest === qr ? [q, r, p] : [r, p, q]
      const half: Weights = [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]
      cut(x, half, z); cut(half, y, z)
    }
    cut([1, 0, 0], [0, 1, 0], [0, 0, 1])
  })
  // 校驗碼碰巧相同、內容卻對不上：讀的量不會剛好
  if (fromSaved && cursor !== saved.length) return glassGeometry({ ...parts, saved: null }, root, eye)

  spread(rim, pos)
  const geometry = new BufferGeometry()
  const put = (name: string, list: number[], size: number): void => {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(list), size))
  }
  put('position', pos, 3); put('normal', nor, 3); put('rim', rim, 3); put('uv', uvs, 2); put('along', tan, 3); put('curved', curved, 3)
  geometry.setIndex(index)
  return { geometry, baked: fromSaved ? saved : Uint8Array.from(out), fromSaved }
}
