import { describe, expect, it } from 'vitest'
import { KNEE_DEFAULT, KNEE_GLSL, kneeCurve } from '../../src/render/toneCurve'

/** sRGB 編碼值 → 線性（three 的 `sRGBTransferEOTF`） */
function decode(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

describe('膝蓋曲線', () => {
  it('膝點以下恆等', () => {
    for (const x of [0, 0.01, 0.2, 0.5, 0.79, KNEE_DEFAULT]) expect(kneeCurve(x, KNEE_DEFAULT)).toBe(x)
  })

  it('膝點處連續、斜率 1', () => {
    const k = KNEE_DEFAULT
    const h = 1e-6
    expect(kneeCurve(k + h, k)).toBeCloseTo(k + h, 9)
    expect((kneeCurve(k + 2 * h, k) - kneeCurve(k + h, k)) / h).toBeCloseTo(1, 4)
  })

  it('單調遞增、永遠小於 1', () => {
    let prev = -1
    // 到 4 為止：再往上 e^{−(x − k)/(1 − k)} 逼近雙精度的分辨率，相鄰兩點會一樣
    for (let x = 0; x < 4; x += 0.05) {
      const y = kneeCurve(x, KNEE_DEFAULT)
      expect(y).toBeGreaterThan(prev)
      expect(y).toBeLessThan(1)
      prev = y
    }
  })

  /** SPEC 色調曲線一節的表 */
  it('現在的純白與爆炸頂面落在 SPEC 表上的值', () => {
    expect(kneeCurve(1, 0.8)).toBeCloseTo(0.926, 3)
    expect(kneeCurve(decode(1.15), 0.8)).toBeCloseTo(0.989, 3)
  })

  it('GLSL 版用同一條式子', () => {
    expect(KNEE_GLSL).toContain('vec3 hdrKnee(')
    expect(KNEE_GLSL).toContain('exp(')
  })
})
