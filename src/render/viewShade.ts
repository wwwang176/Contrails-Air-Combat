import { hypot2, hypot3 } from '../core/math'
import {
  ClampToEdgeWrapping, Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat,
  Vector2, Vector3, type BufferGeometry,
} from 'three'
import { CROWN_SPAN, createFloraGeometries, disposeFloraGeometries, pointColorOf, type PointPool } from './floraShapes'
import { LeafPart, SEASON_CLIMATE, VARIANTS, type Climate } from './floraTrees'
import { crownShade, LEAF_THROUGH, LEAF_THROUGH_POWER } from './floraDetail'
import { DAY_PALETTES, type DayPalette } from './timeOfDay'
import { TINT_RANGE } from './vegetationPolicy'
import type { Season } from './season'

/**
 * # 烘進地面的林子照此刻的燈算亮度
 *
 * 6 km 外的林子是地面上的一塊顏色；圈內的樹吃光照，而且看鏡頭在太陽哪一側：迎光看到
 * 背光面、背光看到受光面。那一塊顏色因此由一張表給：
 *
 * ```
 * 林子畫出來 = 樹冠色 × 明度 × 材質色 × 表(V)
 * 表(V)    = R(V) / (樹冠色 × 明度中值 × 材質色)
 * ```
 *
 * `R(V)` 是一個樹種的樹冠從方向 `V`（物件指向鏡頭）看過去每單位投影面積的平均輻射，
 * 面取立體樹的葉片法線（`crownFaces`）、轉向平均，與 three 標準材質的輸出同一個單位：
 *
 * ```
 * R(V) = Σ w·[albedo·(E(n) + 透光(V)) / π + 太陽·max(0, n·L)·GGX(n, V, L)] / Σ w
 * E(n) = 太陽·max(0, n·L) + mix(地色, 天色, ½ + ½·n.y)·半球 + 環境光
 * 透光 = 太陽·LEAF_THROUGH·max(0, −V·L)^LEAF_THROUGH_POWER
 * w    = 面積 · max(0, n·V) · 林子的遮擋
 * ```
 *
 * albedo 是樹冠色乘樹冠上下的明暗（`floraDetail.ts` 的 `crownShade`），與立體樹同一組常數。
 *
 * 材質色（色盤的時段倍率與染色）在表裡除掉，林子的亮度只由燈決定。
 *
 * 【查表】太陽開局後固定，表只與兩個數有關：c = 水平視線與太陽水平方向的夾角餘弦（迎光
 * 1、背光 −1）、s = 鏡頭的仰角正弦（物件指向鏡頭那條線的 y）。CPU 在 `setPalette` 時算
 * 一張，著色器查一次（`VIEW_SHADE_GLSL`）。
 */

/** 表的 c 方向幾格：c 由 −1（背光）到 1（迎光） */
export const VIEW_SHADE_COLS = 32
/** 表的 s 方向幾格：s 由 0（平視）到 1（正上方） */
export const VIEW_SHADE_ROWS = 16

/** 表的列：一個樹種一列 */
export const enum ViewShadeRow {
  Broad = 0,
  Cone = 1,
  Bush = 2,
}
export const VIEW_SHADE_CLASSES = 3

/** 每一列是哪一個點池的顏色 */
const ROW_POOL: readonly PointPool[] = ['broadPoint', 'conePoint', 'bushPoint']

/**
 * 植被材質（`createVegetationPools` 的 `MeshStandardMaterial`）的粗糙度。表裡的鏡面
 * 反射用同一個值
 */
export const FLORA_ROUGHNESS = 0.9

/**
 * 林子裡每公尺水平視線被樹冠擋掉的比例，1/m。
 *
 * 林子裡低角度看過去，後排樹冠的下半部被前排擋住，看到的多半是被照亮的上半部。每一面
 * 取樣點的權重乘 `exp(−σ·(樹頂 − y) / tan 仰角)`。
 *
 * 只套在闊葉、針葉；灌木多半在樹籬與林下，沒有成片的密度可校
 */
export const STAND_BLOCKING = 0.03

/** 轉向平均取幾個方位。實例的轉向是亂數 */
const YAWS = 16

