import {
  Color, Data3DTexture, DataArrayTexture, LinearFilter, RGFormat, UnsignedByteType, Vector2, Vector3, Vector4, type MeshStandardMaterial,
} from 'three'
import { registerReflective } from './environment'
import { SHIP_DECK_SAMPLES, SHIP_DOORS, SHIP_ITEM, SHIP_LIFTS, SHIP_PROGRAMS, SHIP_RAFTS, SHIP_SKIN, type ShipFlightSpec, type ShipLandingSpec, type ShipProgram, type ShipSkinLayout } from './geometry/shipSkin'
import { CAMO_FACES, CAMO_HEIGHT, CAMO_REACH, CAMO_SIDE, CAMO_TOP, CAMO_WIDTH, CAMO_Z, camoField } from './geometry/shipCamo'
import { DETAIL_LAYER, groundDetailUniforms } from './groundDetail'
import { SKIN_NOISE } from './groundSkin'

/**
 * # 船的表面（參數在 `ShipLiveryDef.skin`）
 *
 * 頂點色是零件的深淺（`partTones`），這裡逐像素上漆並加上：外板與甲板的板縫、肋骨之間微微下陷的鋼板、
 * 鏽水與鹽漬、水線的黑帶、走道的磨痕、水密門、舷窗、救生筏、錨鏈、煙囪的燻黑、凹處的暗部。不加三角形。
 *
 * 【細的東西照像素的大小淡掉】船多半在幾百公尺外看，幾公分的縫不淡掉會閃。
 *
 * 【門窗照零件的外框排】一面牆切成幾格，每一格照位置的雜湊放一樣東西，換模型不必重排。
 * 救生筏、錨鏈、錨的位置是登記的（`ShipSkinSpec`）
 */

/** 除錯與展示區的開關：0 = 只有漆與零件的深淺 */
export const SHIP_SKIN_ON = { value: 1 }

const is = (...kinds: number[]): string => `(${kinds.map((k) => `SHIP_IS_${k}`).join(' || ')})`
/** 這一支程式畫哪幾種零件。不歸它畫的寫成 `false`，那一段會整個被編譯器拿掉 */
const programDefines = (program: ShipProgram): string => [...new Set(Object.values(SHIP_SKIN))]
  .map((k) => `#define SHIP_IS_${k} ${(SHIP_PROGRAMS[program] as readonly number[]).includes(k) ? `(abs(vSkinKind.x - ${k}.0) < 0.5)` : 'false'}`)
  .concat(`#define SHIP_REST ${program === 'rest'}`).join('\n')
const K = SHIP_SKIN
const item = (...kinds: number[]): string => `(${kinds.map((k) => `abs(vSkinKind.y - ${k.toFixed(1)}) < 0.5`).join(' || ')})`
const I = SHIP_ITEM
const G = DETAIL_LAYER.gravel.toFixed(1)
const S = DETAIL_LAYER.soil.toFixed(1)

const VERTEX_PARS = `
attribute vec3 skinAt;
attribute vec3 skinNormal;
attribute vec3 skinKind;
attribute vec3 skinPart;
attribute vec3 skinSize;
varying vec3 vSkinAt;
varying vec3 vSkinN;
varying vec3 vSkinPart;
flat varying vec3 vSkinSize;
flat varying vec3 vSkinKind;
flat varying mat3 vSkinTurn;
`
const VERTEX = `
vSkinAt = skinAt;
vSkinN = skinNormal;
vSkinKind = skinKind;
vSkinPart = skinPart;
vSkinSize = skinSize;
vSkinTurn = normalMatrix;
#ifdef USE_BATCHING
vSkinTurn = normalMatrix * mat3(batchingMatrix);
#endif
`

const PARS = `
varying vec3 vSkinAt;
varying vec3 vSkinN;
varying vec3 vSkinPart;
flat varying vec3 vSkinSize;
flat varying vec3 vSkinKind;
flat varying mat3 vSkinTurn;
uniform highp sampler2DArray uDetail;
uniform highp sampler3D uShipVolume;
uniform vec3 uShipOrigin;
uniform vec3 uShipSpan;
uniform vec2 uShipEnds;
uniform float uShipDeck[${SHIP_DECK_SAMPLES}];
uniform float uShipHalf[${SHIP_DECK_SAMPLES}];
#ifdef SHIP_LANDING
// 迷彩：這一點的漆由圖案決定，底下每一處用到船漆的地方都跟著變
vec3 uShipPaint, uShipDeckPaint;
uniform highp sampler2DArray uShipCamo;
uniform float uShipCamoLayer;
uniform vec3 uShipTones[3];
uniform vec3 uShipStrake;
uniform vec2 uShipSockets;
#define SHIP_FADE vec3(1.05, 1.07, 0.98)
#define SHIP_CHALK vec3(1.3, 1.34, 1.2)
#else
uniform vec3 uShipPaint;
uniform vec3 uShipDeckPaint;
#define SHIP_FADE vec3(0.98, 1.12, 1.34)
#define SHIP_CHALK vec3(1.18, 1.3, 1.48)
#endif
uniform vec4 uShipRafts[${SHIP_RAFTS}]; // 中心的 z、y，有沒有，牆的 |x|
uniform vec4 uShipChain;
uniform vec4 uShipPorts;
uniform vec4 uShipHigh; // 分界線以上的漆，w 是線的高度
uniform vec4 uShipSide; // 兩排舷窗的高度，軌道兩端的 z
uniform float uShipWood;
uniform vec2 uShipAnchor;
#ifdef SHIP_FLIGHT
uniform vec4 uShipLifts[${SHIP_LIFTS}]; // 中心 z、x，半長、半寬
uniform vec4 uShipDoors[${SHIP_DOORS}]; // 前後端 z，哪一舷（0 = 沒有），拉起多少
uniform vec2 uShipDoorY;
uniform vec4 uShipWires;
uniform vec3 uShipCats;
uniform vec3 uShipStripes;
uniform vec2 uShipStripeEnds;
uniform vec4 uShipPortEdge;
uniform vec4 uShipStarEdge;
uniform vec4 uShipWide; // 左舷的窄與寬，右舷的窄與寬
#endif
uniform float uShipSkin;
float skinAo = 1.0;
float skinPit = 0.0; // 看進黑暗的裡面：連陽光的反光都沒有
vec3 skinSlope = vec3(0.0);
${SKIN_NOISE}
float shipDeckY(float z) {
  float at = clamp((z - uShipEnds.x) / (uShipEnds.y - uShipEnds.x), 0.0, 0.9999) * ${(SHIP_DECK_SAMPLES - 1).toFixed(1)};
  int i = int(at);
  return mix(uShipDeck[i], uShipDeck[i + 1], at - float(i));
}
float shipHalf(float z) {
  float at = clamp((z - uShipEnds.x) / (uShipEnds.y - uShipEnds.x), 0.0, 0.9999) * ${(SHIP_DECK_SAMPLES - 1).toFixed(1)};
  int i = int(at);
  return mix(uShipHalf[i], uShipHalf[i + 1], at - float(i));
}
// 半寬 w 的線，離中心 d。比像素細的時候淡掉，不會閃
float shipLine(float d, float w, float px) { return (1.0 - smoothstep(w, w + px, abs(d))) * min(1.0, 2.0 * w / px); }
// 填滿的形狀，d 在裡面是負的；比像素小的 size 淡掉
float shipFill(float d, float size, float px) { return (1.0 - smoothstep(-0.5 * px, 0.5 * px, d)) * min(1.0, 2.0 * size / px); }
float shipBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// 凸出的矩形（中心在原點、半寬高 b）下緣積的髒：貼著下緣一道，再往下拖一段長短不一的痕跡
float shipUnder(vec2 p, vec2 b, float seed, float px) {
  float down = -p.y - b.y, c = p.x / 0.11, i = floor(c), f = fract(c);
  float streak = mix(skinHash(vec2(i, seed)), skinHash(vec2(i + 1.0, seed)), f * f * (3.0 - 2.0 * f));
  float reach = 0.1 + 0.6 * streak * streak;
  return (1.0 - smoothstep(b.x - 0.05, b.x + 0.03 + px, abs(p.x))) * smoothstep(-0.03 - px, 0.0, down) * (1.0 - smoothstep(0.03, reach + px, down)) * min(1.0, 0.2 / px);
}
// 從 down = 0 往下流的水痕：每隔 cell 公尺最多一道，粗細、長短、深淺都不一樣
float shipRun(float across, float down, float cell, float len, float seed, float px) {
  float sum = 0.0;
  float c = floor(across / cell);
  float h = skinHash(vec2(c, seed)), h2 = skinHash(vec2(c + 0.5, seed + 3.1));
  float at = (fract(across / cell) - 0.2 - 0.6 * h2) * cell;
  float wide = cell * mix(0.03, 0.13, h2 * h2) * (1.0 - 0.35 * clamp(down / len, 0.0, 1.0));
  float reach = len * mix(0.25, 1.0, h);
  float body = (1.0 - smoothstep(0.25 * wide, wide + 0.5 * px, abs(at))) * min(1.0, wide / px + 0.15);
  return body * step(0.0, down) * (1.0 - smoothstep(0.15 * reach, reach, down)) * step(0.35, h) * (0.45 + 0.55 * h2);
}
`

/** 登陸艦的迷彩：讀距離場，照像素的大小切出三種漆 */
const CAMO = `
#ifdef SHIP_LANDING
vec3 shipCamo(vec2 across, float layer, float z, float wave, float px) {
  vec2 d = texture(uShipCamo, vec3((z - ${CAMO_Z[0].toFixed(1)}) / ${(CAMO_Z[1] - CAMO_Z[0]).toFixed(1)}, (across.x - across.y) / ${(CAMO_SIDE[1] - CAMO_SIDE[0]).toFixed(1)}, uShipCamoLayer + layer)).rg;
  d = (d * 2.0 - 1.0) * ${CAMO_REACH.toFixed(1)} + wave;
  vec2 on = 1.0 - smoothstep(vec2(-0.5 * px), vec2(0.5 * px), d);
  return mix(mix(uShipTones[0], uShipTones[1], on.x), uShipTones[2], on.y);
}
#endif
`

