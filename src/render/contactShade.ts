import {
  AddEquation, CustomBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute,
  Mesh, OneFactor, OneMinusSrcAlphaFactor, Quaternion, ShaderMaterial, Sphere, Vector3, ZeroFactor,
} from 'three'

/**
 * # 物件腳下的暗影
 *
 * 車輛、營房、廠房與地面相接的那一圈暗下來，物件才像站在地上。每一個是一片貼地的四邊形，
 * 全部一次畫完。**不是陰影**：不看太陽的方向。
 *
 * 【只把底下的顏色變暗】混色是「底下 ×（1 − 不透明度）」，畫布的 alpha 不動 —— 那裡存的是
 * 光暈的記號。
 *
 * 【離得遠就收掉】暗影的寬度小於一兩個像素時看不見，而深度精度那時也分不出它與地面，留著會閃。
 */

/** 每一片 12 個數：中心與淡出寬度、四元數、半寬半深與圓不圓與濃度 */
export const FOOTPRINT_STRIDE = 12
export type Footprints = readonly number[]
/** 佈景幾何在 `userData` 的這一格記著它的暗影（`Footprints`） */
export const FOOTPRINTS_KEY = 'footprints'

/** 正中央的濃度，1 = 全黑。外緣那一圈約是它的一半 */
const STRENGTH = 0.72
/** 高出地面多少，m */
const LIFT = 0.06
/** 淡出的寬度：物件高度的幾成，夾在兩個值之間，m */
const SPREAD = 0.6
const SPREAD_MIN = 0.9
const SPREAD_MAX = 4.2

export interface FootprintSpec {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly yaw: number
  readonly halfX: number
  readonly halfZ: number
  readonly height: number
  readonly round?: boolean
  /** 濃度的倍率。底下鏤空的（砲架）淡一點。省略 = 1 */
  readonly strength?: number
}

const UP = /* @__PURE__ */ new Vector3(0, 1, 0)
const N = /* @__PURE__ */ new Vector3()
const Q = /* @__PURE__ */ new Quaternion()
const T = /* @__PURE__ */ new Quaternion()

export const contactSpread = (height: number): number => Math.min(SPREAD_MAX, Math.max(SPREAD_MIN, height * SPREAD))

/** 一片寫進 `out`。給 `heightAt` 時照地面的坡度傾斜，否則平放 */
export function footprint(out: number[], s: FootprintSpec, heightAt?: (x: number, z: number) => number): void {
  Q.setFromAxisAngle(UP, s.yaw)
  if (heightAt !== undefined) {
    const d = Math.max(1, s.halfX, s.halfZ)
    N.set(heightAt(s.x - d, s.z) - heightAt(s.x + d, s.z), 2 * d, heightAt(s.x, s.z - d) - heightAt(s.x, s.z + d)).normalize()
    Q.premultiply(T.setFromUnitVectors(UP, N))
  }
  out.push(s.x, s.y, s.z, contactSpread(s.height), Q.x, Q.y, Q.z, Q.w, s.halfX, s.halfZ, s.round === true ? 1 : 0, STRENGTH * (s.strength ?? 1))
}

const VERT = `
attribute vec4 at;
attribute vec4 turn;
attribute vec4 span;
varying vec2 vP;
flat varying vec4 vSpan;
flat varying float vSpread;
varying float vFade;
#include <common>
#include <logdepthbuf_pars_vertex>
vec3 turned(vec3 v) { return v + 2.0 * cross(turn.xyz, cross(turn.xyz, v) + turn.w * v); }
void main() {
  vP = position.xz * (span.xy + at.w);
  vSpan = span;
  vSpread = at.w;
  vec4 mvPosition = modelViewMatrix * vec4(at.xyz + turned(vec3(vP.x, ${LIFT.toFixed(2)}, vP.y)), 1.0);
  vFade = 1.0 - smoothstep(350.0, 700.0, length(mvPosition.xyz) / at.w);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`
/**
 * 濃度由物件裡面一路淡到外面，跨過外緣時正好一半，角是圓的 —— 從外緣才開始淡的話，看得出一個
 * 實心的方塊
 */
const FRAG = `
varying vec2 vP;
flat varying vec4 vSpan;
flat varying float vSpread;
varying float vFade;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float half1 = min(vSpan.x, vSpan.y);
  float r = min(half1, vSpread);
  vec2 q = abs(vP) - vSpan.xy + r;
  float box = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  float disc = (length(vP / vSpan.xy) - 1.0) * half1;
  float k = 1.0 - smoothstep(-r, vSpread, mix(box, disc, vSpan.z));
  gl_FragColor = vec4(0.0, 0.0, 0.0, k * vSpan.w * vFade);
}
`

export interface ContactShade {
  readonly mesh: Mesh
  /** 第 `i` 片改位置與姿態；`shown` 為 false 就收掉。每幀呼叫，不配置 */
  place(i: number, position: Vector3, orientation: Quaternion, shown: boolean): void
  /** 這一幀的位置都寫完了 */
  commit(): void
  dispose(): void
}

/** @param moving 每幀會用 `place` 改位置（車輛）。false 的是固定佈景 */
export function createContactShade(marks: Footprints, moving = false): ContactShade {
  const n = marks.length / FOOTPRINT_STRIDE
  const g = new InstancedBufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  const part = (k: number): InstancedBufferAttribute => {
    const a = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) a[i * 4 + j] = marks[i * FOOTPRINT_STRIDE + k * 4 + j]!
    return new InstancedBufferAttribute(a, 4)
  }
  const at = part(0), turn = part(1), span = part(2)
  g.setAttribute('at', at)
  g.setAttribute('turn', turn)
  g.setAttribute('span', span)
  g.instanceCount = n
  const strength = Float32Array.from({ length: n }, (_, i) => span.getW(i))
  if (moving) for (const a of [at, turn, span]) a.setUsage(DynamicDrawUsage)
  const material = new ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: ZeroFactor, blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
  })
  const mesh = new Mesh(g, material)
  mesh.name = 'contactShade'
  // 【比其他透明的東西先畫】煙塵、水花蓋在它上面
  mesh.renderOrder = -1
  if (moving || n === 0) mesh.frustumCulled = false
  else {
    const c = new Vector3()
    for (let i = 0; i < n; i++) c.add(N.set(at.getX(i), at.getY(i), at.getZ(i)))
    c.divideScalar(n)
    let r = 0
    for (let i = 0; i < n; i++) r = Math.max(r, N.set(at.getX(i), at.getY(i), at.getZ(i)).distanceTo(c) + span.getX(i) + span.getY(i) + 5)
    g.boundingSphere = new Sphere(c, r)
  }
  return {
    mesh,
    place(i, p, q, shown) {
      const k = i * 4
      const a = at.array as Float32Array, t = turn.array as Float32Array
      a[k] = p.x; a[k + 1] = p.y; a[k + 2] = p.z
      t[k] = q.x; t[k + 1] = q.y; t[k + 2] = q.z; t[k + 3] = q.w
      ;(span.array as Float32Array)[k + 3] = shown ? strength[i]! : 0
    },
    commit() { at.needsUpdate = true; turn.needsUpdate = true; span.needsUpdate = true },
    dispose() { g.dispose(); material.dispose() },
  }
}
