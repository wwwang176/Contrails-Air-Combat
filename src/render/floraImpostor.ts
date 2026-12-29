import {
  BufferAttribute, BufferGeometry, Box3, Color, DoubleSide, GLSL3, InstancedBufferGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, RawShaderMaterial,
  Scene, SRGBColorSpace, Vector3, Vector4, WebGLRenderTarget, type Texture, type WebGLRenderer,
} from 'three'
import { LEAF_CELL, LEAF_CELLS, LeafCell, leafTexture } from './floraLeaves'
import { LeafPart, VARIANTS } from './floraTrees'

/**
 * # 遠處的樹：一張拍好的圖
 *
 * `LOD_HIGH` 以外的樹與灌木是一片永遠面向鏡頭的四邊形，貼著最近那一級的模型由各個方位、俯角
 * 拍下來的顏色與法線，光照照常算。
 *
 * 【方位要拍】每一株的朝向不同。只拍一個方位的話，換級的那一刻整株的剪影會變成另一棵樹。
 *
 * 【第一次畫到之前由 GPU 拍】掛在遠處那幾個池的 `onBeforeRender`。context 遺失後圖是空的，
 * 恢復時標成沒拍過，下一次畫到再拍。
 *
 * 【法線圖的 alpha 是高度】那一點在樹上多高（佔框頂的比例），樹冠上下的明暗要照它算 —— 四邊形
 * 自己的高度由上往下看是錯的。
 *
 * 【存的是預乘覆蓋率】顏色、法線都乘過 alpha，讀的時候除回來：雙線性與縮小時空白的地方不會把
 * 顏色拉黑。法線不正規化 —— 一個像素裡方向越散越短，算出來的光就是那些面的平均，與近處的模型
 * 縮小後一樣亮。
 */
export const AZIMUTHS = 8
export const ELEVATIONS = 5
/** 俯角的分布：低的密、高的疏。第 `i` 格是 `90° × (i / (ELEVATIONS − 1)) ^ 這個數` */
export const ELEVATION_POWER = 1.5
/** 一格的邊長，像素。300 m 處一株 30 m 的樹在 1080p 約 100 像素高 */
export const IMPOSTOR_CELL = 112
/** 先拍成這麼多倍大再縮 */
const SS = 2

export type ImpostorSpecies = 'broad' | 'cone' | 'bush'
export const SPECIES: readonly ImpostorSpecies[] = ['broad', 'cone', 'bush']

/** 白樺樹皮的顏色（線性） */
export const BIRCH_BARK = [0.36, 0.34, 0.31] as const
/** 雪地裡的高草是枯黃的：乘在積雪的灌木色上 */
export const DEAD_GRASS = [0.5, 0.37, 0.21] as const
/** 樹冠裡層的明暗 */
export const CORE_TONE = 0.5
/** 葉叢貼圖的深淺換成倍率：`[0] + [1] × 深淺` */
export const CARD_TONE = [0.2, 1.55] as const

/**
 * 葉片挖空與明暗，近處的模型與拍照共用：`vec3 floraLeafTone(vec3 leaf)`，挖空的地方直接丟掉。
 *
 * 枯枝與草很細，縮小後的覆蓋率低：門檻放低，而且縮得越小把 alpha 補得越多 —— 不補的話一兩百
 * 公尺外樹冠整片消失，只剩樹幹
 */
export const leafToneGlsl = (snow: boolean): string => `
uniform sampler2D uLeafMap;
vec3 floraLeafTone(vec3 leaf) {
  vec4 lm = texture(uLeafMap, leaf.xy);
  const vec2 LS = vec2(${(LEAF_CELL * LEAF_CELLS).toFixed(1)}, ${LEAF_CELL.toFixed(1)});
  vec2 lx = dFdx(leaf.xy) * LS, ly = dFdy(leaf.xy) * LS;
  float shrink = max(0.0, 0.5 * log2(max(max(dot(lx, lx), dot(ly, ly)), 1.0)));
  bool thin = leaf.x > ${(LeafCell.twig / LEAF_CELLS).toFixed(3)};
  if (lm.a * (1.0 + shrink * (thin ? 0.4 : 0.08)) < (thin ? 0.3 : 0.42)) discard;
  vec3 tone = vec3(${CARD_TONE[0].toFixed(3)} + ${CARD_TONE[1].toFixed(3)} * lm.r);
  ${snow ? `if (leaf.x > ${(LeafCell.grass / LEAF_CELLS).toFixed(3)}) tone *= vec3(${DEAD_GRASS.join(', ')});` : ''}
  return tone;
}
`

