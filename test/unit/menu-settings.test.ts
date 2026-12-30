import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMenuSettings } from '../../src/ui/menuSettings'
import { getLang, setLang } from '../../src/i18n'

/** 只有選項列會用到的那一點 DOM 介面；不牽涉遊戲渲染 */
class Element {
  children: Element[] = []
  hidden = true
  className = ''
  disabled = false
  private html = ''
  private clickHandler = () => {}
  set innerHTML(value: string) { this.html = value; this.children = [] }
  get innerHTML() { return this.html }
  appendChild(child: Element) { this.children.push(child) }
  addEventListener(_type: string, handler: () => void) { this.clickHandler = handler }
  click() { if (!this.disabled) this.clickHandler() }
  /** 設定頁與重載確認框裡的固定文字（`applyStaticText` 掃的那些） */
  statics: { dataset: Record<string, string>; textContent: string }[] = []
  /** 設定頁的三頁（`data-settings-page`） */
  pages: { dataset: Record<string, string>; hidden: boolean }[] = []
  querySelectorAll(sel: string) {
    return sel === '[data-i18n]' ? this.statics : sel === '[data-settings-page]' ? this.pages : []
  }
}

/** 拉桿：只有 value 與 input 事件 */
class Range {
  value = ''
  private inputHandler = () => {}
  addEventListener(type: string, handler: () => void) { if (type === 'input') this.inputHandler = handler }
  drag(value: string) { this.value = value; this.inputHandler() }
}

function fixture(devicePixelRatio = 1) {
  vi.stubGlobal('document', { createElement: () => new Element() })
  vi.stubGlobal('window', { devicePixelRatio })
  const rows = {
    tab: new Element(), lang: new Element(), aimAssist: new Element(), preset: new Element(), quality: new Element(),
    antialias: new Element(), volume: new Element(), hud: new Element(),
    bloom: new Element(), reflection: new Element(), motionBlur: new Element(), solidSmoke: new Element(),
    mouse: new Range(), mouseValue: { textContent: '' },
    control: new Element(), recenter: new Element(),
    cockpitFov: new Range(), cockpitFovValue: { textContent: '' }, cockpitTilt: new Element(),
  }
  const settings = new Element()
  settings.pages = ['general', 'graphics', 'controls'].map((p) => ({ dataset: { settingsPage: p }, hidden: false }))
  const reload = new Element()
  const events: unknown[][] = []
  const view = createMenuSettings(
    rows as unknown as Parameters<typeof createMenuSettings>[0],
    settings as unknown as HTMLElement, reload as unknown as HTMLElement,
    {
      onQuality: v => { events.push(['quality', v]); view.renderQuality(v) },
      onVolume: v => { events.push(['volume', v]); view.renderVolume(v) },
      onHud: v => { events.push(['hud', v]); view.renderHud(v) },
      onAimAssist: v => { events.push(['assist', v]); view.renderAimAssist(v) },
      onMouseSensitivity: v => { events.push(['mouse', v]); view.renderMouseSensitivity(v) },
      onControl: (m, r) => { events.push(['control', m, r]); view.renderControl(m, r) },
      onCockpitView: (f, t) => { events.push(['cockpit', f, t]); view.renderCockpitView(f, t) },
      onLang: v => { events.push(['lang', v, settings.hidden]); view.renderLang(v) },
      onReload: aa => { events.push(['reload', aa]); view.renderAntialias(aa) },
      onAntialias: aa => { events.push(['aa', aa]); view.renderAntialias(aa) },
      onPostFx: fx => { events.push(['postFx', fx]); view.renderPostFx(fx) },
    },
    element => { element.hidden = false }, element => { element.hidden = true },
  )
  return { rows, settings, reload, events, view }
}

afterEach(() => vi.unstubAllGlobals())

