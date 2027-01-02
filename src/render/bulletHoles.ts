import {
  BufferAttribute, BufferGeometry, CustomBlending, DataTexture, DynamicDrawUsage, FrontSide, Group, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, Mesh, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor, Quaternion, RGBAFormat, Sphere,
  SrcAlphaFactor, SRGBColorSpace, Vector3, ZeroFactor, type Object3D,
} from 'three'
import { hash01 } from '../core/hash'
import type { Combatant } from '../world/combatant'
import { GLB_MODELS } from './geometry/buildAircraft'

/**
 * # 飛機蒙皮上的彈孔
 *
 * 每一個是一小片貼著蒙皮的網格：撕開的黑洞、細細一圈亮邊、剝掉的漆。一架飛機的彈孔是一個網格，掛在那架的模型
 * 底下，所以姿態、遠近換級、殘骸、回收都跟著模型走，不必另外管。
 *
 * 【落點要重新找】命中是對碰撞盒算的，盒面不在蒙皮上。沿著彈道找到真正的蒙皮才貼；打中盒子卻沒碰到
 * 機身的、先碰到玻璃的，不留洞。
 *
 * 【排隊，一幀只貼幾個】找蒙皮要看過整架的三角形。排隊的是機體座標，晚幾幀貼位置也不會跑掉。
 */

/** 一架最多幾個，滿了換掉最舊的 */
export const HOLES_PER_PLANE = 48
/** 一個彈孔的網格每邊幾個頂點：要跟得上蒙皮的彎 */
const GRID = 7
const VERTS = GRID * GRID
/** 一幀最多貼幾個；排隊的上限，滿了就不留洞 */
const PER_FRAME = 2
/** 載入時先備好幾架份的網格 */
const READY = 12
/** 一架最多記幾發打中玻璃的 */
const GLASS_HITS = 24
/** 載入時空跑幾次 */
const REHEARSALS = 40
const QUEUE = 64
/** 離鏡頭多遠就不畫，m。這時候最大的彈孔也只剩一兩個像素 */
const RANGE = 320
/**
 * 從命中點退後多遠開始找、往前找到多遠，m。往前要比最長的機身長：正後方來的子彈先擦到機尾的碰撞盒，
 * 真正打中的座艙罩在好幾公尺前面
 */
const BACK = 1.5
const AHEAD = 24
/** 浮出蒙皮多少，m */
const LIFT = 0.004
/** 斜著打進去的洞最多拉長幾倍 */
const STRETCH = 2

/** 貼圖：直排是種類，橫排是同一種的不同樣子 */
const CELL = 128
const LOOKS = 4
/** 洞的輪廓一圈取幾個方向 */
const TURNS = 1024
/**
 * `hole` 是洞的平均半徑，佔一格的半寬；`corners` 是幾個角、`jag` 是角有多突出；`rim` 是亮邊的寬；
 * `flake` 是剝漆到多遠；`flaps` 翹起幾片鋁皮；`bits` 旁邊幾個破片小洞；`scratch` 是放射狀刮痕多濃
 */
const KINDS = [
  { hole: 0.2, corners: 6, jag: 0.3, rim: 0.045, flake: 0.42, flaps: 0, bits: 0, scratch: 0, metal: true },
  { hole: 0.3, corners: 9, jag: 0.42, rim: 0.03, flake: 0.44, flaps: 1, bits: 5, scratch: 0.7, metal: true },
  { hole: 0.4, corners: 12, jag: 0.45, rim: 0.022, flake: 0.52, flaps: 2, bits: 9, scratch: 0.8, metal: true },
  { hole: 0.24, corners: 7, jag: 0.4, rim: 0.03, flake: 0.3, flaps: 0, bits: 0, scratch: 0, metal: false },
] as const
const CLOTH = 3

