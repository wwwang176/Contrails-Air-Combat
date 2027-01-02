import {
  AddEquation, BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, Group, Mesh, OneFactor, OneMinusSrcColorFactor,
  type PerspectiveCamera, ShaderMaterial, Sphere, Vector3, Vector4, type WebGLRenderer, ZeroFactor,
} from 'three'
import { hash01 } from '../core/hash'
import { DECAL_LIFT } from './groundDecal'

/**
 * # 廠區地上的胎痕
 *
 * 每一趟卡車是左右兩條貼地的細條。每一趟靠邊多少、轉彎多大都不同，
 * 疊起來的地方越深。載入時算好，之後不動；切成一塊一塊，鏡頭外的整塊不畫。
 *
 * 【兩份】近處是這些網格，一道一道看得清楚；一個像素比輪距還寬之後網格淡掉，只剩烘進田色貼圖的
 * 那一份（`worn`）—— 細線小於一個像素會閃。
 *
 * 【成本在塗到的面積，不在頂點】所以兩道輪痕各自一條、只比輪痕寬一點，不是一條蓋住整台車的寬帶。
 * 不打光：把底下的地面直接乘暗，地面多亮它就跟著多亮。
 *
 * 【只用在平的墊面】頂點全部在同一個高度。
 */
export interface Traffic {
  /** 巷道中心線，局部座標：`x` 沿 z 走、`z` 沿 x 走 */
  readonly x: readonly number[]
  readonly z: readonly number[]
  /** 車比較常走的巷道 */
  readonly busy: { readonly x: readonly number[]; readonly z: readonly number[] }
  /** 在空地裡繞的車不進去的矩形：鐵路、調車場 */
  /** 墊面外多寬的泥土地也有車走，m。這一圈要跟墊面一樣平 */
  readonly apron: number
  readonly avoid: readonly { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number }[]
}
interface Frame {
  readonly pivot: { readonly x: number; readonly z: number }
  readonly heading: number
  readonly halfX: number
  readonly halfZ: number
}

/** 左右輪離中線、一道輪痕的半寬、烘進貼圖那一份的帶子半寬，m */
const WHEEL = 0.95, TYRE = 0.24, HALF = 1.35
/** 繞著墊面外圍走的趟數 */
const ROUNDS = 18
/** 穿越廠區的趟數；從巷道轉進空地的路線數、每一條最多幾趟 */
const TRIPS = 26, YARDS = 420, PASSES = 3
/** 空地裡一段最長、最短，m */
const REACH = 95, SHORT = 22
/** 補空地：格子多大、每一格要有幾條不同的路線經過、找不到路時試幾次；縫隙裡的車開得短一點，m */
const PATCH = 24, WANT = 3, TRIES = 14, TIGHT = 13
/** 擋路的東西：格子多大、比這個低的壓得過去、比這個高的開得過去，m */
const CELL = 1, LOW = 0.5, HIGH = 3.2
/** 一塊多大，m：越小剔得越準，draw call 越多 */
const CHUNK = 400
/** 一個像素蓋到多寬的地面開始淡、完全看不見，m */
const FADE = 0.7, GONE = 2
/** 壓滿的地方剩下幾成地面的亮度，紅綠藍：水泥地上是黑的、泥土地上偏褐 */
const KEEP = 'vec3(0.03, 0.03, 0.03)', KEEP_EARTH = 'vec3(0.24, 0.18, 0.12)'
/** 貼地的東西要比煙、玻璃先畫，不然會蓋在它們上面；比接觸陰影（−1）更早 */
const ORDER = -2
const RUBBER = 0x141210
/** 泥土地上的車痕：壓出來的濕土色，比水泥地上的淡幾成；墊面邊緣多寬換過去，m */
const EARTH = 0x2a2219, EARTH_DEPTH = 0.8, EDGE = 10

interface Path { readonly p: number[]; readonly s: number[] }