const SHOOT_VERTEX = `
precision highp float;
in vec3 position, normal, color, aLeaf, position1, normal1, aLeaf1, position2, normal2, aLeaf2;
uniform int uForm;
uniform vec4 uFrame;
out vec3 vColor, vNormal, vLeaf;
out float vHeight;
void main() {
  int az = gl_InstanceID % ${AZIMUTHS}, el = gl_InstanceID / ${AZIMUTHS};
  float a = float(az) * ${(2 * Math.PI / AZIMUTHS).toFixed(6)};
  float e = 1.5707963 * pow(float(el) / ${(ELEVATIONS - 1).toFixed(1)}, ${ELEVATION_POWER.toFixed(2)});
  vec3 T = vec3(sin(a) * cos(e), sin(e), cos(a) * cos(e));
  vec3 R = vec3(cos(a), 0.0, -sin(a));
  vec3 U = cross(T, R);
  vec3 p = uForm == 0 ? position : uForm == 1 ? position1 : position2;
  vec3 n = normalize(uForm == 0 ? normal : uForm == 1 ? normal1 : normal2);
  vLeaf = uForm == 0 ? aLeaf : uForm == 1 ? aLeaf1 : aLeaf2;
  vColor = color;
  vNormal = vec3(dot(n, R), dot(n, U), dot(n, T));
  vHeight = p.y / (uFrame.x + uFrame.y);
  p.y -= uFrame.x;
  vec3 q = vec3(dot(p, R), dot(p, U), dot(p, T)) / uFrame.y;
  vec2 at = (vec2(az, el) + 0.5 + q.xy * 0.5) / vec2(${AZIMUTHS}.0, ${ELEVATIONS}.0);
  gl_Position = vec4(at * 2.0 - 1.0, -0.9 * q.z, 1.0);
}
`
const shootFragment = (snow: boolean): string => `
precision highp float;
in vec3 vColor, vNormal, vLeaf;
in float vHeight;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
${leafToneGlsl(snow)}
void main() {
  vec3 c = vColor;
  if (vLeaf.z > ${(LeafPart.core - 0.5).toFixed(1)}) c *= ${CORE_TONE.toFixed(3)};
  else if (vLeaf.z > ${(LeafPart.card - 0.5).toFixed(1)}) c *= floraLeafTone(vLeaf);
  else c = mix(c, vec3(${BIRCH_BARK.join(', ')}), vLeaf.y);
  oColor = vec4(c, 1.0);
  oNormal = vec4(normalize(vNormal) * 0.5 + 0.5, vHeight);
}
`
const SHRINK_VERTEX = `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }
`
const SHRINK_FRAGMENT = `
precision highp float;
in vec2 vUv;
uniform sampler2D uColor, uNormal;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
void main() { oColor = texture(uColor, vUv); oNormal = texture(uNormal, vUv); }
`

/** 一個造型的框：中心高度、半邊長、左右實際用到的半寬（佔半邊長的比例）、0 */
export type Frame = Vector4

/** 由模型量出三個造型的框。任何方位、俯角看過去都在框裡 */
export function framesOf(geo: BufferGeometry): Frame[] {
  return Array.from({ length: VARIANTS }, (_, s) => {
    const p = geo.getAttribute(`position${s === 0 ? '' : s}`).array
    let lo = Infinity, hi = -Infinity
    for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]!); hi = Math.max(hi, p[i]!) }
    const cy = (lo + hi) / 2
    let half = 0, wide = 0
    for (let i = 0; i < p.length; i += 3) {
      const r = Math.hypot(p[i]!, p[i + 2]!)
      wide = Math.max(wide, r)
      half = Math.max(half, Math.hypot(r, p[i + 1]! - cy))
    }
    // 四周留一點空白，縮小時才不會混進隔壁那一格
    half *= 1.04
    return new Vector4(cy, half, Math.min(1, (wide * 1.04) / half), 0)
  })
}

export interface Impostors {
  readonly colour: Texture
  readonly normal: Texture
  readonly frames: Readonly<Record<ImpostorSpecies, Frame[]>>
  /** 還沒拍就拍。每次畫之前呼叫 */
  shoot(renderer: WebGLRenderer): void
  dispose(): void
}

