import {
  BackSide, BufferAttribute, BufferGeometry, CanvasTexture, Group, Mesh, ShaderMaterial, Vector3,
  type IUniform, type Texture,
} from 'three'
import { GlassHits } from '../bulletHoles'
import { OVERLAY } from './glass'

/**
 * # 座艙玻璃中彈
 *
 * 兩種玻璃碎法不同：
 * - 正前方的防彈玻璃擋得住：擊中點一團打成粉的白、外面一圈很密的短裂紋、幾道會分岔的長裂痕。
 *   白的那一團看不過去
 * - 其餘的有機玻璃會穿：有稜有角的破口，從角上長出幾道彎的裂痕。破口裡沒有玻璃，髒污、反光與
 *   雨水都跟著不見
 *
 * 每一發是一小片照抄玻璃網格的三角形，只有裂痕蓋到的地方要多畫。破口是從玻璃的網格裡拿掉三角形，
 * 玻璃本身的著色器不用多算。
 */

/** 在雨水之後、內裝之前（`PIT_ORDER`） */
const ORDER = 2.5
/** 載入時空跑幾次 */
const REHEARSALS = 12
/** 擊中點離座艙裡的玻璃超過這個就不算，m */
const TOUCH = 0.06
/** 貼圖一格的邊長（像素）與每一種有幾個樣子 */
const CELL = 640
const LOOKS = 4
/** 有機玻璃的樣子從這一個起是機砲的：破口大，玻璃一樣厚，斷面那圈畫得細 */
const CANNON = 2

/** 裂痕蓋到多遠，m */
function spreadOf(caliber: number, armored: boolean): number {
  if (armored) return caliber >= 18 ? 0.28 : 0.17
  return caliber >= 28 ? 0.36 : caliber >= 18 ? 0.27 : 0.12
}

