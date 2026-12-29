import {
  BackSide, BufferAttribute, CustomBlending, DstColorFactor, GreaterDepth, LessEqualDepth, Mesh, OneFactor, ShaderMaterial,
  SrcAlphaFactor, SrcColorFactor, Vector2, Vector3, ZeroFactor,
  type BufferGeometry, type Texture,
} from 'three'
import { PIT_ORDER } from './glass'

/**
 * # 座艙玻璃上的雨水
 *
 * 水釘在玻璃上，順著氣流往機尾刷：擋風玻璃上往上、往兩旁散開，側窗上往後走。轉頭時水留在玻璃上。
 *
 * 玻璃上的位置用兩個數字記：繞機身軸的角度（哪一道）與沿著氣流走了多遠。角度不變的線在側窗上
 * 就是往後的直線，在擋風玻璃上是由下往外的放射線，跨過窗框也接得起來。位置取平滑曲面上的那一點
 * （`curved`）：玻璃是一片片平面拼的，照平面算的話水痕到了交界會折一下。
 *
 * 窗框的背風面會積一點水：氣流翻過窗框之後，緊貼著框的那一條是停滯的（`shelter`）。
 *
 * 分兩次畫，深度都推到最遠，照底下有沒有自己的機身分開，【同一個像素只算一次水】：
 * - 後面是世界：折射與明暗一起。折射讀世界那張畫面，機身上不能這樣畫，不然水痕底下的機首會變成
 *   後面的地面
 * - 後面是自己的機身：只有明暗，底下是什麼就乘什麼
 *
 * 世界那張畫面讀不到時，明暗畫滿整片玻璃。
 */

/** 空速 100 m/s 時，水在玻璃上一秒走多遠，m */
const DRAG = 3.2
/** 沒有空速時一秒走多遠，m */
const CREEP = 0.05
/** 窗框後面的積水一秒換幾次：沒有空速時、空速每 100 m/s 再加多少 */
const SHED_STILL = 0.3
const SHED = 3.4
/** 背風的玻璃上，水珠一秒滑多遠，m */
const SLIDE = 0.02
/** 同一道上，每隔這麼遠最多一條水痕，m */
const SLOT = 0.55
/** 機身軸在眼睛底下多遠，m。要低於玻璃下緣，不然水痕會在玻璃中間聚成一點 */
const AXIS_DROP = 0.38
/** 走過的格數與換過的次數到這裡歸零：太大時著色器的精度不夠。要是 8 的倍數，見 `pace` */
const WRAP = 1024

const VERTEX = /* glsl */ `
uniform vec2 uAxis;
uniform bool uBehind;
attribute vec3 curved, rim;
attribute float shelter;
varying vec3 vP, vN;
varying vec2 vAlong, vAcross;
varying float vLean, vNear, vShelter;
void main() {
  vNear = rim.x; vShelter = shelter;
  vP = curved; vN = normal;
  vec2 d = curved.xy - uAxis;
  vec2 o = d / max(length(d), 1e-3);
  vec3 turn = vec3(o.y, -o.x, 0.0);
  vec3 along = normalize(cross(normal, turn));
  along *= along.z + dot(along.xy, o) < 0.0 ? -1.0 : 1.0;
  vec3 across = cross(along, normal);
  across *= dot(across, turn) < 0.0 ? -1.0 : 1.0;
  vLean = max(0.35, dot(across, turn));
  vAlong = (modelViewMatrix * vec4(along, 0.0)).xy;
  vAcross = (modelViewMatrix * vec4(across, 0.0)).xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #ifdef REFRACT
    gl_Position.z = gl_Position.w;
  #else
    if (uBehind) gl_Position.z = gl_Position.w;
  #endif
}`

/**
 * - `streaks`、`beads`、`pool` 回傳：橫向斜度、縱向斜度、蓋住多少
 * - `pace`：每一道的快慢不同。是八分之幾，`uTravel` 歸零時才剛好差整數格（`pool` 的快慢也是）
 * - `pixel`：一個像素橫跨玻璃多寬，m。【水不能畫得比它細】會斷成一排點；改成畫滿它、照比例變淡
 * - `lee`：背風的玻璃，水珠黏在上面
 */
