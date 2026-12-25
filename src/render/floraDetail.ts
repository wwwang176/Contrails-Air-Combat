import { MeshStandardMaterial } from 'three'
import { BROAD_CROWN_R, BUSH_R, CONE_CROWN_R } from '../specs/flora'
import { BUILDING_DEPTH, BUILDING_WALL, BUILDING_WIDTH, CROWN_SPAN, type MeshPool } from './floraShapes'
import { DETAIL_LAYER, groundDetailUniforms } from './groundDetail'
import { FIELD_COLORS, type Season } from './season'

/**
 * # 樹與房子表面的細節
 *
 * 幾何一個三角形都不加：
 *
 * - **樹**：葉叢的深淺與凹凸（細節貼圖的 `leaf` 層，一個像素查一次）、樹冠下緣與內側比頂上暗、
 *   逆光時葉子透一點光
 * - **房子**：牆上的窗、門、窗板、木構架，斜屋頂的一排排瓦，屋簷下與牆腳變暗，牆與瓦的斑駁
 *
 * 【按物件自己的座標鋪，單位是公尺】實例各軸的縮放乘進座標裡，寬的房子窗比較多，不是窗比較寬。
 * 面的方向由螢幕導數算 —— 池幾何共用頂點，沒有可用的面法線。
 *
 * 【遠處自己會消失】貼圖靠 mipmap 平均成 0，窗與瓦照像素蓋住的大小淡成平均色，所以不另外
 * 照距離切換。
 *
 * 【樹的明暗與透光每一級都要一樣】3 km 外的點照 `viewShade.ts` 的表畫，表用同一組常數
 * （`crownShade`、`LEAF_THROUGH`）；只改一邊的話換級的那一圈會看到明暗交界。
 */

/** 樹冠最低處與最高處的明暗倍率。兩者之間按高度線性 */
const CROWN_DARK = 0.68
const CROWN_LIGHT = 1.14

/** 正對著太陽看時，葉子透過來的光是受光面的幾成 */
export const LEAF_THROUGH = 0.45

/** 透光集中在太陽方向的程度：視線與陽光夾角餘弦的幾次方 */
export const LEAF_THROUGH_POWER = 4

/** 樹冠上 `h`（0 = 下緣、1 = 頂）那一點的明暗倍率 */
export function crownShade(h: number): number {
  return CROWN_DARK + (CROWN_LIGHT - CROWN_DARK) * Math.min(1, Math.max(0, h))
}

/** 葉叢貼圖一張鋪幾公尺；積雪的樹冠是一團一團的，鋪得比較大 */
const LEAF_TILE = 15
const SNOW_LEAF_TILE = 34
/** 葉叢深淺與凹凸的倍率。樹冠蓋著雪時縫裡也是雪，深淺淡很多 */
const LEAF_TONE = { leaf: 1.3, snow: 0.34 } as const
const LEAF_BUMP = { leaf: 0.9, snow: 0.5 } as const

/** 網格池的材質分三種著色器 */
type Look = 'leaf' | 'leafFar' | 'building'

/** 房子的樣子，著色器的 `uFlora.w` */
const STYLE = { house: 0, barn: 1, church: 2 } as const

/** 教堂本堂的半寬、半深、牆高，見 `floraShapes.ts` 的 `church` */
const CHURCH_SIZE = [4.5, 9, 6] as const

interface PoolLook {
  readonly look: Look
  /** 樹：樹冠下緣、樹冠高、半徑、0。房子：半寬、半深、牆高、`STYLE` */
  readonly v: readonly [number, number, number, number]
}

const crown = (look: Look, s: { readonly y0: number; readonly h: number }, r: number): PoolLook =>
  ({ look, v: [s.y0, s.h, r, 0] })
const block = (style: number): PoolLook =>
  ({ look: 'building', v: [BUILDING_WIDTH / 2, BUILDING_DEPTH / 2, BUILDING_WALL, style] })

