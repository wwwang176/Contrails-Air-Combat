import {
  HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderChunk,
  ShaderMaterial, Vector2, Vector4, WebGLRenderTarget,
  type Camera, type Object3D, type WebGLRenderer,
} from 'three'
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js'
import { BLUR_TAPS, SPEED_BLUR_GLSL } from './speedBlur'
import { KNEE_DEFAULT, KNEE_GLSL } from './toneCurve'
import { BLOOM_TIGHT_WEIGHTS, BLOOM_WEIGHTS, createBloom, type BloomParams } from './bloom'
import { createAutoExposure, type AutoExposure } from './autoExposure'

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
  /** 速度模糊（`speedBlur.ts`）。開著時每幀由 `setBlur` 給這一幀的強度 */
  speedBlur: boolean
  /** 自動曝光（`autoExposure.ts`）：看亮處整體暗一點、轉回暗處慢慢亮回來。乘在 `exposure` 上 */
  autoExposure: boolean
}

export interface HdrFrame {
  /** 實際的設定（取樣數是裝置支援之後的） */
  readonly options: Readonly<HdrOptions>
  /** 場景畫進的半浮點畫面（暖機要把目標設成它再編譯） */
  readonly target: WebGLRenderTarget
  /** 畫場景到半浮點畫面，再跑輸出趟到畫布 */
  draw(scene: Object3D, camera: Camera): void
  /** 只跑輸出趟（半浮點畫面已經畫好） */
  present(): void
  /** 跟著畫布的繪圖緩衝尺寸（像素） */
  setSize(width: number, height: number): void
  setOptions(next: Partial<HdrOptions>): void
  /**
   * 這一幀的速度模糊：前進點（畫面 0～1，y 朝上）、強度、不糊的橢圓（中心 xy、半徑 zw；
   * 半徑 0 是沒有）。`speedBlur` 關著時不生效。不配置記憶體
   */
  setBlur(center: Vector2, amount: number, mask: Vector4): void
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
 * `tonemapping_pars_fragment` 原文提供的函式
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
varying vec2 vUv;
${ShaderChunk.tonemapping_pars_fragment}
${KNEE_GLSL}
${fxaa ? fxaaFunctions(FXAAShader.fragmentShader) : ''}
${SPEED_BLUR_GLSL}
void main() {
  vec3 c;
  int taps = 1;
  #if HDR_BLUR
    vec2 smear = speedBlurSmear( vUv );
    taps = speedBlurTaps( smear, resolution );
    if ( taps > 1 ) {
      c = vec3( 0.0 );
      for ( int i = 0; i < ${BLUR_TAPS}; i++ ) {
        if ( i >= taps ) break;
        vec2 at = vUv - smear * ( float( i ) / float( taps - 1 ) - 0.5 );
        c += sRGBTransferEOTF( vec4( texture2D( tDiffuse, at ).rgb, 1.0 ) ).rgb;
      }
      c /= float( taps );
    }
  #endif
  if ( taps <= 1 ) {
    vec4 encoded = ${fxaa ? 'ApplyFXAA( tDiffuse, resolution, vUv )' : 'texture2D( tDiffuse, vUv )'};
    c = sRGBTransferEOTF( vec4( encoded.rgb, 1.0 ) ).rgb;
  }
  #if HDR_BLOOM
    c += uBloomStrength * texture2D( tBloom, vUv ).rgb;
  #endif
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
  gl_FragColor = vec4( sRGBTransferOETF( vec4( c, 1.0 ) ).rgb, 1.0 );
}
`
}

/** 預設設定。`aa` 由呼叫端照設定頁的抗鋸齒給（`render/quality.ts` 的 `Antialias`） */
export const HDR_DEFAULTS: Readonly<HdrOptions> = {
  curve: 'knee', knee: KNEE_DEFAULT, exposure: 1, aa: 'msaa', samples: 4,
  bloom: true, bloomThreshold: 2, bloomKnee: 0.5, bloomCap: 16, bloomStrength: 1,
  bloomWeights: BLOOM_WEIGHTS, bloomTightWeights: BLOOM_TIGHT_WEIGHTS, speedBlur: true,
  autoExposure: true,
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
      // `tonemapping_pars_fragment` 的曲線函式自己乘它；曝光已經由 uExposure 乘過
      toneMappingExposure: { value: 1 },
      uBlurCenter: { value: new Vector2(0.5, 0.5) },
      uBlurAmount: { value: 0 },
      uBlurMask: { value: new Vector4() },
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
   * 依設定挑取樣數。取樣清單只說格式支援，不保證附件組合完整：多重取樣不支援或不完整時
   * 退到 FXAA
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
  }

  function applyShader(): void {
    const fxaa = options.aa === 'fxaa'
    material.fragmentShader = hdrOutputFragment(fxaa)
    material.defines = {
      HDR_CURVE: HDR_CURVES.find((c) => c.name === options.curve)!.id,
      HDR_BLOOM: options.bloom ? 1 : 0,
      HDR_BLUR: options.speedBlur ? 1 : 0,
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

  applySamples()
  applyShader()

  /** 光暈（開著時）＋輸出趟畫到畫布；畫完還原呼叫前的渲染目標 */
  function present(): void {
    if (options.bloom) bloom.render(target.texture)
    const now = performance.now()
    if (options.autoExposure) {
      const dt = lastPresent < 0 ? 0 : (now - lastPresent) / 1000
      exposure.update(target.texture, options.bloom ? bloom.texture : null, options.bloomStrength, dt)
      material.uniforms['tAdapt']!.value = exposure.texture
    }
    lastPresent = now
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
    draw(scene, camera) {
      const previous = renderer.getRenderTarget()
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      renderer.setRenderTarget(previous)
      present()
    },
    present,
    setSize(width, height) {
      const w = Math.max(1, Math.round(width))
      const h = Math.max(1, Math.round(height))
      if (target.width !== w || target.height !== h) target.setSize(w, h)
      resolution.set(1 / w, 1 / h)
      bloom.setSize(w, h)
      exposure.setSize(w, h)
    },
    setOptions(next) {
      Object.assign(options, next)
      applySamples()
      applyShader()
    },
    setBlur(center, amount, mask) {
      const u = material.uniforms
      ;(u['uBlurCenter']!.value as Vector2).copy(center)
      u['uBlurAmount']!.value = amount
      ;(u['uBlurMask']!.value as Vector4).copy(mask)
    },
    bloomMaterials: bloom.materials,
    exposure,
    dispose() {
      target.dispose()
      material.dispose()
      quadGeometry.dispose()
      bloom.dispose()
      exposure.dispose()
    },
  }
}
