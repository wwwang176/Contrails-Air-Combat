import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ShaderChunk } from 'three'
import { HDR_COLORSPACE_FRAGMENT, hdrFogPars, installHdrChunks } from '../../src/render/hdrChunks'
import { FACE_TABLE_FRAGMENT } from '../../src/render/oceanShaders'

const DECL = 'uniform vec3 fogColor;'

describe('畫面效果的 chunk 覆寫', () => {
  let colorspace = ''
  let fogPars = ''
  beforeEach(() => {
    colorspace = ShaderChunk.colorspace_fragment
    fogPars = ShaderChunk.fog_pars_fragment
  })
  afterEach(() => {
    ShaderChunk.colorspace_fragment = colorspace
    ShaderChunk.fog_pars_fragment = fogPars
  })

  it('色彩轉換固定編碼成 sRGB', () => {
    expect(HDR_COLORSPACE_FRAGMENT).toContain('gl_FragColor = sRGBTransferOETF( gl_FragColor );')
    expect(HDR_COLORSPACE_FRAGMENT).not.toContain('linearToOutputTexel')
  })

  /** 渲染目標拿到的是線性霧色（`UniformsUtils.getUnlitUniformColorSpace`），要在著色器裡編碼 */
  it('霧色宣告之後插入編碼，其餘原文不動', () => {
    const out = hdrFogPars(fogPars)
    const at = out.indexOf(DECL)
    const def = out.indexOf('#define fogColor')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(def).toBeGreaterThan(at)
    expect(out.slice(at, def)).toContain('sRGBTransferOETF( vec4( fogColor, 1.0 ) )')
    // 插入的東西拿掉後回到原文
    expect(out.replace(out.slice(at + DECL.length, out.indexOf('\n', def) + 1), '')).toBe(fogPars)
    // `heightFog.ts` 比對的那一行仍在
    expect(out).toContain('varying float vFogDepth;')
  })

  it('編碼函式在巨集之前，讀的是原本的 uniform', () => {
    const out = hdrFogPars(fogPars)
    expect(out.indexOf('vec3 hdrFogColor()')).toBeLessThan(out.indexOf('#define fogColor'))
  })

  it('找不到霧色宣告就丟', () => {
    expect(() => hdrFogPars('uniform float fogDensity;')).toThrow()
  })

  it('裝上兩個 chunk、fog_fragment 原文不動；重複呼叫只裝一次', () => {
    const fogFragment = ShaderChunk.fog_fragment
    installHdrChunks()
    installHdrChunks()
    expect(ShaderChunk.colorspace_fragment).toBe(HDR_COLORSPACE_FRAGMENT)
    expect(ShaderChunk.fog_pars_fragment).toBe(hdrFogPars(fogPars))
    expect(ShaderChunk.fog_fragment).toBe(fogFragment)
  })

  /** 覆寫會把畫進內部目標的著色器也改成 sRGB 編碼；那些著色器不能 include 它 */
  it('畫進內部目標的著色器不 include colorspace_fragment', async () => {
    expect(FACE_TABLE_FRAGMENT).not.toContain('colorspace_fragment')
    const { readFileSync } = await import('node:fs')
    const clip = readFileSync('src/render/fieldClipmap.ts', 'utf8')
    expect(clip).not.toContain('colorspace_fragment')
  })
})