const SURFACE = `
if (uShipSkin > 0.5) {
  vec3 at = vSkinAt;
  vec3 N = normalize(vSkinN);
  vec3 W = pow(abs(N), vec3(4.0));
  W /= W.x + W.y + W.z;
  vec3 pb = fwidth(at);
  float px = max(max(pb.x, max(pb.y, pb.z)), 1.0e-4);
  float near = 1.0 - smoothstep(0.05, 0.25, px);
  vec4 big = skinNoise(at / 31.0, W, ${G});
  vec4 mid = skinNoise(at.zxy / 9.0 + 0.31, W.zxy, ${G});
  vec4 fine = skinNoise(at / 2.7 + 0.17, W, ${S});
  float up = smoothstep(0.5, 0.75, N.y);
  float side = 1.0 - smoothstep(0.35, 0.7, abs(N.y));
  float across = W.x > W.z ? at.z : at.x;

  // 往外探兩步，前面越滿就越暗
  vec3 v1 = (at + N * 0.4 - uShipOrigin) / uShipSpan, v2 = (at + N * 1.0 - uShipOrigin) / uShipSpan;
  float ahead = texture(uShipVolume, v1).r, around = texture(uShipVolume, v2).g;
  float nook = clamp((ahead - 0.18) * 1.5, 0.0, 1.0), tuck = clamp((around - 0.08) * 1.4, 0.0, 1.0);
  skinAo = (1.0 - 0.55 * nook) * (1.0 - 0.5 * tuck);

  float deckY = shipDeckY(at.z);
  float foot = vSkinKind.z > -50.0 ? vSkinKind.z : deckY;
#ifdef SHIP_LANDING
  // 手刷的邊，微微起伏。砲與砲架是單一的深綠
  float brush = 0.22 * big.w + 0.015 * mid.w;
  bool plain = ${is(K.aa, K.gun)};
  uShipPaint = plain ? uShipTones[2] : shipCamo(vec2(at.y, ${CAMO_SIDE[0].toFixed(1)}), step(0.0, at.x), at.z, brush, px);
  uShipDeckPaint = plain ? uShipTones[2] : shipCamo(vec2((at.x - ${CAMO_TOP[0].toFixed(1)}) * ${((CAMO_SIDE[1] - CAMO_SIDE[0]) / (CAMO_TOP[1] - CAMO_TOP[0])).toFixed(5)}, 0.0), 2.0, at.z, brush, px);
#endif
  float tone = diffuseColor.r;
  vec3 wall0 = mix(uShipPaint, uShipHigh.rgb, smoothstep(-0.5 * px, 0.5 * px, at.y - uShipHigh.w));
  vec3 paint = mix(wall0, uShipDeckPaint, up);
  vec3 col = paint * tone;
  vec3 rustTone = vec3(0.13, 0.062, 0.032) * (1.0 + 0.6 * fine.w);
  float under = 0.0; // 凸塊下緣的髒，比一般的污重
  float rough = 0.62, metal = 0.0, rust = 0.0, grime = 0.0, salt = 0.0, bump = 0.05;
  // 海風曬淡的漆：大片深淺不一，朝上的面更淡
  col *= 1.0 + 0.24 * big.w + 0.1 * mid.w + 0.05 * fine.w * near;
  col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))) * SHIP_FADE + 0.006, clamp(0.2 + 0.3 * big.w + 0.12 * up, 0.0, 0.45));

  if (${is(K.hull)}) {
    bool belt = vSkinSize.z < 40.0; // 舯部加高的舷牆與突出的砲座
    float down = (belt ? vSkinSize.y - vSkinPart.y : deckY - at.y);
    // 外板：一列列長條的鋼板，上下兩列的接縫錯開
    float row = floor((at.y + 4.0) / 1.7);
    float dy = (fract((at.y + 4.0) / 1.7) - 0.5) * 1.7;
    float lay = at.z / 7.3 + 0.5 * mod(row, 2.0) + 0.21 * row;
    float dz = (fract(lay) - 0.5) * 7.3;
    dy = 0.85 - abs(dy); dz = 3.65 - abs(dz);
    float which = skinHash(vec2(floor(lay), row + sign(at.x) * 9.0));
    col *= 1.0 + 0.16 * (which - 0.5) * side;
    float seam = max(shipLine(dy, 0.018, px), shipLine(dz, 0.014, px)) * side;
    col *= 1.0 - 0.5 * seam;
    // 肋骨之間的鋼板微微下陷，斜光底下看得出一格格
    float rib = 1.0 - smoothstep(0.1, 0.3, px);
    skinSlope.z += side * W.x * rib * (0.05 + 0.05 * big.w) * sin(at.z * 6.2831853 / 0.92);
    skinSlope.y += side * rib * 0.05 * sin((at.y + 4.0) * 6.2831853 / 1.7);
    // 甲板緣的排水口：水痕與鏽水從上面流下來
    float drain = shipRun(at.z, down, 2.3, 3.4, 1.0 + sign(at.x), px) + 0.7 * shipRun(at.z + 0.7, down, 0.9, 2.0, 5.0 + sign(at.x), px);
    grime += 0.75 * drain * side;
    rust += 0.8 * shipRun(at.z + 3.1, down - 0.05, 4.7, 3.0, 11.0 + sign(at.x), px) * side;
    // 接縫滲出來的鏽
    rust += 0.5 * smoothstep(0.25, 0.6, mid.w + 0.6 * fine.w) * (1.0 - smoothstep(0.02, 0.16 + px, dy)) * side * near;
    // 錨與錨鏈孔底下
    vec2 fromAnchor = vec2(at.z - uShipAnchor.x, uShipAnchor.y - at.y);
    rust += side * (1.0 - smoothstep(0.1, 0.65 + 0.3 * mid.w, abs(fromAnchor.x + 0.12 * fromAnchor.y))) * smoothstep(-0.5, 0.1, fromAnchor.y)
      * (1.0 - smoothstep(0.8, 4.2, fromAnchor.y)) * (0.75 + 0.7 * fine.w);
    // 水線：黑帶，上緣一層鹽與油污；以下是防污漆
    float wavy = 0.05 * mid.w;
    float boot = 1.0 - smoothstep(0.55 - px, 0.55 + px, at.y);
    float below = 1.0 - smoothstep(-0.55 - px, -0.55 + px, at.y);
    float splash = (1.0 - smoothstep(0.5, 1.9 + 0.8 * big.w, at.y + wavy)) * (1.0 - boot);
    col *= 1.0 - 0.22 * splash;
    salt += splash * (0.16 + 0.12 * mid.w + 0.1 * fine.w);
    rust += 0.4 * (1.0 - boot) * (1.0 - smoothstep(0.55, 1.1 + 0.7 * mid.w, at.y)) * smoothstep(0.2, 0.75, 0.6 * mid.w + 0.5 * fine.w + 0.3 * big.w);
    col = mix(col, vec3(0.017, 0.018, 0.02) * (1.0 + 0.6 * mid.w), boot);
    col = mix(col, vec3(0.13, 0.03, 0.022) * (1.0 + 0.5 * mid.w + 0.3 * fine.w), below);
    salt += boot * (1.0 - below) * (0.05 + 0.05 * fine.w + 0.04 * mid.w);
    drain *= 1.0 - boot; grime *= 1.0 - boot; rust *= 1.0 - 0.7 * below;
    // 吃水標：艦首艦尾一排白字，遠看是一道虛線
    float mark = min(abs(at.z - uShipEnds.x - 3.6 + 0.45 * at.y), abs(at.z - uShipEnds.y + 5.0));
    float digit = step(abs(mark), 0.08) * step(0.42, fract(at.y / 0.31)) * step(-0.4, at.y) * step(at.y, 2.4) * W.x;
    col = mix(col, vec3(0.42), 0.8 * digit * (1.0 - smoothstep(0.05, 0.2, px)));
    rough = mix(0.55, 0.4, splash);
    // 舷側兩排舷窗：每隔一段一個，有些位置封掉了；窗下一道鏽
    for (int i = 0; i < 2; i++) {
      float y0 = i == 0 ? uShipSide.x : uShipSide.y;
      if (y0 < -50.0 || belt || deckY - y0 < 0.7 || abs(at.y - y0) > 1.6) continue;
      float cell = floor(at.z / 2.4), r = length(vec2((fract(at.z / 2.4) - 0.5) * 2.4, at.y - y0));
      float some = step(0.3, skinHash(vec2(cell, float(i) + 5.0))) * side * step(uShipEnds.x + 14.0, at.z) * step(at.z, uShipEnds.y - 6.0);
      col = mix(col, vec3(0.005, 0.007, 0.009), shipFill(r - 0.17, 0.17, px) * some);
      col = mix(col, col * 1.6 + 0.008, shipLine(r - 0.21, 0.03, px) * some);
      rust += 0.5 * some * shipLine((fract(at.z / 2.4) - 0.5) * 2.4, 0.06, px) * step(0.2, y0 - at.y) * smoothstep(1.4, 0.2, y0 - at.y) * step(0.5, skinHash(vec2(cell, float(i) + 9.0)));
    }
#ifdef SHIP_LANDING
    if (vSkinSize.z > 5.0 && vSkinSize.z < 9.0) {
      // 艏門：朝外是光的鋼板，一圈框、後緣一排鉸鏈；朝裡是一格格的補強肋
      float rear = vSkinSize.z - vSkinPart.z, high = vSkinPart.y;
      if (N.x * at.x < 0.0) {
        float grid = max(shipLine((fract(rear / 0.76) - 0.5) * 0.76, 0.045, px), shipLine((fract(high / 1.25) - 0.5) * 1.25, 0.06, px)) * W.x;
        float shadow = max(shipLine((fract(rear / 0.76 + 0.1) - 0.5) * 0.76, 0.05, px), shipLine((fract(high / 1.25 + 0.07) - 0.5) * 1.25, 0.06, px)) * W.x;
        col *= 0.62 * (1.0 - 0.45 * shadow);
        col = mix(col, col * 2.0, grid);
        rust += 0.5 * W.x * smoothstep(0.2, 0.7, mid.w + 0.6 * fine.w);
      } else {
        float tooth = shipBox(vec2(rear - 0.3, (fract(high / 1.2) - 0.5) * 1.2), vec2(0.22, 0.13), 0.03);
        col *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.1, tooth)) * W.x;
        col = mix(col, uShipPaint * 1.25, shipFill(tooth, 0.13, px) * W.x);
        rust += 0.7 * W.x * (1.0 - smoothstep(0.05, 0.5 + 0.2 * mid.w, rear)) * smoothstep(-0.3, 0.4, fine.w + 0.4 * mid.w);
        // 開關門磨掉的漆
        col = mix(col, vec3(0.2, 0.2, 0.185), 0.45 * W.x * smoothstep(0.45, 0.95, mid.w + 0.7 * fine.w) * smoothstep(1.0, 3.0, rear));
      }
    } else if (!belt) {
      // 護舷條：艦首兩舷一根厚的鋼條，上緣磨亮、底下一道影子；往艦尾是一道搭接的板縫
      vec2 p = vec2(at.z - 0.5 * (uShipStrake.y + uShipStrake.z), at.y - uShipStrake.x);
      float bar = shipBox(p, vec2(0.5 * (uShipStrake.z - uShipStrake.y), 0.14), 0.05);
      float lap = shipLine(at.y - uShipStrake.x, 0.03, px) * step(uShipStrake.z, at.z);
      col *= 1.0 - 0.5 * side * max(lap, 1.0 - smoothstep(0.0, 0.16, shipBox(p + vec2(0.0, 0.12), vec2(0.5 * (uShipStrake.z - uShipStrake.y), 0.14), 0.05)));
      float on = shipFill(bar, 0.14, px) * side;
      col = mix(col, uShipPaint * 1.15, on);
      col = mix(col, vec3(0.2, 0.2, 0.19), 0.7 * on * smoothstep(-0.3, 0.5, mid.w + 0.6 * fine.w));
      skinSlope.y -= 0.5 * on * sign(p.y) * smoothstep(0.05, 0.14, abs(p.y));
      rust += 0.6 * side * shipUnder(p, vec2(0.5 * (uShipStrake.z - uShipStrake.y), 0.14), 23.0, px);
      // 靠泊與搶灘刮出來的長痕
      vec4 scrape = skinNoise(vec3(at.z / 13.0, at.y / 0.9, 0.4), vec3(0.0, 0.0, 1.0), ${G});
      float worn = smoothstep(0.35, 0.8, scrape.w + 0.4 * fine.w) * (1.0 - smoothstep(1.4, 3.6, at.y)) * step(0.55, at.y) * side;
      col = mix(col, vec3(0.16, 0.155, 0.14), 0.35 * worn);
      rust += 0.55 * worn * smoothstep(0.0, 0.5, mid.w);
    }
#endif
    // 甲板緣磨亮的一條
    col = mix(col, col * 1.4 + 0.01, shipLine(down, 0.05, px) * side * 0.6);
  } else if (${is(K.deck)}) {
    // 鋼甲板：板縫很淡，走道是一條條橫的防滑砂漆，甲板緣一圈淺色的排水帶
    float row = floor(at.x / 1.55 + 0.5);
    float lay = at.z / 6.1 + 0.37 * row;
    float dx = (0.5 - abs(fract(at.x / 1.55 + 0.5) - 0.5)) * 1.55, dz = (0.5 - abs(fract(lay) - 0.5)) * 6.1;
    float which = skinHash(vec2(floor(lay), row));
    float seam = max(shipLine(dx, 0.012, px), shipLine(dz, 0.012, px)) * (1.0 - uShipWood);
    col *= 1.0 + 0.16 * (which - 0.5) * (1.0 - uShipWood);
    col *= 1.0 - 0.36 * seam;
    if (uShipWood > 0.5) {
      // 染成甲板藍的木板：順著船身的窄條，填縫膠是黑的，接頭錯開；踩多的地方露出木色
      float plank = floor(at.x / 0.13), butt = at.z / 5.6 + skinHash(vec2(plank, 3.0));
      float tint = skinHash(vec2(plank, floor(butt)));
      float close = 1.0 - smoothstep(0.03, 0.12, px);
      col *= 1.0 + 0.3 * (tint - 0.5) * close;
      float caulk = max(shipLine((0.5 - abs(fract(at.x / 0.13) - 0.5)) * 0.13, 0.007, px), shipLine((0.5 - abs(fract(butt) - 0.5)) * 5.6, 0.008, px));
      col *= 1.0 - 0.55 * caulk;
      col = mix(col, vec3(0.105, 0.09, 0.07) * (0.8 + 0.4 * tint), 0.3 * smoothstep(0.0, 0.8, mid.w + 0.5 * big.w + 0.5 * fine.w));
    }
    rust += 0.4 * seam * smoothstep(0.1, 0.5, mid.w + 0.5 * fine.w);
    // 走道：貼著甲板室，到艦首順著甲板緣收進來；後段讓開兩舷的投射器
    float edge = shipHalf(at.z) - abs(at.x);
    float lane = abs(at.x) - min(mix(3.9, 3.05, smoothstep(19.0, 23.0, at.z)), shipHalf(at.z) - 1.5);
#ifdef SHIP_LANDING
    lane = 9.0;
#endif
    float walk = shipFill(abs(lane) - 0.58, 0.58, px) * step(-46.0, at.z) * step(at.z, 44.0) * (1.0 - uShipWood);
    float worn = smoothstep(0.25, 0.75, 0.7 * mid.w + 0.6 * fine.w + 0.25 * big.w);
    float strip = shipFill(abs(fract(at.z / 0.24) - 0.5) * 0.24 - 0.075, 0.075, px);
    strip = mix(strip, 0.62, smoothstep(0.05, 0.12, px)) * step(abs(lane), 0.52);
    col *= 1.0 - 0.18 * walk;
    col = mix(col, vec3(0.013, 0.0155, 0.02) * (1.0 + 0.5 * fine.w), 0.82 * walk * strip * (1.0 - 0.75 * worn));
    // 踩得發白：走道兩旁與砲座四周
    float tread = (1.0 - smoothstep(0.5, 1.6, abs(lane))) * (1.0 - walk) * clamp(0.4 + mid.w + 0.5 * fine.w, 0.0, 1.0);
    col = mix(col, vec3(dot(col, vec3(0.33))) * SHIP_CHALK + 0.006, 0.4 * tread);
    // 甲板緣的排水帶：淺一階的漆，內側一道擋水的角鐵；欄杆座與排水孔
    float gutter = shipFill(edge - 0.42, 0.42, px);
    col = mix(col, uShipPaint * 0.95 * (1.0 + 0.15 * mid.w), 0.6 * gutter);
    col *= 1.0 - 0.55 * shipLine(edge - 0.45, 0.025, px);
    col = mix(col, col * 1.5, shipLine(edge - 0.4, 0.018, px));
    float post = (fract(at.z / 2.1) - 0.5) * 2.1;
    float base = shipBox(vec2(post, edge - 0.16), vec2(0.08, 0.06), 0.02);
    col *= 1.0 - 0.5 * shipFill(base - 0.03, 0.08, px);
    col = mix(col, uShipPaint * 1.5, shipFill(base, 0.06, px));
    float hole = shipBox(vec2((fract(at.z / 4.2 + 0.25) - 0.5) * 4.2, edge - 0.3), vec2(0.17, 0.045), 0.04);
    col = mix(col, vec3(0.005), shipFill(hole, 0.045, px));
    rust += 0.55 * (1.0 - smoothstep(0.0, 0.22 + 0.1 * fine.w, hole)) * near;
    // 甲板上的平蓋：小艙口與彈藥孔，一塊鋼板最多一個
    if (at.z > uShipSide.z && at.z < uShipSide.w) {
      // 水上機的軌道：一對鋼軌，旁邊墊著鋼板
      float rail = abs(abs(at.x) - 3.3) - 0.42;
      col = mix(col, uShipDeckPaint * 0.75, shipFill(rail - 0.22, 0.6, px) * 0.8);
      col *= 1.0 - 0.6 * shipLine(abs(rail) - 0.06, 0.025, px);
      col = mix(col, vec3(0.12, 0.125, 0.13), shipLine(rail, 0.035, px));
    }
#ifdef SHIP_LANDING
    if (at.z > uShipSockets.x && at.z < uShipSockets.y && edge > 0.9) {
      // 裝車的甲板：一格格的繫留座，四瓣的凹孔；中間兩道車輪壓過的痕跡
      vec2 p = (fract(vec2(at.x / 1.5 + 0.5, at.z / 2.4)) - 0.5) * vec2(1.5, 2.4);
      float r = length(p);
      col = mix(col, col * 1.35 + 0.004, shipFill(r - 0.15, 0.15, px));
      col *= 1.0 - 0.7 * shipLine(r - 0.15, 0.018, px);
      col = mix(col, vec3(0.006), shipFill(min(shipBox(p, vec2(0.1, 0.032), 0.03), shipBox(p, vec2(0.032, 0.1), 0.03)), 0.05, px));
      rust += 0.6 * (1.0 - smoothstep(0.12, 0.34 + 0.1 * fine.w, r)) * smoothstep(-0.2, 0.4, mid.w + 0.5 * fine.w);
      vec4 streak = skinNoise(vec3(at.x / 1.3, 0.37, at.z / 34.0), vec3(0.0, 1.0, 0.0), ${G});
      float tyre = smoothstep(0.1, 0.7, streak.w + 0.4 * mid.w) * (1.0 - smoothstep(0.5, 1.5, abs(abs(at.x) - 2.6)));
      col = mix(col, vec3(0.055, 0.048, 0.036), 0.5 * tyre);
    } else
#endif
    if (which > 0.62 + 0.2 * uShipWood && walk < 0.01 && edge > 1.1) {
      vec2 p = vec2((fract(at.x / 1.55 + 0.5) - 0.5) * 1.55, (fract(lay) - 0.3 - 0.4 * fract(which * 31.0)) * 6.1);
      float r = length(p);
      if (which > 0.84) {
        col = mix(col, col * 1.18, shipFill(r - 0.27, 0.27, px));
        col *= 1.0 - 0.6 * shipLine(r - 0.27, 0.018, px);
        col *= 1.0 - 0.5 * shipFill(shipBox(p, vec2(0.1, 0.018), 0.01), 0.018, px);
        float bolt = length(vec2((fract(atan(p.x, p.y) * 1.2732395) - 0.5) * 0.7854 * r, r - 0.22));
        col *= 1.0 - 0.6 * shipFill(bolt - 0.02, 0.02, px);
        rust += 0.35 * shipLine(r - 0.3, 0.05, px) * smoothstep(-0.2, 0.4, fine.w);
      } else {
        // 繫物環：小圓座上一個環
        col *= 1.0 - 0.45 * shipFill(r - 0.09, 0.09, px);
        col = mix(col, vec3(0.13), shipLine(r - 0.06, 0.012, px));
      }
    }
    // 積水的地方：牆腳、甲板緣
    float pool = smoothstep(0.2, 1.1, 1.3 * tuck + 0.4 * mid.w + 0.35 * fine.w);
    grime += 0.6 * pool;
    under = 0.85 * smoothstep(0.12, 0.6, nook + 0.25 * mid.w + 0.2 * fine.w) * near;
    rust += 0.6 * smoothstep(0.62, 1.15, 1.1 * tuck + 0.6 * mid.w + 0.55 * fine.w + 0.2 * big.w);
    grime += 0.22 * smoothstep(0.1, 0.9, mid.w + 0.4 * fine.w);
    rough = 0.85;
    // 錨鏈：黑鐵的粗鏈，一節平、一節立，中途一具鏈鉤拉住；艦首端鑽進錨鏈孔，另一端進鏈管
    vec2 from = uShipChain.xy, along = uShipChain.zw - uShipChain.xy;
    float run = length(along); along /= run;
    vec2 d = vec2(abs(at.x), at.z) - from;
    float s = dot(d, along), off = dot(d, vec2(along.y, -along.x));
    if (abs(off) < 0.9 && s > -0.6 && s < run + 0.9) {
      float on = step(0.0, s) * step(s, run);
      float link = (fract(s / 0.36) - 0.5) * 0.36, odd = step(0.5, fract(s / 0.72));
      float ring = shipBox(vec2(link, off), vec2(0.24, 0.15), 0.14);
      float open = max(max(ring, -(ring + 0.085)), -0.085), stud = max(abs(link) - 0.035, abs(off) - 0.1);
      float iron = shipFill(mix(min(open, stud), shipBox(vec2(link, off), vec2(0.24, 0.055), 0.05), odd), 0.07, px) * on;
      float shade = (1.0 - smoothstep(0.12, 0.34, abs(off - 0.06))) * smoothstep(-0.2, 0.0, s) * (1.0 - smoothstep(run, run + 0.2, s));
      col *= 1.0 - 0.62 * shade;
      rust += 0.35 * (1.0 - smoothstep(0.15, 0.5, abs(off) + 0.15 * mid.w)) * on * smoothstep(0.0, 0.7, fine.w + 0.5 * mid.w);
      vec3 metal1 = mix(vec3(0.024, 0.021, 0.02), vec3(0.085, 0.075, 0.068), smoothstep(0.05, 0.0, abs(off + 0.05 - 0.06 * odd)));
      col = mix(col, metal1, iron);
      col = mix(col, vec3(0.03, 0.027, 0.026), on * (1.0 - smoothstep(0.13, 0.14 + px, abs(off))) * smoothstep(0.08, 0.25, px));
      skinSlope.x += sign(at.x) * off * 5.0 * iron;
      rust *= 1.0 - 0.8 * iron;
      // 鏈鉤：橫夾住鏈的顎，後面一根拉桿固定在甲板上
      vec2 k = vec2(s - 0.3 * run, off);
      float claw = shipBox(k, vec2(0.1, 0.24), 0.04), rod = max(shipBox(k - vec2(-0.42, 0.0), vec2(0.34, 0.022), 0.02), -claw);
      float pad = length(k - vec2(-0.8, 0.0)) - 0.11;
      float hook = max(shipFill(min(claw, rod), 0.06, px), shipFill(pad, 0.14, px));
      col *= 1.0 - 0.5 * shipFill(min(claw, pad) - 0.05, 0.1, px) * (1.0 - hook);
      col = mix(col, uShipPaint * 1.1, hook);
      col = mix(col, vec3(0.012), shipLine(claw, 0.012, px));
      // 錨鏈孔：斜的橢圓孔，外圈厚唇磨得發亮
      float eye = (length(vec2((s - run - 0.1) / 1.5, off)) - 0.3);
      col = mix(col, uShipPaint * 1.35 * (1.0 + 0.2 * fine.w), shipFill(abs(eye - 0.06) - 0.06, 0.06, px));
      col *= 1.0 - 0.5 * shipLine(eye - 0.15, 0.03, px);
      col = mix(col, vec3(0.004), shipFill(max(eye, -(iron - 0.5)), 0.3, px));
      rust += 0.6 * (1.0 - smoothstep(0.12, 0.4 + 0.2 * mid.w, eye)) * smoothstep(0.1, 0.14, eye) * smoothstep(-0.2, 0.5, fine.w);
    }
#ifdef SHIP_LANDING
  } else if (${is(K.ramp)}) {
    // 跳板：鋼板上一條條橫的防滑條，中間輪子壓過的兩道磨到見鐵，靠岸那一端沾著泥
    float fromTip = vSkinPart.z;
    col = uShipTones[2] * (1.0 + 0.3 * mid.w);
    float bar = shipLine((fract(at.z / 0.36) - 0.5) * 0.36, 0.045, px) * up;
    float shade = shipLine((fract(at.z / 0.36 + 0.2) - 0.5) * 0.36, 0.04, px) * up;
    float track = 1.0 - smoothstep(0.35, 0.8, abs(abs(at.x) - 1.15));
    float bare = track * smoothstep(-0.5, 0.4, mid.w + 0.6 * fine.w);
    col *= 1.0 - 0.45 * shade;
    col = mix(col, mix(col * 1.7, vec3(0.17, 0.165, 0.155), bare), bar);
    rust += 0.5 * (1.0 - 0.6 * bar) * smoothstep(-0.2, 0.6, mid.w + 0.6 * fine.w);
    col = mix(col, vec3(0.11, 0.088, 0.058) * (1.0 + 0.3 * fine.w), 0.75 * up * smoothstep(0.0, 0.8, 0.95 - fromTip / 4.5 + 0.5 * mid.w + 0.35 * fine.w) * (1.0 - 0.5 * bar));
    rough = 0.85;
  } else if (${is(K.raft)}) {
    // 掛在舷邊的救生筏：疊著的帆布圈，中間是繩網托著的木條地板
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    vec3 canvas = vec3(0.105, 0.1, 0.078) * (1.0 + 0.3 * mid.w + 0.2 * fine.w);
    float lash = shipLine((fract((at.z + at.y) / 0.4) - 0.5) * 0.4, 0.028, px);
    col = canvas * (1.0 - 0.5 * lash);
    if (W.x > 0.5) {
      float ring = shipBox(c.zy, 0.5 * vSkinSize.zy, 0.4);
      float hoop = (ring + 0.14) / 0.14;
      col *= 1.0 - 0.3 * abs(clamp(hoop, -1.0, 1.0));
      vec2 lattice = abs(fract(vec2(c.z + c.y, c.z - c.y) / 0.22) - 0.5) * 0.22;
      vec3 net = mix(vec3(0.014), vec3(0.09, 0.08, 0.06), shipLine(0.11 - max(lattice.x, lattice.y), 0.014, px));
      net = mix(net, vec3(0.075, 0.058, 0.038), 0.6 * shipLine((fract(c.z / 0.3) - 0.5) * 0.3, 0.05, px));
      col = mix(col, net, shipFill(ring + 0.28, 0.2, px));
      col = mix(col, uShipTones[2] * 0.45, shipFill(-ring, 0.3, px));
    }
    rough = 0.92;
  } else if (${is(K.hold)}) {
    // 艏門裡：越深越暗，兩壁一根根肋、頂上的橫樑，地板是與跳板相同的防滑條。其他的開口是暗的玻璃與陰影
    col = vec3(0.003, 0.0034, 0.0032);
    if (vSkinSize.z > 5.0) {
      float light = exp(-vSkinPart.z / 2.6);
      vec3 steel = vec3(0.052, 0.056, 0.046) * (1.0 + 0.4 * mid.w);
      steel *= 1.0 + 0.9 * shipLine((fract(vSkinPart.z / 0.9) - 0.5) * 0.9, 0.06, px) - 0.4 * shipLine((fract(vSkinPart.z / 0.9 + 0.12) - 0.5) * 0.9, 0.08, px);
      if (N.y > 0.5) steel = mix(steel, vec3(0.05, 0.04, 0.026), 0.5 + 0.3 * mid.w);
      col += steel * light;
    }
    rough = 1.0;
    skinPit = 1.0;
#endif
#ifdef SHIP_FLIGHT
  } else if (${is(K.flight)}) {
    if (up > 0.5) {
      // 染成甲板藍的橫向木板，每 1.22 m 一條嵌進木板的繫留鐵條
      float row = floor(at.z / 0.152), butt = at.x / 4.9 + skinHash(vec2(row, 3.0));
      float tint = skinHash(vec2(row, floor(butt)));
      float close = 1.0 - smoothstep(0.03, 0.14, px);
      float bay = floor(at.z / 1.22), field = skinHash(vec2(bay, floor(at.x / 7.3 + 0.5 * mod(bay, 2.0))));
      col *= 1.0 + 0.3 * (tint - 0.5) * close + 0.12 * (field - 0.5);
      col *= 1.0 - 0.55 * max(shipLine((0.5 - abs(fract(at.z / 0.152) - 0.5)) * 0.152, 0.007, px), shipLine((0.5 - abs(fract(butt) - 0.5)) * 4.9, 0.008, px));
      // 起降的中線踩得最多：染色磨掉露出木色，前後拉長的胎痕與油漬
      float lane = 1.0 - smoothstep(5.0, 12.0, abs(at.x + 0.6));
      vec4 streak = skinNoise(vec3(at.x / 2.1, 0.37, at.z / 46.0), vec3(0.0, 1.0, 0.0), ${G});
      vec4 patches = skinNoise(at / 19.0 + 0.63, W, ${G});
      float bare = smoothstep(0.1, 0.9, 0.55 * mid.w + 0.8 * patches.w + 0.2 * fine.w + 0.4 * lane);
      col = mix(col, vec3(0.1, 0.092, 0.08) * (0.8 + 0.4 * tint), 0.26 * bare);
      float tyre = smoothstep(0.15, 0.7, streak.w + 0.35 * mid.w) * lane;
      col *= 1.0 - 0.38 * tyre * mix(0.55, 1.0, smoothstep(10.0, 60.0, at.z));
      grime += 0.4 * smoothstep(0.45, 1.1, patches.w + 0.5 * mid.w + 0.15 * fine.w);
      // 鐵條：槽形鋼，裡面一個個繫留的橫桿；磨亮的程度每一條不同
      float strip = shipLine((fract(at.z / 1.22) - 0.5) * 1.22, 0.05, px);
      float shine = skinHash(vec2(bay, 11.0));
      vec3 steel = mix(uShipDeckPaint * 0.8, vec3(0.15, 0.155, 0.16), 0.35 + 0.65 * shine * smoothstep(-0.7, 0.4, mid.w + 0.4 * patches.w));
      float slot = shipFill(shipBox(vec2((fract(at.x / 0.3) - 0.5) * 0.3, (fract(at.z / 1.22) - 0.5) * 1.22), vec2(0.1, 0.022), 0.015), 0.022, px);
      col = mix(col, mix(steel, vec3(0.008), slot), 0.85 * strip);
      rust += 0.14 * strip * smoothstep(0.3, 0.8, fine.w + 0.6 * mid.w);
      // 兩道伸縮縫
      float joint = min(abs(at.z + 38.0), abs(at.z - 23.0));
      col *= 1.0 - 0.75 * shipLine(joint, 0.05, px);
      col = mix(col, vec3(0.1, 0.105, 0.11), shipLine(joint - 0.13, 0.05, px));
      // 升降機：四周一道縫與鋼邊，四角的鎖；台面另外鋪，顏色差一點
      for (int i = 0; i < ${SHIP_LIFTS}; i++) {
        vec2 p = at.xz - uShipLifts[i].yx;
        float d = shipBox(p, uShipLifts[i].wz, 0.15);
        if (d > 1.0) continue;
        col *= 1.0 - 0.16 * shipFill(d, 1.0, px);
        col = mix(col, vec3(0.095, 0.1, 0.105) * (1.0 + 0.4 * mid.w), shipLine(abs(d) - 0.13, 0.08, px));
        col = mix(col, vec3(0.004), shipLine(d, 0.045, px));
        grime += 0.5 * (1.0 - smoothstep(0.1, 0.9, abs(d) + 0.3 * fine.w));
      }
      // 舷側升降機與甲板之間的縫
      if (at.z > -25.2 && at.z < -5.4 && at.x < -18.0) {
        col = mix(col, vec3(0.004), shipLine(at.x + 19.35, 0.06, px));
        col = mix(col, vec3(0.1, 0.105, 0.11), shipLine(at.x + 19.7, 0.12, px));
      }
      // 攔阻索：鋼索橫在甲板上，底下一道壓痕，兩端的滑輪座；攔阻網是平放的粗一點的索與立柱的蓋
      float n = floor((at.z - uShipWires.x) / uShipWires.z + 0.5), stop = at.z - uShipWires.x - n * uShipWires.z;
      float some = step(-0.5, n) * step(uShipWires.x + n * uShipWires.z, uShipWires.y);
      float m = floor((at.z - uShipWires.w) / 5.5 + 0.5), fence = at.z - uShipWires.w - m * 5.5;
      float net = step(-0.5, m) * step(m, 4.5);
      float span = step(abs(at.x + 0.6), 12.6);
      float shadow = max(some * shipLine(stop + 0.03, 0.05, px), net * max(shipLine(fence + 0.03, 0.05, px), shipLine(fence - 0.42, 0.04, px))) * span;
      float cable = max(some * shipLine(stop, 0.02, px), net * max(shipLine(fence, 0.022, px), shipLine(fence - 0.45, 0.018, px))) * span;
      col = mix(col * (1.0 - 0.6 * shadow), vec3(0.17, 0.17, 0.165), cable);
      float sheave = shipBox(vec2(abs(at.x + 0.6) - 12.9, mix(fence, stop, some)), vec2(0.5, 0.28), 0.06);
      col = mix(col, vec3(0.05, 0.053, 0.058), shipFill(sheave, 0.28, px) * max(some, net));
      col *= 1.0 - 0.6 * shipLine(sheave, 0.02, px) * max(some, net);
      // 彈射器：兩條滑軌的縫，兩旁是鋼蓋板
      if (at.z > uShipCats.y && at.z < uShipCats.z) {
        float t = abs(abs(at.x + 0.6) - uShipCats.x);
        vec3 plate = vec3(0.055, 0.06, 0.066) * (1.0 + 0.3 * mid.w);
        col = mix(col, plate, shipFill(t - 0.42, 0.42, px));
        col *= 1.0 - 0.5 * shipLine((fract(at.z / 1.83) - 0.5) * 1.83, 0.015, px) * step(t, 0.42);
        col = mix(col, vec3(0.004), shipLine(t, 0.035, px));
        grime += 0.45 * (1.0 - smoothstep(0.3, 1.5 + 0.8 * mid.w, t));
      }
      // 甲板緣：鋼的排水槽，內側一道擋輪的木條；兩端往下彎的鋼板
      vec4 bend = at.x < 0.0 ? uShipPortEdge : uShipStarEdge;
      vec2 reach = at.x < 0.0 ? uShipWide.xy : uShipWide.zw;
      float rim = mix(reach.x, reach.y, smoothstep(bend.x, bend.y, at.z) * (1.0 - smoothstep(bend.z, bend.w, at.z))) - abs(at.x);
      float gutter = shipFill(rim - 0.3, 0.3, px) * step(-0.4, rim);
      col = mix(col, uShipPaint * 1.15 * (1.0 + 0.2 * mid.w), 0.8 * gutter);
      col *= 1.0 - 0.5 * shipLine(rim - 0.34, 0.03, px);
      float lip = min(at.z - uShipEnds.x - 1.1, uShipEnds.y - 3.0 - at.z);
      float ramp = 1.0 - smoothstep(3.0 - px, 3.0 + px, lip);
      col = mix(col, vec3(0.105, 0.115, 0.128) * (1.0 + 0.25 * mid.w), 0.75 * ramp);
      col *= 1.0 - 0.4 * ramp * shipLine((fract(at.x / 1.83) - 0.5) * 1.83, 0.014, px);
      col *= 1.0 - 0.5 * shipLine(lip - 3.0, 0.03, px);
      rust += 0.3 * ramp * smoothstep(0.3, 0.8, mid.w + 0.6 * fine.w);
      // 標線：三條淺色虛線，3 m 一段、空 3 m；漆被輪子磨薄，鐵條上最先掉
      float middle = shipLine(at.x - uShipStripes.y, 0.2, px) * step(uShipStripeEnds.x, at.z) * step(at.z, uShipStripeEnds.y);
      float dash = shipFill(abs(fract(at.z / 6.0) - 0.5) * 6.0 - 1.5, 1.5, px) * step(3.0, lip);
      float stripe = max(middle, max(shipLine(at.x - uShipStripes.x, 0.2, px), shipLine(at.x - uShipStripes.z, 0.2, px))) * dash;
      stripe *= (0.88 - 0.4 * smoothstep(0.1, 0.8, mid.w + 0.7 * fine.w)) * (1.0 - 0.4 * strip);
      col = mix(col, vec3(0.44, 0.45, 0.43), stripe);
      grime *= 1.0 - 0.5 * stripe;
      // 島與砲座的牆腳
      under = 0.8 * smoothstep(0.15, 0.6, nook + 0.25 * mid.w + 0.2 * fine.w) * near;
      grime += 0.5 * smoothstep(0.3, 1.1, 1.3 * tuck + 0.4 * mid.w + 0.3 * fine.w);
      rough = 0.9;
    } else {
      // 甲板的厚度是鋼樑；底面看得到一道道橫樑
      col = uShipPaint * tone * (1.0 + 0.2 * mid.w);
      col *= 1.0 - 0.45 * shipLine((fract(across / 1.22) - 0.5) * 1.22, 0.03, px) * side;
      float beam = shipLine((fract(at.z / 2.44) - 0.5) * 2.44, 0.14, px) * (1.0 - side);
      col = mix(col, col * 1.7, beam);
      col *= 1.0 - 0.5 * shipLine((fract(at.z / 2.44 + 0.08) - 0.5) * 2.44, 0.1, px) * (1.0 - side);
      rust += 0.6 * side * smoothstep(0.35, 0.9, mid.w + 0.6 * fine.w);
      grime += 0.4 * side * shipRun(across, vSkinSize.y - vSkinPart.y, 1.1, 0.9, 101.0, px);
    }
  } else if (${is(K.hangar)}) {
    float down = vSkinSize.y - vSkinPart.y;
    // 牆板：直的板縫與外露的肋，兩道橫縫；上緣走道底下常年滴水
    float bay = floor(across / 3.66), q = (fract(across / 3.66) - 0.5) * 3.66;
    float seam = max(shipLine(1.83 - abs(q), 0.014, px), max(shipLine(at.y - 11.6, 0.014, px), shipLine(at.y - 14.6, 0.014, px))) * side;
    float which = skinHash(vec2(bay, floor((at.y - 8.6) / 3.0) + 7.0 * sign(at.x)));
    col *= 1.0 + 0.14 * (which - 0.5) * side;
    col *= 1.0 - 0.45 * seam;
    skinSlope.z += side * W.x * 0.04 * (1.0 - smoothstep(0.1, 0.3, px)) * sin(at.z * 6.2831853 / 0.92);
    float drip = shipRun(across, down, 1.7, 5.5, 103.0 + sign(at.x), px) + 0.7 * shipRun(across + 0.6, down, 0.8, 3.0, 107.0 + sign(at.x), px);
    grime += 0.7 * drip * side;
    rust += 0.75 * side * shipRun(across + 2.2, down - 0.4, 4.1, 5.0, 109.0 + sign(at.x), px);
    rust += 0.4 * smoothstep(0.35, 0.7, mid.w + 0.6 * fine.w) * seam;
    if (vSkinSize.z > 100.0 && W.x > 0.5) {
      float busy = 0.0;
      for (int i = 0; i < ${SHIP_DOORS}; i++) {
        vec4 g = uShipDoors[i];
        if (g.z * at.x < 0.5) continue;
        vec2 mid2 = vec2(0.5 * (g.x + g.y), 0.5 * (uShipDoorY.x + uShipDoorY.y)), b = vec2(0.5 * (g.y - g.x), 0.5 * (uShipDoorY.y - uShipDoorY.x));
        vec2 p = vec2(at.z, at.y) - mid2;
        float d = shipBox(p, b, 0.05);
        if (d > 1.6) continue;
        busy = max(busy, step(d, 0.5));
        // 門框外一圈加強的角鐵，框底往下的鏽
        col = mix(col, col * 1.45 + 0.004, shipLine(d - 0.12, 0.07, px));
        col *= 1.0 - 0.5 * shipLine(d - 0.24, 0.05, px);
        float inside = shipFill(d, 0.5, px);
        float edge = mix(-b.y, b.y - 0.35, g.w);
        float gap = shipFill(p.y - edge, 0.3, px);
        // 捲門：橫的條板，直的導軌
        float slat = 0.5 + 0.5 * cos(at.y * 6.2831853 / 0.16);
        vec3 shutter = uShipPaint * 1.05 * (1.0 + 0.2 * mid.w) * mix(1.0 - 0.45 * slat, 0.78, smoothstep(0.03, 0.09, px));
        shutter *= 1.0 - 0.5 * shipLine((fract((at.z - g.x) / 4.9) - 0.5) * 4.9, 0.07, px);
        shutter = mix(shutter, uShipPaint * 1.7, shipLine(p.y - edge - 0.1, 0.1, px));
        // 機庫裡面：暗的，隱約看得到地板與對面的肋
        float floorLight = 1.0 - smoothstep(0.0, 1.6, p.y + b.y);
        vec3 dark = vec3(0.0035, 0.0042, 0.0052) * (1.0 + 2.2 * floorLight);
        dark += vec3(0.004, 0.005, 0.006) * shipLine((fract(at.z / 2.44) - 0.5) * 2.44, 0.12, px);
        col = mix(col, mix(shutter, dark, gap), inside);
        float hole = inside * gap;
        grime = mix(grime, 0.35 * smoothstep(0.0, 0.8, mid.w + 0.6 * fine.w), inside) * (1.0 - hole);
        rust = mix(rust, 0.25 * smoothstep(0.4, 0.9, mid.w + 0.6 * fine.w), inside) * (1.0 - hole);
        rough = mix(rough, 1.0, hole);
        skinPit = max(skinPit, hole);
        rust += 0.55 * (1.0 - inside) * shipRun(at.z, -p.y - b.y, 1.9, 1.4, 113.0, px);
      }
      // 沒有開口的地方：水密門、救生筏、梯子、管線
      float cell = floor(at.z / 5.2), u = (fract(at.z / 5.2) - 0.5) * 5.2, pick = skinHash(vec2(cell, 31.0 + sign(at.x)));
      float free = 1.0 - busy;
      for (int i = 0; i < ${SHIP_DOORS}; i++) {
        vec4 g = uShipDoors[i];
        if (g.z * at.x > 0.5 && (cell + 1.0) * 5.2 > g.x - 0.4 && cell * 5.2 < g.y + 0.4) free = 0.0;
      }
      if (free > 0.5) {
        if (pick < 0.3) {
          float dbox = shipBox(vec2(u, at.y - 10.15), vec2(0.42, 0.95), 0.2);
          float leaf = shipFill(dbox, 0.42, px);
          col = mix(col, mix(col * 1.15, vec3(0.006), step(pick, 0.06)), leaf);
          col = mix(col, col * 1.4 + 0.004, shipLine(dbox + 0.02, 0.045, px));
          col *= 1.0 - 0.45 * shipLine(dbox - 0.07, 0.04, px);
          under = max(under, shipUnder(vec2(u, at.y - 10.15), vec2(0.42, 0.95), cell, px));
        } else if (pick < 0.5) {
          float rail = shipLine(abs(u) - 0.22, 0.024, px), rung = shipLine((fract(at.y / 0.33) - 0.5) * 0.33, 0.018, px) * step(abs(u), 0.22);
          col *= 1.0 - 0.45 * shipLine(abs(u - 0.07) - 0.22, 0.03, px);
          col = mix(col, uShipPaint * 1.9 + 0.008, 0.8 * max(rail, rung));
        }
        // 走道底下掛的救生筏：疊著的橢圓帆布圈，中間是繩網
        if (pick > 0.42) {
          vec2 p = vec2((fract(at.z / 2.6) - 0.5) * 2.6, at.y - 13.15);
          float ring = shipBox(p, vec2(1.0, 0.56), 0.5);
          float tube = shipFill(abs(ring + 0.16) - 0.16, 0.16, px), inner = shipFill(ring + 0.32, 0.25, px);
          col *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.3, shipBox(p + vec2(0.0, 0.15), vec2(1.0, 0.56), 0.5))) * (1.0 - max(tube, inner));
          vec2 lattice = abs(fract(vec2(p.x + p.y, p.x - p.y) / 0.24) - 0.5) * 0.24;
          col = mix(col, mix(vec3(0.011, 0.012, 0.014), vec3(0.08, 0.072, 0.056), shipLine(0.12 - max(lattice.x, lattice.y), 0.014, px)), inner);
          float lash = shipLine((fract((p.x + sign(p.x) * p.y) / 0.42) - 0.5) * 0.42, 0.03, px);
          col = mix(col, mix(uShipPaint * 1.7 + 0.01, vec3(0.115, 0.11, 0.095), 0.3 + 0.3 * mid.w) * (1.0 - 0.45 * lash) * (1.0 + 0.2 * fine.w), tube);
          under = max(under, 0.7 * shipUnder(p, vec2(0.85, 0.56), cell + 5.0, px) * (1.0 - max(tube, inner)));
        }
        float pipe = shipLine(at.y - 12.15, 0.06, px);
        col *= 1.0 - 0.45 * shipLine(at.y - 12.0, 0.07, px);
        col = mix(col, col * 1.45, pipe);
      }
    }
    // 牆腳接船殼的一道
    rust += 0.45 * side * (1.0 - smoothstep(0.0, 0.5, vSkinPart.y - 0.2 * fine.w)) * smoothstep(-0.1, 0.5, mid.w + 0.4 * fine.w);
    col = mix(col, uShipPaint * 0.6, 0.6 * (1.0 - side) * (1.0 - up));
#endif
  } else if (${is(K.house, K.bridge)}) {
#ifdef SHIP_FLIGHT
    // 艦島一塊方塊有好幾層樓：每一層各排一次門窗
    float level = vSkinSize.y > 4.0 ? floor((at.y - foot) / 2.7) : 0.0;
#else
    const float level = 0.0;
#endif
    float h = at.y - foot - 2.7 * level, roof = vSkinSize.y - vSkinPart.y;
    float U = W.x > W.z ? vSkinSize.z : vSkinSize.x, u = W.x > W.z ? vSkinPart.z : vSkinPart.x;
    float face = W.x > W.z ? sign(N.x) : 2.0 + sign(N.z);
    float cells = max(1.0, floor(U / 2.3)), wide = U / cells;
    float c = min(floor(u / wide), cells - 1.0);
    float q = u - (c + 0.5) * wide;
    float pick = skinHash(vec2(c + 17.0 * face + 41.0 * level, floor(vSkinSize.z * 7.0) + floor(foot)));
    float wall = side * step(0.5, max(W.x, W.z)) * step(1.8, vSkinSize.y);
    // 牆板的接縫與鉚釘
    float seam = max(shipLine(0.5 * wide - abs(q), 0.012, px), shipLine(h - 2.15, 0.012, px)) * wall;
    col *= 1.0 - 0.45 * seam;
    float raft = 0.0;
    if (W.x > 0.5) {
      for (int i = 0; i < ${SHIP_RAFTS}; i++) {
        if (uShipRafts[i].z < 0.5) break;
        vec2 p = vec2(at.z, at.y) - uShipRafts[i].xy;
        if (abs(p.x) > 1.7 || abs(p.y) > 1.1 || abs(abs(at.x) - uShipRafts[i].w) > 0.7 || !${is(K.house)}) continue;
        // 橢圓的帆布管圍一圈，裡面是繩網托著的木條地板；底下一片影子
        float ring = shipBox(p, vec2(1.15, 0.6), 0.52);
        float hoop = (ring + 0.17) / 0.17;
        float tube = shipFill(abs(hoop) * 0.17 - 0.17, 0.17, px);
        float inside = shipFill(ring + 0.34, 0.3, px);
        raft = max(tube, inside);
        float shade = 1.0 - smoothstep(0.0, 0.32, shipBox(p + vec2(0.0, 0.16), vec2(1.15, 0.6), 0.52));
        col *= 1.0 - 0.65 * shade * (1.0 - raft);
        vec2 lattice = abs(fract(vec2(p.x + p.y, p.x - p.y) / 0.24) - 0.5) * 0.24;
        vec3 net = mix(vec3(0.012, 0.013, 0.015), vec3(0.09, 0.08, 0.06), shipLine(0.12 - max(lattice.x, lattice.y), 0.014, px));
        col = mix(col, net * (1.0 - 0.5 * smoothstep(-0.5, -0.34, ring)), inside);
        float lash = shipLine((fract((p.x * 1.0 + sign(p.x) * p.y) / 0.42) - 0.5) * 0.42, 0.03, px);
        vec3 canvas = mix(uShipPaint * 1.7 + 0.012, vec3(0.12, 0.115, 0.1), 0.25 + 0.3 * mid.w) * (1.0 + 0.2 * fine.w) * (1.0 - 0.45 * lash);
        col = mix(col, canvas * (1.0 - 0.25 * abs(hoop)), tube);
        vec2 outward = normalize(p * vec2(0.5, 1.0) + 1.0e-4);
        skinSlope.zy -= outward * hoop * 0.9 * tube;
        rough = mix(rough, 0.9, raft);
        under = max(under, 0.8 * shipUnder(p, vec2(0.95, 0.6), float(i) + 7.0, px) * (1.0 - raft));
      }
    }
#ifdef SHIP_LANDING
    // 艦橋與甲板室的正面有黑色的開口，不再排門窗
    wall *= step(-0.5, N.z);
#endif
    float item = wall * (1.0 - raft) * step(2.0, U) * (1.0 - smoothstep(0.02, 0.05, raft));
    if (item > 0.0 && vSkinSize.y > 1.8) {
      if (pick < 0.34) {
        // 水密門：圓角的門框凸出來，把手在四邊；有幾扇開著
        float dbox = shipBox(vec2(q, h - 1.12), vec2(0.4, 0.86), 0.18);
        float leaf = shipFill(dbox, 0.4, px) * item, frame = shipLine(dbox + 0.02, 0.045, px) * item;
        float ajar = step(pick, 0.08);
        col *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.09 + px, dbox)) * (1.0 - leaf) * item * near;
        col = mix(col, mix(col * 1.14, vec3(0.008), ajar), leaf);
        col = mix(col, col * 1.35 + 0.012 * ajar, frame);
        vec2 dog = vec2(abs(q) - 0.33, abs(fract((h - 0.35) / 0.5) - 0.5) * 0.5 - 0.0);
        col *= 1.0 - 0.6 * shipFill(length(dog * vec2(0.5, 1.0)) - 0.035, 0.035, px) * leaf * (1.0 - ajar);
        under = max(under, shipUnder(vec2(q, h - 1.12), vec2(0.4, 0.86), c + foot, px) * item);
        under = max(under, 0.7 * leaf * (1.0 - ajar) * (1.0 - smoothstep(0.04, 0.3 + 0.15 * fine.w, h - 0.26)));
        rust += 0.6 * leaf * (1.0 - ajar) * (1.0 - smoothstep(0.2, 0.9, h)) * smoothstep(-0.1, 0.4, fine.w + 0.4 * mid.w);
        skinSlope.y -= 0.35 * frame * sign(h - 1.12) * smoothstep(0.7, 0.8, abs(h - 1.12));
      } else if (pick < 0.62) {
        // 舷窗：銅框、深色的玻璃、上緣一道眉
        float r = length(vec2(abs(q) - 0.42, h - 1.55));
        float glass = shipFill(r - 0.15, 0.15, px) * item, rim = shipLine(r - 0.18, 0.03, px) * item;
        col = mix(col, vec3(0.006, 0.008, 0.01), glass);
        col = mix(col, col * 1.5 + 0.01, rim * step(0.0, h - 1.5));
        rough = mix(rough, 0.12, glass);
        rust += 0.7 * item * shipLine(abs(q) - 0.42, 0.07, px) * step(h, 1.4) * smoothstep(0.3, 1.3, h) * step(0.45, fract(pick * 37.0));
      } else if (pick < 0.76) {
        // 梯子：釘在牆上的鐵條
        float rail = shipLine(abs(q) - 0.2, 0.02, px), rung = shipLine((fract(h / 0.32) - 0.5) * 0.32, 0.016, px) * step(abs(q), 0.2);
        float ladder = max(rail, rung) * item;
        float shade = max(shipLine(abs(q - 0.05) - 0.2, 0.025, px), shipLine((fract(h / 0.32 + 0.16) - 0.5) * 0.32, 0.02, px) * step(abs(q - 0.05), 0.2)) * item;
        col *= 1.0 - 0.5 * shade;
        col = mix(col, uShipPaint * 1.9 + 0.01, 0.8 * ladder);
      } else if (pick < 0.9) {
        // 掛在牆上的箱子與通風百葉
        vec2 b = vec2(0.38, 0.32);
        vec2 p = vec2(q, h - 1.15);
        float dbox = shipBox(p, b, 0.03), body = shipFill(dbox, 0.32, px) * item;
        col *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.14, shipBox(p + vec2(0.0, 0.08), b, 0.03))) * (1.0 - body) * item;
        float slat = 0.5 + 0.5 * cos(p.y * 6.2831853 / 0.1);
        col = mix(col, col * mix(1.25, mix(1.2, 0.45, slat * (1.0 - smoothstep(0.03, 0.08, px))), step(0.83, pick)), body);
        skinSlope.y -= 0.6 * body * smoothstep(0.24, 0.32, p.y);
        under = max(under, shipUnder(p, b, c + foot + 3.0, px) * item);
        under = max(under, 0.7 * body * (1.0 - smoothstep(0.02, 0.2 + 0.1 * fine.w, p.y + b.y)));
        rust += 0.5 * item * (1.0 - smoothstep(0.1, 0.35, abs(q))) * step(p.y, -0.32) * smoothstep(-1.1, -0.35, p.y) * smoothstep(-0.2, 0.4, fine.w);
      }
      // 沿牆走的管線
      float pipe = shipLine(h - 2.32, 0.035, px) * item * step(0.4, skinHash(vec2(foot, face)));
      col *= 1.0 - 0.45 * shipLine(h - 2.24, 0.05, px) * item;
      col = mix(col, col * 1.45, pipe);
    }
    if (${is(K.bridge)}) {
      // 駕駛室的一圈圓窗
      float cell2 = (fract(across / uShipPorts.z + 0.5) - 0.5) * uShipPorts.z;
      float r = length(vec2(cell2, at.y - uShipPorts.x));
      float on = side * step(uShipPorts.w, vSkinSize.y);
      float glass = shipFill(r - uShipPorts.y, uShipPorts.y, px) * on;
      col = mix(col, vec3(0.005, 0.007, 0.009), glass);
      col = mix(col, col * 1.4 + 0.01, shipLine(r - uShipPorts.y - 0.025, 0.02, px) * on * (1.0 - glass));
      rough = mix(rough, 0.1, glass);
    }
    grime += 0.6 * side * (shipRun(across + 5.0, roof, 1.4, 2.4, 21.0 + face, px) + 0.6 * shipRun(across, roof, 0.55, 1.3, 27.0 + face, px)) * (1.0 - raft);
    rust += 0.55 * side * shipRun(across + 2.0, roof, 3.1, 1.9, 33.0 + face, px) * (1.0 - raft);
    // 牆腳一圈髒，頂緣磨淡
    float low = 1.0 - smoothstep(0.03, 0.35 + 0.25 * mid.w, at.y - foot);
    grime += 0.55 * low * side;
    rust += 0.5 * low * side * smoothstep(0.0, 0.5, fine.w + 0.5 * mid.w);
    col = mix(col, col * 1.35 + 0.008, 0.6 * shipLine(roof, 0.05, px) * side);
#ifdef SHIP_LANDING
    if (up > 0.5 && vSkinSize.y < 0.5) {
      // 貨艙口：綠帆布蓋著，四周用壓條與木楔壓緊，布面看得到底下一塊塊艙蓋板
      vec2 c = vSkinPart.xz - 0.5 * vSkinSize.xz;
      float lip = -shipBox(c, 0.5 * vSkinSize.xz, 0.05);
      col = vec3(0.07, 0.072, 0.05) * (1.0 + 0.35 * mid.w + 0.25 * fine.w);
      col *= 1.0 - 0.3 * shipLine((fract(vSkinPart.z / 0.75) - 0.5) * 0.75, 0.05, px);
      skinSlope.z += 0.12 * sin(vSkinPart.z * 6.2831853 / 0.75);
      col = mix(col, uShipDeckPaint * 1.2, 1.0 - shipFill(0.16 - lip, 0.3, px));
      float wedge = shipFill(shipBox(vec2((fract((abs(c.x) > abs(c.y) * 0.65 ? c.y : c.x) / 0.6) - 0.5) * 0.6, lip - 0.2), vec2(0.07, 0.05), 0.01), 0.05, px);
      col = mix(col, vec3(0.15, 0.115, 0.07), wedge);
      rough = 0.95;
    } else
#endif
    if (up > 0.5) {
      // 甲板室的頂：鋼板縫、踩過的地方
      vec2 g = (0.5 - abs(fract(at.xz / vec2(1.5, 2.9)) - 0.5)) * vec2(1.5, 2.9);
      col *= 1.0 - 0.45 * max(shipLine(g.x, 0.015, px), shipLine(g.y, 0.015, px));
      col = mix(col, vec3(dot(col, vec3(0.33))) * SHIP_CHALK + 0.006, 0.3 * smoothstep(-0.3, 0.7, mid.w + 0.6 * fine.w));
      rust += 0.5 * smoothstep(0.65, 1.2, 1.1 * tuck + 0.6 * mid.w + 0.55 * fine.w);
      rough = 0.82;
    }
  } else if (${is(K.gun)}) {
    float barrel = step(vSkinSize.x, 0.6), cover = step(vSkinSize.x, 1.0) * (1.0 - barrel);
    if (cover > 0.5) {
      // 砲管根部的帆布罩
      col = vec3(0.012, 0.015, 0.02) * (1.0 + 0.5 * fine.w + 0.4 * mid.w);
      skinSlope += vec3(0.0, 0.0, 0.25) * sin(at.z * 22.0) * near;
      rough = 0.95;
    } else if (barrel > 0.5) {
      float tip = vSkinKind.y < 0.0 ? vSkinPart.z : vSkinSize.z - vSkinPart.z;
      col = uShipPaint * 0.95 * (1.0 + 0.2 * mid.w);
      grime += 0.8 * (1.0 - smoothstep(0.0, 0.7, tip + 0.3 * fine.w));
      if (abs(N.z) > 0.7) col = mix(col, vec3(0.004), 1.0 - smoothstep(0.05, 0.075 + px, length((vSkinPart.xy - 0.5 * vSkinSize.xy))));
      rough = 0.5;
    } else if (vSkinSize.y < 2.4 || vSkinSize.x < 2.2) {
      // 開放式的砲架：耳軸、托架與瞄準手的座位都是深色的機件
      col = mix(col, vec3(0.03, 0.033, 0.038), 0.35 + 0.25 * smoothstep(-0.2, 0.5, mid.w + fine.w));
      col *= 1.0 - 0.4 * shipLine((fract(vSkinPart.y / 0.45) - 0.5) * 0.45, 0.02, px) * side;
      grime += 0.3 * smoothstep(0.0, 0.7, mid.w + 0.6 * fine.w);
      rough = 0.5;
    } else {
      // 五吋砲塔：頂緣與背緣一排鉚釘、側門、正面兩片蓋板、砲管的豎槽
#ifdef SHIP_FLIGHT
      // 航母的砲塔在右舷，停放時朝舷外：前後是 x、左右是 z
      vec3 gp = vSkinPart.zyx, gs = vSkinSize.zyx, gn = N.zyx, gw = W.zyx;
#else
      vec3 gp = vSkinPart, gs = vSkinSize, gn = N, gw = W;
#endif
      float back = vSkinKind.y < 0.0 ? gs.z - gp.z : gp.z;
      float high = vSkinPart.y, stand = at.y - max(foot, at.y - high);
      float front = gn.z * vSkinKind.y;
      if (gw.x > 0.5) {
        vec2 p = vec2(back - 0.62, high - 1.55);
        float dbox = shipBox(p, vec2(0.36, 0.62), 0.05);
        float leaf = shipFill(dbox, 0.36, px);
        col *= 1.0 - 0.55 * shipLine(dbox, 0.02, px) - 0.3 * (1.0 - smoothstep(0.0, 0.08, shipBox(p + vec2(0.0, 0.05), vec2(0.36, 0.62), 0.05))) * (1.0 - leaf) * near;
        col = mix(col, col * 1.12, leaf);
        under = max(under, shipUnder(p, vec2(0.36, 0.62), 11.0, px));
        under = max(under, 0.6 * leaf * (1.0 - smoothstep(0.02, 0.22 + 0.1 * fine.w, p.y + 0.62)));
        vec2 dog = vec2(abs(p.x) - 0.3, abs(p.y) - 0.42);
        col = mix(col, col * 0.4, shipFill(length(dog) - 0.05, 0.05, px));
        rust += 0.6 * shipLine(abs(p.x) - 0.3, 0.05, px) * step(p.y, -0.42) * smoothstep(-1.4, -0.45, p.y);
        col *= 1.0 - 0.45 * shipLine(back - 1.55, 0.012, px);
        col = mix(col, col * 1.5 + 0.01, shipLine(high - 0.95, 0.025, px) * step(1.1, back) * step(back, 3.0));
        col *= 1.0 - 0.4 * shipLine(high - 0.89, 0.03, px) * step(1.1, back) * step(back, 3.0);
      }
      // 鉚釘
      float rowUp = vSkinSize.y - high;
      float stud = shipFill(length(vec2(rowUp - 0.55, (fract(across / 0.14) - 0.5) * 0.14)) - 0.022, 0.022, px) * side
        + shipFill(length(vec2(back - 0.08, (fract(high / 0.14) - 0.5) * 0.14)) - 0.022, 0.022, px) * step(0.5, gw.x);
      col *= 1.0 - 0.45 * clamp(stud, 0.0, 1.0);
#ifdef SHIP_FLIGHT
      if (front < -0.5) {
        // 背面兩扇門
        vec2 p = vec2(abs(gp.x - 0.5 * gs.x) - 0.95, high - 1.35);
        float dbox = shipBox(p, vec2(0.38, 0.72), 0.06);
        col = mix(col, col * 1.14, shipFill(dbox, 0.38, px));
        col *= 1.0 - 0.55 * shipLine(dbox, 0.022, px);
        under = max(under, shipUnder(p, vec2(0.38, 0.72), 15.0, px));
      }
#else
      if (front > 0.35) {
        // 砲管從中間的豎槽伸出來，兩旁是方蓋板
        float slot = shipFill(abs(at.x) - 0.36, 0.36, px) * step(1.0, high);
        vec2 p = vec2(abs(at.x) - 0.92, high - 1.0);
        float dbox = shipBox(p, vec2(0.36, 0.5), 0.04);
        col *= 1.0 - 0.5 * shipLine(dbox, 0.02, px);
        vec2 sight = vec2(abs(at.x) - 0.85, high - 2.5);
        float hood = shipBox(sight, vec2(0.24, 0.2), 0.05);
        under = max(under, max(shipUnder(p, vec2(0.36, 0.5), 13.0, px), shipUnder(sight, vec2(0.24, 0.2), 17.0, px)));
        col = mix(col, mix(col * 1.2, vec3(0.012), step(abs(sight.x), 0.14) * step(abs(sight.y), 0.09)), shipFill(hood, 0.2, px));
        col = mix(col, vec3(0.014, 0.015, 0.016) * (1.0 + 0.5 * fine.w), slot);
      }
#endif
      grime += 0.6 * side * (shipRun(across + 3.0, rowUp - 0.5, 0.8, 1.8, 41.0 + sign(N.x), px)) + 0.6 * (1.0 - smoothstep(0.05, 0.5 + 0.2 * mid.w, stand));
      rust += 0.5 * side * shipRun(across + 1.0, rowUp - 0.5, 1.7, 1.6, 47.0 + sign(N.x), px);
      rust += 0.6 * (1.0 - smoothstep(0.02, 0.3, stand)) * smoothstep(0.0, 0.5, fine.w + 0.5 * mid.w);
      col = mix(col, col * 1.3 + 0.006, 0.5 * up * smoothstep(-0.5, 0.7, mid.w + 0.5 * fine.w));
      rough = 0.58;
    }
  } else if (${is(K.turret)}) {
    // 八吋三聯裝：砲管根部一截帆布罩，砲塔正面三個砲門，頂上接縫、鉚釘、艙蓋，側面測距鏡與扶梯
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    float fore = vSkinKind.y, tail = fore < 0.0 ? vSkinSize.z - vSkinPart.z : vSkinPart.z;
    if (vSkinSize.x < 1.6) {
      float tip = vSkinSize.z - tail;
      col = wall0 * 0.9 * (1.0 + 0.2 * mid.w);
      float sleeve = 1.0 - smoothstep(3.1, 3.1 + px, tail);
      if (vSkinSize.z > 3.0) {
        col = mix(col, vec3(0.03, 0.031, 0.032) * (1.0 + 0.4 * fine.w), sleeve);
        skinSlope.z += 0.25 * sleeve * sin(at.z * 20.0) * near;
        col *= 1.0 - 0.4 * shipLine(tail - 4.2, 0.03, px);
        grime += 0.8 * (1.0 - smoothstep(0.0, 1.1, tip + 0.4 * fine.w));
        if (abs(N.z) > 0.7) col = mix(col, vec3(0.004), 1.0 - smoothstep(0.1, 0.1 + px, length(vec2(c.x, c.y))));
      }
      rough = 0.5;
    } else {
      float rowUp = vSkinSize.y - vSkinPart.y;
      if (up > 0.5) {
        vec2 g = (0.5 - abs(fract(vec2(c.x / 2.45 + 0.5, vSkinPart.z / 2.3)) - 0.5)) * vec2(2.45, 2.3);
        col *= 1.0 - 0.45 * max(shipLine(g.x, 0.014, px), shipLine(g.y, 0.014, px));
        float lid = length(vec2(abs(c.x) - 1.9, tail - 2.0));
        col = mix(col, col * 1.2, shipFill(lid - 0.36, 0.36, px));
        col *= 1.0 - 0.6 * shipLine(lid - 0.36, 0.02, px);
        col = mix(col, vec3(dot(col, vec3(0.33))) * vec3(1.15, 1.28, 1.45) + 0.006, 0.3 * smoothstep(-0.3, 0.7, mid.w + 0.6 * fine.w));
      } else if (W.x > 0.5) {
        // 測距鏡的罩、扶梯、側門
        float hood = shipBox(vec2(tail - 1.7, rowUp - 0.75), vec2(0.42, 0.26), 0.1);
        col *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.12, hood)) * step(0.0, hood);
        col = mix(col, col * 1.2, shipFill(hood, 0.26, px));
        col = mix(col, vec3(0.008), shipFill(shipBox(vec2(tail - 1.7, rowUp - 0.75), vec2(0.2, 0.09), 0.03), 0.09, px));
        float rung = max(shipLine(abs(tail - 3.3) - 0.2, 0.02, px), shipLine((fract(rowUp / 0.33) - 0.5) * 0.33, 0.016, px) * step(abs(tail - 3.3), 0.2));
        col = mix(col, col * 1.5 + 0.01, rung);
        float door = shipBox(vec2(tail - 4.6, rowUp - 1.5), vec2(0.36, 0.55), 0.1);
        col *= 1.0 - 0.55 * shipLine(door, 0.02, px);
        under = max(under, max(shipUnder(vec2(tail - 1.7, 0.75 - rowUp), vec2(0.42, 0.26), 81.0, px), shipUnder(vec2(tail - 4.6, 1.5 - rowUp), vec2(0.36, 0.55), 83.0, px)));
        col *= 1.0 - 0.45 * shipLine(tail - 5.6, 0.014, px);
      } else if (N.z * fore > 0.3) {
        // 三個砲門
        float slot = shipBox(vec2((fract(c.x / 1.5 + 0.5) - 0.5) * 1.5, vSkinPart.y - 1.35), vec2(0.42, 0.75), 0.15);
        col = mix(col, vec3(0.014, 0.015, 0.016), shipFill(slot, 0.4, px) * step(abs(c.x), 2.2));
        col *= 1.0 - 0.45 * shipLine(slot - 0.06, 0.02, px) * step(abs(c.x), 2.3);
      }
      float stud = shipFill(length(vec2(rowUp - 0.14, (fract(across / 0.2) - 0.5) * 0.2)) - 0.03, 0.03, px) * side;
      col *= 1.0 - 0.4 * stud;
      grime += 0.6 * side * shipRun(across + 3.0, rowUp - 0.1, 1.0, 1.8, 87.0 + sign(N.x), px) + 0.5 * side * (1.0 - smoothstep(0.05, 0.5, vSkinPart.y + 0.2 * mid.w));
      rust += 0.45 * side * shipRun(across, rowUp - 0.1, 2.2, 1.7, 89.0 + sign(N.x), px);
      rough = 0.58;
    }
  } else if (${is(K.barbette)}) {
    // 圓筒的砲座：直的板縫，牆腳與頂緣的髒
    float roof = vSkinSize.y - vSkinPart.y;
    vec2 c = vSkinPart.xz - 0.5 * vSkinSize.xz;
    col *= 1.0 - 0.45 * shipLine((fract(atan(c.x, c.y) * 1.2732395) - 0.5) * 2.7, 0.015, px) * side;
    grime += side * (0.6 * shipRun(across, roof, 0.9, 1.6, 91.0, px) + 0.5 * (1.0 - smoothstep(0.03, 0.45 + 0.2 * mid.w, at.y - foot)));
    rust += 0.5 * side * shipRun(across + 1.0, roof, 2.1, 1.6, 93.0, px);
  } else if (${is(K.catapult)}) {
    // 彈射器：兩側是鏤空的桁架，頂上一對滑軌
    if (vSkinSize.z > 8.0) {
      if (W.x > 0.5) {
        vec2 p = vec2((fract(vSkinPart.z / 1.3) - 0.5) * 1.3, vSkinPart.y - 0.5 * vSkinSize.y);
        float zig = abs(abs(p.x) * vSkinSize.y / 0.65 - (p.y + 0.5 * vSkinSize.y)) * 0.6;
        float steel = max(shipLine(zig, 0.05, px), max(shipLine(0.5 * vSkinSize.y - abs(p.y), 0.09, px), shipLine(0.65 - abs(p.x), 0.04, px)));
        col = mix(vec3(0.008, 0.01, 0.013), col, mix(steel, 0.45, smoothstep(0.1, 0.3, px)));
      } else if (up > 0.5) {
        float x = abs(vSkinPart.x - 0.5 * vSkinSize.x);
        col = mix(col, vec3(0.12, 0.125, 0.13), shipLine(x - 0.3, 0.04, px));
        col *= 1.0 - 0.5 * shipLine(x - 0.2, 0.03, px);
        col *= 1.0 - 0.35 * shipLine((fract(vSkinPart.z / 1.3) - 0.5) * 1.3, 0.03, px);
      }
    }
    grime += 0.4 * smoothstep(0.1, 0.8, mid.w + 0.6 * fine.w);
    rust += 0.35 * smoothstep(0.4, 1.0, mid.w + 0.6 * fine.w);
  } else if (${is(K.funnel)}) {
    // 煙囪：頂上一截漆黑，往下是燻痕；箍圈、直的板縫、旁邊的蒸汽管
    float top = vSkinSize.y - vSkinPart.y;
    float edge = 1.9 + 0.1 * mid.w;
    float hoop = shipLine((fract(vSkinPart.y / 1.45) - 0.5) * 1.45, 0.035, px) * side;
    vec2 c = vSkinPart.xz - 0.5 * vSkinSize.xz;
    float ang = atan(c.x, c.y);
    float butt = shipLine((fract(ang * 1.2732395 + 0.5) - 0.5) * 1.1, 0.014, px) * side;
    col *= 1.0 - 0.45 * butt;
    col = mix(col, col * 1.4, hoop);
    col *= 1.0 - 0.4 * shipLine((fract(vSkinPart.y / 1.45 + 0.05) - 0.5) * 1.45, 0.04, px) * side;
    float soot = 1.0 - smoothstep(edge, edge + 0.04 + px, top);
    grime += 0.9 * (1.0 - smoothstep(edge, edge + 3.4, top + 0.5 * mid.w + 0.25 * fine.w)) + 0.7 * side * shipRun(ang * 1.6 + 7.0, top - edge, 0.6, 3.0, 53.0, px);
    rust += 0.6 * side * shipRun(ang * 1.6, top - edge, 1.1, 3.4, 59.0, px) + 0.35 * hoop * smoothstep(0.0, 0.4, fine.w);
    col = mix(col, vec3(0.009, 0.0115, 0.0155) * (1.0 + 0.7 * mid.w), soot);
    rust *= 1.0 - 0.6 * soot;
#ifdef SHIP_FLIGHT
    skinPit = 0.6 * soot;
#endif
    rough = mix(0.66, 0.9, soot);
  } else if (${is(K.mouth)}) {
    col = vec3(0.004);
    rough = 1.0;
  } else if (${is(K.tub)}) {
    // 防破片的薄鋼圍板：外面一根根加強肋
    float rib = shipLine((fract(across / 0.95) - 0.5) * 0.95, 0.03, px) * side;
    float roof = vSkinSize.y - vSkinPart.y;
    col = mix(col, col * 1.35, rib);
    col *= 1.0 - 0.4 * shipLine((fract(across / 0.95 + 0.07) - 0.5) * 0.95, 0.035, px) * side;
    col = mix(col, col * 1.5 + 0.01, 0.7 * shipLine(roof, 0.05, px));
    grime += side * (0.6 * shipRun(across + 1.0, roof, 0.7, 1.4, 61.0 + sign(N.x), px) + 0.45 * (1.0 - smoothstep(0.0, 0.3, vSkinPart.y + 0.12 * fine.w)));
    rust += side * 0.6 * shipRun(across, roof, 1.6, 1.4, 67.0 + sign(N.x), px);
  } else if (${is(K.boat)}) {
#ifdef SHIP_LANDING
    // 登陸小艇：敞開的艙，木板的地，前端一片跳板門、後段是引擎罩；舷側是夾板，貼著護舷木
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    float roof = vSkinSize.y - vSkinPart.y;
    float well = shipBox(c.xz - vec2(0.0, -0.35), vec2(0.5 * vSkinSize.x - 0.2, 0.5 * vSkinSize.z - 0.75), 0.05);
    float open = shipFill(well, 0.5, px) * up;
    vec3 floorTone = vec3(0.045, 0.036, 0.024) * (1.0 + 0.3 * mid.w) * (1.0 - 0.5 * shipLine((fract(at.x / 0.2) - 0.5) * 0.2, 0.012, px));
    float engine = shipBox(c.xz - vec2(0.0, 1.0), vec2(0.42, 0.62), 0.05);
    floorTone *= mix(0.35, 1.0, smoothstep(0.0, 0.55, -well));
    floorTone *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.25, engine));
    floorTone = mix(floorTone, uShipPaint * 0.9, shipFill(engine, 0.4, px));
    col = mix(col, floorTone, open);
    col = mix(col, col * 1.6, shipLine(well - 0.05, 0.05, px) * up);
    col *= 1.0 - 0.45 * side * max(shipLine((fract(vSkinPart.z / 1.22) - 0.5) * 1.22, 0.012, px), shipLine(roof - 0.75, 0.012, px));
    float rail = shipLine(roof - 0.16, 0.07, px) * side;
    col = mix(col, vec3(0.12, 0.095, 0.06) * (1.0 + 0.3 * fine.w), rail);
    col *= 1.0 - 0.5 * side * shipLine(roof - 0.27, 0.04, px);
    grime += 0.6 * shipRun(across, roof - 0.2, 0.6, 1.0, 71.0, px) * side;
    rough = 0.85;
#else
    // 救生艇：船身的木條，上面綁著帆布
    float high = vSkinPart.y / vSkinSize.y;
    float strake = shipLine((fract(vSkinPart.y / 0.17) - 0.5) * 0.17, 0.012, px) * side;
    vec3 canvas = mix(vec3(0.115, 0.115, 0.105), vec3(0.17, 0.165, 0.145), smoothstep(-0.4, 0.4, mid.w)) * (1.0 + 0.15 * fine.w);
    float fold = sin(at.z * 6.2831853 / 0.8);
    col = mix(col * (1.0 - 0.35 * strake), canvas * (1.0 - 0.2 * shipLine((fract(at.z / 0.8) - 0.5) * 0.8, 0.03, px)), smoothstep(0.5, 0.7, up));
    skinSlope.z += 0.12 * fold * up;
    col = mix(col, uShipPaint * 0.6, shipLine((1.0 - high) * vSkinSize.y - 0.06, 0.05, px) * side);
    grime += 0.6 * shipRun(across, vSkinSize.y - vSkinPart.y, 0.6, 1.0, 71.0, px) * side;
    rough = 0.8;
#endif
  } else if (${is(K.torpedo)}) {
    // 五聯裝魚雷管：一根根圓管，箍圈，兩頭的管口
    if (vSkinSize.z > 5.0) {
      float pitch = vSkinSize.x / 5.0;
      float t = fract(vSkinPart.x / pitch) - 0.5;
      float hoop = shipLine((fract(vSkinPart.z / 1.3) - 0.5) * 1.3, 0.04, px);
      col = mix(col, col * 1.45, hoop);
      col *= 1.0 - 0.4 * shipLine((fract(vSkinPart.z / 1.3 + 0.06) - 0.5) * 1.3, 0.035, px);
      col *= 1.0 - 0.6 * smoothstep(0.36, 0.5, abs(t)) * up;
      if (abs(N.z) > 0.6) {
        float r = length(vec2(t * pitch, vSkinPart.y - 0.5 * vSkinSize.y));
        col = mix(col, vec3(0.007), 1.0 - smoothstep(0.22, 0.225 + px, r));
        col = mix(col, vec3(0.11, 0.105, 0.09), 1.0 - smoothstep(0.17, 0.175 + px, r));
        col = mix(col, vec3(0.03), 1.0 - smoothstep(0.04, 0.045 + px, r));
      }
    }
    grime += 0.35 * smoothstep(0.0, 0.9, mid.w + 0.6 * fine.w + 0.5 * tuck);
    rust += 0.4 * smoothstep(0.55, 1.1, mid.w + 0.6 * fine.w + 0.5 * tuck);
    rough = 0.5;
  } else if (${is(K.rack)}) {
    // 深水炸彈：一桶桶橫躺著，圓端面朝舷外
    // 艦尾軌上 7 顆、軌是斜的，外側那一面往後錯開；投射器旁的備用炸彈 3 顆
    float row = step(3.0, vSkinSize.z), spare = step(1.2, vSkinSize.z) * (1.0 - row);
    float pitch = row > 0.5 ? (vSkinSize.z - 0.17) / 7.0 : vSkinSize.z / 3.0;
    float t = (fract((vSkinPart.z - 0.17 * row * step(0.0, N.x * at.x)) / pitch) - 0.5) * pitch;
    col = vec3(0.052, 0.056, 0.06) * (1.0 + 0.3 * mid.w);
    vec3 mc = vSkinPart - 0.5 * vSkinSize;
    if (row + spare < 0.5) {
      // 投射器：短管加箍；上面那顆炸彈橫躺，兩端是圓蓋
      if (vSkinSize.z > 0.6) {
        float r = length(mc.xy);
        col *= 1.0 - 0.6 * shipLine(abs(mc.z) - 0.2, 0.025, px) * (1.0 - W.z);
        if (W.z > 0.5) {
          col = mix(col, vec3(0.13, 0.13, 0.12), shipLine(r - 0.18, 0.016, px));
          col = mix(col, vec3(0.015), 1.0 - smoothstep(0.05, 0.055 + px, r));
        }
      } else {
        col = mix(col * 0.8, col * 1.5, shipLine((fract(vSkinPart.y / 0.3) - 0.5) * 0.3, 0.03, px));
      }
    } else if (W.x > 0.5) {
      float r = length(vec2(t, vSkinPart.y - 0.41));
      col *= mix(0.3, 1.0, 1.0 - smoothstep(0.23, 0.235 + px, r));
      col = mix(col, vec3(0.13, 0.13, 0.12), shipLine(r - 0.2, 0.014, px));
      col = mix(col, vec3(0.02), 1.0 - smoothstep(0.05, 0.055 + px, r));
    } else {
      col *= 1.0 - 0.7 * smoothstep(0.2, 0.3, abs(t));
      // 桶身的兩道箍
      col = mix(col, col * 1.5, shipLine(abs(mc.x) - 0.18, 0.02, px) * spare);
    }
    rust += 0.55 * smoothstep(0.35, 0.95, mid.w + 0.7 * fine.w);
    rough = 0.6;
  } else if (${is(K.aa)}) {
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    float thin = min(vSkinSize.x, min(vSkinSize.y, vSkinSize.z));
    // 到零件外框最近的稜：兩個方向都貼邊才算
    vec3 e = 0.5 * vSkinSize - abs(c);
    float rim = e.x + e.y + e.z - max(e.x, max(e.y, e.z));
    if (vSkinKind.y > 0.0) {
      // 砲架、護盾、座位與傳動箱是船漆
      col = uShipPaint * 0.88 * (1.0 + 0.2 * big.w + 0.14 * mid.w + 0.06 * fine.w * near);
      if (thin < 0.06 && vSkinSize.y > 0.9) {
        // 護盾：沿邊一排鉚釘
        float u = vSkinSize.x > vSkinSize.z ? c.x : c.z, wide = 0.5 * max(vSkinSize.x, vSkinSize.z), tall = 0.5 * vSkinSize.y;
        vec2 p = vec2(abs(abs(u) - wide + 0.05), (fract(c.y / 0.16) - 0.5) * 0.16);
        float dot0 = shipFill(length(p) - 0.013, 0.013, px);
        col = mix(col, col * 0.45, dot0);
        col = mix(col, uShipPaint * 1.7, 0.6 * shipLine(min(wide - abs(u), tall - abs(c.y)), 0.014, px));
        rust += 0.5 * shipRun(u + 0.1, tall - c.y, 0.17, 0.5, 131.0, px);
      } else {
        col = mix(col, vec3(0.15, 0.155, 0.16), 0.55 * shipLine(rim, 0.014, px) * smoothstep(-0.3, 0.4, mid.w + fine.w));
        grime += 0.45 * (1.0 - smoothstep(0.0, 0.3, vSkinPart.y + 0.1 * fine.w));
      }
      grime += 0.3 * smoothstep(0.1, 0.6, mid.w + 0.6 * fine.w);
      rough = 0.6;
    } else {
      // 砲管、砲尾、彈鼓：發黑的鋼，稜邊磨亮
      vec3 steel = vec3(0.03, 0.033, 0.038), bare = vec3(0.13, 0.135, 0.14);
      col = steel * (1.0 + 0.3 * mid.w);
      if (vSkinSize.z > 0.6 && vSkinSize.z < 0.8 && vSkinSize.x > 0.14 && vSkinSize.x < 0.19) {
        // 40 mm 砲管根部的復進簧：一圈一圈，凹處全黑
        float coil = 0.5 + 0.5 * cos(6.2832 * vSkinPart.z / 0.075);
        col = mix(steel * 1.2, mix(steel * 0.25, bare, smoothstep(0.35, 0.8, coil)), 1.0 - smoothstep(0.02, 0.05, px));
      } else if (vSkinSize.z > 0.6 && vSkinSize.x > 0.08 && vSkinSize.x < 0.12) {
        // 20 mm 砲管的散熱套：一排開孔
        float hole = length(vec2((fract(vSkinPart.z / 0.09) - 0.5) * 0.09, W.x > W.y ? c.y : c.x)) - 0.018;
        col = mix(col * 1.5, steel * 0.25, shipFill(hole, 0.018, px));
      } else if (vSkinSize.z > 1.0) {
        // 砲口的喇叭燻黑，管身曬淡
        col = mix(steel * 0.5, steel * 1.7, smoothstep(0.15, 0.4, vSkinPart.z));
      } else {
        col = mix(col, bare, 0.6 * shipLine(rim, 0.012, px));
      }
      grime += 0.3 * smoothstep(0.1, 0.6, mid.w + 0.6 * fine.w);
      rough = 0.42;
      metal = 0.35;
    }
  } else if (${is(K.director)}) {
    if (vSkinSize.x < 2.2 && vSkinSize.y < 1.2 && vSkinSize.x > 0.5 && at.y > vSkinPart.y + 16.0) {
      // 雷達的反射面：橫的鐵條與框，中間看得到後面
      float bar = max(shipLine((fract(vSkinPart.y / 0.13) - 0.5) * 0.13, 0.02, px), shipLine((fract(vSkinPart.x / 0.4) - 0.5) * 0.4, 0.025, px));
      col = mix(vec3(0.02, 0.024, 0.03), uShipPaint * 1.5, mix(bar, 0.4, smoothstep(0.05, 0.14, px)));
    } else {
      float h = vSkinPart.y;
      vec2 p = vec2((fract(across / 0.95 + 0.5) - 0.5) * 0.95, h - 0.62 * vSkinSize.y);
      float dbox = shipBox(p, vec2(0.26, 0.24), 0.05);
      col *= 1.0 - 0.45 * shipLine(dbox, 0.02, px) * side;
      under = max(under, 0.8 * shipUnder(p, vec2(0.26, 0.24), 19.0, px) * side);
      grime += 0.6 * side * shipRun(across, vSkinSize.y - h, 0.7, 1.6, 73.0 + sign(N.x), px);
      rust += 0.5 * side * shipRun(across + 0.4, vSkinSize.y - h, 1.5, 1.6, 79.0 + sign(N.x), px);
    }
  } else if (${is(K.searchlight)}) {
    float r = length((vSkinPart.yz - 0.5 * vSkinSize.yz));
    if (W.x > 0.6 && vSkinSize.x > 0.6) {
      col = mix(uShipPaint * 1.2, vec3(0.16, 0.175, 0.18) * (1.0 - 0.6 * smoothstep(0.0, 0.4, r)), 1.0 - smoothstep(0.33, 0.335 + px, r));
      rough = 0.12;
    }
  } else if (${is(K.anchor)}) {
    col = mix(vec3(0.04, 0.042, 0.046), rustTone, 0.35 + 0.4 * smoothstep(-0.2, 0.4, mid.w + fine.w));
    rough = 0.8;
  } else if (${is(K.mast)}) {
    // 桅杆：釘在後面的梯級，靠煙囪的一段燻黑
    col *= 1.0 - 0.35 * shipLine((fract(at.y / 0.38) - 0.5) * 0.38, 0.03, px) * step(vSkinSize.x, 1.0);
#ifndef SHIP_LANDING
    grime += 0.8 * smoothstep(12.0, 17.0, at.y + 2.0 * mid.w) * (1.0 - smoothstep(20.0, 26.0, at.y));
#endif
  } else if (SHIP_REST) {
    // 絞盤、纜樁、箱子、吊桿：稜邊磨出鐵色，底下一圈鏽
    // 箱子的底埋在甲板裡，髒從露出來的地方算起；底下那一截已經在甲板以下的看不到
    float stand = at.y - max(foot, at.y - vSkinPart.y);
    float low = 1.0 - smoothstep(0.02, 0.26, stand + 0.1 * fine.w);
    under = max(under, 0.8 * low * side);
    rust += 0.7 * low * smoothstep(-0.2, 0.4, fine.w + 0.4 * mid.w) + 0.3 * smoothstep(0.6, 1.0, mid.w + 0.6 * fine.w);
    grime += 0.6 * low;
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    float roof = vSkinSize.y - vSkinPart.y;
    vec3 dark = vec3(0.012, 0.014, 0.017), worn = vec3(0.15, 0.155, 0.16);
    if (${item(I.hatch)}) {
      // 下艙的艙口：圍板上一片蓋板，四周壓緊的把手，一側兩個鉸鏈，中間手輪
      vec2 b = 0.5 * vSkinSize.xz;
      if (up > 0.5) {
        float lid = shipBox(c.xz, b - 0.09, 0.08);
        col = mix(col * 0.55, col * 1.25, shipFill(lid, 0.3, px));
        col = mix(col, dark, shipLine(lid, 0.018, px));
        vec2 dog = vec2(abs(c.x) - b.x + 0.12, (abs(fract(c.z / 0.42) - 0.5)) * 0.42);
        float grip = shipFill(shipBox(dog, vec2(0.085, 0.026), 0.015), 0.026, px) * step(abs(c.z), b.y - 0.15);
        col = mix(col, worn, 0.85 * grip);
        float hinge = shipFill(shipBox(vec2(abs(c.x) - 0.2, c.z + b.y - 0.12), vec2(0.055, 0.12), 0.02), 0.055, px);
        col = mix(col, dark * 2.0, hinge);
        float r = length(c.xz), spoke = shipLine(min(abs(c.x), abs(c.z)), 0.012, px) * step(r, 0.17);
        col *= 1.0 - 0.5 * shipFill(length(c.xz - vec2(0.03, 0.03)) - 0.2, 0.2, px);
        col = mix(col, worn, max(shipLine(r - 0.17, 0.02, px), spoke));
      } else {
        float n = W.x > W.z ? c.z : c.x;
        col *= 1.0 - 0.6 * shipLine(roof - 0.1, 0.016, px);
        col = mix(col, col * 1.4, shipLine((fract(n / 0.42) - 0.5) * 0.42, 0.022, px) * step(0.1, roof));
        col = mix(col, worn, 0.7 * shipFill(shipBox(vec2((fract(n / 0.42 + 0.5) - 0.5) * 0.42, roof - 0.13), vec2(0.026, 0.075), 0.015), 0.026, px));
      }
    } else if (${item(I.locker)}) {
      // 儲物櫃與備便彈藥箱：朝舷外兩扇門，門上百葉、把手與鉸鏈；頂蓋四周折邊
      if (W.x > 0.5 && N.x * at.x > 0.0) {
        float span = 0.25 * vSkinSize.z, tall = 0.5 * min(vSkinSize.y, roof + stand) - 0.1;
        vec2 p = vec2(abs(c.z) - span, roof - tall - 0.08);
        float leaf = shipBox(p, vec2(span - 0.05, tall), 0.03);
        col = mix(col * 0.8, col * 1.2, shipFill(leaf, 0.3, px));
        col = mix(col, dark, shipLine(leaf, 0.016, px));
        float slats = step(abs(p.x), span - 0.16) * step(abs(p.y + tall - 0.2), 0.1);
        col = mix(col, dark, slats * shipLine((fract(p.y / 0.05) - 0.5) * 0.05, 0.011, px));
        col = mix(col, worn, shipFill(shipBox(vec2(p.x + span - 0.13, p.y), vec2(0.018, 0.1), 0.015), 0.018, px));
        col = mix(col, dark * 2.0, shipFill(shipBox(vec2(p.x - span + 0.07, abs(p.y) - 0.6 * tall), vec2(0.045, 0.045), 0.01), 0.045, px));
      } else if (up > 0.5) {
        float lip = shipBox(c.xz, 0.5 * vSkinSize.xz - 0.06, 0.03);
        col = mix(col, col * 1.35, 1.0 - shipFill(lip, 0.2, px));
        col *= 1.0 - 0.5 * shipLine(lip, 0.014, px);
      } else {
        // 側面一個 X 形的壓紋
        vec2 b = 0.5 * vec2(W.x > W.z ? vSkinSize.z : vSkinSize.x, vSkinSize.y), p = vec2(W.x > W.z ? c.z : c.x, c.y);
        col = mix(col, col * 1.3, shipLine((abs(p.x) / b.x - abs(p.y) / b.y) * min(b.x, b.y) * 0.7, 0.018, px));
      }
    } else if (${item(I.capstan)}) {
      // 起錨機：直的絞盤，腰身一條條凸稜磨出鐵色，上下各一圈凸緣；頂上插絞盤棒的方孔
      float ang = atan(c.x, c.z), r = length(c.xz) * 0.96 / vSkinSize.x;
      if (up > 0.5) {
        col = mix(col, dark, shipLine(r - 0.36, 0.018, px));
        vec2 hole = vec2((fract(ang * 1.2732395) - 0.5) * 0.7854 * r, r - 0.26);
        col = mix(col, dark * 0.5, shipFill(shipBox(hole, vec2(0.035, 0.05), 0.01), 0.035, px));
        col = mix(col, worn, shipFill(r - 0.1, 0.1, px));
        col = mix(col, dark, shipLine(r - 0.1, 0.012, px));
      } else {
        float waist = step(0.2, roof) * step(0.2, stand);
        float whelp = shipLine((fract(ang * 1.9098593) - 0.5) * 0.25, 0.045, px);
        col = mix(col, mix(dark * 1.5, worn, whelp), waist);
        col *= 1.0 - 0.6 * (shipLine(roof - 0.2, 0.025, px) + shipLine(stand - 0.2, 0.025, px));
        rough = mix(rough, 0.45, waist * whelp);
      }
    } else if (${item(I.bollard)}) {
      // 繫纜樁：頂上一片蓋，頸部被纜繩磨亮
      float r = length(c.xz);
      col *= 0.7;
      col = mix(col, col * 2.0, up * shipLine(r - 0.12, 0.018, px));
      col *= 1.0 - 0.7 * shipLine(roof - 0.1, 0.018, px) * side;
      float neck = side * smoothstep(0.1, 0.16, roof) * (1.0 - smoothstep(0.26, 0.36, roof));
      col = mix(col, worn * (0.8 + 0.4 * fine.w), 0.75 * neck);
    } else if (${item(I.vent)}) {
      // 蘑菇形通風口：上半是蓋，蓋底下一圈進氣的縫
      float r = length(c.xz) * 0.58 / vSkinSize.x;
      col = mix(col, col * 1.3, up);
      col *= 1.0 - 0.6 * up * shipLine(r - 0.19, 0.012, px);
      col = mix(col, worn, up * shipFill(r - 0.035, 0.035, px));
      float mouth = side * smoothstep(0.15 - px, 0.15, roof) * (1.0 - smoothstep(0.34, 0.34 + px, roof));
      float count = floor(8.0 * vSkinSize.x);
      float bars = shipLine((fract(atan(c.x, c.z) * 0.15915494 * max(count, 12.0)) - 0.5) * 0.12, 0.014, px);
      col = mix(col, mix(dark * 0.5, col, bars), mouth);
    } else if (${item(I.canister)}) {
      // 發煙罐：罐身三道箍，頂上一圈凸緣與閥門
      float r = length(c.xz);
      col = uShipPaint * 0.75 * (1.0 + 0.3 * mid.w);
      float hoop = max(shipLine(roof - 0.12, 0.028, px), max(shipLine(roof - 0.42, 0.022, px), shipLine(roof - 0.72, 0.022, px))) * side;
      col *= 1.0 - 0.5 * side * max(shipLine(roof - 0.18, 0.02, px), shipLine(roof - 0.48, 0.02, px));
      col = mix(col, col * 2.1, hoop);
      col = mix(col, dark, up * shipLine(r - 0.2, 0.016, px));
      col = mix(col, vec3(0.13, 0.09, 0.035), up * shipFill(r - 0.07, 0.07, px));
      under = max(under, 0.5 * up * shipLine(r - 0.12, 0.05, px));
    } else if (${item(I.reel)}) {
      // 纜索捲筒：兩端圓盤，中間一圈圈纜繩
      float edge = 0.5 * vSkinSize.x - abs(c.x);
      float r = length(c.yz);
      if (W.x > 0.5) {
        float spoke = shipLine(sin(atan(c.y, c.z) * 3.0) * r * 0.33, 0.018, px);
        col = mix(col, dark, step(0.1, r) * step(r, 0.26) * (1.0 - spoke));
        col = mix(col, worn, shipFill(r - 0.05, 0.05, px));
      } else {
        float turn = 0.5 + 0.5 * cos(c.x * 6.2831853 / 0.055);
        vec3 rope = vec3(0.13, 0.105, 0.068) * (1.0 + 0.25 * mid.w) * mix(0.62, 0.35 + 0.65 * turn, 1.0 - smoothstep(0.015, 0.045, px));
        col = mix(col, rope, smoothstep(0.07, 0.07 + px, edge));
        col *= 1.0 - 0.6 * shipLine(edge - 0.085, 0.02, px);
        rough = 0.95;
      }
    } else if (${item(I.winch)}) {
      // 絞機的馬達箱：散熱片與檢修蓋
      float fin = shipLine((fract(c.z / 0.1) - 0.5) * 0.1, 0.02, px);
      col = mix(col, col * 0.45, fin * max(side * W.x, up));
      col = mix(col, col * 1.6, up * shipLine(shipBox(c.xz, vec2(0.16, 0.2), 0.03), 0.015, px));
    }
    col = mix(col, col * 1.35 + 0.008, 0.5 * shipLine(roof, 0.04, px) * side);
  }

  col = mix(col, vec3(0.01, 0.012, 0.015), 0.62 * clamp(grime, 0.0, 1.0));
  col = mix(col, vec3(0.011, 0.011, 0.012), 0.72 * clamp(under * (0.9 + 0.3 * fine.w), 0.0, 1.0));
  col = mix(col, rustTone, 0.72 * clamp(rust * (0.8 + 0.5 * fine.w), 0.0, 1.0));
  // 浪花乾掉留下的鹽：凸出的面一層淡淡的白
  salt *= 1.0 - under;
  salt += 0.05 * smoothstep(-0.2, 0.9, mid.w + 0.6 * big.w) * side * step(0.02, dot(col, vec3(0.33)));
  col = mix(col, vec3(0.24, 0.28, 0.32), clamp(salt, 0.0, 0.4));
  rough = mix(rough, 0.92, clamp(rust + 0.5 * grime, 0.0, 1.0));
  diffuseColor.rgb = max(col, vec3(0.0)) * mix(0.3, 1.0, skinAo);
  roughnessFactor = clamp(rough, 0.08, 1.0);
#ifdef USE_ENVMAP
  metalnessFactor = metal * (1.0 - clamp(rust, 0.0, 1.0));
#endif
  skinSlope += (fine.xyz + 0.5 * mid.xyz) * bump * near;
}
`

