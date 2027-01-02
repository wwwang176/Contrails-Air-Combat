import { CustomBlending, DoubleSide, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector3 } from 'three'
import { DEG } from '../../core/math'
import type { Reticle } from './config'

const n = (v: number): string => v.toFixed(3)
const dir = (deg: number): string => `vec2(${n(Math.cos(deg * DEG))}, ${n(Math.sin(deg * DEG))})`

/** 線的亮度。混合在編碼過的值上做，太高的話疊在天空上會超過光暈門檻，整圈糊成一團光 */
const LINE_GAIN = 0.95

const VERTEX = /* glsl */ `
varying vec3 vP;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

/** 分劃的每一個零件各是一段 0…1 的算式，取最大 */
export function reticleParts(r: Reticle): string[] {
  const gap = r.gap === undefined ? '' : ` * step(${n(r.gap)}, r * abs(sin(mod(ang + 0.3926991, 0.7853982) - 0.3926991)))`
  return [
    ...(r.dot > 0 ? [`clamp((max(${n(r.dot)}, px) - r) / px + 0.5, 0.0, 1.0)`] : []),
    ...r.rings.map((v) => `line(r - ${n(v)})${gap}`),
    ...(r.dashed ?? []).map(([v, count, from]) =>
      `line(r - ${n(v)}) * step(abs(fract((ang - ${n(from * DEG)}) * ${n(count / (2 * Math.PI))} + 0.5) - 0.5), 0.28)`),
    ...(r.spokes ?? []).map(([a, from, to]) => `spoke(p, ${dir(a)}, ${n(from)}, ${n(to)})`),
    ...(r.ticks ?? []).map(([a, step, count, half]) => `rung(p, ${dir(a)}, ${n(step)}, ${n(count)}, ${n(half)})`),
    ...(r.diamonds === undefined ? [] : [0, 1, 2, 3, 4, 5].map((i) =>
      `gem(p, ${dir(30 + i * 60)}, ${r.diamonds!.map(n).join(', ')})`)),
  ]
}

/**
 * 反射瞄準具的玻璃。光環在無限遠：照「視線與機軸的夾角」畫，頭移動時不會跟著玻璃跑。
 *
 * 【線的寬度照 mil 算，比一個像素細就照一個像素畫】不然遠看會斷；反過來抗鋸齒也不會把線撐粗。
 * 線蓋掉九成後面的東西再加上自己的顏色：純加色的話疊在亮的天空上會變成白的。玻璃本身只加一層淡淡的反光。
 */
export function createSightMaterial(r: Reticle): ShaderMaterial {
  return new ShaderMaterial({
    // 【forceSinglePass】預設分兩趟畫、每趟都重查著色器程式；玻璃是平的，只看得到一面
    transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false,
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `
varying vec3 vP;
varying vec2 vUv;
uniform vec3 uForward, uRight, uUp;
float px;
float line(float d) { return clamp((max(${n(r.width / 2)}, px * 0.5) - abs(d)) / px + 0.5, 0.0, 1.0); }
float spoke(vec2 p, vec2 d, float from, float to) {
  float u = dot(p, d);
  return line(p.x * d.y - p.y * d.x) * step(from, u) * step(u, to);
}
float rung(vec2 p, vec2 d, float s, float count, float h) {
  float u = dot(p, d);
  return line(u - clamp(floor(u / s + 0.5), 1.0, count) * s) * step(abs(p.x * d.y - p.y * d.x), h);
}
float gem(vec2 p, vec2 d, float from, float len, float h) {
  float u = dot(p, d) - from - len * 0.5;
  return 1.0 - smoothstep(1.0 - px * 0.5 / h, 1.0 + px * 0.5 / h, abs(u) / (len * 0.5) + abs(p.x * d.y - p.y * d.x) / h);
}
void main() {
  vec3 v = normalize(vP - cameraPosition);
  float ahead = dot(v, uForward);
  vec2 p = vec2(dot(v, uRight), dot(v, uUp)) / max(ahead, 1e-3) * 1000.0;
  px = max(max(fwidth(p.x), fwidth(p.y)), 1e-4);
  float r = length(p), ang = atan(p.y, p.x), a = 0.0;
  ${reticleParts(r).map((v) => `a = max(a, ${v});`).join('\n  ')}
  a *= step(0.0, ahead);
  vec2 e = min(vUv, 1.0 - vUv);
  float edge = 1.0 - smoothstep(0.0, 0.03, min(e.x, e.y));
  gl_FragColor = vec4(vec3(${r.color.map(n).join(', ')}) * a * ${n(LINE_GAIN)} + vec3(0.05, 0.065, 0.07) * (0.3 + edge), a * 0.92);
}`,
    uniforms: { uForward: { value: new Vector3() }, uRight: { value: new Vector3() }, uUp: { value: new Vector3() } },
  })
}