/** 一格的半寬，m。洞口直徑約是 7.7 mm 12 公分、12.7 mm 14 公分、20 mm 14 公分、30 mm 22 公分；比真的大，機外視角才看得到 */
export function holeHalf(caliber: number): number {
  if (caliber >= 28) return 0.275
  if (caliber >= 18) return 0.233
  return caliber >= 11 ? 0.35 : 0.3
}
const kindOf = (caliber: number): number => (caliber >= 28 ? 2 : caliber >= 18 ? 1 : 0)

const ramp = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 顏色與不透明度一張、高低一張 */
export function paintHoles(): { color: DataTexture; height: DataTexture } {
  const w = CELL * LOOKS, h = CELL * KINDS.length
  const color = new Uint8Array(w * h * 4), height = new Uint8Array(w * h * 4)
  for (let kind = 0; kind < KINDS.length; kind++) {
    const k = KINDS[kind]!
    for (let look = 0; look < LOOKS; look++) {
      const seed = kind * 977 + look * 131 + 5
      const r = (n: number): number => hash01(seed + n * 17)
      /** 繞一圈的雜訊，0…1：一圈 `n` 格，格與格之間是直線，轉角是尖的 */
      const around = (a: number, n: number, k: number): number => {
        const t = (a / (2 * Math.PI) + 0.5) * n, i = Math.floor(t) % n
        return r(k + i) + (r(k + (i + 1) % n) - r(k + i)) * (t - Math.floor(t))
      }
      /** 平面的雜訊，0…1 */
      const grain = (x: number, y: number, k: number): number => {
        const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j
        const at = (p: number, q: number): number => hash01(seed + k + (p + 64) * 7 + (q + 64) * 1009)
        const top = at(i, j) + (at(i + 1, j) - at(i, j)) * u, low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u
        return top + (low - top) * v
      }
      /** 多角形的洞在這個方向的半徑，平均約 1：角的位置與突出多少都不一樣，角與角之間是直邊 */
      const polygon = (corners: number, jag: number, n: number): Float32Array => {
        const at: [number, number][] = []
        for (let c = 0; c < corners; c++) {
          const a = (c + 0.7 * r(n + c)) / corners * 2 * Math.PI, d = 1 + jag * (2 * r(n + 40 + c) - 1)
          at.push([Math.cos(a) * d, Math.sin(a) * d])
        }
        const out = new Float32Array(TURNS)
        for (let q = 0; q < TURNS; q++) {
          const cx = Math.cos(q / TURNS * 2 * Math.PI), cy = Math.sin(q / TURNS * 2 * Math.PI)
          for (let c = 0; c < corners; c++) {
            const [ax, ay] = at[c]!, [bx, by] = at[(c + 1) % corners]!
            const ex = bx - ax, ey = by - ay, det = cx * ey - cy * ex
            const u = (ax * cy - ay * cx) / det, t = (ax * ey - ay * ex) / det
            if (t > 0 && u >= 0 && u <= 1) out[q] = Math.max(out[q]!, t)
          }
        }
        return out
      }
      const turn = (x: number, y: number): number => Math.floor((Math.atan2(y, x) / (2 * Math.PI) + 1) * TURNS) % TURNS
      const main = polygon(k.corners, k.jag, 20)
      const bits = Array.from({ length: k.bits }, (_, i) => {
        const a = 6.28 * r(300 + i), d = k.hole + 0.2 + (0.72 - k.hole) * r(320 + i)
        return { x: Math.cos(a) * d, y: Math.sin(a) * d, size: 0.025 + 0.05 * r(340 + i) ** 2, shape: polygon(5, 0.4, 360 + i * 7) }
      })
      const flaps = Array.from({ length: k.flaps }, (_, i) => {
        const at = 6.28 * (0.8 * r(440 + i) + i) / k.flaps - Math.PI
        return { a: at, from: k.hole * main[turn(Math.cos(at), Math.sin(at))]! * 0.93, wide: 0.34 + 0.3 * r(450 + i), long: 0.2 + 0.14 * r(460 + i) }
      })
      // 剝漆不是每個都有：有的只剩一圈亮邊
      const peel = k.flake * (look % 2 === 0 ? 1 : 0.62)
      const lean = 6.28 * r(470)
      for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
        const px = (x + 0.5) / CELL * 2 - 1, py = (y + 0.5) / CELL * 2 - 1
        const d = Math.sqrt(px * px + py * py), a = Math.atan2(py, px)
        const o = ((kind * CELL + y) * w + look * CELL + x) * 4
        if (d > (k.bits > 0 ? 0.95 : 0.66)) {
          // 沒畫到的地方也填鋁灰：縮小時會混進邊緣
          color[o] = color[o + 1] = color[o + 2] = 140
          height[o] = height[o + 1] = height[o + 2] = 140
          height[o + 3] = 255
          continue
        }
        const fine = grain(px * 19, py * 19, 700), coarse = 0.6 * grain(px * 6, py * 6, 300) + 0.4 * grain(px * 14, py * 14, 500)
        // 大致是直邊，再加撕開的細齒
        let past = d - k.hole * main[turn(px, py)]! * (1 + 0.2 * (around(a, 37, 600) - 0.5) + 0.14 * (fine - 0.5))
        for (const b of bits) {
          const bx = px - b.x, by = py - b.y, e = Math.sqrt(bx * bx + by * by) - b.size * b.shape[turn(bx, by)]!
          past = Math.min(past, e)
        }
        const inside = 1 - ramp(-0.012, 0.012, past)
        // 亮邊寬窄不一，有一側幾乎沒有
        const width = k.rim * (0.35 + 0.9 * around(a, 19, 480)) * (0.75 + 0.45 * Math.cos(a - lean))
        const bare = 1 - ramp(width - 0.012, width + 0.014, past)
        // 剝漆：碎紙一樣的邊
        const flake = 1 - ramp(-0.01, 0.015, d - peel * (0.55 + 0.45 * around(a, 13, 520) + 0.55 * (coarse - 0.5)))
        // 刮痕：一根一根往外，越遠越少
        const ray = around(a, 64, 560) * (0.55 + 0.45 * coarse)
        const scratch = k.scratch * ramp(0.58, 0.68, ray) * (1 - ramp(0.45, 0.92, d)) * ramp(0.3, 0.5, fine)
        // 翹起的鋁皮：從洞緣往外折，靠折線那邊暗、尖端亮
        let flap = 0, along = 0
        for (const f of flaps) {
          let off = Math.abs(a - f.a) % (2 * Math.PI)
          if (off > Math.PI) off = 2 * Math.PI - off
          const { from } = f, to = from + f.long * (1 - (off / f.wide) ** 1.6) * (0.75 + 0.5 * fine)
          const on = ramp(0, 0.02, d - from) * (1 - ramp(-0.015, 0.01, d - to)) * (off < f.wide ? 1 : 0)
          if (on > flap) { flap = on; along = (d - from) / f.long }
        }
        const metal = k.metal ? 168 + 60 * (fine - 0.5) : 66
        const primer = k.metal ? 128 + 50 * (fine - 0.5) + 34 * (coarse - 0.5) : 58
        let tone = primer + (metal + 24 - primer) * bare
        tone += (5 - tone) * inside
        // 洞緣內側透出一點隔框的灰，不是全平的黑
        tone += inside * 12 * ramp(0.55, 0.75, coarse)
        tone += ((k.metal ? 92 + 130 * Math.min(1, along) : 60) - tone) * flap
        const alpha = Math.max(inside, bare, flake, scratch, flap)
        const c = Math.min(255, Math.max(4, tone))
        color[o] = c; color[o + 1] = c; color[o + 2] = Math.min(255, c * (k.metal ? 1.02 : 0.88))
        color[o + 3] = 255 * alpha
        // 洞的周圍往裡凹，翹起的那幾片比蒙皮高
        const dent = 0.55 * ramp(0, 0.28, past)
        height[o] = height[o + 1] = height[o + 2] = 255 * Math.min(1, dent + flap * (0.25 + 0.3 * along))
        height[o + 3] = 255
      }
    }
  }
  const make = (data: Uint8Array<ArrayBuffer>): DataTexture => {
    const t = new DataTexture(data, w, h, RGBAFormat)
    t.magFilter = LinearFilter
    t.minFilter = LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = 8
    t.needsUpdate = true
    return t
  }
  const c = make(color)
  c.colorSpace = SRGBColorSpace
  return { color: c, height: make(height) }
}