/** 佈景裡擋得住卡車的地方 */
function obstacles(g: BufferGeometry, f: Frame): (x: number, z: number) => boolean {
  const nx = Math.ceil(2 * f.halfX / CELL), nz = Math.ceil(2 * f.halfZ / CELL), grid = new Uint8Array(nx * nz)
  const pos = g.getAttribute('position'), index = g.index, n = index === null ? pos.count : index.count
  const c = Math.cos(f.heading), s = Math.sin(f.heading), v = new Float64Array(9)
  for (let t = 0; t < n; t += 3) {
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < 3; k++) {
      const i = index === null ? t + k : index.getX(t + k), x = pos.getX(i) - f.pivot.x, z = pos.getZ(i) - f.pivot.z, y = pos.getY(i)
      v[k * 3] = x * c + z * s; v[k * 3 + 1] = y; v[k * 3 + 2] = z * c - x * s
      lo = Math.min(lo, y); hi = Math.max(hi, y)
    }
    if (lo > HIGH || hi < LOW) continue
    for (let k = 0; k < 3; k++) {
      const a = k * 3, b = ((k + 1) % 3) * 3
      const steps = Math.ceil(Math.hypot(v[b]! - v[a]!, v[b + 1]! - v[a + 1]!, v[b + 2]! - v[a + 2]!) / (CELL * 0.7)) + 1
      for (let q = 0; q <= steps; q++) {
        const u = q / steps
        if (v[a + 1]! + (v[b + 1]! - v[a + 1]!) * u > HIGH) continue
        const i = Math.floor((v[a]! + (v[b]! - v[a]!) * u + f.halfX) / CELL), j = Math.floor((v[a + 2]! + (v[b + 2]! - v[a + 2]!) * u + f.halfZ) / CELL)
        // 四周各多佔一格：車有寬度，查的時候只看一格
        for (let e = Math.max(0, j - 1); e <= Math.min(nz - 1, j + 1); e++) for (let d = Math.max(0, i - 1); d <= Math.min(nx - 1, i + 1); d++) grid[e * nx + d] = 1
      }
    }
  }
  // 從外圍灌進來，到不了的格子是房子裡面或整圈圍住的院子，一樣擋住：上面只畫了牆
  const reached = new Uint8Array(nx * nz), todo: number[] = []
  const visit = (i: number, j: number): void => {
    if (i < 0 || j < 0 || i >= nx || j >= nz) return
    const k = j * nx + i
    if (reached[k] === 0 && grid[k] === 0) { reached[k] = 1; todo.push(k) }
  }
  for (let i = 0; i < nx; i++) { visit(i, 0); visit(i, nz - 1) }
  for (let j = 0; j < nz; j++) { visit(0, j); visit(nx - 1, j) }
  for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
    const i = k % nx, j = (k - i) / nx
    visit(i - 1, j); visit(i + 1, j); visit(i, j - 1); visit(i, j + 1)
  }
  return (x, z) => {
    const i = Math.floor((x + f.halfX) / CELL), j = Math.floor((z + f.halfZ) / CELL)
    return i >= 0 && j >= 0 && i < nx && j < nz && reached[j * nx + i] === 0
  }
}