describe('設定頁的三頁', () => {
  it('只顯示選中的那一頁；切頁不動草稿；再打開回到第一頁', () => {
    const f = fixture()
    const shown = () => f.settings.pages.filter((p) => !p.hidden).map((p) => p.dataset['settingsPage'])
    f.view.openSettings()
    expect(shown()).toEqual(['general'])
    f.rows.volume.children[3]!.click()
    f.rows.tab.children[2]!.click()
    expect(shown()).toEqual(['controls'])
    expect(f.rows.tab.children[2]!.className).toBe('on')
    expect(f.rows.volume.children[3]!.className).toBe('on')
    expect(f.events).toEqual([])
    f.view.applySettings()
    expect(f.events.map((e) => e[0])).toEqual(['volume'])
    f.view.openSettings()
    expect(shown()).toEqual(['general'])
  })
})

describe('設定頁的確定才套用', () => {
  it('座艙視野與傾斜：按確定才送出，恢復預設回到 75 度、跟著機身', () => {
    const f = fixture()
    f.view.openSettings()
    f.rows.cockpitFov.drag('60')
    f.rows.cockpitTilt.children[2]!.click()
    expect(f.rows.cockpitFovValue.textContent).toBe('60°')
    expect(f.events).toEqual([])
    f.view.applySettings()
    expect(f.events).toEqual([['cockpit', 60, 0]])
    f.view.openSettings()
    f.view.resetSettings()
    f.view.applySettings()
    expect(f.events.at(-1)).toEqual(['cockpit', 75, 1])
  })

  it('草稿不套用；取消後再打開，顯示的是已套用的值', () => {
    const f = fixture()
    f.view.renderQuality(0.75)
    f.view.renderVolume(null)
    f.view.openSettings()
    f.rows.quality.children[4]!.click()
    f.rows.volume.children[0]!.click()
    expect(f.events).toEqual([])
    f.settings.hidden = true
    f.view.openSettings()
    expect(f.rows.quality.children[3]!.className).toBe('on')
    expect(f.rows.volume.children[3]!.className).toBe('on')
    f.view.applySettings()
    expect(f.events).toEqual([])
    expect(f.settings.hidden).toBe(true)
  })

  it('等重載確認之後，先套用其他設定再重載', () => {
    const f = fixture()
    f.view.renderEffectsAvailable(false)
    f.view.openSettings()
    f.rows.quality.children[4]!.click()
    f.rows.volume.children[3]!.click()
    f.rows.lang.children.find(e => e.className !== 'on')!.click()
    f.rows.aimAssist.children.find(e => e.className !== 'on')!.click()
    f.rows.mouse.drag('3.2')
    f.rows.antialias.children[2]!.click()
    f.view.applySettings()
    expect(f.events).toEqual([])
    expect(f.reload.hidden).toBe(false)
    expect(f.settings.hidden).toBe(false)
    f.view.commitReload()
    expect(f.events.map(e => e[0])).toEqual(['quality', 'volume', 'assist', 'mouse', 'lang', 'reload'])
    expect(f.events[3]).toEqual(['mouse', 3.2])
    expect(f.events[0]).toEqual(['quality', 0.5])
    expect(f.events[1]).toEqual(['volume', null])
    expect(f.events[5]).toEqual(['reload', 'none'])
    expect(f.reload.hidden).toBe(true)
  })

  it('拒絕重載只退回反鋸齒；語言在設定頁關掉之後才換', () => {
    const f = fixture()
    f.view.renderEffectsAvailable(false)
    f.view.openSettings()
    f.rows.quality.children[3]!.click()
    f.rows.lang.children.find(e => e.className !== 'on')!.click()
    f.rows.antialias.children[2]!.click()
    f.view.applySettings()
    f.view.cancelReload()
    expect(f.reload.hidden).toBe(true)
    expect(f.settings.hidden).toBe(false)
    expect(f.rows.antialias.children[0]!.className).toBe('on')
    expect(f.rows.quality.children[3]!.className).toBe('on')
    expect(f.rows.quality.children.slice(0, 2).every(e => e.disabled)).toBe(true)
    f.view.applySettings()
    expect(f.events.map(e => e[0])).toEqual(['quality', 'lang'])
    expect(f.events[1]![2]).toBe(true)
  })
})

