import { describe, expect, it } from 'vitest'
import { canopyGrainData, canopyGrainGlsl, createCanopyGrain } from '../../src/render/canopyGrain'

describe('烘進地面的林子的顆粒', () => {
  const { data, mean } = canopyGrainData()
  const n = Math.sqrt(data.length)

  it('有樹冠也有空隙，平均與內容一致 —— 平均錯的話整片林子變亮或變暗', () => {
    let sum = 0
    let gaps = 0
    for (const v of data) { sum += v; if (v === 0) gaps++ }
    expect(sum / data.length / 255).toBeCloseTo(mean, 6)
    expect(gaps / data.length).toBeGreaterThan(0.1)
    expect(gaps / data.length).toBeLessThan(0.6)
  })

  it('左右、上下拼接得起來：跨邊的落差不比裡面大', () => {
    const step = (a: (k: number) => number, b: (k: number) => number): number => {
      let s = 0
      for (let k = 0; k < n; k++) s += Math.abs(data[a(k)]! - data[b(k)]!)
      return s / n
    }
    const inner = step((k) => k * n + 100, (k) => k * n + 101)
    expect(step((k) => k * n + n - 1, (k) => k * n)).toBeLessThan(inner * 1.6)
    expect(step((k) => (n - 1) * n + k, (k) => k)).toBeLessThan(inner * 1.6)
  })

  it('著色器除的是同一個平均', () => {
    const g = createCanopyGrain(4)
    expect(g.mean).toBe(mean)
    expect(canopyGrainGlsl(g.mean)).toContain(`/ ${mean.toFixed(5)} - 1.0`)
    g.texture.dispose()
  })
})
