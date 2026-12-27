import {
  Color, DataTexture, DataUtils, EquirectangularReflectionMapping, HalfFloatType, LinearFilter,
  LinearSRGBColorSpace, Material, PMREMGenerator, RGBAFormat, ShaderChunk,
  type MeshStandardMaterial, type Texture, type WebGLRenderTarget, type WebGLRenderer,
} from 'three'
import { paletteSkyColorAt, type DayPalette } from './timeOfDay'

/**
 * 靜態環境圖：飛機的漆面與座艙玻璃反射天空。
 *
 * 每換一次時段畫一張（開局一次），之後固定。只在畫面效果開著時建立；關著時材質沒有
 * `envMap`，畫面與沒有這個模組時相同。
 *
 * 【只給反射、不給漫射】場上已經有半球光與環境光負責天空的漫射；環境圖再加一份
 * 漫射，飛機整架會變亮一截。所以材質的 `lights_fragment_maps` 拿掉環境圖的漫射那一行，
 * 只留鏡面反射：粗糙的漆面在掠射角泛出天空色，光滑的玻璃映出天空與地平線。
 */

/**
 * 等距長方圖的寬高。PMREM 以寬的四分之一當立方體邊長；邊長小於 16（它最粗的那一級）
 * 時模糊鏈是壞的，讀出來幾乎是零 —— 反射靜靜消失、不會報錯。天空只隨仰角變化，
 * 64 已經夠細
 */
export const ENV_WIDTH = 256
export const ENV_HEIGHT = 128

/**
 * 地平線往下多少（方向的 y 分量）由地平線的天空色漸變到地面色。太窄的話玻璃上的
 * 地平線是一條硬線；太寬的話往下看也映著天空
 */
export const ENV_GROUND_BAND = 0.12

/**
 * 反射強度（`envMapIntensity`）。玻璃是半透明的，反射會被不透明度壓掉一部分。
 * `metal`：金屬原色的機種（P-51D、B-17G）的機身，見 `bareMetalMask`。
 * `gloss`：光面漆的機種（F6F-5 的 ANA 623 光面海藍），見 `GLOSS_FINISH`
 */
export const REFLECTION = { paint: 1, glass: 2, metal: 1, gloss: 1 }

export type ReflectKind = keyof typeof REFLECTION

const GROUND = /* @__PURE__ */ new Color()

/**
 * 方向 y 分量為 `dirY` 的環境色（線性）。地平線以上與天空球同一條公式；以下漸變到
 * 時段的地面色（半球光的地面色，與飛機腹部吃到的反光同一個來源）。
 */
export function envColorAt(dirY: number, p: DayPalette, out: Color): Color {
  if (dirY >= 0) return paletteSkyColorAt(dirY, p, out)
  const x = Math.min(1, -dirY / ENV_GROUND_BAND)
  paletteSkyColorAt(0, p, out)
  return out.lerp(GROUND.setHex(p.hemiGround), x * x * (3 - 2 * x))
}

const ROW = /* @__PURE__ */ new Color()

/**
 * 填滿等距長方圖（RGBA，第 0 列是正下方）。同一列每一格相同。沒有太陽：太陽的高光由
 * 方向光負責，圖裡再放一顆是同一個高光疊兩次
 */
export function fillEnvironment(p: DayPalette, data: Float32Array): void {
  for (let row = 0; row < ENV_HEIGHT; row++) {
    envColorAt(Math.sin(((row + 0.5) / ENV_HEIGHT - 0.5) * Math.PI), p, ROW)
    for (let col = 0; col < ENV_WIDTH; col++) {
      const i = (row * ENV_WIDTH + col) * 4
      data[i] = ROW.r
      data[i + 1] = ROW.g
      data[i + 2] = ROW.b
      data[i + 3] = 1
    }
  }
}

/**
 * 裸金屬的判定（在近似 sRGB 的亮度上量，`sqrt` 線性值）：飽和度低於 `sat` 的灰、亮度在
 * `dark`～`bright` 之間的是金屬；有顏色的漆（防眩橄欖綠、紅、國籍藍）與黑白漆不是。
 * 金屬原色的塗裝是「金屬底上再漆幾塊」，遮罩讓漆的那幾塊維持霧面
 */
export const BARE_METAL = {
  sat: [0.17, 0.23], dark: [0.32, 0.4], bright: [0.8, 0.86],
} as const

/**
 * 裸金屬的金屬度與粗糙度（`__env` 可即時改）。服役中的鋁皮有氧化與髒污，比戰後展示機的
 * 拋光鋁暗，但不是霧面。金屬度 1 的話漫射整個消失，不在高光方向上的受光面（黃昏被低角度
 * 陽光照到的機腹）變成近乎全黑。粗糙度是著色器共用的 uniform
 */
export const METAL_FINISH = {
  metalness: 0.75,
  roughness: { value: 0.4 },
}

