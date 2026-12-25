import { describe, expect, it } from 'vitest'
import { GLB_MODELS } from '../../src/render/geometry/buildAircraft'
import { packSeams } from '../../src/render/geometry/skinDetail'

describe('蒙皮的接縫', () => {
  it('攤成陣列的順序與各段的終點', () => {
    const { seams, end } = packSeams({
      frames: [2],
      plan: { panels: [[1, 0, 3, 0]], lines: [[1, 1, 3, 1], [1, 2, 3, 2]] },
      side: { panels: [], lines: [[0, 0, 5, 0]] },
    }, 0.5)
    expect(end.toArray()).toEqual([2, 4, 5, 6])
    // 機身的環：平面橫過機身、側面從上到下
    expect(seams[0]!.toArray()).toEqual([0, 2, 0.5, 2])
    expect(seams[4]!.x).toBe(2)
    expect(seams[4]!.y).toBeGreaterThan(seams[4]!.w)
    expect(seams[5]!.toArray()).toEqual([0, 0, 5, 0])
  })

  it('每個機種都放得進著色器的陣列，沒有長度是零的線', () => {
    for (const [id, m] of Object.entries(GLB_MODELS)) {
      if (m.skin === undefined) continue
      const { seams, end } = packSeams(m.skin.seams, m.skin.bodyHalf)
      for (const s of seams.slice(0, end.w)) expect(Math.hypot(s.z - s.x, s.w - s.y), id).toBeGreaterThan(0.01)
    }
  })
})
