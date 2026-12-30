import { describe, expect, it } from 'vitest'
import { BOUND, boundsOf } from '../../src/render/smokeVolumeData'

describe('立體煙的範圍', () => {
  // 8 格方盒、4 格時間排成 2 欄
  const V = 8, meta = { frames: 4, columns: 2, density: V, light: 4, radius: [1, 1, 1, 1] }
  const at = (f: number, x: number, y: number, z: number): number => ((z * V * 2 + Math.floor(f / 2) * V + y) * V * 2 + (f % 2) * V + x) * 2

  it('每一格時間各自框緊，火與煙都算，不會跨到別格', () => {
    const data = new Uint8Array(V * V * 2 * V * 2 * 2)
    data[at(1, 2, 3, 4)] = 200
    data[at(1, 5, 3, 6) + 1] = 90
    data[at(2, 0, 7, 0)] = 200
    const b = boundsOf(data, meta)
    expect([...b.slice(BOUND, BOUND + 6)]).toEqual([2 / 8 - 0.5, 3 / 8, 4 / 8 - 0.5, 6 / 8 - 0.5, 4 / 8, 7 / 8 - 0.5])
    expect([...b.slice(2 * BOUND, 2 * BOUND + 6)]).toEqual([-0.5, 7 / 8, -0.5, 1 / 8 - 0.5, 1, 1 / 8 - 0.5])
    // 兩格煙離中心一樣遠，球要包得住整格
    expect(b[BOUND + 6]).toBeGreaterThanOrEqual(Math.hypot(2, 0.5, 1.5) / 8)
    expect(b[BOUND + 6]).toBeLessThan(0.45)
    expect(b[0]).toBeGreaterThan(b[3]!)
  })
})