describe('設定頁的畫質預設', () => {
  const on = (row: Element) => row.children.findIndex(e => e.className === 'on')
  const ULTRA = 0
  const BALANCED = 2
  const FAST = 4
  const CUSTOM = 5

  it('沒設定過亮的是平衡；點預設改下面各列的草稿，按確定才送', () => {
    const f = fixture(2)
    f.view.openSettings()
    expect(on(f.rows.preset)).toBe(BALANCED)
    f.rows.preset.children[ULTRA]!.click()
    expect(f.events).toEqual([])
    expect(on(f.rows.preset)).toBe(ULTRA)
    expect(on(f.rows.quality)).toBe(0)
    f.view.applySettings()
    expect(f.reload.hidden).toBe(true)
    expect(f.events).toEqual([['quality', 2], ['postFx', { bloom: true, reflection: true, motionBlur: 'full', solidSmoke: 'high' }]])
  })

  it('有畫面效果時預設動到抗鋸齒不問重新載入，按確定直接送', () => {
    const f = fixture(2)
    f.view.openSettings()
    f.rows.preset.children[FAST]!.click()
    expect(on(f.rows.antialias)).toBe(1)
    f.view.applySettings()
    expect(f.reload.hidden).toBe(true)
    expect(f.events).toEqual([
      ['quality', 0.5], ['aa', 'fxaa'], ['postFx', { bloom: false, reflection: true, motionBlur: 'off', solidSmoke: 'off' }],
    ])
  })

  it('沒有畫面效果時預設的 FXAA 換成關，先問重新載入，確認後其餘先送', () => {
    const f = fixture(2)
    f.view.renderEffectsAvailable(false)
    f.view.openSettings()
    f.rows.preset.children[FAST]!.click()
    expect(on(f.rows.antialias)).toBe(2)
    expect(on(f.rows.preset)).toBe(FAST)
    f.view.applySettings()
    expect(f.reload.hidden).toBe(false)
    expect(f.events).toEqual([])
    f.view.commitReload()
    expect(f.events).toEqual([['quality', 0.5], ['reload', 'none']])
  })

  it('沒有畫面效果時 FXAA 按不下去；FXAA 與關互換不問重新載入', () => {
    const f = fixture(2)
    f.view.renderEffectsAvailable(false)
    f.view.renderAntialias('fxaa')
    f.view.openSettings()
    expect(f.rows.antialias.children.map(e => e.disabled)).toEqual([false, true, false])
    f.rows.antialias.children[2]!.click()
    f.view.applySettings()
    expect(f.reload.hidden).toBe(true)
    expect(f.events).toEqual([['aa', 'none']])
  })

  it('下面的列改成對不上任何預設時亮自訂；自訂按了不做事', () => {
    const f = fixture(2)
    f.view.openSettings()
    expect(f.rows.preset.children[CUSTOM]!.disabled).toBe(true)
    f.rows.quality.children[1]!.click()
    expect(on(f.rows.preset)).toBe(CUSTOM)
    f.rows.motionBlur.children[0]!.click()
    expect(on(f.rows.preset)).toBe(CUSTOM)
    f.rows.solidSmoke.children[0]!.click()
    expect(on(f.rows.preset)).toBe(1)
    f.rows.reflection.children[1]!.click()
    expect(on(f.rows.preset)).toBe(CUSTOM)
    expect(f.rows.preset.children[CUSTOM]!.disabled).toBe(false)
    f.rows.preset.children[CUSTOM]!.click()
    expect(on(f.rows.quality)).toBe(1)
    expect(on(f.rows.reflection)).toBe(1)
  })

  it('裝置畫不了畫面效果時，細項按不下去', () => {
    const f = fixture(2)
    f.view.openSettings()
    expect(f.rows.bloom.children.every(e => !e.disabled)).toBe(true)
    f.view.renderEffectsAvailable(false)
    for (const row of [f.rows.bloom, f.rows.reflection, f.rows.motionBlur]) {
      expect(row.children.every(e => e.disabled)).toBe(true)
    }
  })

  it('裝置畫不了畫面效果時，選預設與恢復預設都不動細項的存檔', () => {
    const f = fixture(2)
    f.view.renderEffectsAvailable(false)
    f.view.renderPostFx({ bloom: false, reflection: false, motionBlur: 'off', solidSmoke: 'off' })
    f.view.openSettings()
    f.rows.preset.children[ULTRA]!.click()
    f.view.resetSettings()
    f.rows.preset.children[ULTRA]!.click()
    f.view.applySettings()
    expect(f.events.map(e => e[0])).toContain('quality')
    expect(f.events.map(e => e[0])).not.toContain('postFx')
  })

  it('只改細項：按確定直接送、不問重新載入；取消再打開回到已套用的值', () => {
    const f = fixture(2)
    f.view.openSettings()
    f.rows.reflection.children[1]!.click()
    f.settings.hidden = true
    f.view.openSettings()
    expect(on(f.rows.reflection)).toBe(0)
    f.rows.reflection.children[1]!.click()
    f.view.applySettings()
    expect(f.reload.hidden).toBe(true)
    expect(f.events).toEqual([['postFx', { bloom: true, reflection: false, motionBlur: 'objects', solidSmoke: 'medium' }]])
  })

  it('有畫面效果時細項與抗鋸齒一起改：三種抗鋸齒都直接送、不問重新載入', () => {
    const f = fixture(2)
    for (const [i, aa] of [[1, 'fxaa'], [2, 'none'], [0, 'msaa']] as const) {
      f.view.openSettings()
      f.rows.antialias.children[i]!.click()
      f.view.applySettings()
      expect(f.reload.hidden).toBe(true)
      expect(f.events.pop()).toEqual(['aa', aa])
    }
    f.view.openSettings()
    f.rows.antialias.children[1]!.click()
    f.rows.bloom.children[1]!.click()
    f.view.applySettings()
    expect(f.events.map(e => e[0])).toEqual(['aa', 'postFx'])
  })

  it('恢復預設：細項回到預設', () => {
    const f = fixture(2)
    f.view.renderPostFx({ bloom: false, reflection: false, motionBlur: 'off', solidSmoke: 'off' })
    f.view.openSettings()
    f.view.resetSettings()
    expect(on(f.rows.bloom)).toBe(0)
    expect(on(f.rows.reflection)).toBe(0)
    expect(on(f.rows.motionBlur)).toBe(1)
  })

  it('動態模糊三格：只改它也直接送；選極致跳到完整', () => {
    const f = fixture(2)
    f.view.openSettings()
    expect(f.rows.motionBlur.children.length).toBe(3)
    expect(on(f.rows.motionBlur)).toBe(1)
    f.rows.motionBlur.children[2]!.click()
    expect(on(f.rows.preset)).toBe(CUSTOM)
    f.view.applySettings()
    expect(f.events).toEqual([['postFx', { bloom: true, reflection: true, motionBlur: 'off', solidSmoke: 'medium' }]])
    f.view.openSettings()
    f.rows.preset.children[ULTRA]!.click()
    expect(on(f.rows.motionBlur)).toBe(0)
  })
})

