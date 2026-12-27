import { describe, expect, it } from 'vitest'
import { RIPPLE_SIZE, rippleData } from '../../src/render/oceanRipple'

describe('海面小波紋貼圖', () => {
  const data = rippleData(), n = RIPPLE_SIZE
  const at = (i: number, j: number, c: number): number => data[(j * n + i) * 4 + c]!

  /** 【接縫】跨過邊緣的那一步不能比圖內最大的一步還大，否則海面上每隔一張圖有一條線 */
  it('左右、上下接得起來', () => {
    for (let c = 0; c < 3; c++) {
      let inside = 0, edge = 0
      for (let a = 0; a < n; a++) {
        for (let b = 1; b < n; b++) {
          inside = Math.max(inside, Math.abs(at(b, a, c) - at(b - 1, a, c)), Math.abs(at(a, b, c) - at(a, b - 1, c)))
        }
        edge = Math.max(edge, Math.abs(at(0, a, c) - at(n - 1, a, c)), Math.abs(at(a, 0, c) - at(a, n - 1, c)))
      }
      expect(edge).toBeGreaterThan(0)
      expect(edge).toBeLessThanOrEqual(inside)
    }
  })

  /** 【平均是 0】偏掉的話整片海變亮或變暗，遠處 mipmap 平均之後也不會是平的 */
  it('坡度與高低平均都是 0', () => {
    for (let c = 0; c < 3; c++) {
      let sum = 0
      for (let i = 0; i < n * n; i++) sum += data[i * 4 + c]!
      expect(sum / (n * n)).toBeCloseTo(128, 0)
    }
  })
})
