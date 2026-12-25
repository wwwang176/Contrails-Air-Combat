import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial,
} from 'three'
import { FloraKind, pushFlora, type FloraSource } from '../core/floraBuffer'
import { CHANNEL_HALF, type WaterLine } from '../world/riverTypes'
import { RiverIndex } from '../world/riverIndex'
import { valueNoise } from './fields'
import { DETAIL_LAYER, groundDetailTexture } from './groundDetail'
import type { KeepOutZone } from './keepOutMask'

/**
 * # 河的算繪：水面、河廊排除、河岸林
 *
 * 【為什麼要河廊】河面鋪好之後最刺眼的變成田 —— 犁過的方格與樹籬一路壓到水邊，
 * 河看起來像畫在田上的一條線。真實的河廊是沒犁過的草地加一排沿岸的樹，而且田的
 * 格線在那裡會斷掉。兩岸的草地烘在地面裡（`floodplain.ts` 的 `buildGround`）。
 *
 * 【`polygonOffset` 不是抬高度】水面貼著地面，而投彈高度的深度解析度只剩公尺級
 * （遠平面 5,000 km）—— 靠抬高度會看得出它浮在田上。
 */

/**
 * 沒有河漫灘的河，兩岸草甸（不長樹籬、有河岸林）的半寬，m。地面的草甸色只鋪其中
 * 靠河的一段（`floodplain.ts` 的 `GROUND_SHARE`）
 */
export const MEADOW_HALF = 190
/** 樹籬、林地、村落被擋開的半寬（`keepOutMask.ts` 的 `corridorZone`），m。比草甸窄一點 */
export const CLEAR_HALF = 150
/** 河岸林的半寬帶：離中心線這個範圍內撒樹，m */
const TREE_NEAR = 55
const TREE_FAR = 145
/** 沿岸撒樹的間距，m */
const TREE_STEP = 22

/** 水面的顏色。十一月的內陸河是灰綠的，不是海那種藍 */
const WATER = 0x33454b
/**
 * 草甸的顏色。十一月沒犁過的河灘：枯草，色相偏黃但彩度壓到與田相近 —— 彩度高的
 * 話河谷整條看起來是綠的
 */
export const MEADOW = 0x6f6a56

/** 一條河、這一點的法線（往左岸） */
function normalAt(line: WaterLine, i: number): [number, number] {
  const n = line.points.length
  const a = line.points[Math.max(0, i - 1)]!
  const b = line.points[Math.min(n - 1, i + 1)]!
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz) || 1
  return [-dz / len, dx / len]
}

/** 中心線兩點之間再切幾段 */
const SUBDIVIDE = 4
/** 兩岸各自進出多少，m；沿河起伏的格寬，m */
const BANK_SWAY = 5
const BANK_CELL = 170
/** 網格比水面寬出去多少，m。碎岸線與淡出落在這一圈裡 */
const BANK_MARGIN = 6
/** 岸邊淺水的顏色：水薄，透出河底，比深水亮。與海面靠島變淺同一個感覺，但河水濁、不偏綠 */
const SHALLOW = 0x53666a
/** 從水邊到完全變深要多寬，m */
const SHALLOW_WIDTH = 20
/** 兩側岸帶各多寬，m：變淺的範圍加上碎岸線往裡推的量，再往裡是單色的深水 */
const BANK_STRIP = SHALLOW_WIDTH + BANK_MARGIN
/** 水邊淡進地面要多寬，m */
const EDGE_FADE = 3
/** 半透明的那一圈到離岸多遠，m：碎岸線推到最裡面時，淡出也剛好走完 */
const EDGE_STRIP = EDGE_FADE + BANK_MARGIN
/** 水紋的坡度。緩流的河，很淺 */
const RIPPLE = 0.14
/** 天空倒影的強度，1 是平靜的鏡面 */
const SKY_REFLECT = 0.35

/** 修順岸線時，畫的中心線最多離資料的中心線多遠，m。再遠的話水會漫到岸邊的樹 */
const BEND_SHIFT = 8

/**
 * 畫水面用的中心線：每一點往左右兩點的中間靠，折角分給前後幾段。河端不動。**只有水面網格用** ——
 * 樹、河漫灘、落水判定都照資料的中心線
 */
