import {
  Color, DoubleSide, DynamicDrawUsage, HalfFloatType, InstancedBufferAttribute, Matrix4, Mesh, NearestFilter,
  OrthographicCamera, PlaneGeometry, Quaternion, RGFormat, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type DepthTexture, type InstancedMesh, type Material, type Object3D, type PerspectiveCamera, type Texture,
  type WebGLRenderer,
} from 'three'
import { drawVariants } from './drawVariants'

/**
 * # 動態模糊
 *
 * 場景畫進半浮點畫面之後、輸出趟之前插幾趟，照每個像素這一幀在畫面上實際移動了多少，
 * 沿著移動方向糊開（`hdrFrame.ts` 開著畫面效果才有）：
 *
 * 1. **速度圖**（RG16F，全解析度）：`full` 先用深度與上一幀的鏡頭推算每個像素的移動
 *    （鏡頭位移與轉向都算）；`objects` 清成 0。再把會動的東西（`setSources` 給的飛機、
 *    殘骸、槍管、炸彈）用上一幀的模型矩陣（實例化的另用上一幀的實例矩陣）畫一次蓋上去。
 *    自己的飛機寫 0：鏡頭跟著它，它在畫面上應該是清楚的。沒列進來的不透明東西在 `full`
 *    當作靜止的世界
 * 2. **格子最大值**：每 `tileSize` 像素一格取最快的速度（橫、直兩趟），再取 3×3 鄰格最大
 * 3. **取樣**：全解析度一趟，鄰格都不動的像素直接照抄；在動的沿鄰格速度與自己的速度取
 *    `GATHER_SAMPLES` 點，用深度分前後景，前景的拖影蓋得到背景上
 *
 * 【拖影長度與幀率無關】速度圖存的是 `MOTION_BLUR.shutter` 秒的移動，不是一幀的移動
 * （`velocityScale`）。暫停時東西不動、鏡頭不動，自然沒有拖影。
 *
 * 【換鏡頭那一幀不糊】上一幀的鏡頭跟這一幀差太多（`isCameraCut`）、或長寬比變了，就當作
 * 沒有上一幀，不然切到上帝視角那一幀整個畫面會被拉成條紋。物體的上一幀矩陣只認緊接著的
 * 上一幀。
 *
 * 【速度趟只畫看得到的不透明零件】透明的（螺旋槳盤）、不寫顏色的、被圖層藏起來的零件
 * 畫面上看不到，寫了速度的話會在它們所在的地方把背景糊出一架不存在的飛機
 * （`drawsVelocity`）。
 */

export type MotionBlur = 'off' | 'objects' | 'full'

export const MOTION_BLUR = {
  /** 拖影長度＝這麼多秒的移動 */
  shutter: 1 / 30,
  /** 最長的拖影是畫面高的幾分之一，也是格子的邊長 */
  maxFraction: 1 / 40,
  /** 一幀之內鏡頭移動超過這麼多公尺當作換鏡頭 */
  cutMetres: 50,
  /** 一幀之內鏡頭轉超過這麼多度當作換鏡頭 */
  cutDegrees: 30,
}

/** 每個在動的像素取幾點。量過的成本（`quality.ts` 的預設註解）是照這個值量的 */
export const GATHER_SAMPLES = 16

/** 速度趟用的圖層：會動的東西裡看得到的不透明零件每幀開這一層，速度趟的鏡頭只看這一層 */
export const MOTION_LAYER = 30

/** 格子的邊長（像素），也是最長的拖影 */
export function tileSize(height: number): number {
  return Math.max(4, Math.round(height * MOTION_BLUR.maxFraction))
}

/** 速度圖存的是一幀的移動乘上這個倍率；`frameSeconds` 是這一幀實際走了多久 */
export function velocityScale(frameSeconds: number): number {
  return frameSeconds > 0 ? MOTION_BLUR.shutter / frameSeconds : 0
}

/** 上一幀到這一幀的鏡頭差太多：當作換鏡頭 */
export function isCameraCut(prevPos: Vector3, pos: Vector3, prevQuat: Quaternion, quat: Quaternion): boolean {
  if (prevPos.distanceTo(pos) > MOTION_BLUR.cutMetres) return true
  return (prevQuat.angleTo(quat) * 180) / Math.PI > MOTION_BLUR.cutDegrees
}

type DrawnMaterial = Pick<Material, 'visible' | 'transparent' | 'colorWrite' | 'opacity'>

