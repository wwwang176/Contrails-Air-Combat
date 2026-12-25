import type { Color, MeshStandardMaterial } from 'three'
import { DETAIL_LAYER, groundDetailGlsl, groundDetailUniforms } from './groundDetail'

/**
 * # 島嶼地面的細節
 *
 * 群島與雷伊泰的地面是頂點色，沒有田色貼圖可以把大塊的深淺先烘進去，所以全部逐像素算：
 * 幾次貼圖取樣，沒有田色算式，不貴。紋理與內陸同一張（`groundDetail.ts`），草、沙、路各用一層；
 * 沙借雪那一層的風紋。
 */

/** 細的紋理補到離鏡頭多遠，m；最後 `FINE_BAND` 淡出。與內陸的 `fineRadius` 相同 */
const FINE_RADIUS = 500
const FINE_BAND = 100

export interface LandDetailOptions {
  /** 沒有樹的地色、林子底下的地色：兩者之間的漸變拆成一塊一塊的 */
  readonly open: Color
  readonly wood: Color
  /** 這個高度以下是沙，m */
  readonly sandTop: number
  /** GLSL 運算式：這一點被路蓋住多少，0..1。省略 = 沒有路 */
  readonly road?: string
}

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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLandWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    // 沙的分界加一點起伏，不是一條等高線
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLandWorld;
vec4 fieldRow = vec4(0.0);
float fieldKind = 0.0;
float fieldGrime = 0.0;
${groundDetailGlsl('summer', { open: o.open.getHex(), wood: o.wood.getHex() })}`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
if (uDetailOn > 0.5) {
  vec2 w = vLandWorld.xz;
  vec2 gx = dFdx(w);
  vec2 gy = dFdy(w);
  float la = length(gx);
  float lb = length(gy);
  float px = max(max(min(la, lb), max(la, lb) * 0.35), 1.0e-3);
  float edge = detailTap(w, px, 0.0, 47.0, 0.4536, 0.8912).z * 3.0;
  fieldKind = vLandWorld.y + edge < ${o.sandTop.toFixed(1)} ? ${snow.toFixed(1)} : ${o.road === undefined ? grass.toFixed(1) : `(${o.road} > 0.5 ? ${gravel.toFixed(1)} : ${grass.toFixed(1)})`};
  diffuseColor.rgb = detailCoarse(diffuseColor.rgb, w, px);
  float fine = 1.0 - smoothstep(${(FINE_RADIUS - FINE_BAND).toFixed(1)}, ${FINE_RADIUS.toFixed(1)}, distance(w, cameraPosition.xz));
  if (fine > 0.0) diffuseColor.rgb = detailFine(diffuseColor.rgb, w, gx, gy, fine, fine);
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor - detailRough, 0.3, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(normal - (viewMatrix * vec4(detailSlope.x, 0.0, detailSlope.y, 0.0)).xyz);`)
  }
  material.customProgramCacheKey = () => `${key()}:land-detail:${o.sandTop}:${o.road ?? ''}`
}
