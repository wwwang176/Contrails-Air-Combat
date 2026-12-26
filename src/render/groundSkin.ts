import {
  Color, Data3DTexture, LinearFilter, RGBAFormat, UnsignedByteType, Vector4, type MeshStandardMaterial,
} from 'three'
import { registerReflective } from './environment'
import { groundSkinModels } from './geometry/ground/glb'
import { HUE } from './geometry/ground/palette'
import { SKIN, SKIN_CELLS, SKIN_VOLUME, skinVolume } from './geometry/ground/skin'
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
const is = (k: number): string => `abs(vSkinKind.x - ${k.toFixed(1)}) < 0.5`

const VERTEX_PARS = `
attribute vec3 skinAt;
attribute vec2 skinKind;
varying vec3 vSkinAt;
varying vec3 vSkinN;
flat varying vec2 vSkinKind;
flat varying mat3 vSkinTurn;
`
const VERTEX = `
vSkinAt = skinAt;
vSkinN = normal;
vSkinKind = skinKind;
// 模型座標轉到鏡頭座標。合批時每個零件（轉動的砲塔）的旋轉在合批矩陣裡
vSkinTurn = normalMatrix;
#ifdef USE_BATCHING
vSkinTurn = normalMatrix * mat3(batchingMatrix);
#endif
`

