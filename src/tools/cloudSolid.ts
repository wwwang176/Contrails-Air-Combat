import {
  AddEquation, BackSide, BoxGeometry, Color, CustomBlending, Data3DTexture, FloatType, GLSL3, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, Mesh, NearestFilter, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, RedFormat, RGFormat, RepeatWrapping,
  Scene, ShaderMaterial, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget, type FogExp2, type PerspectiveCamera, type WebGLRenderer,
} from 'three'
import { hash01 } from '../core/hash'
import type { CloudSpec } from '../render/clouds'

/**
 * 立體積雲。只在展示區。
 *
 * 一種雲形是一格一格的「離雲面多遠」（裡面是負的），視線在空的地方一次跨過去，碰到雲才走細步。
 * 雲不動，所以太陽穿過多少雲、看得到多少天空都先算好存成另一份，換時段才重算。
 * 全部的雲先由遠到近疊到一張小圖再貼回畫面。飛機的距離另外先畫一張：視線走到飛機就停，
 * 所以飛機在雲裡會慢慢變淡，不會整架跳到雲前或雲後。
 */

const NX = 128, NY = 64, NZ = 128, SHAPES = 3
const LX = 64, LZ = 64, LY = NY / 2
/** 盒子半寬、底、高，倍雲的半徑；一格 0.02 倍半徑 */
const HALF = 1.28, LOW = -0.1, TALL = 1.28, CELL = 0.02
/** 距離存到正負多少，倍半徑 */
const BAND = 0.16
/** 每走一個半徑的濃雲擋光多少 */
const SIGMA = 9
/** 擋光存成 exp(−擋光 × 這個)，暗處才有位數 */
const KEEP = 0.2
const LAYER = 7
/** 整層的雲往外畫多遠，倍半徑 */
const FAR_SHEET = 32

interface Shape { sdf: Float32Array }

function buildShape(seed: number): Shape {
  let n = seed * 5077
  const rnd = (): number => hash01(++n)
  const balls: number[] = []
  const put = (x: number, y: number, z: number, r: number, level: number): void => {
    balls.push(x, y, z, r)
    if (level === 2) return
    const kids = level === 0 ? 13 : 6
    for (let k = 0; k < kids; k++) {
      const a = rnd() * Math.PI * 2, up = -0.15 + 1.15 * rnd(), flat = Math.sqrt(Math.max(0, 1 - up * up)), s = r * (0.28 + 0.2 * rnd())
      put(x + Math.cos(a) * flat * r * 0.86, y + up * r * 0.86, z + Math.sin(a) * flat * r * 0.86, s, level + 1)
    }
  }
  const lean = rnd() * Math.PI * 2, wide = 0.75 + 0.25 * rnd()
  // 黃金角一圈一圈往外排，中間大而高、外圍小而低
  for (let k = 0; k < 24; k++) {
    const a = k * 2.39996 + rnd() * 0.5 + lean, far = Math.sqrt((k + 0.5) / 24) * 0.86, r = (0.36 - 0.24 * far) * (0.75 + 0.5 * rnd())
    put(Math.cos(a) * far, r * 0.35 + (1 - far * far) * 0.26 * rnd(), Math.sin(a) * far * wide, r, 0)
  }
  for (let k = 0; k < 2; k++) put(Math.cos(lean + k * 2) * 0.2, 0.42 + 0.14 * rnd(), Math.sin(lean + k * 2) * 0.2, 0.2 + 0.08 * rnd(), 0)

  const sdf = new Float32Array(NX * NY * NZ).fill(BAND)
  for (let b = 0; b < balls.length; b += 4) {
    const bx = balls[b]!, by = balls[b + 1]!, bz = balls[b + 2]!, r = balls[b + 3]!, reach = r + BAND
    const x0 = Math.max(0, Math.ceil((bx - reach + HALF) / CELL - 0.5)), x1 = Math.min(NX - 1, Math.floor((bx + reach + HALF) / CELL - 0.5))
    const y0 = Math.max(0, Math.ceil((by - reach - LOW) / CELL - 0.5)), y1 = Math.min(NY - 1, Math.floor((by + reach - LOW) / CELL - 0.5))
    const z0 = Math.max(0, Math.ceil((bz - reach + HALF) / CELL - 0.5)), z1 = Math.min(NZ - 1, Math.floor((bz + reach + HALF) / CELL - 0.5))
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5) * CELL + LOW - by, dz = (z + 0.5) * CELL - HALF - bz, q = dy * dy + dz * dz
      for (let x = x0, i = (z * NY + y) * NX + x0; x <= x1; x++, i++) {
        const dx = (x + 0.5) * CELL - HALF - bx, d = Math.sqrt(dx * dx + q) - r
        if (d < sdf[i]!) sdf[i] = d
      }
    }
  }
  // 平底：底面微微起伏
  for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
    const floor = 0.02 + 0.018 * Math.sin(x * 0.13 + seed) * Math.cos(z * 0.11 + seed * 2) + 0.01 * Math.sin(x * 0.31 + z * 0.27)
    for (let y = 0; y < NY; y++) {
      const i = (z * NY + y) * NX + x, d = floor - ((y + 0.5) * CELL + LOW)
      sdf[i] = Math.max(-BAND, Math.min(BAND, Math.max(sdf[i]!, d)))
    }
  }
  return { sdf }
}

