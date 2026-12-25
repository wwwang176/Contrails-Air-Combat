import { Box3, BufferAttribute, type BufferGeometry, type MeshStandardMaterial } from 'three'
import { footprint, type Footprints } from './contactShade'
import { DETAIL_LAYER, groundDetailUniforms } from './groundDetail'

/**
 * # 廠房、儲槽、管線、木箱、營房表面的細節
 *
 * 幾何一個三角形都不加。`markStructures` 把一顆合併過的幾何拆回一件一件（頂點相接的算同一件），
 * 照形狀認出是哪一種，每個頂點記下它在那一面上的位置（公尺）；著色器照位置畫出浪板、窗、
 * 鐵鏽、木板。
 *
 * 【遠處自己會消失】貼圖靠 mipmap 平均成 0，線條照像素蓋住的大小淡掉，與 `floraDetail.ts` 同一套。
 *
 * 【沒有標記的幾何不能用這個材質】缺屬性時 WebGL 讀到 0，整顆會是 `plain`，不報錯。
 */
export const STRUCTURE = { plain: 0, hall: 1, roof: 2, tank: 3, pipe: 4, crate: 5, hut: 6 } as const

/** 面上位置的單位：1/32 m。Int16 裝得下 ±1023 m，更長的管線夾在兩端 */
const UNIT = 32
/** 頂點相距不到這麼多算同一點，m */
const WELD = 0.01
/** 會在地上留下接觸暗影的一件：離整顆最低點多近、多高、多寬，m */
const TOUCH = 0.6
const TOUCH_HEIGHT = 0.7
const TOUCH_WIDTH = 1.2

const i16 = (v: number): number => Math.max(-32767, Math.min(32767, Math.round(v * UNIT)))

/** 每個三角形屬於哪一件：頂點相接的併在一起，回傳每個三角形的件號（0 起、連續）與件數 */
function pieces(p: ArrayLike<number>, tris: number): { of: Int32Array; count: number } {
  const n = tris * 3
  let size = 1
  while (size < n * 2) size *= 2
  const table = new Int32Array(size).fill(-1)
  const q = new Int32Array(n * 3)
  for (let i = 0; i < n * 3; i++) q[i] = Math.round(p[i]! / WELD)
  const parent = new Int32Array(n)
  const find = (a: number): number => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]! }
    return a
  }
  for (let i = 0; i < n; i++) {
    const x = q[i * 3]!, y = q[i * 3 + 1]!, z = q[i * 3 + 2]!
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x85ebca6b)
    h = (h ^ (h >>> 15)) & (size - 1)
    for (;;) {
      const o = table[h]!
      if (o < 0) { table[h] = i; parent[i] = i; break }
      if (q[o * 3] === x && q[o * 3 + 1] === y && q[o * 3 + 2] === z) { parent[i] = o; break }
      h = (h + 1) & (size - 1)
    }
  }
  for (let i = 0; i < n; i += 3) {
    const a = find(i)
    parent[find(i + 1)] = a
    parent[find(i + 2)] = a
  }
  const id = new Int32Array(n).fill(-1)
  const of = new Int32Array(tris)
  let count = 0
  for (let t = 0; t < tris; t++) {
    const r = find(t * 3)
    if (id[r]! < 0) id[r] = count++
    of[t] = id[r]!
  }
  return { of, count }
}

/** 一件的形狀：長軸方向、中心、三個方向的大小、是不是圓的 */
interface Shape {
  readonly long: number
  readonly short: number
  readonly height: number
  /** 直立的圓柱：牆面朝很多個方向 */
  readonly round: boolean
}

function kindOf(s: Shape, onGround: boolean): number {
  if (s.round) return s.height > 2 && s.long > 1.5 ? STRUCTURE.tank : STRUCTURE.plain
  if (s.height < 1.2 && s.short > 6 && !onGround) return STRUCTURE.roof
  if (s.long > 10 && s.short > 6 && s.height > 3) return STRUCTURE.hall
  if (onGround && s.long > 4.5 && s.long < 14 && s.short > 3.5 && s.height > 2 && s.height < 5.5) return STRUCTURE.hut
  if (s.long > 8 && s.short < 3.5) return STRUCTURE.pipe
  return STRUCTURE.plain
}

/**
 * 替一顆非索引的幾何加上 `surfAt`、`surfKind` 兩個屬性，回傳落在地上的每一件的接觸範圍。
 *
 * @param forced 整顆都是同一種（木箱、營房、車輛）。省略 = 照形狀認
 */