function opaque(m: DrawnMaterial): boolean {
  return m.visible && !m.transparent && m.colorWrite && m.opacity >= 1
}

/** 這個零件畫面上看得到、而且是不透明的：只有這種零件寫速度。每幀每個零件都問，不配置 */
export function drawsVelocity(material: DrawnMaterial | readonly DrawnMaterial[]): boolean {
  if (!Array.isArray(material)) return opaque(material as DrawnMaterial)
  const list = material as readonly DrawnMaterial[]
  for (let i = 0; i < list.length; i++) if (opaque(list[i]!)) return true
  return false
}

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`

const LINEAR_DEPTH = /* glsl */ `
uniform vec2 uNearFar;
float linearDepth( float d ) {
  float z = d * 2.0 - 1.0;
  return 2.0 * uNearFar.x * uNearFar.y / ( uNearFar.y + uNearFar.x - z * ( uNearFar.y - uNearFar.x ) );
}
`

/**
 * 寫進速度圖之前：上一幀在鏡頭後面（`w` 小於近平面）時速度沒有意義，寫 0；太大的
 * （含溢位成 inf、NaN）也寫 0。正常的速度遠小於 0.25（畫面的四分之一），之後還會被
 * 夾到 `uMaxR`
 */
const SAFE_VELOCITY = /* glsl */ `
vec2 safeVelocity( vec2 v, float prevW ) {
  if ( !( prevW > uNearFar.x ) ) return vec2( 0.0 );
  float l = length( v );
  if ( l < 0.25 ) return v;
  return vec2( 0.0 );
}
`

const CAMERA_FRAGMENT = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uProjInv;
uniform mat4 uReproject;
uniform float uScale;
uniform vec2 uNearFar;
varying vec2 vUv;
${SAFE_VELOCITY}
void main() {
  float d = texelFetch( tDepth, ivec2( gl_FragCoord.xy ), 0 ).r;
  vec4 view = uProjInv * vec4( vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
  vec4 prev = uReproject * view;
  vec2 v = ( vUv - ( prev.xy / prev.w * 0.5 + 0.5 ) ) * uScale;
  gl_FragColor = vec4( safeVelocity( v, prev.w ), 0.0, 1.0 );
}
`

/**
 * 會動的東西。實例化的（槍管、炸彈、碎片）另帶上一幀的實例矩陣（`PREV_INSTANCE`）；縮放是
 * 0 的（這一格上一幀還藏著、剛噴出來，或整條沒有上一幀）速度寫 0。當成靜止的世界的話，
 * 跟著飛的鏡頭下剛噴出的碎片會往鏡頭移動的反方向拉出一條線
 */
const MOVER_VERTEX = /* glsl */ `
uniform mat4 uPrevMVP;
#ifdef USE_INSTANCING
attribute mat4 prevInstanceMatrix;
#endif
varying vec4 vCur;
varying vec4 vPrev;
void main() {
  vec4 p = vec4( position, 1.0 );
  vec4 q = p;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    q = prevInstanceMatrix * q;
  #endif
  vCur = projectionMatrix * modelViewMatrix * p;
  vPrev = uPrevMVP * q;
  #ifdef USE_INSTANCING
    if ( dot( prevInstanceMatrix[0].xyz, prevInstanceMatrix[0].xyz ) == 0.0 ) vPrev = vCur;
  #endif
  gl_Position = vCur;
}
`

const MOVER_FRAGMENT = /* glsl */ `
uniform sampler2D tDepth;
uniform float uScale;
varying vec4 vCur;
varying vec4 vPrev;
${LINEAR_DEPTH}
${SAFE_VELOCITY}
void main() {
  float sd = texelFetch( tDepth, ivec2( gl_FragCoord.xy ), 0 ).r;
  if ( linearDepth( gl_FragCoord.z ) > linearDepth( sd ) * 1.01 + 0.5 ) discard;
  vec2 v = ( vCur.xy / vCur.w - vPrev.xy / vPrev.w ) * 0.5 * uScale;
  gl_FragColor = vec4( safeVelocity( v, vPrev.w ), 0.0, 1.0 );
}
`

/** 實例化的會動的東西帶的上一幀實例矩陣屬性名（`MOVER_VERTEX`） */
const PREV_INSTANCE = 'prevInstanceMatrix'

