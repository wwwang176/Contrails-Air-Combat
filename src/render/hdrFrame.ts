import {
  DepthTexture, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderChunk,
  ShaderMaterial, Vector2, WebGLRenderTarget,
  type Camera, type Object3D, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three'
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js'
import { KNEE_DEFAULT, KNEE_GLSL } from './toneCurve'
import { BLOOM_TIGHT_WEIGHTS, BLOOM_WEIGHTS, createBloom, type BloomParams } from './bloom'
import { createAutoExposure, type AutoExposure } from './autoExposure'
import { createMotionBlur, type MotionBlur } from './motionBlur'

/**
 * # 畫面效果：半浮點畫面與輸出趟
 *
 * 開著時場景畫進一張 RGBA16F 畫面（`hdrChunks.ts` 讓它存 sRGB 編碼值、不夾在 1），最後
 * 一趟全螢幕四邊形把它解碼成線性、乘曝光、套色調曲線、編碼成 sRGB 寫到畫布。
 *
 * 【`renderer.toneMapping` 永遠是 NoToneMapping】曲線函式由這裡的著色器自己帶。設了它，
 * 關的時候畫回畫布的材質也會被套曲線（`WebGLPrograms.js` 的 toneMapping 判斷）。
 *
 * 【輸出趟不 include `colorspace_fragment`】它自己編碼；include 的話被 `hdrChunks` 的覆寫
 * 再編一次。
 *
 * 【輸出趟不重設 `renderer.info`】`core/perf.ts` 讀這一幀的繪製數；輸出趟多畫一次、而
 * `autoReset` 開著的話，讀到的只剩它自己。
 */

/** 色調曲線。`id` 是著色器裡 `HDR_CURVE` 的值 */
export const HDR_CURVES = [
  { name: 'knee', id: 0 },
  { name: 'neutral', id: 1 },
  { name: 'aces', id: 2 },
  { name: 'agx', id: 3 },
] as const

export type HdrCurve = (typeof HDR_CURVES)[number]['name']

/** 抗鋸齒：半浮點畫面多重取樣、輸出趟做 FXAA、不做 */
export type HdrAntialias = 'msaa' | 'fxaa' | 'none'

export interface HdrOptions {
  curve: HdrCurve
  /** 膝蓋曲線的膝點（線性） */
  knee: number
  /** 套曲線之前乘的倍率 */
  exposure: number
  aa: HdrAntialias
  /** `aa === 'msaa'` 時想要的取樣數；實際取裝置支援、不超過它的最大值 */
  samples: number
  /** 光暈（`bloom.ts`）。關掉時輸出趟不讀光暈、發光增益也回到 1（`glowGain.ts`，由呼叫端同步） */
  bloom: boolean
  /** 光暈門檻（線性，看最亮的通道）。受光面每個通道最亮約 1.5，要在它之上 */
  bloomThreshold: number
  /** 門檻的軟膝半寬（線性亮度） */
  bloomKnee: number
  /** 每個像素的上限（線性，看最亮的通道） */
  bloomCap: number
  /** 光暈加回畫面的倍率 */
  bloomStrength: number
  /** 光暈各級的權重（`bloom.ts` 的 `BLOOM_LEVELS` 個）。往後面的級數放，光暈越寬 */
  bloomWeights: readonly number[]
  /** 有記號的像素（海面碎光）用的各級權重：只放前幾級，光暈不往外擴（`bloom.ts`） */
  bloomTightWeights: readonly number[]
  /** 自動曝光（`autoExposure.ts`）：看亮處整體暗一點、轉回暗處慢慢亮回來。乘在 `exposure` 上 */
  autoExposure: boolean
  /**
   * 動態模糊（`motionBlur.ts`）。開著時畫面掛深度貼圖；每幀由 `setMotion` 給來源。
   * 光暈與自動曝光讀的是沒糊的畫面
   */
  motionBlur: MotionBlur
}

/**
 * 疊在世界上面的一趟，畫到目前的渲染目標。`under` 不是 null 時要跟著同一次 `render` 先畫：它是把
 * 世界鋪回去的全螢幕四邊形（`renderOrder` 最前、不管深度）。`world` 是世界那張畫面，給玻璃上的水折射用；
 * null = 它就是正在畫的這一張，讀不得。
 *
 * 【不能分兩次畫】多重取樣的畫面每次 `render` 結束就解析、顏色緩衝作廢
 */
export type SceneOverlay = (under: Mesh | null, world: Texture | null) => void

export interface HdrFrame {
  /** 實際的設定（取樣數是裝置支援之後的） */
  readonly options: Readonly<HdrOptions>
  /** 場景畫進的半浮點畫面（暖機要把目標設成它再編譯） */
  readonly target: WebGLRenderTarget
  /** 畫場景到半浮點畫面，再跑輸出趟到畫布 */
  /** `overlay`：世界畫完之後再疊一趟，見 `SceneOverlay` */
  draw(scene: Object3D, camera: Camera, overlay?: SceneOverlay | null): void
  /** 只跑輸出趟（半浮點畫面已經畫好） */
  present(): void
  /** 跟著畫布的繪圖緩衝尺寸（像素） */
  setSize(width: number, height: number): void
  setOptions(next: Partial<HdrOptions>): void
  /**
   * 這一幀動態模糊的來源，`draw` 之前給（`MotionBlurPass.setSources`）：這一幀走了多久、
   * 會動的東西、其中鏡頭跟著的那幾個。陣列由呼叫端持有、每幀重填；不配置記憶體
   */
  setMotion(frameSeconds: number, movers: readonly Object3D[], own: readonly Object3D[]): void
  /** 鏡頭上的水的折射圖（`lensRain.ts`）；null = 鏡頭是乾的 */
  setLensRain(map: Texture | null): void
  /** 下一幀當作沒有上一幀（換畫面、定格）：不糊 */
  resetMotion(): void
  /** 輸出趟的場景與相機：暖機時編譯用 */
  readonly outputScene: Scene
  readonly outputCamera: Camera
  /** 光暈的材質：暖機時編譯用 */
  readonly bloomMaterials: readonly ShaderMaterial[]
  /** 自動曝光（量測出口讀它的結果、改它的參數） */
  readonly exposure: AutoExposure
  dispose(): void
}

function bloomParams(o: HdrOptions): BloomParams {
  return {
    threshold: o.bloomThreshold, knee: o.bloomKnee, cap: o.bloomCap,
    weights: o.bloomWeights, tightWeights: o.bloomTightWeights,
  }
}

/**
 * 取不超過 `want` 的最大支援取樣數；沒有就 0。`supported` 是
 * `getInternalformatParameter(RENDERBUFFER, RGBA16F, SAMPLES)` 的結果（遞減，可能是空的：
 * 半浮點多重取樣是可選能力）
 */
export function pickSamples(supported: readonly number[], want: number): number {
  let best = 0
  for (const s of supported) if (s <= want && s > best) best = s
  return best
}

const FXAA_DECLS = ['uniform sampler2D tDiffuse;', 'uniform vec2 resolution;', 'varying vec2 vUv;']

/**
 * three `FXAAShader` 的片段字串拿掉它自己的宣告與 `main`，留下 `ApplyFXAA` 等函式。
 * 原文對不上就丟 —— three 升版改了它時不能靜默變成沒有抗鋸齒
 */
export function fxaaFunctions(source: string): string {
  let out = source
  for (const d of FXAA_DECLS) {
    if (!out.includes(d)) throw new Error(`hdrFrame：FXAA 找不到 ${d}`)
    out = out.replace(d, '')
  }
  const main = out.search(/void\s+main\s*\(\s*\)/)
  if (main < 0 || !out.includes('vec4 ApplyFXAA(')) throw new Error('hdrFrame：FXAA 的結構變了')
  return out.slice(0, main)
}

const OUTPUT_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`

/**
 * 輸出趟的片段著色器。`fxaa` 決定讀畫面時走不走 FXAA（在 sRGB 編碼值上做，正是 FXAA
 * 預期的輸入）。曲線由 `HDR_CURVE` define 選；Neutral／ACES／AgX 用 three
 * `tonemapping_pars_fragment` 原文提供的函式。
 *
 * 最後加不到一級的固定雜點：螢幕每色只有 256 級，黑煙、夜空這種又暗又平滑的漸層會斷成
 * 一圈圈像等高線的紋路，東西一動紋路就跟著爬。紅綠藍各錯開，亮度才不會一起跳
 */
export function hdrOutputFragment(fxaa: boolean): string {
  return /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform float uExposure;
uniform float uKnee;
uniform sampler2D tBloom;
uniform float uBloomStrength;
uniform sampler2D tAdapt;
uniform sampler2D tLensRain;
uniform float uLensRain;
varying vec2 vUv;
${ShaderChunk.tonemapping_pars_fragment}
${KNEE_GLSL}
${fxaa ? fxaaFunctions(FXAAShader.fragmentShader) : ''}
void main() {
  vec2 at = vUv;
  float water = 1.0;
  if ( uLensRain > 0.0 ) {
    // 鏡頭上的水（lensRain.ts）：RG 是折射方向、B 是明暗，都乘過 A
    vec4 w = texture2D( tLensRain, vUv );
    vec2 bend = ( 2.0 * w.rg - w.a ) * uLensRain;
    at = clamp( vUv + bend * vec2( resolution.x / resolution.y, 1.0 ), 0.001, 0.999 );
    water = 1.0 + 1.7 * ( w.b - 0.5 * w.a );
  }
  vec4 encoded = ${fxaa ? 'ApplyFXAA( tDiffuse, resolution, at )' : 'texture2D( tDiffuse, at )'};
  vec3 c = sRGBTransferEOTF( vec4( encoded.rgb, 1.0 ) ).rgb;
  #if HDR_BLOOM
    c += uBloomStrength * texture2D( tBloom, at ).rgb;
  #endif
  c *= water;
  c *= uExposure;
  #if HDR_AUTO_EXPOSURE
    // 自動曝光的倍率（autoExposure.ts 的 g）
    c *= texelFetch( tAdapt, ivec2( 0 ), 0 ).g;
  #endif
  #if HDR_CURVE == ${HDR_CURVES[0].id}
    c = hdrKnee( c, uKnee );
  #elif HDR_CURVE == ${HDR_CURVES[1].id}
    c = NeutralToneMapping( c );
  #elif HDR_CURVE == ${HDR_CURVES[2].id}
    c = ACESFilmicToneMapping( c );
  #elif HDR_CURVE == ${HDR_CURVES[3].id}
    c = AgXToneMapping( c );
  #endif
  vec3 grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) + vec3( 0.0, 0.333, 0.667 ) );
  gl_FragColor = vec4( sRGBTransferOETF( vec4( c, 1.0 ) ).rgb + ( grain - 0.5 ) / 255.0, 1.0 );
}
`
}

