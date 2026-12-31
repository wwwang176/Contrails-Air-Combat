import { describe, it, expect } from 'vitest'
import { Vector3 } from 'three'
import { segmentBox, NO_HIT } from '../../src/world/hit'
import { SHIP_CLASSES, type ShipClassId } from '../../src/world/ships'

/** 線段（艦體座標）碰得到這一級船嗎 */
const hits = (id: ShipClassId, a: readonly [number, number, number], b: readonly [number, number, number]): boolean =>
  SHIP_CLASSES[id].solids.some((s) => segmentBox(...a, ...b, s) !== NO_HIT)

describe('軍艦的碰撞盒', () => {
  /** 蓋住的話從上方來的子彈先被盒子吃掉，砲位永遠打不掉而且不報錯 */
  it('沒有砲位在盒裡面或正下方', () => {
    for (const cls of Object.values(SHIP_CLASSES)) for (const z of cls.zones) for (const b of cls.solids) {
      const p = new Vector3().copy(z.position).sub(b.center)
      const under = Math.abs(p.x) <= b.half.x && Math.abs(p.z) <= b.half.z && p.y < b.half.y
      expect(under, `${cls.id}/${z.id} 被 z ${b.center.z} 那一塊蓋住`).toBe(false)
    }
  })

  it('每一塊的尺寸都是正的，包圍球包得住', () => {
    for (const cls of Object.values(SHIP_CLASSES)) for (const b of cls.solids) {
      expect(Math.min(b.half.x, b.half.y, b.half.z), cls.id).toBeGreaterThan(0)
      const far = Math.hypot(Math.abs(b.center.x) + b.half.x, Math.abs(b.center.y) + b.half.y, Math.abs(b.center.z) + b.half.z)
      expect(cls.radius).toBeGreaterThanOrEqual(far)
    }
  })

  it('定深 1 m 的魚雷打得中船舯，從艦首旁邊經過的不算', () => {
    for (const [id, bow] of [['essex', -115], ['wichita', -82], ['fletcher', -51]] as const) {
      expect(hits(id, [-40, -1, 0], [40, -1, 0]), id).toBe(true)
      expect(hits(id, [-40, -1, bow], [40, -1, bow]), id).toBe(true)
      const side = SHIP_CLASSES[id].hull[0]!.half.x * 0.6
      expect(hits(id, [side, -1, -200], [side, -1, bow]), id).toBe(false)
    }
  })

  it('打得到艦橋與煙囪', () => {
    expect(hits('fletcher', [-40, 10, -22], [40, 10, -22])).toBe(true)
    expect(hits('fletcher', [-40, 13, -9], [40, 13, -9])).toBe(true)
    expect(hits('wichita', [-40, 18, -20], [40, 18, -20])).toBe(true)
    expect(hits('wichita', [-40, 18, 6], [40, 18, 6])).toBe(true)
  })
})
