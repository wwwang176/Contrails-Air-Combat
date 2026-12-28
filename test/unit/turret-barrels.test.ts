import { describe, it, expect } from 'vitest'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { createTurretBarrels, type TurretBarrelSource } from '../../src/render/turretBarrels'
import { HE111 } from '../../src/specs/he111'
import { MAX_TURRETS } from '../../src/weapons/turret'
import { createTurretStates } from '../../src/world/turrets'

/**
 * 砲塔槍管的上傳閘。
 *
 * 【為什麼值得一條測試】舊的寫法每幀把用不到的槽全部重寫成零，再無條件
 * `needsUpdate` —— three 於是整條 40 KB 重傳（`updateRanges` 是空的，走全
 * 緩衝那個分支）。而戰鬥機對戰鬥機的一場仗裡**一格都用不到**。
 * 實測那一下 1.09 ms，三十秒的量測裡佔掉 3.7 秒。
 *
 * 【比 version 不是比 needsUpdate】`needsUpdate` 在 three 只有 setter，
 * 讀出來恆是 undefined。
 */
describe('砲塔槍管的實例上傳', () => {
  it('場上沒有砲塔時，update 不會標要上傳', () => {
    const b = createTurretBarrels(40)
    const before = b.object.instanceMatrix.version
    for (let k = 0; k < 30; k++) b.update([], [], [])
    expect(b.object.instanceMatrix.version).toBe(before)
    b.dispose()
  })

  it('座艙裡有細模型的那一座不畫，別座與別架照畫', () => {
    const b = createTurretBarrels(2)
    const source = (index: number): TurretBarrelSource => ({
      index, alive: true, aircraft: { spec: HE111 }, turretStates: createTurretStates(HE111, index),
    }) as unknown as TurretBarrelSource
    const pos = [new Vector3(), new Vector3()], quat = [new Quaternion(), new Quaternion()]
    const m = new Matrix4()
    const drawn = (combatant: number, turret: number): boolean => {
      b.object.getMatrixAt((combatant * MAX_TURRETS + turret) * 2, m)
      return m.determinant() > 0.5
    }
    b.conceal(1, 0)
    b.update([source(0), source(1)], pos, quat)
    expect([drawn(0, 0), drawn(1, 0), drawn(1, 1)]).toEqual([true, false, true])
    b.conceal(-1, 0)
    b.update([source(0), source(1)], pos, quat)
    expect(drawn(1, 0)).toBe(true)
    b.dispose()
  })

  it('容量還是照 40 架 × 8 座 × 2 管配', () => {
    const b = createTurretBarrels(40)
    expect(b.object.instanceMatrix.count).toBe(640)
    b.dispose()
  })
})