/**
 * 光面漆：有環境圖時把材質的粗糙度換成這個值，金屬度維持 0。藍漆面上映出白亮的天空；
 * 當成金屬的話天空被漆色染成藍色，看起來是藍色金屬
 */
export const GLOSS_FINISH = { roughness: 0.3 }

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 線性 RGB 的反照率是不是裸金屬（0～1）。與著色器裡的 `bareMetal` 同一條公式 */
export function bareMetalMask(r: number, g: number, b: number): number {
  const sr = Math.sqrt(Math.max(r, 0))
  const sg = Math.sqrt(Math.max(g, 0))
  const sb = Math.sqrt(Math.max(b, 0))
  const mx = Math.max(sr, sg, sb)
  const sat = (mx - Math.min(sr, sg, sb)) / Math.max(mx, 1e-3)
  return (1 - smooth(BARE_METAL.sat[0], BARE_METAL.sat[1], sat))
    * smooth(BARE_METAL.dark[0], BARE_METAL.dark[1], mx)
    * (1 - smooth(BARE_METAL.bright[0], BARE_METAL.bright[1], mx))
}

const f = (v: number): string => v.toFixed(3)

const BARE_METAL_GLSL = /* glsl */ `
uniform float uMetalRoughness;
float bareMetal( vec3 c ) {
  vec3 s = sqrt( max( c, 0.0 ) );
  float mx = max( s.r, max( s.g, s.b ) );
  float sat = ( mx - min( s.r, min( s.g, s.b ) ) ) / max( mx, 1e-3 );
  return ( 1.0 - smoothstep( ${f(BARE_METAL.sat[0])}, ${f(BARE_METAL.sat[1])}, sat ) )
    * smoothstep( ${f(BARE_METAL.dark[0])}, ${f(BARE_METAL.dark[1])}, mx )
    * ( 1.0 - smoothstep( ${f(BARE_METAL.bright[0])}, ${f(BARE_METAL.bright[1])}, mx ) );
}
`

const IBL_DIFFUSE = 'iblIrradiance += getIBLIrradiance( geometryNormal );'
const MAPS_INCLUDE = '#include <lights_fragment_maps>'
const METALNESS_INCLUDE = '#include <metalnessmap_fragment>'
const MAIN = 'void main() {'

/**
 * metalness 是 0 的材質（漆面、玻璃、畫面效果關著時的一切）三行都不改值：遮罩是 0、
 * `mix` 權重 0 是原值。粗糙度照遮罩混、不乘金屬度：金屬的部分拿到完整的 `uMetalRoughness`
 */
const METAL_APPLY = /* glsl */ `
	float metalMask = metalnessFactor > 0.0 ? bareMetal( diffuseColor.rgb ) : 0.0;
	metalnessFactor = metalMask * metalnessFactor;
	roughnessFactor = mix( roughnessFactor, uMetalRoughness, metalMask );
`

/**
 * 改寫片段著色器原文：
 * - `lights_fragment_maps` 換成不含環境圖漫射的版本
 * - `metalnessmap_fragment` 之後接金屬遮罩（`metalness` 是開關，遮罩決定哪裡是金屬）
 *
 * three 升版改了 chunk 時直接丟：靜默失效的症狀是飛機整架變亮或金屬消失，沒有東西會紅
 */
export function specularOnlyMaps(fragment: string): string {
  const chunk = ShaderChunk.lights_fragment_maps
  if (!chunk.includes(IBL_DIFFUSE)) throw new Error('environment：lights_fragment_maps 找不到環境圖漫射那一行')
  if (!fragment.includes(MAPS_INCLUDE)) throw new Error('environment：著色器沒有 lights_fragment_maps')
  if (!fragment.includes(METALNESS_INCLUDE)) throw new Error('environment：著色器沒有 metalnessmap_fragment')
  const withFn = fragment.includes(MAIN) ? fragment.replace(MAIN, BARE_METAL_GLSL + MAIN) : BARE_METAL_GLSL + fragment
  return withFn
    .replace(METALNESS_INCLUDE, METALNESS_INCLUDE + METAL_APPLY)
    .replace(MAPS_INCLUDE, chunk.replace(IBL_DIFFUSE, ''))
}

/** 所有實例共用同一支函式：程式快取鍵含函式原文，同設定的材質共用程式 */
function specularOnly(shader: { fragmentShader: string; uniforms: Record<string, unknown> }): void {
  shader.fragmentShader = specularOnlyMaps(shader.fragmentShader)
  shader.uniforms['uMetalRoughness'] = METAL_FINISH.roughness
}

/** 登記的材質 → 種類、原本是不是平面著色、原本的粗糙度 */
interface Entry { kind: ReflectKind; flat: boolean; roughness: number }
const REFLECTIVE = new Map<MeshStandardMaterial, Entry>()
let current: Texture | null = null