/**
 * 預設設定。`aa`、`bloom`、`motionBlur` 由呼叫端照設定頁給（`render/quality.ts` 的
 * `Antialias`、`PostFx`）
 */
export const HDR_DEFAULTS: Readonly<HdrOptions> = {
  curve: 'knee', knee: KNEE_DEFAULT, exposure: 1, aa: 'msaa', samples: 4,
  bloom: true, bloomThreshold: 2, bloomKnee: 0.5, bloomCap: 16, bloomStrength: 1,
  bloomWeights: BLOOM_WEIGHTS, bloomTightWeights: BLOOM_TIGHT_WEIGHTS, autoExposure: true,
  motionBlur: 'off',
}

/**
 * 這台裝置畫得了半浮點畫面嗎（WebGL2 ＋ `EXT_color_buffer_float`）。
 *
 * 【在另一張離屏畫布上查】遊戲的 context 建立時就要知道 `antialias` 給什麼，查不能等它
 * 建好；查完立刻釋放，不佔 context 名額
 */
export function hdrSupported(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (gl === null) return false
    const ok = gl.getExtension('EXT_color_buffer_float') !== null
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return ok
  } catch {
    return false
  }
}

/** 鏡頭上的水最多把畫面扭到多遠以外，畫面高的幾分之幾 */
const LENS_BEND = 0.14