function random(seed: number): () => number {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

/** 有機玻璃破口的角，以 `spreadOf` 為 1。貼圖與挖網格用同一份 */
export function breakOf(look: number): readonly (readonly [number, number])[] {
  const r = random(700 + look * 31)
  const n = 9 + Math.floor(r() * 3), spike = Math.floor(r() * n)
  const corner = Array.from({ length: n }, (_, i) => {
    const a = (i + 0.85 * r()) / n * 2 * Math.PI, d = i === spike ? 0.4 : i % 2 === 0 ? 0.2 + 0.09 * r() : 0.13 + 0.08 * r()
    return [Math.cos(a) * d, Math.sin(a) * d] as const
  })
  // 角與角之間再折幾下，不是直的
  return corner.flatMap(([ax, ay], i) => {
    const [bx, by] = corner[(i + 1) % n]!
    return [0, 0.2, 0.4, 0.6, 0.8].map((k) => {
      const t = k === 0 ? 0 : k + 0.12 * (r() - 0.5), q = k === 0 ? 1 : 1 + 0.15 * (r() - 0.65)
      return [(ax + (bx - ax) * t) * q, (ay + (by - ay) * t) * q] as const
    })
  })
}

function within(shape: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [ax, ay] = shape[i]!, [bx, by] = shape[j]!
    if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/**
 * 上排防彈玻璃、下排有機玻璃。R 是打成粉的白有多實，G 是亮的裂面，B 是暗的裂縫。
 * 三個通道各自相加，互不蓋掉
 */
function paint(): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = CELL * LOOKS
  canvas.height = CELL * 2
  const g = canvas.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.globalCompositeOperation = 'lighter'
  g.lineJoin = 'bevel'
  const H = CELL / 2
  const ink = (c: 'r' | 'g' | 'b', v: number): string => {
    const k = Math.round(255 * Math.min(1, v))
    return c === 'r' ? `rgb(${k},0,0)` : c === 'g' ? `rgb(0,${k},0)` : `rgb(0,0,${k})`
  }
  for (let kind = 0; kind < 2; kind++) for (let look = 0; look < LOOKS; look++) {
    const r = random(40 + kind * 500 + look * 77)
    g.save()
    g.beginPath()
    g.rect(look * CELL, kind * CELL, CELL, CELL)
    g.clip()
    g.translate(look * CELL + H, kind * CELL + H)
    const line = (x0: number, y0: number, x1: number, y1: number, width: number, bright: number, dark: number): void => {
      g.lineWidth = width
      g.strokeStyle = ink('g', bright)
      g.beginPath(); g.moveTo(x0 * H, y0 * H); g.lineTo(x1 * H, y1 * H); g.stroke()
      if (dark <= 0) return
      g.strokeStyle = ink('b', dark)
      g.beginPath(); g.moveTo(x0 * H + width, y0 * H + width * 0.7); g.lineTo(x1 * H + width, y1 * H + width * 0.7); g.stroke()
    }
    /** 一道裂痕，往外走、越遠越細越淡。`kink` 是每一步轉多少，`fork` 是每一步分岔的機會 */
    const crack = (x: number, y: number, heading: number, until: number, width: number, kink: number, fork: number, bend: number): void => {
      let a = heading, far = Math.hypot(x, y)
      const from = far
      while (far < until) {
        const step = 0.025 + 0.05 * r()
        a += (r() - 0.5) * kink + bend * step
        const nx = x + Math.cos(a) * step, ny = y + Math.sin(a) * step
        const left = 1 - Math.max(0, (far - from) / (until - from))
        line(x, y, nx, ny, width * (0.35 + 0.65 * left), (0.25 + 0.75 * r()) * Math.min(1, left * 2.5), 0.7 * Math.min(1, left * 2.5))
        x = nx; y = ny
        const next = Math.hypot(x, y)
        if (next < far - 0.02) return
        far = next
        if (r() < fork) crack(x, y, a + (r() < 0.5 ? -1 : 1) * (0.4 + 0.5 * r()), Math.min(until, far + 0.1 + 0.3 * r()), width * 0.65, kink, fork * 0.5, 0)
      }
    }
    if (kind === 0) {
      const core = 0.15 + 0.03 * r()
      // 打成粉的一團：中間實，邊緣不齊
      const rough = Array.from({ length: 40 }, () => 0.82 + 0.36 * r())
      for (let ring = 0; ring < 5; ring++) {
        g.fillStyle = ink('r', 0.26)
        g.beginPath()
        rough.forEach((k, i) => {
          const a = i / rough.length * 6.283, d = core * k * (0.78 + 0.09 * ring) * H
          if (i === 0) g.moveTo(Math.cos(a) * d, Math.sin(a) * d); else g.lineTo(Math.cos(a) * d, Math.sin(a) * d)
        })
        g.fill()
      }
      // 粉裡的碎粒，有亮有暗
      for (let i = 0; i < 1500; i++) {
        const a = 6.283 * r(), d = core * 1.12 * Math.sqrt(r()), t = 6.283 * r(), q = 0.002 + 0.007 * r()
        const x = Math.cos(a) * d, y = Math.sin(a) * d
        g.fillStyle = r() < 0.55 ? ink('g', 0.15 + 0.5 * r()) : ink('b', 0.3 + 0.7 * r())
        g.beginPath()
        g.moveTo((x + Math.cos(t) * q) * H, (y + Math.sin(t) * q) * H)
        g.lineTo((x + Math.cos(t + 2.2) * q) * H, (y + Math.sin(t + 2.2) * q) * H)
        g.lineTo((x + Math.cos(t - 1.9) * q) * H, (y + Math.sin(t - 1.9) * q) * H)
        g.fill()
      }
      // 正中央被打出一個凹坑，比較暗
      for (let i = 0; i < 5; i++) {
        g.fillStyle = ink('b', 0.22)
        g.beginPath()
        for (let k = 0; k < 11; k++) {
          const a = k / 11 * 6.283, d = core * (0.2 + 0.05 * i) * (0.75 + 0.5 * r()) * H
          if (k === 0) g.moveTo(Math.cos(a) * d, Math.sin(a) * d); else g.lineTo(Math.cos(a) * d, Math.sin(a) * d)
        }
        g.fill()
      }
      // 密密的短裂紋
      for (let i = 0; i < 90; i++) {
        const a = (i + r()) / 90 * 6.283, d = core * (0.85 + 0.25 * r())
        crack(Math.cos(a) * d, Math.sin(a) * d, a + (r() - 0.5) * 0.4, core * (1.25 + 1.0 * r() ** 3), 1.1, 0.5, 0.05, 0)
      }
      // 繞著中心的碎弧，在短裂紋之間斷斷續續
      for (let i = 0; i < 46; i++) {
        const d = core * (1.15 + 1.1 * r()), from = 6.283 * r(), long = 0.12 + 0.4 * r(), n = 5
        for (let k = 0; k < n; k++) {
          const p = from + long * k / n, q = from + long * (k + 1) / n
          line(Math.cos(p) * d, Math.sin(p) * d, Math.cos(q) * d, Math.sin(q) * d, 1.1, 0.25 + 0.4 * r(), 0.35)
        }
      }
      const arms = 6 + Math.floor(r() * 3)
      for (let i = 0; i < arms; i++) {
        const a = (i + 0.8 * r()) / arms * 6.283
        crack(Math.cos(a) * core, Math.sin(a) * core, a, 0.6 + 0.36 * r(), 2.2, 0.6, 0.13, 0)
      }
    } else {
      const shape = breakOf(look), n = shape.length
      // 斷面看得到玻璃的厚度：灰灰的一條，反光的地方才亮，其他地方幾乎看不見
      const thick = look >= CANNON ? 0.02 : 0.045
      let shine = r()
      for (let i = 0; i < n; i++) {
        const [ax, ay] = shape[i]!, [bx, by] = shape[(i + 1) % n]!
        shine = Math.max(0, Math.min(1, shine + (r() - 0.5) * 0.9))
        const da = Math.hypot(ax, ay), db = Math.hypot(bx, by), ka = 1 + thick * (0.6 + 0.7 * r()) / da, kb = 1 + thick * (0.6 + 0.7 * r()) / db
        g.fillStyle = ink('r', 0.14 + 0.3 * shine)
        g.beginPath()
        g.moveTo(ax * H, ay * H); g.lineTo(bx * H, by * H); g.lineTo(bx * kb * H, by * kb * H); g.lineTo(ax * ka * H, ay * ka * H)
        g.fill()
        // 貝殼紋
        for (let k = 0; k < 4; k++) {
          const t = r(), x = ax + (bx - ax) * t, y = ay + (by - ay) * t, o = 1 + thick * (0.4 + 0.6 * r()) / Math.hypot(x, y)
          line(x, y, x * o, y * o, 1 + r(), 0.5 * shine * r(), 0.4 * r())
        }
        line(ax, ay, bx, by, 1.6, 0.25 + 0.75 * shine, 0.25)
        line(ax * ka, ay * ka, bx * kb, by * kb, 1.1, 0.12 + 0.4 * shine * r(), 0.5)
      }
      // 裂痕從凸出去的角長出來：又細又彎，轉個角度就看不見，所以亮一段暗一段
      const ribbon = (x: number, y: number, heading: number, until: number, bend: number): void => {
        const from = Math.hypot(x, y), side = r() < 0.5 ? 1 : -1, edge: [number, number][] = [], back: [number, number][] = []
        let a = heading, glow = r()
        for (let guard = 0; guard < 120; guard++) {
          const far = Math.hypot(x, y)
          if (far > until) break
          const step = 0.014
          a += bend * step + (r() - 0.5) * 0.07
          glow = Math.max(0, Math.min(1, glow + (r() - 0.5) * 0.35))
          const nx = x + Math.cos(a) * step, ny = y + Math.sin(a) * step, left = Math.min(1, (until - far) / (until - from) * 2.2)
          const w = (0.004 + 0.016 * glow) * left * side
          edge.push([x, y])
          back.push([x - Math.sin(a) * w, y + Math.cos(a) * w])
          line(x, y, nx, ny, 1.2, (0.12 + 0.7 * glow * glow) * left, 0.5 * left)
          x = nx; y = ny
        }
        // 斜著看得到裂面本身：旁邊一條淡淡的帶子
        g.fillStyle = ink('g', 0.13)
        g.beginPath()
        ;[...edge, ...back.reverse()].forEach(([u, v], i) => { if (i === 0) g.moveTo(u * H, v * H); else g.lineTo(u * H, v * H) })
        g.fill()
      }
      const corners = shape.map(([x, y]) => [x, y, Math.hypot(x, y)] as const).sort((p, q) => q[2] - p[2])
      const gone: number[] = []
      for (const [x, y] of corners) {
        const a = Math.atan2(y, x)
        if (gone.length === 5 || gone.some((o) => Math.cos(o - a) > 0.75)) continue
        ribbon(x, y, a + (r() - 0.5) * 0.5, gone.length < 2 ? 0.95 : 0.4 + 0.3 * r(), (r() - 0.5) * 2.4)
        gone.push(a)
      }
      const trace = (k: number): void => {
        g.beginPath()
        shape.forEach(([x, y], i) => { if (i === 0) g.moveTo(x * k * H, y * k * H); else g.lineTo(x * k * H, y * k * H) })
        g.closePath()
      }
      // 破口裡什麼都沒有
      g.globalCompositeOperation = 'source-over'
      g.fillStyle = '#000'
      trace(0.99)
      g.fill()
      g.globalCompositeOperation = 'lighter'
    }
    g.restore()
  }
  const t = new CanvasTexture(canvas)
  t.flipY = false
  t.anisotropy = 8
  return t
}

/** 每一型都用同一張，第一次坐進座艙時畫一次就留著 */
let texture: Texture | null = null

const VERTEX = /* glsl */ `
varying vec3 vP;
varying vec2 vUv;
void main() {
  vP = position; vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

/**
 * 背光看，所以裂面是天光的顏色，朝太陽看時整片亮起來。由下往上疊：暗縫、粉、亮的裂面
 */
const FRAGMENT = /* glsl */ `
uniform sampler2D uCracks;
uniform vec3 uEye, uSun, uSunLight, uSkyLight;
uniform float uSunGain;
varying vec3 vP;
varying vec2 vUv;
void main() {
  vec3 k = texture2D(uCracks, vUv).rgb;
  float c = max(dot(normalize(vP - uEye), uSun), 0.0), c4 = c * c * c * c, c16 = c4 * c4 * c4 * c4;
  vec3 glow = uSunLight * uSunGain * (0.10 + 0.25 * c4 + 0.6 * c16);
  float a = k.b * 0.6;
  vec4 o = vec4(vec3(0.05, 0.06, 0.06) * uSkyLight * a, a);
  a = min(k.r, 1.0) * 0.96;
  o = vec4((uSkyLight * vec3(0.50, 0.53, 0.55) * (0.72 + 0.45 * k.g - 0.35 * k.b) + glow) * a, a) + o * (1.0 - a);
  a = k.g * (0.72 + 0.28 * c4);
  o = vec4((uSkyLight * vec3(0.66, 0.71, 0.74) + glow * 1.5) * a, a) + o * (1.0 - a);
  if (o.a < 0.004) discard;
  gl_FragColor = vec4(o.rgb / o.a, o.a);
  #include <colorspace_fragment>
}`

export interface GlassDamage {
  readonly object: Group
  readonly texture: Texture
  /** 這一架的玻璃中了哪些彈；沒有就給 null。換了一架會把前一架的收掉、玻璃補回來 */
  show(hits: GlassHits | null): void
  /** 畫著幾發 */
  readonly count: number
  dispose(): void
}

/** 這一片是不是正前方的風擋。`n` 是玻璃的法線 */
export function isWindscreen(eye: readonly [number, number, number], x: number, z: number, n: Vector3): boolean {
  return Math.abs(n.x) < 0.2 && Math.abs(n.z) > 0.3 && z < eye[2] - 0.15 && Math.abs(x - eye[0]) < 0.25
}

/**
 * @param glass 座艙玻璃的網格（`glassGeometry.ts`），由呼叫端釋放。破口會把它的三角形縮成一點
 * @param light `glass.ts` 那一份的太陽與天光，共用同一組物件
 * @param armored 正前方的風擋是防彈玻璃
 */
export function createGlassDamage(
  glass: BufferGeometry, eye: readonly [number, number, number], armored: boolean,
  light: Readonly<Record<string, IUniform>>, art: Texture = texture ??= paint(),
): GlassDamage {
  const material = new ShaderMaterial({
    side: BackSide, toneMapped: false, ...OVERLAY,
    uniforms: {
      uCracks: { value: art }, uEye: { value: new Vector3(...eye) },
      uSun: light['uSun']!, uSunLight: light['uSunLight']!, uSkyLight: light['uSkyLight']!, uSunGain: light['uSunGain']!,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  })
  const object = new Group()
  // 沒有彈孔時也要有東西掛著，材質才會跟著座艙一起編好
  const idle = new Mesh(new BufferGeometry(), material)
  idle.visible = false
  object.add(idle)

  const pos = glass.getAttribute('position') as BufferAttribute, nor = glass.getAttribute('normal') as BufferAttribute
  const rim = glass.getAttribute('rim') as BufferAttribute
  const index = glass.index!, whole = index.array.slice()
  const made: Mesh[] = []
  /** 每一片裂痕的三角形是玻璃網格的哪幾個 */
  const source = new WeakMap<Mesh, readonly number[]>()
  // 每一片玻璃的頂點是分開的，位置相同的算同一個角；`around` 是圍著每個角的三角形，從 `first` 開始
  const A = pos.array, B = nor.array
  const corner = new Int32Array(pos.count), seen = new Int32Array(whole.length / 3)
  const ids = new Map<number, number>()
  for (let v = 0; v < pos.count; v++) {
    const key = (Math.round(A[v * 3]! * 1000) * 8192 + Math.round(A[v * 3 + 1]! * 1000)) * 8192 + Math.round(A[v * 3 + 2]! * 1000)
    let id = ids.get(key)
    if (id === undefined) ids.set(key, id = ids.size)
    corner[v] = id
  }
  const first = new Int32Array(ids.size + 2), around = new Int32Array(whole.length)
  for (const v of whole) first[corner[v]! + 2]!++
  for (let c = 2; c < first.length; c++) first[c]! += first[c - 1]!
  whole.forEach((v, e) => { around[first[corner[v]! + 1]!++] = e - e % 3 })

  let start = 0, stamp = 0
  let shown: GlassHits | null = null, taken = 0, broken = false
  const C = new Vector3(), N = new Vector3(), U = new Vector3(), V = new Vector3(), M = new Vector3()

  function clear(): void {
    for (const m of made) { m.removeFromParent(); m.geometry.dispose() }
    made.length = 0
    if (broken) {
      index.array.set(whole)
      index.clearUpdateRanges()
      index.needsUpdate = true
      broken = false
    }
  }

  /**
   * 擊中點 `C` 所在的那一片玻璃，離它 `size` 以內的三角形。從擊中點往外一個接一個走，碰到窗框就停：
   * 裂痕不會跨到隔壁那一片
   */
  function pane(size: number, same: number): number[] {
    const list: number[] = [], far = size * size * 1.1
    stamp++
    const reach = (corner: number): void => {
      for (let e = first[corner]!; e < first[corner + 1]!; e++) {
        const i = around[e]!
        if (seen[i / 3] === stamp) continue
        seen[i / 3] = stamp
        const n = whole[i]! * 3
        if (B[n]! * N.x + B[n + 1]! * N.y + B[n + 2]! * N.z < same) continue
        let near = false
        for (let c = 0; c < 3 && !near; c++) {
          const o = whole[i + c]! * 3
          near = (A[o]! - C.x) ** 2 + (A[o + 1]! - C.y) ** 2 + (A[o + 2]! - C.z) ** 2 < far
        }
        if (near) list.push(i)
      }
    }
    reach(corner[start]!)
    // `list` 邊走邊長
    for (let k = 0; k < list.length; k++) for (let c = 0; c < 3; c++) {
      const v = whole[list[k]! + c]!
      // 窗框底下的不再往外走
      if (rim.getX(v) > 0) reach(corner[v]!)
    }
    return list
  }

  function add(hits: GlassHits, k: number): void {
    const [x, y, z, caliber, seed] = hits.at(k)
    // 最近的那個頂點；座艙裡看不到的玻璃沒有網格
    let best = TOUCH * TOUCH, at = -1
    for (let i = 0, o = 0; i < pos.count; i++, o += 3) {
      const dx = A[o]! - x, dy = A[o + 1]! - y, dz = A[o + 2]! - z, d = dx * dx + dy * dy + dz * dz
      if (d < best) { best = d; at = i }
    }
    if (at < 0) return
    start = at
    C.fromBufferAttribute(pos, at)
    N.fromBufferAttribute(nor, at)
    const hard = armored && isWindscreen(eye, C.x, C.z, N)
    const r = random(seed * 977 + 13)
    const some = r()
    const look = hard ? Math.floor(some * LOOKS) % LOOKS : (some < 0.5 ? 0 : 1) + (caliber >= 18 ? CANNON : 0), turn = 6.283 * r(), size = spreadOf(caliber, hard) * (0.85 + 0.3 * r())
    U.set(Math.abs(N.y) > 0.9 ? 1 : 0, Math.abs(N.y) > 0.9 ? 0 : 1, 0).cross(N).normalize().applyAxisAngle(N, turn)
    V.crossVectors(N, U)
    const shape = hard ? null : breakOf(look)
    const p: number[] = [], uv: number[] = [], from: number[] = [], lost = new Set<number>()
    const a = index.array
    for (const i of pane(size, hard ? 0.97 : 0.5)) {
      if (a[i] === a[i + 1]) continue
      from.push(i)
      let mu = 0, mv = 0
      for (let c = 0; c < 3; c++) {
        M.fromBufferAttribute(pos, whole[i + c]!)
        p.push(M.x, M.y, M.z)
        M.sub(C)
        // 夾在自己那一格裡，不然會畫到隔壁的樣子
        const u = Math.max(-0.995, Math.min(0.995, M.dot(U) / size)), w = Math.max(-0.995, Math.min(0.995, M.dot(V) / size))
        mu += u / 3
        mv += w / 3
        uv.push((look + (u + 1) / 2) / LOOKS, ((hard ? 0 : 1) + (w + 1) / 2) / 2)
      }
      if (shape !== null && within(shape, mu, mv)) {
        a[i + 1] = a[i + 2] = a[i]!
        index.addUpdateRange(i, 3)
        index.needsUpdate = broken = true
        lost.add(i)
      }
    }
    if (p.length === 0) return
    // 先前的裂痕落在新破口裡的那一段也跟著不見
    if (lost.size > 0) for (const m of made) {
      const old = m.geometry.getAttribute('position') as BufferAttribute
      source.get(m)!.forEach((i, t) => {
        if (!lost.has(i)) return
        for (let c = 1; c < 3; c++) old.setXYZ(t * 3 + c, old.getX(t * 3), old.getY(t * 3), old.getZ(t * 3))
        old.needsUpdate = true
      })
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
    const mesh = new Mesh(g, material)
    mesh.renderOrder = ORDER
    object.add(mesh)
    made.push(mesh)
    source.set(mesh, from)
  }

  // 載入時先空跑幾次：整場第一次執行時還沒編譯，那一幀會多花好幾毫秒
  const trial = new GlassHits()
  for (let k = 0; k < REHEARSALS; k++) {
    const o = Math.floor(k / REHEARSALS * pos.count) * 3
    trial.add(A[o]!, A[o + 1]!, A[o + 2]!, 20)
    add(trial, k)
    clear()
  }

  return {
    object, texture: art,
    get count() { return made.length },
    show(hits) {
      if (hits !== shown) { clear(); shown = hits; taken = 0 }
      if (hits === null) return
      // 一幀一發；在機外挨的那些坐進來時也是一發一發補上
      if (taken < hits.count) add(hits, taken++)
    },
    dispose() {
      clear()
      idle.geometry.dispose()
      material.dispose()
    },
  }
}
