import {
  Box3, BufferAttribute, BufferGeometry, Color, Data3DTexture, LinearFilter, Matrix4, Mesh, RGFormat, UnsignedByteType, Vector3,
  type MeshStandardMaterial, type Object3D,
} from 'three'
import { fullness } from '../geometry/ground/skin'

/**
 * # 座艙內裝的頂點資料與遮蔽體積
 *
 * 內裝一種顏色一份材質，照原樣畫一台要五十幾個 draw call（影子再一倍）。這裡把沒有貼圖的部分併成
 * 「固定的一塊」加「會動的每個節點一塊」，顏色與表面種類寫進頂點，共用一份材質（`pitSkin.ts`）。
 *
 * - `pitAt`：靜止姿勢在機體座標的位置，m。會動的零件轉動時花紋跟著走
 * - `pitUv`：照三角形朝向攤平的位置，m：髒污與刮痕的貼圖照它查
 * - `pitFace`：三角形的朝向
 * - `pitEdge`：離三角形三條邊各多遠，m；不是稜邊的那一條給很大的值。漆從稜邊開始掉
 * - `pitKind`：表面種類、粗糙度、金屬度、手腳碰到的程度
 */
export const PIT = { paint: 0, metal: 1, leather: 2, fabric: 3, rubber: 4, plastic: 5, lume: 6, face: 7 } as const

/** 有自己貼圖或著色器的材質，不併 */
const OWN_MATERIAL = new Set(['CP_Faces', 'CP_Horizon', 'CP_Compass', 'CP_Reflector'])

const KIND_OF: Readonly<Record<string, number>> = {
  CP_Metal: PIT.metal, CP_Gun: PIT.metal, CP_Silver: PIT.metal, CP_Alu: PIT.metal, CP_Zinc: PIT.metal,
  CP_Leather: PIT.leather, CP_Pad: PIT.leather, CP_Strap: PIT.fabric, CP_Rubber: PIT.rubber,
  CP_Bakelite: PIT.plastic, CP_Gloss: PIT.plastic, CP_Knob: PIT.plastic, CP_Lume: PIT.lume, CP_Faces: PIT.face,
  GUN_Black: PIT.metal, GUN_Steel: PIT.metal, GUN_Worn: PIT.metal, GUN_Drum: PIT.metal, GUN_Faces: PIT.metal, GUN_FacesMatte: PIT.face,
  GUN_Grip: PIT.plastic, GUN_Leather: PIT.leather, GUN_Bag: PIT.fabric,
}

/** GLB 材質名 → 表面種類。表裡沒有的是漆 */
export function pitKindOf(material: string): number {
  return KIND_OF[material] ?? PIT.paint
}

/** 節點名開頭 → 手腳碰到的程度，0…1。0 = 完全不舊化（指針） */
const TOUCH: readonly (readonly [prefix: string, amount: number])[] = [
  ['Needle_', 0], ['Bank_Ball', 0], ['Pedal', 1], ['Stick', 0.8], ['Wheel', 0.8], ['Throttle', 0.85], ['Seat', 0.7],
  ['Consoles', 0.5], ['Tub', 0.4], ['Frames', 0.45], ['Panel', 0.35], ['Gunsight', 0.4],
]
const touchOf = (node: string): number => TOUCH.find(([p]) => node.startsWith(p))?.[1] ?? 0.4

/** 會動的節點 */
export const isMovingNode = (name: string): boolean => /^(Stick|Wheel|Pedal|Throttle|Needle_|Bank_Ball)/.test(name)

/** 兩個面夾多少以上算稜邊（cos）。八邊以上的圓柱不算：握把、管子每一條棱都掉漆會像裂紋 */
const CREASE = Math.cos(46 * Math.PI / 180)
/** 不是稜邊的那一條給的距離，m */
const FAR = 10

