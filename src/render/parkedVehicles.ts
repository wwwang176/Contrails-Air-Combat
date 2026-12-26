import { Group, MeshStandardMaterial, type BufferGeometry, type Camera } from 'three'
import { GROUND_UNITS, type GroundUnitId } from '../specs/ground'
import { groundGeometry, groundLodGeometry } from './geometry/ground'
import { GUN_TURRET_KEY, type GunTurretParts } from './geometry/ground/turret'
import { useAircraftLod } from './geometry/buildAircraft'
import { createGroundVehicleBatch, type GroundModelPart } from './groundVehicleBatch'
import { createGroundVehicleMaterials } from './groundVehicleMaterial'

/** 佈景幾何的 `userData` 上，停著的車那份清單（`PlacedVehicle[]`）的鍵 */
export const PARKED_VEHICLES_KEY = 'parkedVehicles'

export interface PlacedVehicle {
  readonly unit: GroundUnitId
  readonly x: number
  readonly y: number
  readonly z: number
  readonly heading: number
}

export interface ParkedVehicles {
  readonly object: Group
  /** 照鏡頭的距離逐台換高低模。每一幀畫之前呼叫 */
  update(camera: Camera): void
  dispose(): void
}

/**
 * 佈景裡停著不動的車：不是目標、沒有碰撞。表面、合批與距離 LOD 都和地面目標同一套，
 * 停在任務目標旁邊看不出差別。**模型樣板要先載。**
 */
export function createParkedVehicles(vehicles: readonly PlacedVehicle[]): ParkedVehicles {
  const object = new Group()
  object.name = 'parkedVehicles'
  const live = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0.06 })
  const materials = createGroundVehicleMaterials(live)
  const batch = createGroundVehicleBatch(object)
  /** 每一台的各塊（車身、砲塔、砲管）與它們的高低模 */
  const cars = vehicles.map((v) => {
    const unit = GROUND_UNITS.find((u) => u.id === v.unit)!
    const hi = groundGeometry(unit)
    const lo = groundLodGeometry(unit)
    const material = materials.of(hi)
    const parts: { part: GroundModelPart; hi: BufferGeometry; lo: BufferGeometry }[] = []
    const add = (parent: Group | GroundModelPart, near: BufferGeometry, low?: BufferGeometry): GroundModelPart => {
      const part = batch.part(near, material, null, low)
      parent.add(part)
      parts.push({ part, hi: near, lo: low ?? near })
      return part
    }
    const body = add(object, hi, lo ?? undefined)
    body.position.set(v.x, v.y, v.z)
    body.rotation.y = v.heading
    const turret = hi.userData[GUN_TURRET_KEY] as GunTurretParts | undefined
    if (turret !== undefined) {
      const low = lo?.userData[GUN_TURRET_KEY] as GunTurretParts | undefined
      const traverse = add(body, turret.traverse, low?.traverse)
      traverse.position.copy(turret.traversePivot)
      add(traverse, turret.elevate, low?.elevate).position.copy(turret.elevatePivot)
    }
    return { v, parts, far: false, swaps: lo !== null }
  })
  batch.build()
  batch.update()
  return {
    object,
    update(camera) {
      const e = camera.matrixWorld.elements
      let changed = false
      for (const c of cars) {
        if (!c.swaps) continue
        const dx = e[12]! - c.v.x, dy = e[13]! - c.v.y, dz = e[14]! - c.v.z
        const far = useAircraftLod(dx * dx + dy * dy + dz * dz, c.far)
        if (far === c.far) continue
        c.far = far
        changed = true
        for (const p of c.parts) p.part.geometry = far ? p.lo : p.hi
      }
      if (changed) batch.update()
    },
    dispose() {
      batch.dispose()
      materials.dispose()
      live.dispose()
    },
  }
}