const LOOKS: Record<MeshPool, PoolLook> = {
  broadHigh: crown('leaf', CROWN_SPAN.broad, BROAD_CROWN_R),
  broadNear: crown('leaf', CROWN_SPAN.broad, BROAD_CROWN_R),
  broadMid: crown('leafFar', CROWN_SPAN.broad, BROAD_CROWN_R),
  coneHigh: crown('leaf', CROWN_SPAN.cone, CONE_CROWN_R),
  coneNear: crown('leaf', CROWN_SPAN.cone, CONE_CROWN_R),
  coneMid: crown('leafFar', CROWN_SPAN.cone, CONE_CROWN_R),
  bushHigh: crown('leaf', CROWN_SPAN.bush, BUSH_R),
  bushNear: crown('leaf', CROWN_SPAN.bush, BUSH_R),
  bushMid: crown('leafFar', CROWN_SPAN.bush, BUSH_R),
  house: block(STYLE.house),
  houseSlate: block(STYLE.house),
  barn: block(STYLE.barn),
  barnTar: block(STYLE.barn),
  church: { look: 'building', v: [...CHURCH_SIZE, STYLE.church] },
}

const VERTEX_PARS = `
varying vec3 vFloraPos;
flat varying vec4 vFloraInst;
flat varying vec3 vFloraScale;
`
const VERTEX = `
{
  vec3 fs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vFloraPos = position * fs;
  vFloraScale = fs;
  vec2 at = instanceMatrix[3].xz;
  vFloraInst = vec4(instanceMatrix[2].z / fs.z, instanceMatrix[2].x / fs.z,
    fract(sin(dot(at, vec2(0.129898, 0.78233))) * 43758.5453), fract(sin(dot(at, vec2(0.269, 0.1833))) * 24634.6345));
}
`

const PARS = `
varying vec3 vFloraPos;
flat varying vec4 vFloraInst;
flat varying vec3 vFloraScale;
uniform vec4 uFlora;
uniform float uDetailOn;
vec3 floraToView(vec3 v) {
  return mat3(viewMatrix) * vec3(v.x * vFloraInst.x + v.z * vFloraInst.y, v.y, -v.x * vFloraInst.y + v.z * vFloraInst.x);
}
vec3 floraFace() { return normalize(cross(dFdx(vFloraPos), dFdy(vFloraPos))); }
`

const DETAIL_PARS = `
uniform highp sampler2DArray uDetail;
vec3 floraBump = vec3(0.0);
`

/** 樹冠上下的明暗，四級共用 */
const CROWN = `
float fh = clamp((vFloraPos.y / vFloraScale.y - uFlora.x) / uFlora.y, 0.0, 1.0);
diffuseColor.rgb *= mix(1.0, mix(${CROWN_DARK.toFixed(3)}, ${CROWN_LIGHT.toFixed(3)}, fh), uDetailOn);
`

const LEAF = (snow: boolean): string => `
{
  vec3 fn = abs(floraFace());
  bool ft = fn.y > fn.x && fn.y > fn.z;
  bool fx = !ft && fn.x > fn.z;
  vec2 fuv = ft ? vFloraPos.xz : fx ? vFloraPos.zy : vFloraPos.xy;
  vec4 fd = texture(uDetail, vec3(fuv / ${(snow ? SNOW_LEAF_TILE : LEAF_TILE).toFixed(1)} + vFloraInst.zw, ${DETAIL_LAYER.leaf.toFixed(1)}));
  vec2 fs = (fd.rg * 2.0 - 1.0) * uDetailOn;
  floraBump = ft ? vec3(fs.x, 0.0, fs.y) : fx ? vec3(0.0, fs.y, fs.x) : vec3(fs.x, fs.y, 0.0);
  floraBump *= ${(snow ? LEAF_BUMP.snow : LEAF_BUMP.leaf).toFixed(2)};
  diffuseColor.rgb *= max(0.05, 1.0 + (fd.b * 2.0 - 1.0) * ${(snow ? LEAF_TONE.snow : LEAF_TONE.leaf).toFixed(2)} * uDetailOn);
}
`

/** 逆光時葉子透過來的光。第一盞平行光是太陽 */
const LEAF_LIGHT = `
#if NUM_DIR_LIGHTS > 0
{
  float ff = pow(max(0.0, -dot(geometryViewDir, directionalLights[0].direction)), ${LEAF_THROUGH_POWER.toFixed(1)});
  reflectedLight.directDiffuse += directionalLights[0].color * BRDF_Lambert(material.diffuseColor) * (${LEAF_THROUGH.toFixed(3)} * ff * uDetailOn);
}
#endif
`

const BUILDING_PARS = `
float floraBand(float d, float halfW, float px) {
  return clamp((halfW - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * halfW / px);
}
float floraRect(vec2 d, vec2 halfS, vec2 px) { return floraBand(d.x, halfS.x, px.x) * floraBand(d.y, halfS.y, px.y); }
float floraHash(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233)) + vFloraInst.z * 61.7) * 43758.5453); }
`

