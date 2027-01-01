import {
  BackSide, CanvasTexture, Color, CustomBlending, Mesh, OneFactor, OneMinusSrcAlphaFactor, RepeatWrapping, ShaderMaterial,
  SrcAlphaFactor, Vector3, type IUniform, type Object3D, type Quaternion, type Texture,
} from 'three'
import type { Lights } from '../lighting'
import { DAY_PALETTES } from '../timeOfDay'
import { glassGeometry, type GlassParts } from './glassGeometry'

/**
 * # 座艙玻璃的刮痕與髒污
 *
 * 往太陽看時泛起的白霧、霧裡發亮的細痕與麻點、框邊的積垢、淡淡的倒影。只在座艙裡畫，用外觀模型的
 * 玻璃（`glassGeometry.ts`），畫朝內的那一面：每個方向只疊一層。
 */

/** 髒的程度：0 = 乾淨（不畫）、1 = 一般、1.5 = 偏髒、2 = 很髒 */
const WEAR = 1.5

/**
 * 半透明，但跟不透明的東西排在一起畫。
 *
 * 【不能用 `transparent`】three 把半透明的全部留到最後，而有些機種的玻璃比內裝的窗框更靠近眼睛，
 * 最後才畫會蓋在窗框上。照 `PIT_ORDER` 的順序畫就不會
 */
export const OVERLAY = {
  transparent: false, depthWrite: false, blending: CustomBlending,
  blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor,
} as const

/** 座艙那一趟的 `renderOrder`。自己的機身是 0 */
export const PIT_ORDER = { prop: 1, glass: 2, interior: 3, sight: 5 } as const

/** 貼圖一格的邊長，m */
const TILE = 0.6

type Ink = (angle: number, fade: number) => string

/** 固定種子的亂數：每次畫出來的刮痕都一樣 */
function random(seed: number): () => number {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

/** 畫一張可以接續的貼圖。眼前的玻璃是失焦的，整張糊掉 `soft` 像素；畫九份，接縫才接得起來 */
function paint(size: number, soft: number, draw: (g: CanvasRenderingContext2D) => void): Texture {
  const make = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas')
    c.width = c.height = size
    return [c, c.getContext('2d')!]
  }
  const [sharp, pen] = make(), [soften, g] = make()
  draw(pen)
  g.filter = `blur(${soft}px)`
  for (const x of [0, -size, size]) for (const y of [0, -size, size]) g.drawImage(sharp, x, y)
  const t = new CanvasTexture(soften)
  t.wrapS = t.wrapT = RepeatWrapping
  t.anisotropy = 8
  return t
}

/** 可以跨過貼圖邊界、兩頭淡掉的線 */
function stroke(
  g: CanvasRenderingContext2D, size: number,
  x: number, y: number, angle: number, length: number, bend: number, width: number, ink: Ink,
): void {
  const n = length > 90 ? 12 : 4
  g.lineCap = 'round'
  g.lineWidth = width
  for (let i = 0; i < n; i++) {
    const a = angle + bend * i / n
    const x2 = x + Math.cos(a) * length / n, y2 = y + Math.sin(a) * length / n
    g.strokeStyle = ink(a, Math.sin(Math.PI * (i + 0.7) / (n + 0.4)))
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (Math.max(x, x2) + ox < -width || Math.min(x, x2) + ox > size + width) continue
      if (Math.max(y, y2) + oy < -width || Math.min(y, y2) + oy > size + width) continue
      g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x2 + ox, y2 + oy); g.stroke()
    }
    x = x2; y = y2
  }
}

/** 細痕。R 是深淺；G、B 是方向（兩倍角的 cos、sin），用來算哪幾條會被太陽照亮 */
function scratchTexture(): Texture {
  const N = 2048, r = random(11)
  return paint(N, 1.3, (g) => {
    g.fillStyle = 'rgb(0,128,128)'
    g.fillRect(0, 0, N, N)
    const ink = (k: number): Ink => (a, fade) =>
      `rgba(255,${Math.round(128 + 127 * Math.cos(2 * a))},${Math.round(128 + 127 * Math.sin(2 * a))},${(k * fade).toFixed(3)})`
    // 一把一把順著擦的方向的淡絲，單獨看不出來，合起來是霧裡的紋理
    for (let i = 0; i < 260; i++) {
      const x = r() * N, y = r() * N, a = r() * 6.283, w = 60 + r() * 120
      for (let j = 0; j < 14; j++) {
        const t = (r() - 0.5) * w
        stroke(g, N, x - Math.sin(a) * t, y + Math.cos(a) * t, a + (r() - 0.5) * 0.12, 90 + r() * 220, (r() - 0.5) * 0.3, 1, ink(0.10 + r() * 0.16))
      }
    }
    // 短而深的痕：大多很淡，少數很亮
    for (let i = 0; i < 3400; i++) {
      stroke(g, N, r() * N, r() * N, r() * 6.283, 6 + r() * r() * 46, 0, 1.6 + r() * 1.6, ink(0.12 + 0.88 * r() ** 4))
    }
  })
}