/** 沿著橫平豎直的折線開一趟：靠右一點、每個轉角各有自己的半徑 */
function drive(nodes: readonly (readonly [number, number])[], strength: number, seed: number, spread: number): Path {
  const r = (k: number): number => hash01(seed * 131 + k)
  const p: number[] = [], s: number[] = []
  const legs = nodes.length - 1, dir = (i: number): [number, number] => {
    const a = nodes[i]!, b = nodes[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1])
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
  }
  const off = (i: number): number => 1.9 + (r(i * 3) - 0.5) * spread
  const long = (i: number): number => Math.hypot(nodes[i + 1]![0] - nodes[i]![0], nodes[i + 1]![1] - nodes[i]![1])
  const corner = (i: number): [number, number] => {
    const [x, z] = nodes[i]!, a = Math.max(0, i - 1), b = Math.min(legs - 1, i), [ax, az] = dir(a), [bx, bz] = dir(b)
    const oa = off(a), ob = off(b)
    return a === b ? [x - az * oa, z + ax * oa] : [x - az * oa - bz * ob, z + ax * oa + bx * ob]
  }
  let from = corner(0)
  for (let i = 0; i < legs; i++) {
    const end = corner(i + 1), [dx, dz] = dir(i), last = i === legs - 1, turn = last ? 0 : Math.min(6.5 + 9 * r(i * 3 + 1), long(i) * 0.45, long(i + 1) * 0.45)
    const len = (end[0] - from[0]) * dx + (end[1] - from[1]) * dz - turn, steps = Math.max(1, Math.ceil(len / 13)), sway = (r(i * 3 + 2) - 0.5) * 1.6, wave = 35 + 50 * r(i + 77)
    for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
      const q = k / steps, d = len * q, w = Math.sin(d / wave + seed) * sway * Math.min(1, Math.min(d, len - d) / 20)
      p.push(from[0] + dx * d - dz * w, from[1] + dz * d + dx * w)
      s.push(strength * (0.35 + 0.65 * hash01(seed * 17 + Math.floor((d + i * 991) / 28))))
    }
    if (last) break
    // 轉角：四分之一圈，重壓、磨得比直路深
    const [ex, ez] = dir(i + 1), ax = end[0] - dx * turn, az = end[1] - dz * turn
    for (let k = 1; k <= 6; k++) {
      const t = k / 6 * Math.PI / 2
      p.push(ax + dx * turn * Math.sin(t) + ex * turn * (1 - Math.cos(t)), az + dz * turn * Math.sin(t) + ez * turn * (1 - Math.cos(t)))
      s.push(strength * 1.35)
    }
    from = [end[0] + ex * turn, end[1] + ez * turn]
  }
  return { p, s }
}

