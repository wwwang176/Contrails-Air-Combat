import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_ANTIALIAS, DEFAULT_POST_FX, DEFAULT_QUALITY, GRAPHICS_PRESETS,
  effectsRequested, presetAvailable, presetGraphics, presetOf, readPostFx, savePostFx, type Graphics,
} from '../../src/render/quality'
import { en } from '../../src/i18n/en'
import { zh } from '../../src/i18n/zh'

const ALL_ON = { bloom: true, reflection: true, speedBlur: true }
const ALL_OFF = { bloom: false, reflection: false, speedBlur: false }

describe('畫質預設', () => {
  it('五個預設由高到低，按鈕的字兩種語言都有', () => {
    expect(GRAPHICS_PRESETS.map((p) => p.name)).toEqual(['ultra', 'sharp', 'balanced', 'smooth', 'fast'])
    for (const p of GRAPHICS_PRESETS) {
      expect(zh[p.labelKey].length).toBeGreaterThan(0)
      expect(en[p.labelKey].length).toBeGreaterThan(0)
    }
  })

  it('沒設定過的各項正好是「平衡」', () => {
    const fresh: Graphics = { pixelRatio: DEFAULT_QUALITY, antialias: DEFAULT_ANTIALIAS, fx: { ...DEFAULT_POST_FX } }
    expect(presetOf(fresh, 2, true)).toBe('balanced')
  })

  it('流暢以下用 FXAA、極速再關光暈；反光每一檔都開', () => {
    const table = GRAPHICS_PRESETS.map((p) => [p.name, p.graphics.antialias, p.graphics.fx.bloom])
    expect(table).toEqual([
      ['ultra', 'msaa', true], ['sharp', 'msaa', true], ['balanced', 'msaa', true],
      ['smooth', 'fxaa', true], ['fast', 'fxaa', false],
    ])
    expect(GRAPHICS_PRESETS.every((p) => p.graphics.fx.reflection)).toBe(true)
  })

  it('每個預設套上去再認，認得回同一個', () => {
    for (const fx of [true, false]) {
      for (const p of GRAPHICS_PRESETS) expect(presetOf(presetGraphics(p.name, 2, fx), 2, fx)).toBe(p.name)
    }
  })

  it('改了一項：對得上別的預設就是那個，對不上就是自訂', () => {
    const g = presetGraphics('ultra', 2, true)
    expect(presetOf({ ...g, pixelRatio: 1 }, 2, true)).toBe('balanced')
    expect(presetOf({ ...g, antialias: 'none' }, 2, true)).toBe('custom')
    expect(presetOf({ ...g, antialias: 'fxaa' }, 2, true)).toBe('custom')
    expect(presetOf({ ...g, fx: { ...ALL_ON, speedBlur: false } }, 2, true)).toBe('custom')
  })

  it('裝置畫不了畫面效果時，三個細項不影響認哪個預設', () => {
    const g = presetGraphics('sharp', 2, true)
    expect(presetOf({ ...g, fx: ALL_OFF }, 2, false)).toBe('sharp')
    expect(presetOf({ ...g, fx: ALL_OFF }, 2, true)).toBe('custom')
  })

  it('裝置畫不了畫面效果時，預設的 FXAA 套成關；FXAA 與關認成同一個預設', () => {
    expect(presetGraphics('smooth', 2, false).antialias).toBe('none')
    expect(presetGraphics('smooth', 2, true).antialias).toBe('fxaa')
    const g = presetGraphics('fast', 2, true)
    expect(g.antialias).toBe('fxaa')
    expect(presetOf(g, 2, false)).toBe('fast')
    expect(presetOf({ ...g, antialias: 'none' }, 2, false)).toBe('fast')
    expect(presetOf({ ...g, antialias: 'none' }, 2, true)).toBe('custom')
  })

  it('套預設回傳新物件，改它不影響下一次', () => {
    const a = presetGraphics('ultra', 2, true)
    a.fx.bloom = false
    expect(presetGraphics('ultra', 2, true).fx.bloom).toBe(true)
  })

  it('螢幕畫不到的解析度夾到畫得到的最高檔；夾完一樣的預設灰掉高的那個', () => {
    expect(presetGraphics('ultra', 1, true).pixelRatio).toBe(1)
    expect(presetGraphics('ultra', 1.25, true).pixelRatio).toBe(1.5)
    expect(presetAvailable('ultra', 1, true)).toBe(false)
    expect(presetAvailable('sharp', 1, true)).toBe(false)
    expect(presetAvailable('balanced', 1, true)).toBe(true)
    expect(presetAvailable('ultra', 2, true)).toBe(true)
    expect(presetAvailable('fast', 1, true)).toBe(true)
    expect(presetOf(presetGraphics('ultra', 1, true), 1, true)).toBe('balanced')
  })
})

describe('畫面效果開不開', () => {
  it('一律開；只有網址帶 effects=0 才關', () => {
    expect(effectsRequested('')).toBe(true)
    expect(effectsRequested('?foo=1')).toBe(true)
    expect(effectsRequested('?effects=1')).toBe(true)
    expect(effectsRequested('?effects=0')).toBe(false)
    expect(effectsRequested('?a=b&effects=0')).toBe(false)
  })
})

describe('畫面效果三個細項的存檔', () => {
  const store = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  const saved = g['localStorage']
  afterEach(() => {
    store.clear()
    g['localStorage'] = saved
  })
  const useStore = () => {
    g['localStorage'] = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
    }
  }

  it('沒存過全開；存了照讀；壞值回預設', () => {
    useStore()
    expect(readPostFx()).toEqual(DEFAULT_POST_FX)
    expect(DEFAULT_POST_FX).toEqual(ALL_ON)
    savePostFx({ bloom: false, reflection: true, speedBlur: false })
    expect(readPostFx()).toEqual({ bloom: false, reflection: true, speedBlur: false })
    store.set('gfx.bloom', 'x')
    expect(readPostFx().bloom).toBe(DEFAULT_POST_FX.bloom)
  })

  it('localStorage 會拋時回到預設、存檔不拋', () => {
    g['localStorage'] = {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
    }
    expect(readPostFx()).toEqual(DEFAULT_POST_FX)
    expect(() => savePostFx(ALL_ON)).not.toThrow()
  })
})