function easeBends(line: WaterLine): WaterLine {
  const p = line.points
  const points = p.map((q, i): [number, number] => {
    if (i === 0 || i === p.length - 1) return [q[0], q[1]]
    const dx = (p[i - 1]![0] + p[i + 1]![0]) / 4 - q[0] / 2
    const dz = (p[i - 1]![1] + p[i + 1]![1]) / 4 - q[1] / 2
    const k = Math.min(1, BEND_SHIFT / Math.max(Math.hypot(dx, dz), 1e-6))
    return [q[0] + dx * k, q[1] + dz * k]
  })
  return { ...line, points }
}

/** 兩點之間照 Catmull–Rom 曲線補點：經過原本的每一點，轉彎連續。水面高度線性內插 */
function subdivide(line: WaterLine): WaterLine {
  const p = line.points
  const points: [number, number][] = []
  const level: number[] = []
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[Math.max(0, i - 1)]!, b = p[i]!, c = p[i + 1]!, d = p[Math.min(p.length - 1, i + 2)]!
    for (let k = 0; k < SUBDIVIDE; k++) {
      const t = k / SUBDIVIDE
      const at = (n: 0 | 1): number => b[n] + 0.5 * t * (c[n] - a[n]
        + t * (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n] + t * (3 * (b[n] - c[n]) + d[n] - a[n])))
      points.push([at(0), at(1)])
      level.push(line.level[i]! + (line.level[i + 1]! - line.level[i]!) * t)
    }
  }
  points.push([p[p.length - 1]![0], p[p.length - 1]![1]])
  level.push(line.level[p.length - 1]!)
  return { ...line, points, level }
}

/** 水紋的時間，秒。`updateRiver` 每幀寫 */
const flow = { value: 0 }

/** 每幀叫：水紋慢慢漂 */
export function updateRiver(time: number): void {
  flow.value = time
}

/**
 * 水面的材質。離岸多遠（`aBank`，m）決定變淺的程度，岸線照地面細節的貼圖歪幾公尺，水紋只動法線。
 *
 * 【半透明的只有水邊那一圈】`body` 是離岸 `EDGE_STRIP` 以內的整片水，不透明、先畫，底下的地面
 * 不必再算 —— 整條岸帶都半透明的話，水面的成本大半是被它蓋住的地。水邊那一圈排在半透明物件的
 * 最前面，排在後面會蓋掉前方的雲與煙
 */
function waterMaterial(body: boolean): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: WATER, roughness: 0.22, metalness: 0.12, transparent: !body, depthWrite: true,
    polygonOffset: true, polygonOffsetFactor: body ? -5 : -4, polygonOffsetUnits: body ? -12 : -8,
  })
  const shallow = new Color(SHALLOW)
  m.onBeforeCompile = (shader) => {
    shader.uniforms['uDetail'] = { value: groundDetailTexture(4) }
    shader.uniforms['uShallow'] = { value: shallow }
    shader.uniforms['uFlow'] = flow
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aBank; varying float vBank; varying vec2 vRiver;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBank = aBank; vRiver = (modelMatrix * vec4(transformed, 1.0)).xz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vBank; varying vec2 vRiver; uniform vec3 uShallow; uniform float uFlow; uniform highp sampler2DArray uDetail;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  // 遠處貼圖的 mip 自己把碎邊淡掉
  float d = vBank + clamp((texture(uDetail, vec3(vRiver / 53.0, 0.0)).w - 0.5) * 11.0, -${BANK_MARGIN.toFixed(1)}, ${BANK_MARGIN.toFixed(1)});
  diffuseColor.rgb = mix(uShallow, diffuseColor.rgb, smoothstep(0.0, ${SHALLOW_WIDTH.toFixed(1)}, d));
${body ? '' : `  diffuseColor.a *= smoothstep(0.0, ${EDGE_FADE.toFixed(1)}, d);
  if (diffuseColor.a < 0.004) discard;`}
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 s = (texture(uDetail, vec3((vRiver + vec2(0.35, 0.2) * uFlow) / 37.0, ${DETAIL_LAYER.snow.toFixed(1)})).xy - 0.5) * ${RIPPLE.toFixed(3)};
  normal = normalize(normal - (viewMatrix * vec4(s.x, 0.0, s.y, 0.0)).xyz);
}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#ifdef USE_FOG
{
  // 天空的倒影：越平視越亮。天邊的顏色就是霧色
  float f = 0.02 + 0.98 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 5.0);
  totalEmissiveRadiance += fogColor * f * ${SKY_REFLECT.toFixed(2)};
}
#endif`)
  }
  m.customProgramCacheKey = () => `riverWater:${body ? 'body' : 'edge'}`
  return m
}

/** 河端離另一條河多近就接過去，m */
const JOIN_REACH = 130