/** 一個機種的外殼，機體座標：每個三角形一個頂點與兩條邊、三個法線、是不是蒙皮 */
export interface Skin {
  readonly count: number
  readonly tri: Float32Array
  readonly normal: Float32Array
  /** 1 = 蒙皮；0 = 窗框，擋得住子彈但不貼彈孔；2 = 玻璃 */
  readonly solid: Uint8Array
}

/** 收集外殼的三角形。座艙內裝與螺旋槳不算 */
export function collectSkin(group: Object3D): Skin {
  const tri: number[] = [], normal: number[] = [], solid: number[] = []
  const local = new Matrix4(), v = [new Vector3(), new Vector3(), new Vector3()] as const, n = new Vector3()
  const walk = (o: Object3D, parent: Matrix4): void => {
    const m = new Matrix4()
    if (o !== group) { o.updateMatrix(); m.multiplyMatrices(parent, o.matrix) }
    const mesh = o as Mesh
    if (mesh.isMesh && mesh.name !== HOLES_NAME && mesh.userData['spinning'] !== true && mesh.userData['inwardShell'] !== true) {
      const mat = mesh.material as MeshStandardMaterial
      const isSkin = !mat.transparent && mat.side === FrontSide
      const { index } = mesh.geometry, pos = mesh.geometry.getAttribute('position'), nor = mesh.geometry.getAttribute('normal')
      const count = index?.count ?? pos.count
      local.copy(m)
      for (let i = 0; i < count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const at = index === null ? i + k : index.getX(i + k)
          v[k]!.fromBufferAttribute(pos, at).applyMatrix4(local)
          n.fromBufferAttribute(nor, at).transformDirection(local)
          normal.push(n.x, n.y, n.z)
        }
        const [a, b, c] = v
        tri.push(a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z, c.x - a.x, c.y - a.y, c.z - a.z)
        solid.push(isSkin ? 1 : mat.transparent ? 2 : 0)
      }
    }
    for (const c of o.children) walk(c, m)
  }
  walk(group, local)
  return { count: solid.length, tri: new Float32Array(tri), normal: new Float32Array(normal), solid: new Uint8Array(solid) }
}