const PARS = `
varying vec3 vSkinAt;
varying vec3 vSkinN;
flat varying vec2 vSkinKind;
flat varying mat3 vSkinTurn;
uniform highp sampler2DArray uDetail;
uniform highp sampler3D uSkinVolume;
uniform vec4 uSkinCell[${SKIN_CELLS}];
uniform float uSkinMud[${SKIN_CELLS}];
uniform vec3 uSkinPaint[2];
uniform float uGroundSkin;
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
// 三個方向各讀一次再照朝向混：曲面上不會有接縫。xyz 是坡度，w 是深淺
vec4 skinNoise(vec3 p, vec3 w, float layer) {
  vec3 a = texture(uDetail, vec3(p.zy, layer)).rgb * 2.0 - 1.0;
  vec3 b = texture(uDetail, vec3(p.xz, layer)).rgb * 2.0 - 1.0;
  vec3 c = texture(uDetail, vec3(p.xy + 0.37, layer)).rgb * 2.0 - 1.0;
  return vec4(vec3(0.0, a.g, a.r) * w.x + vec3(b.r, 0.0, b.g) * w.y + vec3(c.r, c.g, 0.0) * w.z,
    a.b * w.x + b.b * w.y + c.b * w.z);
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
  bool painted = vSkinKind.x < 1.5;
  float rough = roughnessFactor;
  float metal = 0.0;
  float bump = 0.0;
  float grit = 0.0;
  // 塵土落在朝上的面與凹處，泥巴從地面往上濺
  float dust = up * (0.16 + 0.16 * mid.w + 0.12 * big.w) + 0.16 * tuck * (0.7 + 0.6 * mid.w);
  float reach = uSkinMud[int(vSkinKind.y + 0.5)] * (0.72 + 0.5 * big.w + 0.35 * mid.w);
  float mud = (1.0 - smoothstep(0.25 * reach, max(reach, 0.05), at.y)) * (0.68 + 0.2 * tuck);
  float splash = smoothstep(0.3, 0.55, fine.w + 0.3 * mid.w) * (1.0 - smoothstep(0.5 * reach, 1.7 * reach, at.y)) * 0.55 * seen;
  mud = clamp(max(mud, splash) * (1.0 + 0.4 * fine.w), 0.0, 0.85);

  if (painted) {
    vec3 paint = uSkinPaint[int(vSkinKind.x + 0.5)];
    float white = smoothstep(0.35, 0.5, lum);
    // 順著車身往下的水痕：同一個高度讀不同欄
    float across = W.x > W.z ? at.z : at.x;
    float run = texture(uDetail, vec3(across / 1.1 + shift.x, at.y / 11.0 + shift.y, ${G}), 0.5).b * 2.0 - 1.0;
    // 冬季的白漆是刷上去的水性漆：稜邊與常摸到的地方先磨掉，露出底漆
    float worn = white * smoothstep(0.2, 0.52, 0.3 * edge + 0.3 * mid.w + 0.32 * fine.w + 0.24 * big.w + 0.22 * run * side);
    col = mix(col, paint * 1.05, worn * 0.8);
    float bleach = clamp(0.12 + 0.2 * big.w + 0.12 * up, 0.0, 0.4) * (1.0 - 0.6 * white);
    col *= 1.0 + 0.2 * big.w + 0.12 * mid.w + 0.05 * fine.w;
    // 曬淡的漆往偏黃的灰走：映著藍天，純灰看起來是藍的
    col = mix(col, vec3(1.36, 1.24, 0.98) * dot(col, vec3(0.2126, 0.7152, 0.0722)), bleach);
    // 斷斷續續的才像水痕，整面都是會變成木紋
    float drip = smoothstep(0.2, 0.75, run) * side * smoothstep(-0.15, 0.45, mid.w + 0.5 * big.w);
    col *= 1.0 - drip * mix(0.3, 0.2, white);
    // 鏽從掉漆的地方滲出來，順著水痕往下流
    float rust = smoothstep(0.42, 0.8, 0.34 * edge + 0.3 * wear + 0.42 * mid.w + 0.3 * big.w + 0.3 * fine.w + 0.3 * run * side);
    col = mix(col, vec3(0.135, 0.062, 0.028) * (1.0 + 0.5 * fine.w), rust * 0.62);
    // 掉漆：稜邊上一點一點的深色，邊緣一圈磨亮
    float bare = 0.55 * edge + 0.36 * wear + 0.55 * fine.w + 0.25 * mid.w;
    float chip = smoothstep(0.64, 0.84, bare) * seen;
    // 踩踏的地方整片變髒變薄；掉漆的周圍有一圈鏽色
    col = mix(col, col * vec3(0.7, 0.64, 0.57), wear * smoothstep(-0.5, 0.5, mid.w + 0.6 * fine.w) * 0.75);
    col = mix(col, vec3(0.15, 0.072, 0.034), smoothstep(0.36, 0.72, bare) * 0.6);
    col = mix(col, col * 1.22 + 0.006, 0.6 * edge * seen * (1.0 - white));
    // 常踩常摸的地方磨到發亮的鋼，其他地方是暗的鏽底
    col = mix(col, mix(vec3(0.06, 0.044, 0.034), vec3(0.14, 0.13, 0.117), wear), chip * 0.75);
    metal = (0.35 + 0.35 * wear) * chip;
    rough = 0.72 - 0.12 * big.w - 0.08 * mid.w + 0.1 * white - (0.16 + 0.16 * wear) * chip + 0.1 * drip + 0.15 * rust;
    bump = 0.05;
  } else if (${is(SKIN.steel)}) {
    // 底色偏藍，鋼要接近中性的灰
    col = mix(col, vec3(1.14, 1.0, 0.84) * lum, 0.9);
    float rust = smoothstep(-0.15, 0.9, mid.w + 0.5 * big.w + 0.3 * fine.w);
    col = mix(col * (1.0 + 0.2 * mid.w), vec3(0.1, 0.05, 0.027), rust * 0.6);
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
    grit = 1.0;
  } else if (${is(SKIN.tire)}) {
    col *= 1.0 + 0.3 * mid.w + 0.25 * fine.w;
    rough = 0.92;
    bump = 0.06;
    dust *= 0.4;
    mud *= 0.55;
    grit = 1.0;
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
  } else {
    col *= 0.8;
    rough = 0.1 + 0.2 * smoothstep(0.0, 0.8, mid.w);
    dust *= 1.0;
    mud *= 0.4;
  }

  // 火藥的燻黑沒有光澤，砲閂的油污有
  col = mix(col, vec3(0.017, 0.015, 0.013), soot * 0.82);
  rough = mix(rough, mix(0.92, 0.36, wear), soot * 0.8);
  metal *= 1.0 - soot;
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

/** 體積圖：已載入的每一支 GLB 一格。只在第一次編譯材質時算一次 */
let volume: { texture: Data3DTexture; cells: Vector4[]; mud: number[]; count: number } | null = null

function skinUniforms(): NonNullable<typeof volume> {
  const models = groundSkinModels()
  if (volume !== null && volume.count === models.length) return volume
  volume?.texture.dispose()
  const W = V.x * V.columns, H = V.y * V.rows
  const data = new Uint8Array(W * H * V.z * 4)
  const cells = Array.from({ length: SKIN_CELLS }, () => new Vector4(0, 0, 0, 1))
  const mud = new Array<number>(SKIN_CELLS).fill(0)
  for (const { layout, parts } of models) {
    const block = skinVolume(parts, layout)
    const x0 = (layout.cell % V.columns) * V.x, y0 = Math.floor(layout.cell / V.columns) * V.y
    for (let z = 0; z < V.z; z++) {
      for (let y = 0; y < V.y; y++) {
        const from = (z * V.y + y) * V.x * 4
        data.set(block.subarray(from, from + V.x * 4), ((z * H + y0 + y) * W + x0) * 4)
      }
    }
    cells[layout.cell]!.set(...layout.origin, layout.step)
    mud[layout.cell] = layout.mud
  }
  const texture = new Data3DTexture(data, W, H, V.z)
  texture.format = RGBAFormat
  texture.type = UnsignedByteType
  texture.minFilter = texture.magFilter = LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  volume = { texture, cells, mud, count: models.length }
  return volume
}

/** 替車輛與地面砲的材質裝上表面。材質不能已經有 `onBeforeCompile`；幾何要有 `skinAt`、`skinKind`（`glb.ts`） */
export function installGroundSkin(m: MeshStandardMaterial): void {
  registerReflective(m, 'paint')
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey.bind(m)
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    const v = skinUniforms()
    shader.uniforms['uDetail'] = groundDetailUniforms(4)['uDetail']!
    shader.uniforms['uSkinVolume'] = { value: v.texture }
    shader.uniforms['uSkinCell'] = { value: v.cells }
    shader.uniforms['uSkinMud'] = { value: v.mud }
    shader.uniforms['uSkinPaint'] = { value: [new Color(HUE.armyGreen), new Color(HUE.sandYellow)] }
    shader.uniforms['uGroundSkin'] = GROUND_SKIN.on
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${PARS}`)
      .replace('#include <normal_fragment_begin>', `${SURFACE}#include <normal_fragment_begin>`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${LIGHT}`)
  }
  m.customProgramCacheKey = () => `${key()}:groundSkin`
}