/** 一塊幾何的頂點座標（已經在機體座標）→ 每個三角形三條邊是不是外凸的稜邊。邊 k 在頂點 k 的對面 */
export function creases(p: ArrayLike<number>): Uint8Array {
  const tris = p.length / 9
  const out = new Uint8Array(tris * 3)
  const key = (i: number): string => `${Math.round(p[i]! * 5e3)},${Math.round(p[i + 1]! * 5e3)},${Math.round(p[i + 2]! * 5e3)}`
  const faces = new Float32Array(tris * 3)
  const a = new Vector3(), b = new Vector3(), c = new Vector3()
  const edges = new Map<string, number[]>()
  for (let t = 0; t < tris; t++) {
    a.fromArray(p as number[], t * 9); b.fromArray(p as number[], t * 9 + 3); c.fromArray(p as number[], t * 9 + 6)
    b.sub(a).cross(c.sub(a)).normalize().toArray(faces, t * 3)
    const k = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)]
    for (let e = 0; e < 3; e++) {
      const u = k[(e + 1) % 3]!, v = k[(e + 2) % 3]!
      const id = u < v ? `${u}|${v}` : `${v}|${u}`
      const list = edges.get(id)
      if (list === undefined) edges.set(id, [t * 3 + e])
      else list.push(t * 3 + e)
    }
  }
  for (const list of edges.values()) {
    // 薄片的外緣也會磨
    if (list.length === 1) { out[list[0]!] = 1; continue }
    if (list.length !== 2) continue
    const s = (list[0]! / 3) | 0, t = (list[1]! / 3) | 0
    const dot = faces[s * 3]! * faces[t * 3]! + faces[s * 3 + 1]! * faces[t * 3 + 1]! + faces[s * 3 + 2]! * faces[t * 3 + 2]!
    if (dot > CREASE) continue
    // 另一面的對角點在這一面的後方才是外凸；內凹的地方積灰，不掉漆
    const far = t * 9 + (list[1]! % 3) * 3, on = s * 9 + (((list[0]! % 3) + 1) % 3) * 3
    const side = (p[far]! - p[on]!) * faces[s * 3]! + (p[far + 1]! - p[on + 1]!) * faces[s * 3 + 1]!
      + (p[far + 2]! - p[on + 2]!) * faces[s * 3 + 2]!
    if (side < 0) { out[list[0]!] = 1; out[list[1]!] = 1 }
  }
  return out
}

/** 夜光漆的小塊最薄的方向不超過這麼厚，m */
const LUME_THICK = 0.005

/**
 * 夜光材質裡哪些三角形真的塗夜光漆：印在面板上的記號是薄片；同色的把手、旋鈕是實心的，不發光。
 * 相連的三角形算同一塊。
 *
 * @param p 三角形的頂點座標，三個一組、不共用頂點
 */
export function luminous(p: ArrayLike<number>): boolean[] {
  const tris = p.length / 9
  const parent = Array.from({ length: tris }, (_, t) => t)
  const find = (t: number): number => {
    while (parent[t] !== t) t = parent[t] = parent[parent[t]!]!
    return t
  }
  const owner = new Map<string, number>()
  for (let i = 0; i < tris * 3; i++) {
    const t = (i / 3) | 0
    const key = [0, 1, 2].map((c) => Math.round(p[i * 3 + c]! * 1e4)).join()
    const other = owner.get(key)
    if (other === undefined) owner.set(key, t)
    else parent[find(t)] = find(other)
  }
  const boxes = new Map<number, Box3>()
  const v = new Vector3()
  for (let i = 0; i < tris * 3; i++) {
    const root = find((i / 3) | 0)
    let box = boxes.get(root)
    if (box === undefined) boxes.set(root, box = new Box3())
    box.expandByPoint(v.set(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!))
  }
  return parent.map((_, t) => {
    const { x, y, z } = boxes.get(find(t))!.getSize(v)
    return Math.min(x, y, z) <= LUME_THICK
  })
}

export interface Piece {
  geo: BufferGeometry
  /** 靜止姿勢：幾何 → 機體座標 */
  rest: Matrix4
  /** 幾何 → 併進去的那一塊的座標（會動的零件是它的節點） */
  local: Matrix4
  color: Color
  kind: number
  roughness: number
  metalness: number
  touch: number
}

