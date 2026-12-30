import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_ANTIALIAS, DEFAULT_POST_FX, DEFAULT_QUALITY, GRAPHICS_PRESETS, MOTION_BLUR_LEVELS, SOLID_SMOKE_LEVELS,
  effectsRequested, presetAvailable, presetGraphics, presetOf, readPostFx, saveAntialias, savePostFx, saveQuality, type Graphics,
} from '../../src/render/quality'
import { en } from '../../src/i18n/en'
import { zh } from '../../src/i18n/zh'

const ALL_ON = { bloom: true, reflection: true, motionBlur: 'full', solidSmoke: 'high' } as const
const ALL_OFF = { bloom: false, reflection: false, motionBlur: 'off', solidSmoke: 'off' } as const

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

  it('動態模糊：清晰以上完整、平衡與流暢只留物體、極速關', () => {
    expect(GRAPHICS_PRESETS.map((p) => [p.name, p.graphics.fx.motionBlur])).toEqual([
      ['ultra', 'full'], ['sharp', 'full'], ['balanced', 'objects'], ['smooth', 'objects'], ['fast', 'off'],
    ])
  })

  it('立體煙火：清晰以上高、平衡中、流暢低、極速關；只差一檔也認得出來', () => {
    expect(GRAPHICS_PRESETS.map((p) => p.graphics.fx.solidSmoke)).toEqual(['high', 'high', 'medium', 'low', 'off'])
    const g = presetGraphics('balanced', 2, true)
    expect(presetOf({ ...g, fx: { ...g.fx, solidSmoke: 'high' } }, 2, true)).toBe('custom')
  })

  it('只差動態模糊一檔也認得出來', () => {
    const g = presetGraphics('smooth', 2, true)
    expect(presetOf({ ...g, fx: { ...g.fx, motionBlur: 'full' } }, 2, true)).toBe('custom')
    expect(presetOf({ ...g, fx: { ...g.fx, motionBlur: 'full' } }, 2, false)).toBe('smooth')
  })

  it('每個預設套上去再認，認得回同一個', () => {
    for (const fx of [true, false]) {
      for (const p of GRAPHICS_PRESETS) expect(presetOf(presetGraphics(p.name, 2, fx), 2, fx)).toBe(p.name)
    }
  })

  it('改了一項：對得上別的預設就是那個，對不上就是自訂', () => {
    const g = presetGraphics('ultra', 2, true)
    expect(presetOf({ ...g, pixelRatio: 1.5 }, 2, true)).toBe('sharp')
    expect(presetOf({ ...g, antialias: 'none' }, 2, true)).toBe('custom')
    expect(presetOf({ ...g, antialias: 'fxaa' }, 2, true)).toBe('custom')
    expect(presetOf({ ...g, fx: { ...ALL_ON, reflection: false } }, 2, true)).toBe('custom')
  })

  it('裝置畫不了畫面效果時，細項不影響認哪個預設', () => {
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
    // 1 倍的螢幕上極致與清晰夾完一樣（解析度中、動態模糊完整），清晰與平衡差在動態模糊
    expect(presetAvailable('ultra', 1, true)).toBe(false)
    expect(presetAvailable('sharp', 1, true)).toBe(true)
    expect(presetAvailable('balanced', 1, true)).toBe(true)
    expect(presetAvailable('ultra', 2, true)).toBe(true)
    expect(presetAvailable('fast', 1, true)).toBe(true)
    expect(presetOf(presetGraphics('ultra', 1, true), 1, true)).toBe('sharp')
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

describe('畫面效果細項的存檔', () => {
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

  it('沒存過照預設；存了照讀；壞值回預設', () => {
    useStore()
    expect(readPostFx()).toEqual(DEFAULT_POST_FX)
    expect(DEFAULT_POST_FX).toEqual({ ...ALL_ON, motionBlur: 'objects', solidSmoke: 'medium' })
    savePostFx({ bloom: false, reflection: true, motionBlur: 'objects', solidSmoke: 'off' })
    expect(readPostFx()).toEqual({ bloom: false, reflection: true, motionBlur: 'objects', solidSmoke: 'off' })
    store.set('gfx.bloom', 'x')
    expect(readPostFx().bloom).toBe(DEFAULT_POST_FX.bloom)
  })

  it('動態模糊三檔各自存得回來；壞值回預設', () => {
    useStore()
    for (const lv of MOTION_BLUR_LEVELS) {
      savePostFx({ ...ALL_ON, motionBlur: lv.value })
      expect(readPostFx().motionBlur).toBe(lv.value)
    }
    expect(MOTION_BLUR_LEVELS.map((lv) => lv.value)).toEqual(['full', 'objects', 'off'])
    store.set('gfx.motionBlur', 'speed')
    expect(readPostFx().motionBlur).toBe(DEFAULT_POST_FX.motionBlur)
    for (const lv of MOTION_BLUR_LEVELS) {
      expect(zh[lv.labelKey].length).toBeGreaterThan(0)
      expect(en[lv.labelKey].length).toBeGreaterThan(0)
    }
  })

  it('立體煙火各檔存得回來；沒存過檔次照其餘各項所屬的預設，關著的照關', () => {
    useStore()
    for (const lv of SOLID_SMOKE_LEVELS) {
      savePostFx({ ...ALL_ON, solidSmoke: lv.value })
      expect(readPostFx().solidSmoke).toBe(lv.value)
    }
    for (const p of GRAPHICS_PRESETS) {
      const mine = presetGraphics(p.name, 1, true)
      saveQuality(mine.pixelRatio); saveAntialias(mine.antialias); savePostFx(mine.fx)
      store.delete('gfx.solidSmoke')
      expect(readPostFx().solidSmoke).toBe(mine.fx.solidSmoke)
      store.set('gfx.solidSmoke', '1')
      expect(readPostFx().solidSmoke).toBe(p.name === 'fast' ? 'medium' : mine.fx.solidSmoke)
      store.set('gfx.solidSmoke', '0')
      expect(readPostFx().solidSmoke).toBe('off')
    }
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
