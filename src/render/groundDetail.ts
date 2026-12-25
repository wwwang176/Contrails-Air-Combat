import {
  Color, DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType,
} from 'three'
import { FIELD_COLORS, type Season } from './season'

/**
 * # 地面的細節：凹凸、深淺、粗糙
 *
 * 田色（`fieldShaders.ts`）一塊田只有一個顏色，貼地飛時地面是一整片純色。這裡疊上一張可以
 * 重複鋪的細節貼圖，按世界座標鋪，不需要 UV。
 *
 * 【一張貼圖六層】草、土、作物、碎石、雪、葉叢（樹冠用，`floraDetail.ts`）各一層，每一格四個通道：
 *
 * ```
 *   R、G  往東、往南的坡度（−1..1 存成 0..1）
 *   B     深淺（−1..1）
 *   A     高度（0..1）；低的地方暗一點，兩種地交界時高的那種先露出來
 * ```
 *
 * 【哪一層由田色的算式說】`fieldKind`（`fieldShaders.ts` 的 `fieldGlslWithRows`）。雪地的草與作物
 * 都蓋著雪，換成雪那一層。
 *
 * 【三個尺度疊在一起】同一張貼圖用三種大小、三個方向各鋪一次，重複的週期對不上，看不出
 * 格子。遠處每一種尺度各自被 mipmap 平均掉，不必另外照距離淡出。
 *
 * 【大的烘進田色、細的逐像素】幾公尺以上的深淺與色調跟著田色烘進 clipmap，遠處每一幀不必再算；
 * 細的紋理、行、凹凸只在鏡頭附近（`uFine`）逐像素補。田色本身不逐像素重算，那比細紋貴好幾倍。
 *
 * 【平均值不變】每一層的坡度、深淺平均都是 0：加了細節之後整體的明暗與色調不動，遠處
 * 淡成平均色時看不出邊界。
 */

const SIZE = 512
export const DETAIL_LAYER = { grass: 0, soil: 1, crop: 2, gravel: 3, snow: 4, leaf: 5 } as const
const LAYERS = 6
/**
 * 鋼板網的地。不是貼圖的一層：紋理借碎石那一層，另外畫一片片的板縫。值與 `leaf` 相同 ——
 * 葉叢只用在樹冠，地面不會出現
 */
export const STEEL_KIND = 5

/** 細節的強度。除錯出口 `__groundDetail` 改它們，同頁對照 */
export const GROUND_DETAIL = {
  /** 0 = 逐像素的那一份不算；烘進貼圖的要等那一塊重烘才會消失 */
  on: { value: 1 },
  /** 凹凸的坡度倍率 */
  bump: { value: 1 },
  /** 深淺的倍率 */
  tone: { value: 1 },
  /** 路與田界的邊歪多少，m */
  warp: { value: 1.1 },
}

/** 0..1 的整數雜湊 */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x85ebca6b) ^ Math.imul(seed, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x2545f491)
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

/** 週期 `period` 格的梯度雜訊加進 `out`。整張貼圖剛好 `period` 格，左右、上下接得起來 */
function addNoise(out: Float32Array, period: number, amp: number, seed: number, stretch = 1): void {
  const py = Math.max(1, Math.round(period / stretch))
  const gx = new Float32Array(period * py), gy = new Float32Array(period * py)
  for (let j = 0; j < py; j++) {
    for (let i = 0; i < period; i++) {
      const a = hash(i, j, seed) * Math.PI * 2
      gx[j * period + i] = Math.cos(a); gy[j * period + i] = Math.sin(a)
    }
  }
  for (let y = 0; y < SIZE; y++) {
    const v = y * py / SIZE, j0 = Math.floor(v), fy = v - j0, j1 = (j0 + 1) % py
    const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
    for (let x = 0; x < SIZE; x++) {
      const u = x * period / SIZE, i0 = Math.floor(u), fx = u - i0, i1 = (i0 + 1) % period
      const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
      const a = j0 * period + i0, b = j0 * period + i1, c = j1 * period + i0, d = j1 * period + i1
      const top = (gx[a]! * fx + gy[a]! * fy) * (1 - sx) + (gx[b]! * (fx - 1) + gy[b]! * fy) * sx
      const low = (gx[c]! * fx + gy[c]! * (fy - 1)) * (1 - sx) + (gx[d]! * (fx - 1) + gy[d]! * (fy - 1)) * sx
      out[y * SIZE + x]! += amp * (top * (1 - sy) + low * sy)
    }
  }
}