/** R 是薄灰與擦過的水痕，G 是麻點，B 是少數幾條一直看得見的長刮痕 */
function dustTexture(): Texture {
  const N = 1024, r = random(23)
  return paint(N, 0.8, (g) => {
    g.fillStyle = '#000'
    g.fillRect(0, 0, N, N)
    g.globalCompositeOperation = 'lighter'
    const blob = (x: number, y: number, q: number, color: string, k: number): void => {
      for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
        const cx = x + ox, cy = y + oy
        if (cx < -q || cx > N + q || cy < -q || cy > N + q) continue
        const f = g.createRadialGradient(cx, cy, 0, cx, cy, q)
        f.addColorStop(0, `rgba(${color},${k})`)
        f.addColorStop(1, `rgba(${color},0)`)
        g.fillStyle = f
        g.fillRect(cx - q, cy - q, q * 2, q * 2)
      }
    }
    for (let i = 0; i < 150; i++) blob(r() * N, r() * N, 40 + r() * 170, '255,0,0', 0.05 + r() * 0.09)
    for (let i = 0; i < 90; i++) {
      stroke(g, N, r() * N, r() * N, r() * 6.283, 120 + r() * 300, (r() - 0.5) * 1.4, 14 + r() * 40, (_, k) => `rgba(255,0,0,${(0.018 * k).toFixed(3)})`)
    }
    for (let i = 0; i < 620; i++) blob(r() * N, r() * N, 1.3 + r() * 1.6, '0,255,0', 0.15 + 0.85 * r() ** 3)
    for (let i = 0; i < 4; i++) {
      stroke(g, N, r() * N, r() * N, r() * 6.283, 110 + r() * 260, (r() - 0.5) * 0.5, 1.2, (_, k) => `rgba(0,0,255,${(0.75 * k).toFixed(3)})`)
    }
  })
}

/** 每一型都用同一組，第一次坐進座艙時畫一次就留著 */
let textures: { scratch: Texture; dust: Texture } | null = null

