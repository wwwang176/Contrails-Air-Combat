import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { GroundCull } from '../../src/world/cull'
import { createGroundTarget, type GroundTarget } from '../../src/world/groundTargets'
import { World } from '../../src/world/World'
import { createHitResult, hitAircraft, partDamage, segmentBox, NO_HIT, type HitPart } from '../../src/world/hit'
import { airframePose } from '../../src/world/groundAirframe'
import { P51D } from '../../src/specs/p51d'
import { penetrationDamage } from '../../src/weapons/armour'
import { PROJECTILE_LIFETIME } from '../../src/world/Projectiles'

/** 決定性的偽亂數（mulberry32）：紅燈要能原樣再跑一次 */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const KINDS = ['usTank', 'flakLight', 'usFlakTrack', 'parkedP51'] as const

/** 最笨的寫法：照編號掃過全部目標，t 要更小才換。打掉的當場退出，後面的子彈穿過去 */
function reference(w: World): number[] {
  const hp = w.groundTargets.map((t) => t.hp)
  const alive = w.groundTargets.map((t) => t.alive)
  const p = w.projectiles, a = new Vector3(), b = new Vector3()
  const hit = createHitResult(), pos = new Vector3(), quat = new Quaternion()
  for (let i = 0; i < p.capacity; i++) {
    if (p.owner[i] === -1) continue
    let best = Infinity, who = -1
    let part: HitPart | null = null
    for (let k = 0; k < w.groundTargets.length; k++) {
      const t = w.groundTargets[k]!
      if (!alive[k] || (t.team === 'blue' ? 0 : 1) === p.team[i]) continue
      if (t.airframe !== null) {
        airframePose(t, pos, quat)
        a.set(p.sx[i]!, p.sy[i]!, p.sz[i]!)
        b.set(p.x[i]!, p.y[i]!, p.z[i]!)
        if (!hitAircraft(t.airframe.hitBoxes, pos, quat, a, b, hit) || hit.t >= best) continue
        best = hit.t
        who = k
        part = hit.part
        continue
      }
      const inv = t.orientation.clone().conjugate()
      a.set(p.sx[i]!, p.sy[i]!, p.sz[i]!).sub(t.position).applyQuaternion(inv)
      b.set(p.x[i]!, p.y[i]!, p.z[i]!).sub(t.position).applyQuaternion(inv)
      for (const box of t.unit.hull) {
        const at = segmentBox(a.x, a.y, a.z, b.x, b.y, b.z, box)
        if (at === NO_HIT || at >= best) continue
        best = at
        who = k
        part = null
      }
    }
    if (who < 0) continue
    const t = w.groundTargets[who]!
    hp[who]! -= part === null ? penetrationDamage(p.damage[i]!, p.caliber[i]!, t.armour) : partDamage(t.airframe!.protection, p.damage[i]!, part)
    if (hp[who]! <= 0) alive[who] = false
  }
  return hp
}

function shoot(w: World, r: () => number, shots: number): void {
  for (let k = 0; k < shots; k++) {
    const t = w.groundTargets[Math.floor(r() * w.groundTargets.length)]!.position
    const wide = r() < 0.7 ? 5 : 200
    const x = t.x + (r() - 0.5) * wide, y = t.y + r() * 3, z = t.z + (r() - 0.5) * wide
    const d = new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).setLength(1.85)
    // 口徑大一點，才打得穿、打得死
    const i = w.projectiles.spawn(
      x - d.x, y - d.y, z - d.z, 0, 0, 0, 40, -1000, k % 2, PROJECTILE_LIFETIME, 75,
    )
    w.projectiles.x[i] = x + d.x; w.projectiles.y[i] = y + d.y; w.projectiles.z[i] = z + d.z
  }
}

describe('子彈對地面目標的粗篩', () => {
  it('與逐台全掃的血量完全相同：擠在一起、會動、途中被打掉', () => {
    let hits = 0, kills = 0, planes = 0
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed), w = new World()
      const targets: GroundTarget[] = [], full = createGroundTarget(0, KINDS[3], 'blue', 0, 0, 0).hp
      for (let i = 0; i < 80; i++) {
        // 停放的飛機走部位盒那一條
        // 擠在 120 m 裡，盒子彼此重疊：同一發同時碰到兩台的情況才會出現
        targets.push(createGroundTarget(i, KINDS[i % 4]!, (i >> 2) % 2 === 0 ? 'blue' : 'red', (r() - 0.5) * 120, (r() - 0.5) * 120, r() * 6))
      }
      for (const t of targets) if (t.unit.id === KINDS[3]) t.airframe = P51D
      w.groundTargets.push(...targets)
      for (let round = 0; round < 6; round++) {
        shoot(w, r, 400)
        const before = targets.reduce((n, t) => n + t.hp, 0)
        const want = reference(w)
        w.resolveHits()
        expect(targets.map((t) => t.hp)).toEqual(want)
        if (targets.reduce((n, t) => n + t.hp, 0) < before) hits++
        for (const t of targets) t.position.x += (r() - 0.5) * 30
        w.projectiles.clear()
      }
      planes += targets.filter((t) => t.airframe !== null && t.hp < full).length
      kills += targets.filter((t) => !t.alive).length
    }
    // 【對照】都沒打到的話，上面那一條恆成立
    expect(planes).toBeGreaterThan(20)
    expect(hits).toBeGreaterThan(30)
    expect(kills).toBeGreaterThan(20)
  })

  it('目標移動、增減之後，順序仍是遞增、每一台恰好一次', () => {
    const r = rng(7), cull = new GroundCull()
    const make = (n: number) => Array.from({ length: n }, () => ({ position: { x: (r() - 0.5) * 1e4 }, radius: 2 + r() * 5 }))
    let targets = make(150)
    for (let round = 0; round < 40; round++) {
      if (round % 10 === 9) targets = make([150, 40, 220, 0][(round / 10) | 0]!)
      for (const t of targets) t.position.x += (r() - 0.5) * 50
      cull.refresh(targets)
      expect(cull.count).toBe(targets.length)
      const order = [...cull.order.subarray(0, cull.count)]
      expect([...order].sort((a, b) => a - b)).toEqual(targets.map((_, i) => i))
      order.forEach((k, i) => expect(cull.x[i]).toBe(targets[k]!.position.x))
      for (let i = 1; i < cull.count; i++) expect(cull.x[i]!).toBeGreaterThanOrEqual(cull.x[i - 1]!)
      expect(cull.rMax).toBe(targets.reduce((m, t) => Math.max(m, t.radius), 0))
    }
  })
})