/** `castSkin` 的結果：距離、哪一個三角形、重心座標 */
const HIT = { t: 0, tri: -1, u: 0, v: 0 }

/**
 * 射線碰到的第一個三角形，寫進 `HIT`。蒙皮只認正面，玻璃與窗框兩面都算。
 * `list` 給了就只看那幾個（前 `n` 個）
 */
function castSkin(
  s: Skin, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, list: Int32Array | null, n: number,
): boolean {
  const { tri: T, solid } = s
  HIT.tri = -1
  let best = far
  for (let k = 0; k < n; k++) {
    const i = list === null ? k : list[k]!
    const o = i * 9
    const ax = T[o + 3]!, ay = T[o + 4]!, az = T[o + 5]!, bx = T[o + 6]!, by = T[o + 7]!, bz = T[o + 8]!
    const px = dy * bz - dz * by, py = dz * bx - dx * bz, pz = dx * by - dy * bx
    const det = ax * px + ay * py + az * pz
    // 正面：法線迎著射線
    if (solid[i] === 1 ? det < 1e-9 : Math.abs(det) < 1e-9) continue
    const inv = 1 / det
    const sx = ox - T[o]!, sy = oy - T[o + 1]!, sz = oz - T[o + 2]!
    const u = (sx * px + sy * py + sz * pz) * inv
    if (u < 0 || u > 1) continue
    const qx = sy * az - sz * ay, qy = sz * ax - sx * az, qz = sx * ay - sy * ax
    const v = (dx * qx + dy * qy + dz * qz) * inv
    if (v < 0 || u + v > 1) continue
    const t = (bx * qx + by * qy + bz * qz) * inv
    if (t < 0 || t >= best) continue
    best = t
    HIT.t = t; HIT.tri = i; HIT.u = u; HIT.v = v
  }
  return HIT.tri >= 0
}

