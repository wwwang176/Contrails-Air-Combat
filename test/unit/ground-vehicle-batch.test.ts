import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { BatchedMesh, Group, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three'
import {
  GROUND_MODELS, groundGeometry, groundLodGeometry, preloadGroundModels,
} from '../../src/render/geometry/ground'
import { GUN_TURRET_KEY, type GunTurretParts } from '../../src/render/geometry/ground/turret'
import { createGroundModels } from '../../src/render/groundTargets'
import { createGroundTarget } from '../../src/world/groundTargets'
import { createGroundBattery, GROUND_MG_SPEC } from '../../src/world/shipGuns'
import { GROUND_UNITS, type GroundUnitId } from '../../src/specs/ground'
import type { GroundModelPart } from '../../src/render/groundVehicleBatch'

beforeAll(async () => {
  await preloadGroundModels(async url => {
    const b = readFileSync('public' + url)
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  })
})

const ids: GroundUnitId[] = ['tank', 'tankDug', 'panzer4', 'tiger', 'truck', 'deTruck', 'usTruck',
  'usTank', 'usFlakTrack', 'flakLight', 'atGun', 'flakHeavy', 'usFlakHeavy']
function targets() {
  return ids.map((id, i) => {
    const t = createGroundTarget(i, id, 'red', i * 12, -i * 15, i * 0.13)
    if (id === 'usTank' || id === 'usFlakTrack' || id === 'flakLight') {
      t.guns = createGroundBattery(GROUND_MG_SPEC, 'mg', 12.7, 'roof50')
    } else if (id === 'flakHeavy' || id === 'usFlakHeavy') t.guns = createGroundBattery()
    return t
  })
}
const camera = new PerspectiveCamera(100, 16 / 9, 1, 50000)
camera.position.set(0, 300, 300)
camera.lookAt(60, 0, -100)
camera.updateMatrixWorld()

function prepare(object: Group): BatchedMesh[] {
  object.updateMatrixWorld(true)
  const batches = object.children.filter((o): o is BatchedMesh => o instanceof BatchedMesh)
  for (const batch of batches) if (batch.visible) {
    batch.onBeforeRender({} as WebGLRenderer, new Scene(), camera, batch.geometry, batch.material, new Group())
  }
  return batches
}

/** 實際提交的部位：同一個部位照著色器程式拆在幾池裡，矩陣與部位的材質相同的加起來算一個 */
function submitted(batches: readonly BatchedMesh[]): { material: unknown; matrix: Matrix4; vertices: number }[] {
  const out: { material: unknown; matrix: Matrix4; vertices: number }[] = []
  for (const batch of batches) if (batch.visible) for (let id = 0; id < batch.instanceCount; id++) {
    if (!batch.getVisibleAt(id)) continue
    const matrix = batch.getMatrixAt(id, new Matrix4())!, material: unknown = batch.userData['source']
    const vertices = batch.getGeometryRangeAt(batch.getGeometryIdAt(id))!.vertexCount
    const same = out.find(o => o.material === material && o.matrix.equals(matrix))
    if (same === undefined) out.push({ material, matrix, vertices })
    else same.vertices += vertices
  }
  return out
}

describe('地面車輛合批', () => {
  it.each([undefined, 'winter'] as const)('移動、轉向、摧毀與復活後的 GPU 部位與模型階層一致（塗裝 %s）', livery => {
    const list = targets()
    const next = createGroundModels(list, livery)
    for (let frame = 0; frame < 4; frame++) {
      for (const [i, t] of list.entries()) {
        t.position.x += 7
        t.orientation.setFromAxisAngle(new Vector3(0, 1, 0), frame * 0.4 + i * 0.1)
        if (t.guns[0]) { t.guns[0].aim.set(1, 0.7, -1).normalize(); t.guns[0].shots++ }
        t.alive = frame !== 1 || i % 2 === 0
      }
      const aim = { aimTarget: (i: number) => (i + 1) % list.length }
      next.update(list, camera.position, 0.1, aim)
      if (frame === 3) next.resetTurrets()
      const batches = prepare(next.object)
      expect(batches.length).toBeGreaterThan(0)
      // 每一個 GPU 實例，都必須對應到原階層的一個部位、相同材質與世界姿態。
      const expected: GroundModelPart[] = []
      for (const root of next.object.children.slice(0, list.length)) root.traverse(o => {
        if ('geometry' in o && !(o instanceof Mesh)) expected.push(o as GroundModelPart)
      })
      const drawn = submitted(batches), visible = drawn.length
      for (const { material, matrix, vertices } of drawn) {
        const at = expected.findIndex(p => p.material === material
          && p.geometry.getAttribute('position').count === vertices
          && p.matrixWorld.elements.every((x, i) => Math.abs(x - matrix.elements[i]!) < 1e-4))
        expect(at).toBeGreaterThanOrEqual(0)
        expected.splice(at, 1)
      }
      expect(expected).toHaveLength(0)
      expect(visible).toBeGreaterThan(list.length * 2)
    }
    next.dispose()
  })

  it('未出場、離場與抵達的車不畫；暫停時切換圖層不會重複繪製', () => {
    const list = targets(), models = createGroundModels(list)
    models.update(list, camera.position)
    const count = () => submitted(prepare(models.object)).length
    const all = count()
    list[0]!.dormant = true; list[1]!.arrived = true; list[2]!.departed = true
    models.update(list, camera.position)
    expect(count()).toBe(all - 9)
    const truck = models.object.children[4]!
    truck.traverse(o => o.layers.set(31))
    expect(count()).toBe(all - 10)
    truck.traverse(o => o.layers.set(0))
    expect(count()).toBe(all - 9)
    list[0]!.dormant = false; list[1]!.arrived = false; list[2]!.departed = false
    models.update(list, camera.position)
    expect(count()).toBe(all)
    models.dispose()
  })

  it.each([undefined, 'winter'] as const)('有低模的砲：遠近切換時車身、砲塔、砲管一起換，砲口不動（塗裝 %s）', livery => {
    const gun = createGroundTarget(0, 'flakHeavy', 'red', 0, 0, 0)
    gun.guns = createGroundBattery()
    gun.guns[0]!.aim.set(1, 0.7, -1).normalize()
    const models = createGroundModels([gun], livery)
    const far = new Vector3(0, 0, 5000)
    /** 三個部位各自實際提交的頂點數，由小到大 */
    const drawn = (cam: Vector3): number[] => {
      models.update([gun], cam)
      return submitted(prepare(models.object)).map(o => o.vertices).sort((x, y) => x - y)
    }
    const at = new Vector3(), dir = new Vector3(), at2 = new Vector3(), dir2 = new Vector3()
    const near = drawn(camera.position.clone().set(0, 10, 50))
    models.muzzle(0, at, dir)
    const low = drawn(far)
    models.muzzle(0, at2, dir2)
    expect(near).toHaveLength(3)
    expect(low).toHaveLength(3)
    for (let i = 0; i < 3; i++) expect(low[i]!).toBeLessThan(near[i]!)
    expect(at2.distanceTo(at)).toBeLessThan(1e-6)
    expect(dir2.distanceTo(dir)).toBeLessThan(1e-6)
    // 打掉之後在遠處也是低模；拉近換回正式模型
    gun.alive = false
    expect(drawn(far)).toEqual(low)
    expect(drawn(new Vector3(0, 10, 50))).toEqual(near)
    models.dispose()
  })

  /** 切換時砲管不跳、槍焰還在管口：兩份模型的轉軸與砲口在同一個位置 */
  it('低模的轉軸與砲口和正式模型同一個位置', () => {
    for (const u of GROUND_UNITS) {
      if (!('glb' in GROUND_MODELS[u.id].model)) continue
      const low = groundLodGeometry(u)
      if (low === null) continue
      const a = groundGeometry(u).userData[GUN_TURRET_KEY] as GunTurretParts | undefined
      const b = low.userData[GUN_TURRET_KEY] as GunTurretParts | undefined
      expect(b === undefined).toBe(a === undefined)
      if (a === undefined || b === undefined) continue
      expect(b.traversePivot.distanceTo(a.traversePivot)).toBeLessThan(0.005)
      expect(b.elevatePivot.distanceTo(a.elevatePivot)).toBeLessThan(0.005)
      a.elevate.computeBoundingBox(); b.elevate.computeBoundingBox()
      expect(Math.abs(b.elevate.boundingBox!.min.z - a.elevate.boundingBox!.min.z)).toBeLessThan(0.02)
    }
  })

  it('釋放合批資源不會釋放共用 GLB；單台車也使用相同合批路徑', () => {
    const list = targets(), models = createGroundModels(list)
    const base = (models.object.children[0] as GroundModelPart).geometry
    const shared = vi.fn(); base.addEventListener('dispose', shared)
    const batches = prepare(models.object), freed = vi.fn()
    for (const b of batches) b.geometry.addEventListener('dispose', freed)
    models.dispose()
    expect(freed).toHaveBeenCalledTimes(batches.length)
    expect(shared).not.toHaveBeenCalled()
    base.removeEventListener('dispose', shared)
    const single = createGroundModels(list.slice(0, 1))
    expect(prepare(single.object).length).toBeGreaterThan(0)
    expect(single.object.children[0]).toBeInstanceOf(Group)
    single.dispose()
  })
})
