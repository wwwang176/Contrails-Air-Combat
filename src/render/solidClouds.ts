import {
  AddEquation, BackSide, BoxGeometry, Color, CustomBlending, Data3DTexture, FloatType, GLSL3, Group, HalfFloatType, InstancedBufferAttribute,
  InstancedBufferGeometry, LinearFilter, Mesh, NearestFilter, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, RedFormat, RGFormat, RepeatWrapping,
  Scene, ShaderMaterial, UnsignedByteType, Vector2, Vector3, WebGLRenderTarget,
  type FogExp2, type InstancedMesh, type Material, type Object3D, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three'
import { cloudVeil } from './cloudVeil'
import { drawVariants } from './drawVariants'
import { BAND, HALF, LOW, LX, LY, LZ, NOISE, NX, NY, NZ, FLAT_SHAPES, SHAPES, SHEET_NY, SHEET_TALL, SIGMA, SPAN, TALL, type CloudShapes, type SunDir } from './cloudVolumeData'
import { CLOUD_DRAW_FADE, CLOUD_DRAW_FAR, CLOUD_RENDER_ORDER, CLOUD_TINT, cloudColorOf, createClouds, type Clouds, type CloudSpec, type CloudSun } from './clouds'
import type { SolidSmoke } from './quality'
import { COVER_SIZE, COVER_Y } from '../world/cloudField'
import { DAY_PALETTES, paletteSunDir, type DayPalette } from './timeOfDay'

/**
 * # 立體的雲
 *
 * 全部的雲先由遠到近疊到一張小圖，再一次貼回畫面。資料在背景執行緒算（`cloudVolumeData.ts`）；
 * **還沒算好、裝置畫不了、玩家選最低檔時走貼片的雲**（`clouds.ts`），呼叫端不必分辨。
 * 兩種不能同時畫：貼片的雲先寫深度，後面的立體雲會被挖出洞。
 *
 * 【飛機在雲裡慢慢變淡】雲裡面或貼著雲的飛機另外畫一張距離圖，視線走到飛機就停。只比前後的話，
 * 飛機穿過雲的中段時會整架跳到雲前或雲後。
 */

/** 一次最多畫幾朵。最密的一場視野內約 440 朵 */
const CAP = 512
/** 每個檔次畫幾分之幾解析度。雲沒有銳利的邊，畫細了看不出來 */
const SCALES: Readonly<Record<Exclude<SolidSmoke, 'off'>, number>> = { low: 0.22, medium: 0.33, high: 0.5 }
/** 細節把雲面推進推出多少、雲面有多鬆、最細的一步，都是倍半徑；最後是細節多密 */
const ROUGH = 0.09, LOOSE = 0.016, STEP = 0.008, GRAIN = 1.9
/** 薄的地方雲面有多鬆，倍半徑：邊緣一段硬一段散，才不像實心的 */
const WISPY = 0.085
/** 雲心比雲底高多少、飛機離雲心多近算貼著雲，倍半徑；後者再加機身長，m */
const MIDDLE = 0.4, TOUCH = 1.35, PLANE_REACH = 25

/** 滿天那一層滿到幾成（越大越沒有破洞） */
const COVER_FULL = 0.72
/** 那一層的解析度再打幾折：它佔滿整個畫面 */
const COVER_SCALE = 0.7
/** 閃電時雲比天空多亮幾成 */
const COVER_FLASH = 0.8
/** 那一層畫到多遠，倍一塊的大小；盒子跟著鏡頭走，花樣釘在世界上 */
const COVER_FAR = 32
/** 這個時段的雲是滿天的一層 */
const covered = (p: DayPalette): boolean => p.id === 'storm'

/** 黃昏被太陽照到的那一面拉向金黃：天光會把它沖淡成粉色。背光面不動，留著冷暖對比 */
const DUSK_GOLD = new Color(0xffa02c), DUSK_MIX = 0.75

const f2 = (v: number): string => v.toFixed(2)

/**
 * 一條視線走過一朵雲。`kind` 是第幾種雲形；`plane` 是附近幾個像素裡最近的飛機，走到它時記下
 * 目前為止的顏色（`front`）。底部的細節小一點，雲底才平；`nook` 是旁邊朝太陽那一點離雲面多遠，
 * 雲團之間的凹縫暗下去。`uStep` 隨走過的濃度放大
 *
 * `whole` 是滿天那一層：大片的厚薄與挪動讓同一塊重複鋪也看不出來。【越遠步子越大】貼著雲頂看出去要走
 * 十幾公里，步子不放大的話步數先用完，遠方會破洞。`sag` 讓雲底一垂一垂的；少了它雲會長出盒子底下，
 * 被切成一片平的天花板
 *
 * `own` 讓每朵雲的細紋不同。【滿天那一層一定是 0】它的盒子跟著鏡頭走，照位置算的話鏡頭一動細紋就跟著滑
 */
const march = (whole: boolean): string => /* glsl */ `
  precision highp sampler3D;
  in vec3 vAt; flat in vec4 spot; flat in vec2 kind;
  layout(location = 0) out vec4 oAll; layout(location = 1) out vec4 oFront; layout(location = 2) out vec4 oAllFar; layout(location = 3) out vec4 oFrontFar;
  uniform sampler3D uSdf; uniform sampler3D uLit; uniform sampler3D uNoise; uniform sampler2D uPlane; uniform float uFlying; uniform float uScale;
  uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uSkyColor; uniform vec3 uGroundColor; uniform vec3 uFogColor; uniform float uFog; uniform float uPixel;
  ${whole ? `vec3 cellOf(vec3 p) { return vec3(p.x / ${f2(SPAN)}, clamp((p.y - ${f2(LOW)}) / ${f2(SHEET_TALL)}, 0.016, 0.984), p.z / ${f2(SPAN)}); }` : `vec3 cellOf(vec3 p) { return vec3(p.x / ${f2(2 * HALF)} + 0.5, (p.y - ${f2(LOW)}) / ${f2(TALL)}, (clamp(p.z / ${f2(2 * HALF)} + 0.5, 0.004, 0.996) + kind.x) / ${SHAPES.toFixed(1)}); }`}
  float away(vec3 p) { return (textureLod(uSdf, cellOf(p), 0.0).r * 2.0 - 1.0) * ${f2(BAND)}; }
  void main() {
    float R = spot.w;
    vec3 rd = normalize(vAt - cameraPosition), ro = (cameraPosition - spot.xyz) / R;
    vec3 high = vec3(${f2(whole ? COVER_FAR : HALF)}, ${f2(LOW + (whole ? SHEET_TALL : TALL))}, ${f2(whole ? COVER_FAR : HALF)}), low = vec3(-high.x, ${f2(LOW)}, -high.z);
    vec3 a = (low - ro) / rd, b = (high - ro) / rd, n = min(a, b), f = max(a, b);
    float t = max(max(n.x, max(n.y, n.z)), 0.3 / R), stop = min(f.x, min(f.y, f.z));
    if (stop <= t) discard;
    float plane = 1e9;
    if (uFlying > 0.5) {
      ivec2 q = ivec2(gl_FragCoord.xy * uScale), most = textureSize(uPlane, 0) - 1;
      for (int i = 0; i < 9; i++) {
        float d = texelFetch(uPlane, clamp(q + ivec2(i % 3 - 1, i / 3 - 1) * int(max(uScale, 1.0)), ivec2(0), most), 0).r;
        if (d > 0.0) plane = min(plane, d / R);
      }
    }
    float phase = 0.85 + 0.0324 / pow(1.64 - 1.6 * dot(rd, uSun), 1.5);
    vec3 own = ${whole ? 'vec3(0.0)' : 'fract(spot.xyz * vec3(0.0137, 0.0211, 0.0173))'};
    float left = 1.0, dist = 0.0; vec3 sum = vec3(0.0);
    vec4 front = vec4(0.0); float frontFar = 0.0; bool passed = false;
    for (int i = 0; i < ${whole ? 260 : 110}; i++) {
      if (!passed && t > plane) { passed = true; front = vec4(sum, 1.0 - left); frontFar = dist; }
      if (t > stop || left < 0.012) break;
      vec3 p = ro + rd * t;
      ${whole ? `p.xz += spot.xz / R;
      float swell = textureLod(uNoise, vec3(p.xz * 0.055, 0.3), 0.0).r, drift = textureLod(uNoise, vec3(p.zx * 0.0385, 0.7), 0.0).r;
      p.xz += vec2(swell, drift) * 1.6;
      float d = away(p) + (swell * 0.6 + drift * 0.4 - ${f2(COVER_FULL)}) * 0.42, far = t;
      float sag = textureLod(uNoise, vec3(p.xz * 0.21, 0.5), 0.0).r * 0.7 + textureLod(uNoise, vec3(p.zx * 0.53, 0.1), 0.0).r * 0.3;
      d = max(d, ${f2(LOW + 0.03)} + sag * 0.3 - p.y);` : 'float d = away(p), far = 0.0;'}
      float wide = t * uPixel;
      if (d > ${ROUGH}) { t += max(d - ${(ROUGH * 0.8).toFixed(3)}, max(max(0.012, wide), far * 0.008)); continue; }
      vec3 g = p * ${f2(GRAIN)} + own;
      float bump = textureLod(uNoise, g, 0.0).r;
      if (wide < 0.014) bump += (textureLod(uNoise, g * 3.7 + 0.2, 0.0).r - 0.45) * 0.42 * (1.0 - smoothstep(0.004, 0.014, wide));
      if (wide < 0.003) bump += (textureLod(uNoise, g * 13.0 + 0.6, 0.0).r - 0.45) * 0.2 * (1.0 - smoothstep(0.0008, 0.003, wide));
      d += (bump - 0.42) * ${(ROUGH * 1.7).toFixed(3)} * mix(0.35, 1.0, smoothstep(0.0, 0.25, p.y));
      float thin = ${whole ? '0.0' : 'smoothstep(0.4, 0.7, textureLod(uNoise, p * 0.62 + own.zxy, 0.0).r)'};
      float loose = max(mix(${LOOSE}, ${WISPY}, thin), wide * 1.2);
      if (d > loose) { t += clamp(d * 0.6, max(max(0.007, wide), far * 0.004), max(max(0.05, wide), far * 0.008)); continue; }
      float hop = max(mix(${STEP}, 0.05, 1.0 - left), max(wide * ${(STEP * 190).toFixed(2)}, far * 0.004)) * (1.0 + 1.5 * thin);
      float gone = exp(-smoothstep(loose, -loose * 2.0, d) * ${(SIGMA * 1.6).toFixed(1)} * mix(1.0, 0.45, thin) * hop), took = left * (1.0 - gone);
      vec2 e = textureLod(uLit, cellOf(p), 0.0).rg;
      float nook = clamp((away(p + uSun * 0.05) - away(p)) * 10.0 + 0.5, 0.0, 1.0), cave = clamp(bump * 1.25, 0.0, 1.0);
      float direct = pow(e.x, 5.0) * phase * mix(0.5, 1.0, nook) + 0.34 * pow(e.x, 1.6) + 0.1 * e.x;
      sum += took * (uSunColor * direct * mix(1.03, 0.76, cave) + mix(uGroundColor, uSkyColor, smoothstep(0.1, 0.9, e.y)) * mix(${whole ? '0.55' : '0.4'}, 1.0, e.y));
      dist += took * t * R;
      left *= gone;
      t += hop;
    }
    vec4 all = vec4(sum, 1.0 - left);
    if (all.a < 0.003) discard;
    if (!passed) { front = all; frontFar = dist; }
    float mean = dist / max(all.a, 1e-4), haze = 1.0 - exp(-uFog * uFog * mean * mean);
    ${whole ? 'haze = max(haze, smoothstep(3500.0, 14000.0, mean)); float gone = 1.0 - smoothstep(13000.0, 16000.0, mean); all *= gone; front *= gone; dist *= gone; frontFar *= gone;' : ''}
    all.rgb = mix(all.rgb, uFogColor * all.a, haze); front.rgb = mix(front.rgb, uFogColor * front.a, haze);
    oAll = all * kind.y; oFront = front * kind.y;
    oAllFar = vec4(dist, 0.0, 0.0, all.a) * kind.y; oFrontFar = vec4(frontFar, 0.0, 0.0, front.a) * kind.y;
  }`

/**
 * 貼回畫面。畫面存的是 sRGB 編碼值，所以除回不透明度、編碼、再乘回去。雲記的是沿視線的距離，深度要的是
 * 正前方的距離；不換算的話畫面越靠邊越遠，會被判成在地面底下。`least` 以下的不透明度丟掉
 */
const pasteFragment = (least: string): string => /* glsl */ `
  in vec2 vUv; out vec4 oColor;
  uniform sampler2D uAll; uniform sampler2D uFront; uniform sampler2D uAllFar; uniform sampler2D uFrontFar; uniform sampler2D uPlane; uniform float uFlying; uniform mat4 projectionMatrix;
  void main() {
    bool plane = uFlying > 0.5 && texelFetch(uPlane, ivec2(gl_FragCoord.xy), 0).r > 0.0;
    vec4 c = plane ? texture(uFront, vUv) : texture(uAll, vUv), f = plane ? texture(uFrontFar, vUv) : texture(uAllFar, vUv);
    if (c.a < ${least}) discard;
    vec2 side = (vUv * 2.0 - 1.0 + vec2(projectionMatrix[2][0], projectionMatrix[2][1])) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
    float z = -max(f.x / max(f.w, 1e-4) / length(vec3(side, 1.0)), 0.05);
    gl_FragDepth = clamp(0.5 - 0.5 * (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / z, 0.0, 1.0);
    oColor = vec4(sRGBTransferOETF(vec4(c.rgb / c.a, 1.0)).rgb * c.a, c.a);
  }`

function volume(data: Uint8Array<ArrayBuffer>, x: number, y: number, z: number, two = false): Data3DTexture {
  const t = new Data3DTexture(data, x, y, z)
  t.format = two ? RGFormat : RedFormat
  t.type = UnsignedByteType
  t.minFilter = t.magFilter = LinearFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

/** 立體雲的網格與貼圖。受光（`lit`、`coverLit`）換太陽方向時整份換掉 */
function build(shapes: CloudShapes) {
  const lit = volume(new Uint8Array(LX * LY * LZ * SHAPES * 2), LX, LY, LZ * SHAPES, true), noise = volume(shapes.noise, NOISE, NOISE, NOISE)
  noise.wrapS = noise.wrapT = noise.wrapR = RepeatWrapping
  const target = new WebGLRenderTarget(1, 1, { count: 4, type: HalfFloatType, depthBuffer: false })
  const planeTarget = new WebGLRenderTarget(1, 1, { type: FloatType, format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter })
  const uniforms = {
    uSdf: { value: volume(shapes.far, NX, NY, NZ * SHAPES) }, uLit: { value: lit }, uNoise: { value: noise }, uPlane: { value: planeTarget.texture }, uFlying: { value: 0 },
    uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uSkyColor: { value: new Color() }, uGroundColor: { value: new Color() },
    uFogColor: { value: new Color() }, uFog: { value: 0 }, uPixel: { value: 0.001 }, uScale: { value: 2 },
  }
  /** `count` 個盒子，每個盒子走一趟視線 */
  const boxes = (half: number, tall: number, count: number, material: ShaderMaterial) => {
    const box = new BoxGeometry(2 * half, tall, 2 * half).translate(0, LOW + tall / 2, 0), geometry = new InstancedBufferGeometry()
    geometry.index = box.index
    geometry.setAttribute('position', box.getAttribute('position'))
    const spots = new InstancedBufferAttribute(new Float32Array(count * 4), 4), kinds = new InstancedBufferAttribute(new Float32Array(count * 2), 2)
    geometry.setAttribute('aSpot', spots)
    geometry.setAttribute('aKind', kinds)
    geometry.instanceCount = 0
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    return { mesh, geometry, spots, kinds }
  }
  const marcher = (whole: boolean, own: typeof uniforms): ShaderMaterial => new ShaderMaterial({
    glslVersion: GLSL3, uniforms: own, side: BackSide, depthTest: false, depthWrite: false, transparent: true,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      in vec4 aSpot; in vec2 aKind; out vec3 vAt; flat out vec4 spot; flat out vec2 kind;
      void main() { spot = aSpot; kind = aKind; vAt = aSpot.xyz + position * aSpot.w; gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0); }`,
    fragmentShader: march(whole),
  })
  const sheet = volume(shapes.sheet, NX, SHEET_NY, NZ), coverLit = volume(new Uint8Array(LX * SHEET_NY / 2 * LZ * 2), LX, SHEET_NY / 2, LZ, true)
  for (const t of [sheet, coverLit]) t.wrapS = t.wrapR = RepeatWrapping
  const clouds = boxes(HALF, TALL, CAP, marcher(false, uniforms))
  const cover = boxes(COVER_FAR, SHEET_TALL, 1, marcher(true, { ...uniforms, uSdf: { value: sheet }, uLit: { value: coverLit } }))
  cover.kinds.setXY(0, 0, 1)
  cover.geometry.instanceCount = 1
  const alone = new Scene()
  alone.add(clouds.mesh, cover.mesh)
  alone.matrixWorldAutoUpdate = false

  const object = new Group(), screen = new PlaneGeometry(2, 2)
  object.name = 'solidClouds'
  const shared = {
    uAll: { value: target.textures[0] }, uFront: { value: target.textures[1] }, uAllFar: { value: target.textures[2] }, uFrontFar: { value: target.textures[3] },
    uPlane: uniforms.uPlane, uFlying: uniforms.uFlying,
  }
  // 第二張只在濃的地方補寫深度：之後才畫的半透明東西（螺旋槳、曳光、煙）在雲後面的會被擋住
  for (const depthOnly of [false, true]) {
    const m = new Mesh(screen, new ShaderMaterial({
      glslVersion: GLSL3, uniforms: shared, transparent: true, premultipliedAlpha: true, depthWrite: depthOnly, colorWrite: !depthOnly,
      vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: pasteFragment(depthOnly ? '0.85' : '0.004'),
    }))
    m.frustumCulled = false
    m.renderOrder = CLOUD_RENDER_ORDER + (depthOnly ? 0.1 : 0)
    object.add(m)
  }

  const flying = new Scene()
  flying.matrixWorldAutoUpdate = false
  flying.overrideMaterial = new ShaderMaterial({
    vertexShader: 'varying float vZ; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vZ = length(p.xyz); gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying float vZ; void main() { gl_FragColor = vec4(vZ); }',
  })
  return { object, uniforms, target, planeTarget, clouds, cover, alone, flying, lit, coverLit }
}
type Parts = ReturnType<typeof build>

/** 半透明的零件（螺旋槳的圓盤、座艙罩）：畫飛機的距離時要藏起來，不然圓盤那一圈的雲會不見 */
const clearParts = new WeakMap<Object3D, Object3D[]>()
function clearPartsOf(o: Object3D): Object3D[] {
  let list = clearParts.get(o)
  if (list === undefined) {
    list = []
    o.traverse((m) => { const s = (m as Mesh).material as Material | Material[] | undefined; if (s !== undefined && (Array.isArray(s) ? s : [s]).some((x) => x.transparent)) list!.push(m) })
    clearParts.set(o, list)
  }
  return list
}

export type CloudSky = ReturnType<typeof createCloudSky>

/** `horizon` 是天空此刻的地平線顏色，每幀讀它：閃電時天空變亮，雲跟著亮 */
export function createCloudSky(renderer: WebGLRenderer, atlas: Texture, sun: CloudSun, horizon: Color) {
  const flat: Clouds = createClouds(atlas, undefined, sun), object = new Group()
  object.name = 'cloudSky'
  object.add(flat.object)
  let warmed: Parts | null = null
  let parts: Parts | null = null, shapes: CloudShapes | null = null, wanted = false, scale = SCALES.medium, worker: Worker | null = null, broken = false
  let list: readonly CloudSpec[] = [], whole = false, key = '', palette: DayPalette | null = null
  /** 每個太陽方向的受光；選單短片換段時立刻要用，所以算過的都留著 */
  const glows = new Map<string, Uint8Array<ArrayBuffer>>(), asked = new Set<string>()
  const direction = new Vector3(), tint = new Color(), color = new Color(), sky = new Color(), sunlight = new Color(), calm = new Color(), waiting: (() => void)[] = []
  /** 貼片的雲與它的顏色：這一批鋪過了沒 */
  let laid = '', spread = true

  function settle(): void { while (waiting.length > 0) waiting.pop()!() }
  function fail(): void { broken = true; worker?.terminate(); worker = null; settle() }
  const nameOf = (p: DayPalette): string => (covered(p) ? 'cover,' : '') + paletteSunDir(p, direction).toArray().map((v) => v.toFixed(3)).join()
  /** 請背景執行緒算這個時段的受光；問過就不再問 */
  function ask(p: DayPalette): void {
    const name = nameOf(p)
    if (broken || asked.has(name)) return
    asked.add(name)
    start().postMessage({ key: name, sun: [direction.x, direction.y, direction.z] satisfies SunDir, whole: covered(p) })
  }
  /** 背景執行緒：一開就先算雲形，之後要哪個太陽方向算哪個 */
  function start(): Worker {
    if (worker === null) {
      worker = new Worker(new URL('./cloudVolume.worker.ts', import.meta.url), { type: 'module', name: 'cloud-volume' })
      worker.onmessage = (e: MessageEvent<{ shapes: CloudShapes } | { key: string; glow: Uint8Array<ArrayBuffer> }>) => {
        if ('shapes' in e.data) { shapes = e.data.shapes; return }
        glows.set(e.data.key, e.data.glow)
        if (glows.has(key)) settle()
        // 【眼前這個先算完】其餘時段一起排的話，要等的那一個可能排在最後，載入畫面就多等一兩秒
        for (const p of Object.values(DAY_PALETTES)) ask(p)
      }
      worker.onerror = fail
    }
    return worker
  }

  /** 立體的這一刻畫得了就回它，順便把這個時段的受光換上 */
  function ready(): Parts | null {
    if (!wanted || shapes === null) return null
    const glow = glows.get(key)
    if (glow === undefined) return null
    if (parts === null) { parts = build(shapes); object.add(parts.object) }
    if (laid !== key) { const lit = whole ? parts.coverLit : parts.lit; laid = key; lit.image.data = glow; lit.needsUpdate = true }
    const u = parts.uniforms
    u.uSun.value.copy(toSun); u.uSunColor.value.copy(sunlight); u.uSkyColor.value.copy(sky)
    if (whole) u.uSkyColor.value.add(tint.copy(horizon).sub(calm).multiplyScalar(COVER_FLASH))
    u.uGroundColor.value.copy(u.uSkyColor.value).multiplyScalar(0.62)
    return parts
  }

  const toSun = new Vector3(0, 1, 0), full = new Vector2(), oldClear = new Color(), at = new Vector3()
  const near = new Int32Array(CAP), reach = new Float64Array(CAP)

  /** 視野內的雲由遠到近寫進去，回傳幾朵 */
  function arrange(p: Parts, camera: PerspectiveCamera): number {
    const eye = camera.position, m = camera.matrixWorldInverse.elements
    const spots = p.clouds.spots.array, kinds = p.clouds.kinds.array
    let n = 0
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!, y = c.y + MIDDLE * c.radius, ahead = -(m[2]! * c.x + m[6]! * y + m[10]! * c.z + m[14]!), room = c.radius * 1.6
      if (ahead < -room) continue
      const dx = c.x - eye.x, dy = y - eye.y, dz = c.z - eye.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d > CLOUD_DRAW_FAR || (n === CAP && d >= reach[0]!)) continue
      // 滿了就丟最遠的（第 0 朵）
      if (n === CAP) { near.copyWithin(0, 1); reach.copyWithin(0, 1); n-- }
      let k = n++
      for (; k > 0 && reach[k - 1]! < d; k--) { reach[k] = reach[k - 1]!; near[k] = near[k - 1]! }
      reach[k] = d; near[k] = i
    }
    for (let k = 0; k < n; k++) {
      const c = list[near[k]!]!, fade = Math.min(1, Math.max(0, (CLOUD_DRAW_FAR - reach[k]!) / (CLOUD_DRAW_FAR - CLOUD_DRAW_FADE)))
      spots[k * 4] = c.x; spots[k * 4 + 1] = c.y; spots[k * 4 + 2] = c.z; spots[k * 4 + 3] = c.radius
      kinds[k * 2] = near[k]! % FLAT_SHAPES + (c.lifted === true ? FLAT_SHAPES : 0); kinds[k * 2 + 1] = fade * fade * (3 - 2 * fade)
    }
    p.clouds.spots.needsUpdate = p.clouds.kinds.needsUpdate = true
    p.clouds.geometry.instanceCount = n
    return n
  }

  /** 挑出貼著雲的飛機。大多數時候一架也沒有，那一趟就省下來 */
  function pick(p: Parts, count: number, movers: readonly Object3D[]): boolean {
    const chosen = p.flying.children
    chosen.length = 0
    for (let i = 0; i < movers.length; i++) {
      const o = movers[i]!
      // 成批畫的（槍管、炸彈）位置在實例裡，這一趟的著色器讀不到
      if (!o.visible || (o as InstancedMesh).isInstancedMesh) continue
      o.updateWorldMatrix(true, false)
      at.setFromMatrixPosition(o.matrixWorld)
      if (whole && Math.abs(at.y - COVER_Y - 0.2 * COVER_SIZE) < 0.4 * COVER_SIZE + PLANE_REACH) { o.updateWorldMatrix(false, true); chosen.push(o); continue }
      for (let k = 0; k < count; k++) {
        const c = list[near[k]!]!, r = c.radius * TOUCH + PLANE_REACH
        if (Math.abs(at.x - c.x) > r || Math.abs(at.z - c.z) > r || Math.abs(at.y - c.y - MIDDLE * c.radius) > r) continue
        o.updateWorldMatrix(false, true)
        chosen.push(o)
        break
      }
    }
    return chosen.length > 0
  }

  return {
    object,
    /** 玩家的選擇；跟爆炸與煙同一個檔次 */
    choose(value: SolidSmoke): void {
      wanted = value !== 'off' && typeof Worker !== 'undefined'
      if (value !== 'off') scale = SCALES[value]
      if (!wanted || broken) return
      start()
      if (palette !== null) ask(palette)
    },
    /** 目前這個時段的立體雲備好了（或確定備不成）。載入畫面收掉前等它 */
    load(): Promise<void> {
      return !wanted || broken || key === '' || glows.has(key) ? Promise.resolve() : new Promise((resolve) => { waiting.push(resolve) })
    },
    /** 換成這一批雲（世界座標）。建場與短片換段時呼叫，不在幀迴圈裡 */
    set(next: readonly CloudSpec[], p: DayPalette): void {
      list = next
      palette = p
      whole = covered(p)
      calm.set(p.skyHorizon)
      cloudColorOf(p, color)
      spread = false
      flat.clear()
      paletteSunDir(p, toSun)
      sunlight.set(p.sunColor).multiplyScalar(0.8 * Math.min(1, p.sunIntensity / 2.2))
      sky.set(p.hemiSky).multiplyScalar(0.5 * p.hemiIntensity).add(tint.set(p.ambientColor).multiplyScalar(p.ambientIntensity))
      if (p.id === 'dusk') sunlight.lerp(DUSK_GOLD, DUSK_MIX)
      // 暴風雨的雲比天空暗：底色由天光給，太陽只留一點，看得出一團一團
      const dark = p.id === 'storm' ? CLOUD_TINT.storm : undefined
      if (dark !== undefined) { sky.lerp(tint.set(dark.color).multiplyScalar(0.8), dark.mix); sunlight.lerp(tint.multiplyScalar(0.35), 0.4 * dark.mix) }
      key = nameOf(p)
      if (wanted) ask(p)
    },
    /** 【疊好的那張圖一起收】下一次 `prepare` 之前還會畫一幀的話，貼上去的是上一個畫面的雲 */
    clear(): void { list = []; spread = true; flat.clear(); cloudVeil.uCloudOn.value = 0; if (parts !== null) parts.object.visible = false },
    /** 主畫面之前每幀一次。`movers` 是會飛進雲裡的東西 */
    prepare(scene: Scene, camera: PerspectiveCamera, movers: readonly Object3D[]): void {
      const p = ready()
      flat.object.visible = p === null
      // 上萬團雲塊，要顯示才鋪
      if (p === null && !spread) { spread = true; flat.set(list, color) }
      // 上一次疊好的那張圖還在，沒重畫就不能貼出來
      cloudVeil.uCloudOn.value = 0
      if (parts !== null) parts.object.visible = false
      if (p === null) return
      // 附近一朵雲都沒有的關卡也要備好：不然第一次有飛機貼近雲的那一幀會卡
      if (warmed !== p) { warmed = p; drawVariants(renderer, p.flying.overrideMaterial!, p.planeTarget, ['plain']) }
      camera.updateMatrixWorld()
      // 滿天那一層在的時候不畫一朵一朵的
      const over = whole && list.length > 0, count = list.length === 0 || over ? 0 : arrange(p, camera)
      p.cover.mesh.visible = over
      p.clouds.mesh.visible = !over
      if (over) { p.cover.spots.setXYZW(0, camera.position.x, COVER_Y, camera.position.z, COVER_SIZE); p.cover.spots.needsUpdate = true }
      else if (count === 0) return
      p.object.visible = true
      cloudVeil.uCloudOn.value = 1
      cloudVeil.uCloudFar.value = p.target.textures[2]!
      renderer.getDrawingBufferSize(full)
      const u = p.uniforms, share = over ? scale * COVER_SCALE : scale, w = Math.ceil(full.x * share), h = Math.ceil(full.y * share), fog = scene.fog as FogExp2 | null
      p.target.setSize(w, h)
      u.uScale.value = full.x / w
      u.uPixel.value = 2 / (camera.projectionMatrix.elements[5]! * h)
      u.uFog.value = fog?.density ?? 0
      if (fog !== null) u.uFogColor.value.copy(fog.color)
      if (over) u.uFogColor.value.add(tint.copy(horizon).sub(calm))
      const before = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), flying = pick(p, count, movers)
      renderer.getClearColor(oldClear)
      renderer.setClearColor(0x000000, 0)
      u.uFlying.value = flying ? 1 : 0
      if (flying) {
        p.planeTarget.setSize(full.x, full.y)
        for (const o of p.flying.children) for (const m of clearPartsOf(o)) { m.userData['shown'] = m.visible; m.visible = false }
        renderer.setRenderTarget(p.planeTarget)
        renderer.clear()
        renderer.render(p.flying, camera)
        for (const o of p.flying.children) for (const m of clearPartsOf(o)) m.visible = m.userData['shown'] as boolean
        p.flying.children.length = 0
      }
      renderer.setRenderTarget(p.target)
      renderer.clear()
      renderer.render(p.alone, camera)
      renderer.setRenderTarget(before)
      renderer.setClearColor(oldClear, alpha)
    },
  }
}
