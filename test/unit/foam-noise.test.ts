import { describe, expect, it } from 'vitest'
import { FOAM_NOISE_SIZE, foamNoiseData } from '../../src/render/foamNoise'

describe('泡沫雜訊圖', () => {
  const data = foamNoiseData(), n = FOAM_NOISE_SIZE

  /** 【分布】泡沫的門檻照 0…1 均勻分布定的，偏掉的話整片泡沫變多或變少 */
  it('0…255 均勻分布', () => {
    const bins = new Array<number>(8).fill(0)
    for (const v of data) bins[v >> 5]!++
    for (const b of bins) expect(b / data.length).toBeCloseTo(1 / 8, 1.8)
  })

  /** 【不相關】相鄰的格子有關聯的話會看出條紋 */
  it('相鄰的格子不相關', () => {
    for (const step of [1, n, n + 1, n - 1]) {
      let sum = 0
      for (let i = 0; i < data.length; i++) sum += (data[i]! - 127.5) * (data[(i + step) % data.length]! - 127.5)
      expect(Math.abs(sum / data.length / (256 * 256 / 12))).toBeLessThan(0.03)
    }
  })
})
