import { describe, expect, it } from 'vitest'
import { GLB_MODELS } from '../../src/render/geometry/buildAircraft'
import { packSeams } from '../../src/render/geometry/skinDetail'

describe('蒙皮的接縫', () => {
  it('攤成陣列的順序與各段的終點', () => {
    const { seams, lengths, end } = packSeams({
      frames: [2],
      plan: { panels: [[1, 0, 3, 0]], lines: [[1, 1, 3, 1], [1, 2, 3, 2]] },
      side: { panels: [], lines: [[0, 0, 5, 0]] },
    }, 0.5)
    expect(end.toArray()).toEqual([2, 4, 5, 6])
    // 機身的環：平面橫過機身、側面從上到下
    expect(seams[0]!.toArray()).toEqual([0, 2, 1, 0])
    expect(lengths[0]!.x).toBe(0.5)
    expect(seams[4]!.x).toBe(2)
    expect(seams[4]!.w).toBe(-1)
    expect(seams[5]!.toArray()).toEqual([0, 0, 1, 0])
    // 同一個環在兩個視圖用同一個鍵，深淺才接得起來
    expect(lengths[4]!.y).toBe(lengths[0]!.y)
  })

  it('每個機種都放得進著色器的陣列，沒有長度是零的線', () => {
    for (const [id, m] of Object.entries(GLB_MODELS)) {
      if (m.skin === undefined) continue
      const { lengths, end } = packSeams(m.skin.seams, m.skin.bodyHalf)
      for (const l of lengths.slice(0, end.w)) expect(l.x, id).toBeGreaterThan(0.01)
    }
  })
})