/** 一架的玻璃中了哪些彈，機體座標。依打中的先後，只增不減；換一架就是另一個物件 */
export class GlassHits {
  count = 0
  private readonly data = new Float32Array(GLASS_HITS * 5)
  add(x: number, y: number, z: number, caliber: number): void {
    if (this.count === GLASS_HITS) return
    this.data.set([x, y, z, caliber, this.count], this.count * 5)
    this.count++
  }
  /** 位置、口徑、亂數種子 */
  at(k: number): readonly [x: number, y: number, z: number, caliber: number, seed: number] {
    const d = this.data, o = k * 5
    return [d[o]!, d[o + 1]!, d[o + 2]!, d[o + 3]!, d[o + 4]!]
  }
}

export const HOLES_NAME = 'bulletHoles'
/** 畫在機身之後、座艙那一趟的螺旋槳與玻璃（`PIT_ORDER`）之前 */
const ORDER = 0.5

/** 一架的彈孔網格 */
interface Patch { readonly mesh: Mesh; readonly geometry: BufferGeometry; next: number; count: number; owner: Object3D | null }

export interface BulletHoles {
  /** 掛進場景，材質才會在載入時先畫過一次 */
  readonly object: Object3D
  /** 座艙那一趟用的材質：同一份材質輪流在兩個燈數不同的場景裡畫，每一幀要重算兩次該用哪支程式 */
  readonly pitMaterial: MeshStandardMaterial
  /** 載入時在座艙那一趟試畫用的一片 */
  readonly sample: BufferGeometry
  /** 先整理好這個機種的外殼。載入時呼叫；沒做的話第一次中彈那一幀多花幾毫秒。不留下彈孔 */
  prepare(id: string, group: Object3D): void
  /**
   * 一發打中飛機。位置與來彈方向（指回射手）是世界座標；要在命中的那一個物理子步呼叫，飛機的姿態才對得上。
   * 不配置記憶體
   */
  hit(victim: Combatant, x: number, y: number, z: number, dx: number, dy: number, dz: number, caliber: number): void
  /** 每幀一次：貼上排隊的、收回模型已經不在場景裡的、太遠的不畫 */
  update(camera: Vector3, magnification: number): void
  /** 這一架的彈孔，機體座標；沒有就是 null */
  geometryOf(group: Object3D): BufferGeometry | null
  /** 這一架的玻璃中了哪些彈；沒有就是 null */
  glassOf(group: Object3D): GlassHits | null
  /** 現在一共貼著幾個 */
  readonly count: number
  reset(): void
}