/**
 * 牆：一面牆照寬分成幾格、照高分成幾層，一格一扇窗；`fa` 是窗在一格裡佔的面積，看不清一格時
 * 用它。斜屋頂：一排瓦 `0.45` m
 */
const BUILDING = (snow: boolean): string => `
if (uDetailOn > 0.5) {
  vec3 face = floraFace();
  vec3 fn = abs(face);
  bool side = fn.x > fn.z;
  bool slope = fn.y > 0.25;
  float slant = max(0.2, length(fn.xz));
  float fu = side ? vFloraPos.z : vFloraPos.x;
  vec2 fp = vec2(fu, slope ? vFloraPos.y / slant : vFloraPos.y);
  vec2 px = max(fwidth(fp), vec2(1.0e-4));
  float wallH = uFlora.z * vFloraScale.y;
  vec2 off = vFloraInst.zw * 7.0;
  vec4 big = texture(uDetail, vec3(fp / 19.0 + off, ${(snow ? DETAIL_LAYER.snow : DETAIL_LAYER.gravel).toFixed(1)}));
  vec4 fine = texture(uDetail, vec3(fp.yx / 5.3 + off.yx, ${(snow ? DETAIL_LAYER.snow : DETAIL_LAYER.gravel).toFixed(1)}));
  float tone = (big.b * 2.0 - 1.0) * 0.6 + (fine.b * 2.0 - 1.0) * 0.45;
  vec3 col = diffuseColor.rgb;
  if (slope) {
    col *= 1.0 + tone * ${snow ? '0.22' : '0.75'};
    ${snow ? '' : `
    float row = fp.y / 0.45;
    float seen = 1.0 - smoothstep(0.3, 0.9, px.y / 0.45);
    float saw = fract(row);
    col *= 1.0 + (saw - 0.5) * 0.55 * seen;
    float tile = floraHash(vec2(floor(fp.x / 0.6 + floor(row) * 0.5), floor(row)));
    col *= 1.0 + (tile - 0.5) * 0.3 * seen * (1.0 - smoothstep(0.3, 0.9, px.x / 0.6));
    `}
    col *= mix(0.72, 1.0, smoothstep(0.0, 0.55, (vFloraPos.y - wallH) / slant));
    vec2 fs = (fine.rg * 2.0 - 1.0) * 0.25;
    floraBump = side ? vec3(0.0, fs.y, fs.x) : vec3(fs.x, fs.y, 0.0);
  } else if (fp.y > wallH) {
    float board = fp.x / 0.35;
    col *= 0.8 + tone * 0.4 + (floraHash(vec2(floor(board), 3.0)) - 0.5) * 0.3 * (1.0 - smoothstep(0.3, 0.9, px.x / 0.35));
  } else {
    vec3 plaster = col;
    col *= 1.0 + tone * 0.38;
    float wide = 2.0 * (side ? uFlora.y * vFloraScale.z : uFlora.x * vFloraScale.x);
    bool barn = uFlora.w == 1.0;
    bool church = uFlora.w == 2.0;
    float floors = church ? 1.0 : max(1.0, floor(wallH / 2.9));
    float cols = max(1.0, floor(wide / (church ? 3.4 : barn ? 3.6 : 2.5)));
    vec2 cell = vec2(wide / cols, wallH / floors);
    vec2 g = vec2(fp.x + 0.5 * wide, fp.y) / cell;
    vec2 id = floor(g);
    vec2 d = (g - id - vec2(0.5, 0.52)) * cell;
    vec2 halfS = church ? vec2(0.5, 1.7) : barn ? vec2(0.42, 0.4) : vec2(0.5, 0.68);
    float pick = floraHash(id + (side ? 17.0 : 0.0) + (face.x + face.z > 0.0 ? 5.0 : 0.0));
    float open = step(barn ? 0.55 : 0.12, pick);
    float far = smoothstep(0.3, 0.8, max(px.x / cell.x, px.y / cell.y));
    float fa = 4.0 * halfS.x * halfS.y / (cell.x * cell.y) * (barn ? 0.45 : 0.88);
    ${snow ? '' : `
    if (!barn && !church && vFloraInst.w < 0.34) {
      vec2 e = (0.5 - abs(g - id - 0.5)) * cell;
      float beam = max(floraBand(e.x, 0.13, px.x), max(floraBand(e.y, 0.13, px.y), floraBand(d.y + 0.95, 0.09, px.y)));
      col = mix(col, vec3(0.055, 0.036, 0.024), mix(beam, 0.16, far) * 0.9);
    }`}
    float leaf = ${snow ? '0.0' : '!barn && !church && vFloraInst.w > 0.5 ? 1.0 : 0.0'};
    float shut = floraRect(vec2(abs(d.x) - halfS.x - 0.3, d.y), vec2(0.24, halfS.y), px) * leaf * open;
    col = mix(col, vFloraInst.z > 0.5 ? vec3(0.035, 0.07, 0.045) : vec3(0.1, 0.055, 0.03), mix(shut, fa * leaf * 0.8, far) * 0.85);
    float frame = floraRect(d, halfS + 0.11, px) * open;
    col = mix(col, plaster * 1.18, frame * (1.0 - far));
    float glass = floraRect(d, halfS, px) * open;
    float bar = church ? 0.0 : max(floraBand(d.x, 0.035, px.x), floraBand(d.y - 0.15, 0.035, px.y)) * 0.6;
    vec3 pane = vec3(0.018, 0.022, 0.026) * (0.7 + pick);
    col = mix(col, mix(pane, plaster, bar), mix(glass, 0.0, far));
    col = mix(col, pane, far * fa);
    if (!side && (barn || face.z > 0.0 || church)) {
      vec2 ds = barn ? vec2(min(1.6, wide * 0.2), min(1.75, wallH * 0.36)) : church ? vec2(0.9, 1.5) : vec2(0.52, 1.05);
      vec2 dd = vec2(fp.x - (barn || church ? 0.0 : (floor(cols * 0.5) - 0.5 * cols) * cell.x), fp.y - ds.y);
      float near = floraRect(dd, ds + vec2(0.45, 0.3), px);
      float seam = barn ? floraBand(dd.x, 0.05, px.x) : 0.0;
      col = mix(col, plaster * (1.0 + tone * 0.38), near);
      col = mix(col, mix(vec3(0.07, 0.042, 0.026), vec3(0.01), seam), floraRect(dd, ds, px));
    }
    col *= mix(0.55, 1.0, smoothstep(0.0, 0.95, wallH - fp.y));
    float damp = 1.0 - smoothstep(0.0, 1.1 + tone * 0.6, fp.y);
    col *= mix(vec3(1.0), ${snow ? 'vec3(0.8, 0.79, 0.78)' : 'vec3(0.62, 0.56, 0.48)'}, damp);
  }
  diffuseColor.rgb = max(col, vec3(0.0));
}
`

