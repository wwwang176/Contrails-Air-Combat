import {
  DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RGBAFormat, RepeatWrapping,
  UnsignedByteType, type Texture,
} from 'three'
import { registerReflective } from '../environment'
import { PIT, type PitVolume } from './pitGeometry'

/**
 * # 座艙內裝的表面
 *
 * 顏色、粗糙度與金屬度來自頂點（`pitGeometry.ts`），這裡加上使用痕跡：
 *
 * - 漆：稜邊掉漆露出鋁、手腳常碰的地方掉得多，褪色、刮痕，朝上的面積灰，角落積黑垢
 * - 地板：鞋底踩出來的大片磨損與泥灰
 * - 皮革：皺紋與磨白的邊；織帶：編紋與汗漬；橡膠：灰與磨痕；金屬：髒手印、刮痕
 *
 * 花紋都查同一張雜訊圖，放大倍數不同。數值單位是公尺。
 */

/** 雜訊圖的邊長，px */
const SIZE = 256

/** 可重現的亂數 */
function random(seed: number): () => number {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 四邊接得起來的雲狀雜訊，0…1、拉滿對比。`cells` 是最粗那一層一邊幾格 */
function clouds(cells: number, octaves: number, rnd: () => number): Float32Array {
  const out = new Float32Array(SIZE * SIZE)
  for (let o = 0, n = cells, amp = 1; o < octaves; o++, n *= 2, amp *= 0.55) {
    const grid = Float32Array.from({ length: n * n }, rnd)
    for (let y = 0; y < SIZE; y++) {
      const gy = y / SIZE * n, j = Math.floor(gy), fy = (gy - j) ** 2 * (3 - 2 * (gy - j))
      for (let x = 0; x < SIZE; x++) {
        const gx = x / SIZE * n, i = Math.floor(gx), fx = (gx - i) ** 2 * (3 - 2 * (gx - i))
        const at = (a: number, b: number): number => grid[(b % n) * n + a % n]!
        const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx
        const low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx
        out[y * SIZE + x]! += (top + (low - top) * fy) * amp
      }
    }
  }
  let lo = Infinity, hi = -Infinity
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v }
  return out.map((v) => (v - lo) / (hi - lo))
}

/** 細刮痕：亂方向的短線，兩端淡掉 */
function scratches(count: number, rnd: () => number): Float32Array {
  const out = new Float32Array(SIZE * SIZE)
  for (let i = 0; i < count; i++) {
    let x = rnd() * SIZE, y = rnd() * SIZE
    const a = rnd() * Math.PI * 2, len = 12 + rnd() * 70, depth = 0.35 + rnd() * 0.65, bend = (rnd() - 0.5) * 0.012
    for (let s = 0; s < len; s++) {
      x += Math.cos(a + bend * s); y += Math.sin(a + bend * s)
      const k = (((y | 0) % SIZE + SIZE) % SIZE) * SIZE + ((x | 0) % SIZE + SIZE) % SIZE
      out[k] = Math.max(out[k]!, depth * Math.sin(Math.PI * (s + 0.5) / len))
    }
  }
  return out
}

let noise: DataTexture | null = null

/** r 大片深淺、g 細顆粒、b 刮痕、a 碎片（掉漆的形狀）。全部座艙共用一張 */
function pitNoise(): Texture {
  if (noise !== null) return noise
  const rnd = random(20461)
  const layers = [clouds(4, 5, rnd), clouds(64, 2, rnd), scratches(120, rnd), clouds(20, 4, rnd)]
  const data = new Uint8Array(SIZE * SIZE * 4)
  layers.forEach((l, c) => l.forEach((v, i) => { data[i * 4 + c] = Math.round(v * 255) }))
  noise = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType)
  noise.wrapS = noise.wrapT = RepeatWrapping
  noise.magFilter = LinearFilter
  noise.minFilter = LinearMipmapLinearFilter
  noise.generateMipmaps = true
  noise.anisotropy = 8
  noise.needsUpdate = true
  return noise
}

