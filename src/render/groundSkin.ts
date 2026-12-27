import {
  Color, Data3DTexture, DataTexture, FloatType, LinearFilter, RGBAFormat, UnsignedByteType, Vector4, type MeshStandardMaterial,
} from 'three'
import { registerReflective } from './environment'
import { groundSkinModels } from './geometry/ground/glb'
import { GROUND_PROGRAMS, SKIN, SKIN_CELLS, SKIN_LUMPS, SKIN_VOLUME, lumpStains, skinVolume, type GroundProgram } from './geometry/ground/skin'
import { DETAIL_LAYER, groundDetailUniforms } from './groundDetail'

/**
 * # 車輛與地面砲的表面（`GROUND_MODELS` 登記了 `skin` 的那幾種）
 *
 * 底色是頂點色（預設配色或冬季塗裝），這裡逐像素加上：褪色、灰土、泥巴、水痕、稜邊的掉漆、
 * 履帶的鏈節、帆布的皺褶與透光、鋼與玻璃的反光、凹處的暗部。不加三角形。
 *
 * 【雜訊借地面那一張】貼圖的平均是 0，遠處靠 mipmap 自己消失；線條與碎片照像素的大小淡掉。
 *
 * 【暗部與稜邊讀體積】`geometry/ground/skin.ts` 載入時算好每一台佔住的空間：往外探一步，前面越滿就越暗；
 * 往裡探一步，裡面越空就是越外露的稜。
 *
 * 【使用痕跡】同一張體積圖的另外兩個通道：砲口的火藥燻黑、砲閂的油污、踩踏與手摸的磨損。位置登記在 `GROUND_MODELS`
 */

/** 除錯與展示區的開關：0 = 只有頂點色 */
export const GROUND_SKIN = { on: { value: 1 } }

const n = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v))
const V = SKIN_VOLUME
const is = (k: number): string => `SKIN_IS_${k}`
/** 這一支程式畫哪幾種。不歸它畫的寫成 `false`，那一段會整個被編譯器拿掉；`undefined` = 每一種都畫 */
const programDefines = (program: GroundProgram | undefined): string => Object.values(SKIN)
  .map((k) => `#define SKIN_IS_${k} ${program === undefined || (GROUND_PROGRAMS[program] as readonly number[]).includes(k) ? `(abs(vSkinKind.x - ${k}.0) < 0.5)` : 'false'}`)
  .concat(`#define SKIN_REST ${program === undefined || program === 'rest'}`).join('\n')

/** 車號的點陣字：0…9、U、S、A。每個字七列、每列五個點，照列由上往下寫 */
const GLYPHS = [
  '01110 10001 10001 10001 10001 10001 01110', '00100 01100 00100 00100 00100 00100 01110',
  '01110 10001 00001 00110 01000 10000 11111', '11110 00001 00001 01110 00001 00001 11110',
  '00010 00110 01010 10010 11111 00010 00010', '11111 10000 11110 00001 00001 10001 01110',
  '01110 10000 10000 11110 10001 10001 01110', '11111 00001 00010 00100 01000 01000 01000',
  '01110 10001 10001 01110 10001 10001 01110', '01110 10001 10001 01111 00001 00001 01110',
  '10001 10001 10001 10001 10001 10001 01110', '01111 10000 10000 01110 00001 00001 11110',
  '01110 10001 10001 11111 10001 10001 10001',
].map((g) => {
  const rows = g.split(' ')
  return [parseInt(rows.slice(0, 3).join(''), 2), parseInt(rows.slice(3).join(''), 2)] as const
})

const VERTEX_PARS = `
attribute vec3 skinAt;
attribute vec2 skinKind;
attribute vec3 skinPart;
attribute vec3 skinSize;
varying vec3 vSkinPart;
flat varying vec3 vSkinSize;
varying vec3 vSkinAt;
varying vec3 vSkinN;
flat varying vec2 vSkinKind;
flat varying mat3 vSkinTurn;
`
const VERTEX = `
vSkinAt = skinAt;
vSkinN = normal;
vSkinKind = skinKind;
vSkinPart = skinPart;
vSkinSize = skinSize;
// 模型座標轉到鏡頭座標。合批時每個零件（轉動的砲塔）的旋轉在合批矩陣裡
vSkinTurn = normalMatrix;
#ifdef USE_BATCHING
vSkinTurn = normalMatrix * mat3(batchingMatrix);
#endif
`

/** 雜湊與雜訊，船的表面也用。前面要有 `uDetail` */
export const SKIN_NOISE = `float skinHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// 三個方向各讀一次再照朝向混：曲面上不會有接縫。xyz 是坡度，w 是深淺
vec4 skinNoise(vec3 p, vec3 w, float layer) {
  vec3 a = texture(uDetail, vec3(p.zy, layer)).rgb * 2.0 - 1.0;
  vec3 b = texture(uDetail, vec3(p.xz, layer)).rgb * 2.0 - 1.0;
  vec3 c = texture(uDetail, vec3(p.xy + 0.37, layer)).rgb * 2.0 - 1.0;
  return vec4(vec3(0.0, a.g, a.r) * w.x + vec3(b.r, 0.0, b.g) * w.y + vec3(c.r, c.g, 0.0) * w.z,
    a.b * w.x + b.b * w.y + c.b * w.z);
}
`

const PARS = `
varying vec3 vSkinAt;
varying vec3 vSkinN;
flat varying vec2 vSkinKind;
varying vec3 vSkinPart;
flat varying vec3 vSkinSize;
flat varying mat3 vSkinTurn;
uniform highp sampler2DArray uDetail;
uniform highp sampler3D uSkinVolume;
uniform highp sampler2D uSkinLumps; // 每一列是一台：凸塊下緣的線段，兩格一條（中點與影響半徑、中點到一端；半徑 0 = 沒有了）
uniform vec4 uSkinCell[${SKIN_CELLS}];
uniform vec4 uSkinMud[${SKIN_CELLS}]; // 泥巴濺多高、整台用得多舊、引擎蓋的星有沒有外圈、沒刷白漆時再舊多少
uniform vec4 uSkinRim[${SKIN_CELLS}]; // 輪圈半徑、車門的窗戶下緣、窗戶以上前緣往後斜的比例、輪圈漆不漆車身色
uniform vec3 uSkinMark[${SKIN_CELLS}]; // 標誌的顏色
uniform vec4 uSkinPane[${SKIN_CELLS}]; // 車門玻璃前後緣的 z、上下緣的 y
uniform vec4 uSkinDoor[${SKIN_CELLS}]; // 車門前後緣的 z、上下緣的 y
uniform vec3 uSkinPaint[${SKIN_CELLS}];
uniform vec4 uSkinStar[${SKIN_CELLS}]; // 側面白星的 y、z、半徑，引擎蓋那顆的 z
uniform vec4 uSkinSerial[${SKIN_CELLS}]; // 車號的 y、z、字高、號碼
uniform float uGroundSkin;
uniform float uSkinLit; // 探照燈的鏡面亮不亮
float skinAo = 1.0;
float skinThrough = 0.0;
vec3 skinSlope = vec3(0.0);
vec4 skinFull(vec3 p) {
  int cell = int(vSkinKind.y + 0.5);
  vec4 c = uSkinCell[cell];
  vec3 size = vec3(${n(V.x)}, ${n(V.y)}, ${n(V.z)});
  vec3 g = clamp((p - c.xyz) / c.w, vec3(0.5), size - 0.5);
  g.xy += vec2(float(cell % ${V.columns}), float(cell / ${V.columns})) * size.xy;
  return texture(uSkinVolume, g / vec3(${n(V.x * V.columns)}, ${n(V.y * V.rows)}, ${n(V.z)}));
}
${SKIN_NOISE}// 五角星：中心到尖角 1，星形裡面是負的
float skinStar(vec2 p) {
  float a = abs(mod(atan(p.x, p.y) + 0.6283185, 1.2566371) - 0.6283185);
  vec2 q = length(p) * vec2(sin(a), cos(a));
  vec2 tip = vec2(0.0, 1.0), notch = 0.381966 * vec2(0.5877853, 0.809017);
  vec2 e = tip - notch;
  return dot(q - notch, normalize(vec2(e.y, -e.x)));
}
// 模板字：五欄七列的點陣，前十個是數字，10 = U、11 = S、12 = A。xy 以一個點為單位，左下角是原點
const uvec2 SKIN_GLYPH[13] = uvec2[13](${GLYPHS.map(([hi, lo]) => `uvec2(${hi}u, ${lo}u)`).join(', ')});
float skinGlyph(int g, vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x >= 5.0 || p.y >= 7.0) return 0.0;
  int row = 6 - int(p.y), bit = 4 - int(p.x);
  uint line = row < 3 ? (SKIN_GLYPH[g].x >> uint((2 - row) * 5)) & 31u : (SKIN_GLYPH[g].y >> uint((6 - row) * 5)) & 31u;
  return float((line >> uint(bit)) & 1u);
}
// 一排等寬木板。x 到最近的縫多遠（m，帶正負：縫的哪一側）、y 第幾塊
vec2 skinBoard(float v, float size, float width) {
  float rows = max(1.0, floor(size / width + 0.5));
  float at = clamp(v / size, 0.0, 0.9999) * rows;
  float row = floor(at);
  float f = at - row;
  float gap = f < 0.5 ? (row < 0.5 ? 1.0 : f) : (row > rows - 1.5 ? -1.0 : f - 1.0);
  return vec2(gap * size / rows, row);
}
`

const G = DETAIL_LAYER.gravel.toFixed(1)
const S = DETAIL_LAYER.soil.toFixed(1)