/** 仰角正切的下限：平視時整面只剩最頂上那一點看得到 */
const MIN_TAN_ELEVATION = 0.02

/** 算表的一個面：法線、面積、顏色（線性）、面上取樣點在幾何最高點之下多深（m） */
export interface ShadeFace {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  readonly area: number
  readonly r: number
  readonly g: number
  readonly b: number
  readonly depth: readonly number[]
}

/** 三盞燈換成算表用的形式：都是線性、已乘強度；`sun` 指向光源 */
export interface ShadeLights {
  readonly sun: Vector3
  readonly sunColor: Color
  readonly sky: Color
  readonly ground: Color
  readonly ambient: Color
}

/** 與 `lighting.ts` 的 `applyLightPalette` 同一套換算 */
export function shadeLightsOf(p: DayPalette): ShadeLights {
  return {
    sun: new Vector3(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize(),
    sunColor: new Color(p.sunColor).multiplyScalar(p.sunIntensity),
    sky: new Color(p.hemiSky).multiplyScalar(p.hemiIntensity),
    ground: new Color(p.hemiGround).multiplyScalar(p.hemiIntensity),
    ambient: new Color(p.ambientColor).multiplyScalar(p.ambientIntensity),
  }
}

/**
 * 太陽在一面上的鏡面反射（BRDF × n·L），與 three 標準材質的 `BRDF_GGX` 同一條式子：
 * 非金屬 F0 = 0.04、F90 = 1，平面著色的法線在面內不變，粗糙度就是材質的值。沒有環境
 * 貼圖時天空光與環境光不產生鏡面反射，只有太陽這一項
 */
export function sunSpecular(nx: number, ny: number, nz: number, V: Vector3, L: Vector3): number {
  const nl = Math.max(0, nx * L.x + ny * L.y + nz * L.z)
  if (nl <= 0) return 0
  const nv = Math.max(0, nx * V.x + ny * V.y + nz * V.z)
  let hx = L.x + V.x
  let hy = L.y + V.y
  let hz = L.z + V.z
  const hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1
  hx /= hl
  hy /= hl
  hz /= hl
  const nh = Math.max(0, nx * hx + ny * hy + nz * hz)
  const vh = Math.max(0, V.x * hx + V.y * hy + V.z * hz)
  const alpha = FLORA_ROUGHNESS * FLORA_ROUGHNESS
  const a2 = alpha * alpha
  const fr = 0.04 + 0.96 * 2 ** ((-5.55473 * vh - 6.98316) * vh)
  const vis = 0.5 / Math.max(nl * Math.sqrt(a2 + (1 - a2) * nv * nv) + nv * Math.sqrt(a2 + (1 - a2) * nl * nl), 1e-6)
  const den = nh * nh * (a2 - 1) + 1
  const d = a2 / (Math.PI * den * den)
  return fr * vis * d * nl
}

/**
 * 一類物件轉向平均後由 `V` 看過去的平均輻射（線性，three 的輸出單位），寫進 `out`。
 *
 * 【分子分母各自加總再相除】遠處一個像素蓋好幾株轉向不同的樹，看到的是總輻射除以
 * 總投影面積，不是每個轉向的比值再平均。
 *
 * `blocking` 是林子的遮擋（`STAND_BLOCKING`），0 = 孤樹。`crownH` 是樹冠多高：給了就算樹冠上下的
 * 明暗與逆光的透光，0 = 不算（不是樹的東西）
 */
export function radianceOf(
  faces: readonly ShadeFace[], V: Vector3, L: ShadeLights, blocking: number, out: number[], crownH = 0,
): void {
  const tanE = Math.max(MIN_TAN_ELEVATION, V.y / Math.max(1e-9, hypot2(V.x, V.z)))
  let r = 0
  let g = 0
  let b = 0
  let den = 0
  const through = crownH > 0
    ? LEAF_THROUGH * Math.max(0, -(V.x * L.sun.x + V.y * L.sun.y + V.z * L.sun.z)) ** LEAF_THROUGH_POWER : 0
  for (const f of faces) {
    let vis = 1
    let shade = 1
    if (blocking > 0) {
      let s = 0
      for (const d of f.depth) s += Math.exp((-blocking * d) / tanE)
      vis = s / f.depth.length
    }
    if (crownH > 0) {
      // 被前排擋住的下半部較暗，也較看不到：明暗照同一個遮擋加權
      let s = 0
      let ws = 0
      for (const d of f.depth) {
        const k = blocking > 0 ? Math.exp((-blocking * d) / tanE) : 1
        s += k * crownShade(1 - d / crownH)
        ws += k
      }
      shade = ws > 0 ? s / ws : crownShade(1)
    }
    for (let y = 0; y < YAWS; y++) {
      const t = (y / YAWS) * Math.PI * 2
      const cs = Math.cos(t)
      const sn = Math.sin(t)
      // 實例轉向的寫法與 `vegetationRebuild.ts` 的矩陣相同：繞 Y 轉
      const nx = f.nx * cs + f.nz * sn
      const nz = -f.nx * sn + f.nz * cs
      const pr = nx * V.x + f.ny * V.y + nz * V.z
      if (pr <= 0) continue
      const w = f.area * pr * vis
      const nl = Math.max(0, nx * L.sun.x + f.ny * L.sun.y + nz * L.sun.z)
      const lit = nl + through
      const hw = 0.5 + 0.5 * f.ny
      // 鏡面那一項沒有 1/π：先乘 π，最後與漫射一起除
      const sp = Math.PI * sunSpecular(nx, f.ny, nz, V, L.sun)
      r += w * (f.r * shade * (L.sunColor.r * lit + L.ground.r + (L.sky.r - L.ground.r) * hw + L.ambient.r) + sp * L.sunColor.r)
      g += w * (f.g * shade * (L.sunColor.g * lit + L.ground.g + (L.sky.g - L.ground.g) * hw + L.ambient.g) + sp * L.sunColor.g)
      b += w * (f.b * shade * (L.sunColor.b * lit + L.ground.b + (L.sky.b - L.ground.b) * hw + L.ambient.b) + sp * L.sunColor.b)
      den += w
    }
  }
  const d = (den > 0 ? den : 1) * Math.PI
  out[0] = r / d
  out[1] = g / d
  out[2] = b / d
}

/** 樹冠的面照法線的 y 分成幾組 */
const CROWN_BINS = 10
/** 一組裡留幾個深度 */
const CROWN_DEPTHS = 6

/**
 * 一種樹（最近那一級的模型，三個造型合起來）的樹冠面：一片葉叢一個面，法線用畫的時候那一條。
 *
 * 【併成 `CROWN_BINS` 組】`radianceOf` 對轉向取平均，水平方向轉掉了，只剩法線的 y 有差。
 * 幾百片逐一算的話，換時段會頓一下。`top` 是樹冠頂的高度
 */
export function crownFaces(geo: BufferGeometry, top: number): ShadeFace[] {
  const col = geo.getAttribute('color')
  const bins = Array.from({ length: CROWN_BINS }, () => ({ area: 0, ny: 0, r: 0, g: 0, b: 0, depth: [] as number[] }))
  for (let s = 0; s < VARIANTS; s++) {
    const k = s === 0 ? '' : String(s)
    const p = geo.getAttribute(`position${k}`), n = geo.getAttribute(`normal${k}`), l = geo.getAttribute(`aLeaf${k}`)
    // 一片葉叢是連續四個頂點
    for (let i = 0; i + 3 < p.count; i++) {
      if (l.getZ(i) !== LeafPart.card) continue
      const a = new Vector3().fromBufferAttribute(p, i)
      const u = new Vector3().fromBufferAttribute(p, i + 1).sub(a), v = new Vector3().fromBufferAttribute(p, i + 3).sub(a)
      const area = u.cross(v).length()
      if (area > 1e-6) {
        const nl = hypot3(n.getX(i), n.getY(i), n.getZ(i)), ny = n.getY(i) / nl
        const q = bins[Math.min(CROWN_BINS - 1, Math.floor((ny * 0.5 + 0.5) * CROWN_BINS))]!
        q.area += area; q.ny += ny * area
        q.r = col.getX(i); q.g = col.getY(i); q.b = col.getZ(i)
        q.depth.push(Math.max(0, top - (a.y + p.getY(i + 2)) / 2))
      }
      i += 3
    }
  }
  return bins.filter((q) => q.area > 0).map((q) => {
    const ny = q.ny / q.area
    q.depth.sort((x, y) => x - y)
    return {
      nx: Math.sqrt(Math.max(0, 1 - ny * ny)), ny, nz: 0, area: q.area, r: q.r, g: q.g, b: q.b,
      depth: Array.from({ length: CROWN_DEPTHS }, (_, i) => q.depth[Math.floor(((i + 0.5) / CROWN_DEPTHS) * q.depth.length)]!),
    }
  })
}

/**
 * 烘進地面的林子與立著的樹對得上的兩個倍率，逐氣候、依 `ViewShadeRow` 的次序：
 *
 * - `cover`：投影面積是 `POINT_SIZE` 平方的幾倍。落葉的樹、椰子樹看得穿，實際蓋住的比輪廓小
 * - `tone`：葉叢之間的陰影、裡層的暗團把樹冠平均壓暗多少
 *
 * 同一片樹分別畫成兩級、四個方位兩個仰角量出來的
 */
export const CROWN_LOOK: Readonly<Record<Climate, { readonly cover: readonly [number, number, number]; readonly tone: readonly [number, number, number] }>> = {
  summer: { cover: [0.98, 0.92, 1.07], tone: [0.84, 0.86, 0.97] },
  autumn: { cover: [0.88, 0.89, 1.04], tone: [0.82, 0.88, 0.92] },
  heath: { cover: [0.8, 0.87, 0.9], tone: [0.87, 0.86, 0.94] },
  steppe: { cover: [0.91, 0.92, 1.04], tone: [0.84, 0.86, 0.86] },
  snow: { cover: [0.59, 0.96, 0.97], tone: [0.7, 0.88, 0.74] },
  tropic: { cover: [0.79, 0.74, 0.72], tone: [0.95, 1.01, 1.05] },
}

/** 表格點 (i, j) 的 c、s 換成物件指向鏡頭的方向。太陽水平方向是 `(sx, sz)` */
export function cellToCamera(i: number, j: number, sx: number, sz: number, out: Vector3): Vector3 {
  const c = -1 + (2 * i) / (VIEW_SHADE_COLS - 1)
  const s = j / (VIEW_SHADE_ROWS - 1)
  const phi = Math.acos(Math.max(-1, Math.min(1, c)))
  const vx = sx * Math.cos(phi) - sz * Math.sin(phi)
  const vz = sx * Math.sin(phi) + sz * Math.cos(phi)
  const ce = Math.sqrt(Math.max(0, 1 - s * s))
  return out.set(-vx * ce, s, -vz * ce)
}

/**
 * 林子在表乘上去之前的顏色（線性）：樹冠色 × 明度中值 × 材質色。材質色是時段倍率乘染色
 */
export function pointBaseOf(pool: PointPool, season: Season, p: DayPalette, out = new Color()): Color {
  const t = (TINT_RANGE.plant[0] + TINT_RANGE.plant[1]) / 2
  return out.set(pointColorOf(pool, season))
    .multiply(new Color().setHex(p.foliageTint ?? 0xffffff).multiplyScalar(p.foliage))
    .multiplyScalar(t)
}

/**
 * 整張表，RGBA（A 恆為 1），列優先：第 `row` 類、第 `j` 個 s、第 `i` 個 c 在
 * `((row·ROWS + j)·COLS + i)·4`。
 *
 * **建地形與換時段時跑**，會配置。`blocking` 是林子的遮擋（量測用可給 0）
 */
export function buildViewShadeTable(p: DayPalette, season: Season, blocking = STAND_BLOCKING, climate: Climate = SEASON_CLIMATE[season]): Float32Array {
  const geos = createFloraGeometries(season, climate)
  const top = (s: { readonly y0: number; readonly h: number }): number => s.y0 + s.h
  const classes = [
    crownFaces(geos.broadHigh, top(CROWN_SPAN.broad)), crownFaces(geos.coneHigh, top(CROWN_SPAN.cone)), crownFaces(geos.bushHigh, top(CROWN_SPAN.bush)),
  ]
  const tone = CROWN_LOOK[climate].tone
  disposeFloraGeometries(geos)
  const L = shadeLightsOf(p)
  const h = hypot2(L.sun.x, L.sun.z)
  // 太陽在正頂上時沒有水平方向，表與 c 無關，隨便取一個
  const sx = h > 1e-6 ? L.sun.x / h : 1
  const sz = h > 1e-6 ? L.sun.z / h : 0
  const base = ROW_POOL.map((pool) => pointBaseOf(pool, season, p))
  // 灌木不算遮擋：見 `STAND_BLOCKING`
  const block = [blocking, blocking, 0]
  const crowns = [CROWN_SPAN.broad.h, CROWN_SPAN.cone.h, CROWN_SPAN.bush.h]
  const out = new Float32Array(VIEW_SHADE_CLASSES * VIEW_SHADE_ROWS * VIEW_SHADE_COLS * 4)
  const V = new Vector3()
  const rad = [0, 0, 0]
  for (let j = 0; j < VIEW_SHADE_ROWS; j++) {
    for (let i = 0; i < VIEW_SHADE_COLS; i++) {
      cellToCamera(i, j, sx, sz, V)
      for (let row = 0; row < classes.length; row++) {
        radianceOf(classes[row]!, V, L, block[row]!, rad, crowns[row]!)
        const o = ((row * VIEW_SHADE_ROWS + j) * VIEW_SHADE_COLS + i) * 4
        const b = base[row]!
        out[o] = (tone[row]! * rad[0]!) / b.r
        out[o + 1] = (tone[row]! * rad[1]!) / b.g
        out[o + 2] = (tone[row]! * rad[2]!) / b.b
        out[o + 3] = 1
      }
    }
  }
  return out
}

/**
 * 查表，與 `VIEW_SHADE_GLSL` 的 `viewShade` 同一套索引（雙線性）。`toCam` 是物件指向
 * 鏡頭的單位向量，`(sunX, sunZ)` 是太陽的水平方向（單位向量）
 */
export function viewShadeAt(
  table: Float32Array, row: ViewShadeRow, toCam: Vector3, sunX: number, sunZ: number,
): [number, number, number] {
  const hl = hypot2(toCam.x, toCam.z)
  const c = hl > 1e-5 ? (-toCam.x / hl) * sunX + (-toCam.z / hl) * sunZ : 0
  const s = Math.min(1, Math.max(0, toCam.y))
  const fx = (c * 0.5 + 0.5) * (VIEW_SHADE_COLS - 1)
  const fy = s * (VIEW_SHADE_ROWS - 1)
  const i0 = Math.min(VIEW_SHADE_COLS - 2, Math.floor(fx))
  const j0 = Math.min(VIEW_SHADE_ROWS - 2, Math.floor(fy))
  const tx = fx - i0
  const ty = fy - j0
  const at = (i: number, j: number, k: number): number =>
    table[((row * VIEW_SHADE_ROWS + j) * VIEW_SHADE_COLS + i) * 4 + k]!
  const out: [number, number, number] = [0, 0, 0]
  for (let k = 0; k < 3; k++) {
    const a = at(i0, j0, k) + (at(i0 + 1, j0, k) - at(i0, j0, k)) * tx
    const b = at(i0, j0 + 1, k) + (at(i0 + 1, j0 + 1, k) - at(i0, j0 + 1, k)) * tx
    out[k] = a + (b - a) * ty
  }
  return out
}

/**
 * 著色器那一半：uniform 宣告與 `vec3 viewShade(float row, vec3 toCam)`。`toCam` 是
 * 物件指向鏡頭的**單位**向量（世界座標）。`uViewShadeOn` 為 0 時回 1（同頁 A/B 用）。
 *
 * 【取樣點落在格心】第 i 格的中心在 `(i + 0.5) / COLS`，表的兩端是格心不是貼圖邊 ——
 * 直接用 c 當 u 的話迎光那一端讀到的是半格外的夾邊值，整列往背光偏半格
 */
export const VIEW_SHADE_GLSL = `
uniform sampler2D uViewShade;
uniform vec2 uViewSunH;
uniform float uViewShadeOn;
vec3 viewShade(float row, vec3 toCam) {
  float hl = length(toCam.xz);
  float c = hl > 1.0e-5 ? dot(-toCam.xz / hl, uViewSunH) : 0.0;
  float s = clamp(toCam.y, 0.0, 1.0);
  vec2 uv = vec2(
    ((c * 0.5 + 0.5) * ${(VIEW_SHADE_COLS - 1).toFixed(1)} + 0.5) / ${VIEW_SHADE_COLS.toFixed(1)},
    (row * ${VIEW_SHADE_ROWS.toFixed(1)} + s * ${(VIEW_SHADE_ROWS - 1).toFixed(1)} + 0.5) / ${(VIEW_SHADE_CLASSES * VIEW_SHADE_ROWS).toFixed(1)});
  return mix(vec3(1.0), textureLod(uViewShade, uv, 0.0).rgb, uViewShadeOn);
}
`

/**
 * 一張地形的表：貼圖與 uniform。**所有用它的材質共用同一組 uniform 物件**。
 *
 * `uCanopyBroad`、`uCanopyCone` 是闊葉、針葉的點在表乘上去之前的顏色（`pointBaseOf`），
 * 烘進地面的林子照點的算式畫時用（`fieldClipmap.ts`）
 */
export interface ViewShade {
  readonly uniforms: {
    readonly uViewShade: { value: DataTexture }
    readonly uViewSunH: { value: Vector2 }
    readonly uViewShadeOn: { value: number }
    readonly uCanopyBroad: { value: Color }
    readonly uCanopyCone: { value: Color }
  }
  /** 樹冠投影面積要乘的倍率，依 `ViewShadeRow` 的次序。見 `CROWN_LOOK` */
  readonly cover: readonly [number, number, number]
  /** 換時段：重算整張表。與三盞燈同一份色盤（`applyTimeOfDay`） */
  setPalette(p: DayPalette): void
  dispose(): void
}

/**
 * 建的時候先用正午算一次 —— 沒有呼叫 `setPalette` 的場合（工具頁、量測台）與正午的
 * 燈對得上
 */
export function createViewShade(season: Season, climate: Climate = SEASON_CLIMATE[season]): ViewShade {
  const data = new Uint16Array(VIEW_SHADE_CLASSES * VIEW_SHADE_ROWS * VIEW_SHADE_COLS * 4)
  const tex = new DataTexture(data, VIEW_SHADE_COLS, VIEW_SHADE_CLASSES * VIEW_SHADE_ROWS, RGBAFormat, HalfFloatType)
  tex.magFilter = LinearFilter
  tex.minFilter = LinearFilter
  tex.generateMipmaps = false
  tex.wrapS = ClampToEdgeWrapping
  tex.wrapT = ClampToEdgeWrapping
  const sunH = new Vector2(1, 0)
  const broad = new Color()
  const cone = new Color()
  const fill = (p: DayPalette): void => {
    const t = buildViewShadeTable(p, season, STAND_BLOCKING, climate)
    for (let i = 0; i < t.length; i++) data[i] = DataUtils.toHalfFloat(t[i]!)
    tex.needsUpdate = true
    const h = hypot2(p.sunDir[0], p.sunDir[2])
    if (h > 1e-6) sunH.set(p.sunDir[0] / h, p.sunDir[2] / h)
    else sunH.set(1, 0)
    pointBaseOf('broadPoint', season, p, broad)
    pointBaseOf('conePoint', season, p, cone)
  }
  fill(DAY_PALETTES.noon)
  return {
    uniforms: {
      uViewShade: { value: tex }, uViewSunH: { value: sunH }, uViewShadeOn: { value: 1 },
      uCanopyBroad: { value: broad }, uCanopyCone: { value: cone },
    },
    cover: CROWN_LOOK[climate].cover,
    setPalette: fill,
    dispose() { tex.dispose() },
  }
}