const FRAGMENT = /* glsl */ `
uniform vec2 uAxis;
uniform float uTravel, uSlide, uTime, uGust;
#ifdef REFRACT
uniform sampler2D uWorld;
#endif
varying vec3 vP, vN;
varying vec2 vAlong, vAcross;
varying float vLean, vNear, vShelter;
float pixel;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(float x, float k) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(vec2(i, k)), hash(vec2(i + 1.0, k)), f); }

vec3 streaks(float turn, float s, float r, float lanes, float seed, float amount) {
  float u = turn * lanes + seed, id = mod(floor(u), lanes) + seed * 131.0;
  float pace = (5.0 + floor(hash(vec2(id, 3.0)) * 8.0)) / 8.0;
  float w = s / ${SLOT.toFixed(2)} - uTravel * pace + hash(vec2(id, 5.0)) * 7.0;
  float n = floor(w), pick = hash(vec2(id, n));
  float show = smoothstep(pick - 0.06, pick + 0.06, amount);
  if (show <= 0.0) return vec3(0.0);
  float a = hash(vec2(id + 17.0, n)), b = hash(vec2(id + 41.0, n));
  float back = (0.94 - fract(w)) * ${SLOT.toFixed(2)}, len = mix(0.12, 0.44, a);
  float lane = 6.2831853 / lanes * r / vLean;
  float size = min(mix(0.0012, 0.0034, b * b), lane * 0.2);
  float t = back / len;
  if (t > 1.0 || back < -size) return vec3(0.0);
  float body = size * mix(0.9, 0.35, clamp(t, 0.0, 1.0)) * (0.6 + 0.8 * noise(back * 60.0, id + n));
  float blunt = max(0.0, (size - back) / (2.0 * size)), wide = body * sqrt(max(0.0, 1.0 - blunt * blunt));
  float sway = (noise(back * 26.0, id - n) - 0.5) * size * 1.6 * smoothstep(0.0, 0.05, back);
  float drawn = max(wide, pixel), x = ((fract(u) - 0.5 - (a - 0.5) * 0.5) * lane - sway) / drawn;
  float inside = 1.0 - x * x;
  if (inside <= 0.0) return vec3(0.0);
  float gap = mix(1.0, smoothstep(0.15, 0.4, noise(back * 32.0, id + n + 7.0)), smoothstep(0.02, 0.08, back));
  return vec3(x, 0.0, smoothstep(0.0, 0.6, inside) * gap * mix(1.0, 0.45, t) * show * wide / drawn);
}

vec3 beads(float turn, float s, float r, float amount) {
  const float LANES = 150.0, STEP = 0.034;
  float u = turn * LANES, id = mod(floor(u), LANES), w = (s - uSlide) / STEP + hash(vec2(id, 11.0)) * 9.0, n = floor(w);
  // 每一格的水珠過幾秒換一顆
  float life = uTime / mix(4.0, 9.0, hash(vec2(id, n + 3.0))) + hash(vec2(id + 5.0, n)), era = mod(floor(life), 64.0);
  float pick = hash(vec2(id + era * 7.0, n));
  if (pick > amount) return vec3(0.0);
  float a = hash(vec2(id + era, n + 13.0)), b = hash(vec2(id + 29.0, n + era)), size = mix(0.0014, 0.0042, a * a * a), drawn = max(size, pixel);
  vec2 at = vec2((fract(u) - 0.5 - (b - 0.5) * 0.4) * 6.2831853 / LANES * r / vLean, (fract(w) - 0.5 - (a - 0.5) * 0.4) * STEP) / drawn;
  float inside = 1.0 - dot(at, at), old = fract(life);
  if (inside <= 0.0) return vec3(0.0);
  return vec3(at, smoothstep(0.0, 0.5, inside) * smoothstep(0.0, 0.03, old) * (1.0 - smoothstep(0.85, 1.0, old)) * size * size / (drawn * drawn));
}

// 窗框背風面的積水：鼓起來、被風扯離窗框往後甩掉，同一個地方馬上又冒下一顆。
// 【沿著框的位置只看角度】乘上離軸多遠的話，上面的玻璃往後越來越高，水會斜成一根一根的
vec3 pool(float turn, float r, float cells, float seed, float most) {
  float u = turn * cells + seed, id = mod(floor(u), cells) + seed * 91.0;
  float life = uGust * (6.0 + floor(hash(vec2(id, 71.0)) * 8.0)) / 8.0 + hash(vec2(id, 72.0)), t = fract(life), era = floor(life);
  if (hash(vec2(id, era)) > 0.62) return vec3(0.0);
  float a = hash(vec2(id + 19.0, era)), b = hash(vec2(id + 53.0, era));
  float gone = max(0.0, t - 0.45) / 0.55;
  float tall = most * mix(0.45, 1.0, b) * smoothstep(0.0, 0.4, t) * smoothstep(0.2, 0.6, vShelter);
  tall *= 1.0 + 0.12 * sin(uTime * 38.0 + a * 40.0);
  float head = gone * gone * 0.09, reach = vNear < head ? tall + gone * 0.05 : tall * mix(1.0, 0.4, gone);
  float wide = mix(0.55, 0.95, a) * mix(1.0, 0.16, smoothstep(0.0, 0.45, gone));
  float drawn = max(wide, pixel * cells * vLean / (3.1415927 * r));
  vec2 at = vec2(((fract(u) - 0.5) * 2.0 - (b - 0.5) * 0.5 * gone) / drawn, (vNear - head) / max(reach, 1e-5));
  float inside = 1.0 - dot(at, at);
  if (inside <= 0.0) return vec3(0.0);
  return vec3(at, smoothstep(0.0, 0.45, inside) * (1.0 - smoothstep(0.6, 1.0, gone)) * wide / drawn);
}

// 疊上一層：斜度照各自的濃淡平均。只取濃的那一層的話，兩道水交界會有一條硬邊
void add(inout vec3 w, inout float sum, vec3 more) {
  sum += more.z;
  if (more.z > 0.0) w = vec3(mix(w.xy, more.xy, more.z / sum), max(w.z, more.z));
}

void main() {
  vec2 d = vP.xy - uAxis;
  float r = length(d), turn = atan(d.x, d.y) / 6.2831853 + 0.5, s = vP.z + r;
  vec2 dx = dFdx(d), dy = dFdy(d);
  pixel = (abs(dx.x * d.y - dx.y * d.x) + abs(dy.x * d.y - dy.y * d.x)) / max(r * vLean, 1e-4);
  float lee = smoothstep(0.02, 0.25, normalize(vN).z);
  float wet = smoothstep(0.08, 0.25, r);
  float blown = wet * (1.0 - lee);
  vec3 w = vec3(0.0);
  float sum = 0.0;
  // 【只算用得到的】整片玻璃都算的話，成本大半花在沒有水的地方
  if (blown > 0.0) {
    add(w, sum, streaks(turn, s, r, 170.0, 0.0, 0.52 * blown));
    add(w, sum, streaks(turn, s, r, 113.0, 0.37, 0.46 * blown));
  }
  if (lee > 0.0) add(w, sum, beads(turn, s, r, 0.4 * wet * lee));
  if (vShelter > 0.2 && vNear < 0.0999) {
    add(w, sum, pool(turn, r, 150.0, 0.0, 0.0125));
    add(w, sum, pool(turn, r, 330.0, 0.43, 0.0075));
  }
  if (w.z <= 0.003) discard;
  vec2 slope = w.x * vAcross + w.y * vAlong;
  // 水是倒過來的小透鏡：上緣照到暗的地面，下緣照到亮的天空。1 = 不變
  float light = -0.42 * slope.y + 0.16 * slope.x - 0.2 * smoothstep(0.6, 1.0, length(slope));
  light = pow(max(0.05, 1.0 + 2.3 * light * w.z), 0.4545);
  #ifdef REFRACT
    vec2 size = vec2(textureSize(uWorld, 0));
    vec2 at = gl_FragCoord.xy / size - slope * w.z * 0.09 * vec2(size.y / size.x, 1.0);
    gl_FragColor = vec4(texture2D(uWorld, clamp(at, 0.001, 0.999)).rgb * w.z, 1.0 - w.z) * light;
  #else
    gl_FragColor = vec4(vec3(0.5 * light), 0.5);
  #endif
}`