/** 把幾塊併成一塊，寫好上面列的頂點資料。不共用頂點 */
export function assemblePit(pieces: readonly Piece[]): BufferGeometry {
  let count = 0
  for (const p of pieces) count += p.geo.index?.count ?? p.geo.getAttribute('position').count
  const make = (size: number): Float32Array => new Float32Array(count * size)
  const pos = make(3), nor = make(3), uv = make(2), at = make(3), flat = make(2), face = make(3), edge = make(3)
  const col = make(3), kind = make(4)
  const v = new Vector3(), w = new Vector3(), f = new Vector3()
  const corner = [new Vector3(), new Vector3(), new Vector3()]
  let o = 0
  for (const piece of pieces) {
    const { geo } = piece
    const gp = geo.getAttribute('position'), gn = geo.getAttribute('normal'), gu = geo.getAttribute('uv')
    const n = geo.index?.count ?? gp.count
    const start = o
    for (let i = 0; i < n; i++, o++) {
      const s = geo.index === null ? i : geo.index.getX(i)
      v.fromBufferAttribute(gp, s)
      w.copy(v).applyMatrix4(piece.rest).toArray(at, o * 3)
      v.applyMatrix4(piece.local).toArray(pos, o * 3)
      v.fromBufferAttribute(gn, s).transformDirection(piece.local).toArray(nor, o * 3)
      if (gu !== undefined) { uv[o * 2] = gu.getX(s); uv[o * 2 + 1] = gu.getY(s) }
      piece.color.toArray(col, o * 3)
      kind.set([piece.kind, piece.roughness, piece.metalness, piece.touch], o * 4)
    }
    if (piece.kind === PIT.lume) {
      luminous(at.subarray(start * 3, o * 3)).forEach((lit, t) => {
        if (!lit) for (let c = 0; c < 3; c++) kind[(start + t * 3 + c) * 4] = PIT.plastic
      })
    }
    const sharp = creases(at.subarray(start * 3, o * 3))
    for (let t = start; t < o; t += 3) {
      for (let k = 0; k < 3; k++) corner[k]!.fromArray(at, (t + k) * 3)
      const [a, b, c] = corner as [Vector3, Vector3, Vector3]
      f.copy(b).sub(a).cross(w.copy(c).sub(a))
      const twice = f.length()
      f.normalize()
      const ax = Math.abs(f.x), ay = Math.abs(f.y), az = Math.abs(f.z)
      for (let k = 0; k < 3; k++) {
        f.toArray(face, (t + k) * 3)
        const q = corner[k]!
        // 投影到最正對的那個面：花紋只在三角形之間換方向，同一片裡不會拉長
        flat[(t + k) * 2] = ax > ay && ax > az ? q.z : q.x
        flat[(t + k) * 2 + 1] = ay >= ax && ay >= az ? q.z : q.y
        const long = corner[(k + 1) % 3]!.distanceTo(corner[(k + 2) % 3]!)
        for (let e = 0; e < 3; e++) {
          edge[(t + k) * 3 + e] = sharp[t - start + e] === 0 ? FAR : e === k ? twice / Math.max(long, 1e-6) : 0
        }
      }
    }
  }
  const out = new BufferGeometry()
  const put = (name: string, array: Float32Array, size: number): void => { out.setAttribute(name, new BufferAttribute(array, size)) }
  put('position', pos, 3); put('normal', nor, 3); put('uv', uv, 2)
  put('pitAt', at, 3); put('pitUv', flat, 2); put('pitFace', face, 3); put('pitEdge', edge, 3)
  put('pitColor', col, 3); put('pitKind', kind, 4)
  return out
}

