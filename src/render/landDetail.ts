import { Color, type MeshStandardMaterial } from 'three'
import { FOAM_NOISE_GLSL } from './foamNoise'
import { OCEAN_HEIGHT_GLSL } from './oceanShaders'
import {
  FOAM_FAR, ROCK_HEX, SHORE_FOAM_COLOR, SHORE_FOAM_GLSL, SHORE_FOAM_OPACITY, WET_TINT, type ShoreSea,
} from './shoreFoam'
import { DETAIL_LAYER, groundDetailGlsl, groundDetailUniforms } from './groundDetail'

/**
 * # 島嶼地面的細節
 *
 * 群島與雷伊泰的地面是頂點色，沒有田色貼圖可以把大塊的深淺先烘進去，所以全部逐像素算：
 * 幾次貼圖取樣，沒有田色算式，不貴。紋理與內陸同一張（`groundDetail.ts`），草、沙、路各用一層；
 * 沙借雪那一層的風紋、岩石借碎石那一層。
 *
 * 【幾何要帶 `aShore`】沙灘頂的高度與岩石的份量（`shoreProfile.ts`）。沒帶的話讀到 0，整座島沒有沙
 */

/** 細的紋理補到離鏡頭多遠，m；最後 `FINE_BAND` 淡出。與內陸的 `fineRadius` 相同 */
const FINE_RADIUS = 500
const FINE_BAND = 100

export interface LandDetailOptions {
  /** 沒有樹的地色、林子底下的地色：兩者之間的漸變拆成一塊一塊的 */
  readonly open: Color
  readonly wood: Color
  /** 沙的顏色。頂點色一律是草，沙由這裡逐像素畫：照頂點分的話交界是一格一格的大鋸齒 */
  readonly sand: Color
  /** 沙與草的交界上下起伏多少，沙灘頂高度的幾成。太小的話看起來是一條等高線 */
  readonly edge: number
  /** GLSL 運算式：這一點被路蓋住多少，0..1。省略 = 沒有路 */
  readonly road?: string
  /** 浪沖上岸的泡沫。省略 = 不畫 */
  readonly sea?: ShoreSea | undefined
}

function glsl(c: Color): string {
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}

const ROCK = new Color(ROCK_HEX)
/** 空草地上乾枯與低濕的草。一片一片，寬幾十到兩三百公尺；沒有的話從空中看整座島是同一種綠 */
const STRAW = new Color(0x707a4a)
const DAMP = new Color(0x2f4a30)
/** 斑塊最濃的地方蓋掉幾成的底色 */
const STRAW_SHARE = 0.7
const DAMP_SHARE = 0.75
/** 高過這裡的地面浪打不到，不算泡沫，m：浪峰加上沖上岸的高度 */
const FOAM_REACH = 6
/** 被海水打濕的範圍：`WET_BASE` + 沙灘頂高度的幾成以上全乾，m。沙灘越長濕的一帶越寬 */
const WET_BASE = 0.2
const WET_SHARE = 0.32
/** 濕沙的粗糙度少多少：表面有一層水，迎光時會反光 */
const WET_GLOSS = 0.5
/** 濕的地方反光的強度倍率：1 會亮得像積水 */
const WET_SHINE = 0.5

/**
 * 掛在材質自己的 `onBeforeCompile` 之後、`matteGround` 之前。插在 `alphamap_fragment`：
 * 材質自己畫在 `color_fragment` 後面的樹冠、路都已經上色。快取鍵跟著延伸
 */