export function markStructures(g: BufferGeometry, forced?: number): Footprints {
  if (g.index !== null) throw new Error('markStructures：只收非索引的幾何')
  const p = g.getAttribute('position').array
  const tris = p.length / 9
  const { of, count } = pieces(p, tris)
  const box = new Box3().setFromBufferAttribute(g.getAttribute('position') as BufferAttribute)

  // 每個三角形的法線（長度 = 兩倍面積）
  const nrm = new Float32Array(tris * 3)
  // 每一件的長軸：面積最大的那片直立面；沒有直立面的取最長的水平邊
  const best = new Float32Array(count)
  const ax = new Float32Array(count), az = new Float32Array(count)
  const flat = new Uint8Array(count).fill(1)
  for (let t = 0; t < tris; t++) {
    const o = t * 9, c = of[t]!
    const ux = p[o + 3]! - p[o]!, uy = p[o + 4]! - p[o + 1]!, uz = p[o + 5]! - p[o + 2]!
    const vx = p[o + 6]! - p[o]!, vy = p[o + 7]! - p[o + 1]!, vz = p[o + 8]! - p[o + 2]!
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    nrm[t * 3] = nx; nrm[t * 3 + 1] = ny; nrm[t * 3 + 2] = nz
    const h = Math.hypot(nx, nz)
    if (h > Math.abs(ny) * 4) {
      if (flat[c] === 1) { flat[c] = 0; best[c] = 0 }
      if (h > best[c]!) { best[c] = h; ax[c] = -nz / h; az[c] = nx / h }
    } else if (flat[c] === 1) {
      const l = Math.hypot(ux, uz)
      if (l > best[c]!) { best[c] = l; ax[c] = ux / l; az[c] = uz / l }
    }
  }
  // 沿長軸、短軸、高度的範圍，與直立面偏離兩軸的面積
  const lo = new Float32Array(count * 3).fill(Infinity), hi = new Float32Array(count * 3).fill(-Infinity)
  const wall = new Float32Array(count), skew = new Float32Array(count)
  for (let t = 0; t < tris; t++) {
    const c = of[t]!, cx = ax[c]!, cz = az[c]!
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3
      const a = p[o]! * cx + p[o + 2]! * cz, b = p[o + 2]! * cx - p[o]! * cz, y = p[o + 1]!
      const i = c * 3
      if (a < lo[i]!) lo[i] = a
      if (a > hi[i]!) hi[i] = a
      if (b < lo[i + 1]!) lo[i + 1] = b
      if (b > hi[i + 1]!) hi[i + 1] = b
      if (y < lo[i + 2]!) lo[i + 2] = y
      if (y > hi[i + 2]!) hi[i + 2] = y
    }
    const nx = nrm[t * 3]!, nz = nrm[t * 3 + 2]!, h = Math.hypot(nx, nz)
    if (h > Math.abs(nrm[t * 3 + 1]!) * 4) {
      wall[c] = wall[c]! + h
      const d = Math.abs(nx * cx + nz * cz) / h
      if (d > 0.2 && d < 0.97) skew[c] = skew[c]! + h
    }
  }

  const kind = new Uint8Array(count), round = new Uint8Array(count)
  const marks: number[] = []
  for (let c = 0; c < count; c++) {
    const i = c * 3
    const a = hi[i]! - lo[i]!, b = hi[i + 1]! - lo[i + 1]!, height = hi[i + 2]! - lo[i + 2]!
    round[c] = wall[c]! > 0 && skew[c]! > wall[c]! * 0.3 && Math.min(a, b) > Math.max(a, b) * 0.7 ? 1 : 0
    const onGround = lo[i + 2]! < box.min.y + TOUCH
    kind[c] = forced ?? kindOf({ long: Math.max(a, b), short: Math.min(a, b), height, round: round[c] === 1 }, onGround)
    if (onGround && height > TOUCH_HEIGHT && Math.min(a, b) > TOUCH_WIDTH) {
      const ma = (lo[i]! + hi[i]!) / 2, mb = (lo[i + 1]! + hi[i + 1]!) / 2
      footprint(marks, {
        x: ma * ax[c]! - mb * az[c]!, y: lo[i + 2]!, z: ma * az[c]! + mb * ax[c]!,
        yaw: Math.atan2(-az[c]!, ax[c]!), halfX: a / 2, halfZ: b / 2, height, round: round[c] === 1,
      })
    }
  }

  const at = new Int16Array(tris * 12)
  const tag = new Uint8Array(tris * 12)
  for (let t = 0; t < tris; t++) {
    const c = of[t]!, i = c * 3, cx = ax[c]!, cz = az[c]!
    const nx = nrm[t * 3]!, ny = nrm[t * 3 + 1]!, nz = nrm[t * 3 + 2]!, h = Math.hypot(nx, nz)
    const top = Math.abs(ny) > h * 0.25
    const ma = (lo[i]! + hi[i]!) / 2, mb = (lo[i + 1]! + hi[i + 1]!) / 2
    const la = hi[i]! - lo[i]!, lb = hi[i + 1]! - lo[i + 1]!, height = hi[i + 2]! - lo[i + 2]!
    // 直立面朝長軸的方向 = 山牆那一面，沿短軸量
    const end = Math.abs(nx * cx + nz * cz) > h * 0.7071
    const r = (la + lb) / 4
    // 圓柱：三個頂點的角度都從這個三角形的方向起算，跨過 ±π 也連續
    const mid = Math.atan2(nx * -cz + nz * cx, nx * cx + nz * cz)
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, w = (t * 3 + k) * 4
      const a = p[o]! * cx + p[o + 2]! * cz - ma, b = p[o + 2]! * cx - p[o]! * cz - mb, y = p[o + 1]! - lo[i + 2]!
      let u: number, v = y, across: number, up = height
      if (top) {
        // 沿長邊是 u、順著坡往下是 v
        const swap = lb > la
        u = swap ? b : a; v = swap ? a : b; across = swap ? lb : la; up = swap ? la : lb
      } else if (round[c] === 1) {
        let d = Math.atan2(b, a) - mid
        d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI
        u = (mid + d) * r; across = 2 * Math.PI * r
      } else {
        u = end ? b : a; across = end ? lb : la
      }
      at[w] = i16(u); at[w + 1] = i16(v); at[w + 2] = i16(across); at[w + 3] = i16(up)
      tag[w] = kind[c]!
      tag[w + 1] = (Math.imul(c + 1, 0x9e3779b1) >>> 24)
      tag[w + 2] = top ? 1 : 0
      tag[w + 3] = !top && end ? 1 : 0
    }
  }
  g.setAttribute('surfAt', new BufferAttribute(at, 4))
  g.setAttribute('surfKind', new BufferAttribute(tag, 4))
  return marks
}

