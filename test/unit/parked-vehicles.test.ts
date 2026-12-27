import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { BatchedMesh, PerspectiveCamera } from 'three'
import { groundGeometry, groundLodGeometry, preloadGroundModels } from '../../src/render/geometry/ground'
import { GUN_TURRET_KEY, type GunTurretParts } from '../../src/render/geometry/ground/turret'
import { AIRCRAFT_LOD_DIST, AIRCRAFT_LOD_HYSTERESIS } from '../../src/render/geometry/buildAircraft'
import { createParkedVehicles } from '../../src/render/parkedVehicles'
import type { GroundModelPart } from '../../src/render/groundVehicleBatch'
import { GROUND_UNITS, type GroundUnitId } from '../../src/specs/ground'

beforeAll(async () => {
  await preloadGroundModels(async (url) => {
    const b = readFileSync('public' + url)
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  })
})

const unitOf = (id: GroundUnitId) => GROUND_UNITS.find((u) => u.id === id)!
function cameraAt(x: number): PerspectiveCamera {
  const c = new PerspectiveCamera()
  c.position.set(x, 0, 0)
  c.updateMatrixWorld()
  return c
}

describe('佈景裡停著的車', () => {
  it('各自照鏡頭的距離換高低模，不是整批一起換', () => {
    const near = 0, away = 1000
    const p = createParkedVehicles([
      { unit: 'usTruck', x: near, y: 0, z: 0, heading: 0 }, { unit: 'usTruck', x: away, y: 0, z: 0, heading: 0 },
    ])
    const [a, b] = p.object.children as GroundModelPart[]
    const hi = groundGeometry(unitOf('usTruck')), lo = groundLodGeometry(unitOf('usTruck'))
    expect(lo).not.toBeNull()
    p.update(cameraAt(near))
    expect(a!.geometry).toBe(hi)
    expect(b!.geometry).toBe(lo)
    p.update(cameraAt(away))
    expect(a!.geometry).toBe(lo)
    expect(b!.geometry).toBe(hi)
    // 遲滯：剛過門檻還不換
    p.update(cameraAt(near))
    p.update(cameraAt(AIRCRAFT_LOD_DIST + AIRCRAFT_LOD_HYSTERESIS / 2))
    expect(a!.geometry).toBe(hi)
    p.dispose()
  })

  it('有砲塔的車連砲塔、砲管一起畫、一起換，而且每一塊只畫一次', () => {
    const p = createParkedVehicles([{ unit: 'usFlakTrack', x: 0, y: 0, z: 0, heading: 1 }])
    const body = p.object.children[0] as GroundModelPart
    const traverse = body.children[0] as GroundModelPart, elevate = traverse.children[0] as GroundModelPart
    const low = groundLodGeometry(unitOf('usFlakTrack'))!.userData[GUN_TURRET_KEY] as GunTurretParts
    p.update(cameraAt(2000))
    expect(traverse.geometry).toBe(low.traverse)
    expect(elevate.geometry).toBe(low.elevate)
    const drawn = p.object.children.filter((o): o is BatchedMesh => o instanceof BatchedMesh)
    const vertices = drawn.reduce((n, m) => n + Array.from({ length: m.instanceCount }, (_, i) => i)
      .filter((i) => m.getVisibleAt(i)).reduce((a, i) => a + m.getGeometryRangeAt(m.getGeometryIdAt(i))!.vertexCount, 0), 0)
    expect(vertices).toBe([body, traverse, elevate].reduce((n, o) => n + o.geometry.getAttribute('position').count, 0))
    p.dispose()
  })
})