function apply(m: MeshStandardMaterial, { kind, flat, roughness }: Entry): void {
  const had = m.envMap !== null
  m.envMap = current
  m.envMapIntensity = REFLECTION[kind]
  // 金屬沒有環境圖時只剩直射光的高光、整片發黑：跟著環境圖一起開關
  if (kind === 'metal') m.metalness = current === null ? 0 : METAL_FINISH.metalness
  // 光面漆沒有環境圖時只有一個小而亮的高光點，看起來像塑膠：跟著環境圖一起換
  if (kind === 'gloss') m.roughness = current === null ? roughness : GLOSS_FINISH.roughness
  // 反射時吃平滑過的法線（`smoothNormals`），否則低模一面一面各自映一塊天空
  m.flatShading = current === null ? flat : false
  // 有沒有環境圖、平不平面著色都是不同的程式；同樣有圖換成另一張不必重編
  if (had !== (current !== null)) m.needsUpdate = true
}

/**
 * 登記一個會反射環境的材質，立刻套上現在的環境圖。材質 dispose 時自動除名。
 * 材質不能已經有自己的 `onBeforeCompile`：這裡會換掉它
 */
export function registerReflective(m: MeshStandardMaterial, kind: ReflectKind): void {
  if (m.onBeforeCompile !== Material.prototype.onBeforeCompile) {
    throw new Error('environment：材質已經有 onBeforeCompile')
  }
  m.onBeforeCompile = specularOnly
  const entry = { kind, flat: m.flatShading, roughness: m.roughness }
  REFLECTIVE.set(m, entry)
  m.addEventListener('dispose', () => { REFLECTIVE.delete(m) })
  apply(m, entry)
}

/**
 * 複製出來的材質跟著原本那一份反射：換時段、開關反光時一起換。原本那一份沒登記就不做事。
 * 著色器的改寫由呼叫端照抄
 */
export function mirrorReflective(copy: MeshStandardMaterial, source: MeshStandardMaterial): void {
  const entry = REFLECTIVE.get(source)
  if (entry === undefined) return
  REFLECTIVE.set(copy, entry)
  copy.addEventListener('dispose', () => { REFLECTIVE.delete(copy) })
  apply(copy, entry)
}

/** 換環境圖（`null`：不反射） */
export function setEnvironmentMap(tex: Texture | null): void {
  current = tex
  for (const [m, entry] of REFLECTIVE) apply(m, entry)
}

/** 登記了幾個材質、現在有沒有環境圖（量測出口用） */
export function reflectionState(): { materials: number; map: boolean } {
  return { materials: REFLECTIVE.size, map: current !== null }
}

/** `REFLECTION` 改了之後重新套用強度 */
export function refreshReflection(): void {
  setEnvironmentMap(current)
}

/** 最近一次畫好的環境圖。`enableReflection` 用它關了再開 */
let built: Texture | null = null
/** 玩家要不要反光（設定頁）。關著時換時段畫好的新圖也不套 */
let wanted = true

/**
 * 整個環境反射關掉或開回來（設定頁、量測出口）。開關會讓登記的材質重編程式，
 * 切換的那一幀會頓一下
 */
export function enableReflection(on: boolean): void {
  wanted = on
  setEnvironmentMap(on ? built : null)
}

/** 新畫好的環境圖：記下來，玩家要反光才套上 */
export function publishEnvironment(tex: Texture): void {
  built = tex
  setEnvironmentMap(wanted ? built : null)
}

export interface Environment {
  /** 換時段時呼叫：重畫環境圖並套到所有登記的材質 */
  update(p: DayPalette): void
  dispose(): void
}

/** 畫面效果開著時建立。開局換時段才畫，不在每幀的路徑上 */
export function createEnvironment(renderer: WebGLRenderer): Environment {
  const linear = new Float32Array(ENV_WIDTH * ENV_HEIGHT * 4)
  const half = new Uint16Array(linear.length)
  const source = new DataTexture(half, ENV_WIDTH, ENV_HEIGHT, RGBAFormat, HalfFloatType)
  source.mapping = EquirectangularReflectionMapping
  source.colorSpace = LinearSRGBColorSpace
  source.magFilter = LinearFilter
  source.minFilter = LinearFilter
  source.generateMipmaps = false
  const pmrem = new PMREMGenerator(renderer)
  let target: WebGLRenderTarget | null = null

  return {
    update(p) {
      fillEnvironment(p, linear)
      for (let i = 0; i < linear.length; i++) half[i] = DataUtils.toHalfFloat(linear[i]!)
      source.needsUpdate = true
      // 傳入上一次的目標就畫回同一張：尺寸不變，材質的程式不必重編
      target = pmrem.fromEquirectangular(source, target)
      publishEnvironment(target.texture)
    },
    dispose() {
      setEnvironmentMap(null)
      target?.dispose()
      source.dispose()
      pmrem.dispose()
    },
  }
}
