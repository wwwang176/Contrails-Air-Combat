import { describe, expect, it } from 'vitest'
import { halfToFloat, hdrPeakStats } from '../../src/render/hdrProbe'

describe('halfToFloat', () => {
  it('解出常見的值', () => {
    expect(halfToFloat(0x0000)).toBe(0)
    expect(halfToFloat(0x3c00)).toBe(1)
    expect(halfToFloat(0x4000)).toBe(2)
    expect(halfToFloat(0x3800)).toBe(0.5)
    expect(halfToFloat(0xc000)).toBe(-2)
    expect(halfToFloat(0x7bff)).toBe(65504)
    // 次正規數：最小的那一個是 2^-24
    expect(halfToFloat(0x0001)).toBeCloseTo(2 ** -24, 30)
    expect(halfToFloat(0x7c00)).toBe(Infinity)
  })
})

/** 一個像素 sRGB 編碼值 → half。只用在測試，取精確可表示的值 */
const H: Record<number, number> = { 0: 0x0000, 0.5: 0x3800, 1: 0x3c00, 2: 0x4000 }

describe('hdrPeakStats', () => {
  it('依線性亮度分級，最大值取解碼後的線性值', () => {
    // 三個像素：黑、白（sRGB 1 = 線性 1）、sRGB 2 的白（線性約 5.27）
    const data = new Uint16Array([
      H[0]!, H[0]!, H[0]!, H[1]!,
      H[1]!, H[1]!, H[1]!, H[1]!,
      H[2]!, H[2]!, H[2]!, H[1]!,
    ])
    const s = hdrPeakStats(data, [1, 2, 4])
    expect(s.pixels).toBe(3)
    expect(s.maxLuminance).toBeCloseTo(((2 + 0.055) / 1.055) ** 2.4, 3)
    // 門檻是「大於」：白剛好 1，不算在 >1 裡
    expect(s.over).toEqual([1, 1, 1])
  })

  it('亮度用 Rec.709 權重：純紅 sRGB 2 的亮度不到 2', () => {
    const data = new Uint16Array([H[2]!, H[0]!, H[0]!, H[1]!])
    const s = hdrPeakStats(data, [1, 2])
    expect(s.maxLuminance).toBeCloseTo(0.2126 * ((2 + 0.055) / 1.055) ** 2.4, 2)
    expect(s.over).toEqual([1, 0])
    expect(s.maxChannel).toBeCloseTo(((2 + 0.055) / 1.055) ** 2.4, 3)
  })

  it('透明度低於 1 的像素算成有記號（光暈的小光暈那一份），1 與 1 以上不算', () => {
    const data = new Uint16Array([
      H[1]!, H[1]!, H[1]!, H[0]!,
      H[1]!, H[1]!, H[1]!, H[0.5]!,
      H[1]!, H[1]!, H[1]!, H[1]!,
      H[1]!, H[1]!, H[1]!, H[2]!,
      // 半精度裡 1 底下最近的值（1 − 2^-11）是 MSAA 解析的進位誤差，不算記號
      H[1]!, H[1]!, H[1]!, 0x3bff,
    ])
    expect(hdrPeakStats(data, [1]).marked).toBe(2)
  })
})