export function landDetail(material: MeshStandardMaterial, o: LandDetailOptions): void {
  const compile = material.onBeforeCompile
  const key = material.customProgramCacheKey.bind(material)
  const { grass, gravel, snow } = DETAIL_LAYER
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    Object.assign(shader.uniforms, groundDetailUniforms(renderer.capabilities.getMaxAnisotropy()))
    if (o.sea !== undefined) Object.assign(shader.uniforms, o.sea.height, { uFoamNoise: o.sea.foamNoise })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aShore;\nvarying vec2 vShore;\nvarying vec3 vLandWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShore = aShore;\nvLandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vShore;
varying vec3 vLandWorld;
vec4 fieldRow = vec4(0.0);
float fieldKind = 0.0;
float fieldGrime = 0.0;
${o.sea === undefined ? '' : OCEAN_HEIGHT_GLSL + FOAM_NOISE_GLSL + SHORE_FOAM_GLSL}
${groundDetailGlsl('summer', { open: o.open.getHex(), wood: o.wood.getHex() })}`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
vec2 w = vLandWorld.xz;
vec2 gx = dFdx(w);
vec2 gy = dFdy(w);
float la = length(gx);
float lb = length(gy);
float px = max(max(min(la, lb), max(la, lb) * 0.35), 1.0e-3);
float landSand = 0.0;
float landWet = 0.0;
float landRock = 0.0;
float shoreEdge = vShore.x * ${o.edge.toFixed(2)};
// 內陸比這裡高，整段跳過
if (vLandWorld.y < vShore.x + 1.6 * shoreEdge) {
  float n1 = detailTap(w, px, 0.0, 47.0, 0.4536, 0.8912).z;
  float n2 = detailTap(w, px, 0.0, 211.0, -0.6536, 0.7568).z;
  landSand = 1.0 - smoothstep(vShore.x - 0.2 * shoreEdge, vShore.x + 0.9 * shoreEdge, vLandWorld.y + (0.5 * n1 + 0.8 * n2) * shoreEdge);
  // 沙換成岩石的地方也是一塊一塊的，不是整片慢慢變色
  landRock = vShore.y <= 0.0 ? 0.0 : smoothstep(0.35, 0.65, vShore.y + (n1 + n2) * 0.8 * (1.0 - vShore.y));
  // 岩石的深淺比沙大得多：凹處暗、受光的面亮，不然看起來是一片泥
  vec3 rock = ${glsl(ROCK)} * clamp(1.0 + 1.5 * n1 + 0.7 * n2, 0.45, 1.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(${glsl(o.sand)}, rock, landRock), landSand);
  float dryAt = ${WET_BASE.toFixed(2)} + ${WET_SHARE.toFixed(2)} * vShore.x;
  landWet = landSand * (1.0 - smoothstep(0.2 * dryAt, dryAt, vLandWorld.y + (0.7 * n2 + 0.25 * n1) * dryAt));
}
if (uDetailOn > 0.5) {
  // 【林地不畫】地色在草與樹冠之間漸變，越靠近樹冠色斑塊越淡
  vec3 landSpan = ${glsl(o.open)} - ${glsl(o.wood)};
  float meadow = clamp(dot(diffuseColor.rgb - ${glsl(o.wood)}, landSpan) / dot(landSpan, landSpan), 0.0, 1.0) * (1.0 - landSand)${o.road === undefined ? '' : ` * (1.0 - ${o.road})`};
  if (meadow > 0.0) {
    float m1 = detailTap(w, px, 0.0, 1730.0, 0.8829, 0.4695).z;
    float m2 = detailTap(w, px, 0.0, 610.0, 0.6157, 0.7880).z;
    float m3 = detailTap(w, px, 0.0, 97.0, -0.2588, 0.9659).z;
    float patchy = m1 * 0.85 + m2 * 0.6 + m3 * 0.16;
    diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(STRAW)}, smoothstep(0.0, 0.6, patchy) * ${STRAW_SHARE.toFixed(2)} * meadow);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${glsl(DAMP)}, smoothstep(0.0, 0.6, -patchy) * ${DAMP_SHARE.toFixed(2)} * meadow);
  }
  fieldKind = landSand > 0.5 ? (landRock > 0.5 ? ${gravel.toFixed(1)} : ${snow.toFixed(1)}) : ${o.road === undefined ? grass.toFixed(1) : `(${o.road} > 0.5 ? ${gravel.toFixed(1)} : ${grass.toFixed(1)})`};
  diffuseColor.rgb = detailCoarse(diffuseColor.rgb, w, px);
  float fine = 1.0 - smoothstep(${(FINE_RADIUS - FINE_BAND).toFixed(1)}, ${FINE_RADIUS.toFixed(1)}, distance(w, cameraPosition.xz));
  if (fine > 0.0) diffuseColor.rgb = detailFine(diffuseColor.rgb, w, gx, gy, fine, fine);
}
diffuseColor.rgb *= mix(vec3(1.0), ${WET_TINT}, landWet);
detailRough += ${WET_GLOSS.toFixed(2)} * landWet;`)
      // 【與海面的白沫一樣疊在打完光的顏色上】先染再打光的話，岸線兩側的白不一樣亮
      .replace('#include <opaque_fragment>', o.sea === undefined ? '#include <opaque_fragment>' : `#include <opaque_fragment>
float swashDist = distance(vLandWorld, cameraPosition);
if (vLandWorld.y < ${FOAM_REACH.toFixed(1)} && swashDist < ${FOAM_FAR[1].toFixed(1)}) {
  float swashRise = vLandWorld.y - oceanWaveHeight(vLandWorld.xz, oceanVCell(vLandWorld.xz - uOrigin));
  // 水面下的地被海蓋住，不必畫。留 0.8 m：海面網格是直線接起來的，比算出來的浪高低一點
  float swash = swashRise < -0.8 ? 0.0 : shoreFoam(vLandWorld.xz, swashRise, max(la, lb), uTime);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, ${SHORE_FOAM_COLOR}, ${SHORE_FOAM_OPACITY.toFixed(2)} * swash
    * (1.0 - smoothstep(${FOAM_FAR[0].toFixed(1)}, ${FOAM_FAR[1].toFixed(1)}, swashDist)));
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor - detailRough, 0.3, 1.0);`)
      // 【排在 matteGround 的倍率之前】兩邊都是乘法，次序不影響結果
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
float wetShine = mix(1.0, ${WET_SHINE.toFixed(2)}, landWet);
reflectedLight.directSpecular *= wetShine;
reflectedLight.indirectSpecular *= wetShine;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(normal - (viewMatrix * vec4(detailSlope.x, 0.0, detailSlope.y, 0.0)).xyz);`)
  }
  material.customProgramCacheKey = () => `${key()}:land-detail:${o.edge}:${o.road ?? ''}:${o.sea !== undefined}`
}