function routes(t: Traffic, f: Frame, blocked: (x: number, z: number) => boolean): Path[] {
  const out: Path[] = []
  const cols = Math.ceil(2 * f.halfX / PATCH), rows = Math.ceil(2 * f.halfZ / PATCH), seen = new Uint16Array(cols * rows)
  const patchOf = (x: number, z: number): number => Math.min(rows - 1, Math.max(0, Math.floor((z + f.halfZ) / PATCH))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x + f.halfX) / PATCH)))
  const add = (path: Path, count = true): void => {
    out.push(path)
    if (!count) return
    let was = -1
    for (let i = 0; i < path.s.length; i++) { const c = patchOf(path.p[i * 2]!, path.p[i * 2 + 1]!); if (c !== was) seen[c]!++; was = c }
  }
  const pick = (list: readonly number[], busy: readonly number[], u: number, v: number): number => {
    const from = v < 0.3 ? busy : list
    return from[Math.floor(u * from.length)]!
  }
  for (let n = 0; n < TRIPS; n++) {
    const r = (k: number): number => hash01(n * 97 + k + 5)
    const side = r(0) < 0.5 ? -1 : 1, z0 = pick(t.z, t.busy.z, r(1), r(2)), x0 = pick(t.x, t.busy.x, r(3), r(4))
    const nodes: [number, number][] = [[side * f.halfX, z0], [x0, z0]]
    if (r(5) < 0.3) nodes.push([x0, r(6) < 0.5 ? f.halfZ : -f.halfZ])
    else {
      let z1 = pick(t.z, t.busy.z, r(7), r(8))
      if (z1 === z0) z1 = t.z[(t.z.indexOf(z0) + 1 + Math.floor(r(9) * (t.z.length - 1))) % t.z.length]!
      nodes.push([x0, z1], [(r(10) < 0.5 ? -1 : 1) * f.halfX, z1])
    }
    if (r(11) < 0.5) nodes.reverse()
    add(drive(nodes, 0.11 + 0.3 * r(12), n + 1, 7))
  }
  // 繞著墊面外圍走一邊再轉一個角，有的半路轉進廠區
  for (let n = 0; n < ROUNDS; n++) {
    const r = (k: number): number => hash01(n * 149 + k + 7001)
    const sx = n % 2 === 0 ? -1 : 1, sz = r(1) < 0.5 ? -1 : 1, gap = 8 + (t.apron - 16) * r(2)
    const x = sx * (f.halfX - gap), from = (r(3) * 2 - 1) * f.halfZ * 0.6
    const nodes: [number, number][] = [[x, from]]
    if (r(4) < 0.5) nodes.push([x, sz * (f.halfZ - gap)], [sx * f.halfX * 0.2 * r(5), sz * (f.halfZ - gap)])
    else { const z = t.z.reduce((a, b) => Math.abs(b + from) < Math.abs(a + from) ? b : a); nodes.push([x, z], [pick(t.x, t.busy.x, r(6), r(7)), z]) }
    if (r(8) < 0.5) nodes.reverse()
    add(drive(nodes, 0.3 + 0.3 * r(9), 7000 + n, 6))
  }
  // 從巷道轉進街廓的空地，前面擋住就往空的那一邊轉。同一條路線好幾趟，轉彎的位置與半徑各不相同
  const shut = (x: number, z: number): boolean => Math.abs(x) > f.halfX - 8 || Math.abs(z) > f.halfZ - 8
    || t.avoid.some((q) => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1) || blocked(x, z)
  const free = (x: number, z: number, dx: number, dz: number): number => {
    for (let d = 2; d < REACH; d++) for (const w of [-1.2, 0, 1.2]) if (shut(x + dx * d - dz * w, z + dz * d + dx * w)) return d - 4
    return REACH
  }
  /** 從 `nodes` 的最後一點往 (dx, dz) 開，前面擋住就往空的那一邊轉，同一條路線走 `passes` 趟，最深 `deep` */
  const roam = (nodes: [number, number][], dx: number, dz: number, short: number, legs: number, passes: number, deep: number, seed: number): void => {
    const r = (k: number): number => hash01(seed * 211 + k + 90001), had = nodes.length
    let [x, z] = nodes[had - 1]!
    for (let leg = 0; leg < legs; leg++) {
      const room = free(x, z, dx, dz)
      if (room < short) break
      const go = Math.max(short, room * (0.45 + 0.55 * r(10 + leg)))
      x += dx * go; z += dz * go
      nodes.push([x, z])
      const left = free(x, z, dz, -dx), right = free(x, z, -dz, dx), side = left * (0.5 + r(20 + leg)) > right * (0.5 + r(30 + leg)) ? 1 : -1;
      [dx, dz] = [dz * side, -dx * side]
    }
    if (nodes.length === had) return
    for (let k = 0; k < passes; k++) {
      // 每一趟整條路線各自偏一點：橫的那一段只挪 z、直的只挪 x，轉角才仍是直角
      const shifted = nodes.map(([a, b]): [number, number] => [a, b])
      for (let i = 0; i + 1 < shifted.length; i++) {
        const a = shifted[i]!, b = shifted[i + 1]!, m = (r(50 + k * 7 + i) - 0.5) * 3.5
        if (nodes[i]![0] === nodes[i + 1]![0]) { a[0] += m; b[0] += m } else { a[1] += m; b[1] += m }
      }
      add(drive(shifted, deep * (0.4 + 0.6 * r(100 + k)), 1000 + seed * 10 + k, 1.6), k === 0)
    }
  }
  for (let n = 0; n < YARDS; n++) {
    const r = (k: number): number => hash01(n * 211 + k + 90001)
    const upright = r(0) < 0.45, lanes = upright ? t.x : t.z, lane = lanes[Math.floor(r(1) * lanes.length)]!
    const along = (r(2) * 2 - 1) * ((upright ? f.halfZ : f.halfX) - 60), into = r(3) < 0.5 ? -1 : 1, back = (r(4) < 0.5 ? -1 : 1) * (35 + 40 * r(5))
    roam(upright ? [[lane, along + back], [lane, along]] : [[along + back, lane], [along, lane]], upright ? into : 0, upright ? 0 : into, SHORT, 1 + Math.floor(r(41) * 3), 1 + Math.floor(r(40) * PASSES), 0.52, n)
  }
  // 【逐格補】建築前面、管架底下的空地隨機碰不太到：還不夠的格子就從裡面找一個停得下車的地方開出去
  for (let c = 0; c < seen.length; c++) for (let n = 0; n < TRIES && seen[c]! < WANT; n++) {
    const seed = 5000 + c * TRIES + n, r = (k: number): number => hash01(seed * 53 + k)
    const x = ((c % cols) + r(0)) * PATCH - f.halfX, z = (Math.floor(c / cols) + r(1)) * PATCH - f.halfZ
    if (shut(x, z)) continue
    // 往最空的那一邊開，才不會都是短短一截
    let best = 0, dx = 1, dz = 0
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const q = free(x, z, a, b) * (0.5 + r(3 + a + 2 * b)); if (q > best) { best = q; dx = a; dz = b } }
    roam([[x, z]], dx, dz, TIGHT, r(10) < 0.45 ? 1 : 2, 1 + Math.floor(r(9) * 2), 0.54, seed)
  }
  return out
}