const VERTEX = /* glsl */ `
attribute vec3 rim, along;
varying vec3 vP, vN, vT, vRim;
varying vec2 vUv;
void main() {
  vP = position; vN = normal; vT = along; vUv = uv; vRim = rim;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

/**
 * 全部在機體座標算。
 *
 * - `patchy`：大片的深淺，擦得勤的地方細痕多
 * - `wipe`：正前方那一塊是乾淨的（看瞄準具用），往外 10 到 20 度之間才慢慢變髒
 * - `veil`：白霧。細痕太細看不到一條一條的，只看得到太陽四周泛白
 * - `lit`：與太陽方向垂直的痕才反光，所以亮的都繞著太陽排
 * - `grime`：積垢，留在下緣與角落。顏色比海面暗，不然像框在發光
 * - `heavy`：很髒的時候才有的水痕與一層灰
 * - `mirror`：倒影，斜著看才明顯；往上反射到天光，往下是暗的座艙
 * - `spot`：太陽穿過另一側玻璃照進來的反光
 *
 * 由下往上疊：倒影、灰與垢、白霧、亮點。環境光照亮的乘 `uSkyLight`。
 *
 * 【太陽弱的時候霧與亮痕是變淡（`uSunGain`），不是變暗】變暗的話夜裡會有一片灰蓋在月亮上
 */
const FRAGMENT = /* glsl */ `
uniform sampler2D uScratch, uDust;
uniform vec3 uEye, uSun, uSunLight, uSkyLight;
uniform float uWear, uSunGain;
varying vec3 vP, vN, vT, vRim;
varying vec2 vUv;
void main() {
  vec2 uv = vUv / ${TILE.toFixed(2)};
  vec3 v = normalize(vP - uEye), N = normalize(vN), T = normalize(vT - N * dot(vT, N));
  vec3 sc = texture2D(uScratch, uv).rgb, du = texture2D(uDust, uv * 0.83 + 0.37).rgb;
  float patchy = smoothstep(0.16, 0.46, texture2D(uDust, uv * 0.31 + 0.11).r);
  float c = max(dot(v, uSun), 0.0), c4 = c * c * c * c, c16 = c4 * c4 * c4 * c4, c64 = c16 * c16 * c16 * c16;
  float wipe = smoothstep(0.985, 0.93, -v.z);

  float veil = (0.012 + 0.055 * c4 + 0.15 * c16 + 0.22 * c64) * (0.55 + 1.1 * du.r + 0.5 * patchy) * mix(0.3, 1.0, wipe);
  vec3 to = uSun - v * dot(uSun, v);
  vec2 s2 = normalize(vec2(dot(to, T), dot(to, cross(N, T))) + 1e-5);
  float lit = max(0.0, sc.r - dot((sc.gb - 0.502) * 2.0, vec2(s2.x * s2.x - s2.y * s2.y, 2.0 * s2.x * s2.y))) * 0.5;
  lit = lit * lit / max(sc.r, 0.02);
  float glint = (lit * (0.35 + 0.65 * patchy) + du.g * 0.45 * patchy) * (0.02 + 0.45 * c4 + 1.5 * c16) * wipe;
  float deep = du.b * (0.05 + 0.5 * c4) * wipe;

  float blot = 0.22 + 1.5 * texture2D(uDust, uv * 1.3 + 0.6).r;
  float grime = (exp(-vRim.x / 0.004) * 0.10 + vRim.z * 0.34 + vRim.y * 0.40) * blot * wipe;
  float heavy = clamp(uWear - 1.0, 0.0, 1.0), smear = smoothstep(0.12, 0.55, texture2D(uDust, uv * 0.55 + 0.2).r);
  float dust = (du.r * 0.05 + du.g * 0.05 + heavy * (smear * 0.10 + du.r * 0.07 + du.g * 0.12)) * wipe * (1.0 - 0.6 * c16);

  vec3 r = reflect(v, N);
  float f = 1.0 - abs(dot(v, N)), f2 = f * f, fres = 0.05 + 0.75 * f2 * f2 * f;
  float sky = smoothstep(-0.1, 0.7, r.y), mirror = fres * mix(0.35, 0.8, sky) * mix(0.3, 1.0, wipe);
  float spot = pow(max(dot(r, uSun), 0.0), 700.0) * (0.35 + 0.65 * sc.r + du.r);

  vec4 o = vec4(mix(vec3(0.05, 0.06, 0.05), vec3(0.55, 0.66, 0.78), sky) * uSkyLight * mirror, mirror);
  float a = clamp((grime + dust) * uWear, 0.0, 0.8);
  o = vec4(mix(vec3(0.50, 0.50, 0.47), vec3(0.17, 0.155, 0.12), clamp(grime * 6.0, 0.0, 1.0)) * uSkyLight * a, a) + o * (1.0 - a);
  a = clamp(veil * uWear * uSunGain, 0.0, 0.7);
  o = vec4(vec3(0.93, 0.94, 0.95) * uSunLight * a, a) + o * (1.0 - a);
  a = clamp(((glint + deep) * min(uWear, 1.5) + spot * 0.5) * uSunGain, 0.0, 0.9);
  o = vec4(uSunLight * a, a) + o * (1.0 - a);
  gl_FragColor = vec4(o.rgb / max(o.a, 1e-4), o.a);
  #include <colorspace_fragment>
}`

/** 著色器裡的顏色是照正午定的；別的時段照光的強弱換算，最多到正午的這麼多倍 */
const NOON = DAY_PALETTES.noon
const NOON_SKY = new Color(NOON.hemiSky).multiplyScalar(NOON.hemiIntensity)
  .add(new Color(NOON.ambientColor).multiplyScalar(NOON.ambientIntensity))
const MAX_GAIN = 1.2

export interface DirtyGlass {
  readonly mesh: Mesh
  /** 太陽與天光的 uniform，`glassDamage.ts` 共用 */
  readonly light: Readonly<Record<string, IUniform>>
  /** 可以原樣存成 `public/cockpit/<id>_glass.bin` */
  readonly baked: Uint8Array
  readonly fromSaved: boolean
  /** 每次畫之前：太陽在機體座標的方向與這個時段的光。`toBody` 是世界 → 機體 */
  sync(lights: Lights, toBody: Quaternion): void
  dispose(): void
}

/** @param root 機體的原點；底下的矩陣要是新的 */
export function createDirtyGlass(parts: GlassParts, root: Object3D, eye: readonly [number, number, number]): DirtyGlass {
  textures ??= { scratch: scratchTexture(), dust: dustTexture() }
  const at = new Vector3(...eye)
  const sun = new Vector3(0, 1, 0), sunLight = new Color(), skyLight = new Color()
  const material = new ShaderMaterial({
    side: BackSide, toneMapped: false, ...OVERLAY,
    uniforms: {
      uScratch: { value: textures.scratch }, uDust: { value: textures.dust }, uEye: { value: at }, uSun: { value: sun },
      uSunLight: { value: sunLight }, uSkyLight: { value: skyLight }, uSunGain: { value: 1 }, uWear: { value: WEAR },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  })
  const { geometry, baked, fromSaved } = glassGeometry(parts, root, at)
  const mesh = new Mesh(geometry, material)
  mesh.renderOrder = PIT_ORDER.glass
  return {
    mesh, baked, fromSaved, light: material.uniforms,
    sync(lights, toBody) {
      sun.copy(lights.sun.position).normalize().applyQuaternion(toBody)
      material.uniforms['uSunGain']!.value = Math.min(MAX_GAIN, lights.sun.intensity / NOON.sunIntensity)
      const c = lights.sun.color, h = lights.hemi, e = lights.ambient
      sunLight.setRGB(0.6 + 0.4 * c.r, 0.6 + 0.4 * c.g, 0.6 + 0.4 * c.b)
      skyLight.setRGB(
        Math.min(MAX_GAIN, (h.color.r * h.intensity + e.color.r * e.intensity) / NOON_SKY.r),
        Math.min(MAX_GAIN, (h.color.g * h.intensity + e.color.g * e.intensity) / NOON_SKY.g),
        Math.min(MAX_GAIN, (h.color.b * h.intensity + e.color.b * e.intensity) / NOON_SKY.b),
      )
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