const BUMP = `
normal = normalize(normal - floraToView(floraBump));
`

function patch(frag: string, look: Look, snow: boolean): string {
  const at = (s: string, hook: string, add: string): string => s.replace(hook, `${hook}\n${add}`)
  const building = look === 'building'
  const detail = look !== 'leafFar'
  let s = at(frag, '#include <common>', PARS + (detail ? DETAIL_PARS : '') + (building ? BUILDING_PARS : ''))
  s = at(s, '#include <color_fragment>', building ? BUILDING(snow) : CROWN + (detail ? LEAF(snow) : ''))
  if (detail) s = at(s, '#include <normal_fragment_maps>', BUMP)
  if (!building) s = at(s, '#include <lights_fragment_end>', LEAF_LIGHT)
  return s
}

/**
 * 替一個池的網格材質裝上細節。`fade` 是再改一次片段著色器（換級淡化的丟棄），`key` 分辨它。
 *
 * 【貼圖等到編譯才建】單元測試建植被不畫，不必付算貼圖的時間
 */
export function installFloraDetail(
  m: MeshStandardMaterial, pool: MeshPool, season: Season, key: string,
  fade: (shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string }) => void,
): void {
  const { look, v } = LOOKS[pool]
  const snow = FIELD_COLORS[season].layout === 'steppe'
  m.onBeforeCompile = (shader) => {
    const { uDetail, uDetailOn } = groundDetailUniforms(4)
    Object.assign(shader.uniforms, { uDetailOn, uFlora: { value: v } }, look === 'leafFar' ? {} : { uDetail })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = patch(shader.fragmentShader, look, snow)
    fade(shader)
  }
  m.customProgramCacheKey = () => `flora-mesh:${look}${snow ? ':snow' : ''}${key}`
}