describe('設定頁的滑鼠靈敏度拉桿', () => {
  it('拉動只改草稿與讀數；取消再打開回到已套用的值', () => {
    const f = fixture()
    f.view.renderMouseSensitivity(1.5)
    expect(f.rows.mouse.value).toBe('1.5')
    expect(f.rows.mouseValue.textContent).toBe('1.5x')
    f.view.openSettings()
    f.rows.mouse.drag('2.3')
    expect(f.rows.mouseValue.textContent).toBe('2.3x')
    expect(f.events).toEqual([])
    f.settings.hidden = true
    f.view.openSettings()
    expect(f.rows.mouse.value).toBe('1.5')
    expect(f.rows.mouseValue.textContent).toBe('1.5x')
  })

  it('按確定才送出，值對齊到 0.1', () => {
    const f = fixture()
    f.view.renderMouseSensitivity(1)
    f.view.openSettings()
    f.rows.mouse.drag('2.3000000000000003')
    f.view.applySettings()
    expect(f.events).toEqual([['mouse', 2.3]])
    expect(f.settings.hidden).toBe(true)
  })

  it('沒拉動就按確定不送事件', () => {
    const f = fixture()
    f.view.renderMouseSensitivity(1)
    f.view.openSettings()
    f.view.applySettings()
    expect(f.events).toEqual([])
  })
})

