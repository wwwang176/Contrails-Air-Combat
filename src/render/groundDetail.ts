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
 * 【一張貼圖四層】草、土、作物、碎石各一層，每一格四個通道：
 *
 * ```
 *   R、G  往東、往南的坡度（−1..1 存成 0..1）
 *   B     深淺（−1..1）
 *   A     高度（0..1）；低的地方暗一點，兩種地交界時高的那種先露出來
 * ```
 *
 * 【哪一層看顏色】貼圖烘的田色只有顏色，沒有記是哪一種地；用離犁田色、路色多近來認，
 * 算式與烘圖兩邊的答案相同，交界不會有接縫。
 *
 * 【三個尺度疊在一起】同一張貼圖用三種大小、三個方向各鋪一次，重複的週期對不上，看不出
 * 格子。遠處每一種尺度各自被 mipmap 平均掉，不必另外照距離淡出。
 *
 * 【平均值不變】每一層的坡度、深淺平均都是 0：加了細節之後整體的明暗與色調不動，遠處
 * 淡成平均色時看不出邊界。
 */

const SIZE = 512
export const DETAIL_LAYER = { grass: 0, soil: 1, crop: 2, gravel: 3 } as const
const LAYERS = 4

/** 細節的強度。除錯出口 `__groundDetail` 改它們，同頁對照 */
export const GROUND_DETAIL = {
  /** 0 = 整段不算 */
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
  // 【坡度的均方根固定】三分之一個通道的範圍：四層的強弱由著色器的係數決定，不看雜訊怎麼疊
  const k = 1 / (3 * Math.sqrt(sq / (2 * SIZE * SIZE)))
  const at = layer * SIZE * SIZE * 4
  for (let i = 0; i < SIZE * SIZE; i++) {
    data[at + i * 4] = byte(0.5 + 0.5 * sx[i]! * k)
    data[at + i * 4 + 1] = byte(0.5 + 0.5 * sy[i]! * k)
    data[at + i * 4 + 2] = byte(0.5 + 0.5 * tone[i]! / 3)
    data[at + i * 4 + 3] = byte(0.5 + 0.5 * height[i]! / 3)
  }
}

/** 四層的內容。純資料，左右、上下都接得起來 */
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
  t.anisotropy = Math.min(8, anisotropy)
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

/** 顏色的自然對數，給著色器比「離這種地多近」 */
function logColour(hex: number): string {
  const c = new Color(hex)
  return `vec3(${Math.log(c.r).toFixed(4)}, ${Math.log(c.g).toFixed(4)}, ${Math.log(c.b).toFixed(4)})`
}

/** 兩個色的平均，三個分量對數的平均 */
function logMean(a: number, b: number): string {
  const c = new Color(a).lerp(new Color(b), 0.5)
  return ((Math.log(c.r) + Math.log(c.g) + Math.log(c.b)) / 3).toFixed(4)
}

/** 作物的行距，m。同一塊田裡 `fieldRow` 給方向 */
const ROW = { crop: 1.4, soil: 2.33 } as const

/**
 * 著色器的宣告與函式。呼叫端先宣告 `vec4 fieldRow`（`fieldShaders.ts` 的 `fieldGlslWithRows`）。
 *
 * - `detailWarp`：查田色之前把座標歪一點
 * - `detailShade`：回傳深淺與色調的倍率，並寫 `detailSlope`（世界座標的坡度）與 `detailRough`
 */