/** 鋪滿天空的那一層：一塊接一塊重複，格子高度比單朵少一半 */
const SHEET_NY = 32, SHEET_TALL = SHEET_NY * CELL, SPAN = 2 * HALF
function buildSheet(): Shape {
  let n = 90001
  const rnd = (): number => hash01(++n), sdf = new Float32Array(NX * SHEET_NY * NZ)
  const lumps: number[] = [], side = 7
  for (let i = 0; i < side * side; i++) {
    const x = ((i % side) + 0.15 + 0.7 * rnd()) / side * SPAN, z = (((i / side) | 0) + 0.15 + 0.7 * rnd()) / side * SPAN, r = 0.15 + 0.11 * rnd()
    lumps.push(x, 0.1 + 0.05 * rnd(), z, r)
    for (let k = 0; k < 9; k++) {
      const a = rnd() * Math.PI * 2, up = 0.1 + 0.85 * rnd(), flat = Math.sqrt(1 - up * up)
      lumps.push(x + Math.cos(a) * flat * r * 0.9, 0.12 + up * r * 0.85, z + Math.sin(a) * flat * r * 0.9, r * (0.25 + 0.2 * rnd()))
    }
  }
  for (let z = 0; z < NZ; z++) for (let y = 0; y < SHEET_NY; y++) for (let x = 0; x < NX; x++) sdf[(z * SHEET_NY + y) * NX + x] = Math.abs((y + 0.5) * CELL + LOW - 0.12) - 0.045
  for (let b = 0; b < lumps.length; b += 4) {
    const bx = lumps[b]!, by = lumps[b + 1]!, bz = lumps[b + 2]!, r = lumps[b + 3]!, reach = Math.ceil((r + BAND) / CELL), cx = Math.floor(bx / CELL), cz = Math.floor(bz / CELL)
    for (let gz = cz - reach; gz <= cz + reach; gz++) for (let gx = cx - reach; gx <= cx + reach; gx++) {
      const dx = (gx + 0.5) * CELL - bx, dz = (gz + 0.5) * CELL - bz, q = dx * dx + dz * dz, col = ((gx % NX) + NX) % NX, row = ((gz % NZ) + NZ) % NZ
      if (q > (r + BAND) ** 2) continue
      for (let y = 0; y < SHEET_NY; y++) {
        const dy = (y + 0.5) * CELL + LOW - by, d = Math.sqrt(q + dy * dy) - r, i = (row * SHEET_NY + y) * NX + col
        if (d < sdf[i]!) sdf[i] = d
      }
    }
  }
  for (let z = 0; z < NZ; z++) for (let x = 0; x < NX; x++) {
    const a = x / NX * Math.PI * 2, c = z / NZ * Math.PI * 2, floor = 0.045 + 0.022 * Math.sin(a * 3 + 1.7 * Math.sin(c * 2)) * Math.cos(c * 4) + 0.012 * Math.sin(a * 7 + c * 5)
    for (let y = 0; y < SHEET_NY; y++) {
      const i = (z * SHEET_NY + y) * NX + x
      sdf[i] = Math.max(-BAND, Math.min(BAND, Math.max(sdf[i]!, floor - ((y + 0.5) * CELL + LOW))))
    }
  }
  return { sdf }
}