const NORMAL = `
if (uShipSkin > 0.5) {
  vec3 tilt = vSkinTurn * skinSlope;
  normal = normalize(normal - tilt + normal * dot(tilt, normal));
}`

/** 遮蔽的地方少映一些天空 */
const LIGHT = `
reflectedLight.indirectSpecular *= skinAo * (1.0 - skinPit);
reflectedLight.directSpecular *= 1.0 - skinPit;`

function flightUniforms(f: ShipFlightSpec): Record<string, { value: unknown }> {
  if (f.lifts.length > SHIP_LIFTS || f.doors.length > SHIP_DOORS) throw new Error(`升降機最多 ${SHIP_LIFTS}、機庫開口最多 ${SHIP_DOORS}`)
  const [p0, p1, p2, p3, pn, pw] = f.port, [s0, s1, s2, s3, sn, sw] = f.starboard
  const pad = (list: readonly (readonly [number, number, number, number])[], n: number): Vector4[] =>
    Array.from({ length: n }, (_, i) => (list[i] === undefined ? new Vector4(1000, 1000, 0, 0) : new Vector4(...list[i]!)))
  return {
    uShipLifts: { value: pad(f.lifts, SHIP_LIFTS) },
    uShipDoors: { value: pad(f.doors, SHIP_DOORS) },
    uShipDoorY: { value: new Vector2(...f.doorY) },
    uShipWires: { value: new Vector4(...f.wires) },
    uShipCats: { value: new Vector3(...f.catapults) },
    uShipStripes: { value: new Vector3(f.stripes[0], f.stripes[1], f.stripes[2]) },
    uShipStripeEnds: { value: new Vector2(f.stripes[3], f.stripes[4]) },
    uShipPortEdge: { value: new Vector4(p0, p1, p2, p3) },
    uShipStarEdge: { value: new Vector4(s0, s1, s2, s3) },
    uShipWide: { value: new Vector4(pn, pw, sn, sw) },
  }
}