/** 土塊：離最近的隨機點越近越高，`period` 格一個點 */
function addClods(out: Float32Array, period: number, amp: number, seed: number): void {
  for (let y = 0; y < SIZE; y++) {
    const v = y * period / SIZE, j0 = Math.floor(v)
    for (let x = 0; x < SIZE; x++) {
      const u = x * period / SIZE, i0 = Math.floor(u)
      let best = 9
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        for (let i = i0 - 1; i <= i0 + 1; i++) {
          const wi = (i + period) % period, wj = (j + period) % period
          const dx = i + hash(wi, wj, seed) - u, dy = j + hash(wi, wj, seed + 1) - v
          best = Math.min(best, dx * dx + dy * dy)
        }
      }
      out[y * SIZE + x]! += amp * Math.max(0, 1 - best * 1.6)
    }
  }
}

/** 平均歸 0、標準差歸 1 */
function normalise(a: Float32Array): Float32Array {
  let sum = 0
  for (const v of a) sum += v
  const mean = sum / a.length
  let sq = 0
  for (const v of a) sq += (v - mean) ** 2
  const k = 1 / Math.max(1e-6, Math.sqrt(sq / a.length))
  for (let i = 0; i < a.length; i++) a[i] = (a[i]! - mean) * k
  return a
}

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)))

/** 一層的四個通道：高度與深淺兩張圖 → 坡度、深淺、高度 */
function writeLayer(data: Uint8Array, layer: number, height: Float32Array, tone: Float32Array): void {
  normalise(height); normalise(tone)
  const sx = new Float32Array(SIZE * SIZE), sy = new Float32Array(SIZE * SIZE)
  let sq = 0
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      sx[i] = height[y * SIZE + (x + 1) % SIZE]! - height[y * SIZE + (x + SIZE - 1) % SIZE]!
      sy[i] = height[((y + 1) % SIZE) * SIZE + x]! - height[((y + SIZE - 1) % SIZE) * SIZE + x]!
      sq += sx[i]! ** 2 + sy[i]! ** 2
    }
  }
  // 【坡度的均方根固定】三分之一個通道的範圍：各層的強弱由著色器的係數決定，不看雜訊怎麼疊
  const k = 1 / (3 * Math.sqrt(sq / (2 * SIZE * SIZE)))
  const at = layer * SIZE * SIZE * 4
  for (let i = 0; i < SIZE * SIZE; i++) {
    data[at + i * 4] = byte(0.5 + 0.5 * sx[i]! * k)
    data[at + i * 4 + 1] = byte(0.5 + 0.5 * sy[i]! * k)
    data[at + i * 4 + 2] = byte(0.5 + 0.5 * tone[i]! / 3)
    data[at + i * 4 + 3] = byte(0.5 + 0.5 * height[i]! / 3)
  }
}

