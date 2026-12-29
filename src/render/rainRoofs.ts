import { Mesh, Quaternion, Vector3, type BufferGeometry, type Matrix4, type Object3D } from 'three'
import type { GroundTarget } from '../world/groundTargets'
import type { Ship, ShipClassId } from '../world/ships'
import type { GroundUnitId } from '../specs/ground'
import { GROUND_MODELS, groundGeometry } from './geometry/ground'
import { GUN_TURRET_KEY, type GunTurretParts } from './geometry/ground/turret'
import { shipTemplates } from './shipAssets'

/**
 * # 雨打在車頂與甲板上的位置
 *
 * 每一種車輛、地面砲與船從正上方打格子，記下每一格最高的那個面：雨淋得到的就是這些點。
 * 一種模型只算一次。之後水花挑鏡頭附近的物體，從它的點裡挑一個，照它現在的位置與姿態擺上去。
 *
 * 砲塔照轉到正前方的樣子算；砲管太細、又會抬，不算。人、廠房、樹、飛機沒有。
 */

/** 頂面的點，模型座標，(x, y, z) 一個接一個 */
export interface RoofPoints {
  readonly points: Float32Array
  /** 淋得到雨的面積，m² */
  readonly area: number
  /** 點離原點最遠多少，m */
  readonly radius: number
}

/** 水花落在物體上的那一點，與物體的水平速度 */
export interface RoofSpot { x: number; y: number; z: number; vx: number; vz: number }

/** 格子的邊長，m */
const VEHICLE_CELL = 0.1
const SHIP_CELL = 0.5
/** 面朝上的程度低於這個就不算頂面：雨順著流下去，不會濺起來 */
const FLAT = 0.55
/** 離鏡頭這麼遠以內的物體才有水花，m */
const REACH = 45
/** 一平方公尺的頂面同時幾朵水花 */
const DENSITY = 4
/** 抽這麼多個點，用離鏡頭最近的那一個：遠的水花看不到，大船也只有一部分在鏡頭附近 */
const TRIES = 4
/** 同時記幾個物體 */
const NEAREST = 24

const A = /* @__PURE__ */ new Vector3()
const B = /* @__PURE__ */ new Vector3()
const C = /* @__PURE__ */ new Vector3()

/** @param parts 組成模型的幾何與各自的擺法（省略 = 就在原點） */
export function roofPoints(
  parts: readonly { geometry: BufferGeometry; matrix?: Matrix4; offset?: Vector3 }[], cell: number,
): RoofPoints {
  const top = new Map<number, { y: number; flat: boolean }>()
  const key = (i: number, k: number): number => (i + 4096) * 8192 + (k + 4096)
  for (const { geometry, matrix, offset } of parts) {
    const p = geometry.getAttribute('position'), index = geometry.index
    const read = (v: Vector3, i: number): void => {
      v.fromBufferAttribute(p, index === null ? i : index.getX(i))
      if (matrix !== undefined) v.applyMatrix4(matrix)
      if (offset !== undefined) v.add(offset)
    }
    for (let n = 0; n + 2 < (index?.count ?? p.count); n += 3) {
      read(A, n); read(B, n + 1); read(C, n + 2)
      const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, vx = C.x - A.x, vy = C.y - A.y, vz = C.z - A.z
      const ny = uz * vx - ux * vz
      if (Math.abs(ny) < 1e-9) continue
      const flat = Math.abs(ny) > FLAT * Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx)
      const i1 = Math.floor(Math.max(A.x, B.x, C.x) / cell), k1 = Math.floor(Math.max(A.z, B.z, C.z) / cell)
      for (let i = Math.floor(Math.min(A.x, B.x, C.x) / cell); i <= i1; i++) {
        for (let k = Math.floor(Math.min(A.z, B.z, C.z) / cell); k <= k1; k++) {
          const dx = (i + 0.5) * cell - A.x, dz = (k + 0.5) * cell - A.z
          const s = (dz * vx - dx * vz) / ny, t = (dx * uz - dz * ux) / ny
          if (s < 0 || t < 0 || s + t > 1) continue
          const y = A.y + s * uy + t * vy, at = key(i, k), old = top.get(at)
          if (old === undefined) top.set(at, { y, flat })
          else if (y > old.y) { old.y = y; old.flat = flat }
        }
      }
    }
  }
  const out: number[] = []
  let far = 0
  for (const [at, { y, flat }] of top) {
    if (!flat) continue
    const x = (Math.floor(at / 8192) - 4096 + 0.5) * cell, z = (at % 8192 - 4096 + 0.5) * cell
    out.push(x, y, z)
    far = Math.max(far, Math.hypot(x, y, z))
  }
  return { points: new Float32Array(out), area: out.length / 3 * cell * cell, radius: far }
}