export function groundDetailGlsl(season: Season): string {
  const c = FIELD_COLORS[season]
  return `
uniform highp sampler2DArray uDetail;
uniform float uDetailOn; uniform float uDetailBump; uniform float uDetailTone; uniform float uDetailWarp;
const float OPEN_LOG = ${logMean(c.open, c.openAlt)};
const float WOOD_LOG = ${logMean(c.wood, c.wood)};
vec2 detailSlope = vec2(0.0);
float detailRough = 0.0;
vec2 detailMoved = vec2(0.0);

// 轉 (cs, sn) 之後每 tile 公尺鋪一次；坡度轉回世界的方向
vec4 detailTap(vec2 w, vec2 gx, vec2 gy, float layer, float tile, float cs, float sn) {
  mat2 m = mat2(cs, -sn, sn, cs);
  vec4 t = textureGrad(uDetail, vec3(m * w / tile, layer), m * gx / tile, m * gy / tile);
  t = t * 2.0 - 1.0;
  t.xy = t.xy * m;
  return t;
}

// 三個尺度：xy 坡度、z 深淺、w 高度
vec4 detailStack(vec2 w, vec2 gx, vec2 gy, float layer) {
  vec4 a = detailTap(w, gx, gy, layer, 11.0, 0.9553, 0.2955);
  vec4 b = detailTap(w, gx, gy, layer, 47.0, 0.4536, 0.8912);
  vec4 d = detailTap(w, gx, gy, layer, 211.0, -0.6536, 0.7568);
  return vec4(a.xy * 0.62 + b.xy * 0.4 + d.xy * 0.22, a.z * 0.42 + b.z * 0.42 + d.z * 0.5, a.w * 0.6 + b.w * 0.4);
}

vec2 detailWarp(vec2 w, vec2 gx, vec2 gy) {
  // 【只取大的起伏】級數有下限：比歪的幅度還細的起伏會把圖案折疊，畫出一圈一圈的等高線
  float px = max(length(gx), length(gy)) * ${SIZE.toFixed(1)};
  vec2 a = textureLod(uDetail, vec3(w / 61.0, 0.0), max(3.0, log2(px / 61.0))).zw - 0.5;
  vec2 b = textureLod(uDetail, vec3(w.yx / 19.0, 0.0), max(3.5, log2(px / 19.0))).zw - 0.5;
  // 最細的一層幅度小於它自己的起伏，田邊碎而不折疊
  vec2 e = textureLod(uDetail, vec3(w / 7.0, 0.0), max(3.0, log2(px / 7.0))).zw - 0.5;
  detailMoved = (a * 5.0 + b * 1.6 + e * 0.7) * uDetailWarp;
  return w + detailMoved;
}

vec3 detailShade(vec3 c, vec2 w, vec2 gx, vec2 gy, float canopy) {
  vec3 lc = log(max(c, vec3(1.0e-3)));
  float soil = 1.0 - smoothstep(0.32, 0.55, distance(lc, ${logColour(c.ploughed)}));
  float road = 1.0 - smoothstep(0.1, 0.24, distance(lc, ${logColour(c.track)}));
  float wood = 1.0 - smoothstep(0.25, 0.7, distance(lc, ${logColour(c.wood)}));
  // 牧草地的藍比作物少，兩邊的亮度範圍重疊
  float crop = smoothstep(0.45, 0.49, c.b / max(c.g, 1.0e-3)) * (1.0 - wood);

  vec4 g = detailStack(w, gx, gy, crop > 0.5 ? ${DETAIL_LAYER.crop.toFixed(1)} : ${DETAIL_LAYER.grass.toFixed(1)});
  float bump = crop > 0.5 ? 0.15 : 0.17;
  float tone = crop > 0.5 ? 0.42 : 0.62;
  float bare = max(soil, road);
  if (bare > 0.01) {
    vec4 s = detailStack(w, gx, gy, road > soil ? ${DETAIL_LAYER.gravel.toFixed(1)} : ${DETAIL_LAYER.soil.toFixed(1)});
    float k = smoothstep(0.25, 0.75, bare + (s.w - g.w) * 0.5);
    g = mix(g, s, k);
    bump = mix(bump, road > soil ? 0.1 : 0.3, k);
    tone = mix(tone, road > soil ? 0.4 : 0.36, k);
  }

  // 【犁溝與作物行】fieldRow = (行的方向, 垂直於行的座標, 有多深)；行比像素細時淡掉
  float rows = 0.0;
  vec2 rowSlope = vec2(0.0);
  if (fieldRow.w > 0.0) {
    // 行不跟著田邊歪
    float u = (fieldRow.z - dot(detailMoved, fieldRow.xy)) / (soil > 0.5 ? ${ROW.soil.toFixed(2)} : ${ROW.crop.toFixed(2)});
    float across = length(vec2(dot(gx, fieldRow.xy), dot(gy, fieldRow.xy))) / (soil > 0.5 ? ${ROW.soil.toFixed(2)} : ${ROW.crop.toFixed(2)});
    float keep = fieldRow.w * (1.0 - smoothstep(0.2, 0.5, across)) * (1.0 - road);
    float ph = u * 6.2831853 + g.z * 0.6;
    rows = sin(ph) * keep;
    rowSlope = fieldRow.xy * cos(ph) * keep * (soil > 0.5 ? 0.3 : 0.2);
  }

  // 【大塊的深淺】幾十到幾百公尺一片的乾與濕：草往枯黃、往深綠各偏一點
  float big = detailTap(w, gx, gy, 0.0, 870.0, 0.2675, 0.9636).z * 0.8
    + detailTap(w, gx, gy, 0.0, 3700.0, -0.8011, 0.5985).z * 0.8;
  float keepGround = 1.0 - canopy;

  // 【林子的邊】田色在空地與林地之間漸變，寬幾十公尺，近看是一圈糊掉的暗影。照細節把漸變
  // 拆成一塊一塊的落葉與草；兩頭（全是草、全是林地）不動
  if (crop < 0.5 && bare < 0.01) {
    float f = clamp((OPEN_LOG - dot(lc, vec3(0.3333))) / (OPEN_LOG - WOOD_LOG), 0.0, 1.0);
    float mixed = 4.0 * f * (1.0 - f);
    float f2 = clamp(f + (g.z * 0.9 + big * 0.35) * mixed * uDetailTone, 0.0, 1.0);
    c *= exp((f - f2) * (OPEN_LOG - WOOD_LOG) * keepGround);
  }
  float dry = clamp(big * 1.5 + g.z * 0.6, -1.0, 1.0) * uDetailTone * keepGround;
  float green = 1.0 - bare;
  vec3 tint = mix(vec3(1.0), dry > 0.0 ? vec3(1.2, 1.08, 0.98) : vec3(0.76, 0.9, 0.84), abs(dry) * (0.25 + 0.75 * green));

  float light = 1.0 + (g.z * tone + rows * (soil > 0.5 ? 0.3 : 0.24) + min(g.w, 0.0) * 0.35) * uDetailTone * keepGround;
  detailSlope = (g.xy * bump * 3.0 + rowSlope) * uDetailBump * keepGround;
  detailRough = road * (0.08 + 0.1 * g.z);
  return c * tint * max(light, 0.25);
}
`
}