/** 每一層的內容。純資料，左右、上下都接得起來 */
export function buildGroundDetail(): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(SIZE * SIZE * 4 * LAYERS)
  const map = (): Float32Array => new Float32Array(SIZE * SIZE)
  // 草：一叢一叢，叢裡有細的草葉
  const grass = map(), grassTone = map()
  addNoise(grass, 9, 1, 1); addNoise(grass, 21, 0.9, 2); addNoise(grass, 47, 0.7, 3); addNoise(grass, 101, 0.5, 4)
  addNoise(grassTone, 7, 0.8, 5); addNoise(grassTone, 17, 0.8, 6); addNoise(grassTone, 47, 0.9, 3); addNoise(grassTone, 127, 0.8, 7)
  writeLayer(data, DETAIL_LAYER.grass, grass, grassTone)
  // 土：大小土塊
  const soil = map(), soilTone = map()
  addClods(soil, 23, 0.5, 11); addClods(soil, 53, 0.35, 13); addNoise(soil, 11, 0.5, 15); addNoise(soil, 97, 0.35, 16)
  soilTone.set(soil); addNoise(soilTone, 7, 0.7, 17); addNoise(soilTone, 29, 0.5, 18)
  writeLayer(data, DETAIL_LAYER.soil, soil, soilTone)
  // 作物：密而矮，大致齊高
  const crop = map(), cropTone = map()
  addNoise(crop, 31, 0.6, 21); addNoise(crop, 67, 0.9, 22); addNoise(crop, 131, 0.7, 23)
  addNoise(cropTone, 9, 0.6, 24); addNoise(cropTone, 37, 0.7, 25); addNoise(cropTone, 131, 0.8, 23)
  writeLayer(data, DETAIL_LAYER.crop, crop, cropTone)
  // 碎石與壓實的土
  const gravel = map(), gravelTone = map()
  addClods(gravel, 89, 0.4, 31); addNoise(gravel, 13, 0.4, 33); addNoise(gravel, 37, 0.3, 34)
  addNoise(gravelTone, 7, 0.9, 35); addNoise(gravelTone, 19, 0.7, 36); addNoise(gravelTone, 71, 0.6, 37)
  writeLayer(data, DETAIL_LAYER.gravel, gravel, gravelTone)
  // 雪：風吹出來的長條波紋，中間夾著平緩的雪堆
  const snow = map(), snowTone = map()
  addNoise(snow, 4, 1, 41); addNoise(snow, 9, 0.8, 42, 2); addNoise(snow, 27, 0.14, 43, 3)
  snowTone.set(snow); addNoise(snowTone, 7, 0.6, 44); addNoise(snowTone, 61, 0.25, 45)
  writeLayer(data, DETAIL_LAYER.snow, snow, snowTone)
  // 葉叢：一叢叢枝葉，叢與叢之間的縫看得進樹裡，幾乎是黑的。縫只佔兩成，深淺因此偏一邊：
  // 葉面比平均亮一點，縫比平均暗很多
  const leaf = map(), leafTone = map()
  const blade = map()
  addNoise(blade, 71, 1, 59); addNoise(blade, 127, 1.1, 60); addNoise(blade, 211, 0.8, 61)
  normalise(blade)
  addNoise(leaf, 17, 0.8, 51); addNoise(leaf, 37, 1, 53)
  normalise(leaf)
  for (let i = 0; i < leaf.length; i++) {
    const v = leaf[i]! + 0.75 * blade[i]!, k = Math.min(1, Math.max(0, (v + 1.7) / 1.7)), open = k * k * (3 - 2 * k)
    leafTone[i] = open + 0.2 * blade[i]!
    leaf[i] = open + 0.22 * v
  }
  writeLayer(data, DETAIL_LAYER.leaf, leaf, leafTone)
  return data
}

let texture: DataArrayTexture | null = null

/** 共用的那一張；第一次要用時才算。context 遺失後 three 由 CPU 這一份重新上傳 */
export function groundDetailTexture(anisotropy: number): DataArrayTexture {
  if (texture !== null) return texture
  const t = new DataArrayTexture(buildGroundDetail(), SIZE, SIZE, LAYERS)
  t.format = RGBAFormat
  t.type = UnsignedByteType
  t.wrapS = t.wrapT = RepeatWrapping
  t.minFilter = LinearMipmapLinearFilter
  t.magFilter = LinearFilter
  t.generateMipmaps = true
  t.anisotropy = Math.min(4, anisotropy)
  t.needsUpdate = true
  texture = t
  return t
}

