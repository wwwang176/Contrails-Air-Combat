import { beforeAll, describe, expect, it } from 'vitest'
import { Group, Quaternion, Vector3, type BufferAttribute } from 'three'
import { collectSkin, createBulletHoles, HOLES_PER_PLANE, type BulletHoles } from '../../src/render/bulletHoles'
import { buildAircraft } from '../../src/render/geometry/buildAircraft'
import { P51D } from '../../src/specs/p51d'
import { COCKPITS } from '../../src/render/cockpit/planes'
import type { Combatant } from '../../src/world/combatant'
import { loadGlbTemplatesForNode } from '../fixtures/glb'

beforeAll(async () => { await loadGlbTemplatesForNode() })

const EYE = new Vector3()

/** 一架擺在 (1000, 2000, 3000)、轉過的 P-51D */
function setup(): { holes: BulletHoles; scene: Group; group: Group; shoot: (from: Vector3, at: Vector3, caliber?: number) => void } {
  const scene = new Group(), { group } = buildAircraft(P51D)
  scene.add(group)
  const position = new Vector3(1000, 2000, 3000), orientation = new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 1.1)
  group.position.copy(position)
  const victim = { aircraft: { spec: P51D, state: { position, orientation } } } as unknown as Combatant
  const holes = createBulletHoles(() => group)
  return {
    holes, scene, group,
    shoot(from, at, caliber = 12.7) {
      const back = from.clone().sub(at).normalize().applyQuaternion(orientation)
      const p = at.clone().applyQuaternion(orientation).add(position)
      holes.hit(victim, p.x, p.y, p.z, back.x, back.y, back.z, caliber)
      holes.update(EYE, 1)
    },
  }
}

describe('飛機蒙皮上的彈孔', () => {
  it('貼在真正的蒙皮上、朝著來彈那一面，不在碰撞盒的面上', () => {
    const { holes, group, shoot } = setup()
    // 命中點故意放在機翼上方半公尺
    shoot(new Vector3(2.5, 30, 0), new Vector3(2.5, 0.5, 0))
    const g = holes.geometryOf(group)!
    const p = g.getAttribute('position') as BufferAttribute, n = g.getAttribute('normal') as BufferAttribute
    const skin = collectSkin(group)
    let off = Infinity
    const mid = new Vector3().fromBufferAttribute(p, 24)
    for (let i = 0; i < skin.count; i++) {
      const o = i * 9, t = skin.tri
      const a = new Vector3(t[o], t[o + 1], t[o + 2])
      const f = new Vector3(t[o + 3], t[o + 4], t[o + 5]).cross(new Vector3(t[o + 6], t[o + 7], t[o + 8])).normalize()
      if (a.distanceTo(mid) < 4) off = Math.min(off, Math.abs(f.dot(mid.clone().sub(a))))
    }
    expect(off).toBeLessThan(0.01)
    expect(mid.y).toBeLessThan(0.3)
    expect(n.getY(24)).toBeGreaterThan(0.8)
  })

  it('沒碰到機身的不留洞', () => {
    const { holes, shoot } = setup()
    shoot(new Vector3(20, 30, 0), new Vector3(20, 0, 0))
    expect(holes.count).toBe(0)
  })

  it('正後方來的子彈先擦到機尾的碰撞盒，洞還是留在前面的座艙罩上', () => {
    // 這條路線在機尾的碰撞盒上是座艙後方 5.4 m
    const { holes, group, shoot } = setup(), [x, y, z] = COCKPITS[P51D.id]!.eye
    shoot(new Vector3(x + 0.1, y, z + 30), new Vector3(x + 0.1, y, z + 5.4))
    expect(holes.glassOf(group)?.count).toBe(1)
  })

  it('載入時的空跑不留洞，也不動到那一架的模型', () => {
    const { holes, group, shoot } = setup()
    const kids = group.children.length
    holes.prepare(P51D.id, group)
    expect(holes.count).toBe(0)
    expect(group.children.length).toBe(kids)
    shoot(new Vector3(2.5, 30, 0), new Vector3(2.5, 0.5, 0))
    expect(holes.count).toBe(1)
  })

  it('一架有上限，滿了換掉最舊的', () => {
    const { holes, shoot } = setup()
    for (let i = 0; i < HOLES_PER_PLANE + 5; i++) shoot(new Vector3(2 + i * 0.02, 30, 0), new Vector3(2 + i * 0.02, 0.5, 0))
    expect(holes.count).toBe(HOLES_PER_PLANE)
  })

  it('模型離開場景就收回；換一場全部清掉', () => {
    const { holes, scene, group, shoot } = setup()
    shoot(new Vector3(2.5, 30, 0), new Vector3(2.5, 0.5, 0))
    expect(holes.count).toBe(1)
    scene.remove(group)
    holes.update(EYE, 1)
    expect(holes.count).toBe(0)
    scene.add(group)
    shoot(new Vector3(2.5, 30, 0), new Vector3(2.5, 0.5, 0))
    holes.reset()
    expect(holes.geometryOf(group)).toBeNull()
    expect(holes.count).toBe(0)
  })
})