/** 一個方向取 `uK` 個像素裡最快的速度。`AXIS` 0 橫、1 直 */
function tileFragment(axis: 0 | 1): string {
  return /* glsl */ `
uniform sampler2D tVel;
uniform int uK;
uniform vec2 uRes;
void main() {
  ivec2 o = ivec2( gl_FragCoord.xy );
  ivec2 top = textureSize( tVel, 0 ) - 1;
  vec2 best = vec2( 0.0 );
  float bl = -1.0;
  for ( int i = 0; i < 256; i++ ) {
    if ( i >= uK ) break;
    ivec2 q = ${axis === 0 ? 'ivec2( o.x * uK + i, o.y )' : 'ivec2( o.x, o.y * uK + i )'};
    vec2 v = texelFetch( tVel, min( q, top ), 0 ).xy;
    float l = dot( v * uRes, v * uRes );
    if ( l > bl ) { bl = l; best = v; }
  }
  gl_FragColor = vec4( best, 0.0, 1.0 );
}
`
}

const NEIGHBOR_FRAGMENT = /* glsl */ `
uniform sampler2D tTile;
uniform vec2 uRes;
void main() {
  ivec2 o = ivec2( gl_FragCoord.xy );
  ivec2 top = textureSize( tTile, 0 ) - 1;
  vec2 best = vec2( 0.0 );
  float bl = -1.0;
  for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
    vec2 v = texelFetch( tTile, clamp( o + ivec2( x, y ), ivec2( 0 ), top ), 0 ).xy;
    float l = dot( v * uRes, v * uRes );
    if ( l > bl ) { bl = l; best = v; }
  }
  gl_FragColor = vec4( best, 0.0, 1.0 );
}
`

/**
 * 取樣。一半的點沿鄰格最快的速度、一半沿這個像素自己的速度：只沿鄰格的話，速度場
 * 平順在轉的時候（翻滾）每一格的方向都不一樣，邊緣在格子交界錯開成台階。權重：前景的
 * 點用它自己的速度蓋過來（錐形）、背景的點用這個像素的速度（錐形）、兩者都慢時只取
 * 很近的（柱形）。平均在畫面存的 sRGB 編碼值上做
 */