describe('設定頁的操控方式與搖桿回中', () => {
  it('點了只改草稿；按確定才把兩格一起送出', () => {
    const f = fixture()
    f.view.renderControl('aim', 'off')
    f.view.openSettings()
    f.rows.control.children[1]!.click()
    f.rows.recenter.children[2]!.click()
    expect(f.events).toEqual([])
    expect(f.rows.control.children[1]!.className).toBe('on')
    expect(f.rows.recenter.children[2]!.className).toBe('on')
    f.view.applySettings()
    expect(f.events).toEqual([['control', 'stick', 'fast']])
  })

  /** 【回中只對搖桿有意義】草稿是滑鼠瞄準時那一列按不下去；換成搖桿立刻能按 */
  it('草稿是滑鼠瞄準時回中列按不下去', () => {
    const f = fixture()
    f.view.renderControl('aim', 'off')
    f.view.openSettings()
    expect(f.rows.recenter.children.every((e) => e.disabled)).toBe(true)
    f.rows.control.children[1]!.click()
    expect(f.rows.recenter.children.every((e) => !e.disabled)).toBe(true)
  })

  it('取消再打開回到已套用的值；沒改就按確定不送事件', () => {
    const f = fixture()
    f.view.renderControl('stick', 'slow')
    f.view.openSettings()
    f.rows.control.children[0]!.click()
    f.settings.hidden = true
    f.view.openSettings()
    expect(f.rows.control.children[1]!.className).toBe('on')
    expect(f.rows.recenter.children[1]!.className).toBe('on')
    f.view.applySettings()
    expect(f.events).toEqual([])
  })

  it('恢復預設：滑鼠瞄準、回中關', () => {
    const f = fixture()
    // 其他列先放在預設值，事件裡才只有這兩格
    f.view.renderAimAssist(true)
    f.view.renderControl('stick', 'fast')
    f.view.openSettings()
    f.view.resetSettings()
    f.view.applySettings()
    expect(f.events).toEqual([['control', 'aim', 'off']])
  })

  it('等重載確認的那一條路也送出', () => {
    const f = fixture()
    f.view.renderEffectsAvailable(false)
    f.view.renderControl('aim', 'off')
    f.view.openSettings()
    f.rows.control.children[1]!.click()
    f.rows.antialias.children[2]!.click()
    f.view.applySettings()
    f.view.commitReload()
    expect(f.events.map((e) => e[0])).toEqual(['control', 'reload'])
  })
})

