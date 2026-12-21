import {
  HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial,
  Vector2, WebGLRenderTarget,
  type Texture, type WebGLRenderer,
} from 'three'

/**
 * # 光暈
 *
 * 從半浮點畫面挑出比門檻亮的部分，逐級縮小再逐級放大累加，結果（線性）由輸出趟在曲線之前
 * 加回去。
 *
 * ```
 * 畫面（全解析度、sRGB 編碼值）
 *   ─預濾─► down[0]（半解析度、線性、已扣門檻）─縮小─► down[1] … down[n−1]
 *   up[n−1] = down[n−1] × w[n−1]
 *   up[i]   = down[i] × w[i] ＋ 帳篷濾波(up[i+1])     （由小往大）
 *   輸出趟讀 up[0]
 * ```
 *
 * 【預濾在全解析度取樣】13 點下取樣（Jimenez 2014），每一點先扣門檻再平均。曳光彈只有一兩個
 * 像素寬，先縮小再挑亮點會被平均到門檻以下。
 *
 * 【每個像素的亮度先夾在上限】加法混色在編碼值上相加，解碼取 2.4 次方：亮度隨重疊張數暴增
 * （彈數 6 → 48，最亮從 50 到 293）。沒有上限時光暈大小跟著張數跑，整個畫面洗白。
 *
 * 【預濾用固定權重，不做亮度加權（Karis）】亮度加權把只佔一組取樣的亮點壓到 1 以下，細的
 * 曳光彈因此沒有光暈。孤立亮點的上限由 `cap` 管。火球塊 alphaHash 的雜點只出現在淡出的
 * 最後一段，那時已經暗到門檻以下。
 *
 * 【render 不配置記憶體、畫完還原渲染目標與 `info.autoReset`】與 `hdrFrame.present` 同一套。
 */

/** 預濾到第一級之後還要縮小幾次。第一級是畫面的一半 */
export const BLOOM_LEVELS = 6

/**
 * 各級疊回去的權重，由第一級（最小的模糊）到最後一級。後幾級（外圈）的亮度跟著超過門檻的
 * 面積走，加重它們時大爆炸的光暈變大，曳光彈、小空炸這種小亮點幾乎不變
 */
export const BLOOM_WEIGHTS = [0.4, 0.6, 0.9, 1.4, 1.8, 2.0]

