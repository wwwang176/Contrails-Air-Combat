import { describe, expect, it } from 'vitest'
import { createHeightField } from '../../src/world/heightfield'
import { beachTop, rockiness, shoreSlopes, type BeachSpec } from '../../src/render/shoreProfile'

const SPEC: BeachSpec = { gentle: 0.1, steep: 0.4, long: 100, short: 8, maxTop: 9 }

describe('岸邊的長短與岩石', () => {
  it('越陡沙灘的水平長度越短，頂不超過上限', () => {
    let last = Infinity
    for (let s = 0.1; s <= 0.4; s += 0.02) {
      const top = beachTop(s, SPEC)
      expect(top).toBeLessThanOrEqual(SPEC.maxTop)
      expect(top / s).toBeLessThan(last)
      last = top / s
    }
  })

  it('緩的岸沒有岩石，陡的岸全是', () => {
    expect(rockiness(0.1)).toBe(0)
    expect(rockiness(0.5)).toBe(1)
  })

  /** 西半邊緩、東半邊陡：遠離交界要量得準，交界上要慢慢過渡 */
  it('坡度量得準，而且沿著海岸平滑過渡', () => {
    const n = 101, cell = 40, mid = (n - 1) / 2
    const f = createHeightField(n, cell)
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) f.data[r * n + c] = (r - mid) * cell * (c < mid ? 0.05 : 0.2)
    const s = shoreSlopes(f), at = (c: number): number => s[mid * n + c]!
    expect(at(20)).toBeCloseTo(0.05, 2)
    expect(at(80)).toBeCloseTo(0.2, 2)
    let step = 0
    for (let c = 21; c <= 80; c++) step = Math.max(step, at(c) - at(c - 1))
    expect(step).toBeGreaterThan(0)
    expect(step).toBeLessThan(0.15 / 5)
  })
})