const VERTEX_PARS = `
attribute vec4 surfAt;
attribute vec4 surfKind;
varying vec2 vSurfAt;
flat varying vec2 vSurfSize;
flat varying vec4 vSurfKind;
`
const VERTEX = `
vSurfAt = surfAt.xy / ${UNIT.toFixed(1)};
vSurfSize = surfAt.zw / ${UNIT.toFixed(1)};
vSurfKind = surfKind;
`

const PARS = `
varying vec2 vSurfAt;
flat varying vec2 vSurfSize;
flat varying vec4 vSurfKind;
uniform highp sampler2DArray uDetail;
uniform float uDetailOn;
float surfBand(float d, float halfW, float px) { return clamp((halfW - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * halfW / px); }
float surfRect(vec2 d, vec2 halfS, vec2 px) { return surfBand(d.x, halfS.x, px.x) * surfBand(d.y, halfS.y, px.y); }
float surfHash(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233)) + vSurfKind.y * 0.61) * 43758.5453); }
// 每隔 every 公尺一條線；看不清間隔時淡成 0
float surfLine(float u, float every, float halfW, float px) {
  return surfBand((fract(u / every + 0.5) - 0.5) * every, halfW, px) * (1.0 - smoothstep(0.25, 0.7, px / every));
}
`

const is = (k: number): string => `abs(kind - ${k.toFixed(1)}) < 0.5`
const G = DETAIL_LAYER.gravel.toFixed(1)