/**
 * 河端接到最近的另一條河的中心線上。支流的端點落在主河資料的轉角，主河每 60 m 取樣時轉角被切掉，
 * 兩邊差幾十公尺，中間露出一塊地。只有水面網格用
 */
function joinEnds(line: WaterLine, lines: readonly WaterLine[]): WaterLine {
  const points = [...line.points]
  const level = [...line.level]
  for (const head of [true, false]) {
    const e = line.points[head ? 0 : line.points.length - 1]!
    let best = JOIN_REACH
    let at: [number, number] | null = null
    let y = 0
    for (const o of lines) {
      if (o === line) continue
      for (let i = 0; i + 1 < o.points.length; i++) {
        const a = o.points[i]!, b = o.points[i + 1]!
        const dx = b[0] - a[0], dz = b[1] - a[1]
        const t = Math.max(0, Math.min(1, ((e[0] - a[0]) * dx + (e[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
        const d = Math.hypot(a[0] + dx * t - e[0], a[1] + dz * t - e[1])
        if (d < best) {
          best = d
          at = [a[0] + dx * t, a[1] + dz * t]
          y = o.level[i]! + (o.level[i + 1]! - o.level[i]!) * t
        }
      }
    }
    if (at === null || best < 1) continue
    if (head) { points.unshift(at); level.unshift(y) } else { points.push(at); level.push(y) }
  }
  return { ...line, points, level }
}

/** 兩段河的岸相隔不到 `GAP_FILL` 就各自加寬 `GAP_WIDEN` 疊起來，m；同一條河要隔 `GAP_APART` 個取樣點才算兩段 */
const GAP_FILL = 14
const GAP_WIDEN = 24
const GAP_APART = 4
/** 加寬沿河往前後各漸變幾個頂點。突然變寬的話岸線會有缺角 */
const GAP_EASE = 8

/** 這一岸外面緊鄰著另一段河嗎。急轉彎的兩段河並排時，中間會剩一條細長的土 */
function facesWater(x: number, z: number, own: WaterLine, at: number, lines: readonly WaterLine[]): boolean {
  const r = CHANNEL_HALF + GAP_FILL
  for (const o of lines) {
    for (let i = 0; i < o.points.length; i++) {
      if (o === own && Math.abs(i - at) < GAP_APART) continue
      const dx = o.points[i]![0] - x, dz = o.points[i]![1] - z
      if (dx * dx + dz * dz < r * r) return true
    }
  }
  return false
}

/** 左右兩岸每個頂點加寬多少，m。`lead` 是接河端時在前面多補了幾個取樣點 */
function gapWiden(line: WaterLine, source: WaterLine, lead: number, lines: readonly WaterLine[]): [number[], number[]] {
  const reach = CHANNEL_HALF + GAP_FILL
  const side = (s: 1 | -1): number[] => {
    const raw = line.points.map((p, i) => {
      const [nx, nz] = normalAt(line, i)
      return facesWater(p[0] + nx * reach * s, p[1] + nz * reach * s, source, i / SUBDIVIDE - lead, lines) ? GAP_WIDEN : 0
    })
    return raw.map((_, i) => {
      let sum = 0
      for (let d = -GAP_EASE; d <= GAP_EASE; d++) {
        sum += raw[Math.max(0, Math.min(raw.length - 1, i + d))]! * (GAP_EASE + 1 - Math.abs(d))
      }
      return sum / (GAP_EASE + 1) ** 2
    })
  }
  return [side(1), side(-1)]
}

/** 河的兩端往外多畫幾公尺。兩條河頭尾相接、方向差幾度時，只畫到端點的話外側會裂開一條縫 */
const END_LAP = 6

function lapEnds(line: WaterLine): WaterLine {
  const p = line.points
  const past = (e: readonly [number, number], q: readonly [number, number]): [number, number] => {
    const k = END_LAP / (Math.hypot(e[0] - q[0], e[1] - q[1]) || 1)
    return [e[0] + (e[0] - q[0]) * k, e[1] + (e[1] - q[1]) * k]
  }
  const n = p.length
  return {
    ...line,
    points: [past(p[0]!, p[1]!), ...p, past(p[n - 1]!, p[n - 2]!)],
    level: [line.level[0]!, ...line.level, line.level[n - 1]!],
  }
}

/** 離岸每一公尺水面高多少，m。急彎內側水面疊到自己時，深的那一片在上面，淺色的岸帶不會浮出來 */
const CROWN = 0.02

/**
 * 把每一站第 `col` 與 `col + 1` 點之間鋪成三角形，接進 `out`。`base` 是第一站的頂點、`n` 站、
 * 每站 `stride` 點由左到右。
 *
 * 【捲繞方向】逆時針是「左、下一個左、右」。反過來的話法線朝下，整條河會被背面剔除 ——
 * 而畫面上就是**什麼都沒有**，不是一條黑帶子。
 *
 * 【急彎的內側要翻回來】彎得比半寬還急時，內側岸線的次序倒過來、三角形翻面。換捲繞照樣鋪 ——
 * 丟掉的話河在彎道斷成兩截
 */
function stitch(pos: readonly number[], base: number, n: number, stride: number, col: number, out: number[]): void {
  for (let i = 0; i + 1 < n; i++) {
    const k = base + i * stride + col
    for (const [a, b, c] of [[k, k + stride, k + 1], [k + 1, k + stride, k + stride + 1]] as const) {
      const ux = pos[b * 3]! - pos[a * 3]!
      const uz = pos[b * 3 + 2]! - pos[a * 3 + 2]!
      const vx = pos[c * 3]! - pos[a * 3]!
      const vz = pos[c * 3 + 2]! - pos[a * 3 + 2]!
      const up = uz * vx - ux * vz
      if (up > 0) out.push(a, b, c)
      else if (up < 0) out.push(a, c, b)
    }
  }
}

/** 低檔位的水面：照資料的折線、等寬、單色，一種材質（`quality.ts` 的 `fineRiver`） */
export function buildPlainRiverWater(lines: readonly WaterLine[]): Mesh<BufferGeometry, MeshStandardMaterial> {
  const pos: number[] = []
  const idx: number[] = []
  for (const source of lines) {
    const line = lapEnds(joinEnds(source, lines))
    const base = pos.length / 3
    for (let i = 0; i < line.points.length; i++) {
      const [nx, nz] = normalAt(line, i)
      const p = line.points[i]!
      for (const side of [CHANNEL_HALF, -CHANNEL_HALF]) pos.push(p[0] + nx * side, line.level[i]!, p[1] + nz * side)
    }
    stitch(pos, base, line.points.length, 2, 0, idx)
  }
  const mesh = new Mesh(waterGeometry(pos, idx), new MeshStandardMaterial({
    color: WATER, roughness: 0.22, metalness: 0.12,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  }))
  mesh.renderOrder = -10
  mesh.name = 'riverWater'
  return mesh
}

function waterGeometry(pos: readonly number[], idx: readonly number[]): BufferGeometry {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  geo.setIndex([...idx])
  // 【法線一律朝上】急彎內側的三角形又細又疊，照面算的法線會歪，水面上多一條亮線
  const up = new Float32Array(pos.length)
  for (let i = 1; i < up.length; i += 3) up[i] = 1
  geo.setAttribute('normal', new BufferAttribute(up, 3))
  geo.computeBoundingSphere()
  return geo
}

/** 畫出來的一條河：修順、接好河端的中心線，與每一點左右兩岸的半寬（不含淡出的那一圈），m */
interface DrawnRiver {
  readonly line: WaterLine
  readonly left: readonly number[]
  readonly right: readonly number[]
}

/** 同一組河只算一次：排除樹與鋪水面都要，算一次約 0.1 秒 */
const drawnCache = new WeakMap<readonly WaterLine[], DrawnRiver[]>()

function drawnRivers(lines: readonly WaterLine[]): DrawnRiver[] {
  const cached = drawnCache.get(lines)
  if (cached !== undefined) return cached
  const drawn = lines.map((source) => {
    const joined = joinEnds(source, lines)
    const lead = joined.points[0] === source.points[0] ? 0 : 1
    const line = lapEnds(subdivide(easeBends(joined)))
    const [widenL, widenR] = gapWiden(line, source, lead + 1 / SUBDIVIDE, lines)
    const half = (widen: readonly number[], seed: number): number[] => line.points.map((p, i) =>
      widen[i]! + CHANNEL_HALF + BANK_SWAY * (2 * valueNoise(p[0], p[1], BANK_CELL, seed) - 1))
    return { line, left: half(widenL, 0x3b1d), right: half(widenR, 0x6e57) }
  })
  drawnCache.set(lines, drawn)
  return drawn
}

/** 樹離水邊至少多遠，m */
const TREE_BANK = 3

/**
 * 畫出來的水面加上 `TREE_BANK`：這裡不長樹。樹照資料的中心線撒，而畫的河修順過、兩岸有進出、
 * 緊鄰的兩段河之間會補滿，急彎與匯流口離資料的中心線可以差幾十公尺。低檔位的水面照資料的
 * 中心線畫，也一起擋。
 */
export function riverWaterZone(lines: readonly WaterLine[]): KeepOutZone {
  // 【水面高度的欄位放半寬】`levelNear` 沿最近的那一段內插，查到的就是那裡的半寬
  const wide = [
    ...drawnRivers(lines).map(({ line, left, right }) => ({
      ...line, level: left.map((l, i) => Math.max(l, right[i]!) + TREE_BANK),
    })),
    ...lines.map((source) => {
      const l = lapEnds(joinEnds(source, lines))
      return { ...l, level: l.points.map(() => CHANNEL_HALF + TREE_BANK) }
    }),
  ]
  // 【一條河一份索引】匯流口兩條河的半寬不同，混在一起查到的是最近那一條的半寬，不是最寬的
  const parts = wide.map((l) => new RiverIndex([l], Math.max(...l.level)))
  return {
    test: (x, z) => parts.some((p) => p.distance(x, z) < p.levelNear(x, z)),
    near: (x0, z0, x1, z1) => parts.some((p) => p.mayReach(x0, z0, x1, z1)),
  }
}

/** 沿中心線鋪一條帶狀的水面 */
export function buildRiverWater(lines: readonly WaterLine[]): Mesh<BufferGeometry, MeshStandardMaterial[]> {
  const pos: number[] = []
  const bank: number[] = []
  const body: number[] = []
  const edge: number[] = []
  const drawn = drawnRivers(lines)
  // 【離岸距離要看整條河】急彎內側與匯流口，這一站的水邊落在另一段河的水裡；只看自己這一站的話，
  // 河中間會冒出淺色的碎塊。扣掉 `BANK_SWAY`，平直的地方不會蓋掉岸線的進出
  const index = new RiverIndex(drawn.map((d) => d.line), CHANNEL_HALF + BANK_MARGIN)
  const depthIn = (x: number, z: number, own: number): number =>
    Math.min(BANK_STRIP, Math.max(own, CHANNEL_HALF - BANK_SWAY - index.distance(x, z)))
  for (const { line, left: halfL, right: halfR } of drawn) {
    const base = pos.length / 3
    const n = line.points.length
    for (let i = 0; i < n; i++) {
      const [nx, nz] = normalAt(line, i)
      const p = line.points[i]!
      const y = line.level[i]!
      const left = halfL[i]!
      const right = halfR[i]!
      // 由左到右：左水邊外、淡出內緣、岸帶內緣，右邊對稱
      for (const [half, side, own] of [
        [left, 1, -BANK_MARGIN], [left, 1, EDGE_STRIP], [left, 1, BANK_STRIP],
        [right, -1, BANK_STRIP], [right, -1, EDGE_STRIP], [right, -1, -BANK_MARGIN],
      ] as const) {
        const x = p[0] + nx * (half - own) * side
        const z = p[1] + nz * (half - own) * side
        const d = depthIn(x, z, own)
        pos.push(x, y + d * CROWN, z)
        bank.push(d)
      }
    }
    for (let col = 0; col < 5; col++) stitch(pos, base, n, 6, col, col === 0 || col === 4 ? edge : body)
  }
  const geo = waterGeometry(pos, [...body, ...edge])
  geo.setAttribute('aBank', new BufferAttribute(new Float32Array(bank), 1))
  geo.addGroup(0, body.length, 0)
  geo.addGroup(body.length, edge.length, 1)
  const mesh = new Mesh(geo, [waterMaterial(true), waterMaterial(false)])
  mesh.renderOrder = -10
  mesh.name = 'riverWater'
  return mesh
}

/**
 * 河岸林：沿著中心線兩側撒闊葉樹與灌木。只撒 `within` 這個方框之內 ——
 * 植被只畫到鏡頭周圍幾公里，延伸段再往外撒是白算。
 *
 * 【位置只由全域索引決定】與農地那三支同一條鐵律 —— 位置若跟著「現在畫到
 * 哪一格」變，同一棵樹在相鄰的兩格會長在兩個地方。這裡的索引是
 * 「第幾條河、第幾站、左右哪一邊」，與視窗無關。
 */
export function riverBankFlora(lines: readonly WaterLine[], within: number): FloraSource {
  /**
   * 站址預先算好、**依格分桶**，`FloraSource` 每一格只看自己那幾桶。不分桶的話
   * 每一格都把整條河幾千個站址掃一遍 —— 離河幾公里的格也一樣
   */
  const spots: { x: number; z: number; rot: number; scale: number; kind: FloraKind }[] = []
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!
    const n = line.points.length
    let carry = 0
    for (let i = 0; i + 1 < n; i++) {
      const a = line.points[i]!
      const b = line.points[i + 1]!
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) continue
      const nx = -dz / len
      const nz = dx / len
      for (let d = TREE_STEP - carry; d < len; d += TREE_STEP) {
        const t = d / len
        const px = a[0] + dx * t
        const pz = a[1] + dz * t
        if (Math.abs(px) > within || Math.abs(pz) > within) continue
        for (const side of [-1, 1]) {
          // 【雜湊只吃全域索引】li、i、d 的整數化與 side，與視窗無關
          let h = (li * 0x9e3779b1 + i * 0x85ebca6b + Math.round(d) * 0x27d4eb2d
            + (side + 2) * 0x165667b1) >>> 0
          h = ((h ^ (h >>> 15)) * 0x2545f491) >>> 0
          h = (h ^ (h >>> 13)) >>> 0
          // 三成的站不長，否則是一排等距的行道樹
          if ((h & 0xff) < 78) continue
          const off = TREE_NEAR + (((h >>> 8) & 0xff) / 255) * (TREE_FAR - TREE_NEAR)
          const jitter = (((h >>> 16) & 0xff) / 255 - 0.5) * TREE_STEP
          spots.push({
            x: px + nx * off * side + (dx / len) * jitter,
            z: pz + nz * off * side + (dz / len) * jitter,
            rot: (((h >>> 20) & 0xff) / 255) * Math.PI * 2,
            scale: 0.8 + (((h >>> 24) & 0x3f) / 63) * 0.7,
            kind: ((h >>> 6) & 0x3) === 0 ? FloraKind.Bush : FloraKind.BroadTree,
          })
        }
      }
      carry = (carry + len) % TREE_STEP
    }
  }
  const buckets = new Map<number, typeof spots>()
  const key = (i: number, j: number): number => (i + 65536) * 131072 + (j + 65536)
  for (const s of spots) {
    const k = key(Math.floor(s.x / BANK_BUCKET), Math.floor(s.z / BANK_BUCKET))
    const list = buckets.get(k)
    if (list === undefined) buckets.set(k, [s])
    else list.push(s)
  }
  return (x0, z0, x1, z1, heightAt, out) => {
    for (let j = Math.floor(z0 / BANK_BUCKET); j * BANK_BUCKET < z1; j++) {
      for (let i = Math.floor(x0 / BANK_BUCKET); i * BANK_BUCKET < x1; i++) {
        const list = buckets.get(key(i, j))
        if (list === undefined) continue
        for (const s of list) {
          if (s.x < x0 || s.x >= x1 || s.z < z0 || s.z >= z1) continue
          pushFlora(out, s.x, heightAt(s.x, s.z), s.z, s.rot, s.scale, 0.5, s.kind)
        }
      }
    }
  }
}

/** 河岸林站址分桶的格寬，m */
const BANK_BUCKET = 250

/** 一整組河：中心線（含延伸段）與索引。`terrain.ts` 吃這一份 */
export interface RiverSet {
  readonly lines: readonly WaterLine[]
  /** 查詢半徑要蓋得住草甸：植被過濾問到 `CLEAR_HALF`、水面問到 `CHANNEL_HALF` */
  readonly index: RiverIndex
}

export function createRiverSet(lines: readonly WaterLine[]): RiverSet {
  return { lines, index: new RiverIndex(lines, MEADOW_HALF) }
}

/** 水面，掛在一個群組底下。兩岸的草甸烘在地面裡（`floodplain.ts` 的 `buildGround`） */
export function buildRiverMeshes(set: RiverSet, fine = true): Group {
  const g = new Group()
  g.name = 'river'
  g.add(fine ? buildRiverWater(set.lines) : buildPlainRiverWater(set.lines))
  return g
}

/** 換檔位：群組留在原地，水面換成另一種 */
export function setRiverFine(g: Group, set: RiverSet, fine: boolean): void {
  disposeRiverMeshes(g)
  g.clear()
  g.add(fine ? buildRiverWater(set.lines) : buildPlainRiverWater(set.lines))
}

export function disposeRiverMeshes(g: Group): void {
  for (const o of g.children) {
    const m = o as Mesh
    m.geometry.dispose()
    for (const w of [m.material].flat()) w.dispose()
  }
}
