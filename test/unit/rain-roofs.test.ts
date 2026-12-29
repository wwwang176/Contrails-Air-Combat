import { describe, expect, it } from 'vitest'
import { BoxGeometry, Vector3 } from 'three'
import { roofPoints } from '../../src/render/rainRoofs'

describe('雨淋得到的頂面', () => {
  it('疊在一起的只留最上面那一面，側面不算', () => {
    const r = roofPoints([
      { geometry: new BoxGeometry(4, 1, 2) },
      { geometry: new BoxGeometry(1, 1, 1), offset: new Vector3(1, 1, 0) },
    ], 0.1)
    expect(r.area).toBeCloseTo(8, 1)
    let high = 0
    for (let i = 0; i < r.points.length; i += 3) {
      const onTop = Math.abs(r.points[i]! - 1) < 0.5 && Math.abs(r.points[i + 2]!) < 0.5
      expect(r.points[i + 1]).toBeCloseTo(onTop ? 1.5 : 0.5, 5)
      if (onTop) high++
    }
    expect(high).toBe(100)
  })
  it('太陡的面不算', () => {
    const steep = new BoxGeometry(4, 4, 0.1).rotateX(0.35)
    expect(roofPoints([{ geometry: steep }], 0.05).area).toBeLessThan(0.6)
  })
})