const GATHER_FRAGMENT = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tVel;
uniform sampler2D tDepth;
uniform sampler2D tNeighbor;
uniform vec2 uRes;
uniform float uMaxR;
uniform int uK;
${LINEAR_DEPTH}
vec2 clampR( vec2 v ) { float l = length( v ); return l > uMaxR ? v * ( uMaxR / l ) : v; }
float cone( float d, float l ) { return clamp( 1.0 - d / l, 0.0, 1.0 ); }
float cyl( float d, float l ) { return 1.0 - smoothstep( 0.95 * l, 1.05 * l, d ); }
float inFront( float za, float zb ) { return clamp( 1.0 + ( zb - za ) / max( 0.02 * zb, 0.5 ), 0.0, 1.0 ); }
void main() {
  ivec2 ip = ivec2( gl_FragCoord.xy );
  vec4 cx = texelFetch( tColor, ip, 0 );
  vec2 vn = clampR( texelFetch( tNeighbor, ip / uK, 0 ).xy * uRes );
  if ( length( vn ) < 0.5 ) { gl_FragColor = cx; return; }
  ivec2 top = ivec2( uRes ) - 1;
  vec2 vc = clampR( texelFetch( tVel, ip, 0 ).xy * uRes );
  float lvx = max( length( vc ), 0.5 );
  vec2 vAlt = length( vc ) < 0.5 ? vn : vc;
  float zx = linearDepth( texelFetch( tDepth, ip, 0 ).r );
  float j = fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
  float w = 1.0 / lvx;
  vec3 sum = cx.rgb * w;
  float ws = w;
  for ( int i = 0; i < ${GATHER_SAMPLES}; i++ ) {
    float t = mix( -0.5, 0.5, ( float( i ) + 0.5 + j ) / ${GATHER_SAMPLES.toFixed(1)} );
    vec2 off = ( ( i & 1 ) == 0 ? vn : vAlt ) * t;
    ivec2 q = clamp( ip + ivec2( round( off ) ), ivec2( 0 ), top );
    float d = length( off );
    float lvy = max( length( clampR( texelFetch( tVel, q, 0 ).xy * uRes ) ), 0.5 );
    float zy = linearDepth( texelFetch( tDepth, q, 0 ).r );
    float a = inFront( zy, zx ) * cone( d, lvy ) + inFront( zx, zy ) * cone( d, lvx ) + cyl( d, lvy ) * cyl( d, lvx ) * 2.0;
    sum += a * texelFetch( tColor, q, 0 ).rgb;
    ws += a;
  }
  gl_FragColor = vec4( sum / ws, 1.0 );
}
`

function velocityTarget(depth: boolean): WebGLRenderTarget {
  return new WebGLRenderTarget(1, 1, {
    type: HalfFloatType, format: RGFormat, depthBuffer: depth, stencilBuffer: false,
    minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false,
  })
}

function quadMaterial(fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: QUAD_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false })
}

export interface MotionBlurPass {
  /**
   * 這一幀的來源：這一幀走了多久、會動的東西（各自的根節點）、其中哪幾個是自己的飛機
   * （鏡頭跟著的那一架，主模型與低模都給）。陣列由呼叫端持有、每幀重填；不配置記憶體
   */
  setSources(frameSeconds: number, movers: readonly Object3D[], own: readonly Object3D[]): void
  /**
   * 場景已經畫進 `color`／`depth` 之後呼叫，回傳糊好的畫面。結束時渲染目標是 null，
   * `renderer.info` 不重設
   */
  render(color: Texture, depth: DepthTexture, camera: PerspectiveCamera, mode: Exclude<MotionBlur, 'off'>): Texture
  /** 畫面的像素尺寸 */
  setSize(width: number, height: number): void
  /** 忘掉上一幀：下一幀當作沒有移動 */
  reset(): void
  dispose(): void
}

interface PrevModel { readonly m: Matrix4; frame: number }
/**
 * `version`：`attr` 裡裝的是實例矩陣哪一版（`instanceMatrix.version`）。同一版就不再
 * 複製、不再上傳 —— 池子有上千格，沒動的幀整條重傳是白花的
 */
interface PrevInstances { readonly attr: InstancedBufferAttribute; frame: number; version: number }

/** `PrevInstances.version`：屬性整條是 0（沒有上一幀）。實例矩陣的版本從 0 起跳，不會撞到 */
const CLEARED = -1

export function createMotionBlur(renderer: WebGLRenderer): MotionBlurPass {
  const vel = velocityTarget(true)
  const tileH = velocityTarget(false)
  const tile = velocityTarget(false)
  const neighbor = velocityTarget(false)
  const blurred = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  })

  const res = new Vector2(1, 1)
  const nearFar = new Vector2(1, 1)
  const scale = { value: 1 }
  const k = { value: 4 }
  const maxR = { value: 4 }
  const depthUniform = { value: null as DepthTexture | null }
  const colorUniform = { value: null as Texture | null }
  const projInv = new Matrix4()
  const reproject = new Matrix4()
  const prevMVP = new Matrix4()

  const cameraMat = quadMaterial(CAMERA_FRAGMENT, {
    tDepth: depthUniform, uProjInv: { value: projInv }, uReproject: { value: reproject }, uScale: scale,
    uNearFar: { value: nearFar },
  })
  const moverMat = new ShaderMaterial({
    vertexShader: MOVER_VERTEX, fragmentShader: MOVER_FRAGMENT, side: DoubleSide,
    uniforms: { tDepth: depthUniform, uPrevMVP: { value: prevMVP }, uNearFar: { value: nearFar }, uScale: scale },
  })
  const tileHMat = quadMaterial(tileFragment(0), { tVel: { value: vel.texture }, uK: k, uRes: { value: res } })
  const tileVMat = quadMaterial(tileFragment(1), { tVel: { value: tileH.texture }, uK: k, uRes: { value: res } })
  const neighborMat = quadMaterial(NEIGHBOR_FRAGMENT, { tTile: { value: tile.texture }, uRes: { value: res } })
  const gatherMat = quadMaterial(GATHER_FRAGMENT, {
    tColor: colorUniform, tVel: { value: vel.texture }, tDepth: depthUniform, tNeighbor: { value: neighbor.texture },
    uRes: { value: res }, uNearFar: { value: nearFar }, uMaxR: maxR, uK: k,
  })
  const materials = [cameraMat, moverMat, tileHMat, tileVMat, neighborMat, gatherMat]

  const quadGeometry = new PlaneGeometry(2, 2)
  const quad = new Mesh(quadGeometry, cameraMat)
  quad.frustumCulled = false
  const quadScene = new Scene()
  quadScene.add(quad)
  const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  /**
   * 速度趟的場景：孩子直接借會動的那幾組，不改它們的父節點；世界矩陣是主場景這一幀剛
   * 更新過的，所以這一趟不再更新
   */
  const moverScene = new Scene()
  moverScene.overrideMaterial = moverMat
  moverScene.matrixWorldAutoUpdate = false
  const moverChildren = moverScene.children as Object3D[]

  let frameSeconds = 0
  let movers: readonly Object3D[] = []
  let own: readonly Object3D[] = []

  /** 第幾次 `render`；物體的上一幀矩陣只在 `frame - 1` 寫的才算數 */
  let frame = 0
  let havePrev = false
  /** 速度趟的每種畫法都先畫過了 */
  let warmed = false
  const prevViewProj = new Matrix4()
  const viewProj = new Matrix4()
  const prevCamPos = new Vector3()
  const prevCamQuat = new Quaternion()
  const camPos = new Vector3()
  const camQuat = new Quaternion()
  const camScale = new Vector3()
  let prevAspect = 0
  const prevModels = new WeakMap<Object3D, PrevModel>()
  /** 實例化的會動的東西的上一幀實例矩陣。`frame` 同 `PrevModel` */
  const prevInstances = new WeakMap<InstancedMesh, PrevInstances>()
  /** 這一趟畫到的零件：畫完把它們這一幀的矩陣記下來 */
  const drawn: Object3D[] = []
  /** 這一趟要畫的實例化零件：畫之前備好上一幀的實例矩陣、畫完換成這一幀的 */
  const instanced: InstancedMesh[] = []
  /** 主鏡頭看得到的圖層（不含 `MOTION_LAYER`）：被圖層藏起來的零件不寫速度 */
  let visibleMask = 0
  const clearColor = new Color()

  function isOwn(object: Object3D): boolean {
    for (let o: Object3D | null = object; o !== null; o = o.parent) {
      for (let i = 0; i < own.length; i++) if (own[i] === o) return true
    }
    return false
  }

  /**
   * 備好一個實例化零件的上一幀實例矩陣。第一次看到時配一份屬性；上一幀沒畫到的整條清成 0
   * （速度寫 0，見 `MOVER_VERTEX`）。要在 `renderer.render` 之前：屬性在投影物件那一步上傳
   */
  function prepareInstances(mesh: InstancedMesh): void {
    let prev = prevInstances.get(mesh)
    if (prev === undefined) {
      const attr = new InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.array.length), 16)
      attr.setUsage(DynamicDrawUsage)
      mesh.geometry.setAttribute(PREV_INSTANCE, attr)
      prev = { attr, frame: -1, version: CLEARED }
      prevInstances.set(mesh, prev)
    }
    if (prev.frame !== frame - 1 && prev.version !== CLEARED) {
      ;(prev.attr.array as Float32Array).fill(0)
      prev.attr.needsUpdate = true
      prev.version = CLEARED
    }
    instanced.push(mesh)
  }

  /** 把這一刻的實例矩陣抄進上一幀的屬性；已經是同一版就不動 */
  function copyInstances(mesh: InstancedMesh, prev: PrevInstances): void {
    const version = mesh.instanceMatrix.version
    if (prev.version === version) return
    ;(prev.attr.array as Float32Array).set(mesh.instanceMatrix.array)
    prev.attr.needsUpdate = true
    prev.version = version
  }

  moverMat.onBeforeRender = (_r, _s, _c, _g, object) => {
    if (isOwn(object)) {
      // 鏡頭跟著它：用這一幀的鏡頭與這一幀的矩陣，速度是 0
      prevMVP.multiplyMatrices(viewProj, object.matrixWorld)
    } else {
      const prev = prevModels.get(object)
      const m = prev !== undefined && prev.frame === frame - 1 ? prev.m : object.matrixWorld
      prevMVP.multiplyMatrices(prevViewProj, m)
    }
    drawn.push(object)
    moverMat.uniformsNeedUpdate = true
  }

  function tagLayer(o: Object3D): void {
    const material = (o as Mesh).material as DrawnMaterial | DrawnMaterial[] | undefined
    if (material === undefined) return
    if ((o.layers.mask & visibleMask) !== 0 && drawsVelocity(material)) {
      o.layers.enable(MOTION_LAYER)
      if ((o as InstancedMesh).isInstancedMesh === true && o.visible) prepareInstances(o as InstancedMesh)
    } else {
      o.layers.disable(MOTION_LAYER)
    }
  }

  function pass(material: ShaderMaterial, target: WebGLRenderTarget): void {
    quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(quadScene, quadCamera)
  }

  function drawMovers(camera: PerspectiveCamera): void {
    if (movers.length === 0) return
    const mask = camera.layers.mask
    visibleMask = mask & ~(1 << MOTION_LAYER)
    for (let i = 0; i < movers.length; i++) movers[i]!.traverse(tagLayer)
    moverChildren.length = 0
    for (let i = 0; i < movers.length; i++) moverChildren.push(movers[i]!)
    camera.layers.set(MOTION_LAYER)
    try {
      renderer.render(moverScene, camera)
    } finally {
      camera.layers.mask = mask
      moverChildren.length = 0
    }
    for (let i = 0; i < drawn.length; i++) {
      const o = drawn[i]!
      const prev = prevModels.get(o)
      if (prev === undefined) prevModels.set(o, { m: o.matrixWorld.clone(), frame })
      else { prev.m.copy(o.matrixWorld); prev.frame = frame }
    }
    drawn.length = 0
    // 這一幀的實例矩陣留給下一幀；上傳在下一次畫到它的時候
    for (let i = 0; i < instanced.length; i++) {
      const mesh = instanced[i]!
      const prev = prevInstances.get(mesh)!
      copyInstances(mesh, prev)
      prev.frame = frame
    }
    instanced.length = 0
  }

  return {
    setSources(seconds, list, mine) {
      frameSeconds = seconds
      movers = list
      own = mine
    },
    render(color, depth, camera, mode) {
      frame++
      camera.matrixWorld.decompose(camPos, camQuat, camScale)
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      // 長寬比變了（視窗縮放）：上一幀的投影對不上這一幀的畫面，也當作換鏡頭
      if (!havePrev || camera.aspect !== prevAspect || isCameraCut(prevCamPos, camPos, prevCamQuat, camQuat)) {
        prevViewProj.copy(viewProj)
        // 換鏡頭時物體的上一幀也不算：跳過一幀，`frame - 1` 對不上
        frame++
      }
      scale.value = velocityScale(frameSeconds)
      nearFar.set(camera.near, camera.far)
      depthUniform.value = depth
      colorUniform.value = color

      const autoClear = renderer.autoClear
      const clearAlpha = renderer.getClearAlpha()
      renderer.getClearColor(clearColor)
      renderer.autoClear = false
      try {
        if (!warmed) {
          warmed = true
          const { onBeforeRender } = moverMat
          moverMat.onBeforeRender = () => {}
          drawVariants(renderer, moverMat, vel, ['plain', 'instanced', 'instancedColor'])
          moverMat.onBeforeRender = onBeforeRender
        }
        renderer.setRenderTarget(vel)
        if (mode === 'full') {
          projInv.copy(camera.projectionMatrixInverse)
          reproject.multiplyMatrices(prevViewProj, camera.matrixWorld)
          quad.material = cameraMat
          renderer.render(quadScene, quadCamera)
          renderer.clear(false, true, false)
        } else {
          renderer.setClearColor(0x000000, 0)
          renderer.clear(true, true, false)
        }
        drawMovers(camera)
        pass(tileHMat, tileH)
        pass(tileVMat, tile)
        pass(neighborMat, neighbor)
        pass(gatherMat, blurred)
      } finally {
        renderer.setClearColor(clearColor, clearAlpha)
        renderer.autoClear = autoClear
        renderer.setRenderTarget(null)
      }
      prevViewProj.copy(viewProj)
      prevCamPos.copy(camPos)
      prevCamQuat.copy(camQuat)
      prevAspect = camera.aspect
      havePrev = true
      return blurred.texture
    },
    setSize(width, height) {
      const w = Math.max(1, Math.round(width))
      const h = Math.max(1, Math.round(height))
      if (vel.width === w && vel.height === h) return
      const t = tileSize(h)
      const tw = Math.ceil(w / t)
      const th = Math.ceil(h / t)
      vel.setSize(w, h)
      blurred.setSize(w, h)
      tileH.setSize(tw, h)
      tile.setSize(tw, th)
      neighbor.setSize(tw, th)
      res.set(w, h)
      k.value = t
      maxR.value = t
    },
    reset() {
      havePrev = false
      // 物體的上一幀也作廢：`frame - 1` 對不上
      frame++
    },
    dispose() {
      for (const t of [vel, tileH, tile, neighbor, blurred]) t.dispose()
      for (const m of materials) m.dispose()
      quadGeometry.dispose()
    },
  }
}