const SURFACE = `
if (uGroundSkin > 0.5) {
  vec3 at = vSkinAt;
  vec3 N = normalize(vSkinN);
  vec3 W = pow(abs(N), vec3(4.0));
  W /= W.x + W.y + W.z;
  vec3 pb = fwidth(at);
  float px = max(max(pb.x, max(pb.y, pb.z)), 1.0e-4);
  float seen = 1.0 - smoothstep(0.02, 0.09, px);
  // 每一台從花紋的不同地方讀起
  vec3 shift = vec3(vSkinKind.y * 0.37, vSkinKind.y * 0.61, vSkinKind.y * 0.23);
  vec4 big = skinNoise(at / 5.7 + shift, W, ${G});
  vec4 mid = skinNoise(at.zxy / 2.3 + shift.yzx, W.zxy, ${G});
  vec4 fine = skinNoise(at / 0.83 + shift.zxy, W, ${S});
  float up = smoothstep(0.35, 0.9, N.y);
  float side = 1.0 - smoothstep(0.3, 0.75, abs(N.y));

  float ahead = skinFull(at + N * 0.14).r;
  float around = skinFull(at + N * 0.38).g;
  vec4 here = skinFull(at - N * 0.03);
  float inside = here.r;
  float wear = here.a;
  // 邊界跟著花紋破開，不是一圈漸層
  float soot = smoothstep(0.12, 0.75, here.b * (1.0 + 0.8 * mid.w + 0.5 * fine.w));
  float tuck = clamp((around - 0.1) * 1.5, 0.0, 1.0);
  float nook = clamp((ahead - 0.22) * 1.3, 0.0, 1.0);
  skinAo = (1.0 - 0.62 * tuck) * (1.0 - 0.5 * nook);
  // 薄板的中間裡外都空，門檻要低一截，只有邊緣才算稜
  float thin = 1.0 - smoothstep(0.1, 0.5, skinFull(at - N * 0.24).r);
  float edge = 1.0 - smoothstep(mix(0.34, 0.14, thin), mix(0.56, 0.27, thin), inside);

  vec3 col = diffuseColor.rgb;
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  bool boarded = ${is(SKIN.boards)} || ${is(SKIN.planks)};
  bool ridge = ${is(SKIN.ridge)};
  bool louver = ridge || ${is(SKIN.louver)};
  bool painted = ${is(SKIN.paint)} || boarded || louver || ${is(SKIN.cab)} || ${is(SKIN.roller)} || ${is(SKIN.sprocket)} || ${is(SKIN.scorched)}
    || ${is(SKIN.can)} || ${is(SKIN.ammo)} || ${is(SKIN.plate)} || ${is(SKIN.bonnet)}
    || ${is(SKIN.spoked)} || ${is(SKIN.fuelTank)} || ${is(SKIN.vents)} || ${is(SKIN.cast)} || ${is(SKIN.manhole)} || ${is(SKIN.hatch)} || ${is(SKIN.fender)}
    || ${is(SKIN.cupola)} || ${is(SKIN.visor)}
    || ${is(SKIN.shield)} || ${is(SKIN.brake)} || ${is(SKIN.breech)}
    || ${is(SKIN.glacis)} || ${is(SKIN.nose)} || ${is(SKIN.turret)} || ${is(SKIN.mantlet)} || ${is(SKIN.bogie)}
    || ${is(SKIN.deck)} || ${is(SKIN.outrigger)} || ${is(SKIN.tray)} || ${is(SKIN.hood)} || ${is(SKIN.cheek)} || ${is(SKIN.sight)} || ${is(SKIN.turntable)} || ${is(SKIN.tube)} || ${is(SKIN.fuzer)} || ${is(SKIN.handwheel)}
    || ${is(SKIN.drumShell)} || ${is(SKIN.diskWheel)} || ${is(SKIN.ventHood)} || ${is(SKIN.socketBox)} || ${is(SKIN.yoke)} || ${is(SKIN.swivel)};
  float timber = boarded ? 1.0 : 0.0;
  // 細縫比像素還窄時淡掉
  float thinSeen = 1.0 - smoothstep(0.012, 0.05, px);
  float rough = roughnessFactor;
  float metal = 0.0;
  float bump = 0.0;
  float grit = 0.0;
  float oil = 0.0;
  // 塵土落在朝上的面與凹處，泥巴從地面往上濺
  float dust = up * (0.16 + 0.16 * mid.w + 0.12 * big.w) + 0.16 * tuck * (0.7 + 0.6 * mid.w);
  float used = uSkinMud[int(vSkinKind.y + 0.5)].y;
  float reach = uSkinMud[int(vSkinKind.y + 0.5)].x * (1.0 + 0.45 * used) * (0.72 + 0.5 * big.w + 0.35 * mid.w);
  float mud = (1.0 - smoothstep(0.25 * reach, max(reach, 0.05), at.y)) * (0.68 + 0.2 * tuck);
  float splash = smoothstep(0.3, 0.55, fine.w + 0.3 * mid.w) * (1.0 - smoothstep(0.5 * reach, 1.7 * reach, at.y)) * 0.55 * seen;
  mud = clamp(max(mud, splash) * (1.0 + 0.4 * fine.w), 0.0, 0.85);

  if (painted) {
    vec3 paint = uSkinPaint[int(vSkinKind.y + 0.5)];
    float white = smoothstep(0.35, 0.5, lum);
    used += uSkinMud[int(vSkinKind.y + 0.5)].w * (1.0 - white);
    // 車門：離門邊多遠（門裡是正的），窗戶那一截是平的框，沒有板縫
    vec4 door = uSkinDoor[int(vSkinKind.y + 0.5)];
    float sill = uSkinRim[int(vSkinKind.y + 0.5)].y;
    float lean = uSkinRim[int(vSkinKind.y + 0.5)].z * max(0.0, at.y - sill);
    door.x += lean;
    float onDoor = (${is(SKIN.planks)} || ${is(SKIN.cab)}) && W.x > (${is(SKIN.cab)} ? 0.3 : 0.5) && door.y > door.x ? 1.0 : 0.0;
    float inDoor = min(min(at.z - door.x, door.y - at.z), min(at.y - door.z, door.w - at.y));
    float smoothPart = onDoor * max(step(at.z, door.x), step(0.0, inDoor) * step(sill - 0.09, at.y));
    vec4 star = uSkinStar[int(vSkinKind.y + 0.5)], serial = uSkinSerial[int(vSkinKind.y + 0.5)];
    // 半徑是負的：黑底白邊的十字
    if (star.z < 0.0 && ${is(SKIN.cab)} && W.x > 0.5 && N.x * at.x > 0.0) {
      vec2 q = abs(at.zy - star.yx) / -star.z;
      float w = px / -star.z, arm = min(q.x, q.y), reach2 = 1.0 - smoothstep(1.0 - w, 1.0 + w, max(q.x, q.y));
      float worn2 = 0.9 - 0.5 * smoothstep(0.1, 0.6, mid.w + 0.6 * fine.w);
      col = mix(col, vec3(0.5, 0.49, 0.45), worn2 * reach2 * (1.0 - smoothstep(0.4 - w, 0.4 + w, arm)));
      col = mix(col, vec3(0.012), worn2 * reach2 * (1.0 - smoothstep(0.25 - w, 0.25 + w, arm)));
    }
    if (star.z > 0.0) {
      // 白漆的標誌，跟底下的漆一起磨損
      float mark = 0.0;
      if (W.x > 0.5 && N.x * at.x > 0.0) {
        float w = px / star.z;
        // 車斗裡面的零件也朝外，只漆在車身的板子上
        if (${is(SKIN.plate)} || ${is(SKIN.cab)} || ${is(SKIN.cast)} || ${is(SKIN.glacis)}) mark = 1.0 - smoothstep(-w, w, skinStar((at.zy - star.yx) / star.z));
        float unit = serial.z / 7.0;
        vec2 p = vec2(-sign(at.x) * (at.z - serial.y), at.y - serial.x) / max(unit, 1.0e-4);
        if (abs(p.x) < 21.0 && abs(p.y) < 8.0) {
          // 每個字連間隔六個點寬
          bool top = p.y > 0.0;
          float count = top ? 3.0 : 7.0;
          vec2 q = vec2(p.x + 3.0 * count - 0.5, top ? p.y - 1.0 : p.y + 8.0);
          float slot = floor(q.x / 6.0);
          if (slot >= 0.0 && slot < count) {
            int digit = int(mod(floor(serial.w / pow(10.0, 6.0 - slot) + 1.0e-3), 10.0));
            int g = top ? 10 + int(slot) : digit;
            vec2 u = vec2(q.x - 6.0 * slot, q.y);
            // 點與點之間內插再取一半的等值線：斜的筆畫連成一條，不是一格格的階梯
            vec2 low = floor(u - 0.5) + 0.5, t = u - low;
            float ink = mix(mix(skinGlyph(g, low), skinGlyph(g, low + vec2(1.0, 0.0)), t.x),
              mix(skinGlyph(g, low + vec2(0.0, 1.0)), skinGlyph(g, low + 1.0), t.x), t.y);
            float soft = clamp(px / unit, 0.08, 0.45);
            ink = smoothstep(0.45 - soft, 0.45 + soft, ink);
            mark = max(mark, mix(ink, 0.35, smoothstep(1.2, 3.0, px / unit)));
          }
        }
      } else if (${is(SKIN.nose)}) {
        // 車首圓弧罩正面的星：沿著弧面量高度
        if (N.z < -0.1) mark = 1.0 - smoothstep(-px / 0.17, px / 0.17, skinStar(vec2(at.x, (at.y - 0.93) * 1.15) / 0.17));
      } else if (N.y > 0.7) {
        float r = star.z * 1.3;
        vec2 c = vec2(at.x, star.w - at.z) / r;
        mark = 1.0 - smoothstep(-px / r, px / r, skinStar(c));
        if (uSkinMud[int(vSkinKind.y + 0.5)].z > 0.5) mark = max(mark, 1.0 - smoothstep(-px / r, px / r, abs(length(c) - 1.2) - 0.09));
      } else if (N.z < -0.7 && vSkinSize.x > 1.7 && vSkinSize.y < 0.4 && uSkinMud[int(vSkinKind.y + 0.5)].z > 0.5) {
        // 保險桿中間一顆小的
        mark = 1.0 - smoothstep(-px / 0.09, px / 0.09, skinStar((vSkinPart.xy - 0.5 * vSkinSize.xy) / 0.09));
      }
      col = mix(col, uSkinMark[int(vSkinKind.y + 0.5)], mark * (0.9 - 0.45 * smoothstep(0.1, 0.6, mid.w + 0.6 * fine.w)));
    }
    if (boarded) {
      // 橫釘的板子縫往上排，朝上的面與直釘的板子往旁邊排
      bool flatwise = N.y > 0.7;
      vec3 axis = flatwise ? vec3(1.0, 0.0, 0.0) : ${is(SKIN.boards)} ? vec3(0.0, 1.0, 0.0) : W.x > W.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec2 board = skinBoard(dot(vSkinPart, axis), dot(vSkinSize, axis), ${is(SKIN.boards)} ? 0.21 : 0.09);
      float seam = (1.0 - smoothstep(0.004, 0.006 + max(px, 0.005), abs(board.x))) * thinSeen * (1.0 - smoothPart);
      vec3 grainAt = at * mix(vec3(0.5), vec3(8.0), axis);
      float grain = texture(uDetail, vec3(W.x > W.z ? grainAt.zy : W.y > 0.5 ? grainAt.xz : grainAt.xy, ${G})).b * 2.0 - 1.0;
      col *= (0.88 + 0.24 * skinHash(vec2(board.y, floor(dot(vSkinSize, vec3(31.0)))))) * (1.0 + 0.16 * grain * thinSeen) * (1.0 - 0.72 * seam);
      skinSlope += axis * sign(board.x) * 0.5 * (1.0 - smoothstep(0.004, 0.016 + px, abs(board.x))) * thinSeen * (1.0 - smoothPart);
    }
    if (louver) {
      // 引擎蓋兩側一排直的散熱縫
      float slotU = (fract(vSkinPart.z / 0.055) - 0.5) * 0.055;
      float high = vSkinPart.y / vSkinSize.y, along = vSkinPart.z / vSkinSize.z;
      float low = ridge ? 0.12 : 0.42, tall = ridge ? 0.5 : 0.7;
      float row = side * step(0.5, W.x) * smoothstep(low, low + 0.02, high) * (1.0 - smoothstep(tall, tall + 0.02, high))
        * smoothstep(0.16, 0.17, along) * (1.0 - smoothstep(0.83, 0.84, along)) * thinSeen;
      col *= 1.0 - 0.75 * row * (1.0 - smoothstep(0.006, 0.01 + px, abs(slotU + 0.008)));
      skinSlope.z += row * 0.45 * smoothstep(0.0, 0.02, slotU);
      if (ridge) {
        // 蓋子中間一道脊，兩側與側板交接的蓋縫
        float seam = max(1.0 - smoothstep(0.003, 0.007 + px, abs(at.x)), W.x > 0.5 ? 1.0 - smoothstep(0.003, 0.007 + px, abs(at.y - 1.0 - 0.43 - 0.045 * along)) : 0.0);
        col *= 1.0 - 0.55 * seam * thinSeen;
      }
    }
    // 順著車身往下的水痕：同一個高度讀不同欄
    float across = W.x > W.z ? at.z : at.x;
    float run = texture(uDetail, vec3(across / 1.1 + shift.x, at.y / 11.0 + shift.y, ${G}), 0.5).b * 2.0 - 1.0;
    // 冬季的白漆是刷上去的水性漆：稜邊與常摸到的地方先磨掉，露出底漆
    float trod = clamp(2.0 * used - 2.0, 0.0, 1.0) * (0.34 * wear - 0.05);
    float worn = white * smoothstep(0.2, 0.52, trod + 0.3 * edge + 0.3 * mid.w + 0.32 * fine.w + 0.24 * big.w + 0.22 * run * side);
    col = mix(col, paint * 1.05, worn * 0.8);
    // 用得特別舊的：褪色一塊一塊的，看得出深淺
    float heavy = clamp(2.0 * used - 2.0, 0.0, 1.0);
    float sunned = heavy * (1.0 - white) * smoothstep(-0.25, 0.3, big.w + 0.5 * mid.w) * (0.55 + 0.45 * up);
    float bleach = clamp(0.12 + 0.2 * big.w + 0.12 * up, 0.0, 0.4) * (1.0 - 0.6 * white) + 0.35 * sunned;
    col *= 1.0 + 0.45 * sunned;
    col *= 1.0 + 0.2 * big.w + 0.12 * mid.w + 0.05 * fine.w;
    // 曬淡的漆往偏黃的灰走：映著藍天，純灰看起來是藍的
    col = mix(col, vec3(1.36, 1.24, 0.98) * dot(col, vec3(0.2126, 0.7152, 0.0722)), bleach);
    // 斷斷續續的才像水痕，整面都是會變成木紋
    float drip = smoothstep(0.2, 0.75, run) * side * smoothstep(-0.15, 0.45, mid.w + 0.5 * big.w);
    col *= 1.0 - drip * mix(0.3, 0.2, white) * (1.0 + 0.5 * used);
    // 鏽從掉漆的地方滲出來，順著水痕往下流
    float rust = smoothstep(0.42, 0.8, 0.34 * edge + 0.3 * wear + 0.42 * mid.w + 0.3 * big.w + 0.3 * fine.w + 0.3 * run * side + 0.13 * used);
    col = mix(col, vec3(0.135, 0.062, 0.028) * (1.0 + 0.5 * fine.w), rust * 0.62 * (1.0 - 0.85 * timber) * (1.0 - 0.7 * heavy * white));
    // 掉漆：稜邊上一點一點的深色，邊緣一圈磨亮
    float bare = 0.55 * edge + 0.36 * wear + 0.55 * fine.w + 0.25 * mid.w + used * (0.1 + 0.2 * edge + 0.16 * big.w);
    if (used > 0.0) {
      // 樹枝與瓦礫刮出來的長痕：沿車身走，斷斷續續
      vec2 rake = W.y > 0.5 ? vec2(at.z / 2.6, at.x * 2.3) : vec2(across / 2.6, at.y * 2.3 + across * 0.12);
      float scrape = texture(uDetail, vec3(rake + shift.yz, ${S}), 0.0).b * 2.0 - 1.0;
      scrape = smoothstep(0.42, 0.62, scrape + 0.35 * mid.w) * smoothstep(-0.1, 0.35, big.w + 0.5 * mid.w + 0.3 * edge) * seen;
      bare += 0.4 * used * scrape;
      col = mix(col, col * 1.25 + 0.01, 0.5 * used * scrape);
      // 整片舊污：手印、油漬、乾掉的泥水
      col *= 1.0 - 0.3 * used * smoothstep(-0.05, 0.55, mid.w * 0.8 + big.w * 0.7 + 0.35 * fine.w);
      // 超過 1 的部分：漏油，集中在登記的髒污與凹處附近，近黑色。平面上一攤攤加濺開的點，側面是往下流的油痕
      float near = clamp(1.5 * here.b + 0.7 * tuck + 0.35 * wear, 0.0, 1.0);
      float pool = smoothstep(0.3, 0.85, near + 0.75 * mid.w + 0.5 * big.w + 0.22 * fine.w);
      float speck = smoothstep(0.36, 0.56, fine.w + 0.35 * mid.w) * smoothstep(0.05, 0.5, near + 0.4 * big.w);
      float leak = smoothstep(0.15, 0.6, run) * smoothstep(-0.05, 0.45, 0.6 * near + mid.w + 0.6 * big.w);
      oil = heavy * (1.0 - white) * clamp(max(max(pool * mix(0.45, 1.0, up), speck * 0.7), leak * side * 0.8), 0.0, 1.0);
      col = mix(col, vec3(0.019, 0.016, 0.011), 0.85 * oil);
      dust *= 1.0 - 0.85 * oil;
    }
    bool lump = (${is(SKIN.paint)} || ${is(SKIN.cast)} || ${is(SKIN.manhole)} || ${is(SKIN.visor)}) && used >= 1.0
      && max(vSkinSize.x, max(vSkinSize.y, vSkinSize.z)) < 1.25 && min(vSkinSize.x, min(vSkinSize.y, vSkinSize.z)) > 0.05 && at.y - vSkinPart.y > 0.5;
    if (lump) {
      // 貼在車身上的小凸塊：下緣積一道髒，上緣磨淡。角度正的時候只靠這兩道才看得出它是凸的
      float low = vSkinPart.y / vSkinSize.y;
      float grimy = 1.0 - smoothstep(0.05, 0.34, low + 0.2 * mid.w + 0.14 * fine.w);
      col = mix(col, col * 1.45 + 0.012, 0.6 * (1.0 - white));
      col = mix(col, vec3(0.03, 0.025, 0.018), 0.72 * grimy);
      col = mix(col, col * 1.5 + 0.02, 0.6 * smoothstep(0.8, 0.96, low + 0.08 * fine.w) * (1.0 - 0.7 * white));
      dust *= 1.0 - 0.7 * grimy;
    }
    // 平的頂面沒有往下流的方向
    vec3 slope = vec3(0.0, -1.0, 0.0) + N * N.y;
    float steep = length(slope);
    if (used >= 1.0 && here.b > 0.02 && seen > 0.0 && steep > 0.2) {
      // 凸塊底下的車身：貼著下緣一道髒，再往下拖一段長短不一的痕跡。體積圖的 b 先擋掉離凸塊遠的像素，
      // 剩下的再用影響半徑擋一次，只有真的貼著的那一兩條才算距離
      slope /= steep;
      float streak = 0.07 + 0.2 * smoothstep(-0.25, 0.45, run + 0.5 * fine.w);
      float under = 0.0;
      for (int i = 0; i < ${SKIN_LUMPS}; i++) {
        vec4 a = texelFetch(uSkinLumps, ivec2(i * 2, int(vSkinKind.y + 0.5)), 0);
        if (a.w <= 0.0) break;
        vec3 d = at - a.xyz;
        if (dot(d, d) > a.w * a.w) continue;
        vec3 b = texelFetch(uSkinLumps, ivec2(i * 2 + 1, int(vSkinKind.y + 0.5)), 0).xyz;
        d -= b * clamp(dot(d, b) / max(dot(b, b), 1.0e-6), -1.0, 1.0);
        float off = dot(d, N);
        d -= N * off;
        float down = dot(d, slope);
        float wall = smoothstep(-0.03, 0.0, down) * (1.0 - smoothstep(0.025, streak, down)) * (1.0 - smoothstep(0.02, 0.05, length(d - slope * down)));
        under = max(under, wall * (1.0 - smoothstep(0.08, 0.14, abs(off))));
      }
      under *= smoothstep(0.2, 0.4, steep) * seen;
      col = mix(col, vec3(0.02, 0.017, 0.013), 0.9 * under);
      dust *= 1.0 - 0.9 * under;
    }
    // 白漆底下露出來的是綠漆，不是鏽
    bare -= 0.3 * heavy * white;
    float chip = smoothstep(0.64, 0.84, bare) * seen;
    // 踩踏的地方整片變髒變薄；掉漆的周圍有一圈鏽色
    col = mix(col, col * vec3(0.7, 0.64, 0.57), wear * smoothstep(-0.5, 0.5, mid.w + 0.6 * fine.w) * 0.75);
    // 木板掉了漆露出曬灰的木頭，不生鏽
    col = mix(col, mix(vec3(0.15, 0.072, 0.034), vec3(0.17, 0.132, 0.088), timber), smoothstep(0.36, 0.72, bare) * 0.6 * (1.0 - 0.8 * heavy * white));
    col = mix(col, col * 1.22 + 0.006, 0.6 * edge * seen * (1.0 - white));
    // 常踩常摸的地方磨到發亮的鋼，其他地方是暗的鏽底
    col = mix(col, mix(vec3(0.06, 0.044, 0.034), vec3(0.14, 0.13, 0.117), max(wear, timber)), chip * 0.75);
    metal = (0.35 + 0.35 * wear) * chip * (1.0 - timber);
    rough = 0.72 - 0.12 * big.w - 0.08 * mid.w + 0.1 * white - (0.16 + 0.16 * wear) * chip + 0.1 * drip + 0.15 * rust;
    bump = 0.05;
    if (${is(SKIN.plate)}) {
      // 裝甲板四邊一排圓頭螺栓，只在大面上
      vec2 on = vSkinSize.x < vSkinSize.z ? vSkinPart.zy : vSkinPart.xy, size = vSkinSize.x < vSkinSize.z ? vSkinSize.zy : vSkinSize.xy;
      float broad = step(0.5, vSkinSize.x < vSkinSize.z ? W.x : W.z);
      vec2 inset = min(on, size - on) - 0.045;
      vec2 pitch = size - 0.09;
      pitch /= max(vec2(1.0), floor(pitch / 0.17 + 0.5));
      vec2 near = (fract((on - 0.045) / pitch + 0.5) - 0.5) * pitch;
      vec2 off = abs(inset.x) < abs(inset.y) ? vec2(inset.x, near.y) : vec2(near.x, inset.y);
      float d = length(off);
      float shown = broad * thinSeen * (1.0 - smoothstep(0.008, 0.03, px));
      col *= 1.0 - 0.45 * shown * (1.0 - smoothstep(0.015, 0.024 + px, d));
      col = mix(col, col * 2.0 + 0.012, shown * (1.0 - smoothstep(0.009, 0.012 + px, d)));
    }
    if (${is(SKIN.bonnet)}) {
      // 蓋板左右各一片、每片再對折：中線與兩道折縫，折縫上前後各一個鉸鏈。側面下緣一道縫、兩個扣子
      vec3 p = vec3(at.x, vSkinPart.y, vSkinPart.z);
      float back = clamp((p.z - 0.24) / (vSkinSize.z - 0.24), 0.0, 1.0);
      float broad = 0.5 * vSkinSize.x * mix(0.625, 1.0, back);
      float fade = 1.0 - smoothstep(0.008, 0.03, px);
      float line = 0.0, screw = 1.0, metalwork = 1.0;
      vec3 hinge = vec3(1.0);
      if (N.y > 0.6) {
        float fold = abs(p.x) - 0.45 * broad;
        line = max(1.0 - smoothstep(0.002, 0.006 + px, abs(p.x)), 1.0 - smoothstep(0.002, 0.006 + px, abs(fold)));
        float pace = (fract(p.z / 0.14) - 0.5) * 0.14;
        screw = min(length(vec2(abs(p.x) - broad + 0.035, pace)), length(vec2(abs(fold) - 0.035, pace)));
        screw = min(screw, length(vec2((fract(p.x / 0.16) - 0.5) * 0.16, p.z - 0.29)));
        // 鉸鏈：前後三排，橫跨折縫、凸出板面的深色鐵件。中間一根軸，兩頭各一顆螺絲，後方落一道影子
        float row = back < 0.3 ? 0.13 : back < 0.66 ? 0.47 : 0.84;
        float along = (back - row) * (vSkinSize.z - 0.24);
        hinge = vec3(fold, along, max(abs(fold) - 0.082, abs(along) - 0.03));
      } else if (W.x > 0.5) {
        float low = p.y - 0.36;
        line = 1.0 - smoothstep(0.002, 0.006 + px, abs(low));
        float pace = (fract(p.z / 0.17) - 0.5) * 0.17;
        float top = mix(0.58, vSkinSize.y, back);
        screw = min(length(vec2(top - 0.04 - p.y, pace)), length(vec2(p.z - 0.3, (fract(p.y / 0.13) - 0.5) * 0.13)));
        metalwork = max(min(abs(p.z - 0.45), abs(p.z - 1.28)) - 0.017, abs(low) - 0.06);
      } else if (N.z < -0.4) {
        // 百葉後面的水箱：黑的，隱約一條條直的散熱片
        float open = smoothstep(0.0, 0.01 + px, min(0.41 - abs(p.x), min(p.y - 0.04, 0.5 - p.y)));
        float fin = smoothstep(0.25, 0.4, abs(fract(p.x / 0.024) - 0.5)) * (1.0 - smoothstep(0.006, 0.014, px));
        col = mix(col, vec3(0.012) * (1.0 + 1.6 * fin), open);
        screw = length(vec2((fract(p.x / 0.2) - 0.5) * 0.2, p.y - 0.545));
      }
      col *= 1.0 - 0.6 * line * thinSeen;
      col *= 1.0 - 0.45 * fade * (1.0 - smoothstep(0.012, 0.02 + px, screw));
      col = mix(col, col * 1.9 + 0.012, fade * (1.0 - smoothstep(0.007, 0.01 + px, screw)));
      col *= 1.0 - 0.75 * thinSeen * (1.0 - smoothstep(0.0, 0.016 + px, metalwork));
      float iron = thinSeen * (1.0 - smoothstep(-0.002, 0.001 + px, metalwork));
      col = mix(col, uSkinPaint[int(vSkinKind.y + 0.5)] * (0.6 + 0.3 * fine.w), iron);
      col = mix(col, vec3(0.13, 0.12, 0.1), 0.6 * iron * smoothstep(-0.006, -0.002, metalwork));
      float shadow = max(abs(hinge.x - 0.008) - 0.088, abs(hinge.y - 0.016) - 0.034);
      col *= 1.0 - 0.8 * thinSeen * (1.0 - smoothstep(-0.004, 0.012 + px, shadow));
      float raised = thinSeen * (1.0 - smoothstep(-0.001, 0.001 + px, hinge.z));
      float pin = 1.0 - smoothstep(0.006, 0.01 + px, abs(hinge.y));
      float bolt = 1.0 - smoothstep(0.007, 0.01 + px, length(vec2(abs(hinge.x) - 0.06, abs(hinge.y) - 0.018)));
      vec3 strap = vec3(0.035, 0.034, 0.029) * (1.0 + 0.4 * fine.w);
      strap = mix(strap, vec3(0.1, 0.095, 0.083), max(0.45 * pin, 0.6 * bolt));
      // 迎光的前緣磨亮
      strap = mix(strap, vec3(0.13, 0.122, 0.105), 0.5 * smoothstep(-0.009, -0.003, hinge.z) * step(hinge.y, 0.0));
      col = mix(col, strap, raised);
      dust *= 1.0 - 0.85 * raised;
      skinSlope.z += raised * clamp(hinge.y / 0.01, -1.0, 1.0) * 0.5 * pin;
    }
    if (${is(SKIN.can)}) {
      // 汽油桶：兩個大面壓出方框與叉，中間一條帆布綁帶
      vec2 c = (vSkinPart.zy / vSkinSize.zy - 0.5) * 2.0;
      float broad = step(0.5, W.x) * thinSeen;
      float w = px * 5.0;
      float box = max(abs(c.x), abs(c.y));
      float cross = (1.0 - smoothstep(0.05, 0.08 + w, abs(abs(c.x) - abs(c.y)))) * step(box, 0.68);
      float press = max(cross, 1.0 - smoothstep(0.04, 0.07 + w, abs(box - 0.7)));
      col *= 1.0 - 0.45 * broad * press;
      float strap = 1.0 - smoothstep(0.02, 0.022 + px, abs(vSkinPart.y - 0.5 * vSkinSize.y));
      col = mix(col, vec3(0.115, 0.098, 0.06) * (1.0 + 0.3 * fine.w), strap * step(W.y, 0.5));
    }
    if (${is(SKIN.ammo)}) {
      // 圓頂彈箱：前後兩面的圓凸緣與一圈壓筋，側面的蓋縫與扣子
      vec2 c = vec2(vSkinPart.x - 0.5 * vSkinSize.x, vSkinPart.y - vSkinSize.y + 0.5 * vSkinSize.x);
      float r = length(c) / (0.5 * vSkinSize.x), w = px / (0.5 * vSkinSize.x);
      float facing = step(0.5, W.z) * thinSeen;
      float ring = max(1.0 - smoothstep(0.03, 0.06 + w, abs(r - 0.52)), 0.7 * (1.0 - smoothstep(0.03, 0.05 + w, abs(r - 0.84))) * step(0.0, c.y));
      ring = max(ring, 1.0 - smoothstep(0.1, 0.14 + w, r));
      col *= 1.0 - 0.5 * facing * ring;
      float lid = 1.0 - smoothstep(0.003, 0.006 + px, abs(vSkinPart.y - 0.42 * vSkinSize.y));
      col *= 1.0 - 0.6 * lid * thinSeen * step(W.y, 0.5);
      vec2 clip = abs(vec2(vSkinPart.z - 0.5 * vSkinSize.z, vSkinPart.y - 0.42 * vSkinSize.y)) - vec2(0.018, 0.035);
      col = mix(col, vec3(0.12, 0.115, 0.1), 0.7 * step(0.5, W.x) * thinSeen * (1.0 - smoothstep(0.0, 0.003 + px, max(clip.x, clip.y))));
    }
    if (${is(SKIN.cast)}) {
      // 鑄鋼的表面坑坑疤疤，合模線沒磨平
      bump = 0.22;
      col *= 1.0 + 0.12 * fine.w + 0.1 * mid.w;
      // 砲盾是一顆橫躺的膠囊：量到它的距離。中間一段跟著砲上下擺，與兩側固定的圓頰之間各一道弧形縫
      float shell = length(vec3(max(abs(at.x) - 0.27, 0.0), at.y - 2.07, at.z + 0.83)) - 0.27;
      if (vSkinSize.z > 1.5 && N.z < -0.3) {
        // 砲塔正面繞著砲盾的一圈焊邊
        col *= 1.0 + 0.3 * thinSeen * smoothstep(0.014, 0.02, shell) * (1.0 - smoothstep(0.036, 0.042 + px, shell));
        col *= 1.0 - 0.75 * thinSeen * (1.0 - smoothstep(0.01, 0.018 + px, shell));
        col *= 1.0 - 0.4 * thinSeen * (1.0 - smoothstep(0.003, 0.008 + px, abs(shell - 0.044)));
      } else if (vSkinSize.x > 1.0 && vSkinSize.z < 0.7) {
        float seam = abs(at.x) - 0.33;
        col *= 1.0 + 0.35 * thinSeen * smoothstep(0.008, 0.014, seam) * (1.0 - smoothstep(0.024, 0.032 + px, seam));
        col = mix(col, vec3(0.008), 0.9 * thinSeen * (1.0 - smoothstep(0.007, 0.01 + px, abs(seam))));
        // 瞄準鏡與同軸機槍的孔
        float hole = min(length(at.xy - vec2(0.28, 2.14)) - 0.016, length(at.xy - vec2(0.28, 2.04)) - 0.022);
        col = mix(col, vec3(0.006), thinSeen * step(at.z, -0.83) * (1.0 - smoothstep(0.0, 0.004 + px, hole)));
      } else if (vSkinSize.x < 0.6 && vSkinSize.z > 0.42 && W.x > 0.5) {
        // 砲座盒側面四顆大螺栓
        float nut = length(vec2(abs(at.z + 1.17) - 0.1, abs(at.y - 2.03) - 0.075));
        col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.02, 0.03 + px, nut));
        col = mix(col, vec3(0.15, 0.14, 0.115), 0.65 * thinSeen * (1.0 - smoothstep(0.014, 0.017 + px, nut)));
      }
      if (vSkinSize.z > 1.5 && W.x > 0.5) {
        // 砲塔側面：上面一道觀察縫、底下的手槍孔塞子
        vec2 slit = abs(at.zy - vec2(-0.02, 2.26)) - vec2(0.075, 0.011);
        float frame = max(slit.x, slit.y);
        col *= 1.0 - 0.35 * thinSeen * (1.0 - smoothstep(0.02, 0.026 + px, frame));
        col = mix(col, vec3(0.008), thinSeen * (1.0 - smoothstep(0.0, 0.003 + px, frame)));
        float plug = length(at.zy - vec2(-0.02, 2.08));
        col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.004, 0.01 + px, abs(plug - 0.05)));
        col *= 1.0 - 0.4 * thinSeen * (1.0 - smoothstep(0.01, 0.016 + px, plug));
      }
    }
    if (${is(SKIN.fuelTank)}) {
      // 橫放的油桶：兩條固定的鐵帶，兩端一圈捲邊與一個加油蓋
      float strap = min(abs(vSkinPart.z - 0.24 * vSkinSize.z), abs(vSkinPart.z - 0.76 * vSkinSize.z));
      float round = 1.0 - step(0.5, W.z);
      col *= 1.0 - 0.6 * round * thinSeen * (1.0 - smoothstep(0.022, 0.034 + px, strap));
      col = mix(col, vec3(0.075, 0.066, 0.052) * (1.0 + 0.4 * fine.w), round * thinSeen * (1.0 - smoothstep(0.018, 0.021 + px, strap)));
      col *= 1.0 - 0.45 * round * thinSeen * (1.0 - smoothstep(0.003, 0.008 + px, abs(min(vSkinPart.z, vSkinSize.z - vSkinPart.z) - 0.03)));
      vec2 c = vSkinPart.xy - 0.5 * vSkinSize.xy;
      float r = length(c), cap = length(c - vec2(0.0, 0.07));
      float lip = max(1.0 - smoothstep(0.004, 0.01 + px, abs(r - 0.165)), 1.0 - smoothstep(0.004, 0.01 + px, abs(cap - 0.042)));
      col *= 1.0 - 0.6 * (1.0 - round) * thinSeen * lip;
    }
    if (${is(SKIN.vents)} && N.y > 0.2 && abs(vSkinPart.x - 0.5 * vSkinSize.x) > 0.27 * vSkinSize.x) {
      // 進氣百葉：順著車身的長鋼片，縫裡是黑的
      float inset = min(vSkinPart.z, vSkinSize.z - vSkinPart.z) - 0.09;
      float outward = abs(vSkinPart.x - 0.5 * vSkinSize.x) - 0.3 * vSkinSize.x;
      float field2 = step(0.0, inset) * step(0.0, outward) * step(outward, 0.165 * vSkinSize.x);
      float blade = fract(outward / 0.052);
      float rib = 1.0 - smoothstep(0.012, 0.016 + px, abs(fract(vSkinPart.z / 0.34) - 0.5) * 0.34);
      col *= 1.0 - 0.88 * field2 * thinSeen * smoothstep(0.42, 0.6, blade) * (1.0 - rib);
      col *= 1.0 + 0.25 * field2 * thinSeen * (1.0 - smoothstep(0.08, 0.2, blade));
    }
    if (${is(SKIN.hatch)} && N.y > 0.7) {
      // 艙蓋：外緣一圈磨亮、裡面一道壓筋、後面的鉸鏈與前面的把手
      vec2 c = (vSkinPart.xz - 0.5 * vSkinSize.xz) / (0.5 * vSkinSize.xz);
      float r = length(c), w = px / 0.26;
      col = mix(col, vec3(0.17, 0.16, 0.135), 0.55 * thinSeen * smoothstep(0.9, 0.95, r) * smoothstep(-0.3, 0.3, fine.w + 0.4 * mid.w));
      col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.012, 0.035 + w, abs(r - 0.78)));
      vec2 hinge = abs(vec2(abs(c.x) - 0.3, c.y - 0.82)) - vec2(0.12, 0.13);
      vec2 grip = abs(c - vec2(0.0, -0.35)) - vec2(0.26, 0.035);
      float raised = min(max(hinge.x, hinge.y), max(grip.x, grip.y));
      col *= 1.0 - 0.75 * thinSeen * (1.0 - smoothstep(0.02, 0.07 + w, raised));
      col = mix(col, vec3(0.15, 0.14, 0.115) * (1.0 + 0.4 * fine.w), 0.75 * thinSeen * (1.0 - smoothstep(0.0, 0.02 + w, raised)));
    }
    if (${is(SKIN.cupola)} && side > 0.5) {
      // 指揮塔：一圈五個觀察窗，每個一塊凸起的護框加一道黑縫；上下各一道環縫
      vec2 c = vSkinPart.xz - 0.5 * vSkinSize.xz;
      float turn = (fract(atan(c.x, -c.y) / 6.2831853 * 5.0 + 0.5) - 0.5) * 1.2566371 * 0.5 * vSkinSize.x;
      vec2 win = abs(vec2(turn, vSkinPart.y - 0.52 * vSkinSize.y));
      float frame = max(win.x - 0.1, win.y - 0.05), slit = max(win.x - 0.07, win.y - 0.012);
      col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.003, 0.01 + px, abs(frame)));
      col = mix(col, vec3(0.008), thinSeen * (1.0 - smoothstep(0.0, 0.003 + px, slit)));
      col *= 1.0 - 0.5 * thinSeen * (1.0 - smoothstep(0.003, 0.008 + px, min(abs(vSkinPart.y - 0.22 * vSkinSize.y), abs(vSkinPart.y - 0.84 * vSkinSize.y))));
    }
    if (${is(SKIN.shield)} && W.z > 0.5) {
      // 防盾：靠砲身的一側兩排鉚釘，其餘沿邊一排；左邊那片靠砲身處一個方形瞄準窗
      vec2 on = vSkinPart.xy, size = vSkinSize.xy;
      float fromGun = abs(at.x) - 0.14;
      vec2 rivet = vec2(min(abs(fromGun - 0.04), abs(fromGun - 0.1)), (fract(at.y / 0.075) - 0.5) * 0.075);
      vec2 rim2 = vec2((fract(at.x / 0.16) - 0.5) * 0.16, min(on.y, size.y - on.y) - 0.035);
      float d = min(size.x > 0.4 ? length(rivet) : 1.0, length(rim2));
      col *= 1.0 - 0.45 * thinSeen * (1.0 - smoothstep(0.008, 0.015 + px, d));
      col = mix(col, col * 1.7 + 0.01, thinSeen * (1.0 - smoothstep(0.005, 0.008 + px, d)));
      vec2 win = abs(at.xy - vec2(-0.37, 1.2)) - vec2(0.07, 0.06);
      float frame = max(win.x, win.y);
      col *= 1.0 - 0.55 * thinSeen * (1.0 - smoothstep(0.004, 0.012 + px, abs(frame - 0.018)));
      col = mix(col, vec3(0.01), smoothstep(px, -px, frame));
    }
    if (${is(SKIN.brake)}) {
      // 砲口制退器：左右各兩個方孔，正面是砲膛
      float along = vSkinPart.z / vSkinSize.z;
      vec2 port = abs(vec2((abs(along - 0.46) - 0.2) * vSkinSize.z, vSkinPart.y - 0.5 * vSkinSize.y)) - vec2(0.05, 0.036);
      float hole = max(port.x, port.y);
      if (N.z < -0.7) hole = length(vSkinPart.xy - 0.5 * vSkinSize.xy) - 0.042;
      else if (W.x < 0.5 || N.z > 0.7) hole = 1.0;
      col = mix(col, col * 1.5 + 0.02, 0.6 * thinSeen * (1.0 - smoothstep(0.004, 0.009 + px, abs(hole))));
      col = mix(col, vec3(0.006), 1.0 - smoothstep(-0.004 - px, 0.002, hole));
    }
    if (${is(SKIN.breech)}) {
      // 砲尾：後面是磨亮的砲閂與藥室口，上下兩道滑槽
      vec2 c = vSkinPart.xy - 0.5 * vSkinSize.xy;
      if (N.z > 0.7) {
        float block = abs(c.x) - 0.06;
        col = mix(col, vec3(0.2, 0.19, 0.17) * (1.0 + 0.3 * fine.w), 0.75 * thinSeen * (1.0 - smoothstep(-0.004, 0.0 + px, block)));
        col *= 1.0 - 0.75 * thinSeen * (1.0 - smoothstep(0.002, 0.006 + px, min(abs(block), abs(length(c) - 0.05))));
      } else {
        col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.002, 0.007 + px, min(abs(vSkinPart.z - 0.42 * vSkinSize.z), abs(vSkinPart.z - 0.8 * vSkinSize.z))));
      }
    }
    if (${is(SKIN.glacis)}) {
      // 暗線、凸起的鐵件（漆同色，外圍一圈影子）、黑洞，都是離邊緣多遠
      float line = 1.0, raised = 1.0, hole = 1.0;
      vec3 iron = col * 1.35 + 0.012;
      if (N.z < -0.4) {
        // 前斜板：頭燈的護架、砲管行軍固定架、兩個吊環。v 是沿著斜面量的
        vec2 q = vec2(abs(at.x), (at.y - 1.16) * 1.41);
        raised = abs(length((q - vec2(0.975, 0.62)) * vec2(1.0, 0.8)) - 0.15) - 0.012;
        raised = min(raised, max(abs(q.x - 0.13 + 0.16 * (q.y - 0.3)) - 0.016, abs(q.y - 0.42) - 0.2));
        raised = min(raised, max(q.x - 0.17, abs(q.y - 0.2) - 0.024));
        raised = min(raised, max(q.x - 0.12, abs(q.y - 0.62) - 0.03));
        raised = min(raised, abs(length(q - vec2(0.7, 0.86)) - 0.045) - 0.012);
        // 下緣與車首罩交接的一排螺栓
        line = min(abs(q.y - 0.075), 1.0);
        raised = min(raised, length(vec2((fract(at.x / 0.11) - 0.5) * 0.11, q.y - 0.035)) - 0.014);
      } else if (N.y > 0.7) {
        float x = abs(at.x), z = at.z;
        if (z > 0.96) {
          // 引擎室：左右兩扇柵門，縱向的鐵條隔著橫樑；門縫與四個鉸鏈
          vec2 gate = vec2(x - 0.29, z - 1.83);
          float inside = max(abs(gate.x) - 0.23, abs(gate.y) - 0.62);
          float slat = abs(fract(x / 0.042) - 0.5) * 0.042, beam = abs(fract((z - 1.21) / 0.31 + 0.5) - 0.5) * 0.31;
          float open = (1.0 - smoothstep(-px, px, inside)) * smoothstep(0.018, 0.022 + px, beam);
          col *= 1.0 - 0.9 * open * mix(0.5, smoothstep(0.007, 0.01 + px, slat), 1.0 - smoothstep(0.012, 0.03, px));
          line = min(abs(max(abs(gate.x) - 0.27, abs(gate.y) - 0.68)), max(x, abs(gate.y) - 0.68));
          raised = max(abs(x - 0.57) - 0.035, abs(abs(gate.y) - 0.45) - 0.045);
          // 右邊綁著鏟子與斧頭，左邊一條撬棍和一條鋼索
          float shaft = 1.0, head = 1.0;
          if (at.x > 0.0) {
            shaft = min(max(abs(x - 0.72) - 0.017, abs(z - 1.75) - 0.42), max(abs(x - 0.85) - 0.015, abs(z - 1.9) - 0.36));
            head = min(max(abs(x - 0.72) - 0.075, abs(z - 1.24) - 0.11), max(abs(x - 0.87) - 0.075, abs(z - 1.56) - 0.04));
          } else {
            head = max(abs(x - 0.7) - 0.014, abs(z - 1.85) - 0.55);
            float rope = min(abs(x - 0.86) - 0.016, 1.0);
            head = min(head, max(rope, abs(z - 1.85) - 0.68));
          }
          float tool = min(shaft, head);
          col *= 1.0 - 0.65 * thinSeen * (1.0 - smoothstep(0.0, 0.022 + px, tool));
          col = mix(col, vec3(0.17, 0.115, 0.06) * (1.0 + 0.3 * fine.w), thinSeen * (1.0 - smoothstep(-0.002, 0.001 + px, shaft)));
          col = mix(col, vec3(0.075, 0.07, 0.063) * (1.0 + 0.4 * fine.w), thinSeen * (1.0 - smoothstep(-0.002, 0.001 + px, head)));
        } else {
          line = z < -0.95 ? abs(at.x) : 1.0;
        }
      } else if (W.x > 0.5) {
        // 側面下緣一排裝裙板的螺絲孔；前後鋼板交接的焊縫
        hole = length(vec2((fract(at.z / 0.17) - 0.5) * 0.17, at.y - 1.165)) - 0.009;
        line = abs(at.z + 1.02 + 0.15 * (at.y - 1.5));
      } else if (N.z > 0.4) {
        // 車尾：左右尾燈與護罩，中間兩片檢修蓋的縫，兩側拖鉤
        vec2 q = vec2(abs(at.x), at.y);
        raised = min(length(q - vec2(1.0, 1.42)) - 0.05, max(abs(q.x - 0.5) - 0.05, abs(q.y - 1.27) - 0.04));
        if (length(q - vec2(1.0, 1.42)) < 0.03) iron = vec3(0.16, 0.018, 0.012);
        line = abs(max(q.x - 0.36, abs(q.y - 1.36) - 0.12));
      }
      col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.003, 0.008 + px, line));
      col *= 1.0 - 0.65 * thinSeen * (1.0 - smoothstep(0.0, 0.02 + px, raised));
      col = mix(col, iron, thinSeen * (1.0 - smoothstep(-0.002, 0.001 + px, raised)));
      col = mix(col, vec3(0.008), thinSeen * (1.0 - smoothstep(0.0, 0.004 + px, hole)));
    }
    if (${is(SKIN.nose)} && at.z < -2.3) {
      // 車首的鑄鋼圓弧罩：上緣一道凸緣與一排螺栓，下面兩個拖鉤座
      bump = 0.16;
      float v = max(0.0, 1.2 - at.y), along = (fract(at.x / 0.1) - 0.5) * 0.1;
      float bolt = min(length(vec2(along, at.z + 2.52)), length(vec2(along, (at.y - 0.55) * 1.4)));
      float flange = min(abs(at.z + 2.58) + step(at.y, 1.1), abs(at.y - 0.6));
      vec2 lug = abs(vec2(abs(at.x) - 0.56, at.y - 0.74)) - vec2(0.05, 0.065);
      float hook = max(lug.x, lug.y);
      col *= 1.0 - 0.55 * thinSeen * (1.0 - smoothstep(0.003, 0.009 + px, flange));
      col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.012, 0.024 + px, bolt));
      col = mix(col, col * 2.0 + 0.012, thinSeen * (1.0 - smoothstep(0.01, 0.014 + px, bolt)));
      col *= 1.0 - 0.65 * thinSeen * (1.0 - smoothstep(0.0, 0.03 + px, hook)) * smoothstep(0.1, 0.2, v);
      col = mix(col, col * 1.6 + 0.02, thinSeen * (1.0 - smoothstep(-0.003, 0.001 + px, hook)));
      col = mix(col, vec3(0.01), thinSeen * (1.0 - smoothstep(0.018, 0.022 + px, length(vec2(abs(at.x) - 0.56, at.y - 0.74)))));
    }
    if (${is(SKIN.turret)}) {
      // 鑄造的砲塔：粗面，座圈上方一道合模線，兩側與後方的吊環，右前方的瞄準鏡蓋
      bump = 0.24;
      col *= 1.0 + 0.12 * fine.w + 0.1 * mid.w;
      float seam = side * (1.0 - smoothstep(0.004, 0.012 + px, abs(at.y - 2.2 - 0.02 * big.w)));
      col *= 1.0 - 0.3 * seam * thinSeen;
      float eye = 1.0;
      if (W.x > 0.5) eye = abs(length(at.zy - vec2(-0.3, 2.42)) - 0.05) - 0.012;
      else if (N.z > 0.5) eye = abs(length(vec2(abs(at.x) - 0.36, at.y - 2.42)) - 0.05) - 0.012;
      else if (N.y > 0.7) eye = max(abs(at.x - 0.42) - 0.075, abs(at.z + 0.42) - 0.06);
      col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.0, 0.018 + px, eye));
      col = mix(col, col * 1.7 + 0.015, thinSeen * (1.0 - smoothstep(-0.002, 0.001 + px, eye)));
      if (N.z < -0.3) {
        // 砲盾外圍的框
        vec2 q = abs(vec2(at.x, at.y - 2.27)) - vec2(0.49, 0.27);
        float frame = max(q.x, q.y);
        col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.004, 0.016 + px, abs(frame - 0.012)));
      }
    }
    if (${is(SKIN.mantlet)}) {
      // 砲盾：兩側各一道固定螺栓，左邊同軸機槍、右邊瞄準鏡的孔，中間套筒根部一圈
      bump = 0.18;
      float bolt = length(vec2(abs(at.x) - 0.43, (fract((at.y - 2.27) / 0.13) - 0.5) * 0.13));
      col *= 1.0 - 0.55 * thinSeen * side * (1.0 - smoothstep(0.014, 0.024 + px, bolt));
      col = mix(col, col * 1.9 + 0.012, thinSeen * side * (1.0 - smoothstep(0.01, 0.013 + px, bolt)));
      col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.003, 0.009 + px, abs(abs(at.x) - 0.36)));
      if (N.z < -0.5) {
        float hole = min(length(at.xy - vec2(-0.25, 2.27)) - 0.03, length(at.xy - vec2(0.25, 2.29)) - 0.024);
        col *= 1.0 - 0.5 * thinSeen * (1.0 - smoothstep(0.012, 0.024 + px, hole));
        col = mix(col, vec3(0.006), thinSeen * (1.0 - smoothstep(0.0, 0.004 + px, hole)));
        col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.108, 0.13 + px, length(at.xy - vec2(0.0, 2.24))));
      }
    }
    if (${is(SKIN.bogie)}) {
      // 彈簧座：正面四道直的凹槽，上緣一塊蓋板、兩側各兩顆螺栓
      vec2 c = vec2(vSkinPart.z - 0.5 * vSkinSize.z, vSkinPart.y / vSkinSize.y);
      float front = step(0.7, W.x) * step(0.0, N.x * at.x) * thinSeen;
      float groove = abs(fract(c.x / 0.085) - 0.5) * 0.085;
      float inside = step(abs(c.x), 0.17) * smoothstep(0.16, 0.2, c.y) * (1.0 - smoothstep(0.74, 0.78, c.y));
      col *= 1.0 - 0.78 * front * inside * smoothstep(0.017, 0.022 + px, groove);
      skinSlope.z += front * inside * 0.5 * sign(fract(c.x / 0.085) - 0.5) * smoothstep(0.012, 0.02, groove);
      col *= 1.0 - 0.6 * front * (1.0 - smoothstep(0.004, 0.012 + px, abs(c.y - 0.83) * vSkinSize.y));
      float bolt = length(vec2(abs(c.x) - 0.2, (c.y - 0.91) * vSkinSize.y));
      col = mix(col, vec3(0.13, 0.122, 0.1), 0.6 * front * (1.0 - smoothstep(0.012, 0.016 + px, bolt)));
    }
    if (${is(SKIN.deck)} && W.y > 0.5) {
      // 打孔的鋼板平台：錯開排列的圓孔，八片拼起來，拼縫兩側與外緣是實心的邊
      float r = length(at.xz), pie = (fract(atan(at.z, at.x) / 6.2831853 * 8.0) - 0.5) * 0.7853982;
      float joint = (0.3926991 - abs(pie)) * r, brim = 1.93 - r;
      float solid = min(min(joint - 0.035, brim), r - 0.62);
      vec2 grid = at.xz / vec2(0.1, 0.0866);
      grid.x += 0.5 * mod(floor(grid.y), 2.0);
      vec2 c = (fract(grid) - 0.5) * vec2(0.1, 0.0866);
      float field2 = smoothstep(0.0, 0.01 + px, solid);
      // 孔比像素還小的時候淡成平均的深淺
      float near = 1.0 - smoothstep(0.02, 0.05, px);
      float hole = mix(0.3, 1.0 - smoothstep(0.029, 0.031 + px, length(c)), near);
      col = mix(col, col * 1.45 + 0.012, 0.5 * field2 * near * (1.0 - smoothstep(0.0, 0.005 + px, abs(length(c) - 0.035))));
      col = mix(col, vec3(0.014, 0.013, 0.01), 0.94 * field2 * hole);
      metal *= 1.0 - field2 * hole;
      dust *= 1.0 - field2 * hole;
      col *= 1.0 - 0.75 * thinSeen * (1.0 - smoothstep(0.003, 0.008 + px, joint));
      col *= 1.0 - 0.35 * thinSeen * (1.0 - smoothstep(0.004, 0.012 + px, abs(solid)));
    }
    if (${is(SKIN.outrigger)}) {
      // 支腳：箱型的鋼樑。沿長度的位置從砲心往外量，兩側上下緣的翼板、幾片加強片、兩支把手，末端的調平座
      float out2 = max(abs(at.x), abs(at.z)), high = vSkinPart.y;
      float across2 = abs(at.x) > abs(at.z) ? at.z : at.x;
      float roof = 0.33 - 0.11 * smoothstep(2.3, 4.45, out2);
      float raised = 1.0, line = 1.0, hole = 1.0;
      if (side > 0.5) {
        line = min(abs(high - 0.035), abs(high - roof + 0.035));
        raised = max(abs(abs(fract(out2 / 0.95) - 0.5) * 0.95 - 0.03) - 0.018, max(0.04 - high, high - roof + 0.04));
        float grip = abs(out2 - 2.65) - 0.11;
        float grip2 = abs(out2 - 3.75) - 0.11;
        raised = min(raised, max(min(grip, grip2), abs(high - 0.16) - 0.013));
        hole = length(vec2(out2 - 1.45, high - 0.17)) - 0.035;
      } else if (N.y > 0.5) {
        // 頂面：中間一道焊縫、絞接處的橫縫與插銷，末端調平座的圓盤
        line = min(abs(out2 - 2.2), max(abs(abs(across2) - 0.11), out2 - 4.2));
        raised = min(length(vec2(out2 - 2.1, abs(across2) - 0.08)) - 0.018, length(vec2(out2 - 2.3, abs(across2) - 0.08)) - 0.018);
        float jack = length(vec2(out2 - 4.5, across2));
        raised = min(raised, abs(jack - 0.085) - 0.018);
        hole = jack - 0.028;
      }
      col *= 1.0 - 0.45 * thinSeen * (1.0 - smoothstep(0.003, 0.009 + px, line));
      col *= 1.0 - 0.75 * thinSeen * (1.0 - smoothstep(0.0, 0.03 + px, raised));
      col = mix(col, col * 1.9 + 0.03, thinSeen * (1.0 - smoothstep(-0.002, 0.001 + px, raised)));
      col = mix(col, vec3(0.008), thinSeen * (1.0 - smoothstep(0.0, 0.004 + px, hole)));
    }
    if (${is(SKIN.tray)} || ${is(SKIN.hood)}) {
      float hole = 1.0, line = 1.0;
      if (${is(SKIN.tray)}) {
        // 送彈槽兩側四個大圓孔，上面一道槽
        if (W.x > 0.5) {
          float pace = (clamp(floor((at.z + 0.56) / 0.15), 0.0, 3.0) + 0.5) * 0.15 - 0.56;
          hole = length(vec2(at.z - pace, at.y - 1.96)) - 0.05;
        } else if (N.y > 0.7) hole = max(abs(at.x) - 0.045, abs(at.z + 0.26) - 0.31);
      } else {
        // 砲尾罩：後面是裝彈的凹口，裡面砲閂的鋼面；側面一道蓋縫與兩排螺栓
        if (N.z > 0.4) hole = length(vec2(at.x, max(at.y - 1.8, 0.0) + min(at.y - 1.76, 0.0) * 1.1)) - 0.115;
        line = side * step(W.z, 0.5) > 0.5 ? min(abs(at.z - 0.36), abs(at.y - 1.9)) : 1.0;
        float bolt = length(vec2((fract(at.z / 0.09) - 0.5) * 0.09, at.y - 1.72));
        col = mix(col, col * 1.8 + 0.012, step(0.5, W.x) * thinSeen * (1.0 - smoothstep(0.009, 0.012 + px, bolt)));
      }
      col *= 1.0 - 0.5 * thinSeen * (1.0 - smoothstep(0.003, 0.009 + px, line));
      col = mix(col, col * 1.6 + 0.02, 0.7 * thinSeen * (1.0 - smoothstep(0.004, 0.01 + px, abs(hole - 0.01))));
      col = mix(col, vec3(0.008), 1.0 - smoothstep(-px, 0.003, hole));
      if (${is(SKIN.hood)}) {
        float block = max(hole + 0.02, 1.75 - at.y);
        col = mix(col, vec3(0.13, 0.125, 0.112) * (1.0 + 0.3 * fine.w), 0.8 * thinSeen * (1.0 - smoothstep(-0.004, px, block)));
      }
    }
    if (${is(SKIN.cheek)} && W.x > 0.5) {
      // 側板：沿著前後緣與中間的加強肋，下緣一排螺栓，砲耳的圓蓋一圈螺栓
      float lean = mix(-0.3, 0.3, smoothstep(0.9, 1.6, at.y));
      float rib = min(abs(at.z - lean - 0.09), min(abs(at.z - 0.36 + 0.1 * (at.y - 1.0)), max(abs(at.y - 1.02), abs(at.z - 0.1) - 0.36)));
      vec2 cap = at.zy - vec2(0.5, 1.5);
      float r = length(cap), turn = (fract(atan(cap.y, cap.x) / 6.2831853 * 8.0) - 0.5) * 0.7853982;
      float bolt = min(length(r * vec2(cos(turn), sin(turn)) - vec2(0.145, 0.0)), length(vec2((fract(at.z / 0.12) - 0.5) * 0.12, at.y - 0.78)));
      rib = max(rib, 0.19 - r);
      col *= 1.0 - 0.55 * thinSeen * (1.0 - smoothstep(0.014, 0.034 + px, rib));
      col = mix(col, col * 1.5 + 0.012, thinSeen * (1.0 - smoothstep(0.011, 0.014 + px, rib)));
      col *= 1.0 - 0.5 * thinSeen * (1.0 - smoothstep(0.003, 0.01 + px, abs(r - 0.175)));
      col = mix(col, vec3(0.13, 0.122, 0.1), 0.6 * thinSeen * (1.0 - smoothstep(0.01, 0.013 + px, bolt)));
    }
    if (${is(SKIN.sight)}) {
      // 瞄準箱：朝外那一面是刻度盤的玻璃，圓角的框四顆螺絲；玻璃後面白底黑刻度與兩支指針
      float top = vSkinSize.y - vSkinPart.y - 0.19;
      vec2 c = vec2(vSkinPart.z - 0.5 * vSkinSize.z, -top);
      vec2 box = abs(c) - vec2(0.06, 0.1);
      float glass = length(max(box, 0.0)) + min(max(box.x, box.y), 0.0) - 0.025;
      float outer = step(0.5, W.x) * step(0.0, N.x * at.x);
      col *= 1.0 - 0.6 * outer * thinSeen * (1.0 - smoothstep(0.003, 0.012 + px, abs(glass - 0.014)));
      float r = length(c), ang2 = atan(c.y, c.x) / 6.2831853;
      float tick = step(0.058, r) * step(r, 0.074) * step(0.32, abs(fract(ang2 * 24.0) - 0.5));
      vec2 ptr = vec2(c.x * 0.8 + c.y * 0.6, abs(c.y * 0.8 - c.x * 0.6));
      tick = max(tick, step(0.0, ptr.x) * step(ptr.x, 0.055) * step(ptr.y, 0.0045));
      vec3 dial = mix(vec3(0.05, 0.055, 0.052), vec3(0.27, 0.262, 0.225), 1.0 - smoothstep(0.078, 0.081 + px, r));
      dial = mix(dial, vec3(0.012), tick * (1.0 - smoothstep(0.004, 0.012, px)));
      float seenGlass = outer * (1.0 - smoothstep(0.0, 0.003 + px, glass));
      col = mix(col, dial, seenGlass);
      vec2 corner = abs(vec2(W.x > 0.5 ? c.x : vSkinPart.x - 0.5 * vSkinSize.x, top)) - vec2(0.105, 0.165);
      col = mix(col, vec3(0.13, 0.122, 0.1), 0.6 * side * thinSeen * (1.0 - smoothstep(0.007, 0.01 + px, length(corner))));
      rough = mix(rough, 0.2, seenGlass);
      dust *= 1.0 - 0.7 * seenGlass;
    }
    if (${is(SKIN.turntable)}) {
      // 迴旋盤：頂面靠邊一圈螺栓，側面一道轉動的縫
      float r = length(at.xz), turn = (fract(atan(at.z, at.x) / 6.2831853 * 24.0) - 0.5) * 0.2617994;
      float bolt = length(r * vec2(cos(turn), sin(turn)) - vec2(0.5, 0.0));
      float flat2 = step(0.7, N.y) * thinSeen;
      col *= 1.0 - 0.5 * flat2 * (1.0 - smoothstep(0.014, 0.024 + px, bolt));
      col = mix(col, vec3(0.13, 0.122, 0.1), 0.65 * flat2 * (1.0 - smoothstep(0.01, 0.014 + px, bolt)));
      col *= 1.0 - 0.7 * side * thinSeen * (1.0 - smoothstep(0.005, 0.011 + px, abs(at.y - 0.665)));
    }
    if (${is(SKIN.tube)} && N.z < -0.7) {
      // 砲膛，外面一圈磨亮的砲口端面
      float bore = length(vSkinPart.xy - 0.5 * vSkinSize.xy);
      col = mix(col, vec3(0.13, 0.125, 0.115), 0.5 * thinSeen * (1.0 - smoothstep(0.052, 0.056 + px, bore)));
      col = mix(col, vec3(0.005), 1.0 - smoothstep(0.044 - px, 0.046 + px, bore));
    }
    if (${is(SKIN.fuzer)}) {
      // 信管裝定機：喇叭口裡面是黑的，中間插信管的孔座；高低模的口都在上半截的後面
      vec2 c = at.xy - vec2(-0.5, 1.34);
      float r = length(c);
      if (N.z > 0.7) {
        col = mix(col, vec3(0.16, 0.15, 0.13), 0.6 * thinSeen * (1.0 - smoothstep(0.006, 0.012 + px, abs(r - 0.122))));
        col = mix(col, vec3(0.01) + 0.05 * (1.0 - smoothstep(0.03, 0.036 + px, abs(r - 0.045))), 1.0 - smoothstep(0.112 - px, 0.115 + px, r));
      }
    }
    if (${is(SKIN.handwheel)}) {
      // 手輪：外圈與三根輪輻，中間透空的地方畫成黑的
      vec2 c = vSkinPart.zy - 0.5 * vSkinSize.zy;
      float r = length(c) / (0.5 * vSkinSize.y), w = px / (0.5 * vSkinSize.y);
      float turn = (fract(atan(c.y, c.x) / 6.2831853 * 3.0) - 0.5) * 2.0943951;
      float spoke = 1.0 - smoothstep(0.07, 0.09 + w, abs(r * sin(turn)));
      float gap = step(0.5, W.x) * (1.0 - smoothstep(0.76, 0.79 + w, r)) * smoothstep(0.2 - w, 0.23, r) * (1.0 - spoke * step(abs(turn), 1.0));
      col = mix(vec3(0.085, 0.08, 0.072) * (1.0 + 0.4 * fine.w), vec3(0.17, 0.16, 0.14), 0.6 * wear);
      col = mix(col, vec3(0.012, 0.013, 0.01), 0.92 * gap);
      metal = 0.3 * (1.0 - gap);
      rough = 0.5 + 0.4 * gap;
    }
    if (${is(SKIN.drumShell)}) {
      // 燈筒：前緣一圈框、筒身兩道箍、箍邊一排鉚釘、側面的檢修蓋；背面一片圓蓋
      vec2 c = at.xy - vec2(0.0, 1.62);
      float r = length(c), ang = atan(c.x, c.y);
      float barrel = 1.0 - smoothstep(0.45, 0.7, abs(N.z));
      float hoop = min(abs(at.z + 0.13), abs(at.z - 0.27));
      float rim = abs(at.z + 0.44);
      col *= 1.0 - 0.5 * barrel * thinSeen * (1.0 - smoothstep(0.002, 0.01 + px, min(abs(hoop - 0.026), rim)));
      col = mix(col, col * 1.18 + 0.004, barrel * thinSeen * (1.0 - smoothstep(0.018, 0.021 + px, hoop)));
      float turn = (fract(ang / 6.2831853 * 40.0) - 0.5) * 0.1570796;
      float rivet = length(vec2(turn * r, hoop - 0.06));
      vec2 lid = abs(vec2((abs(ang) - 0.95) * 0.85, at.z + 0.3)) - vec2(0.13, 0.055);
      float lidEdge = max(lid.x, lid.y);
      col *= 1.0 - 0.6 * barrel * thinSeen * (1.0 - smoothstep(0.002, 0.009 + px, abs(lidEdge)));
      col = mix(col, col * 1.2 + 0.006, barrel * thinSeen * (1.0 - smoothstep(-0.004, px, lidEdge)));
      if (N.z > 0.3) {
        float back = min(abs(r - 0.56), abs(r - 0.2));
        col *= 1.0 - 0.55 * thinSeen * (1.0 - smoothstep(0.004, 0.014 + px, back));
        rivet = length(vec2((fract(ang / 6.2831853 * 16.0) - 0.5) * 0.3926991 * r, r - 0.6));
      } else if (N.z < -0.6) {
        rivet = length(vec2((fract(ang / 6.2831853 * 24.0) - 0.5) * 0.2617994 * r, r - 0.822));
      }
      col *= 1.0 - 0.45 * thinSeen * (1.0 - smoothstep(0.01, 0.018 + px, rivet));
      col = mix(col, vec3(0.13, 0.122, 0.1), 0.6 * thinSeen * (1.0 - smoothstep(0.007, 0.01 + px, rivet)));
    }
    if (${is(SKIN.diskWheel)}) {
      // 整片的輪盤，六根凸起的肋、中間圓頂的輪轂；外圈包一圈黑膠
      vec2 c = vSkinPart.zy - 0.5 * vSkinSize.zy;
      float R = 0.5 * vSkinSize.y, s = length(c) / R, w = px / R;
      float turn = (fract(atan(c.x, c.y) / 6.2831853 * 6.0) - 0.5) * 1.0471976;
      float face = step(0.5, W.x), detail = 1.0 - smoothstep(0.012, 0.05, px);
      float rib = abs(s * sin(turn)) - mix(0.065, 0.035, s), web = face * smoothstep(0.23, 0.26, s) * (1.0 - smoothstep(0.76, 0.79, s));
      float sunk = web * smoothstep(0.0, 0.02 + w, rib);
      col *= 1.0 - 0.3 * sunk;
      col *= 1.0 - 0.5 * detail * web * smoothstep(-0.01, 0.0, rib) * (1.0 - smoothstep(0.02, 0.08 + w, rib));
      col *= 1.0 - 0.5 * detail * face * (1.0 - smoothstep(0.01, 0.035 + w, min(abs(s - 0.245), abs(s - 0.775))));
      col = mix(col, vec3(0.03, 0.027, 0.022), 0.8 * face * (1.0 - smoothstep(0.08, 0.1 + w, s)));
      float rubber = max(1.0 - face, smoothstep(0.885, 0.895 + w, s));
      col = mix(col, vec3(0.036, 0.034, 0.031) * (1.0 + 0.3 * mid.w + 0.3 * fine.w), rubber);
      col *= 1.0 - 0.55 * face * (1.0 - smoothstep(0.008, 0.024 + w, abs(s - 0.885)));
      metal *= 1.0 - rubber;
      rough = mix(rough, 0.92, rubber);
      mud *= 0.55;
      dust *= 1.0 - 0.5 * rubber;
    }
    if (${is(SKIN.ventHood)} && W.x > 0.5) {
      // 通風罩兩側的開口
      vec2 q = abs(vSkinPart.zy - vec2(0.5, 0.55) * vSkinSize.zy) - vec2(0.27, 0.24) * vSkinSize.zy;
      float hole = max(q.x, q.y);
      col = mix(col, col * 1.4 + 0.01, thinSeen * (1.0 - smoothstep(0.012, 0.015 + px, hole)));
      col = mix(col, vec3(0.008), 1.0 - smoothstep(-0.003, 0.002 + px, hole));
    }
    if (${is(SKIN.socketBox)}) {
      // 接線箱：上蓋的縫，前面一片小蓋與兩個插座
      float lid = abs(vSkinSize.y - vSkinPart.y - 0.05);
      col *= 1.0 - 0.6 * side * thinSeen * (1.0 - smoothstep(0.003, 0.009 + px, lid));
      if (W.z > 0.5) {
        vec2 q = vec2(at.x, at.y - 0.47);
        float plug = min(length(q - vec2(-0.2, 0.0)), length(q - vec2(-0.08, 0.0)));
        col = mix(col, vec3(0.13, 0.122, 0.1), 0.6 * thinSeen * (1.0 - smoothstep(0.036, 0.039 + px, plug)));
        col = mix(col, vec3(0.01), 1.0 - smoothstep(0.026, 0.028 + px, plug));
        vec2 cover = abs(q - vec2(0.13, 0.01)) - vec2(0.09, 0.055);
        col *= 1.0 - 0.6 * thinSeen * (1.0 - smoothstep(0.003, 0.012 + px, abs(max(cover.x, cover.y))));
      }
    }
    if (${is(SKIN.yoke)}) {
      // 弧形托架：外側一段段長孔，前後面沿著邊緣的折邊
      vec2 c = at.xy - vec2(0.0, 1.62);
      float r = length(c), along = atan(c.x, -c.y) * r / 0.34;
      vec2 q = vec2(max(abs(fract(along) - 0.5) * 0.34 - 0.075, 0.0), at.z);
      float slot = length(q) - 0.022;
      float outer = (1.0 - smoothstep(0.4, 0.6, W.z)) * step(0.9, r);
      col *= 1.0 - 0.45 * outer * thinSeen * (1.0 - smoothstep(0.003, 0.014 + px, slot));
      col = mix(col, vec3(0.012), 0.9 * outer * (1.0 - smoothstep(-0.003, 0.002 + px, slot)));
    }
    if (${is(SKIN.swivel)}) {
      // 轉座：一圈圈的接縫，頂面靠邊一圈螺栓
      float ring = min(min(abs(at.y - 0.42), abs(at.y - 0.49)), abs(at.y - 0.55));
      col *= 1.0 - 0.6 * side * thinSeen * (1.0 - smoothstep(0.004, 0.012 + px, ring));
      float r = length(at.xz), turn = (fract(atan(at.z, at.x) / 6.2831853 * 16.0) - 0.5) * 0.3926991;
      float bolt = length(r * vec2(cos(turn), sin(turn)) - vec2(0.33, 0.0));
      col = mix(col, vec3(0.13, 0.122, 0.1), 0.65 * step(0.7, N.y) * thinSeen * (1.0 - smoothstep(0.01, 0.014 + px, bolt)));
    }
    if (${is(SKIN.visor)} && N.z < -0.3) {
      vec2 slit = abs(vSkinPart.xy - 0.5 * vSkinSize.xy) - vec2(0.3 * vSkinSize.x, 0.012);
      col = mix(col, vec3(0.008), thinSeen * (1.0 - smoothstep(0.0, 0.004 + px, max(slit.x, slit.y))));
    }
    if (${is(SKIN.manhole)}) {
      // 斜著裝的圓蓋：量到中心的距離，與傾斜無關
      vec3 c = vSkinPart - 0.5 * vSkinSize;
      float r = length(c), slope = length(c.yz) * sign(c.y);
      float turn = (fract(atan(c.x, slope) / 6.2831853 * 14.0) - 0.5) * 0.4487990;
      float bolt = length(r * vec2(cos(turn), sin(turn)) - vec2(0.222, 0.0));
      col *= 1.0 - 0.5 * thinSeen * (1.0 - smoothstep(0.012, 0.02 + px, bolt));
      col = mix(col, vec3(0.13, 0.12, 0.1), 0.7 * thinSeen * (1.0 - smoothstep(0.009, 0.012 + px, bolt)));
      col *= 1.0 - 0.5 * thinSeen * (1.0 - smoothstep(0.003, 0.009 + px, abs(r - 0.185)));
    }
    if (${is(SKIN.scorched)}) {
      // 排氣管的熱把漆燒掉，越靠上面的出口越重：鏽色、灰白的焦痕、煙灰
      float hot = smoothstep(0.0, 0.75, vSkinPart.y / vSkinSize.y + 0.35 * mid.w + 0.25 * fine.w);
      vec3 burnt = mix(vec3(0.13, 0.058, 0.03), vec3(0.15, 0.115, 0.095), smoothstep(-0.1, 0.5, big.w + 0.6 * fine.w));
      col = mix(col, burnt * (1.0 + 0.4 * fine.w), 0.85 * hot);
      metal = 0.0;
      rough = mix(rough, 0.92, hot);
    }
    if (${is(SKIN.roller)} || ${is(SKIN.sprocket)} || ${is(SKIN.spoked)}) {
      // 長度以輪子的半徑為 1
      vec3 c = vSkinPart - 0.5 * vSkinSize;
      // 低模前後兩顆併成一塊：照長度分回來
      float pack = max(1.0, floor(vSkinSize.z / vSkinSize.y + 0.3)), each = vSkinSize.z / pack;
      c.z = vSkinPart.z - (floor(min(vSkinPart.z / each, pack - 0.01)) + 0.5) * each;
      float R = 0.5 * vSkinSize.y, s = length(c.yz) / R, w = px / R;
      vec2 dir = c.yz / max(length(c.yz), 1.0e-3);
      float ang = atan(c.z, c.y) / 6.2831853 + 0.5;
      float detail = 1.0 - smoothstep(0.012, 0.05, px);
      float face = step(0.5, W.x);
      float outer = c.x * at.x > 0.0 ? face : 0.0;
      // 轉動的輪面甩得掉泥；留太多的話膠邊與螺栓都看不見
      mud *= 0.4;
      if (${is(SKIN.roller)}) {
        // 碟形的鋼輪面、中間的輪轂與六顆螺栓，外圈包一圈橡膠
        float rubber = max(1.0 - face, smoothstep(0.845, 0.855 + w, s));
        float turn = (fract(ang * 6.0) - 0.5) * 1.0471976;
        float bolt = 1.0 - smoothstep(0.028, 0.036 + w, length(s * vec2(cos(turn), sin(turn)) - vec2(0.29, 0.0)));
        float ring = max(1.0 - smoothstep(0.012, 0.03 + w, abs(s - 0.2)), 1.0 - smoothstep(0.01, 0.028 + w, abs(s - 0.37)));
        float bore = 1.0 - smoothstep(0.1, 0.12 + w, s);
        col *= 1.0 - 0.5 * outer * detail * ring;
        col = mix(col, vec3(0.16, 0.15, 0.13), 0.6 * outer * detail * bolt);
        col = mix(col, vec3(0.022, 0.02, 0.018), 0.85 * outer * bore);
        // 膠與鋼的交界一道暗縫
        col *= 1.0 - 0.55 * face * (1.0 - smoothstep(0.008, 0.022 + w, abs(s - 0.845)));
        col = mix(col, vec3(0.036, 0.034, 0.031) * (1.0 + 0.3 * mid.w + 0.3 * fine.w), rubber);
        metal *= 1.0 - rubber;
        dust *= 1.0 - 0.5 * rubber;
        mud *= 1.0 - 0.5 * rubber;
        rough = mix(rough, 0.92, rubber);
        skinSlope.yz += dir * 0.28 * outer * detail * smoothstep(0.37, 0.45, s) * (1.0 - rubber);
      } else if (${is(SKIN.spoked)}) {
        // 中間的輪轂往外一根根肋條，肋條之間凹下去；負重輪外圈包膠，誘導輪沒有
        float tyred = step(0.33, R);
        float rubber = tyred * max(1.0 - face, smoothstep(0.835, 0.845 + w, s));
        float turn = (fract(ang * 12.0) - 0.5) * 0.5235988;
        vec2 spoke = s * vec2(cos(turn), sin(turn));
        float web = smoothstep(0.31, 0.35, s) * (1.0 - smoothstep(0.7, 0.75, s));
        float rib = 1.0 - smoothstep(0.03, 0.045 + w, abs(spoke.y));
        float sunk = outer * web * (1.0 - rib);
        col = mix(col, vec3(0.014, 0.013, 0.011), sunk * mix(0.62, 0.86, smoothstep(0.3, 0.7, s)));
        float bolt = 1.0 - smoothstep(0.022, 0.03 + w, length(spoke - vec2(0.24, 0.0)));
        float ring = max(1.0 - smoothstep(0.01, 0.026 + w, abs(s - 0.17)), 1.0 - smoothstep(0.01, 0.026 + w, abs(s - 0.31)));
        col *= 1.0 - 0.5 * outer * detail * ring;
        col = mix(col, vec3(0.16, 0.15, 0.13), 0.6 * outer * detail * bolt);
        col *= 1.0 - 0.55 * tyred * face * (1.0 - smoothstep(0.008, 0.022 + w, abs(s - 0.835)));
        col = mix(col, vec3(0.036, 0.034, 0.031) * (1.0 + 0.3 * mid.w + 0.3 * fine.w), rubber);
        metal *= 1.0 - max(rubber, sunk);
        dust *= 1.0 - 0.5 * rubber;
        mud *= 1.0 - 0.5 * rubber;
        rough = mix(rough, 0.92, rubber);
        skinSlope.yz += dir.yx * vec2(-1.0, 1.0) * sign(turn) * 0.4 * outer * detail * web * (1.0 - smoothstep(0.04, 0.09, abs(spoke.y)));
      } else {
        // 輪面一圈減重孔，中間的輪轂與螺栓
        float turn = (fract(ang * 10.0) - 0.5) * 0.6283185;
        vec2 spoke = s * vec2(cos(turn), sin(turn));
        float hole = 1.0 - smoothstep(0.85, 1.0 + 6.0 * w, length((spoke - vec2(0.62, 0.0)) / vec2(0.14, 0.115)));
        float bolt = 1.0 - smoothstep(0.024, 0.032 + w, length(spoke - vec2(0.33, 0.0)));
        float ring = 1.0 - smoothstep(0.012, 0.03 + w, abs(s - 0.42));
        col *= 1.0 - 0.45 * outer * detail * ring;
        col = mix(col, vec3(0.16, 0.15, 0.13), 0.6 * outer * detail * bolt);
        col = mix(col, vec3(0.008), 0.92 * outer * hole);
        // 齒與履帶咬合，磨掉了漆
        float teeth = max(1.0 - face, smoothstep(0.86, 0.94, s + 0.05 * fine.w));
        col = mix(col, vec3(0.11, 0.1, 0.09), 0.7 * teeth);
        metal = max(metal * (1.0 - hole), 0.35 * teeth);
      }
    }
    if (onDoor > 0.5) {
      // 門縫、窗下橫檔的上下緣
      // 鈑金門的縫比木板門的細、淺
      float gap = (1.0 - smoothstep(mix(0.002, 0.005, timber), mix(0.005, 0.009, timber) + max(px, 0.004), abs(inDoor))) * mix(0.5, 1.0, timber);
      float bar = timber * step(0.0, inDoor) * (1.0 - smoothstep(0.003, 0.006 + max(px, 0.004), min(abs(at.y - sill + 0.09), abs(at.y - sill + 0.005))));
      col *= (1.0 - 0.85 * gap * thinSeen) * (1.0 - 0.6 * bar * thinSeen);
      // 玻璃外圍一圈膠條
      vec4 pane = uSkinPane[int(vSkinKind.y + 0.5)];
      if (pane.y > pane.x) {
        vec2 off = max(vec2(pane.x + lean - at.z, pane.z - at.y), vec2(at.z - pane.y, at.y - pane.w));
        col *= 1.0 - 0.42 * (1.0 - smoothstep(0.012, 0.016 + px, max(off.x, off.y))) * thinSeen;
      }
      // 前緣三個鉸鏈，後緣一支把手；下面各有一道影子
      float up3 = (at.y - door.z) / (door.w - door.z);
      float hingeY = min(min(abs(up3 - 0.13), abs(up3 - 0.5)), abs(up3 - 0.87)) * (door.w - door.z);
      float hinge = (1.0 - smoothstep(0.035, 0.038 + px, hingeY)) * (1.0 - smoothstep(0.016, 0.019 + px, abs(at.z - door.x)));
      vec2 grip = abs(vec2(at.z - door.y + 0.085, at.y - sill + 0.16)) - vec2(0.055, 0.011);
      float handle = 1.0 - smoothstep(0.0, 0.003 + px, max(grip.x, grip.y));
      vec2 below = abs(vec2(at.z - door.y + 0.085, at.y - sill + 0.185)) - vec2(0.055, 0.018);
      col *= 1.0 - 0.55 * (1.0 - smoothstep(0.0, 0.012 + px, max(below.x, below.y))) * thinSeen;
      col = mix(col, col * 0.55 + 0.012, hinge * thinSeen);
      col = mix(col, vec3(0.15, 0.142, 0.13), handle * 0.85 * thinSeen);
      metal = max(metal, 0.5 * handle);
      skinSlope.y += 0.5 * (hinge + handle) * thinSeen * sign(at.y - sill + 0.16);
    }
  } else if (${is(SKIN.steel)} || ${is(SKIN.drum)}) {
    // 底色偏藍，鋼要接近中性的灰
    col = mix(col, vec3(1.14, 1.0, 0.84) * lum, 0.9);
    float rust = smoothstep(-0.15, 0.9, mid.w + 0.5 * big.w + 0.3 * fine.w);
    col = mix(col * (1.0 + 0.2 * mid.w), vec3(0.1, 0.05, 0.027), rust * 0.6);
    if (${is(SKIN.drum)}) {
      // 油桶：亮一階的鐵皮，桶身兩道凸箍、上下捲邊。低模一整塊的照寬度分成幾桶
      float each = floor(vSkinPart.x / vSkinSize.x * max(1.0, floor(vSkinSize.x / 0.62 + 0.5)));
      float tint = skinHash(vec2(each + floor(at.x * 1.6 + 8.0), 3.0));
      col = mix(col * 1.7 + 0.01, vec3(0.13, 0.06, 0.03), smoothstep(0.1, 0.75, rust * 0.6 + 0.4 * fine.w + 0.3 * tint));
      col *= 0.8 + 0.4 * tint;
      float high = vSkinPart.y / vSkinSize.y;
      float hoop = min(min(abs(high - 0.34), abs(high - 0.66)), min(high, 1.0 - high)) * vSkinSize.y;
      col *= 1.0 + side * thinSeen * (0.35 * (1.0 - smoothstep(0.008, 0.016 + px, hoop)) - 0.4 * smoothstep(0.012, 0.018, hoop) * (1.0 - smoothstep(0.022, 0.034 + px, hoop)));
    }
    float rub = wear * smoothstep(-0.35, 0.3, fine.w + 0.5 * mid.w);
    col = mix(col, vec3(0.19, 0.182, 0.17), max(edge * 0.3 * seen, rub * 0.6));
    // 發藍處理的鋼上有油，只有磨亮的地方才像鏡子；整片都是的話會映成天空的藍
    metal = 0.12 + 0.5 * rub * (1.0 - rust);
    rough = 0.58 + 0.24 * rust + 0.1 * fine.w - 0.2 * rub;
    bump = 0.04;
    dust *= 0.6;
  } else if (${is(SKIN.track)}) {
    // 履帶板：沿著履帶走的方向一節一節，接觸地面的那一面磨亮
    vec3 F = normalize(cross(dFdx(at), dFdy(at)));
    float belt = 1.0 - smoothstep(0.4, 0.7, abs(F.x));
    float along = abs(F.y) > 0.4 ? at.z - at.y * F.z / F.y : at.y;
    float link = abs(fract(along / 0.172) - 0.5) * 0.172;
    float fadeLink = belt * (1.0 - smoothstep(0.03, 0.09, px));
    float gap = (1.0 - smoothstep(0.012, 0.012 + max(px, 0.006), link)) * fadeLink;
    float bar = smoothstep(0.052, 0.062, link) * fadeLink;
    vec3 iron = mix(vec3(0.05, 0.043, 0.038), vec3(0.078, 0.05, 0.034), smoothstep(-0.1, 0.6, mid.w + 0.4 * fine.w));
    col = mix(col, iron, 0.75);
    col = mix(col, vec3(0.15, 0.145, 0.14), bar * (0.35 + 0.3 * fine.w));
    col *= 1.0 - 0.75 * gap;
    metal = 0.45 * bar;
    rough = mix(0.82, 0.48, bar);
    bump = 0.12;
    dust *= 0.45;
    mud *= 0.6 * (1.0 - 0.7 * bar);
    if (vSkinSize.x > 2.5 * vSkinSize.z) {
      // 掛在車頭的備用履帶：五塊鑄鋼板橫著接，接縫是互相咬合的鋸齒，隔一塊有一支導齒
      float up = vSkinPart.y / vSkinSize.y, plate = vSkinSize.x / 5.0;
      float tooth = (step(0.5, fract(up * 3.5)) - 0.5) * 0.036;
      float u = (vSkinPart.x + tooth) / plate, n = floor(u);
      float joint = min(fract(u), 1.0 - fract(u)) * plate;
      float inner = step(0.5, u) * step(u, 4.5);
      col = mix(vec3(0.115, 0.098, 0.082), vec3(0.12, 0.066, 0.038), smoothstep(-0.2, 0.6, mid.w + 0.5 * fine.w)) * (1.0 + 0.25 * fine.w);
      col *= 0.9 + 0.2 * skinHash(vec2(n, 7.0));
      vec2 c = vec2((fract(u) - 0.5) * plate, (up - 0.5) * 0.36);
      float horned = step(0.5, fract(n * 0.5));
      // 導齒：上窄下寬的一塊凸起，下緣有影子
      float horn = max(abs(c.x) - 0.04 + 0.22 * max(c.y - 0.02, 0.0), abs(c.y - 0.03) - 0.05);
      col *= 1.0 - 0.65 * horned * seen * (1.0 - smoothstep(0.004, 0.016 + px, horn));
      col = mix(col, vec3(0.17, 0.12, 0.085) * (1.0 + 0.3 * fine.w), horned * seen * (1.0 - smoothstep(-0.008, -0.004 + px, horn)));
      float pin = length(vec2(c.x, abs(c.y) - 0.11));
      col *= 1.0 - 0.8 * (1.0 - horned) * thinSeen * (1.0 - smoothstep(0.009, 0.013 + px, pin));
      col *= 1.0 - 0.85 * inner * seen * (1.0 - smoothstep(0.005, 0.009 + px, joint));
      metal = 0.25;
      rough = 0.66;
    }
    grit = 1.0;
  } else if (${is(SKIN.winch)}) {
    // 絞盤：兩側的圓擋盤夾著一圈圈的鋼索，每一股斜著絞。低模連著平台，捲筒畫在平台的頂面
    bool merged = vSkinSize.x > 0.7 && vSkinSize.z > 0.4;
    float off = merged ? at.x + 0.04 : vSkinPart.x - 0.5 * vSkinSize.x;
    float halfway = merged ? 0.25 : 0.5 * vSkinSize.x;
    float body = merged ? step(0.5, W.y) * step(abs(off), halfway) * step(abs(vSkinPart.z - 0.34), 0.15) : 1.0;
    float endFace = merged ? 0.0 : step(0.5, W.x);
    float flange = max(endFace, smoothstep(halfway - 0.034, halfway - 0.03, abs(off)));
    float roundabout = merged ? vSkinPart.z : at.y - at.z;
    float turn = fract(off / 0.034);
    float groove = smoothstep(0.55, 1.0, abs(turn - 0.5) * 2.0);
    float strand = 0.5 + 0.5 * sin((off * 1.6 + roundabout) * 260.0);
    float strandSeen = 1.0 - smoothstep(0.003, 0.009, px);
    vec3 paint = uSkinPaint[int(vSkinKind.y + 0.5)] * (1.0 + 0.2 * mid.w + 0.15 * fine.w);
    vec3 rope = mix(vec3(0.17, 0.142, 0.105), vec3(0.12, 0.07, 0.04), smoothstep(-0.1, 0.6, mid.w + 0.5 * fine.w));
    rope *= (1.0 - 0.82 * groove * thinSeen) * (1.0 - 0.3 * strand * strandSeen);
    // 低模的頂面是平的，用明暗假裝圓的
    if (merged) rope *= 1.0 - 0.6 * smoothstep(0.05, 0.15, abs(vSkinPart.z - 0.34));
    col = mix(rope, paint * 0.8, flange);
    col *= 1.0 - 0.7 * (1.0 - flange) * (1.0 - smoothstep(0.0, 0.02, halfway - 0.034 - abs(off)));
    col = mix(paint, col, body);
    skinSlope.x += (turn - 0.5) * 1.3 * thinSeen * (1.0 - flange) * body;
    metal = 0.15 * (1.0 - flange) * body;
    rough = 0.7;
    bump = 0.05;
    dust *= 0.5;
    mud *= 0.5;
  } else if (${is(SKIN.rubberTrack)}) {
    // 整條的橡膠履帶：外面一道道人字形的胎塊，側邊露出鋼纜的接頭
    vec3 F = normalize(cross(dFdx(at), dFdy(at)));
    float belt = 1.0 - smoothstep(0.4, 0.7, abs(F.x));
    float along = abs(F.y) > 0.4 ? at.z - at.y * F.z / F.y : at.y;
    float over = abs(vSkinPart.x - 0.5 * vSkinSize.x);
    float shown = 1.0 - smoothstep(0.02, 0.06, px);
    float block = abs(fract((along + over * 0.45) / 0.1) - 0.5);
    float gap = max(smoothstep(0.3, 0.36, block), 1.0 - smoothstep(0.006, 0.01 + px, over)) * belt;
    float lug = smoothstep(0.34, 0.38, abs(fract((W.y > 0.5 ? at.y : at.z + at.y) / 0.1) - 0.5)) * (1.0 - belt);
    col = vec3(0.043, 0.04, 0.036) * (1.0 + 0.3 * mid.w + 0.3 * fine.w);
    col *= 1.0 - 0.7 * gap * shown;
    col = mix(col, vec3(0.1, 0.082, 0.066), 0.55 * lug * shown);
    rough = 0.92;
    bump = 0.08;
    dust *= 0.6;
    mud *= 0.55;
    grit = 1.0;
  } else if (${is(SKIN.tire)} || ${is(SKIN.hub)}) {
    // 輪軸朝 x；平放的備胎朝 y
    bool lying = ${is(SKIN.tire)} && vSkinSize.y < 0.5 * vSkinSize.x;
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    vec2 q = lying ? c.xz : c.yz;
    float across = lying ? c.y : c.x, width = lying ? vSkinSize.y : vSkinSize.x;
    float r = length(q), R = 0.5 * vSkinSize.z;
    vec2 dir = q / max(r, 1.0e-3);
    vec3 outward = lying ? vec3(dir.x, 0.0, dir.y) : vec3(0.0, dir);
    float ang = atan(q.y, q.x) / 6.2831853 + 0.5;
    float rim = uSkinRim[int(vSkinKind.y + 0.5)].x;
    // 輪圈零件比畫的輪圈大一圈，多出來的當作輪胎的側壁；它自己的大小不是輪胎的大小
    float face = ${is(SKIN.hub)} ? 1.0 : lying ? W.y : W.x;
    if (${is(SKIN.hub)}) R = 2.0 * rim;
    float detail = 1.0 - smoothstep(0.008, 0.04, px);
    grit = 1.0;
    if (face > 0.5 && r < rim) {
      // 沖壓的鋼輪圈：中間的輪轂蓋、六顆螺帽、靠外一圈通風孔、鋼圈的捲邊。長度以輪圈半徑為 1
      float s = r / max(rim, 0.05), w = px / max(rim, 0.05);
      float turn = (fract(ang * 6.0) - 0.5) * 1.0471976;
      vec2 nutAt = s * vec2(cos(turn), sin(turn)) - vec2(0.42, 0.0);
      float half6 = (fract(ang * 6.0 + 0.5) - 0.5) * 1.0471976;
      vec2 holeAt = (s * vec2(cos(half6), sin(half6)) - vec2(0.74, 0.0)) / vec2(0.1, 0.14);
      float nut = (1.0 - smoothstep(0.055, 0.065 + w, length(nutAt))) * detail;
      float nutShade = (1.0 - smoothstep(0.075, 0.1 + w, length(nutAt))) * detail;
      float hole = 1.0 - smoothstep(0.85, 1.0 + w * 8.0, length(holeAt));
      float cap = 1.0 - smoothstep(0.17, 0.19 + w, s);
      float lip = smoothstep(0.9, 0.92 + w, s);
      float crease = max((1.0 - smoothstep(0.012, 0.03 + w, abs(s - 0.89))), 1.0 - smoothstep(0.01, 0.03 + w, abs(s - 0.2)));
      col = mix(vec3(0.066, 0.065, 0.056), uSkinPaint[int(vSkinKind.y + 0.5)] * 0.9, uSkinRim[int(vSkinKind.y + 0.5)].w) * (1.0 + 0.3 * mid.w + 0.2 * fine.w);
      col = mix(col, vec3(0.1, 0.05, 0.028), 0.55 * smoothstep(0.25, 0.8, mid.w + 0.5 * fine.w + 0.35 * lip));
      col *= (1.0 - 0.6 * nutShade) * (1.0 - 0.55 * crease * detail);
      col = mix(col, vec3(0.21, 0.195, 0.17), 0.8 * nut);
      col = mix(col, vec3(0.14, 0.132, 0.116), 0.6 * max(cap, lip * 0.7));
      col = mix(col, vec3(0.006), 0.9 * hole);
      skinSlope -= outward * (0.9 * cap * s / 0.18 + 0.22 * (1.0 - cap) * (1.0 - lip)) * detail;
      metal = 0.3 * max(nut, cap);
      rough = 0.55 + 0.35 * hole;
      bump = 0.04;
      dust = (0.14 + 0.12 * mid.w) * (1.0 - hole);
      mud *= 0.45 * (1.0 - hole);
    } else {
      // 橡膠曬過、沾了路上的灰，比新的淺
      col = vec3(0.05, 0.047, 0.042) * (1.0 + 0.3 * mid.w + 0.25 * fine.w);
      float t = r / R;
      if (face > 0.5) {
        // 側壁：兩圈凸筋，胎肩一塊塊的胎紋
        float ribs = max(1.0 - smoothstep(0.006, 0.014 + px / R, abs(t - 0.7)), 1.0 - smoothstep(0.006, 0.014 + px / R, abs(t - 0.84)));
        float lug = smoothstep(0.3, 0.36, abs(fract(ang * 36.0) - 0.5)) * smoothstep(0.87, 0.89, t);
        col *= (1.0 + 0.5 * ribs * detail) * (1.0 - 0.75 * lug * detail);
        // 輪圈零件凸出來的那一圈細邊不受光
        if (${is(SKIN.hub)} && W.x < 0.5) col *= 0.35;
        // 鋼圈與胎唇之間的暗縫
        col *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.02 + px, r - rim)) * step(0.01, rim);
        skinSlope += outward * (t - 0.8) * 1.6 * detail;
      } else {
        // 胎面：人字形的胎塊。低模的雙輪併成一塊，中間補一道縫
        float block = abs(fract(ang * 36.0 + abs(across) / width * 1.4) - 0.5);
        float gap = max(smoothstep(0.32, 0.38, block), 1.0 - smoothstep(0.006, 0.01 + px, abs(across)));
        col *= 1.0 - 0.7 * gap * detail;
        if (width > 0.6 * R * 1.6) col *= smoothstep(0.02, 0.03 + px, abs(across));
      }
      rough = 0.92;
      bump = 0.06;
      dust *= 0.5;
      mud *= 0.5;
    }
  } else if (${is(SKIN.canvas)}) {
    // 帆布撐在一根根的弓架上，中間鬆垮；皺褶從弓架往下拉
    float bow = abs(fract(at.z / 0.92 + 0.13) - 0.5) * 2.0;
    float fold = texture(uDetail, vec3(at.z / 1.9 + shift.x, at.y / 9.0 + at.x / 9.0, ${G}), 1.0).b * 2.0 - 1.0;
    float weave = sin(at.z * 900.0) * sin((at.y + at.x) * 900.0) * (1.0 - smoothstep(0.001, 0.003, px));
    col *= 1.0 + 0.16 * big.w + 0.16 * fold + 0.05 * weave + 0.12 * smoothstep(0.82, 0.95, bow);
    float damp = smoothstep(0.1, 0.7, mid.w + 0.6 * big.w);
    col *= 1.0 - 0.28 * damp;
    skinSlope.z += (0.5 - fract(at.z / 0.92 + 0.13)) * 0.34 + fold * 0.12;
    rough = 0.97;
    bump = 0.1;
    skinThrough = 0.2 * (1.0 - 0.4 * damp);
  } else if (${is(SKIN.wood)}) {
    // 木箱：橫釘的薄板，外面兩道直的捆條。低模併成一塊的照大小分成幾箱
    vec3 count = max(vec3(1.0), floor(vSkinSize / vec3(0.96, 0.46, 0.72) + 0.5));
    vec3 each = min(floor(vSkinPart / vSkinSize * count), count - 1.0);
    vec3 box = vSkinSize / count;
    vec3 q = vSkinPart - each * box;
    float ends = step(0.5, W.x);
    float u = ends > 0.5 ? q.z : q.x, U = ends > 0.5 ? box.z : box.x;
    bool top = W.y > 0.5;
    float v = top ? q.z : q.y, V2 = top ? box.z : box.y;
    vec2 board = skinBoard(v, V2, 0.12);
    float who = skinHash(floor((at.xz - q.xz) * 5.0 + 0.5) + floor((at.y - q.y) * 5.0));
    float rim = min(u, U - u);
    float strap = (smoothstep(0.1, 0.1 + px + 0.003, rim) - smoothstep(0.17, 0.17 + px + 0.003, rim)) * (1.0 - ends)
      + (1.0 - smoothstep(0.055, 0.058 + px, rim)) * ends;
    float lip = (smoothstep(0.08, 0.1, rim) - smoothstep(0.17, 0.195, rim)) * (1.0 - ends) + (1.0 - smoothstep(0.055, 0.08, rim)) * ends - strap;
    float seam = (1.0 - smoothstep(0.003, 0.005 + max(px, 0.004), abs(board.x))) * (1.0 - strap) * thinSeen;
    vec2 gp = strap > 0.5 ? vec2(v, u) : vec2(u, v);
    float grain = texture(uDetail, vec3(gp.x / 1.7 + who * 7.0 + board.y * 0.31, gp.y / 0.12, ${G}), 0.5).b * 2.0 - 1.0;
    float tone = 0.72 + 0.34 * who + (strap > 0.5 ? 0.16 : 0.3 * (skinHash(vec2(board.y, who * 91.0)) - 0.5));
    col = mix(vec3(0.27, 0.175, 0.09), vec3(0.2, 0.17, 0.13), smoothstep(-0.2, 0.6, big.w + 0.6 * mid.w)) * tone;
    col *= (1.0 + 0.3 * grain * thinSeen + 0.12 * mid.w) * (1.0 - 0.75 * seam) * (1.0 - 0.45 * max(lip, 0.0) * thinSeen);
    // 箱與箱之間、箱角
    vec3 rimAll = min(q, box - q);
    float corner = top ? min(rimAll.x, rimAll.z) : min(rimAll.y, ends > 0.5 ? rimAll.z : rimAll.x);
    col *= mix(1.0, 0.45, (1.0 - smoothstep(0.004, 0.012 + px, corner)) * thinSeen);
    rough = 0.9;
    bump = 0.05;
    dust *= 0.5;
  } else if (${is(SKIN.mesh)}) {
    // 水箱的蜂巢散熱網：深色的底，細密的直條與橫條
    vec2 on = W.y > 0.5 ? vSkinPart.xz : vSkinPart.xy;
    vec2 g = abs(fract(on / vec2(0.02, 0.028)) - 0.5) * vec2(0.02, 0.028);
    float wire = max(1.0 - smoothstep(0.002, 0.003 + px, g.x), 0.6 * (1.0 - smoothstep(0.0015, 0.0025 + px, g.y)));
    float far = smoothstep(0.004, 0.012, px);
    col = mix(vec3(0.012), vec3(0.11, 0.1, 0.085), mix(wire, 0.3, far)) * (1.0 + 0.3 * mid.w);
    metal = 0.2;
    if (W.y > 0.5) {
      // 平放的散熱網外面有一圈鐵框
      vec2 inset = min(on, vSkinSize.xz - on);
      float frame = 1.0 - smoothstep(0.035, 0.038 + px, min(inset.x, inset.y));
      frame = max(frame, 1.0 - smoothstep(0.014, 0.017 + px, abs(on.x - 0.5 * vSkinSize.x)));
      col = mix(col, uSkinPaint[int(vSkinKind.y + 0.5)] * (0.85 + 0.3 * mid.w), frame);
      metal *= 1.0 - frame;
    }
    rough = 0.6;
    dust = 0.12 + 0.1 * mid.w;
    mud *= 0.6;
  } else if (${is(SKIN.grate)}) {
    // 引擎蓋板上的鑄鋼格柵，漆車身的顏色。前面的進氣口隔成四排、每排一片片橫的鋼片；後面的排氣口是交錯的方格。
    // 低模兩塊併成一片，中間是實心的蓋板
    vec3 paint = mix(diffuseColor.rgb, uSkinPaint[int(vSkinKind.y + 0.5)], smoothstep(-0.1, 0.35, mid.w + 0.6 * fine.w)) * (1.0 + 0.18 * mid.w + 0.12 * fine.w);
    paint = mix(paint, vec3(0.1, 0.06, 0.036), 0.6 * used * smoothstep(0.05, 0.5, fine.w + 0.5 * mid.w));
    vec2 size = vSkinSize.xz, on = vSkinPart.xz;
    float solid = 0.0;
    bool inlet = size.y > 0.55;
    if (size.y > 1.0) {
      solid = step(0.66, on.y) * step(on.y, 1.06);
      inlet = on.y < 0.86;
      on.y = inlet ? on.y : on.y - 1.06;
      size.y = inlet ? 0.66 : 0.42;
    }
    vec2 inset = min(on, size - on);
    float rimmed = 1.0 - smoothstep(0.03, 0.033 + px, min(inset.x, inset.y));
    vec2 cell = inlet ? vec2((size.x - 0.06) / 4.0, 0.075) : vec2(0.123, 0.09);
    vec2 u = (on - 0.03) / cell;
    if (!inlet) u.x += 0.5 * step(0.5, fract(floor(u.y) * 0.5));
    vec2 q = fract(u);
    vec2 bar = min(q, 1.0 - q) * cell;
    float rib = 1.0 - smoothstep(0.012, 0.014 + px, bar.x);
    // 鋼片是斜的：上緣亮，往洞裡漸暗
    float blade = inlet ? 1.0 - smoothstep(0.2, 0.62, q.y) : 1.0 - smoothstep(0.014, 0.016 + px, bar.y);
    float lit = max(max(rib, rimmed), max(blade * 0.85, solid));
    lit = mix(lit, inlet ? 0.55 : 0.5, smoothstep(0.02, 0.06, px) * (1.0 - max(rimmed, solid)));
    lit = mix(lit, 1.0, 1.0 - W.y);
    col = mix(vec3(0.012, 0.011, 0.01), paint, lit);
    // 蓋在上面的鐵絲網，3.5 cm 一格
    vec2 g = abs(fract(on / 0.035) - 0.5) * 0.035;
    float wire = max(1.0 - smoothstep(0.0013, 0.002 + px, 0.0175 - g.x), 1.0 - smoothstep(0.0013, 0.002 + px, 0.0175 - g.y));
    col = mix(col, vec3(0.1, 0.085, 0.06), wire * 0.6 * (1.0 - smoothstep(0.003, 0.009, px)) * (1.0 - max(rimmed, solid)));
    rough = 0.75;
    dust *= 0.6 * lit;
  } else if (${is(SKIN.lamp)}) {
    // 頭燈：直紋的玻璃後面是銀色的反光碗，中間一顆燈泡，外圍一圈暗邊
    vec2 c = (vSkinPart.xy / vSkinSize.xy - 0.5) * 2.0;
    float r = length(c);
    col = mix(vec3(0.3, 0.3, 0.27), vec3(0.11, 0.115, 0.11), smoothstep(0.1, 0.75, r)) * (1.0 + 0.12 * sin(vSkinPart.x * 520.0) * thinSeen);
    col = mix(col, vec3(0.42, 0.41, 0.36), 1.0 - smoothstep(0.1, 0.2, r));
    col *= 1.0 - 0.7 * smoothstep(0.8, 0.95, r);
    rough = 0.22;
    dust *= 0.6;
    mud *= 0.4;
    if (N.z > -0.5 && vSkinSize.z > 0.12) {
      // 燈殼
      col = diffuseColor.rgb * (0.9 + 0.2 * mid.w);
      rough = 0.75;
    }
  } else if (${is(SKIN.searchGlass)}) {
    // 探照燈的鏡面：玻璃上的細鋼條與中心圓蓋，後面看進去是燈架、反射鏡與筒壁。後面的東西照視線往裡推，
    // 走動時會跟著錯開
    vec2 c = at.xy - vec2(0.0, 1.62);
    vec3 eye = transpose(vSkinTurn) * normalize(vViewPosition);
    vec2 slant = -eye.xy / max(-eye.z, 0.3);
    vec2 lampAt = c + slant * 0.3, mirrorAt = c + slant * 0.62;
    float r = length(c), glass = step(0.5, W.z) * step(N.z, 0.0);
    float turn = (fract(atan(c.x, c.y) / 6.2831853 * 12.0) - 0.5) * 0.5235988;
    float wire = 1.0 - smoothstep(0.003, 0.004 + px, abs(r * sin(turn)));
    wire *= min(1.0, 0.007 / px);
    float hubCap = 1.0 - smoothstep(0.055, 0.058 + px, r);
    // 凹面鏡裡的倒影上下顛倒：下半映著天、上半映著地
    float bowl = 1.0 - smoothstep(0.6, 0.605 + px, length(mirrorAt));
    vec3 sheen = mix(vec3(0.5, 0.52, 0.52), vec3(0.1, 0.1, 0.085), smoothstep(-0.32, 0.22, mirrorAt.y + 0.12 * mirrorAt.x + 0.1 * big.w));
    vec3 wall = vec3(0.1, 0.102, 0.095) * (0.75 + 0.35 * smoothstep(0.3, -0.7, c.y));
    vec3 inner = mix(wall, sheen, bowl);
    inner *= 1.0 - 0.6 * (1.0 - smoothstep(0.004, 0.03 + px, abs(length(mirrorAt) - 0.61)));
    // 燈架：上窄下寬的四腳架，中間幾道橫檔；頂上是弧光燈頭
    float leg = 0.05 + 0.09 * smoothstep(0.0, -0.7, lampAt.y);
    float below = step(lampAt.y, -0.02);
    float stand = below * max(1.0 - smoothstep(0.007, 0.01 + px, abs(abs(lampAt.x) - leg)),
      step(abs(lampAt.x), leg) * (1.0 - smoothstep(0.005, 0.008 + px, abs(fract(lampAt.y / 0.16) - 0.5) * 0.16)));
    vec2 head = abs(lampAt - vec2(0.0, 0.0)) - vec2(0.06, 0.05);
    stand = max(stand, 1.0 - smoothstep(0.0, 0.004 + px, max(head.x, head.y)));
    inner = mix(inner, vec3(0.022, 0.022, 0.02), 0.85 * stand);
    col = mix(vec3(0.03, 0.032, 0.03), inner, glass);
    vec3 fitting = mix(vec3(0.05, 0.052, 0.045), uSkinPaint[int(vSkinKind.y + 0.5)], hubCap);
    float front = glass * max(wire, hubCap);
    col = mix(col, fitting, front);
    // 玻璃上的灰與雨痕
    col = mix(col, vec3(0.15, 0.14, 0.12), glass * (0.1 + 0.12 * smoothstep(0.0, 0.8, mid.w + 0.4 * big.w)));
    rough = mix(0.1 + 0.12 * smoothstep(0.0, 0.8, mid.w), 0.7, hubCap);
    dust *= 0.4;
    mud = 0.0;
    // 開著燈：整面反射鏡都是光，只剩鋼條與燈架的影子
    totalEmissiveRadiance += uSkinLit * glass * vec3(0.75, 0.82, 1.0) * mix(7.0, 3.0, smoothstep(0.2, 0.78, r)) * (1.0 - 0.75 * front) * (1.0 - 0.4 * stand);
  } else if (${is(SKIN.uniform)} || ${is(SKIN.helmet)}) {
    // 人。趴著的朝 −z，蹲著的朝砲管（模型原點）；零件的外框是斜的，所以前後都從外框中心量
    bool crouch = vSkinSize.y > 0.45 || at.y > 0.5;
    vec3 c = vSkinPart - 0.5 * vSkinSize;
    vec2 fwd = crouch ? -normalize(at.xz - c.xz + vec2(1.0e-4)) : vec2(0.0, -1.0);
    float ahead2 = dot(c.xz, fwd), sideways = dot(c.xz, vec2(-fwd.y, fwd.x));
    float facing = dot(N.xz, fwd);
    vec3 leather = vec3(0.026, 0.02, 0.015), flesh = vec3(0.36, 0.2, 0.135);
    if (${is(SKIN.helmet)}) {
      // 盔緣以下：前面是臉，兩側與後面是頭髮與衣領
      float high = vSkinPart.y / vSkinSize.y;
      col *= 1.0 + 0.2 * mid.w + 0.15 * big.w;
      col = mix(col, col * 1.5 + 0.01, 0.4 * smoothstep(0.75, 1.0, high));
      float below = 1.0 - smoothstep(0.42, 0.44 + px / vSkinSize.y, high);
      vec3 head = mix(vec3(0.05, 0.036, 0.024), flesh, smoothstep(0.15, 0.4, facing));
      // 眉眼的影子
      head *= 1.0 - 0.45 * smoothstep(0.15, 0.4, facing) * smoothstep(0.24, 0.4, high);
      col = mix(col, head, below);
      col *= 1.0 - 0.5 * (1.0 - smoothstep(0.02, 0.05 + px / vSkinSize.y, abs(high - 0.43)));
      rough = mix(0.72, 0.85, below);
    } else {
      float crease = texture(uDetail, vec3(at.xz / 0.9 + at.y / 1.3 + shift.xy, ${G}), 0.0).b * 2.0 - 1.0;
      col *= 1.0 + 0.3 * crease * seen + 0.16 * mid.w + 0.1 * big.w;
      float boot, belt = 0.0, pack = 0.0, hand = 0.0, strap = 0.0, split = 0.0;
      if (crouch) {
        boot = 1.0 - smoothstep(0.13, 0.14 + px, at.y);
        belt = vSkinSize.y > 0.6 ? 1.0 - smoothstep(0.022, 0.026 + px, abs(at.y - 0.42)) : 0.0;
        vec2 q = abs(vec2(sideways, at.y - 0.64)) - vec2(0.13, 0.13);
        pack = step(facing, -0.4) * (1.0 - smoothstep(0.0, 0.004 + px, max(q.x, q.y)));
        // 垂在兩側的手臂
        split = step(0.42, at.y) * (1.0 - smoothstep(0.006, 0.02 + px, abs(abs(sideways) - 0.17))) * step(0.3, abs(facing));
      } else {
        // 從肩膀往腳的方向，m。腿是另外一塊，低模的腿和身體連在一起
        bool leg = vSkinSize.y < 0.25, whole = vSkinSize.z > 1.1;
        float down = vSkinPart.z;
        boot = leg || whole ? smoothstep(-0.32, -0.3 + px, down - vSkinSize.z) : 0.0;
        if (!leg) {
          belt = 1.0 - smoothstep(0.022, 0.026 + px, abs(down - 0.52));
          vec2 q = abs(vec2(sideways, down - 0.36)) - vec2(0.105, 0.11);
          pack = step(0.35, N.y) * (1.0 - smoothstep(0.0, 0.004 + px, max(q.x, q.y)));
          strap = step(0.35, N.y) * step(down, 0.26) * (1.0 - smoothstep(0.012, 0.016 + px, abs(abs(sideways) - 0.09)));
          // 撐在前面握槍的手
          hand = step(0.3, facing) * (1.0 - smoothstep(0.045, 0.05 + px, length(vec2(abs(sideways) - 0.07, at.y - 0.17))));
          // 兩腿之間
          split = whole ? smoothstep(0.62, 0.68, down) * (1.0 - smoothstep(0.012, 0.03 + px, abs(sideways))) : 0.0;
        }
      }
      col *= 1.0 - 0.7 * split;
      col = mix(col, leather, 0.9 * max(max(boot, belt), strap));
      // 背包：帆布的，邊緣一圈影子，中間一道蓋子的縫
      col = mix(col, vec3(0.14, 0.108, 0.062) * (1.0 + 0.3 * crease), pack);
      col = mix(col, flesh * 0.9, hand);
      rough = mix(0.96, 0.7, boot);
    }
    metal = 0.0;
    bump = 0.05;
    dust *= 0.5;
    mud *= 0.3;
  } else if (${is(SKIN.rifle)}) {
    // 步槍：前面一截槍管，後面木托，槍機一段是鋼的
    float down = vSkinPart.z;
    float grain = texture(uDetail, vec3(at.z / 1.2, at.x * 9.0, ${G}), 0.0).b * 2.0 - 1.0;
    float metalPart = max(1.0 - smoothstep(0.2, 0.205 + px, down), smoothstep(0.5, 0.505, down) * (1.0 - smoothstep(0.6, 0.605 + px, down)) * step(0.3, N.y));
    col = mix(vec3(0.115, 0.06, 0.028) * (1.0 + 0.35 * grain), vec3(0.03, 0.031, 0.033), metalPart);
    rough = mix(0.6, 0.42, metalPart);
    metal = 0.4 * metalPart;
    dust *= 0.4;
    mud *= 0.2;
  } else if (${is(SKIN.mortarTube)}) {
    // 迫擊砲：漆成綠的管子，砲口一圈磨亮的箍、中間固定腳架的箍，底下一塊座板
    vec3 axis = normalize(vec3(0.0, 1.1, -0.66));
    float along = dot(at - vec3(0.0, 0.0, 0.4), axis);
    bool leg = vSkinSize.x > 0.2;
    col = uSkinPaint[int(vSkinKind.y + 0.5)] * (0.8 + 0.25 * mid.w);
    if (!leg) {
      float hoop = max(smoothstep(1.2, 1.205 + px, along), 1.0 - smoothstep(0.035, 0.04 + px, abs(along - 0.93)));
      col = mix(col, vec3(0.1, 0.098, 0.09), 0.7 * hoop);
      col *= 1.0 - 0.6 * (1.0 - smoothstep(0.008, 0.02 + px, min(abs(along - 1.2), abs(abs(along - 0.93) - 0.045))));
      float bore = length(at - vec3(0.0, 0.0, 0.4) - axis * along);
      if (dot(N, axis) > 0.7) col = mix(col, vec3(0.006), 1.0 - smoothstep(0.042, 0.045 + px, bore));
      col = mix(col, vec3(0.05, 0.045, 0.035), 1.0 - smoothstep(0.08, 0.1, along));
    }
    col = mix(col, vec3(0.13, 0.125, 0.115), 0.3 * edge * seen);
    metal = 0.15;
    rough = 0.62;
    dust *= 0.6;
    mud *= 0.5;
  } else if (${is(SKIN.bars)}) {
    // 直條的水箱罩：深色的水箱前面一根根直條，中間一道橫的
    float slat = abs(fract(vSkinPart.x / 0.046) - 0.5) * 0.046;
    float lit = max(1.0 - smoothstep(0.009, 0.011 + px, slat), 1.0 - smoothstep(0.008, 0.011 + px, abs(vSkinPart.y - 0.72 * vSkinSize.y)));
    float far = smoothstep(0.008, 0.025, px);
    col = mix(vec3(0.01), vec3(0.085, 0.084, 0.078), mix(lit, 0.4, far)) * (1.0 + 0.3 * mid.w);
    skinSlope.x += sign(fract(vSkinPart.x / 0.046) - 0.5) * -0.5 * lit * (1.0 - far);
    metal = 0.15;
    rough = 0.6;
    dust = 0.1 + 0.1 * mid.w;
    mud *= 0.6;
  } else if (SKIN_REST) {
    col *= 0.8;
    rough = 0.1 + 0.2 * smoothstep(0.0, 0.8, mid.w);
    dust *= 1.0;
    mud *= 0.4;
  }

  // 火藥的燻黑沒有光澤，砲閂的油污有
  col = mix(col, vec3(0.017, 0.015, 0.013), soot * 0.82);
  rough = mix(rough, mix(0.92, 0.36, wear), soot * 0.8);
  metal *= 1.0 - max(soot, oil);
  rough = mix(rough, 0.56 + 0.15 * fine.w, oil * (1.0 - soot));
  dust *= 1.0 - 0.7 * soot;

  vec3 soil = mix(vec3(0.118, 0.092, 0.064), vec3(0.052, 0.041, 0.031), grit) * (1.0 + 0.3 * fine.w);
  col = mix(col, mix(vec3(0.17, 0.142, 0.104), soil, grit), clamp(dust, 0.0, 0.5));
  col = mix(col, soil, mud);
  rough = mix(rough, 0.97, clamp(dust * 1.4 + mud, 0.0, 1.0));
  metal *= 1.0 - mud;
  diffuseColor.rgb = max(col, vec3(0.0)) * mix(0.25, 1.0, skinAo);
  roughnessFactor = clamp(rough, 0.08, 1.0);
#ifdef USE_ENVMAP
  metalnessFactor = metal;
#endif
  skinSlope += (fine.xyz + 0.6 * mid.xyz) * bump + fine.xyz * 0.12 * mud;
}
`