export interface PitParts {
  /** 固定、沒有貼圖的全部 */
  readonly fixed: BufferGeometry
  /** 儀表、開關、標牌（貼 `<id>.png`），固定的 */
  readonly faces: BufferGeometry | null
  /** 會動的節點：名字 → 沒有貼圖的、有貼圖的 */
  readonly moving: ReadonlyMap<string, { readonly plain: BufferGeometry | null; readonly faces: BufferGeometry | null }>
  /** 姿態儀的卡、航向帶、瞄準具玻璃：材質名 → 原本的 mesh */
  readonly special: readonly Mesh[]
}

/** 把內裝的節點拆成 `PitParts`。原本的幾何併完就不再用 */
export function splitPit(root: Object3D): PitParts {
  root.updateMatrixWorld(true)
  const fixed: Piece[] = [], faces: Piece[] = [], special: Mesh[] = []
  const moving = new Map<string, { plain: Piece[]; faces: Piece[] }>()
  for (const node of [...root.children]) {
    const moves = isMovingNode(node.name)
    const inverse = node.matrixWorld.clone().invert()
    node.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const m = mesh.material as MeshStandardMaterial
      if (OWN_MATERIAL.has(m.name) && m.name !== 'CP_Faces') { special.push(mesh); return }
      const piece: Piece = {
        geo: mesh.geometry, rest: mesh.matrixWorld,
        local: moves ? inverse.clone().multiply(mesh.matrixWorld) : mesh.matrixWorld,
        color: m.color, kind: pitKindOf(m.name), roughness: m.roughness, metalness: m.metalness, touch: touchOf(node.name),
      }
      const faced = m.name === 'CP_Faces'
      if (!moves) { (faced ? faces : fixed).push(piece); return }
      let entry = moving.get(node.name)
      if (entry === undefined) moving.set(node.name, entry = { plain: [], faces: [] })
      ;(faced ? entry.faces : entry.plain).push(piece)
    })
  }
  const join = (list: Piece[]): BufferGeometry | null => list.length === 0 ? null : assemblePit(list)
  const parts: PitParts = {
    fixed: assemblePit(fixed), faces: join(faces), special,
    moving: new Map([...moving].map(([name, e]) => [name, { plain: join(e.plain), faces: join(e.faces) }])),
  }
  return parts
}

/** 遮蔽體積的格子大小，m；座艙大的時候放大，總格數不超過 `MAX_CELLS` */
const CELL = 0.016
const MAX_CELLS = 1.2e6
const MARGIN = 0.12

export interface PitVolume {
  readonly texture: Data3DTexture
  readonly origin: Vector3
  readonly size: Vector3
}

/** 附近有多滿：r = 5 公分內、g = 15 公分內（0…1）。角落與雜物之間積灰、曬不到光，照它畫 */
export function pitVolume(geometries: readonly BufferGeometry[]): PitVolume {
  const soups = geometries.map((g) => g.getAttribute('pitAt').array)
  const min = new Vector3(Infinity, Infinity, Infinity), max = min.clone().negate()
  const v = new Vector3()
  for (const s of soups) for (let i = 0; i < s.length; i += 3) { v.fromArray(s as unknown as number[], i); min.min(v); max.max(v) }
  min.subScalar(MARGIN); max.addScalar(MARGIN)
  const span = max.clone().sub(min)
  const step = Math.max(CELL, Math.cbrt(span.x * span.y * span.z / MAX_CELLS))
  const n = [Math.ceil(span.x / step), Math.ceil(span.y / step), Math.ceil(span.z / step)] as const
  const [near, wide] = fullness(soups, [min.x, min.y, min.z], n, step, [0.05, 0.1], 0)
  const data = new Uint8Array(near.length * 2)
  for (let i = 0; i < near.length; i++) {
    data[i * 2] = Math.round(near[i]! * 255)
    data[i * 2 + 1] = Math.round(wide[i]! * 255)
  }
  const texture = new Data3DTexture(data, ...n)
  texture.format = RGFormat
  texture.type = UnsignedByteType
  texture.minFilter = texture.magFilter = LinearFilter
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return { texture, origin: min, size: new Vector3(...n).multiplyScalar(step) }
}