const VARYINGS = /* glsl */ `
varying vec3 vPitAt;
varying vec2 vPitUv;
varying vec3 vPitFace;
varying vec3 vPitEdge;
varying vec3 vPitColor;
varying vec4 vPitKind;
`

const VERTEX_PARS = /* glsl */ `
attribute vec3 pitAt;
attribute vec2 pitUv;
attribute vec3 pitFace;
attribute vec3 pitEdge;
attribute vec3 pitColor;
attribute vec4 pitKind;
${VARYINGS}`

const VERTEX_MAIN = /* glsl */ `
vPitAt = pitAt;
vPitUv = pitUv;
vPitFace = pitFace;
vPitEdge = pitEdge;
vPitColor = pitColor;
vPitKind = pitKind;
`

/**
 * `uPitHeights`：x = 地板在這個高度以下、y = 座艙邊緣的高度。`pitRim`：離稜邊 `e`（m）以內、寬 `w` 的一條，
 * 邊緣照像素柔化
 */
const FRAGMENT_PARS = /* glsl */ `
${VARYINGS}
uniform sampler2D uPitNoise;
uniform highp sampler3D uPitVolume;
uniform vec3 uPitOrigin;
uniform vec3 uPitSize;
uniform vec2 uPitHeights;
float pitBump = 0.0;
float pitShade = 1.0;
const vec3 PIT_ALU = vec3(0.40, 0.41, 0.40);
const vec3 PIT_DUST = vec3(0.17, 0.145, 0.11);
const vec3 PIT_GRIME = vec3(0.022, 0.019, 0.015);
float pitRim(float e, float w) { float px = max(fwidth(e), 1.0e-5); return clamp((w - e) / px + 0.5, 0.0, 1.0) * min(1.0, w / px + 0.15); }
`

/**
 * 夜光漆的亮度，線性 RGB，微偏綠。夜裡沒有座艙燈，錶盤全靠它讀；大小固定，白天蓋不過日光
 */
const LUME = [0.066, 0.098, 0.05] as const
const LUME_GLSL = `vec3(${LUME.join(', ')})`

const k = (v: number): string => `abs(kind - ${v.toFixed(1)}) < 0.5`

/**
 * 接在粗糙度、金屬度算好之後、法線之前。
 *
 * - 雙面的薄片照看到的那一面算朝向；花紋的細節小於一個像素時退成平均（`close`）
 * - 掉漆 = 稜邊寬窄不一的一條，加上常碰的地方與地板整片的碎片，外緣一圈底漆
 * - 儀表面板（`face`）的痕跡減半、不整片掉漆，字與刻度才看得清
 * - 皮革的皺紋是碎片圖的等高線
 * - 沒有環境圖時金屬只剩一個高光點、整片發黑，金屬度壓低
 */