export function groundDetailUniforms(anisotropy: number): Record<string, { value: unknown }> {
  return {
    uDetail: { value: groundDetailTexture(anisotropy) },
    uDetailOn: GROUND_DETAIL.on, uDetailBump: GROUND_DETAIL.bump, uDetailTone: GROUND_DETAIL.tone, uDetailWarp: GROUND_DETAIL.warp,
  }
}

/** 兩個色的平均，三個分量對數的平均 */
function logMean(a: number, b: number): string {
  const c = new Color(a).lerp(new Color(b), 0.5)
  return ((Math.log(c.r) + Math.log(c.g) + Math.log(c.b)) / 3).toFixed(4)
}

/**
 * 一個季節的地面長什麼樣。`dry`、`wet` 是大塊深淺兩頭的色調倍率，`cover` 是草與作物用哪一層，
 * `tone` 是那一層深淺的倍率，`hollow` 是低處變暗的倍率，`rows` 是作物行的深淺
 */
interface DetailLook {
  readonly dry: string
  readonly wet: string
  readonly cover: 'own' | 'snow'
  readonly tone: number
  readonly hollow: number
  readonly rows: number
}

const GREEN_LOOK: DetailLook = {
  dry: 'vec3(1.2, 1.08, 0.98)', wet: 'vec3(0.76, 0.9, 0.84)', cover: 'own', tone: 1, hollow: 1, rows: 0.24,
}
const LOOKS: Readonly<Record<Season, DetailLook>> = {
  summer: GREEN_LOOK,
  // 枯草與麥茬：濕的地方偏深褐，不偏綠
  lateAutumn: { ...GREEN_LOOK, dry: 'vec3(1.18, 1.08, 0.94)', wet: 'vec3(0.8, 0.84, 0.82)' },
  // 【雪的深淺要很小】雪地的田靠幾個百分點的明暗分塊，細節蓋過它就看不出田
  winterSteppe: {
    dry: 'vec3(1.03, 1.02, 1.0)', wet: 'vec3(0.93, 0.955, 0.98)', cover: 'snow', tone: 0.3, hollow: 0.35, rows: 0.025,
  },
}

/** 作物的行距，m。同一塊田裡 `fieldRow` 給方向 */
const ROW = { crop: 1.4, soil: 2.33 } as const

/**
 * 著色器的宣告與函式。呼叫端先宣告 `vec4 fieldRow`、`float fieldKind`、`float fieldGrime`（`fieldShaders.ts` 的 `fieldGlslWithRows`）。
 *
 * - `detailCoarse`：幾公尺以上的深淺與色調。烘田色貼圖時算一次，遠處每一幀不必再算
 * - `detailBeyond`：看得比貼圖的一格還細的地方補上的深淺
 * - `detailWarp`：查田色之前把座標歪一點
 * - `detailRead`＋`detailFine`：鏡頭附近逐像素補的細紋、行、凹凸，並寫 `detailSlope`（世界座標的坡度）
 *   與 `detailRough`。地的種類與行的方向由近圖的第二張讀回來
 *
 * @param ground 不是田的地面（`landDetail.ts`）的空地色與林地色。給了就沒有 `detailCoarseUnder` ——
 *   它要田色算式的樹冠色
 */