const COLOR = `
if (uDetailOn > 0.5) {
  float kind = vSurfKind.x;
  float seed = vSurfKind.y / 255.0;
  bool top = vSurfKind.z > 0.5;
  vec2 fp = vSurfAt;
  vec2 size = vSurfSize;
  vec2 px = max(fwidth(fp), vec2(1.0e-4));
  vec2 off = vec2(seed * 7.0, seed * 13.0);
  float big = texture(uDetail, vec3(fp / 23.0 + off, ${G})).b * 2.0 - 1.0;
  float fine = texture(uDetail, vec3(fp.yx / 5.3 + off.yx, ${G})).b * 2.0 - 1.0;
  // 順著水往下流的方向拉長：鐵鏽與水漬
  float run = texture(uDetail, vec3(fp.x / 6.1 + off.x, fp.y / 74.0 + off.y, ${G})).b * 2.0 - 1.0;
  float tone = big * 0.6 + fine * 0.45;
  vec3 col = diffuseColor.rgb;
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 rust = vec3(0.17, 0.068, 0.03) * (0.55 + 2.2 * lum);
  float high = clamp(fp.y / max(size.y, 0.1), 0.0, 1.0);
  col *= 1.0 + tone * 0.55;
  if (${is(STRUCTURE.tank)}) {
    if (!top) {
      col *= 1.0 - 0.4 * surfLine(fp.y, 2.6, 0.06, px.y);
      col *= 1.0 - 0.25 * surfLine(fp.x + floor(fp.y / 2.6) * 1.7, 5.2, 0.04, px.x);
      float stain = smoothstep(0.02, 0.42, run + 0.35 * high * high + 0.45 * big - 0.1);
      col = mix(col, rust, stain * 0.7);
      col = mix(col, rust * 0.8, (1.0 - smoothstep(0.0, 1.8 + tone, fp.y)) * 0.6);
    } else col = mix(col, rust, smoothstep(0.1, 0.5, tone + 0.1) * 0.5);
  } else if (${is(STRUCTURE.pipe)}) {
    float part = floor(fp.x / 7.0);
    col *= 0.86 + 0.28 * surfHash(vec2(part, 1.0)) * (1.0 - smoothstep(0.2, 0.6, px.x / 7.0)) + 0.14 * smoothstep(0.2, 0.6, px.x / 7.0);
    col *= 1.0 - 0.45 * surfLine(fp.x, 7.0, 0.14, px.x);
    col = mix(col, rust, smoothstep(0.08, 0.5, big + fine * 0.5) * 0.6);
  } else if (${is(STRUCTURE.roof)} || (top && ${is(STRUCTURE.hall)})) {
    // 浪板一張一張疊上去：順坡的接縫，每一張深淺不同，鏽從接縫往下流
    vec2 sheet = vec2(floor(fp.x / 3.2), floor(fp.y / 6.4));
    float seen = 1.0 - smoothstep(0.2, 0.7, max(px.x / 3.2, px.y / 6.4));
    col *= 1.0 + (surfHash(sheet) - 0.5) * 0.34 * seen;
    col *= 1.0 - 0.32 * surfLine(fp.x, 3.2, 0.07, px.x) - 0.24 * surfLine(fp.y, 6.4, 0.07, px.y);
    col *= 1.0 + 0.1 * (abs(fract(fp.x / 0.8) - 0.5) * 4.0 - 1.0) * (1.0 - smoothstep(0.25, 0.6, px.x / 0.8));
    col = mix(col, rust, smoothstep(0.08, 0.45, run * 0.8 + big * 0.7) * 0.62);
  } else if (${is(STRUCTURE.hall)}) {
    // 一跨 6 m：跨與跨之間是柱，中間一扇大的格子窗
    vec3 plain = col;
    float bays = max(1.0, floor(size.x / 6.0 + 0.5));
    float w = size.x / bays;
    float g = (fp.x + 0.5 * size.x) / w;
    float dx = (fract(g) - 0.5) * w;
    float far = smoothstep(0.25, 0.7, px.x / w);
    col *= 1.0 - 0.35 * run * run - 0.3 * smoothstep(0.1, 0.5, run + big * 0.4);
    float pier = surfBand(0.5 * w - abs(dx), 0.35, px.x);
    col = mix(col, plain * 1.16, pier * (1.0 - far));
    vec2 halfS = vec2(min(1.9, 0.33 * w), size.y * 0.21);
    float dy = fp.y - size.y * 0.56;
    float glass = surfRect(vec2(dx, dy), halfS, px);
    float pick = surfHash(vec2(floor(g * 3.0), floor(dy * 0.9) + 40.0 * vSurfKind.w));
    vec3 pane = mix(vec3(0.02, 0.026, 0.03), vec3(0.1, 0.11, 0.105), step(0.72, pick) * (1.0 - far)) * (0.7 + 0.6 * pick);
    float bars = max(surfLine(dx, 0.75, 0.05, px.x), surfLine(dy, 0.9, 0.05, px.y));
    col = mix(col, mix(pane, plain * 0.7, bars), mix(glass, surfBand(dy, halfS.y, px.y) * 2.0 * halfS.x / w, far) * 0.92);
    col *= 1.0 - 0.3 * surfRect(vec2(dx, dy + halfS.y + 0.7), vec2(halfS.x * 0.9, 0.7), px) * (0.5 + run) * (1.0 - far);
    col *= mix(0.62, 1.0, smoothstep(0.0, 1.1, size.y - fp.y));
    col *= mix(vec3(0.56, 0.52, 0.47), vec3(1.0), smoothstep(0.0, 1.5 + tone, fp.y));
  } else if (${is(STRUCTURE.crate)}) {
    float board = floor(fp.y / 0.22);
    col *= 1.0 + (surfHash(vec2(board, vSurfKind.w)) - 0.5) * 0.36 * (1.0 - smoothstep(0.3, 0.8, px.y / 0.22));
    col *= 1.0 - 0.5 * surfLine(fp.y, 0.22, 0.012, px.y);
    vec2 rim = top ? 0.5 * size - abs(fp) : vec2(0.5 * size.x - abs(fp.x), min(fp.y, size.y - fp.y));
    col *= 1.0 + 0.22 * max(surfBand(rim.x, 0.1, px.x), surfBand(rim.y, 0.1, px.y));
    if (!top) col *= mix(0.6, 1.0, smoothstep(0.0, 0.4, fp.y));
  } else if (${is(STRUCTURE.hut)}) {
    if (top) {
      // 油毛氈一捲一捲鋪，接縫壓著木條
      col *= 1.0 + (surfHash(vec2(floor(fp.x / 1.1), 2.0)) - 0.5) * 0.4 * (1.0 - smoothstep(0.3, 0.8, px.x / 1.1));
      col *= 1.0 - 0.35 * surfLine(fp.x, 1.1, 0.05, px.x);
    } else {
      vec3 wood = col;
      col *= 1.0 + (surfHash(vec2(floor(fp.x / 0.24), 3.0)) - 0.5) * 0.34 * (1.0 - smoothstep(0.3, 0.8, px.x / 0.24));
      float eave = min(size.y, 2.8);
      float n = max(1.0, floor(size.x / 2.6));
      float w = size.x / n;
      float g = (fp.x + 0.5 * size.x) / w;
      vec2 d = vec2((fract(g) - 0.5) * w, fp.y - eave * 0.58);
      bool door = vSurfKind.w > 0.5 && floor(g) == floor(n * 0.5);
      if (door) d.y = fp.y - 1.0;
      vec2 halfS = door ? vec2(0.55, 1.0) : vec2(0.5, 0.42);
      float far = smoothstep(0.3, 0.8, px.x / w);
      vec3 pane = door ? wood * 0.4 : vec3(0.02, 0.025, 0.03);
      col = mix(col, wood * 1.5, surfRect(d, halfS + 0.1, px) * (1.0 - far));
      col = mix(col, pane, surfRect(d, halfS, px) * (1.0 - far * 0.6));
      if (!door) col = mix(col, wood * 1.4, surfRect(d, halfS, px) * max(surfBand(d.x, 0.03, px.x), surfBand(d.y, 0.03, px.y)) * (1.0 - far));
      col *= mix(0.6, 1.0, smoothstep(0.0, 0.6, eave - fp.y + (fp.y > eave ? 9.0 : 0.0)));
      col *= mix(vec3(0.6, 0.55, 0.48), vec3(1.0), smoothstep(0.0, 0.8 + tone * 0.4, fp.y));
    }
  } else if (!top) {
    col = mix(col, rust, smoothstep(0.12, 0.5, run + big * 0.4) * 0.4);
  }
  diffuseColor.rgb = max(col, vec3(0.0));
}
`

/** 替材質裝上細節。用它的幾何都要先經過 `markStructures`。`before` 是再改一次著色器 */
export function installStructureDetail(
  m: MeshStandardMaterial, key: string, before?: (shader: { vertexShader: string }) => void,
): void {
  m.onBeforeCompile = (shader) => {
    const { uDetail, uDetailOn } = groundDetailUniforms(4)
    Object.assign(shader.uniforms, { uDetail, uDetailOn })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${COLOR}`)
    before?.(shader)
  }
  m.customProgramCacheKey = () => `structure:${key}`
}