/** 每一格往太陽、往天空走一趟，記下穿過多少雲 */
function bakeLight(shape: Shape, sun: Vector3, out: Uint8Array<ArrayBuffer>, at: number, LY = NY / 2, wrap = false): void {
  const NY = LY * 2, thick = new Float32Array(LX * LY * LZ)
  for (let z = 0; z < LZ; z++) for (let y = 0; y < LY; y++) for (let x = 0; x < LX; x++) {
    let s = 0
    for (let k = 0; k < 8; k++) s += Math.min(1, Math.max(0, 0.5 - shape.sdf[((z * 2 + (k >> 2)) * NY + y * 2 + ((k >> 1) & 1)) * NX + x * 2 + (k & 1)]! / 0.03))
    thick[(z * LY + y) * LX + x] = s / 8
  }
  const size = CELL * 2
  const through = (x: number, y: number, z: number, dx: number, dy: number, dz: number): number => {
    let sum = 0, t = 0.6, step = 1
    for (let k = 0; k < 26; k++) {
      const fy = y + dy * t, iy = Math.floor(fy)
      let fx = x + dx * t, fz = z + dz * t
      // 左右接起來的那一份從另一邊繞回來；最後一格不內插到對面，差半格看不出來
      if (wrap) { fx -= Math.floor(fx / (LX - 1)) * (LX - 1); fz -= Math.floor(fz / (LZ - 1)) * (LZ - 1) }
      const ix = Math.floor(fx), iz = Math.floor(fz)
      if (ix < 0 || iy < 0 || iz < 0 || ix >= LX - 1 || iy >= LY - 1 || iz >= LZ - 1) break
      const a = fx - ix, b = fy - iy, c = fz - iz, i = (iz * LY + iy) * LX + ix, j = i + LX * LY
      sum += step * ((1 - c) * ((1 - b) * ((1 - a) * thick[i]! + a * thick[i + 1]!) + b * ((1 - a) * thick[i + LX]! + a * thick[i + LX + 1]!))
        + c * ((1 - b) * ((1 - a) * thick[j]! + a * thick[j + 1]!) + b * ((1 - a) * thick[j + LX]! + a * thick[j + LX + 1]!)))
      t += step
      step *= 1.08
    }
    return Math.exp(-sum * size * SIGMA * KEEP)
  }
  const sky = [[0, 1, 0], [0.75, 0.66, 0], [-0.75, 0.66, 0], [0, 0.66, 0.75], [0, 0.66, -0.75]] as const
  for (let z = 0; z < LZ; z++) for (let y = 0; y < LY; y++) for (let x = 0; x < LX; x++) {
    const i = (at + (z * LY + y) * LX + x) * 2
    let open = 0
    for (const [a, b, c] of sky) open += through(x, y, z, a, b, c)
    out[i] = Math.round(through(x, y, z, sun.x, sun.y, sun.z) * 255)
    out[i + 1] = Math.round(open / sky.length * 255)
  }
}

/** 會接起來的細節：一團一團的突起 */
function buildNoise(size: number): Uint8Array<ArrayBuffer> {
  const sum = new Float32Array(size ** 3)
  for (const [cells, share] of [[5, 0.62], [11, 0.38]] as const) {
    const spot = new Float32Array(cells ** 3 * 3).map((_, i) => hash01(i * 13 + cells * 101))
    for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const px = x / size * cells, py = y / size * cells, pz = z / size * cells, cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz)
      let best = 9
      for (let k = 0; k < 27; k++) {
        const gx = cx + k % 3 - 1, gy = cy + ((k / 3) | 0) % 3 - 1, gz = cz + ((k / 9) | 0) - 1
        const s = ((((gz + cells) % cells) * cells + (gy + cells) % cells) * cells + (gx + cells) % cells) * 3
        const dx = gx + spot[s]! - px, dy = gy + spot[s + 1]! - py, dz = gz + spot[s + 2]! - pz, d = dx * dx + dy * dy + dz * dz
        if (d < best) best = d
      }
      sum[(z * size + y) * size + x]! += share * Math.min(1, Math.sqrt(best))
    }
  }
  return Uint8Array.from(sum, (v) => Math.round(Math.min(1, v) * 255))
}

