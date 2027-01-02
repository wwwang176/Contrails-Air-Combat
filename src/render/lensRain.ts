import { hypot3 } from '../core/math'
import {
  CustomBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, OneFactor,
  OneMinusSrcAlphaFactor, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, WebGLRenderTarget, Vector3,
  type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three'

/**
 * # 鏡頭上的雨水
 *
 * 雨打在鏡頭上成水珠，被風吹著往外刷成一條一條的水痕。每一顆是鏡頭上真的在移動的點，畫成一張
 * 「水的折射圖」，輸出趟（`hdrFrame.ts`）照它把畫面扭曲。
 *
 * 【水珠記在畫面座標上】鏡頭轉向時只有流向會變，水珠留在原位。花紋直接用風向推算的話，轉頭時
 * 整片會跟著滑動。
 *
 * 畫面座標：中心 (0, 0)，往上 +y，畫面高是 -1…1，寬是 -長寬比…長寬比。
 */

/** 沒有風時停在鏡頭上的水珠與會跑的水痕各幾顆。風大時全部是水痕 */
const BEADS = 93
const RUNNERS = 140
const COUNT = BEADS + RUNNERS

/** 迎面風速 100 m/s 時，水痕一秒走多遠：離風的來向多遠的這麼多倍 */
const DRAG = 2.2
/** 沒有風時，水痕一秒往下滑多遠 */
const SAG = 0.16
/** 風到這個速度，水一碰到鏡頭就被刷成一條，不會先停成水珠，m/s */
const BLOWN_SPEED = 45
/** 水珠黏得住，只有水痕的這麼多倍 */
const BEAD_GRIP = 0.035
/** 水痕是這麼多秒走過的路 */
const TRAIL_SECONDS = 0.32
const TRAIL_MAX = 0.9
/** 風到這個速度，鏡頭就淋得最濕，m/s */
const WET_SPEED = 70
/** 鏡頭背風時還有幾成的水打得到 */
const LEE = 0.15
/** 離風的來向幾度以內沒有水、到幾度才是全部，度 */
const CLEAR_DEG = 5
const FULL_DEG = 42
/** 換鏡頭時先跑幾步，一步 0.1 秒 */
const SOAK_STEPS = 15
/** 折射圖的高度上限，像素 */
const MAX_HEIGHT = 1080

interface Wind { readonly x: number; readonly y: number; readonly z: number }

/**
 * 鏡頭上 (x, y) 的水往哪裡流，每秒的畫面距離，寫進 `out`。`wind` 是空氣相對鏡頭的速度，**鏡頭座標**
 * （右、上、後），m/s；`tanHalf` 是垂直視野一半的正切。
 *
 * 風的來向在畫面上的那一點不動，水從那裡往四周散：往前看時是畫面中央，轉頭時跟著飛機前進的
 * 方向移走，轉到側面就整片橫著走。從背後吹來的風被鏡頭擋住。
 */
export function lensFlow(wind: Wind, tanHalf: number, x: number, y: number, out: { x: number; y: number }): void {
  const head = Math.max(0, wind.z) / 100
  const side = (wind.z >= 0 ? 1 : Math.max(0, 1 + wind.z / hypot3(wind.x, wind.y, wind.z))) / (100 * tanHalf)
  out.x = DRAG * (head * x + side * wind.x)
  // 【迎風時不往下滑】往下的那一點會把不動的那一點推離風的來向
  out.y = DRAG * (head * y + side * wind.y) - SAG * Math.max(0, 1 - Math.max(0, wind.z) / 40)
}

/**
 * 鏡頭上 (x, y) 有幾成的水，0…1。飛機前進的方向幾乎沒有，離它的角度越大越多：水痕都從那一點散開，
 * 那裡有水的話看得出它們憑空冒出來。
 */
export function lensWetness(wind: Wind, tanHalf: number, x: number, y: number): number {
  const speed = hypot3(wind.x, wind.y, wind.z)
  if (speed < 1) return 1
  const rx = x * tanHalf, ry = y * tanHalf
  const cos = (wind.z - rx * wind.x - ry * wind.y) / (speed * hypot3(rx, ry, 1))
  const deg = Math.acos(Math.min(1, Math.max(-1, cos))) * 180 / Math.PI
  const t = Math.min(1, Math.max(0, (deg - CLEAR_DEG) / (FULL_DEG - CLEAR_DEG)))
  // 風小的時候水不會被刷開，整片一樣多
  const blown = Math.min(1, speed / 40)
  return 1 - blown * (1 - t * t * (3 - 2 * t))
}

const VERTEX = /* glsl */ `
uniform float uAspect;
attribute vec4 aPlace;   // 頭的位置、往尾巴的位移
attribute vec4 aShape;   // 半寬、濃淡、亂數、0 = 水珠 1 = 水痕
varying vec2 vAt;        // 沿著水痕（頭 0、尾 1，兩端各多出一個半寬）、橫向 -1…1
varying vec4 vShape;
varying vec2 vAxis;
varying float vLong;
void main() {
  float len = length(aPlace.zw);
  vec2 axis = len > 1e-5 ? aPlace.zw / len : vec2(0.0, 1.0);
  float w = aShape.x;
  float along = mix(-w, len + w, position.x + 0.5);
  vec2 p = aPlace.xy + axis * along + vec2(-axis.y, axis.x) * position.y * 2.0 * w;
  vAt = vec2(along, position.y * 2.0 * w) / w;
  vLong = len / w;
  vShape = aShape;
  vAxis = axis;
  gl_Position = vec4(p.x / uAspect, p.y, 0.0, 1.0);
}`

/** 寫出：RG = 折射方向（0.5 是不偏）、B = 明暗（0.5 是不變）、A = 蓋住多少。乘過 A */
const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec4 vShape;
varying vec2 vAxis;
varying float vLong;
float hash(float n) { return fract(sin(n * 91.17) * 437.58); }
float noise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
void main() {
  float s = vAt.x, seed = vShape.z * 57.0;
  float t = clamp(s / max(vLong, 1e-3), 0.0, 1.0);
  // 水痕：頭尖尾細，忽粗忽細、斷斷續續。頭不能鼓成一顆，看起來會像水珠在拖
  float body = mix(0.62, 0.3, t) * (0.6 + 0.8 * noise(s * 0.4 + seed));
  float head = sqrt(max(0.0, 1.0 - s * s)) * step(s, 1.0) * mix(1.0, 0.55, vShape.w * smoothstep(1.0, 4.0, vLong));
  float wide = s < 0.0 ? head : max(head, body * smoothstep(vLong + 1.0, vLong * 0.7, s));
  float sway = vShape.w * smoothstep(0.5, 4.0, s) * 0.3 * (noise(s * 0.3 + seed + 9.0) - 0.5);
  // 水珠的邊緣歪歪扭扭，不是正圓
  float turn = atan(vAt.y, s);
  float lump = 1.0 - (0.12 + 0.07 * sin(2.0 * turn + seed) + 0.05 * sin(3.0 * turn + seed * 1.7)) * (1.0 - smoothstep(0.6, 1.2, s));
  wide *= lump;
  float across = (vAt.y - sway) / max(wide, 1e-3);
  float inside = 1.0 - across * across;
  if (wide < 0.02 || inside <= 0.0) discard;
  float gap = mix(1.0, smoothstep(0.12, 0.4, noise(s * 0.22 + seed * 1.7)), smoothstep(1.5, 5.0, s));
  float cover = smoothstep(0.0, 0.55, inside) * gap * mix(1.0, 0.65, t) * vShape.y;
  // 水面的斜度：橫向照截面，縱向只有頭那一顆有
  vec2 slope = vec2(-vAxis.y, vAxis.x) * across + vAxis * (s < 1.0 ? s : 0.0);
  float depth = mix(1.0, 0.8, smoothstep(0.0, 2.0, s));
  slope *= depth;
  // 水珠是倒過來的小透鏡：上緣照到暗的地面，下緣照到亮的天空
  float light = 0.5 - 0.42 * slope.y + 0.16 * slope.x - 0.2 * smoothstep(0.6, 1.0, length(slope));
  gl_FragColor = vec4(0.5 - 0.5 * clamp(slope, -1.0, 1.0), clamp(light, 0.0, 1.0), 1.0) * cover;
}`

export interface LensRain {
  /** 水的折射圖，給 `HdrFrame.setLensRain` */
  readonly texture: Texture
  /**
   * 每幀在鏡頭定位之後呼叫。
   *
   * @param wind 空氣相對鏡頭的速度，世界座標，m/s。0 = 沒有風，水珠自己往下滑
   * @param seconds 這一幀世界前進的時間，s
   */
  update(wind: Readonly<Vector3>, camera: PerspectiveCamera, seconds: number): void
  /** 畫折射圖。在 `ctx.draw` 之前 */
  render(renderer: WebGLRenderer, width: number, height: number): void
  /** 換場、切換視角：舊的水全部拿掉。下一次 `update` 直接是淋濕的樣子 */
  clear(): void
  dispose(): void
}

export function createLensRain(rand: () => number = Math.random): LensRain {
  const place = new Float32Array(COUNT * 4)
  const shape = new Float32Array(COUNT * 4)
  const age = new Float32Array(COUNT)
  const life = new Float32Array(COUNT)
  const size = new Float32Array(COUNT)
  /** 風往哪裡吹走這一顆的快慢：每一顆不同，一條一條才不會排隊走 */
  const pace = new Float32Array(COUNT)

  const quad = new PlaneGeometry(1, 1)
  const geometry = new InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.setAttribute('position', quad.getAttribute('position'))
  const placeAttr = new InstancedBufferAttribute(place, 4).setUsage(DynamicDrawUsage)
  const shapeAttr = new InstancedBufferAttribute(shape, 4).setUsage(DynamicDrawUsage)
  geometry.setAttribute('aPlace', placeAttr)
  geometry.setAttribute('aShape', shapeAttr)
  geometry.instanceCount = COUNT
  const material = new ShaderMaterial({
    uniforms: { uAspect: { value: 1 } },
    vertexShader: VERTEX, fragmentShader: FRAGMENT,
    depthTest: false, depthWrite: false, toneMapped: false, transparent: true,
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
  })
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  const scene = new Scene()
  scene.add(mesh)
  const lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter })
  target.texture.name = 'lens-rain'

  const wind = new Vector3()
  const flow = { x: 0, y: 0 }
  let aspect = 1
  let tanHalf = 1
  /** 畫面中央比鏡頭正前方偏右多遠（畫面座標）。選單短片把主角讓到右邊，投影是偏的 */
  let shift = 0
  let dry = true

  function clear(): void {
    dry = true
    for (let i = 0; i < COUNT; i++) {
      // 錯開，不會一起出現
      age[i] = -rand() * 1.5
      life[i] = 0
      shape[i * 4 + 1] = 0
    }
    shapeAttr.needsUpdate = true
  }

  /** 新的一顆打上來。沒打中就晚一點再試 */
  function land(i: number, wet: number, blown: number): void {
    const x = (rand() * 2 - 1) * aspect * 1.05, y = (rand() * 2 - 1) * 1.05
    const share = lensWetness(wind, tanHalf, x + shift, y)
    if (rand() > wet * share) {
      life[i] = 0
      age[i] = -0.05 - rand() * 0.15
      return
    }
    const runs = i >= BEADS || rand() < blown
    const big = rand()
    size[i] = (runs ? 0.012 + 0.016 * big * big : 0.005 + 0.019 * big * big * big * big) * (0.6 + 0.4 * share)
    pace[i] = 0.45 + rand() * 0.9
    life[i] = runs ? 0.7 + rand() * 1.1 : 0.8 + rand() * 2.2
    age[i] = 0
    const k = i * 4
    place[k] = x
    place[k + 1] = y
    place[k + 2] = place[k + 3] = 0
    shape[k + 2] = rand()
    shape[k + 3] = runs ? 1 : 0
  }

  function step(seconds: number, wet: number, blown: number, spread: number): void {
    for (let i = 0; i < COUNT; i++) {
      // 停著的水珠被風一吹很快就沒了
      const a = age[i]! + seconds * (shape[i * 4 + 3] === 1 ? 1 : 1 + 5 * blown)
      age[i] = a
      if (a < 0) continue
      if (a >= life[i]!) {
        land(i, wet, blown)
        if (life[i] === 0) { shape[i * 4 + 1] = 0; continue }
      }
      const k = i * 4, runs = shape[k + 3] === 1
      const x = place[k]!, y = place[k + 1]!
      lensFlow(wind, tanHalf, x + shift, y, flow)
      // 風小時先黏住一下，再慢慢滑
      const start = Math.min(1, age[i]! / 0.35)
      const v = pace[i]! * (runs ? blown + (1 - blown) * start * start : BEAD_GRIP)
      const vx = flow.x * v, vy = flow.y * v
      place[k] = x + vx * seconds
      place[k + 1] = y + vy * seconds
      const speed = Math.sqrt(vx * vx + vy * vy)
      // 【越靠近風的來向走得越慢】照現在的速度往回推，尾巴會穿過那一點、跟對面的交叉
      const g = spread * v
      const back = g > 1e-3 ? (1 - Math.exp(-g * TRAIL_SECONDS)) / g : TRAIL_SECONDS
      const trail = runs ? Math.min(back, TRAIL_MAX / Math.max(speed, 1e-3)) : 0
      place[k + 2] = -vx * trail
      place[k + 3] = -vy * trail
      const u = age[i]! / life[i]!
      // 跑得快的水痕被拉薄
      shape[k] = size[i]! * (runs ? 1 / (1 + 0.25 * speed) : 1)
      shape[k + 1] = Math.min(1, age[i]! / 0.06) * Math.min(1, (1 - u) / 0.35)
        // 轉頭之後，原本在旁邊的水珠可能正好在風的來向
        * Math.min(1, 2.5 * lensWetness(wind, tanHalf, x + shift, y))
      if (Math.abs(place[k]!) > aspect + 0.8 || Math.abs(place[k + 1]!) > 1.8) age[i] = life[i]!
    }
  }

  clear()

  return {
    texture: target.texture,
    clear,
    update(rel, camera, seconds) {
      if (!(seconds > 0)) return
      aspect = camera.aspect
      tanHalf = Math.tan(camera.fov * Math.PI / 360)
      const { view } = camera
      shift = view !== null && view.enabled ? 2 * aspect * view.offsetX / view.fullWidth : 0
      material.uniforms['uAspect']!.value = aspect
      // 鏡頭的四元數反過來轉：世界 → 鏡頭
      wind.copy(rel)
      const { x: qx, y: qy, z: qz, w: qw } = camera.quaternion
      const tx = 2 * (qz * wind.y - qy * wind.z), ty = 2 * (qx * wind.z - qz * wind.x), tz = 2 * (qy * wind.x - qx * wind.y)
      wind.set(
        wind.x + qw * tx + qz * ty - qy * tz,
        wind.y + qw * ty + qx * tz - qz * tx,
        wind.z + qw * tz + qy * tx - qx * ty,
      )
      const speedNow = wind.length()
      // 正面與側面都淋得到，背風才少
      const facing = Math.min(1, Math.max(0, 1.6 + 2 * wind.z / Math.max(speedNow, 1)))
      const wet = LEE + (1 - LEE) * facing * Math.min(1, speedNow / WET_SPEED)
      const blown = facing * Math.min(1, speedNow / BLOWN_SPEED)
      const spread = DRAG * Math.max(0, wind.z) / 100
      // 剛換鏡頭時先跑一段，不然會看到鏡頭從乾的開始慢慢淋濕
      for (let n = dry ? SOAK_STEPS : 1; n > 0; n--) step(dry ? 0.1 : seconds, wet, blown, spread)
      dry = false
      placeAttr.needsUpdate = true
      shapeAttr.needsUpdate = true
    },
    render(renderer, width, height) {
      const k = Math.min(1, MAX_HEIGHT / height)
      const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k))
      if (target.width !== w || target.height !== h) target.setSize(w, h)
      const previous = renderer.getRenderTarget(), { autoReset } = renderer.info
      const alpha = renderer.getClearAlpha()
      renderer.info.autoReset = false
      renderer.setClearAlpha(0)
      renderer.setRenderTarget(target)
      renderer.clear()
      renderer.render(scene, lens)
      renderer.setRenderTarget(previous)
      renderer.setClearAlpha(alpha)
      renderer.info.autoReset = autoReset
    },
    dispose() {
      target.dispose()
      geometry.dispose()
      quad.dispose()
      material.dispose()
    },
  }
}
