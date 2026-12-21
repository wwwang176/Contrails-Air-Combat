import { afterEach, describe, expect, it } from 'vitest'
import {
  GLOW_DEFAULTS, GLOW_GAIN, glowGainFragment, injectGlowGain, registerFakeGlow, syncGlowGains,
} from '../../src/render/glowGain'

const values = (): number[] => Object.values(GLOW_GAIN).map((u) => u.value)

afterEach(() => syncGlowGains(false))

describe('glowGain', () => {
  it('建立時每一類都是 1', () => {
    expect(values().every((v) => v === 1)).toBe(true)
  })

  it('關的時候全部回到 1', () => {
    syncGlowGains(true)
    syncGlowGains(false)
    expect(values().every((v) => v === 1)).toBe(true)
  })

  it('開的時候寫入線性增益換算成編碼值的倍率', () => {
    syncGlowGains(true)
    for (const k of Object.keys(GLOW_GAIN) as (keyof typeof GLOW_GAIN)[]) {
      expect(GLOW_GAIN[k].value).toBeCloseTo(GLOW_DEFAULTS[k] ** (1 / 2.4), 6)
    }
  })

  it('接在 main 的最後一個 } 之前，排在其他補丁之後；uniform 是共用的那一個物件', () => {
    const shader = {
      uniforms: {} as Record<string, unknown>,
      fragmentShader: 'uniform vec3 diffuse;\nvoid main() {\n  #include <dithering_fragment>\n  gl_FragColor.rgb *= 0.5;\n}\n',
    }
    injectGlowGain(shader, 'fire')
    const src = shader.fragmentShader
    const decl = src.indexOf('uniform float uGlowFire;')
    const main = src.indexOf('void main()')
    const facet = src.indexOf('gl_FragColor.rgb *= 0.5;')
    const gain = src.indexOf('1.0 + ( uGlowFire - 1.0 )')
    expect(decl).toBeGreaterThanOrEqual(0)
    expect(decl).toBeLessThan(main)
    expect(gain).toBeGreaterThan(facet)
    expect(src.lastIndexOf('}')).toBeGreaterThan(gain)
    expect(src.trimEnd().endsWith('}')).toBe(true)
    expect(shader.uniforms['uGlowFire']).toBe(GLOW_GAIN.fire)
  })

  it('找不到 main 就丟', () => {
    expect(() => injectGlowGain({ uniforms: {}, fragmentShader: 'float x;' }, 'spark')).toThrow()
  })

  it('假光暈：光暈開著時不畫，關掉時照畫；登記時就套目前的狀態', () => {
    const before = { visible: true }
    syncGlowGains(false)
    registerFakeGlow(before)
    expect(before.visible).toBe(true)
    syncGlowGains(true)
    expect(before.visible).toBe(false)
    const late = { visible: true }
    registerFakeGlow(late)
    expect(late.visible).toBe(false)
    syncGlowGains(false)
    expect(before.visible).toBe(true)
    expect(late.visible).toBe(true)
  })

  it('片段寫成 1 + (g − 1) × t：g 為 1 時乘數恰好是 1', () => {
    const f = glowGainFragment('uGlowFire')
    expect(f).toContain('1.0 + ( uGlowFire - 1.0 ) *')
    expect(f).not.toContain('mix(')
  })
})
