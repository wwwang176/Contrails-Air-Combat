import { MeshStandardMaterial } from 'three'
import { BROAD_CROWN_R, BUSH_R, CONE_CROWN_R } from '../specs/flora'
import { BUILDING_DEPTH, BUILDING_WALL, BUILDING_WIDTH, CROWN_SPAN, type PoolName } from './floraShapes'
import { DETAIL_LAYER, groundDetailUniforms } from './groundDetail'
import { FIELD_COLORS, type Season } from './season'
import { leafTexture } from './floraLeaves'
import { LeafPart, VARIANTS } from './floraTrees'
import {
  AZIMUTHS, BIRCH_BARK, CORE_TONE, ELEVATIONS, ELEVATION_POWER, IMPOSTOR_CELL, SPECIES, leafToneGlsl, type Impostors, type ImpostorSpecies,
} from './floraImpostor'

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
 * 【樹的明暗與透光每一級都要一樣】6 km 外烘進地面的林子照 `viewShade.ts` 的表畫，表用同一組常數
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

/** 池的材質分四種著色器 */
type Look = 'leaf' | 'leafFar' | 'leafPoint' | 'building'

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

const LOOKS: Record<PoolName, PoolLook> = {
  broadHigh: crown('leaf', CROWN_SPAN.broad, BROAD_CROWN_R),
  broadNear: crown('leafFar', CROWN_SPAN.broad, BROAD_CROWN_R),
  broadMid: crown('leafFar', CROWN_SPAN.broad, BROAD_CROWN_R),
  broadPoint: crown('leafPoint', CROWN_SPAN.broad, BROAD_CROWN_R),
  coneHigh: crown('leaf', CROWN_SPAN.cone, CONE_CROWN_R),
  coneNear: crown('leafFar', CROWN_SPAN.cone, CONE_CROWN_R),
  coneMid: crown('leafFar', CROWN_SPAN.cone, CONE_CROWN_R),
  conePoint: crown('leafPoint', CROWN_SPAN.cone, CONE_CROWN_R),
  bushHigh: crown('leaf', CROWN_SPAN.bush, BUSH_R),
  bushNear: crown('leafFar', CROWN_SPAN.bush, BUSH_R),
  bushMid: crown('leafFar', CROWN_SPAN.bush, BUSH_R),
  bushPoint: crown('leafPoint', CROWN_SPAN.bush, BUSH_R),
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
/** 位置的兩個雜湊：造型、高矮、色調都照它挑，所以同一株在每一級都一樣 */
vec2 floraHashes(vec2 at) {
  return vec2(fract(sin(dot(at, vec2(0.129898, 0.78233))) * 43758.5453), fract(sin(dot(at, vec2(0.269, 0.1833))) * 24634.6345));
}
`
/**
 * 每一株的高矮胖瘦與色調，由位置的雜湊定。高度只縮不放：剔除的盒子照原本的大小算
 */
const VARY = `
vec3 floraStretch(vec2 h) { h.y = fract(h.y * 7.0); return vec3(0.86 + 0.2 * h.x, 0.8 + 0.2 * h.y, 0.86 + 0.2 * h.x); }
vec3 floraHue(vec2 h) { return mix(vec3(0.9, 0.97, 1.04), vec3(1.13, 1.04, 0.86), fract(h.x * 7.31 + h.y * 3.7)); }
`
const TREE_VERTEX_PARS = `
attribute vec3 aLeaf;
attribute vec3 position1, normal1, aLeaf1, position2, normal2, aLeaf2;
varying vec3 vLeaf;
`
const TREE_VERTEX = `
int form = int(vFloraInst.w * ${VARIANTS.toFixed(1)});
vLeaf = form == 0 ? aLeaf : form == 1 ? aLeaf1 : aLeaf2;
transformed = (form == 0 ? position : form == 1 ? position1 : position2) * floraStretch(vFloraInst.zw);
vFloraPos = transformed * vFloraScale;
vFloraScale *= floraStretch(vFloraInst.zw);
vNormal = normalMatrix * (mat3(instanceMatrix) * (form == 0 ? normal : form == 1 ? normal1 : normal2) / (vFloraScale * vFloraScale));
`

const VERTEX = `
{
  vec3 fs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vFloraPos = position * fs;
  vFloraScale = fs;
  vFloraInst = vec4(instanceMatrix[2].z / fs.z, instanceMatrix[2].x / fs.z, floraHashes(instanceMatrix[3].xz));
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
float fh = clamp((floraY - uFlora.x) / uFlora.y, 0.0, 1.0);
diffuseColor.rgb *= mix(1.0, mix(${CROWN_DARK.toFixed(3)}, ${CROWN_LIGHT.toFixed(3)}, fh), uDetailOn);
`

/** 樹幹與裡層的團的細節貼圖。葉片有葉叢貼圖，不再查這一張：葉片佔近處樹的大半像素 */
const LEAF = (snow: boolean): string => `
if (abs(vLeaf.z - ${LeafPart.card.toFixed(1)}) > 0.5) {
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

/** 樹冠的葉子：葉片照葉叢貼圖挖空，裡層的團變暗，白樺的樹皮變白 */
const treePars = (snow: boolean): string => `
varying vec3 vLeaf;
${leafToneGlsl(snow)}`
const HUE = `diffuseColor.rgb *= floraHue(vFloraInst.zw);
`
const TREE_COLOR = `
if (vLeaf.z > ${(LeafPart.core - 0.5).toFixed(1)}) diffuseColor.rgb *= ${CORE_TONE.toFixed(3)};
else if (vLeaf.z > ${(LeafPart.card - 0.5).toFixed(1)}) diffuseColor.rgb *= floraLeafTone(vLeaf);
else diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${BIRCH_BARK.join(', ')}), vLeaf.y);
`
/** 葉片兩面都看得到，光照一律用團的法線，不隨正反面翻 */
const TREE_NORMAL = `
normal = normalize(vNormal);
`

const BUMP = `
normal = normalize(normal - floraToView(floraBump));
`

/** 照片每縮小一層 alpha 補多少：不補的話越遠的樹越瘦 */
const SHRINK_GAIN = '0.05'
/** 點只取一張，不像板子四張混合後邊緣會寬一點，所以補得多 */
const POINT_GAIN = '0.12'
/** 點的轉向分成幾格存 */
export const POINT_TURNS = 16

/**
 * 遠處的樹：四邊形面向鏡頭，照鏡頭在這一株自己座標裡的方位與俯角，取相鄰的兩個方位、兩個俯角
 * 共四格混合。圖的排法見 `floraImpostor.ts`：左右三塊是造型，上下三塊是樹種
 */
const SHOT_PARS = `
flat varying vec4 vShotCell;
flat varying float vShotTop;
flat varying vec3 vShotR;
flat varying vec3 vShotU;
flat varying vec3 vShotT;
`
const IMPOSTOR_PARS = `${SHOT_PARS}
varying vec2 vShot;
flat varying vec2 vShotMix;
`
const SHOT_VERTEX_PARS = `
uniform vec4 uShot[${VARIANTS}];
uniform float uShotRow;
`
/** `base` 那一株（底部的世界座標）的框、面向鏡頭的三個軸、在照片裡的方位與俯角（格） */
const shotView = (base: string): string => `
int shotForm = int(vFloraInst.w * ${VARIANTS.toFixed(1)});
vec4 shotF = uShot[shotForm];
vec3 shotS = vFloraScale * floraStretch(vFloraInst.zw);
vec3 shotC = ${base} + vec3(0.0, shotF.x * shotS.y, 0.0);
vec3 shotT = normalize(cameraPosition - shotC);
vec3 shotR = normalize(vec3(shotT.z, 0.0, -shotT.x) + vec3(1.0e-5, 0.0, 0.0));
vec3 shotU = cross(shotT, shotR);
float shotA = atan(shotT.x * vFloraInst.x - shotT.z * vFloraInst.y, shotT.x * vFloraInst.y + shotT.z * vFloraInst.x);
shotA = fract(shotA / 6.2831853) * ${AZIMUTHS.toFixed(1)};
float shotE = pow(clamp(asin(clamp(shotT.y, 0.0, 1.0)) / 1.5707963, 0.0, 1.0), ${(1 / ELEVATION_POWER).toFixed(5)}) * ${(ELEVATIONS - 1).toFixed(1)};
vec2 shotAt = vec2(float(shotForm) * ${AZIMUTHS.toFixed(1)}, uShotRow * ${ELEVATIONS.toFixed(1)});
float shotV = mix(shotS.y, shotS.x, abs(shotT.y));
vShotTop = shotF.x + shotF.y;
vFloraScale = shotS;
vShotR = mat3(viewMatrix) * shotR; vShotU = mat3(viewMatrix) * shotU; vShotT = mat3(viewMatrix) * shotT;
`
const IMPOSTOR_VERTEX = `${shotView('instanceMatrix[3].xyz')}
float shotA0 = min(floor(shotA), ${(AZIMUTHS - 1).toFixed(1)}), shotE0 = min(floor(shotE), ${(ELEVATIONS - 2).toFixed(1)});
vShotMix = smoothstep(0.1, 0.9, vec2(shotA - shotA0, shotE - shotE0));
vShotCell = shotAt.xyxy + vec4(shotA0, shotE0, mod(shotA0 + 1.0, ${AZIMUTHS.toFixed(1)}), shotE0 + 1.0);
vec2 shotP = position.xy * vec2(shotF.z, 1.0);
vShot = shotP * 0.5 + 0.5;
vec3 shotW = shotC + (shotR * shotP.x * shotS.x + shotU * shotP.y * shotV) * shotF.y;
vFloraPos = shotW - instanceMatrix[3].xyz;
vec4 mvPosition = viewMatrix * vec4(shotW, 1.0);
gl_Position = projectionMatrix * mvPosition;
`

/** 一個點最多縮到照片的第幾層 mip。再上去一格只剩三個像素，會混進隔壁那一格 */
const POINT_LOD_MAX = 4
/**
 * 3 km 外的樹：一個點貼一張小照片，照鏡頭的方位與俯角取最近的一格，不混合。
 *
 * `aPlant` 是（明度、縮放 + 2 × 轉向的格數）。點是正方形，邊長取框的長邊；`vPointFit` 把點的座標
 * 換成照片那一格的座標。mip 由點的大小算，不靠螢幕導數
 *
 * 【樹冠底下門檻比較高】這個距離樹幹不到一個像素，照一般門檻的話有幾株會剛好取到，雪地上
 * 變成一顆顆黑點
 */
const POINT_VERTEX_PARS = `${SHOT_PARS}
attribute vec2 aPlant;
uniform float uHalfHeight;
flat varying vec2 vPointFit;
flat varying float vPointLod;
flat varying float vPointTone;
`
const POINT_VERTEX = `
vFloraPos = vec3(0.0);
vPointTone = aPlant.x;
float pointTurn = floor(aPlant.y * 0.5);
vFloraScale = vec3(aPlant.y - 2.0 * pointTurn);
pointTurn *= ${((Math.PI * 2) / POINT_TURNS).toFixed(7)};
vFloraInst = vec4(cos(pointTurn), sin(pointTurn), floraHashes(position.xz));
${shotView('position')}
vShotCell = vec4(shotAt + vec2(mod(floor(shotA + 0.5), ${AZIMUTHS.toFixed(1)}), floor(shotE + 0.5)), 0.0, 0.0);
vec4 mvPosition = viewMatrix * vec4(shotC, 1.0);
gl_Position = projectionMatrix * mvPosition;
float pointSide = max(shotF.z * shotS.x, shotV);
gl_PointSize = max(1.0, 2.0 * shotF.y * pointSide * projectionMatrix[1][1] * uHalfHeight / -mvPosition.z);
vPointFit = pointSide / vec2(shotS.x, shotV);
vPointLod = clamp(log2(${IMPOSTOR_CELL.toFixed(1)} * max(vPointFit.x, vPointFit.y) / gl_PointSize), 0.0, ${POINT_LOD_MAX.toFixed(1)});
`
const SHOT_FRAGMENT_PARS = `
uniform sampler2D uShotMap;
uniform sampler2D uShotNormal;
const vec2 SHOT_GRID = vec2(${(AZIMUTHS * VARIANTS).toFixed(1)}, ${(ELEVATIONS * SPECIES.length).toFixed(1)});
`
const POINT_FRAGMENT_PARS = `${SHOT_PARS}${SHOT_FRAGMENT_PARS}
flat varying vec2 vPointFit;
flat varying float vPointLod;
flat varying float vPointTone;
`
const POINT_COLOR = `
vec2 pointAt = (vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) - 0.5) * vPointFit + 0.5;
if (any(lessThan(pointAt, vec2(0.0))) || any(greaterThan(pointAt, vec2(1.0)))) discard;
vec2 pointUv = (vShotCell.xy + pointAt) / SHOT_GRID;
vec4 shot = textureLod(uShotMap, pointUv, vPointLod);
if (shot.a * (1.0 + ${POINT_GAIN} * vPointLod) < 0.4) discard;
diffuseColor.rgb *= vPointTone * shot.rgb / shot.a;
vec4 shotN = textureLod(uShotNormal, pointUv, vPointLod) / shot.a;
float floraY = shotN.a * vShotTop;
if (floraY < uFlora.x && shot.a < 0.6) discard;
`
const IMPOSTOR_FRAGMENT_PARS = `${IMPOSTOR_PARS}${SHOT_FRAGMENT_PARS}
const float SHOT_CELL = ${IMPOSTOR_CELL.toFixed(1)};
vec4 floraShot(sampler2D map) {
  return mix(
    mix(texture(map, (vShotCell.xy + vShot) / SHOT_GRID), texture(map, (vShotCell.zy + vShot) / SHOT_GRID), vShotMix.x),
    mix(texture(map, (vShotCell.xw + vShot) / SHOT_GRID), texture(map, (vShotCell.zw + vShot) / SHOT_GRID), vShotMix.x), vShotMix.y);
}
`
const IMPOSTOR_COLOR = `
vec4 shot = floraShot(uShotMap);
vec2 shotX = dFdx(vShot) * SHOT_CELL, shotY = dFdy(vShot) * SHOT_CELL;
float shotShrink = max(0.0, 0.5 * log2(max(max(dot(shotX, shotX), dot(shotY, shotY)), 1.0)));
if (shot.a * (1.0 + ${SHRINK_GAIN} * shotShrink) < 0.4) discard;
diffuseColor.rgb *= shot.rgb / shot.a;
vec4 shotN = floraShot(uShotNormal) / shot.a;
float floraY = shotN.a * vShotTop;
`
/** 法線不正規化，見 `floraImpostor.ts` */
const IMPOSTOR_NORMAL = `
{
  vec3 sn = shotN.xyz * 2.0 - 1.0;
  normal = vShotR * sn.x + vShotU * sn.y + vShotT * sn.z;
}
`

function patch(frag: string, look: Look, snow: boolean): string {
  const at = (s: string, hook: string, add: string): string => s.replace(hook, `${hook}\n${add}`)
  const building = look === 'building'
  const far = look === 'leafFar', point = look === 'leafPoint'
  const detail = !far && !point
  let s = at(frag, '#include <common>', PARS + (detail ? DETAIL_PARS : '') + (building ? BUILDING_PARS : VARY + (detail ? treePars(snow) : point ? POINT_FRAGMENT_PARS : IMPOSTOR_FRAGMENT_PARS)))
  s = at(s, '#include <color_fragment>', building ? BUILDING(snow) : (detail ? TREE_COLOR + 'float floraY = vFloraPos.y / vFloraScale.y;' + CROWN + LEAF(snow) : (point ? POINT_COLOR : IMPOSTOR_COLOR) + CROWN) + (snow ? '' : HUE))
  if (!building) s = at(s, '#include <normal_fragment_begin>', detail ? TREE_NORMAL : IMPOSTOR_NORMAL)
  if (detail) s = at(s, '#include <normal_fragment_maps>', BUMP)
  if (!building) s = at(s, '#include <lights_fragment_end>', LEAF_LIGHT)
  return s
}

/**
 * 替一個池的材質裝上細節。`uHalfHeight` 是畫面高的一半（像素），點的大小要用。`fade` 是再改一次片段著色器（換級淡化的丟棄），`key` 分辨它。
 *
 * 【貼圖等到編譯才建】單元測試建植被不畫，不必付算貼圖的時間
 */
export function installFloraDetail(
  m: MeshStandardMaterial, pool: PoolName, season: Season, key: string,
  fade: (shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string }) => void,
  impostors: Impostors, uHalfHeight: { value: number },
): void {
  const { look, v } = LOOKS[pool]
  const snow = FIELD_COLORS[season].layout === 'steppe'
  m.onBeforeCompile = (shader) => {
    const { uDetail, uDetailOn } = groundDetailUniforms(4)
    Object.assign(shader.uniforms, { uDetailOn, uFlora: { value: v } })
    const tree = look === 'leaf', far = look === 'leafFar', point = look === 'leafPoint'
    if (!far && !point) Object.assign(shader.uniforms, { uDetail })
    if (tree) shader.uniforms['uLeafMap'] = { value: leafTexture() }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}${look === 'building' ? '' : VARY}${tree ? TREE_VERTEX_PARS : far ? IMPOSTOR_PARS + SHOT_VERTEX_PARS : point ? POINT_VERTEX_PARS + SHOT_VERTEX_PARS : ''}`)
      .replace('#include <begin_vertex>', point ? '#include <begin_vertex>' : `#include <begin_vertex>${VERTEX}${tree ? TREE_VERTEX : ''}`)
    if (far || point) {
      const sp = pool.replace(/Near|Mid|Point/, '') as ImpostorSpecies
      Object.assign(shader.uniforms, {
        uShotMap: { value: impostors.colour }, uShotNormal: { value: impostors.normal },
        uShot: { value: impostors.frames[sp] }, uShotRow: { value: SPECIES.indexOf(sp) }, uHalfHeight,
      })
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', point ? POINT_VERTEX : IMPOSTOR_VERTEX)
    }
    shader.fragmentShader = patch(shader.fragmentShader, look, snow)
    fade(shader)
  }
  m.customProgramCacheKey = () => `flora-mesh:${look}${snow ? ':snow' : ''}${key}`
}