export function groundDetailGlsl(season: Season, ground?: { readonly open: number; readonly wood: number }): string {
  const c = FIELD_COLORS[season]
  const layer = DETAIL_LAYER
  const steel = STEEL_KIND.toFixed(1)
  const look = LOOKS[season]
  const snow = look.cover === 'snow'
  const cover = (snow ? layer.snow : layer.grass).toFixed(1)
  return `
uniform highp sampler2DArray uDetail;
uniform float uDetailOn; uniform float uDetailBump; uniform float uDetailTone; uniform float uDetailWarp;
const float OPEN_LOG = ${ground === undefined ? logMean(c.open, c.openAlt) : logMean(ground.open, ground.open)};
const float WOOD_LOG = ${ground === undefined ? logMean(c.wood, c.wood) : logMean(ground.wood, ground.wood)};
vec2 detailSlope = vec2(0.0);
float detailRough = 0.0;
// detailFine 要的：這一點是哪一種地、它的深淺倍率、中尺度的坡度
float detailLayer = 0.0;
float detailTone = 0.0;
vec2 detailBase = vec2(0.0);

// 轉 (cs, sn) 之後每 tile 公尺鋪一次；坡度轉回世界的方向。px 是一個像素（或一格）多大，m
vec4 detailTap(vec2 w, float px, float layer, float tile, float cs, float sn) {
  mat2 m = mat2(cs, -sn, sn, cs);
  vec4 t = textureLod(uDetail, vec3(m * w / tile, layer), log2(px * ${SIZE.toFixed(1)} / tile)) * 2.0 - 1.0;
  t.xy = t.xy * m;
  return t;
}

vec2 detailWarp(vec2 w, vec2 gx, vec2 gy) {
  // 【只取大的起伏】級數有下限：比歪的幅度還細的起伏會把圖案折疊，畫出一圈一圈的等高線
  float px = max(length(gx), length(gy)) * ${SIZE.toFixed(1)};
  vec2 a = textureLod(uDetail, vec3(w / 61.0, 0.0), max(3.0, log2(px / 61.0))).zw - 0.5;
  vec2 b = textureLod(uDetail, vec3(w.yx / 19.0, 0.0), max(3.5, log2(px / 19.0))).zw - 0.5;
  // 最細的一層幅度小於它自己的起伏，田邊碎而不折疊
  vec2 e = textureLod(uDetail, vec3(w / 7.0, 0.0), max(3.0, log2(px / 7.0))).zw - 0.5;
  return w + (a * 5.0 + b * 1.6 + e * 0.7) * uDetailWarp;
}

float detailToneOf(float layer) {
  return layer == ${layer.gravel.toFixed(1)} || layer == ${steel} ? 0.4 : (layer == ${layer.soil.toFixed(1)} ? ${snow ? '0.16' : '0.36'} : (layer == ${layer.crop.toFixed(1)} ? 0.42 : (layer == ${layer.snow.toFixed(1)} ? 0.2 : 0.62)));
}

// fieldKind 已由 fieldColorAt 寫好
vec3 detailCoarse(vec3 c, vec2 w, float px) {
  vec3 lc = log(max(c, vec3(1.0e-3)));
  // 雪那一層在綠地上是沙灘
  bool bare = fieldKind == ${layer.soil.toFixed(1)} || fieldKind >= ${layer.gravel.toFixed(1)};
  detailLayer = ${snow ? `bare ? fieldKind : ${cover}` : 'fieldKind'};
  detailTone = detailToneOf(detailLayer);

  float tapLayer = detailLayer == ${steel} ? ${layer.gravel.toFixed(1)} : detailLayer;
  vec4 b = detailTap(w, px, tapLayer, 47.0, 0.4536, 0.8912);
  vec4 d = detailTap(w, px, tapLayer, 211.0, -0.6536, 0.7568);
  float z = b.z * 0.42 + d.z * 0.5;
  detailBase = b.xy * 0.4;

  // 【大塊的深淺】幾十到幾百公尺一片的乾與濕：草往枯黃、往深綠各偏一點
  float big = (detailTap(w, px, 0.0, 870.0, 0.2675, 0.9636).z + detailTap(w, px, 0.0, 3700.0, -0.8011, 0.5985).z) * 0.8;

  // 【林子的邊】田色在空地與林地之間漸變，寬幾十公尺，近看是一圈糊掉的暗影。照細節把漸變
  // 拆成一塊一塊的落葉與草；兩頭（全是草、全是林地）不動
  if (${snow ? 'false' : `fieldKind == ${layer.grass.toFixed(1)} && fieldGrime < 0.5`}) {
    float f = clamp((OPEN_LOG - dot(lc, vec3(0.3333))) / (OPEN_LOG - WOOD_LOG), 0.0, 1.0);
    float f2 = clamp(f + (z * 0.9 + big * 0.35) * 4.0 * f * (1.0 - f) * uDetailTone, 0.0, 1.0);
    c *= exp((f - f2) * (OPEN_LOG - WOOD_LOG));
  }
  // 【墊面與鋪面的髒污】兩個尺度的雜訊疊起來，高過門檻的地方是一灘污漬；草地是一塊塊踩禿、潮濕的草
  if (fieldGrime > 0.5) {
    float g1 = detailTap(w, px, ${layer.gravel.toFixed(1)}, 293.0, 0.8253, 0.5646).z;
    float g2 = detailTap(w, px, ${layer.grass.toFixed(1)}, 109.0, -0.3420, 0.9397).z;
    float g3 = detailTap(w, px, ${layer.gravel.toFixed(1)}, 1013.0, 0.1219, 0.9925).z;
    float stain = smoothstep(0.08, 0.34, g1 * 0.7 + g2 * 0.45 + g3 * 0.35);
    c *= (1.0 + 0.24 * g1 + 0.2 * g3) * mix(1.0, fieldKind == ${steel} ? 0.76 : (bare ? 0.58 : 0.7), stain);
  }
  float dry = clamp(big * 1.5 + z * 0.6, -1.0, 1.0) * uDetailTone;
  vec3 tint = mix(vec3(1.0), dry > 0.0 ? ${look.dry} : ${look.wet}, abs(dry) * (bare ? 0.25 : 1.0));
  return c * tint * max(1.0 + (z * detailTone + min(b.w, 0.0) * ${(0.14 * look.hollow).toFixed(3)}) * uDetailTone, 0.25);
}

${ground !== undefined ? '' : `// tree 是 c 裡樹冠色的那一份（闊葉、針葉的份量）：地面著色器會把它減掉換成點的亮度，只能動其餘的地面
vec3 detailCoarseUnder(vec3 c, vec2 w, float px, vec2 tree) {
  vec3 top = tree.x * BROAD_FAR_COLOR + tree.y * CONE_FAR_COLOR;
  float keep = 1.0 - min(tree.x + tree.y, 1.0);
  if (keep < 0.05) return c;
  return top + detailCoarse(max(c - top, vec3(0.0)) / keep, w, px) * keep;
}
`}
// 像素比貼圖的一格（texel 公尺）還小的地方：補上烘的那一份存不下的細處，只有深淺
float detailBeyond(vec2 w, vec2 gx, vec2 gy, float texel) {
  float la = length(gx), lb = length(gy);
  float px = max(min(la, lb), max(la, lb) * 0.35);
  float keep = 1.0 - smoothstep(0.4 * texel, 0.9 * texel, px);
  if (keep <= 0.0) return 1.0;
  // 【減的是兩格大的平均】貼圖內插把接近一格大的起伏也抹淡了，連那一段一起補
  vec4 b = detailTap(w, px, ${cover}, 47.0, 0.4536, 0.8912);
  float z = b.z - detailTap(w, texel * 2.0, ${cover}, 47.0, 0.4536, 0.8912).z;
  detailBase = b.xy * 0.4;
  return 1.0 + z * ${(0.42 * look.tone).toFixed(3)} * keep * uDetailTone;
}

// 細的紋理、行、凹凸。amount 是凹凸淡出的份量、tint 是深淺淡出的份量。呼叫前 detailLayer、detailTone、detailBase、fieldRow 已寫好
vec3 detailFine(vec3 c, vec2 w0, vec2 gx, vec2 gy, float amount, float tint) {
  bool soil = detailLayer == ${layer.soil.toFixed(1)};
  bool steel = detailLayer == ${steel};
  bool road = steel || detailLayer == ${layer.gravel.toFixed(1)};
  float bump = road ? 0.3 : (soil ? ${snow ? '0.2' : '0.9'} : (detailLayer == ${layer.crop.toFixed(1)} ? 0.45 : (detailLayer == ${layer.snow.toFixed(1)} ? ${snow ? '0.08' : '0.18'} : 0.51)));

  const mat2 m = mat2(0.9553, -0.2955, 0.2955, 0.9553);
  // 雪堆與沙紋比草葉寬：鋪大一點，近看才不是一格一格的花紋
  float tile = detailLayer == ${layer.snow.toFixed(1)} ? 31.0 : 11.0;
  vec4 a = textureGrad(uDetail, vec3(m * w0 / tile, steel ? ${layer.gravel.toFixed(1)} : detailLayer), m * gx / tile, m * gy / tile) * 2.0 - 1.0;
  a.xy = a.xy * m;

  // 【犁溝與作物行】fieldRow = (行的方向, 垂直於行的座標, 有多深)；行比像素細時淡掉
  float rows = 0.0;
  vec2 rowSlope = vec2(0.0);
  if (fieldRow.w > 0.0 && !road) {
    float pitch = soil ? ${ROW.soil.toFixed(2)} : ${ROW.crop.toFixed(2)};
    float across = length(vec2(dot(gx, fieldRow.xy), dot(gy, fieldRow.xy))) / pitch;
    float keep = fieldRow.w * (1.0 - smoothstep(0.2, 0.5, across));
    float ph = fieldRow.z / pitch * 6.2831853 + a.z * 0.6;
    rows = sin(ph) * keep * (soil ? ${snow ? '0.035' : '0.3'} : ${look.rows.toFixed(2)});
    rowSlope = fieldRow.xy * cos(ph) * keep * (soil ? ${snow ? '0.05' : '0.3'} : ${snow ? '0.03' : '0.2'});
  }
  // 【鋼板網】每片 3 m × 0.38 m，長邊橫過跑道，一排錯開半片。縫比像素細時淡掉
  if (steel) {
    vec2 pp = vec2(length(vec2(gx.x, gy.x)), length(vec2(gx.y, gy.y)));
    float row = floor(w0.y / 0.38);
    float along = w0.x / 3.0 + 0.5 * mod(row, 2.0);
    float seen = 1.0 - smoothstep(0.2, 0.6, pp.y / 0.38);
    float gap = max(smoothstep(0.34, 0.46, abs(fract(w0.y / 0.38) - 0.5)) * seen,
      smoothstep(0.47, 0.49, abs(fract(along) - 0.5)) * (1.0 - smoothstep(0.03, 0.12, pp.x / 3.0)));
    float plate = fract(sin(dot(vec2(floor(along), row), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    c *= 1.0 + (plate * 0.3 * seen - 0.42 * gap) * tint;
  }
  detailSlope = ((a.xy * 0.62 + detailBase) * bump + rowSlope) * uDetailBump * amount;
  detailRough = road ? (0.08 + 0.1 * a.z) * amount : 0.0;
  return c * max(1.0 + (a.z * 0.42 * detailTone + rows + min(a.w, 0.0) * ${(0.21 * look.hollow).toFixed(3)}) * uDetailTone * tint, 0.25);
}

// 近圖烘的那一份（nearInfo）解回 detailFine 要的：地的種類、行的方向
bool detailRead(vec4 info, vec2 w0) {
  if (info.z < 0.06) return false;
  detailLayer = floor(info.z * 8.0 + 0.5) - 1.0;
  detailTone = detailToneOf(detailLayer);
  // 方向在一塊田裡處處相同，拿它乘世界座標當行的座標：每塊田的起點不同，行照樣是直的
  vec2 dir = info.xy * 2.0 - 1.0;
  float len = length(dir);
  fieldRow = len < 0.5 ? vec4(0.0) : vec4(dir / len, dot(w0, dir / len), 1.0);
  return true;
}
`
}
