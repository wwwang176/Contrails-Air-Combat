import {
  FloatType, HalfFloatType, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector3,
  WebGLRenderTarget,
  type Texture, type WebGLRenderer,
} from 'three'

/**
 * # 自動曝光（眼睛適應）
 *
 * 量這一幀畫面（含光暈）的亮度，把曝光往反方向推：轉向亮處（太陽、白雲、雪地）整體暗一點，
 * 轉回暗處再慢慢亮回來。變亮時適應得快（`darkenSeconds`）、變暗時慢（`brightenSeconds`），
 * 與眼睛一樣。
 *
 * ```
 * 畫面＋光暈（線性）─測光─► 32 × 18 格（每格 16 點、中央權重高）
 *   ─適應─► 1 × 1：r = 眼睛適應到的亮度、g = 曝光倍率、b = 長期平均（兩張輪流讀寫）
 *   輸出趟讀 g
 * ```
 *
 * 【量的是感知亮度】每點取線性亮度的 1/2.2 次方再平均：太陽那幾十個像素再亮也只是幾十個
 * 像素，不會一下把整個畫面壓黑；大片的白雲、雪地、天空才推得動。
 *
 * 【倍率對長期平均算，有上下限】長期平均是這一場平常的亮度，所以各時段色盤配好的亮度不變，
 * 夜裡不會被推成白天；只在轉向的那一陣子偏離，`min`～`max` 夾住偏離的幅度。
 *
 * 【全在 GPU 上】測光與適應都是一趟小繪製，讀回 CPU 只在量測出口。不配置記憶體。
 */

/** 測光的格數 */
export const METER_W = 32
export const METER_H = 18

/**
 * 自動曝光的參數。倍率 = (長期平均 ÷ 眼睛適應到的亮度)^`strength`，夾在 `min`～`max`。
 * 長期平均（`baselineSeconds`）就是這一場、這個時段平常的亮度，所以各時段色盤配好的亮度
 * 不變，只有轉向亮處、暗處的那一陣子暗一下、亮一下，再慢慢回到原樣
 */
export interface AutoExposureParams {
  strength: number
  min: number
  max: number
  /** 變亮時（曝光往下）的時間常數，秒 */
  darkenSeconds: number
  /** 變暗時（曝光往上）的時間常數，秒 */
  brightenSeconds: number
  /** 長期平均的時間常數，秒 */
  baselineSeconds: number
  /** 中央權重：權重是 exp(−(離中心距離 × center)²)，距離以畫面高為 1 */
  center: number
}

export const AUTO_EXPOSURE: AutoExposureParams = {
  strength: 0.5, min: 0.75, max: 1.25, darkenSeconds: 0.6, brightenSeconds: 2.5, baselineSeconds: 30,
  center: 1.6,
}

/**
 * 這一幀往實測值靠近的比例：`1 − e^(−dt/τ)`，x = 變亮、y = 變暗、z = 長期平均。`dt` 夾在
 * 0～0.25 秒，分頁切回來的那一幀不會一步跳到底
 */