const SURFACE = /* glsl */ `
{
  float kind = vPitKind.x;
  float touch = vPitKind.w;
  float used = step(0.01, touch);
  roughnessFactor = vPitKind.y;
  float metalAmount = vPitKind.z;
  vec3 face = normalize(vPitFace);
  vec3 seenFace = gl_FrontFacing ? face : -face;
  vec4 large = texture2D(uPitNoise, vPitUv * 0.83 + 0.13);
  vec4 mid = texture2D(uPitNoise, vPitUv * 3.3 + 0.37);
  vec4 fine = texture2D(uPitNoise, vPitUv * 13.0 + 0.71);
  vec3 cell = (vPitAt + seenFace * 0.03 - uPitOrigin) / uPitSize;
  vec2 full = texture(uPitVolume, cell).rg;
  float corner = smoothstep(0.10, 0.42, full.r);
  float crowd = smoothstep(0.06, 0.34, full.g);
  float deep = clamp((uPitHeights.y - vPitAt.y) / 0.75, 0.0, 1.0);
  pitShade = mix(1.0, 0.62, deep) * mix(1.0, 0.55, crowd) * mix(1.0, 0.75, corner);
  float edge = min(vPitEdge.x, min(vPitEdge.y, vPitEdge.z));
  float up = smoothstep(0.45, 0.9, seenFace.y);
  float ground = up * smoothstep(uPitHeights.x + 0.06, uPitHeights.x - 0.02, vPitAt.y);
  float worn = clamp(touch + 0.7 * ground, 0.0, 1.5);
  float close = 1.0 - smoothstep(0.0006, 0.003, max(fwidth(vPitUv.x), fwidth(vPitUv.y)));
  float shape = 0.62 * mid.a + 0.38 * fine.a;

  if (${k(PIT.paint)} || ${k(PIT.face)}) {
    bool dial = ${k(PIT.face)};
    float amount = dial ? 0.55 : 1.0;
    vec3 col = diffuseColor.rgb;
    float grey = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col *= 1.0 + amount * (0.34 * (large.r - 0.5) + 0.22 * (mid.r - 0.5));
    col = mix(col, vec3(grey) * 1.12, amount * 0.22 * large.r);
    float rub = smoothstep(0.48, 0.85, mid.r * 0.6 + large.r * 0.4) * worn;
    roughnessFactor = clamp(roughnessFactor + 0.16 * (0.5 - mid.r) - 0.14 * rub, 0.25, 1.0);
    float scrape = max(mid.b * 0.55, fine.b * 0.5 * close) * smoothstep(0.30, 0.75, large.a) * worn * amount;
    col += (0.035 + 0.35 * col) * scrape;
    float ragged = smoothstep(0.34, 0.74, shape);
    float rubbed = smoothstep(0.42, 0.72, texture2D(uPitNoise, vPitUv * 1.7 + 0.55).r + 0.22 * (worn - 0.5));
    float width = (0.0004 + 0.0034 * ragged * ragged * (0.25 + 0.75 * rubbed)) * (0.35 + worn);
    float chip = pitRim(edge, width) * smoothstep(0.30, 0.55, shape + 0.30 * rubbed);
    float trodden = smoothstep(0.50, 0.78, texture2D(uPitNoise, vPitUv * 0.61 + 0.29).r);
    float patches = smoothstep(0.0, 0.05, shape - (1.06 - 0.16 * worn - 0.30 * trodden * (0.4 + 0.6 * ground))) * (dial ? 0.0 : 1.0);
    chip = max(chip, patches) * used;
    float primer = pitRim(edge, width * 1.5 + 0.0004) * smoothstep(0.35, 0.6, shape + 0.25 * rubbed) * used * (dial ? 0.0 : 1.0);
    col = mix(col, col * 0.55 + vec3(0.045, 0.043, 0.032), 0.55 * primer * (1.0 - chip));
    vec3 bare = PIT_ALU * (0.62 + 0.5 * mid.r);
    col = mix(col, bare, chip * (0.9 - 0.35 * ground));
    metalAmount = max(metalAmount, 0.75 * chip);
    roughnessFactor = mix(roughnessFactor, 0.42, chip);
    col *= 1.0 - 0.28 * ground * trodden;
    float dust = (0.10 + 0.55 * up * (0.35 + 0.65 * mid.r) + 0.35 * corner * up) * (0.55 + 0.6 * large.r) * used * (dial ? 0.35 : 1.0);
    dust = clamp(dust + 0.45 * ground * smoothstep(0.25, 0.8, large.r * 0.5 + mid.r * 0.5), 0.0, 0.85);
    col = mix(col, PIT_DUST, 0.42 * dust);
    roughnessFactor = mix(roughnessFactor, 0.95, 0.7 * dust);
    float grime = clamp(corner * (0.55 + 0.6 * mid.r) + 0.35 * crowd * large.r, 0.0, 1.0) * used * amount;
    float drip = smoothstep(0.55, 0.9, texture2D(uPitNoise, vPitUv * vec2(9.0, 0.7) + 0.2).r) * (1.0 - abs(seenFace.y)) * used * amount;
    col = mix(col, PIT_GRIME, clamp(0.62 * grime + 0.22 * drip * (0.4 + deep), 0.0, 0.85));
    diffuseColor.rgb = col;
    pitBump = -0.00022 * chip + 0.00003 * fine.g * close;
  } else if (${k(PIT.metal)}) {
    vec3 col = diffuseColor.rgb;
    col *= 0.74 + 0.42 * mid.r;
    float smear = smoothstep(0.35, 0.8, large.r * 0.5 + mid.r * 0.5);
    col = mix(col, PIT_GRIME * 2.0, used * clamp(0.36 * smear + 0.75 * corner * (0.5 + 0.5 * mid.r), 0.0, 0.8));
    roughnessFactor = clamp(roughnessFactor + 0.22 * smear + 0.2 * corner - 0.12 * worn * (1.0 - smear), 0.2, 1.0);
    float shine = max(fine.b * 0.5 * close, pitRim(edge, 0.0011)) * worn;
    col += 0.16 * shine;
    col = mix(col, PIT_DUST, 0.28 * up * mid.r * used);
    metalAmount *= 1.0 - 0.4 * smear * used;
    diffuseColor.rgb = col;
    pitBump = -0.00006 * fine.b * close;
  } else if (${k(PIT.leather)}) {
    float fold = (1.0 - smoothstep(0.0, 0.035, abs(mid.a - 0.5))) * smoothstep(0.45, 0.75, large.a);
    float pores = fine.g;
    vec3 col = diffuseColor.rgb * (0.78 + 0.45 * mid.r);
    col *= 1.0 - 0.10 * fold;
    float rubbed = clamp(pitRim(edge, 0.004 + 0.012 * mid.a) * 0.8 + 0.7 * smoothstep(0.5, 0.85, large.r * 0.6 + mid.r * 0.4) * worn, 0.0, 1.0);
    col = mix(col, col * 1.7 + vec3(0.05, 0.036, 0.022), 0.6 * rubbed);
    col = mix(col, PIT_GRIME, 0.6 * corner);
    roughnessFactor = clamp(roughnessFactor - 0.24 * rubbed + 0.1 * fold, 0.35, 1.0);
    col = mix(col, PIT_DUST, 0.16 * up * large.r);
    diffuseColor.rgb = col;
    pitBump = -0.0007 * fold * (0.4 + 0.6 * close) + 0.00022 * pores * close;
  } else if (${k(PIT.fabric)}) {
    float weave = sin(vPitUv.x * 2600.0) * sin(vPitUv.y * 2600.0) * close;
    vec3 col = diffuseColor.rgb * (0.82 + 0.3 * mid.r + 0.14 * weave);
    float stain = smoothstep(0.45, 0.8, large.r * 0.4 + mid.r * 0.6);
    col = mix(col, col * vec3(0.45, 0.40, 0.33), 0.75 * stain);
    col = mix(col, PIT_GRIME * 2.0, clamp(0.55 * corner + 0.45 * pitRim(edge, 0.003 + 0.004 * mid.a), 0.0, 0.8));
    diffuseColor.rgb = col;
    pitBump = 0.0002 * weave;
  } else if (${k(PIT.rubber)}) {
    vec3 col = diffuseColor.rgb * (0.8 + 0.5 * mid.r);
    float rubbed = max(pitRim(edge, 0.002 + 0.003 * mid.a), fine.b * close) * worn;
    col += 0.05 * rubbed;
    col = mix(col, PIT_DUST, 0.34 * (0.25 + 0.75 * up) * smoothstep(0.3, 0.8, mid.r) * used);
    diffuseColor.rgb = col;
    roughnessFactor = clamp(roughnessFactor - 0.18 * rubbed, 0.5, 1.0);
  } else if (${k(PIT.plastic)}) {
    vec3 col = diffuseColor.rgb * (0.85 + 0.3 * mid.r) + 0.03 * fine.b * close * worn;
    col = mix(col, PIT_DUST, 0.14 * up * mid.r + 0.25 * corner);
    roughnessFactor = clamp(roughnessFactor + 0.2 * mid.r, 0.2, 1.0);
    diffuseColor.rgb = col;
  } else if (used > 0.5) {
    diffuseColor.rgb *= vec3(0.92, 0.86, 0.72) * (0.85 + 0.2 * mid.r) * (1.0 - 0.5 * corner);
  }
  #ifdef USE_ENVMAP
    metalnessFactor = metalAmount;
  #else
    metalnessFactor = 0.25 * metalAmount;
  #endif
  if (${k(PIT.lume)}) totalEmissiveRadiance += ${LUME_GLSL};
}
`