const vehicles = new Map<GroundUnitId, RoofPoints | null>()
const hulls = new Map<ShipClassId, RoofPoints | null>()

function vehicleRoof(t: GroundTarget): RoofPoints | null {
  let r = vehicles.get(t.unit.id)
  if (r === undefined) {
    // 程序化的那幾種每問一次就建一份新的幾何；其中也沒有要濺水花的
    if (t.unit.personnel === true || !('glb' in GROUND_MODELS[t.unit.id].model)) r = null
    else {
      const body = groundGeometry(t.unit), turret = body.userData[GUN_TURRET_KEY] as GunTurretParts | undefined
      r = roofPoints(turret === undefined ? [{ geometry: body }]
        : [{ geometry: body }, { geometry: turret.traverse, offset: turret.traversePivot }], VEHICLE_CELL)
    }
    vehicles.set(t.unit.id, r)
  }
  return r
}

function shipRoof(id: ShipClassId): RoofPoints | null {
  let r = hulls.get(id)
  if (r === undefined) {
    const root = shipTemplates(id)?.[0]
    // 【模型還沒載好就不要記】記成沒有的話，載好之後這一種船永遠沒有水花
    if (root === undefined) return null
    root.updateMatrixWorld(true)
    const parts: { geometry: BufferGeometry; matrix: Matrix4 }[] = []
    root.traverse((o: Object3D) => { if (o instanceof Mesh) parts.push({ geometry: o.geometry, matrix: o.matrixWorld }) })
    r = roofPoints(parts, SHIP_CELL)
    hulls.set(id, r)
  }
  return r
}

export interface RainRoofs {
  /** 每幀一次，在雨的 `update` 之前：記下鏡頭附近有哪些物體 */
  gather(cam: Readonly<Vector3>, targets: readonly GroundTarget[], ships: readonly Ship[]): void
  /** 這一朵要不要落在物體上。`slots` 是留給物體的水花數。不要、或挑到的點太遠回 false。不配置 */
  pick(rand: () => number, slots: number, out: RoofSpot): boolean
}

export function createRainRoofs(): RainRoofs {
  const near = Array.from({ length: NEAREST }, () => ({
    roof: null as RoofPoints | null, position: new Vector3(), orientation: new Quaternion(), speed: 0, area: 0,
  }))
  let count = 0, total = 0
  const eye = new Vector3(), v = new Vector3()

  function note(roof: RoofPoints | null, position: Vector3, orientation: Quaternion, speed: number): void {
    if (roof === null || count === NEAREST) return
    const reach = REACH + roof.radius
    if (position.distanceToSquared(eye) > reach * reach) return
    const n = near[count++]!
    n.roof = roof
    n.position.copy(position)
    n.orientation.copy(orientation)
    n.speed = speed
    // 大船只有鏡頭附近那一塊看得到水花
    n.area = Math.min(roof.area, REACH * 20)
    total += n.area
  }

  return {
    gather(cam, targets, ships) {
      eye.copy(cam)
      count = 0
      total = 0
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i]!
        if (!t.departed && !t.arrived && !t.dormant) note(vehicleRoof(t), t.position, t.orientation, t.speed)
      }
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i]!
        note(shipRoof(s.cls.id), s.position, s.orientation, s.speed)
      }
    },
    pick(rand, slots, out) {
      if (count === 0 || rand() * slots > total * DENSITY) return false
      let at = rand() * total, k = 0
      while (k < count - 1 && at > near[k]!.area) at -= near[k++]!.area
      const { roof, position, orientation, speed } = near[k]!
      const { points } = roof!
      let best = REACH * REACH, found = false
      for (let n = 0; n < TRIES; n++) {
        const i = Math.floor(rand() * points.length / 3) * 3
        v.set(points[i]!, points[i + 1]!, points[i + 2]!).applyQuaternion(orientation).add(position)
        const d = v.distanceToSquared(eye)
        if (d > best) continue
        best = d
        found = true
        out.x = v.x
        out.y = v.y
        out.z = v.z
      }
      v.set(0, 0, -speed).applyQuaternion(orientation)
      out.vx = v.x
      out.vz = v.z
      return found
    },
  }
}