export interface CloudLight { dir: Vector3; sun: Color; sky: Color; ground: Color }

export function createCloudSolid() {
  const from = performance.now()
  const shapes = Array.from({ length: SHAPES }, (_, i) => buildShape(i + 1))
  const far = new Uint8Array(NX * NY * NZ * SHAPES)
  shapes.forEach((s, k) => { for (let i = 0, o = k * NX * NY * NZ; i < s.sdf.length; i++) far[o + i] = Math.round((s.sdf[i]! / BAND * 0.5 + 0.5) * 255) })
  const volume = (data: Uint8Array<ArrayBuffer>, x: number, y: number, z: number, two = false): Data3DTexture => {
    const t = new Data3DTexture(data, x, y, z)
    t.format = two ? RGFormat : RedFormat
    t.type = UnsignedByteType
    t.minFilter = t.magFilter = LinearFilter
    t.unpackAlignment = 1
    t.needsUpdate = true
    return t
  }
  const glow = new Uint8Array(LX * LY * LZ * SHAPES * 2)
  const sdfTex = volume(far, NX, NY, NZ * SHAPES), lightTex = volume(glow, LX, LY, LZ * SHAPES, true), noiseTex = volume(buildNoise(64), 64, 64, 64)
  noiseTex.wrapS = noiseTex.wrapT = noiseTex.wrapR = RepeatWrapping
  const sheet = buildSheet(), sheetGlow = new Uint8Array(LX * SHEET_NY / 2 * LZ * 2)
  const sheetSdf = volume(Uint8Array.from(sheet.sdf, (d) => Math.round((d / BAND * 0.5 + 0.5) * 255)), NX, SHEET_NY, NZ), sheetLit = volume(sheetGlow, LX, SHEET_NY / 2, LZ, true)
  for (const t of [sheetSdf, sheetLit]) t.wrapS = t.wrapR = RepeatWrapping
  const cost = { build: performance.now() - from, light: 0 }

  const target = new WebGLRenderTarget(1, 1, { count: 4, type: HalfFloatType, depthBuffer: false })
  const planeTarget = new WebGLRenderTarget(1, 1, { type: FloatType, format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter })
  const uniforms = {
    uSdf: { value: sdfTex }, uLit: { value: lightTex }, uNoise: { value: noiseTex }, uPlane: { value: planeTarget.texture }, uFlying: { value: 0 },
    uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uSkyColor: { value: new Color() }, uGroundColor: { value: new Color() },
    uFogColor: { value: new Color() }, uFog: { value: 0 }, uPixel: { value: 0.001 }, uScale: { value: 2 },
    /** 細節把雲面推進推出多少（倍半徑）、雲面有多鬆、細節多密 */
    /** 最細的一步，倍半徑 */
    uStep: { value: 0.008 },
    /** 整層的雲多密：越大越滿 */
    uGaps: { value: 0.62 },
    /** 濃度倍率：越小越透明 */
    uDense: { value: 1 },
    uRough: { value: 0.09 }, uLoose: { value: 0.016 }, uGrain: { value: 1.9 },
  }
  const CAP = 256
  const box = new BoxGeometry(2 * HALF, TALL, 2 * HALF).translate(0, LOW + TALL / 2, 0)
  const geometry = new InstancedBufferGeometry()
  geometry.index = box.index
  geometry.setAttribute('position', box.getAttribute('position'))
  const spots = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4), kinds = new InstancedBufferAttribute(new Float32Array(CAP), 1)
  geometry.setAttribute('aSpot', spots)
  geometry.setAttribute('aKind', kinds)
  geometry.instanceCount = 0
  /** `whole` 是鋪滿天空的那一層：盒子跟著鏡頭走，花樣釘在世界上 */
  const marcher = (whole: boolean): ShaderMaterial => new ShaderMaterial({
    glslVersion: GLSL3, uniforms: whole ? { ...uniforms, uSdf: { value: sheetSdf }, uLit: { value: sheetLit } } : uniforms, side: BackSide, depthTest: false, depthWrite: false, transparent: true,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    vertexShader: `
      in vec4 aSpot; in float aKind; out vec3 vAt; flat out vec4 spot; flat out float kind;
      void main() { spot = aSpot; kind = aKind; vAt = aSpot.xyz + position * aSpot.w; gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0); }`,
    fragmentShader: `
      precision highp sampler3D;
      in vec3 vAt; flat in vec4 spot; flat in float kind;
      layout(location = 0) out vec4 oAll; layout(location = 1) out vec4 oFront; layout(location = 2) out vec4 oAllFar; layout(location = 3) out vec4 oFrontFar;
      uniform sampler3D uSdf; uniform sampler3D uLit; uniform sampler3D uNoise; uniform sampler2D uPlane; uniform float uFlying; uniform float uScale;
      uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uSkyColor; uniform vec3 uGroundColor; uniform vec3 uFogColor; uniform float uFog; uniform float uPixel;
      uniform float uRough; uniform float uLoose; uniform float uGrain; uniform float uStep; uniform float uGaps; uniform float uDense;
      ${whole ? `
      vec3 cellOf(vec3 p) { return vec3(p.x / ${SPAN.toFixed(2)}, clamp((p.y - ${LOW.toFixed(2)}) / ${SHEET_TALL.toFixed(2)}, 0.016, 0.984), p.z / ${SPAN.toFixed(2)}); }` : `
      vec3 cellOf(vec3 p) { return vec3(p.x / ${(2 * HALF).toFixed(2)} + 0.5, (p.y - ${LOW.toFixed(2)}) / ${TALL.toFixed(2)}, (clamp(p.z / ${(2 * HALF).toFixed(2)} + 0.5, 0.004, 0.996) + kind) / ${SHAPES.toFixed(1)}); }`}
      float away(vec3 p) { return (textureLod(uSdf, cellOf(p), 0.0).r * 2.0 - 1.0) * ${BAND.toFixed(2)}; }
      void main() {
        float R = spot.w;
        vec3 look = vAt - cameraPosition, rd = normalize(look), ro = (cameraPosition - spot.xyz) / R;
        ${whole ? `
        // 盒子的 xz 相對鏡頭，花樣用世界座標
        vec3 pin = vec3(spot.x / R, 0.0, spot.z / R);
        vec3 low = vec3(-${FAR_SHEET.toFixed(1)}, ${LOW.toFixed(2)}, -${FAR_SHEET.toFixed(1)}), high = vec3(${FAR_SHEET.toFixed(1)}, ${(LOW + SHEET_TALL).toFixed(2)}, ${FAR_SHEET.toFixed(1)});` : `
        vec3 low = vec3(${(-HALF).toFixed(2)}, ${LOW.toFixed(2)}, ${(-HALF).toFixed(2)}), high = vec3(${HALF.toFixed(2)}, ${(LOW + TALL).toFixed(2)}, ${HALF.toFixed(2)});`}
        vec3 a = (low - ro) / rd, b = (high - ro) / rd, n = min(a, b), f = max(a, b);
        float t = max(max(n.x, max(n.y, n.z)), 0.3 / R), stop = min(f.x, min(f.y, f.z));
        if (stop <= t) discard;
        // 附近幾個像素裡最近的飛機；貼回畫面時只有真的是飛機的像素才用這一份
        float plane = 1e9;
        if (uFlying > 0.5) {
          ivec2 q = ivec2(gl_FragCoord.xy * uScale), most = textureSize(uPlane, 0) - 1;
          for (int i = 0; i < 9; i++) { float d = texelFetch(uPlane, clamp(q + ivec2(i % 3 - 1, i / 3 - 1) * int(max(uScale, 1.0)), ivec2(0), most), 0).r; if (d > 0.0) plane = min(plane, d / R); }
        }
        float c = dot(rd, uSun), forward = 0.36 / pow(1.64 - 1.6 * c, 1.5), phase = 0.85 + 0.09 * forward;
        float left = 1.0, dist = 0.0; vec3 sum = vec3(0.0);
        vec4 front = vec4(0.0); float frontFar = 0.0; bool passed = false;
        for (int i = 0; i < ${whole ? 260 : 110}; i++) {
          if (!passed && t > plane) { passed = true; front = vec4(sum, 1.0 - left); frontFar = dist; }
          if (t > stop || left < 0.012) break;
          // 整層的雲越遠步子越大：貼著雲頂看出去要走十幾公里，步子不放大的話步數先用完，遠方會破洞
          float wide = t * uPixel, far = ${whole ? 't' : '0.0'};
          ${whole ? `
          vec3 p = ro + rd * t + pin;
          // 大片的厚薄與挪動：同一塊重複鋪也看不出來，薄到底的地方露出天空
          vec2 big = p.xz * 0.055;
          float swell = textureLod(uNoise, vec3(big, 0.3), 0.0).r, drift = textureLod(uNoise, vec3(big.yx * 0.7, 0.7), 0.0).r;
          p.xz += vec2(swell, drift) * 1.6;
          float d = away(p) + (swell * 0.6 + drift * 0.4 - uGaps) * 0.42;` : `
          vec3 p = ro + rd * t;
          float d = away(p);`}
          if (d > uRough) { t += max(d - uRough * 0.8, max(max(0.012, wide), far * 0.008)); continue; }
          // 底部的細節小一點，雲底才平
          float strong = uRough * mix(0.35, 1.0, smoothstep(0.0, 0.25, p.y));
          vec3 g = p * uGrain + kind * 0.37;
          float bump = textureLod(uNoise, g, 0.0).r;
          bump += (textureLod(uNoise, g * 3.7 + 0.2, 0.0).r - 0.45) * 0.42 * (1.0 - smoothstep(0.004, 0.014, wide));
          // 貼近時再補一層更細的
          bump += (textureLod(uNoise, g * 13.0 + 0.6, 0.0).r - 0.45) * 0.2 * (1.0 - smoothstep(0.0008, 0.003, wide));
          d += (bump - 0.42) * strong * 1.7;
          float loose = max(uLoose, wide * 1.2);
          float step_ = max(mix(uStep, 0.05, 1.0 - left), max(wide * uStep * 190.0, far * 0.004));
          if (d > loose) { t += clamp(d * 0.6, max(max(0.007, wide), far * 0.004), max(max(0.05, wide), far * 0.008)); continue; }
          float thick = smoothstep(loose, -loose * 2.0, d) * ${SIGMA.toFixed(1)} * 1.6 * uDense;
          float gone = exp(-thick * step_), took = left * (1.0 - gone);
          vec2 e = textureLod(uLit, cellOf(p), 0.0).rg;
          // 旁邊朝太陽那一點離雲面多遠：雲團之間的凹縫暗下去
          float nook = clamp((away(p + uSun * 0.05) - away(p)) / 0.05 * 0.5 + 0.5, 0.0, 1.0), cave = clamp(bump * 1.25, 0.0, 1.0);
          float direct = pow(e.x, 5.0) * phase * mix(0.5, 1.0, nook) + 0.34 * pow(e.x, 1.6) + 0.1 * e.x;
          vec3 light = uSunColor * direct * mix(1.08, 0.8, cave) * 0.95 + mix(uGroundColor, uSkyColor, smoothstep(0.1, 0.9, e.y)) * mix(0.55, 1.0, e.y);
          sum += took * light; dist += took * t * R;
          left *= gone;
          t += step_;
        }
        vec4 all = vec4(sum, 1.0 - left);
        if (all.a < 0.003) discard;
        if (!passed) { front = all; frontFar = dist; }
        float mean = dist / max(all.a, 1e-4), haze = 1.0 - exp(-uFog * uFog * mean * mean);
        ${whole ? 'haze = max(haze, smoothstep(3500.0, 14000.0, mean)); float gone2 = 1.0 - smoothstep(13000.0, 16000.0, mean); all *= gone2; front *= gone2; dist *= gone2; frontFar *= gone2;' : ''}
        all.rgb = mix(all.rgb, uFogColor * all.a, haze); front.rgb = mix(front.rgb, uFogColor * front.a, haze);
        oAll = all; oFront = front; oAllFar = vec4(dist, 0.0, 0.0, all.a); oFrontFar = vec4(frontFar, 0.0, 0.0, front.a);
      }`,
  })
  const alone = new Scene(), clouds = new Mesh(geometry, marcher(false))
  const slab = new InstancedBufferGeometry(), slabBox = new BoxGeometry(2 * FAR_SHEET, SHEET_TALL, 2 * FAR_SHEET).translate(0, LOW + SHEET_TALL / 2, 0)
  slab.index = slabBox.index
  slab.setAttribute('position', slabBox.getAttribute('position'))
  const slabSpot = new InstancedBufferAttribute(new Float32Array(4), 4)
  slab.setAttribute('aSpot', slabSpot); slab.setAttribute('aKind', new InstancedBufferAttribute(new Float32Array(1), 1))
  slab.instanceCount = 1
  const cover = new Mesh(slab, marcher(true))
  cover.frustumCulled = false
  cover.visible = false
  alone.add(cover)
  clouds.frustumCulled = false
  alone.add(clouds)
  alone.matrixWorldAutoUpdate = false

  const pasted = new ShaderMaterial({
    glslVersion: GLSL3, transparent: true, premultipliedAlpha: true, depthWrite: false,
    uniforms: {
      uAll: { value: target.textures[0] }, uFront: { value: target.textures[1] }, uAllFar: { value: target.textures[2] }, uFrontFar: { value: target.textures[3] },
      uPlane: uniforms.uPlane, uFlying: uniforms.uFlying,
    },
    vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      in vec2 vUv; out vec4 oColor;
      uniform sampler2D uAll; uniform sampler2D uFront; uniform sampler2D uAllFar; uniform sampler2D uFrontFar; uniform sampler2D uPlane; uniform float uFlying; uniform mat4 projectionMatrix;
      void main() {
        bool plane = uFlying > 0.5 && texelFetch(uPlane, ivec2(gl_FragCoord.xy), 0).r > 0.0;
        vec4 c = plane ? texture(uFront, vUv) : texture(uAll, vUv), f = plane ? texture(uFrontFar, vUv) : texture(uAllFar, vUv);
        if (c.a < 0.004) discard;
        // 雲記的是沿視線的距離，深度要的是正前方的距離；不換算的話畫面越靠邊越遠，會被判成在地面底下
        vec2 side = (vUv * 2.0 - 1.0) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
        float z = -max(f.x / max(f.w, 1e-4) / length(vec3(side, 1.0)), 0.05);
        gl_FragDepth = clamp(0.5 - 0.5 * (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / z, 0.0, 1.0);
        oColor = vec4(sRGBTransferOETF(vec4(c.rgb / c.a, 1.0)).rgb * c.a, c.a);
      }`,
  })
  // 濃的地方補寫距離：之後才畫的半透明東西（螺旋槳、曳光）在雲後面的會被擋住
  const solidPart = pasted.clone()
  solidPart.uniforms = pasted.uniforms
  solidPart.depthWrite = true
  solidPart.colorWrite = false
  solidPart.fragmentShader = pasted.fragmentShader.replace('c.a < 0.004', 'c.a < 0.85')
  const object = new Group(), screen = new PlaneGeometry(2, 2)
  object.name = 'cloudSolid'
  for (const [material, order] of [[pasted, -10], [solidPart, -9.9]] as const) {
    const m = new Mesh(screen, material)
    m.frustumCulled = false
    m.renderOrder = order
    object.add(m)
  }

  const farPlane = new ShaderMaterial({
    vertexShader: 'varying float vZ; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vZ = length(p.xyz); gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying float vZ; void main() { gl_FragColor = vec4(vZ); }',
  })
  let list: readonly CloudSpec[] = [], order: number[] = []
  const full = new Vector2(), oldClear = new Color(), lightKey = new Vector3()
  const scale = { value: 0.5 }
  const planes: { traverse(f: (o: { layers: { enable(n: number): void } }) => void): void; visible: boolean }[] = []

  return {
    object, uniforms, scale, cost, target,
    set(next: readonly CloudSpec[]): void { list = next.slice(0, CAP); order = list.map((_, i) => i) },
    /** 整片鋪滿的那一層：雲底高度與大小；`null` 是不要 */
    layer(at: { y: number; radius: number } | null): void { cover.visible = at !== null; if (at !== null) slabSpot.setXYZW(0, 0, at.y, 0, at.radius) },
    /** 這幾架會飛進雲裡 */
    fly(o: typeof planes[number]): void { planes.push(o); o.traverse((m) => { m.layers.enable(LAYER) }) },
    light(l: CloudLight): void {
      uniforms.uSunColor.value.copy(l.sun); uniforms.uSkyColor.value.copy(l.sky); uniforms.uGroundColor.value.copy(l.ground)
      uniforms.uSun.value.copy(l.dir)
      if (lightKey.distanceTo(l.dir) < 0.01) return
      lightKey.copy(l.dir)
      const t = performance.now()
      shapes.forEach((s, k) => { bakeLight(s, l.dir, glow, k * LX * LY * LZ) })
      lightTex.needsUpdate = true
      bakeLight(sheet, l.dir, sheetGlow, 0, SHEET_NY / 2, true)
      sheetLit.needsUpdate = true
      cost.light = performance.now() - t
    },
    prepare(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): void {
      if (!object.visible || (list.length === 0 && !cover.visible)) return
      camera.updateMatrixWorld()
      slabSpot.setX(0, camera.position.x); slabSpot.setZ(0, camera.position.z); slabSpot.needsUpdate = true
      const eye = camera.position, away2 = (i: number): number => { const c = list[i]!; return (c.x - eye.x) ** 2 + (c.y + 0.4 * c.radius - eye.y) ** 2 + (c.z - eye.z) ** 2 }
      order.sort((a, b) => away2(b) - away2(a))
      order.forEach((i, k) => { const c = list[i]!; spots.setXYZW(k, c.x, c.y, c.z, c.radius); kinds.setX(k, i % SHAPES) })
      spots.needsUpdate = kinds.needsUpdate = true
      geometry.instanceCount = list.length
      renderer.getDrawingBufferSize(full)
      const w = Math.ceil(full.x * scale.value), h = Math.ceil(full.y * scale.value)
      target.setSize(w, h)
      uniforms.uScale.value = full.x / w
      uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5]! * h)
      const fog = scene.fog as FogExp2 | null
      uniforms.uFog.value = fog?.density ?? 0
      if (fog) uniforms.uFogColor.value.copy(fog.color)
      const before = renderer.getRenderTarget(), alpha = renderer.getClearAlpha()
      renderer.getClearColor(oldClear)
      renderer.setClearColor(0x000000, 0)
      uniforms.uFlying.value = planes.some((p) => p.visible) ? 1 : 0
      if (uniforms.uFlying.value === 1) {
        planeTarget.setSize(full.x, full.y)
        const mask = camera.layers.mask, back = scene.background, over = scene.overrideMaterial
        camera.layers.set(LAYER)
        scene.background = null
        scene.overrideMaterial = farPlane
        renderer.setRenderTarget(planeTarget)
        renderer.clear()
        renderer.render(scene, camera)
        camera.layers.mask = mask
        scene.background = back
        scene.overrideMaterial = over
      }
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(alone, camera)
      renderer.setRenderTarget(before)
      renderer.setClearColor(oldClear, alpha)
    },
  }
}
export type CloudSolid = ReturnType<typeof createCloudSolid>