describe('設定頁的 HUD 開關', () => {
  it('按確定才送；取消回到已套用的值；恢復預設是開；等重載確認的那一條路也送出', () => {
    const f = fixture()
    f.view.openSettings()
    f.rows.hud.children[1]!.click()
    f.view.openSettings()
    expect(f.rows.hud.children[0]!.className).toBe('on')
    f.rows.hud.children[1]!.click()
    f.view.applySettings()
    expect(f.events).toEqual([['hud', false]])
    f.view.openSettings()
    f.view.resetSettings()
    expect(f.rows.hud.children[0]!.className).toBe('on')
    f.view.renderEffectsAvailable(false)
    f.rows.antialias.children[2]!.click()
    f.view.applySettings()
    f.view.commitReload()
    expect(f.events.filter((e) => e[0] === 'hud')).toEqual([['hud', false], ['hud', true]])
    expect(f.events.at(-1)![0]).toBe('reload')
  })
})

describe('設定頁的恢復預設值', () => {
  it('草稿回到預設值（語言不動），按確定才送出', () => {
    const f = fixture()
    f.view.renderLang('en')
    f.view.renderQuality(0.5)
    f.view.renderVolume(-12)
    f.view.renderAimAssist(false)
    f.view.renderMouseSensitivity(3)
    f.view.openSettings()
    f.view.resetSettings()
    expect(f.events).toEqual([])
    expect(f.rows.quality.children.find(e => e.className === 'on')).toBe(f.rows.quality.children[2])
    expect(f.rows.volume.children[0]!.className).toBe('on')
    expect(f.rows.aimAssist.children[0]!.className).toBe('on')
    expect(f.rows.mouse.value).toBe('1')
    expect(f.rows.mouseValue.textContent).toBe('1.0x')
    expect(f.rows.lang.children[1]!.className).toBe('on')
    f.view.applySettings()
    expect(f.events).toEqual([['quality', 1], ['volume', 0], ['assist', true], ['mouse', 1]])
  })

  it('沒有畫面效果時抗鋸齒回到預設照樣先問重新載入', () => {
    const f = fixture()
    f.view.renderEffectsAvailable(false)
    f.view.renderAntialias('none')
    f.view.openSettings()
    f.view.resetSettings()
    f.view.applySettings()
    expect(f.reload.hidden).toBe(false)
    expect(f.events).toEqual([])
  })

  it('恢復之後按取消，再打開還是原本已套用的值', () => {
    const f = fixture()
    f.view.renderVolume(-12)
    f.view.openSettings()
    f.view.resetSettings()
    f.settings.hidden = true
    f.view.openSettings()
    expect(f.rows.volume.children[2]!.className).toBe('on')
  })
})

describe('設定頁的語言預覽', () => {
  afterEach(() => setLang('zh'))

  it('點了語言，設定頁與重載確認框馬上換；全域語言不動、不送事件', () => {
    const f = fixture()
    const title = { dataset: { i18n: 'settings.title' }, textContent: '' }
    const ask = { dataset: { i18n: 'common.cancel' }, textContent: '' }
    f.settings.statics.push(title)
    f.reload.statics.push(ask)
    f.view.renderLang('zh')
    f.view.openSettings()
    expect(title.textContent).toBe('設定')
    f.rows.lang.children[1]!.click()
    expect(title.textContent).toBe('Settings')
    expect(ask.textContent).toBe('Cancel')
    expect(f.rows.aimAssist.children[0]!.innerHTML).toContain('On')
    expect(getLang()).toBe('zh')
    expect(f.events).toEqual([])
  })

  it('取消再打開回到已套用的語言', () => {
    const f = fixture()
    const title = { dataset: { i18n: 'settings.title' }, textContent: '' }
    f.settings.statics.push(title)
    f.view.renderLang('zh')
    f.view.openSettings()
    f.rows.lang.children[1]!.click()
    f.settings.hidden = true
    f.view.openSettings()
    expect(title.textContent).toBe('設定')
    expect(f.rows.aimAssist.children[0]!.innerHTML).toContain('開啟')
  })

  it('按確定才換全域語言', () => {
    const f = fixture()
    f.view.renderLang('zh')
    f.view.openSettings()
    f.rows.lang.children[1]!.click()
    f.view.applySettings()
    expect(f.events).toEqual([['lang', 'en', true]])
  })
})