const NORMAL = `
if (uGroundSkin > 0.5) {
  vec3 tilt = vSkinTurn * skinSlope;
  normal = normalize(normal - tilt + normal * dot(tilt, normal));
}`

/** 遮蔽的地方少映一些天空；帆布背光時陽光透過來 */
const LIGHT = `
reflectedLight.indirectSpecular *= skinAo;
#if NUM_DIR_LIGHTS > 0
reflectedLight.directDiffuse += directionalLights[0].color * BRDF_Lambert(material.diffuseColor)
  * (skinThrough * max(0.0, 0.25 - dot(normal, directionalLights[0].direction)));
#endif`

/** 凸塊下緣的髒離那條線最遠多遠，m：著色器裡往下拖 0.27、旁邊 0.05、離面 0.14。小於這個距離的話痕跡會被切掉一截 */
const LUMP_REACH = 0.32

/** 體積圖：已載入的每一支 GLB 一格。只在第一次編譯材質時算一次 */
let volume: { texture: Data3DTexture; lumps: DataTexture; cells: Vector4[]; mud: Vector4[]; rim: Vector4[]; door: Vector4[]; pane: Vector4[]; star: Vector4[]; mark: Color[]; serial: Vector4[]; paint: Color[]; count: number } | null = null

function skinUniforms(): NonNullable<typeof volume> {
  const models = groundSkinModels()
  if (volume !== null && volume.count === models.length) return volume
  volume?.texture.dispose()
  volume?.lumps.dispose()
  const edges = new Float32Array(SKIN_LUMPS * 2 * SKIN_CELLS * 4)
  const W = V.x * V.columns, H = V.y * V.rows
  const data = new Uint8Array(W * H * V.z * 4)
  const cells = Array.from({ length: SKIN_CELLS }, () => new Vector4(0, 0, 0, 1))
  const mud = Array.from({ length: SKIN_CELLS }, () => new Vector4())
  const rim = Array.from({ length: SKIN_CELLS }, () => new Vector4())
  const paint = Array.from({ length: SKIN_CELLS }, () => new Color())
  const door = Array.from({ length: SKIN_CELLS }, () => new Vector4())
  const pane = Array.from({ length: SKIN_CELLS }, () => new Vector4())
  const star = Array.from({ length: SKIN_CELLS }, () => new Vector4())
  const mark = Array.from({ length: SKIN_CELLS }, () => new Color(0.5, 0.49, 0.45))
  const serial = Array.from({ length: SKIN_CELLS }, () => new Vector4())
  for (const { layout, parts } of models) {
    const block = skinVolume(parts, layout)
    lumpStains(parts, layout.spec).slice(0, SKIN_LUMPS).forEach((s, i) => {
      const mid = s.from.map((v, k) => (v + s.to[k]!) / 2), half = s.to.map((v, k) => v - mid[k]!)
      edges.set([...mid, Math.hypot(...half) + LUMP_REACH, ...half, 0], (layout.cell * SKIN_LUMPS * 2 + i * 2) * 4)
    })
    const x0 = (layout.cell % V.columns) * V.x, y0 = Math.floor(layout.cell / V.columns) * V.y
    for (let z = 0; z < V.z; z++) {
      for (let y = 0; y < V.y; y++) {
        const from = (z * V.y + y) * V.x * 4
        data.set(block.subarray(from, from + V.x * 4), ((z * H + y0 + y) * W + x0) * 4)
      }
    }
    cells[layout.cell]!.set(...layout.origin, layout.step)
    mud[layout.cell]!.set(layout.mud, layout.spec.used ?? 0, layout.spec.star?.ringed === true ? 1 : 0, layout.spec.grubby ?? 0)
    paint[layout.cell]!.set(layout.spec.paint)
    rim[layout.cell]!.set(layout.spec.rim ?? 0, layout.spec.door?.sill ?? 0, layout.spec.door?.rake ?? 0, layout.spec.rimPainted === true ? 1 : 0)
    const s = layout.spec.star, id = layout.spec.serial
    if (s !== undefined) star[layout.cell]!.set(s.y, s.z, s.cross === true ? -s.r : s.r, s.hood ?? 1e3)
    if (s?.color !== undefined) mark[layout.cell]!.set(s.color)
    if (id !== undefined) serial[layout.cell]!.set(id.y, id.z, id.height, id.number)
    const glass = layout.spec.door?.pane
    if (glass !== undefined) pane[layout.cell]!.set(...glass.z, ...glass.y)
    if (layout.spec.door !== undefined) door[layout.cell]!.set(...layout.spec.door.z, ...layout.spec.door.y)
  }
  const texture = new Data3DTexture(data, W, H, V.z)
  texture.format = RGBAFormat
  texture.type = UnsignedByteType
  texture.minFilter = texture.magFilter = LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  const lumps = new DataTexture(edges, SKIN_LUMPS * 2, SKIN_CELLS, RGBAFormat, FloatType)
  lumps.needsUpdate = true
  volume = { texture, lumps, cells, mud, rim, door, pane, star, mark, serial, paint, count: models.length }
  return volume
}

