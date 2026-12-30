import { afterEach, describe, expect, it, vi } from 'vitest'
import { readHud, saveHud } from '../../src/hud/hudPreferences'

describe('HUD 開關的存檔', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('沒設定過是開；關與開都讀得回來', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) },
    })
    expect(readHud()).toBe(true)
    saveHud(false)
    expect(readHud()).toBe(false)
    saveHud(true)
    expect(readHud()).toBe(true)
  })

  it('localStorage 會拋時照預設開、存檔不拋', () => {
    const blocked = () => { throw new Error('blocked') }
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
    expect(readHud()).toBe(true)
    expect(() => saveHud(false)).not.toThrow()
  })
})