const VERT = /* glsl */ `
attribute vec3 aSide;
attribute vec2 aMark;
uniform float uPixel;
varying vec3 vMark;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec3 eye = cameraPosition - position;
  float far = length(eye), across = abs(dot(eye.xz, aSide.xy)) / max(abs(eye.y), 1.0);
  float px = uPixel * far * (1.0 + across);
  float wide = px > ${(GONE * 1.6).toFixed(1)} ? 0.0 : ${TYRE.toFixed(2)} + min(0.6 * px, ${(WHEEL - TYRE).toFixed(2)});
  vMark = vec3(aSide.z * wide, aMark);
  vec4 mvPosition = viewMatrix * vec4(position + vec3(aSide.x, 0.0, aSide.y) * vMark.x, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}`
const FRAG = /* glsl */ `
varying vec3 vMark;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float px = max(fwidth(vMark.x), 0.06);
  float cover = clamp((min(vMark.x + 0.5 * px, ${TYRE.toFixed(2)}) - max(vMark.x - 0.5 * px, -${TYRE.toFixed(2)})) / px, 0.0, 1.0);
  float a = vMark.z * cover * (1.0 - smoothstep(${FADE.toFixed(1)}, ${GONE.toFixed(1)}, px));
  gl_FragColor = vec4(a * (1.0 - mix(${KEEP}, ${KEEP_EARTH}, vMark.y)), 0.0);
}`

export interface TyreMarks {
  readonly view: Group
  /** 烘進田色貼圖的那一份：同樣的帶子，深淺平均過 */
  readonly worn: BufferGeometry
  dispose(): void
}

/** @param frame 車走得到的範圍：墊面再往外加 `traffic.apron`
 * @param scenery 佈景的網格，世界座標：胎痕避開它 */