/** 替車輛與地面砲的材質裝上表面。材質不能已經有 `onBeforeCompile`；幾何要有 `skinAt`、`skinKind`（`glb.ts`）。`lit` = 探照燈的鏡面發亮；`program` 只畫那幾種零件 */
export function installGroundSkin(m: MeshStandardMaterial, lit = false, program?: GroundProgram): void {
  registerReflective(m, 'paint')
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    const v = skinUniforms()
    shader.uniforms['uDetail'] = groundDetailUniforms(4)['uDetail']!
    shader.uniforms['uSkinVolume'] = { value: v.texture }
    shader.uniforms['uSkinLumps'] = { value: v.lumps }
    shader.uniforms['uSkinCell'] = { value: v.cells }
    shader.uniforms['uSkinMud'] = { value: v.mud }
    shader.uniforms['uSkinRim'] = { value: v.rim }
    shader.uniforms['uSkinDoor'] = { value: v.door }
    shader.uniforms['uSkinPane'] = { value: v.pane }
    shader.uniforms['uSkinStar'] = { value: v.star }
    shader.uniforms['uSkinMark'] = { value: v.mark }
    shader.uniforms['uSkinSerial'] = { value: v.serial }
    shader.uniforms['uSkinPaint'] = { value: v.paint }
    shader.uniforms['uGroundSkin'] = GROUND_SKIN.on
    shader.uniforms['uSkinLit'] = { value: lit ? 1 : 0 }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${programDefines(program)}\n${PARS}`)
      .replace('#include <normal_fragment_begin>', `${SURFACE}#include <normal_fragment_begin>`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${LIGHT}`)
  }
  m.customProgramCacheKey = () => `${key()}:groundSkin:${program ?? 'all'}`
}