export function adaptRates(dt: number, p: AutoExposureParams, out: Vector3): Vector3 {
  const t = Math.min(Math.max(dt, 0), 0.25)
  return out.set(
    1 - Math.exp(-t / p.darkenSeconds), 1 - Math.exp(-t / p.brightenSeconds), 1 - Math.exp(-t / p.baselineSeconds))
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`

/** 畫面（sRGB 編碼值）＋光暈（線性）→ 每格的加權感知亮度（r）與權重（g） */
export const METER_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloomStrength;
uniform float uAspect;
uniform float uCenter;
varying vec2 vUv;

void main() {
  vec2 cell = vec2( ${METER_W.toFixed(1)}, ${METER_H.toFixed(1)} );
  float sum = 0.0;
  for ( int j = 0; j < 4; j++ ) {
    for ( int i = 0; i < 4; i++ ) {
      vec2 uv = vUv + ( vec2( float( i ), float( j ) ) - 1.5 ) / ( 4.0 * cell );
      vec3 c = sRGBTransferEOTF( vec4( max( texture2D( tScene, uv ).rgb, vec3( 0.0 ) ), 1.0 ) ).rgb;
      c += uBloomStrength * texture2D( tBloom, uv ).rgb;
      sum += pow( max( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0 ), 1.0 / 2.2 );
    }
  }
  vec2 d = ( vUv - 0.5 ) * vec2( uAspect, 1.0 ) * uCenter;
  float w = exp( -dot( d, d ) );
  gl_FragColor = vec4( sum / 16.0 * w, w, 0.0, 1.0 );
}
`

/**
 * 測光格 → 眼睛適應到的亮度（r）、曝光倍率（g）、長期平均（b）。`uSnap` = 1 時兩個都直接取
 * 實測值（第一幀、剛開）
 */
export const ADAPT_FRAGMENT = /* glsl */ `
uniform sampler2D tMeter;
uniform sampler2D tPrev;
uniform vec3 uRates;
uniform float uSnap;
uniform vec3 uExposure;
varying vec2 vUv;

void main() {
  float sum = 0.0;
  float weight = 0.0;
  for ( int y = 0; y < ${METER_H}; y++ ) {
    for ( int x = 0; x < ${METER_W}; x++ ) {
      vec2 m = texelFetch( tMeter, ivec2( x, y ), 0 ).rg;
      sum += m.x;
      weight += m.y;
    }
  }
  float now = sum / max( weight, 1e-5 );
  vec3 prev = texelFetch( tPrev, ivec2( 0 ), 0 ).rgb;
  // 上一幀的值不合法（context 恢復後貼圖歸零、非有限值）也直接取實測值：長期平均從 0 爬回來
  // 要好幾十秒，那段時間倍率一直釘在下限
  bool fresh = uSnap > 0.5 || !( prev.r > 0.0 && prev.b > 0.0 && prev.r < 1e4 && prev.b < 1e4 );
  // 比適應到的亮：往下調曝光，快；比較暗：往上調，慢
  float rate = now > prev.r ? uRates.x : uRates.y;
  float adapted = fresh ? now : mix( prev.r, now, rate );
  float baseline = fresh ? now : mix( prev.b, now, uRates.z );
  // uExposure = (strength, min, max)
  float factor = clamp( pow( baseline / max( adapted, 1e-4 ), uExposure.x ), uExposure.y, uExposure.z );
  gl_FragColor = vec4( adapted, factor, baseline, 1.0 );
}
`

export interface AutoExposure {
  /** 這一幀的結果：1 × 1，r = 適應到的亮度、g = 曝光倍率、b = 長期平均。每次 `update` 之後換一張 */
  readonly texture: Texture
  /** 量這一幀、往前適應 `dt` 秒。`bloom` 是光暈結果（線性），光暈關著時給 null */
  update(scene: Texture, bloom: Texture | null, bloomStrength: number, dt: number): void
  /** 下一次 `update` 直接取實測值，不慢慢適應 */
  snap(): void
  /**
   * 停住適應（`dt` 當 0）。定格畫面用：snap 之後倍率剛好是 1、之後每幀逐位元不變，同一個定格
   * 拍兩次是同一張圖
   */
  hold(on: boolean): void
  /** 讀回這一幀的 [適應到的亮度, 曝光倍率, 長期平均]（**量測出口**用，會等 GPU） */
  read(): [number, number, number]
  setSize(width: number, height: number): void
  /** 參數（就地改，下一次 `update` 生效） */
  readonly params: AutoExposureParams
  readonly materials: readonly ShaderMaterial[]
  dispose(): void
}

/**
 * 適應那兩張要全浮點：長期平均一幀只往實測值靠萬分之幾，比半浮點在 0.5 附近的間距（2^-11）
 * 還小，用半浮點會卡住不動
 */
function smallTarget(w: number, h: number, type: typeof HalfFloatType | typeof FloatType): WebGLRenderTarget {
  const t = new WebGLRenderTarget(w, h, { type, depthBuffer: false, stencilBuffer: false })
  t.texture.minFilter = NearestFilter
  t.texture.magFilter = NearestFilter
  t.texture.generateMipmaps = false
  return t
}

export function createAutoExposure(
  renderer: WebGLRenderer, params: AutoExposureParams = { ...AUTO_EXPOSURE },
): AutoExposure {
  const meter = smallTarget(METER_W, METER_H, HalfFloatType)
  meter.texture.name = 'exposure-meter'
  const adapt = [smallTarget(1, 1, FloatType), smallTarget(1, 1, FloatType)]
  adapt[0]!.texture.name = 'exposure-a'
  adapt[1]!.texture.name = 'exposure-b'
  /** 這一幀寫哪一張；另一張是上一幀的 */
  let write = 0
  let snapNext = true
  let held = false

  const meterMaterial = new ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uBloomStrength: { value: 0 },
      uAspect: { value: 16 / 9 },
      uCenter: { value: params.center },
    },
    vertexShader: VERTEX,
    fragmentShader: METER_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const rates = new Vector3()
  const exposure = { value: new Vector3() }
  const adaptMaterial = new ShaderMaterial({
    uniforms: {
      tMeter: { value: meter.texture },
      tPrev: { value: adapt[1]!.texture },
      uRates: { value: rates },
      uSnap: { value: 1 },
      uExposure: exposure,
    },
    vertexShader: VERTEX,
    fragmentShader: ADAPT_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })

  const geometry = new PlaneGeometry(2, 2)
  const quad = new Mesh(geometry, meterMaterial)
  quad.frustumCulled = false
  const scene = new Scene()
  scene.add(quad)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  function pass(material: ShaderMaterial, target: WebGLRenderTarget): void {
    quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
  }

  const self: AutoExposure = {
    get texture() { return adapt[write]!.texture },
    params,
    materials: [meterMaterial, adaptMaterial],
    update(sceneTexture, bloom, bloomStrength, dt) {
      const previous = renderer.getRenderTarget()
      const autoReset = renderer.info.autoReset
      renderer.info.autoReset = false
      try {
        write = 1 - write
        meterMaterial.uniforms['tScene']!.value = sceneTexture
        // 光暈關著時那一項乘 0（null 由 three 綁空貼圖）
        meterMaterial.uniforms['tBloom']!.value = bloom
        meterMaterial.uniforms['uBloomStrength']!.value = bloom === null ? 0 : bloomStrength
        meterMaterial.uniforms['uCenter']!.value = params.center
        pass(meterMaterial, meter)
        adaptRates(held ? 0 : dt, params, rates)
        exposure.value.set(params.strength, params.min, params.max)
        adaptMaterial.uniforms['tPrev']!.value = adapt[1 - write]!.texture
        adaptMaterial.uniforms['uSnap']!.value = snapNext ? 1 : 0
        snapNext = false
        pass(adaptMaterial, adapt[write]!)
      } finally {
        renderer.info.autoReset = autoReset
        renderer.setRenderTarget(previous)
      }
    },
    snap() { snapNext = true },
    hold(on) { held = on },
    read() {
      const data = new Float32Array(4)
      renderer.readRenderTargetPixels(adapt[write]!, 0, 0, 1, 1, data)
      return [data[0]!, data[1]!, data[2]!]
    },
    setSize(width, height) {
      meterMaterial.uniforms['uAspect']!.value = width / Math.max(1, height)
    },
    dispose() {
      meter.dispose()
      for (const t of adapt) t.dispose()
      meterMaterial.dispose()
      adaptMaterial.dispose()
      geometry.dispose()
    },
  }
  return self
}