/**
 * 每個頂點旁邊的窗框在氣流的哪一側：1 = 正上游（這裡是背風面）、0 = 順著氣流、負的 = 下游。
 * 就是「離窗框多遠」順著氣流的變化率。
 */
export function glassShelter(geometry: BufferGeometry, axisY: number): Float32Array {
  const p = geometry.getAttribute('position'), rim = geometry.getAttribute('rim'), index = geometry.index!
  const out = new Float32Array(p.count), area = new Float32Array(p.count)
  const a = new Vector3(), e1 = new Vector3(), e2 = new Vector3(), n = new Vector3(), grad = new Vector3(), t = new Vector3()
  for (let i = 0; i < index.count; i += 3) {
    const k = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const
    const f0 = rim.getX(k[0]), f1 = rim.getX(k[1]) - f0, f2 = rim.getX(k[2]) - f0
    if (f1 === 0 && f2 === 0) continue
    a.fromBufferAttribute(p, k[0])
    e1.fromBufferAttribute(p, k[1]).sub(a)
    e2.fromBufferAttribute(p, k[2]).sub(a)
    n.crossVectors(e1, e2)
    const size = n.length()
    if (size < 1e-9) continue
    grad.crossVectors(e2, n).multiplyScalar(f1).add(t.crossVectors(n, e1).multiplyScalar(f2)).divideScalar(size * size)
    // 氣流的方向，與著色器的 `along` 同一條
    const r = Math.max(1e-3, Math.hypot(a.x, a.y - axisY)), ox = a.x / r, oy = (a.y - axisY) / r
    t.set(oy, -ox, 0).crossVectors(n, t).normalize()
    if (t.z + t.x * ox + t.y * oy < 0) t.negate()
    const s = grad.dot(t) * size
    for (const v of k) { out[v]! += s; area[v]! += size }
  }
  for (let i = 0; i < out.length; i++) if (area[i]! > 0) out[i]! /= area[i]!
  return out
}