/** 裝置支援的半浮點取樣數 */
function supportedSamples(renderer: WebGLRenderer): number[] {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const list = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null
  return list === null ? [] : Array.from(list)
}

export function createHdrFrame(renderer: WebGLRenderer, initial: Partial<HdrOptions> = {}): HdrFrame {
  const supported = supportedSamples(renderer)
  const options: HdrOptions = { ...HDR_DEFAULTS, ...initial }

  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: true, stencilBuffer: false })
  target.texture.name = 'hdr-frame'
  target.texture.minFilter = LinearFilter
  target.texture.magFilter = LinearFilter
  target.texture.generateMipmaps = false

  const bloom = createBloom(renderer, bloomParams(options))
  const exposure = createAutoExposure(renderer)
  const motion = createMotionBlur(renderer)
  /** 動態模糊開著時掛在 `target` 上（多重取樣時 three 在 resolve 時一起 blit 過來） */
  const depthTexture = new DepthTexture(1, 1)
  /** 上一次 `present` 的時間（ms）；自動曝光照兩幀之間的牆鐘時間適應 */
  let lastPresent = -1

  const resolution = new Vector2(1, 1)
  const material = new ShaderMaterial({
    uniforms: {
      tDiffuse: { value: target.texture },
      resolution: { value: resolution },
      uExposure: { value: options.exposure },
      uKnee: { value: options.knee },
      tBloom: { value: bloom.texture },
      uBloomStrength: { value: options.bloomStrength },
      tAdapt: { value: exposure.texture },
      tLensRain: { value: null as Texture | null },
      uLensRain: { value: 0 },
      // `tonemapping_pars_fragment` 的曲線函式自己乘它；曝光已經由 uExposure 乘過
      toneMappingExposure: { value: 1 },
    },
    vertexShader: OUTPUT_VERTEX,
    fragmentShader: hdrOutputFragment(false),
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const quadGeometry = new PlaneGeometry(2, 2)
  const outputScene = new Scene()
  const quad = new Mesh(quadGeometry, material)
  quad.frustumCulled = false
  outputScene.add(quad)
  const outputCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  /** 只動畫面；`options.samples` 是想要的取樣數，留著給下一次換回多重取樣 */
  function setSamples(samples: number): void {
    if (target.samples === samples) return
    target.samples = samples
    target.dispose()
  }

  /** 綁一次目標（第一次綁會配置附件），查這個顏色＋深度的組合完不完整 */
  function complete(): boolean {
    const gl = renderer.getContext()
    const previous = renderer.getRenderTarget()
    renderer.setRenderTarget(target)
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    renderer.setRenderTarget(previous)
    return ok
  }

  /**
   * 動態模糊開著才掛深度貼圖。關掉時深度貼圖釋放、動態模糊自己的幾張畫面縮成 1×1
   * （3200×1800 時兩者合計約 115 MB）；換了附件就忘掉上一幀
   */
  function applyDepth(): void {
    const want = options.motionBlur === 'off' ? null : depthTexture
    if (target.depthTexture === want) return
    target.depthTexture = want
    target.dispose()
    if (want === null) {
      depthTexture.dispose()
      motion.setSize(1, 1)
    } else {
      motion.setSize(target.width, target.height)
    }
    motion.reset()
  }

  /**
   * 依設定挑取樣數。取樣清單只說格式支援，不保證附件組合完整：多重取樣不支援或不完整時
   * 退到 FXAA；連單取樣掛深度貼圖都不完整時關掉動態模糊
   */
  function applySamples(): void {
    const want = options.aa === 'msaa' ? pickSamples(supported, options.samples) : 0
    if (options.aa === 'msaa' && want === 0) options.aa = 'fxaa'
    setSamples(want)
    if (want > 0 && !complete()) {
      console.warn(`hdrFrame：${want} 倍多重取樣的畫面不完整，改用 FXAA`)
      options.aa = 'fxaa'
      setSamples(0)
    }
    if (options.motionBlur !== 'off' && target.samples === 0 && !complete()) {
      console.warn('hdrFrame：掛深度貼圖的畫面不完整，關掉動態模糊')
      options.motionBlur = 'off'
      applyDepth()
    }
  }

  function applyShader(): void {
    const fxaa = options.aa === 'fxaa'
    material.fragmentShader = hdrOutputFragment(fxaa)
    material.defines = {
      HDR_CURVE: HDR_CURVES.find((c) => c.name === options.curve)!.id,
      HDR_BLOOM: options.bloom ? 1 : 0,
      HDR_AUTO_EXPOSURE: options.autoExposure ? 1 : 0,
    }
    // 設定一改就直接取實測值：關著那段時間的舊值不算，光暈開關也會改變測到的亮度
    exposure.snap()
    material.uniforms['uExposure']!.value = options.exposure
    material.uniforms['uKnee']!.value = options.knee
    material.uniforms['uBloomStrength']!.value = options.bloomStrength
    bloom.setParams(bloomParams(options))
    material.needsUpdate = true
  }

  applyDepth()
  applySamples()
  applyShader()

  /** 把一張畫面原樣鋪回 `target`（值已經是 sRGB 編碼的，不再轉） */
  const copyMaterial = new ShaderMaterial({
    uniforms: { tDiffuse: { value: null as Texture | null } },
    vertexShader: OUTPUT_VERTEX,
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D( tDiffuse, vUv ); }',
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const copyQuad = new Mesh(quadGeometry, copyMaterial)
  copyQuad.frustumCulled = false
  copyQuad.renderOrder = -1000

  /**
   * 在畫好的世界上面再畫一趟（座艙），畫進 `target`。`world` 是世界（動態模糊過的或原本的）。
   *
   * 【自動曝光只量世界】暗的座艙算進去的話，低頭看儀表時外面會變亮
   * 【先把世界鋪回去】動態模糊的結果在另一張畫面上；多重取樣時 `target` 的顏色緩衝在解析之後就作廢，
   * 不鋪回去的話疊出來的底是未定義的
   */
  function drawOver(world: Texture, overlay: SceneOverlay): void {
    const { autoReset } = renderer.info
    renderer.info.autoReset = false
    if (options.autoExposure) meter(target.texture, null)
    renderer.setRenderTarget(target)
    copyMaterial.uniforms['tDiffuse']!.value = world
    // 動態模糊已經讀過世界的深度，這一趟的沒有人用
    target.resolveDepthBuffer = false
    const readable = world !== target.texture || target.samples > 0
    overlay(readable ? copyQuad : null, readable ? world : null)
    renderer.info.autoReset = autoReset
  }

  /** 自動曝光照兩幀之間的牆鐘時間適應 */
  function meter(shown: Texture, glow: Texture | null): void {
    const now = performance.now()
    const dt = lastPresent < 0 ? 0 : (now - lastPresent) / 1000
    exposure.update(shown, glow, options.bloomStrength, dt)
    material.uniforms['tAdapt']!.value = exposure.texture
    lastPresent = now
  }

  /**
   * 光暈（開著時）＋輸出趟畫到畫布；畫完還原呼叫前的渲染目標。`shown` 是輸出趟讀的畫面
   * （糊過的或原本的）；光暈與自動曝光一律讀原本的。`metered`：曝光已經量過了
   */
  function present(shown: Texture = target.texture, metered = false): void {
    material.uniforms['tDiffuse']!.value = shown
    if (options.bloom) bloom.render(target.texture)
    if (options.autoExposure && !metered) meter(target.texture, options.bloom ? bloom.texture : null)
    const autoReset = renderer.info.autoReset
    const previous = renderer.getRenderTarget()
    renderer.info.autoReset = false
    try {
      renderer.setRenderTarget(null)
      renderer.render(outputScene, outputCamera)
    } finally {
      renderer.info.autoReset = autoReset
      renderer.setRenderTarget(previous)
    }
  }

  return {
    get options() { return options },
    target,
    outputScene,
    outputCamera,
    draw(scene, camera, overlay = null) {
      const previous = renderer.getRenderTarget()
      // 解析出來的深度只有動態模糊讀
      target.resolveDepthBuffer = target.depthTexture !== null
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      let shown: Texture = target.texture
      const perspective = camera as PerspectiveCamera
      if (options.motionBlur !== 'off' && perspective.isPerspectiveCamera === true) {
        const autoReset = renderer.info.autoReset
        renderer.info.autoReset = false
        try {
          shown = motion.render(target.texture, depthTexture, perspective, options.motionBlur)
        } finally {
          renderer.info.autoReset = autoReset
        }
      }
      if (overlay !== null) {
        drawOver(shown, overlay)
        shown = target.texture
      }
      renderer.setRenderTarget(previous)
      present(shown, overlay !== null)
    },
    present: () => present(),
    setSize(width, height) {
      const w = Math.max(1, Math.round(width))
      const h = Math.max(1, Math.round(height))
      if (target.width !== w || target.height !== h) target.setSize(w, h)
      resolution.set(1 / w, 1 / h)
      bloom.setSize(w, h)
      exposure.setSize(w, h)
      if (options.motionBlur !== 'off') motion.setSize(w, h)
    },
    setOptions(next) {
      Object.assign(options, next)
      applyDepth()
      applySamples()
      applyShader()
    },
    setMotion(frameSeconds, movers, own) {
      motion.setSources(frameSeconds, movers, own)
    },
    setLensRain(map) {
      material.uniforms['tLensRain']!.value = map
      material.uniforms['uLensRain']!.value = map === null ? 0 : LENS_BEND
    },
    resetMotion: () => motion.reset(),
    bloomMaterials: bloom.materials,
    exposure,
    dispose() {
      target.dispose()
      depthTexture.dispose()
      material.dispose()
      copyMaterial.dispose()
      quadGeometry.dispose()
      bloom.dispose()
      exposure.dispose()
      motion.dispose()
    },
  }
}