/** 錶盤圈裡的刻度與數字發光。看綠色那一格：米白、琥珀色的字亮，紅色警戒區不亮。要在髒污改顏色之前 */
const DIAL_GLOW = /* glsl */ `
totalEmissiveRadiance += ${LUME_GLSL} * smoothstep(0.1, 0.45, texture2D(map, vMapUv).g) * texture2D(uPitDials, vMapUv).r;
`

const NORMAL = /* glsl */ `
if (pitBump != 0.0 || fwidth(pitBump) != 0.0) {
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1) * faceDirection;
  vec3 grad = sign(det) * (dFdx(pitBump) * r1 + dFdy(pitBump) * r2);
  normal = normalize(abs(det) * normal - grad);
}
`

/** 天空光照不進深處與雜物之間；太陽有影子貼圖，不必再暗一次 */
const LIGHT = /* glsl */ `
reflectedLight.indirectDiffuse *= pitShade;
reflectedLight.indirectSpecular *= pitShade * pitShade;
`

function swap(source: string, find: string, put: string): string {
  if (!source.includes(find)) throw new Error(`pitSkin：著色器找不到 ${find}`)
  return source.replace(find, put)
}

/** 姿態儀與航向帶：只有最亮的線與字塗夜光漆，姿態儀的天空那一半不發光 */
export function glowMarks(m: MeshStandardMaterial): void {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = swap(shader.fragmentShader, '#include <emissivemap_fragment>',
      `totalEmissiveRadiance += ${LUME_GLSL} * smoothstep(0.35, 0.6, texture2D(map, vMapUv).g);`)
  }
  m.customProgramCacheKey = () => 'pit-marks'
}