export interface GlassRain {
  readonly meshes: readonly Mesh[]
  /** 每幀一次。`airspeed` 是真空速，m/s；沒下雨就不畫 */
  update(raining: boolean, airspeed: number, seconds: number): void
  /** 每次畫之前：世界那張畫面；null = 讀不到，只畫明暗 */
  setWorld(world: Texture | null): void
  dispose(): void
}

/** @param geometry 玻璃的網格（`glassGeometry.ts`），由呼叫端釋放 */
export function createGlassRain(geometry: BufferGeometry, eye: readonly [number, number, number]): GlassRain {
  const axisY = eye[1] - AXIS_DROP
  geometry.setAttribute('shelter', new BufferAttribute(glassShelter(geometry, axisY), 1))
  const uniforms = {
    uAxis: { value: new Vector2(0, axisY) },
    uTravel: { value: 0 }, uSlide: { value: 0 }, uTime: { value: 0 }, uGust: { value: 0 }, uWorld: { value: null as Texture | null },
    uBehind: { value: false },
  }
  const refract = new ShaderMaterial({
    side: BackSide, toneMapped: false, transparent: false, depthWrite: false,
    // 輸出 + 底色 × 輸出的 alpha
    blending: CustomBlending, blendSrc: OneFactor, blendDst: SrcAlphaFactor,
    blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
    defines: { REFRACT: 1 },
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
  })
  const shade = new ShaderMaterial({
    side: BackSide, toneMapped: false, transparent: false, depthWrite: false,
    // 底色 × 2 × 輸出
    blending: CustomBlending, blendSrc: DstColorFactor, blendDst: SrcColorFactor,
    blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
  })
  const bent = new Mesh(geometry, refract), lit = new Mesh(geometry, shade)
  // 折射蓋掉底下的東西，要在螺旋槳殘影之前；髒污在玻璃裡面，疊在水上
  bent.renderOrder = PIT_ORDER.prop - 0.5
  lit.renderOrder = PIT_ORDER.glass - 0.5
  bent.visible = lit.visible = false
  let falling = false
  return {
    meshes: [bent, lit],
    update(raining, airspeed, seconds) {
      falling = raining
      lit.visible = raining
      if (!raining) { bent.visible = false; return }
      uniforms.uTravel.value = (uniforms.uTravel.value + (CREEP + DRAG * airspeed / 100) * seconds / SLOT) % WRAP
      uniforms.uGust.value = (uniforms.uGust.value + (SHED_STILL + SHED * airspeed / 100) * seconds) % WRAP
      uniforms.uSlide.value = (uniforms.uSlide.value + SLIDE * seconds) % 100
      uniforms.uTime.value = (uniforms.uTime.value + seconds) % 3600
    },
    setWorld(world) {
      uniforms.uWorld.value = world
      bent.visible = falling && world !== null
      uniforms.uBehind.value = world !== null
      shade.depthFunc = world !== null ? GreaterDepth : LessEqualDepth
    },
    dispose() {
      refract.dispose()
      shade.dispose()
    },
  }
}