export function createImpostors(geos: Readonly<Record<ImpostorSpecies, BufferGeometry>>, snow: boolean): Impostors {
  const w = IMPOSTOR_CELL * AZIMUTHS, h = IMPOSTOR_CELL * ELEVATIONS
  const target = (W: number, H: number, mip: boolean): WebGLRenderTarget => {
    const rt = new WebGLRenderTarget(W, H, {
      count: 2, depthBuffer: !mip, generateMipmaps: mip,
      magFilter: LinearFilter, minFilter: mip ? LinearMipmapLinearFilter : LinearFilter,
    })
    rt.textures[0]!.colorSpace = SRGBColorSpace
    return rt
  }
  const atlas = target(w * VARIANTS, h * SPECIES.length, true)
  const frames = { broad: framesOf(geos.broad), cone: framesOf(geos.cone), bush: framesOf(geos.bush) }
  let done = false
  let canvas: HTMLCanvasElement | null = null
  const onRestored = (): void => { done = false }

  function bake(renderer: WebGLRenderer): void {
    const big = target(w * SS, h * SS, false)
    const scene = new Scene(), cam = new OrthographicCamera()
    const shot = new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: SHOOT_VERTEX, fragmentShader: shootFragment(snow), side: DoubleSide, blending: NoBlending,
      uniforms: { uForm: { value: 0 }, uFrame: { value: new Vector4() }, uLeafMap: { value: leafTexture() } },
    })
    const shrink = new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: SHRINK_VERTEX, fragmentShader: SHRINK_FRAGMENT, blending: NoBlending,
      depthTest: false, depthWrite: false,
      uniforms: { uColor: { value: big.textures[0] }, uNormal: { value: big.textures[1] } },
    })
    const plane = new PlaneGeometry(1, 1)
    const tree = new Mesh<BufferGeometry, RawShaderMaterial>(plane, shot)
    const quad = new Mesh(plane, shrink)
    tree.frustumCulled = quad.frustumCulled = false
    scene.add(tree, quad)
    const copies: InstancedBufferGeometry[] = []
    const prev = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha()
    const clear = renderer.getClearColor(new Color())
    renderer.autoClear = false
    renderer.setClearColor(0x000000, 0)
    SPECIES.forEach((sp, row) => {
      // 共用池幾何的屬性，另外加一條實例軸：一次畫完所有方位與俯角
      const g = new InstancedBufferGeometry()
      for (const [k, a] of Object.entries(geos[sp].attributes)) g.setAttribute(k, a)
      g.setIndex(geos[sp].getIndex())
      g.instanceCount = AZIMUTHS * ELEVATIONS
      copies.push(g)
      tree.geometry = g
      for (let s = 0; s < VARIANTS; s++) {
        shot.uniforms['uForm']!.value = s
        shot.uniforms['uFrame']!.value.copy(frames[sp][s]!)
        tree.visible = true
        quad.visible = false
        renderer.setRenderTarget(big)
        renderer.clear()
        renderer.render(scene, cam)
        tree.visible = false
        quad.visible = true
        atlas.viewport.set(s * w, row * h, w, h)
        renderer.setRenderTarget(atlas)
        renderer.render(scene, cam)
      }
    })
    renderer.setRenderTarget(prev)
    renderer.setClearColor(clear, alpha)
    renderer.autoClear = auto
    for (const g of copies) {
      // 【先拆掉再丟】three 丟幾何時會刪掉它每條屬性的 GPU 緩衝，而這些屬性是池幾何正在用的：
      // 一起刪掉的話近處的樹整批消失，而且不報錯
      for (const k of Object.keys(g.attributes)) g.deleteAttribute(k)
      g.setIndex(null)
      g.dispose()
    }
    plane.dispose()
    shot.dispose()
    shrink.dispose()
    big.dispose()
  }

  return {
    colour: atlas.textures[0]!,
    normal: atlas.textures[1]!,
    frames,
    shoot(renderer) {
      if (done) return
      done = true
      if (canvas === null) {
        canvas = renderer.domElement
        canvas.addEventListener('webglcontextrestored', onRestored)
      }
      bake(renderer)
    },
    dispose() {
      canvas?.removeEventListener('webglcontextrestored', onRestored)
      atlas.dispose()
    },
  }
}

/** 遠處那一級的池幾何：一片四邊形，角落 ±1。真正的位置在頂點著色器裡擺 */
export function impostorGeometry(frames: readonly Frame[]): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(12).fill(1), 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  // 剔除的盒子讀這個：四邊形會轉，取三個造型的框的聯集
  const box = new Box3()
  for (const f of frames) box.union(new Box3(new Vector3(-f.y, f.x - f.y, -f.y), new Vector3(f.y, f.x + f.y, f.y)))
  g.boundingBox = box
  g.computeBoundingSphere()
  return g
}
