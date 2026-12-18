import { describe, expect, it } from 'vitest'
import { PREFILTER_FRAGMENT, bloomMipSizes } from '../../src/render/bloom'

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

describe('預濾', () => {
  it('每個原始像素先各自判門檻再混合：不用硬體插值讀來源', () => {
    // 硬體插值先把細亮線和旁邊的暗像素平均，1 像素寬的曳光彈就掉到門檻下
    expect(PREFILTER_FRAGMENT).not.toMatch(/texture2D\(\s*tSource/)
    expect(PREFILTER_FRAGMENT).toMatch(/pick\(\s*texelFetch\(\s*tSource/)
  })
})