/** 各級的寬高：第一級是 `ceil(w/2) × ceil(h/2)`，之後逐級減半，最小 1 */
export function bloomMipSizes(width: number, height: number, levels: number): [number, number][] {
  const out: [number, number][] = []
  let w = width
  let h = height
  for (let i = 0; i < levels; i++) {
    w = Math.max(1, Math.ceil(w / 2))
    h = Math.max(1, Math.ceil(h / 2))
    out.push([w, h])
  }
  return out
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`

/**
 * 小光暈的各級權重，用在有記號的像素（畫面透明度低於 1，見 `PREFILTER_FRAGMENT`）。
 * 只放前幾級：亮度再高，光暈也不往外擴
 */
export const BLOOM_TIGHT_WEIGHTS = [1, 1, 0.3, 0, 0, 0]

/** 13 點下取樣的取樣點（來源像素為單位）。分成中央一組與四角四組；alpha 是小光暈那一份 */
const TAPS = /* glsl */ `
  vec4 a = tap( vec2( -2.0, -2.0 ) );
  vec4 b = tap( vec2(  0.0, -2.0 ) );
  vec4 c = tap( vec2(  2.0, -2.0 ) );
  vec4 d = tap( vec2( -1.0, -1.0 ) );
  vec4 e = tap( vec2(  1.0, -1.0 ) );
  vec4 f = tap( vec2( -2.0,  0.0 ) );
  vec4 g = tap( vec2(  0.0,  0.0 ) );
  vec4 h = tap( vec2(  2.0,  0.0 ) );
  vec4 i = tap( vec2( -1.0,  1.0 ) );
  vec4 j = tap( vec2(  1.0,  1.0 ) );
  vec4 k = tap( vec2( -2.0,  2.0 ) );
  vec4 l = tap( vec2(  0.0,  2.0 ) );
  vec4 m = tap( vec2(  2.0,  2.0 ) );
  vec4 g0 = ( d + e + i + j ) * 0.25;
  vec4 g1 = ( a + b + f + g ) * 0.25;
  vec4 g2 = ( b + c + g + h ) * 0.25;
  vec4 g3 = ( f + g + k + l ) * 0.25;
  vec4 g4 = ( g + h + l + m ) * 0.25;
`

/**
 * 全解析度的編碼值 → 第一級：解碼、夾上限、扣門檻（軟膝）、13 點固定權重平均。
 *
 * 門檻與上限看**最亮的通道**，不看亮度（luminance）。純紅的亮度只有紅通道的 0.21 倍，火球
 * 由黃轉橘紅之後亮度掉到門檻下、光暈立刻消失；受光面任何一個通道都不超過約 1.5，門檻 2 照樣擋得住。
 *
 * 每個取樣點讀周圍 4 個原始像素，**各自**判門檻後才按雙線性權重混合。用硬體插值的話，
 * 細亮線先跟旁邊的暗像素平均掉：1 像素寬、線性 2.5 的線剩 0.5，達不到門檻，曳光彈不發光。
 *
 * 【透明度低於 1 是記號】超過門檻的部分有 `1 − a` 移到 alpha（取最亮的通道、只剩亮度），
 * 往後只照 `tightWeights` 疊回去，光暈不往外擴。不透明的材質一律寫 1，加法與取最大值混色
 * 只會把透明度往上推，所以一般的像素走原本那一組權重、算出來的值一點都不變。現在做記號的
 * 只有海面碎光（`oceanShaders.ts`）；它近乎白色，只留亮度看不出差別
 */
export const PREFILTER_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
uniform float uCap;
varying vec2 vUv;

vec4 pick( vec4 encoded ) {
  vec3 c = sRGBTransferEOTF( vec4( max( encoded.rgb, vec3( 0.0 ) ), 1.0 ) ).rgb;
  float y = max( c.r, max( c.g, c.b ) );
  if ( y > uCap ) {
    c *= uCap / y;
    y = uCap;
  }
  float soft = clamp( y - uThreshold + uKnee, 0.0, 2.0 * uKnee );
  soft = soft * soft / ( 4.0 * uKnee + 1e-5 );
  vec3 over = c * ( max( soft, y - uThreshold ) / max( y, 1e-5 ) );
  float tight = clamp( 1.0 - encoded.a, 0.0, 1.0 );
  return vec4( over * ( 1.0 - tight ), max( over.r, max( over.g, over.b ) ) * tight );
}

vec4 texel( ivec2 p, ivec2 hi ) {
  return pick( texelFetch( tSource, clamp( p, ivec2( 0 ), hi ), 0 ) );
}

vec4 tap( vec2 o ) {
  ivec2 hi = textureSize( tSource, 0 ) - 1;
  vec2 f = ( vUv + o * uTexel ) * vec2( hi + 1 ) - 0.5;
  vec2 base = floor( f );
  vec2 w = f - base;
  ivec2 p = ivec2( base );
  vec4 c00 = texel( p, hi );
  vec4 c10 = texel( p + ivec2( 1, 0 ), hi );
  vec4 c01 = texel( p + ivec2( 0, 1 ), hi );
  vec4 c11 = texel( p + ivec2( 1, 1 ), hi );
  return mix( mix( c00, c10, w.x ), mix( c01, c11, w.x ), w.y );
}

void main() {
  ${TAPS}
  gl_FragColor = g0 * 0.5 + ( g1 + g2 + g3 + g4 ) * 0.125;
}
`

/** 第 i 級 → 第 i+1 級：13 點下取樣，固定權重；alpha（小光暈那一份）一起縮 */
const DOWN_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;

vec4 tap( vec2 o ) {
  return texture2D( tSource, vUv + o * uTexel );
}

void main() {
  ${TAPS}
  gl_FragColor = g0 * 0.5 + ( g1 + g2 + g3 + g4 ) * 0.125;
}
`

/**
 * up[i] = down[i] × uWeight ＋ down[i] 的小光暈那一份 × uTightWeight ＋ 帳篷濾波(up[i+1])。
 * 最小一級 uHasPrev = 0。結果只有 rgb
 */
const UP_FRAGMENT = /* glsl */ `
uniform sampler2D tDown;
uniform sampler2D tPrev;
uniform vec2 uPrevTexel;
uniform float uWeight;
uniform float uTightWeight;
uniform float uHasPrev;
varying vec2 vUv;

void main() {
  vec4 d = texture2D( tDown, vUv );
  vec3 c = d.rgb * uWeight + vec3( d.a * uTightWeight );
  if ( uHasPrev > 0.5 ) {
    vec2 t = uPrevTexel;
    vec3 s = texture2D( tPrev, vUv + vec2( -t.x, -t.y ) ).rgb
      + texture2D( tPrev, vUv + vec2( 0.0, -t.y ) ).rgb * 2.0
      + texture2D( tPrev, vUv + vec2( t.x, -t.y ) ).rgb
      + texture2D( tPrev, vUv + vec2( -t.x, 0.0 ) ).rgb * 2.0
      + texture2D( tPrev, vUv ).rgb * 4.0
      + texture2D( tPrev, vUv + vec2( t.x, 0.0 ) ).rgb * 2.0
      + texture2D( tPrev, vUv + vec2( -t.x, t.y ) ).rgb
      + texture2D( tPrev, vUv + vec2( 0.0, t.y ) ).rgb * 2.0
      + texture2D( tPrev, vUv + vec2( t.x, t.y ) ).rgb;
    c += s * ( 1.0 / 16.0 );
  }
  gl_FragColor = vec4( c, 1.0 );
}
`

export interface BloomParams {
  /** 門檻（線性，看最亮的通道） */
  threshold: number
  /** 軟膝的半寬（線性亮度） */
  knee: number
  /** 每個像素的上限（線性，看最亮的通道） */
  cap: number
  /** 各級疊回去的權重（`BLOOM_LEVELS` 個，由第一級起）。往後面的級數放，光暈越寬 */
  weights: readonly number[]
  /** 有記號的像素（畫面透明度低於 1）用的各級權重，同樣 `BLOOM_LEVELS` 個 */
  tightWeights: readonly number[]
}

export interface Bloom {
  /** 光暈結果（線性），輸出趟讀它 */
  readonly texture: Texture
  /** 依畫面（`source`，sRGB 編碼值）算一次光暈 */
  render(source: Texture): void
  /** 畫面的寬高（像素） */
  setSize(width: number, height: number): void
  setParams(params: BloomParams): void
  /** 暖機用：三支材質 */
  readonly materials: readonly ShaderMaterial[]
  dispose(): void
}

function mipTarget(): WebGLRenderTarget {
  const t = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, stencilBuffer: false })
  t.texture.minFilter = LinearFilter
  t.texture.magFilter = LinearFilter
  t.texture.generateMipmaps = false
  return t
}

export function createBloom(renderer: WebGLRenderer, params: BloomParams): Bloom {
  const down = Array.from({ length: BLOOM_LEVELS }, mipTarget)
  const up = Array.from({ length: BLOOM_LEVELS }, mipTarget)
  down.forEach((t, i) => { t.texture.name = `bloom-down-${i}` })
  up.forEach((t, i) => { t.texture.name = `bloom-up-${i}` })

  const sourceTexel = new Vector2(1, 1)
  /** 目前的各級權重；`setParams` 就地改寫 */
  const weights = Array.from({ length: BLOOM_LEVELS }, (_, i) => params.weights[i] ?? 0)
  const tightWeights = Array.from({ length: BLOOM_LEVELS }, (_, i) => params.tightWeights[i] ?? 0)
  const prefilter = new ShaderMaterial({
    uniforms: {
      tSource: { value: null },
      uTexel: { value: sourceTexel },
      uThreshold: { value: params.threshold },
      uKnee: { value: params.knee },
      uCap: { value: params.cap },
    },
    vertexShader: VERTEX,
    fragmentShader: PREFILTER_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  /** 每一級各自的來源像素大小，建好不再配置 */
  const levelTexel = down.map(() => new Vector2(1, 1))
  const downMaterial = new ShaderMaterial({
    uniforms: { tSource: { value: null }, uTexel: { value: levelTexel[0] } },
    vertexShader: VERTEX,
    fragmentShader: DOWN_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const upMaterial = new ShaderMaterial({
    uniforms: {
      tDown: { value: null },
      tPrev: { value: null },
      uPrevTexel: { value: levelTexel[0] },
      uWeight: { value: 1 },
      uTightWeight: { value: 0 },
      uHasPrev: { value: 0 },
    },
    vertexShader: VERTEX,
    fragmentShader: UP_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })

  const geometry = new PlaneGeometry(2, 2)
  const quad = new Mesh(geometry, prefilter)
  quad.frustumCulled = false
  const scene = new Scene()
  scene.add(quad)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  function pass(material: ShaderMaterial, target: WebGLRenderTarget): void {
    quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
  }

  return {
    texture: up[0]!.texture,
    materials: [prefilter, downMaterial, upMaterial],
    render(source) {
      const previous = renderer.getRenderTarget()
      const autoReset = renderer.info.autoReset
      renderer.info.autoReset = false
      try {
        prefilter.uniforms['tSource']!.value = source
        pass(prefilter, down[0]!)
        for (let i = 1; i < BLOOM_LEVELS; i++) {
          downMaterial.uniforms['tSource']!.value = down[i - 1]!.texture
          downMaterial.uniforms['uTexel']!.value = levelTexel[i - 1]
          pass(downMaterial, down[i]!)
        }
        for (let i = BLOOM_LEVELS - 1; i >= 0; i--) {
          const last = i === BLOOM_LEVELS - 1
          upMaterial.uniforms['tDown']!.value = down[i]!.texture
          upMaterial.uniforms['tPrev']!.value = last ? null : up[i + 1]!.texture
          upMaterial.uniforms['uPrevTexel']!.value = levelTexel[last ? i : i + 1]
          upMaterial.uniforms['uWeight']!.value = weights[i]!
          upMaterial.uniforms['uTightWeight']!.value = tightWeights[i]!
          upMaterial.uniforms['uHasPrev']!.value = last ? 0 : 1
          pass(upMaterial, up[i]!)
        }
      } finally {
        renderer.info.autoReset = autoReset
        renderer.setRenderTarget(previous)
      }
    },
    setSize(width, height) {
      sourceTexel.set(1 / Math.max(1, width), 1 / Math.max(1, height))
      const sizes = bloomMipSizes(width, height, BLOOM_LEVELS)
      sizes.forEach(([w, h], i) => {
        if (down[i]!.width !== w || down[i]!.height !== h) {
          down[i]!.setSize(w, h)
          up[i]!.setSize(w, h)
        }
        levelTexel[i]!.set(1 / w, 1 / h)
      })
    },
    setParams(next) {
      prefilter.uniforms['uThreshold']!.value = next.threshold
      prefilter.uniforms['uKnee']!.value = next.knee
      prefilter.uniforms['uCap']!.value = next.cap
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        weights[i] = next.weights[i] ?? 0
        tightWeights[i] = next.tightWeights[i] ?? 0
      }
    },
    dispose() {
      for (const t of [...down, ...up]) t.dispose()
      prefilter.dispose()
      downMaterial.dispose()
      upMaterial.dispose()
      geometry.dispose()
    },
  }
}