/**
 * 內裝的材質。`map` 是儀表與標牌的貼圖，沒有的那一份顏色取自頂點。
 *
 * @param dials 錶盤的遮罩（`dials.ts`），與 `map` 一起給
 * @param floorY 這個高度以下、朝上的面當成地板
 * @param railY 座艙邊緣的高度：越往下越暗
 */
export function createPitMaterial(volume: PitVolume, floorY: number, railY: number, map: Texture | null, dials: Texture | null = null): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ side: DoubleSide, map })
  // 貼圖畫得偏暗，提亮到跟旁邊的漆一致
  if (map !== null) m.color.setScalar(1.5)
  registerReflective(m, 'paint')
  const compile = m.onBeforeCompile
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms['uPitNoise'] = { value: pitNoise() }
    shader.uniforms['uPitVolume'] = { value: volume.texture }
    shader.uniforms['uPitOrigin'] = { value: volume.origin }
    shader.uniforms['uPitSize'] = { value: volume.size }
    shader.uniforms['uPitHeights'] = { value: [floorY, railY] }
    shader.vertexShader = swap(shader.vertexShader, '#include <common>', `#include <common>${VERTEX_PARS}`)
    shader.vertexShader = swap(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>${VERTEX_MAIN}`)
    let f = swap(shader.fragmentShader, '#include <common>', `#include <common>${FRAGMENT_PARS}`)
    if (map === null) f = swap(f, '#include <color_fragment>', 'diffuseColor.rgb = vPitColor;')
    if (dials !== null) {
      shader.uniforms['uPitDials'] = { value: dials }
      f = `uniform sampler2D uPitDials;\n${f}`
    }
    f = swap(f, '#include <normal_fragment_begin>', `${dials === null ? '' : DIAL_GLOW}${SURFACE}#include <normal_fragment_begin>`)
    f = swap(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
    shader.fragmentShader = swap(f, '#include <lights_fragment_end>', `#include <lights_fragment_end>${LIGHT}`)
  }
  m.customProgramCacheKey = () => `pit:${map === null ? 0 : 1}${dials === null ? 0 : 1}`
  return m
}
