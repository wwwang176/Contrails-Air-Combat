import { describe, expect, it } from 'vitest'
import { bloomMipSizes } from '../../src/render/bloom'

describe('bloomMipSizes', () => {
  it('第一級是畫面的一半（無條件進位），之後逐級減半', () => {
    expect(bloomMipSizes(2560, 1440, 6)).toEqual([
      [1280, 720], [640, 360], [320, 180], [160, 90], [80, 45], [40, 23],
    ])
  })

  it('奇數長寬進位，不會少掉最後一列', () => {
    expect(bloomMipSizes(1707, 961, 2)).toEqual([[854, 481], [427, 241]])
  })

  it('最小是 1 × 1', () => {
    expect(bloomMipSizes(3, 2, 4)).toEqual([[2, 1], [1, 1], [1, 1], [1, 1]])
  })
})