/** @param modelOf 這一架現在的模型；沒有就回 null */
export function createBulletHoles(modelOf: (c: Combatant) => Object3D | null): BulletHoles {
  const art = paintHoles()
  const material = new MeshStandardMaterial({
    map: art.color, bumpMap: art.height, bumpScale: 0.012, roughness: 0.6, vertexColors: true,
    // 半透明，但跟不透明的東西排在一起畫：玻璃與煙才會蓋在它上面。畫布的 alpha 是光暈的記號，不動它
    transparent: false, depthWrite: false, blending: CustomBlending,
    blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  })
  const pitMaterial = material.clone()

  const triangles: number[] = []
  for (let h = 0; h < HOLES_PER_PLANE; h++) for (let j = 0; j < GRID - 1; j++) for (let i = 0; i < GRID - 1; i++) {
    const a = h * VERTS + j * GRID + i, b = a + 1, c = a + GRID, d = c + 1
    triangles.push(a, c, b, b, c, d)
  }
  const index = new Uint16Array(triangles)
  function makePatch(): Patch {
    const geometry = new BufferGeometry()
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 4]] as const) {
      geometry.setAttribute(name, new BufferAttribute(new Float32Array(HOLES_PER_PLANE * VERTS * size), size).setUsage(DynamicDrawUsage))
    }
    geometry.setIndex(new BufferAttribute(index.slice(), 1))
    geometry.setDrawRange(0, 0)
    // 罩得住最大的機體
    geometry.boundingSphere = new Sphere(new Vector3(), 20)
    const mesh = new Mesh(geometry, material)
    mesh.name = HOLES_NAME
    mesh.renderOrder = ORDER
    return { mesh, geometry, next: 0, count: 0, owner: null }
  }

  const object = new Group()
  object.name = HOLES_NAME
  object.visible = false
  // 載入時先畫一次用的那一片：要真的畫得出像素
  const sample = makePatch()
  for (let k = 0; k < VERTS; k++) {
    const x = k % GRID / (GRID - 1), y = Math.floor(k / GRID) / (GRID - 1)
    ;(sample.geometry.getAttribute('position') as BufferAttribute).setXYZ(k, x * 2 - 1, 0, 1 - y * 2)
    ;(sample.geometry.getAttribute('normal') as BufferAttribute).setXYZ(k, 0, 1, 0)
    ;(sample.geometry.getAttribute('uv') as BufferAttribute).setXY(k, x / LOOKS, y / KINDS.length)
    ;(sample.geometry.getAttribute('color') as BufferAttribute).setXYZW(k, 1, 1, 1, 1)
  }
  sample.geometry.setDrawRange(0, (GRID - 1) * (GRID - 1) * 6)
  sample.geometry.boundingSphere!.radius = 1.5
  object.add(sample.mesh)

  const used: Patch[] = [], spare: Patch[] = []
  const skins = new Map<string, Skin>()
  const glass = new Map<Object3D, GlassHits>()
  /** 排隊的：命中點、彈道方向（機體座標）、口徑 */
  const queue = new Float32Array(QUEUE * 7)
  const queueOwner: (Object3D | null)[] = new Array<Object3D | null>(QUEUE).fill(null)
  const queueId: string[] = new Array<string>(QUEUE).fill('')
  let head = 0, waiting = 0, serial = 0
  let near = new Int32Array(256)
  const P = new Vector3(), D = new Vector3(), Q = new Quaternion()
  const C = new Vector3(), N = new Vector3(), U = new Vector3(), V = new Vector3(), W = new Vector3()

  function patchOf(owner: Object3D): Patch {
    for (const p of used) if (p.owner === owner) return p
    const p = spare.pop() ?? makePatch()
    p.owner = owner
    p.next = p.count = 0
    owner.add(p.mesh)
    used.push(p)
    return p
  }
  function release(i: number): void {
    const p = used[i]!
    p.mesh.removeFromParent()
    p.geometry.setDrawRange(0, 0)
    p.owner = null
    used.splice(i, 1)
    spare.push(p)
  }

  function skinOf(id: string, group: Object3D): Skin {
    let skin = skins.get(id)
    if (skin === undefined) skins.set(id, skin = collectSkin(group))
    return skin
  }

  /** 貼一個。回傳有沒有找到蒙皮 */
  function place(owner: Object3D, id: string, caliber: number): boolean {
    const skin = skinOf(id, owner)
    W.copy(P).addScaledVector(D, -BACK)
    if (!castSkin(skin, W.x, W.y, W.z, D.x, D.y, D.z, BACK + AHEAD, null, skin.count)) return false
    C.copy(W).addScaledVector(D, HIT.t)
    if (skin.solid[HIT.tri] === 2) {
      let g = glass.get(owner)
      if (g === undefined) glass.set(owner, g = new GlassHits())
      g.add(C.x, C.y, C.z, caliber)
    }
    if (skin.solid[HIT.tri] !== 1) return false
    const T = skin.tri, o = HIT.tri * 9
    U.set(T[o + 3]!, T[o + 4]!, T[o + 5]!)
    V.set(T[o + 6]!, T[o + 7]!, T[o + 8]!)
    N.crossVectors(U, V).normalize()

    const seed = serial++
    const half = holeHalf(caliber) * (0.85 + 0.3 * hash01(seed * 3 + 1))
    const slant = Math.max(-D.dot(N), 1 / STRETCH)
    const long = half / slant
    // 長的那一邊順著彈道；正著打進去的沒有方向，隨便轉
    U.copy(D).addScaledVector(N, -D.dot(N))
    if (U.lengthSq() < 0.05) {
      const a = 6.283 * hash01(seed * 3 + 2)
      U.set(Math.cos(a), Math.sin(a), 0.3).cross(N)
    }
    U.normalize()
    V.crossVectors(U, N)

    // 附近、朝向差不多的三角形
    const reach = long * 1.5 + 0.05
    let n = 0
    for (let i = 0; i < skin.count; i++) {
      const q = i * 9
      let out = false
      for (let a = 0; a < 3 && !out; a++) {
        const c = a === 0 ? C.x : a === 1 ? C.y : C.z
        const p0 = T[q + a]!, p1 = p0 + T[q + 3 + a]!, p2 = p0 + T[q + 6 + a]!
        out = Math.min(p0, p1, p2) > c + reach || Math.max(p0, p1, p2) < c - reach
      }
      if (out) continue
      if (n === near.length) {
        const more = new Int32Array(n * 2)
        more.set(near)
        near = more
      }
      near[n++] = i
    }

    const patch = patchOf(owner)
    const at = patch.next * VERTS
    patch.next = (patch.next + 1) % HOLES_PER_PLANE
    patch.count = Math.min(HOLES_PER_PLANE, patch.count + 1)
    const g = patch.geometry
    const pos = g.getAttribute('position') as BufferAttribute, nor = g.getAttribute('normal') as BufferAttribute
    const uv = g.getAttribute('uv') as BufferAttribute, color = g.getAttribute('color') as BufferAttribute
    const rivetsTo = GLB_MODELS[id]?.skin?.seams.rivetsTo ?? Infinity
    const kind = C.z > rivetsTo ? CLOTH : kindOf(caliber)
    const look = Math.floor(hash01(seed * 3 + 3) * LOOKS) % LOOKS
    const drop = half * 0.8 + 0.03
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const s = i / (GRID - 1) * 2 - 1, t = j / (GRID - 1) * 2 - 1
      const k = at + j * GRID + i
      W.copy(C).addScaledVector(U, s * long).addScaledVector(V, t * half)
      const found = castSkin(
        skin, W.x + N.x * drop, W.y + N.y * drop, W.z + N.z * drop, -N.x, -N.y, -N.z, 2 * drop, near, n,
      ) && skin.solid[HIT.tri] === 1
      if (found) {
        const m = HIT.tri * 9, M = skin.normal, a = 1 - HIT.u - HIT.v
        W.addScaledVector(N, drop - HIT.t)
        const nx = M[m]! * a + M[m + 3]! * HIT.u + M[m + 6]! * HIT.v
        const ny = M[m + 1]! * a + M[m + 4]! * HIT.u + M[m + 7]! * HIT.v
        const nz = M[m + 2]! * a + M[m + 5]! * HIT.u + M[m + 8]! * HIT.v
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
        nor.setXYZ(k, nx / len, ny / len, nz / len)
      } else nor.setXYZ(k, N.x, N.y, N.z)
      W.addScaledVector(N, LIFT)
      pos.setXYZ(k, W.x, W.y, W.z)
      uv.setXY(k, (look + (s + 1) / 2) / LOOKS, (kind + (t + 1) / 2) / KINDS.length)
      // 掛在機翼邊緣外面的那一角淡掉
      color.setXYZW(k, 1, 1, 1, found ? 1 : 0)
    }
    // 只傳這一個洞的那一段：整份重傳會讓顯示卡隔幾幀停下來等一次
    for (const a of [pos, nor, uv, color]) {
      a.addUpdateRange(at * a.itemSize, VERTS * a.itemSize)
      a.needsUpdate = true
    }
    g.setDrawRange(0, patch.count * (GRID - 1) * (GRID - 1) * 6)
    return true
  }

  let rehearsed = false
  /** 往一個不在場景裡的空物件貼幾個再收掉。這段程式整場第一次執行時還沒編譯，不先跑過，第一次中彈那一幀會多花幾毫秒 */
  function rehearse(id: string): void {
    rehearsed = true
    const nobody = new Group(), from = serial
    for (let k = 0; k < REHEARSALS; k++) {
      P.set(0, 0, k / REHEARSALS * 4 - 2)
      D.set(0.3, -1, -0.3).normalize()
      place(nobody, id, 20)
    }
    serial = from
    glass.delete(nobody)
    const i = used.findIndex((u) => u.owner === nobody)
    if (i >= 0) release(i)
  }

  return {
    object, pitMaterial, sample: sample.geometry,
    get count() { return used.reduce((n, p) => n + p.count, 0) },
    prepare(id, group) {
      skinOf(id, group)
      if (spare.length + used.length < READY) spare.push(makePatch())
      if (!rehearsed) rehearse(id)
    },
    hit(victim, x, y, z, dx, dy, dz, caliber) {
      if (waiting === QUEUE) return
      const owner = modelOf(victim)
      if (owner === null) return
      const { position, orientation } = victim.aircraft.state
      Q.copy(orientation).invert()
      P.set(x, y, z).sub(position).applyQuaternion(Q)
      D.set(-dx, -dy, -dz).applyQuaternion(Q)
      const k = (head + waiting++) % QUEUE, o = k * 7
      queue[o] = P.x; queue[o + 1] = P.y; queue[o + 2] = P.z
      queue[o + 3] = D.x; queue[o + 4] = D.y; queue[o + 5] = D.z
      queue[o + 6] = caliber
      queueOwner[k] = owner
      queueId[k] = victim.aircraft.spec.id
    },
    update(camera, magnification) {
      for (let done = 0; done < PER_FRAME && waiting > 0; done++) {
        const k = head, o = k * 7, owner = queueOwner[k]!
        head = (head + 1) % QUEUE
        waiting--
        queueOwner[k] = null
        if (owner.parent === null) continue
        P.set(queue[o]!, queue[o + 1]!, queue[o + 2]!)
        D.set(queue[o + 3]!, queue[o + 4]!, queue[o + 5]!)
        place(owner, queueId[k]!, queue[o + 6]!)
      }
      const far = RANGE * magnification
      for (let i = used.length - 1; i >= 0; i--) {
        const p = used[i]!
        if (p.owner!.parent === null) { release(i); continue }
        p.mesh.visible = p.owner!.position.distanceToSquared(camera) < far * far
      }
      for (const owner of glass.keys()) if (owner.parent === null) glass.delete(owner)
    },
    glassOf: (group) => glass.get(group) ?? null,
    geometryOf(group) {
      for (const p of used) if (p.owner === group) return p.geometry
      return null
    },
    reset() {
      while (used.length > 0) release(used.length - 1)
      glass.clear()
      queueOwner.fill(null)
      head = waiting = 0
    },
  }
}