export type ShipSkinUniforms = Record<string, { value: unknown }>

/** 第 `k` 種迷彩：蓋掉共用那一份的這幾格 */
export function shipCamoUniforms(k: number): ShipSkinUniforms {
  return { uShipCamoLayer: { value: k * CAMO_FACES } }
}

function landingUniforms(f: ShipLandingSpec): ShipSkinUniforms {
  const field = new DataArrayTexture(camoField(f.camo, f.ends) as Uint8Array<ArrayBuffer>, CAMO_WIDTH, CAMO_HEIGHT, f.camo.length * CAMO_FACES)
  field.format = RGFormat
  field.type = UnsignedByteType
  field.minFilter = field.magFilter = LinearFilter
  field.unpackAlignment = 1
  field.needsUpdate = true
  return {
    uShipCamo: { value: field },
    ...shipCamoUniforms(0),
    uShipTones: { value: f.colors.map((c) => new Color(c)) },
    uShipStrake: { value: new Vector3(...f.strake) },
    uShipSockets: { value: new Vector2(...f.sockets) },
  }
}

/** 一個艦級共用的一份 uniform。同艦級的船身、甲板、細部三種材質都讀它 */
export function shipSkinUniforms(L: ShipSkinLayout): ShipSkinUniforms {
  if (L.spec.rafts.length > SHIP_RAFTS) throw new Error(`救生筏最多 ${SHIP_RAFTS} 個`)
  const [x, y, z] = L.size
  const upper = new Color(L.spec.high?.paint ?? L.spec.paint)
  const high = new Vector4(upper.r, upper.g, upper.b, L.spec.high?.above ?? 1000)
  const volume = new Data3DTexture(L.volume as Uint8Array<ArrayBuffer>, x, y, z)
  volume.format = RGFormat
  volume.type = UnsignedByteType
  volume.minFilter = volume.magFilter = LinearFilter
  volume.unpackAlignment = 1
  volume.needsUpdate = true
  return {
    uDetail: groundDetailUniforms(4)['uDetail']!,
    uShipVolume: { value: volume },
    uShipOrigin: { value: new Vector3(...L.origin) },
    uShipSpan: { value: new Vector3(x, y, z).multiplyScalar(L.step) },
    uShipEnds: { value: new Vector2(L.zMin, L.zMax) },
    uShipDeck: { value: L.deck },
    uShipHalf: { value: L.half },
    uShipPaint: { value: new Color(L.spec.paint) },
    uShipDeckPaint: { value: new Color(L.spec.deck) },
    uShipRafts: {
      value: Array.from({ length: SHIP_RAFTS }, (_, i) => {
        const r = L.spec.rafts[i]
        return r === undefined ? new Vector4() : new Vector4(r[0], r[1], 1, r[2])
      }),
    },
    uShipChain: { value: new Vector4(...L.spec.chain) },
    uShipPorts: { value: new Vector4(...L.spec.ports) },
    uShipHigh: { value: high },
    uShipSide: { value: new Vector4(...(L.spec.scuttles ?? [-100, -100]), ...(L.spec.rails ?? [1000, 1000])) },
    uShipWood: { value: L.spec.wood === true ? 1 : 0 },
    uShipAnchor: { value: new Vector2(...L.spec.anchor) },
    ...(L.spec.flight === undefined ? {} : flightUniforms(L.spec.flight)),
    ...(L.spec.landing === undefined ? {} : landingUniforms(L.spec.landing)),
    uShipSkin: SHIP_SKIN_ON,
  }
}

/**
 * 替船的材質裝上表面。材質不能已經有 `onBeforeCompile`；幾何要有 `applyShipSkin` 寫的屬性與頂點色，
 * 而且只能有 `program` 畫的那幾種零件，其他種類只剩漆。
 *
 * 【一種零件群一支程式】全部的零件寫在同一支裡的話，GPU 每個像素要替整支程式保留暫存器，
 * 貼近看一艘船的時間是拆開的四倍，而且花紋關掉也一樣慢
 */
export function installShipSkin(m: MeshStandardMaterial, uniforms: ShipSkinUniforms, program: ShipProgram): void {
  registerReflective(m, 'paint')
  // 飛行甲板與機庫的程式很長，只編進航母；迷彩與艏門只編進登陸艦
  const define = 'uShipLifts' in uniforms ? 'SHIP_FLIGHT' : 'uShipCamo' in uniforms ? 'SHIP_LANDING' : ''
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${define === '' ? '' : `\n#define ${define}`}\n${programDefines(program)}${PARS}${CAMO}`)
      .replace('#include <normal_fragment_begin>', `${SURFACE}#include <normal_fragment_begin>`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${LIGHT}`)
  }
  m.customProgramCacheKey = () => `${key()}:shipSkin:${define}:${program}`
}
