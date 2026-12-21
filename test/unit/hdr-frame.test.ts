import { describe, expect, it } from 'vitest'
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js'
import { HDR_CURVES, HDR_DEFAULTS, fxaaFunctions, hdrOutputFragment, pickSamples } from '../../src/render/hdrFrame'

describe('半浮點畫面的取樣數', () => {
  it('取不超過想要的最大支援值', () => {
    expect(pickSamples([16, 8, 4, 2], 4)).toBe(4)
    expect(pickSamples([8, 2], 4)).toBe(2)
    expect(pickSamples([16, 8], 4)).toBe(0)
    expect(pickSamples([], 4)).toBe(0)
    expect(pickSamples([4, 2], 0)).toBe(0)
  })
})

describe('輸出趟的片段著色器', () => {
  it('FXAA 拿掉自己的 main 與宣告，ApplyFXAA 留著', () => {
    const body = fxaaFunctions(FXAAShader.fragmentShader)
    expect(body).toContain('vec4 ApplyFXAA(')
    expect(body).not.toMatch(/void\s+main\s*\(/)
    expect(body).not.toContain('uniform sampler2D tDiffuse;')
    expect(body).not.toContain('uniform vec2 resolution;')
    expect(body).not.toContain('varying vec2 vUv;')
  })

  it('FXAA 的原文改了就丟', () => {
    expect(() => fxaaFunctions('void main() {}')).toThrow()
  })

  /** 它自己做 sRGB 編碼；include three 的轉換會因 `hdrChunks` 的覆寫再編一次 */
  it('不 include colorspace_fragment，自己解碼再編碼', () => {
    for (const fxaa of [false, true]) {
      const src = hdrOutputFragment(fxaa)
      expect(src).not.toContain('colorspace_fragment')
      expect(src).toContain('sRGBTransferEOTF')
      expect(src).toContain('sRGBTransferOETF')
      expect(src).toContain('hdrKnee(')
      expect(src.includes('ApplyFXAA(')).toBe(fxaa)
    }
  })

  it('每條曲線都有對應的分支', () => {
    const src = hdrOutputFragment(false)
    for (const c of HDR_CURVES) expect(src).toContain(`HDR_CURVE == ${c.id}`)
  })

  /** 光暈是光：解碼成線性之後、曝光與曲線之前加。HDR_BLOOM 為 0 時那一段不編進去 */
  it('光暈在 HDR_BLOOM 分支裡、加在解碼之後曝光之前', () => {
    for (const fxaa of [false, true]) {
      const src = hdrOutputFragment(fxaa)
      const decode = src.indexOf('sRGBTransferEOTF( vec4( encoded.rgb')
      const branch = src.indexOf('#if HDR_BLOOM')
      const add = src.indexOf('texture2D( tBloom, vUv )')
      const exposure = src.indexOf('c *= uExposure')
      const curve = src.indexOf('#if HDR_CURVE')
      expect(decode).toBeGreaterThan(0)
      expect(branch).toBeGreaterThan(decode)
      expect(add).toBeGreaterThan(branch)
      expect(exposure).toBeGreaterThan(add)
      expect(curve).toBeGreaterThan(exposure)
    }
  })
})

describe('預設值', () => {
  it('光暈預設開，門檻在受光面最亮的 1.5 之上', () => {
    expect(HDR_DEFAULTS.bloom).toBe(true)
    expect(HDR_DEFAULTS.bloomThreshold).toBeGreaterThan(1.5)
    expect(HDR_DEFAULTS.bloomCap).toBeGreaterThan(HDR_DEFAULTS.bloomThreshold)
  })
})