export function buildTyreMarks(traffic: Traffic, frame: Frame, scenery: BufferGeometry): TyreMarks {
  const blocked = obstacles(scenery, frame), c = Math.cos(frame.heading), s = Math.sin(frame.heading)
  const pos: number[] = [], color: number[] = [], index: number[] = [], chunks = new Map<number, number[]>(), rubber = new Color(RUBBER), earth = new Color(EARTH), mixed = new Color()
  const at: number[] = [], sides: number[] = [], mark: number[] = []
  for (const path of routes(traffic, frame, blocked)) {
    const n = path.s.length
    const open = path.s.map((_, i) => !blocked(path.p[i * 2]!, path.p[i * 2 + 1]!))
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), x = path.p[i * 2]!, z = path.p[i * 2 + 1]!
      const tx = path.p[b * 2]! - path.p[a * 2]!, tz = path.p[b * 2 + 1]! - path.p[a * 2 + 1]!, l = Math.hypot(tx, tz) || 1
      // 兩頭淡出；撞到東西的地方斷開
      const k = i === 0 || i === n - 1 || !open[i] || !open[a] || !open[b] ? 0 : path.s[i]!
      const out = Math.max(Math.abs(x) - frame.halfX, Math.abs(z) - frame.halfZ) + traffic.apron
      const soil = Math.min(1, Math.max(0, out / EDGE + 0.5)), depth = k * (1 - (1 - EARTH_DEPTH) * soil)
      mixed.lerpColors(rubber, earth, soil)
      for (const side of [-1, 1]) {
        const px = x - tz / l * HALF * side, pz = z + tx / l * HALF * side
        pos.push(frame.pivot.x + px * c - pz * s, DECAL_LIFT, frame.pivot.z + px * s + pz * c)
        color.push(mixed.r, mixed.g, mixed.b, depth * 2 * TYRE / HALF)
      }
      // 左輪的兩邊、右輪的兩邊：位置都在輪子中線上，往外撐多寬由頂點著色器照距離決定
      const nx = (-tz * c - tx * s) / l, nz = (-tz * s + tx * c) / l
      for (const wheel of [-WHEEL, WHEEL]) for (const side of [-1, 1]) {
        at.push(frame.pivot.x + x * c - z * s + nx * wheel, DECAL_LIFT, frame.pivot.z + x * s + z * c + nz * wheel)
        sides.push(nx, nz, side)
        mark.push(soil, depth)
      }
      if (i === 0) continue
      const v = pos.length / 3, w = at.length / 3
      index.push(v - 4, v - 2, v - 3, v - 3, v - 2, v - 1)
      const quad = [w - 8, w - 4, w - 7, w - 7, w - 4, w - 3, w - 6, w - 2, w - 5, w - 5, w - 2, w - 1], key = Math.floor((x + frame.halfX) / CHUNK) * 1000 + Math.floor((z + frame.halfZ) / CHUNK)
      const chunk = chunks.get(key)
      if (chunk === undefined) chunks.set(key, quad)
      else chunk.push(...quad)
    }
  }
  const worn = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    .setAttribute('color', new BufferAttribute(new Float32Array(color), 4)).setIndex(new BufferAttribute(new Uint32Array(index), 1))
  const position = new BufferAttribute(new Float32Array(at), 3), aSide = new BufferAttribute(new Float32Array(sides), 3), aMark = new BufferAttribute(new Float32Array(mark), 2)
  /** 離鏡頭 1 m 的地方一個像素多寬，m */
  const uPixel = { value: 0 }
  const material = new ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, uniforms: { uPixel }, transparent: true, depthWrite: false,
    // 【forceSinglePass】預設分兩趟畫、每趟都重查著色器程式；貼在地上的一層，只看得到一面
    side: DoubleSide, forceSinglePass: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: ZeroFactor, blendDst: OneMinusSrcColorFactor,
    blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
  })
  const view = new Group(), eye = new Vector3(), port = new Vector4()
  view.name = 'tyre-marks'
  for (const list of chunks.values()) {
    // 頂點全部共用，每一塊只有自己的索引。外接球要自己量：內建的算法看的是全部頂點
    const geometry = new BufferGeometry().setAttribute('position', position).setAttribute('aSide', aSide).setAttribute('aMark', aMark)
      .setIndex(new BufferAttribute(new Uint32Array(list), 1))
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
    for (const i of list) { const x = position.getX(i), z = position.getZ(i); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
    geometry.boundingSphere = new Sphere(new Vector3((x0 + x1) / 2, DECAL_LIFT, (z0 + z1) / 2), Math.hypot(x1 - x0, z1 - z0) / 2 + WHEEL)
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = ORDER
    // 整塊都遠到一條線也看不見就一個三角形都不送。斜著看只會更早看不見，所以用正對著看的像素大小
    const ball = geometry.boundingSphere, count = list.length
    mesh.onBeforeRender = (renderer, _scene, camera): void => {
      const near = eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(ball.center) - ball.radius
      uPixel.value = 2 / ((renderer as WebGLRenderer).getCurrentViewport(port).w * (camera as PerspectiveCamera).projectionMatrix.elements[5]!)
      geometry.setDrawRange(0, near * uPixel.value > GONE ? 0 : count)
    }
    view.add(mesh)
  }
  return {
    view, worn,
    dispose(): void { for (const m of view.children) (m as Mesh).geometry.dispose(); worn.dispose(); material.dispose() },
  }
}
