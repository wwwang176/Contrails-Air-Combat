import { LANGS, LANG_NAME, withLang, type Lang, type MessageKey } from '../i18n'
import { applyStaticText } from '../i18n/dom'
import {
  ANTIALIAS_LEVELS, DEFAULT_ANTIALIAS, DEFAULT_POST_FX, DEFAULT_QUALITY, GRAPHICS_PRESETS, MOTION_BLUR_LEVELS,
  POST_FX_LEVELS, QUALITY_LEVELS, SOLID_SMOKE_LEVELS, solidSmokeAvailable,
  antialiasNeedsReload, presetAvailable, presetGraphics, presetOf, qualityAvailable,
  type Antialias, type PostFx, type PresetName,
} from '../render/quality'
import { DEFAULT_VOLUME_DB, VOLUME_LEVELS } from '../audio/volume'
import { DEFAULT_HUD, HUD_LEVELS } from '../hud/hudPreferences'
import { AIM_ASSIST_LEVELS, DEFAULT_AIM_ASSIST } from '../input/aimAssistPreferences'
import { DEFAULT_MOUSE_SENSITIVITY, snapMouseSensitivity } from '../input/mouseSensitivity'
import {
  CONTROL_MODES, DEFAULT_CONTROL_MODE, DEFAULT_STICK_RECENTER, STICK_RECENTER_LEVELS,
} from '../input/controlPreferences'
import { DEFAULT_COCKPIT_FOV, DEFAULT_HEAD_TILT, HEAD_TILT_LEVELS } from '../input/cockpitPreferences'
import type { ControlMode, StickRecenter } from '../input/InputState'
import { optRow } from './menuOptions'

export interface MenuSettingsHooks {
  /**
   * 暫停選單裡換了繪圖解析度的檔位（`render/quality.ts` 的 `pixelRatio`）。
   *
   * 【與 `onResume` 同一類】overlay 上的動作，不換畫面。呼叫端負責套用與記住。
   */
  onQuality(pixelRatio: number): void
  /**
   * 設定裡換了要重新載入的抗鋸齒（`antialiasNeedsReload`），而且玩家**已經在警告框上
   * 確認過**。
   *
   * 【呼叫端要存檔並重新載入】沒有畫面效果時多重取樣在建立 WebGL context 時決定，
   * 換不了。選單只在玩家按下「儲存並重新載入」之後才送這個事件，所以呼叫端不必再問一次。
   */
  onReload(antialias: Antialias): void
  /** 設定裡按了確定、抗鋸齒有變而且不必重新載入。呼叫端負責套用與記住 */
  onAntialias(antialias: Antialias): void
  /**
   * 設定裡按了確定、畫面效果的細項（光暈、反光、動態模糊）有變。呼叫端負責套用與記住；
   * 都不必重新載入
   */
  onPostFx(fx: PostFx): void
  /** 設定裡按了確定、音量有變。null 是關閉。呼叫端負責套用與記住 */
  onVolume(db: number | null): void
  /** 設定裡按了確定、HUD 開關有變。呼叫端負責套用與記住 */
  onHud(on: boolean): void
  /** 設定裡按了確定、瞄準輔助有變。呼叫端負責套用與記住 */
  onAimAssist(on: boolean): void
  /** 設定裡按了確定、滑鼠靈敏度有變。呼叫端負責套用與記住 */
  onMouseSensitivity(v: number): void
  /** 設定裡按了確定、操控方式或搖桿回中有變（兩格一起送）。呼叫端負責套用與記住 */
  onControl(mode: ControlMode, recenter: StickRecenter): void
  /** 設定裡按了確定、座艙視野（度）或傾斜有變（兩格一起送）。呼叫端負責套用與記住 */
  onCockpitView(fov: number, tilt: number): void
  /**
   * 設定裡按了確定、語言有變。呼叫端負責套用（`setLang`）與記住；選單自己訂閱
   * `onLangChange` 重畫
   */
  onLang(lang: Lang): void
}

/** 設定頁的三頁；值是 index.html 裡 `data-settings-page` 的名字 */
export type SettingsTab = 'general' | 'graphics' | 'controls'
export const SETTINGS_TABS: readonly { value: SettingsTab; labelKey: MessageKey }[] = [
  { value: 'general', labelKey: 'settings.tab.general' },
  { value: 'graphics', labelKey: 'settings.tab.graphics' },
  { value: 'controls', labelKey: 'settings.tab.controls' },
]

interface SettingElements {
  /** 頁籤那一排 */
  readonly tab: HTMLElement
  readonly lang: HTMLElement
  readonly aimAssist: HTMLElement
  /** 畫質預設：一次設定下面的解析度、抗鋸齒與畫面效果的細項 */
  readonly preset: HTMLElement
  /** 解析度 */
  readonly quality: HTMLElement
  readonly antialias: HTMLElement
  readonly bloom: HTMLElement
  readonly reflection: HTMLElement
  readonly motionBlur: HTMLElement
  readonly solidSmoke: HTMLElement
  readonly volume: HTMLElement
  readonly hud: HTMLElement
  /** 滑鼠靈敏度的拉桿（`<input type="range">`），範圍與步距寫在 index.html */
  readonly mouse: Pick<HTMLInputElement, 'value' | 'addEventListener'>
  /** 拉桿旁的讀數 */
  readonly mouseValue: Pick<HTMLElement, 'textContent'>
  readonly control: HTMLElement
  readonly recenter: HTMLElement
  /** 座艙視野的拉桿與讀數，同滑鼠靈敏度 */
  readonly cockpitFov: Pick<HTMLInputElement, 'value' | 'addEventListener'>
  readonly cockpitFovValue: Pick<HTMLElement, 'textContent'>
  readonly cockpitTilt: HTMLElement
}

/** 設定草稿、套用順序與重新載入確認；不持有其他選單頁面的狀態。 */
export function createMenuSettings(
  el: SettingElements, settings: HTMLElement, reloadAsk: HTMLElement,
  hooks: MenuSettingsHooks,
  openOverlay: (element: HTMLElement) => void,
  closeOverlay: (element: HTMLElement) => void,
) {
  /**
   * 設定頁的兩組值：**已經生效的**，與**玩家正在挑的**。
   *
   * 【為什麼要分兩份】按鈕按下去只改「正在挑的」，按確定才送出去。合成一份就
   * 回不到原值了 —— 而「取消」的意思正是回到原值。
   *
   * 【已生效的那一份由 `main.ts` 餵進來】選單不負責記住設定，見 `renderQuality`。
   */
  let appliedLang: Lang = 'zh'
  let appliedQuality = DEFAULT_QUALITY
  let appliedAa = DEFAULT_ANTIALIAS
  /** 這一次有畫面效果（裝置畫得了半浮點畫面）；沒有的話細項按不下去 */
  let effectsAvailable = true
  let appliedFx: PostFx = { ...DEFAULT_POST_FX }
  let appliedVolume: number | null = DEFAULT_VOLUME_DB
  let appliedHud = DEFAULT_HUD
  let appliedAssist = false
  let appliedMouse = DEFAULT_MOUSE_SENSITIVITY
  let appliedMode: ControlMode = DEFAULT_CONTROL_MODE
  let appliedRecenter: StickRecenter = DEFAULT_STICK_RECENTER
  let appliedFov = DEFAULT_COCKPIT_FOV
  let appliedTilt = DEFAULT_HEAD_TILT
  let draftLang: Lang = appliedLang
  let draftQuality = appliedQuality
  let draftAa = appliedAa
  let draftFx: PostFx = { ...appliedFx }
  let draftVolume: number | null = appliedVolume
  let draftHud = appliedHud
  let draftAssist = appliedAssist
  let draftMouse = appliedMouse
  let draftMode = appliedMode
  let draftRecenter = appliedRecenter
  let draftFov = appliedFov
  let draftTilt = appliedTilt
  /** 正在看的那一頁。只決定顯示哪些列，不影響草稿 */
  let tab: SettingsTab = 'general'

  // 【拉桿不跟著 `drawSettingRows` 重建】拖曳中換掉元素會讓拖曳斷掉；監聽器只掛一次
  el.mouse.addEventListener('input', () => {
    draftMouse = snapMouseSensitivity(Number(el.mouse.value))
    el.mouseValue.textContent = `${draftMouse.toFixed(1)}x`
  })
  el.cockpitFov.addEventListener('input', () => {
    draftFov = Number(el.cockpitFov.value)
    el.cockpitFovValue.textContent = `${draftFov}°`
  })

  /**
   * 【用草稿的語言畫】點了語言，設定頁與它的重載確認框馬上換成那個語言，好讓玩家
   * 確認看得懂；其他頁面按確定才換（`onLang`）。
   */
  function drawSettingRows(): void {
    withLang(draftLang, () => {
      applyStaticText(settings)
      applyStaticText(reloadAsk)
      drawRows()
    })
  }

  /** 【沒有小圖示】畫質、抗鋸齒、音量都是抽象的，畫不出剪影；`.opt` 對純文字按鈕照樣成立 */
  function drawRows(): void {
    optRow(el.tab, SETTINGS_TABS.map((p) => ({ labelKey: p.labelKey, value: p.value, sil: '' })),
      tab, (v) => { tab = v; drawSettingRows() })
    settings.querySelectorAll<HTMLElement>('[data-settings-page]').forEach((page) => {
      page.hidden = page.dataset['settingsPage'] !== tab
    })
    optRow(el.lang, LANGS.map((l) => ({ label: LANG_NAME[l], value: l, sil: '' })),
      draftLang, (v) => { draftLang = v; drawSettingRows() })
    optRow(el.aimAssist,
      AIM_ASSIST_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.value, sil: '' })),
      draftAssist, (v) => { draftAssist = v; drawSettingRows() })
    const dpr = window.devicePixelRatio
    const current = presetOf(
      { pixelRatio: draftQuality, antialias: draftAa, fx: draftFx }, dpr, effectsAvailable,
    )
    // 【自訂不是一個能選的預設】它只標出「各項對不上任何預設」，按了不做事
    optRow<PresetName | 'custom'>(el.preset, [
      ...GRAPHICS_PRESETS.map((p) => ({
        labelKey: p.labelKey, value: p.name as PresetName | 'custom', sil: '',
        disabled: !presetAvailable(p.name, dpr, effectsAvailable),
      })),
      { labelKey: 'settings.quality.custom', value: 'custom', sil: '', disabled: current !== 'custom' },
    ], current, (v) => {
      if (v === 'custom') return
      const g = presetGraphics(v, dpr, effectsAvailable)
      draftQuality = g.pixelRatio
      draftAa = g.antialias
      // 【畫不了畫面效果時不動細項】那幾列按不下去，玩家看不到也改不回存檔
      if (effectsAvailable) draftFx = g.fx
      drawSettingRows()
    })
    optRow(el.quality,
      QUALITY_LEVELS.map((lv) => ({
        labelKey: lv.labelKey, value: lv.pixelRatio, sil: '',
        disabled: !qualityAvailable(lv.pixelRatio, window.devicePixelRatio),
      })),
      draftQuality, (v) => { draftQuality = v; drawSettingRows() })
    // 【FXAA 做在畫面效果的輸出趟裡】沒有畫面效果時按不下去
    optRow(el.antialias,
      ANTIALIAS_LEVELS.map((lv) => ({
        labelKey: lv.labelKey, value: lv.value, sil: '', disabled: lv.value === 'fxaa' && !effectsAvailable,
      })),
      draftAa, (v) => { draftAa = v; drawSettingRows() })
    // 【裝置畫不了畫面效果時按不下去】都畫在半浮點畫面上，沒有它就沒有作用
    for (const k of ['bloom', 'reflection'] as const) {
      optRow(el[k],
        POST_FX_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.value, sil: '', disabled: !effectsAvailable })),
        draftFx[k], (v) => { draftFx = { ...draftFx, [k]: v }; drawSettingRows() })
    }
    optRow(el.motionBlur,
      MOTION_BLUR_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.value, sil: '', disabled: !effectsAvailable })),
      draftFx.motionBlur, (v) => { draftFx = { ...draftFx, motionBlur: v }; drawSettingRows() })
    // 【手機一律平面的】按不下去
    optRow(el.solidSmoke,
      SOLID_SMOKE_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.value, sil: '', disabled: !effectsAvailable || !solidSmokeAvailable() })),
      solidSmokeAvailable() ? draftFx.solidSmoke : 'off', (v) => { draftFx = { ...draftFx, solidSmoke: v }; drawSettingRows() })
    optRow(el.volume,
      VOLUME_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.db, sil: '' })),
      draftVolume, (v) => { draftVolume = v; drawSettingRows() })
    optRow(el.hud,
      HUD_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.value, sil: '' })),
      draftHud, (v) => { draftHud = v; drawSettingRows() })
    optRow(el.control,
      CONTROL_MODES.map((m) => ({ labelKey: m.labelKey, value: m.value, sil: '' })),
      draftMode, (v) => { draftMode = v; drawSettingRows() })
    // 【回中只對搖桿有意義】草稿是滑鼠瞄準時按不下去
    optRow(el.recenter,
      STICK_RECENTER_LEVELS.map((lv) => ({
        labelKey: lv.labelKey, value: lv.value, sil: '', disabled: draftMode !== 'stick',
      })),
      draftRecenter, (v) => { draftRecenter = v; drawSettingRows() })
    el.mouse.value = String(draftMouse)
    el.mouseValue.textContent = `${draftMouse.toFixed(1)}x`
    el.cockpitFov.value = String(draftFov)
    el.cockpitFovValue.textContent = `${draftFov}°`
    optRow(el.cockpitTilt,
      HEAD_TILT_LEVELS.map((lv) => ({ labelKey: lv.labelKey, value: lv.value, sil: '' })),
      draftTilt, (v) => { draftTilt = v; drawSettingRows() })
  }

  /** 【每次打開都從已生效的值、第一頁重來】上一次按取消留下的挑選不該跟著回來 */
  function openSettings(): void {
    tab = 'general'
    draftLang = appliedLang
    draftQuality = appliedQuality
    draftAa = appliedAa
    draftFx = { ...appliedFx }
    draftVolume = appliedVolume
    draftHud = appliedHud
    draftAssist = appliedAssist
    draftMouse = appliedMouse
    draftMode = appliedMode
    draftRecenter = appliedRecenter
    draftFov = appliedFov
    draftTilt = appliedTilt
    drawSettingRows()
    closeOverlay(reloadAsk)
    openOverlay(settings)
  }

  /**
   * 按下恢復預設值：只改草稿，按確定才套用（要重新載入的抗鋸齒一樣先問）。
   * 語言不在內：恢復預設不該把介面換成玩家看不懂的語言。
   */
  function resetSettings(): void {
    draftQuality = DEFAULT_QUALITY
    draftAa = DEFAULT_ANTIALIAS
    if (effectsAvailable) draftFx = { ...DEFAULT_POST_FX }
    draftVolume = DEFAULT_VOLUME_DB
    draftHud = DEFAULT_HUD
    draftAssist = DEFAULT_AIM_ASSIST
    draftMouse = DEFAULT_MOUSE_SENSITIVITY
    draftMode = DEFAULT_CONTROL_MODE
    draftRecenter = DEFAULT_STICK_RECENTER
    draftFov = DEFAULT_COCKPIT_FOV
    draftTilt = DEFAULT_HEAD_TILT
    drawSettingRows()
  }

  /** 操控方式或回中有沒有改。兩格一起送：回中是搖桿的一部分 */
  function controlChanged(): boolean {
    return draftMode !== appliedMode || draftRecenter !== appliedRecenter
  }

  function cockpitChanged(): boolean {
    return draftFov !== appliedFov || draftTilt !== appliedTilt
  }

  function fxChanged(): boolean {
    return draftFx.bloom !== appliedFx.bloom || draftFx.reflection !== appliedFx.reflection
      || draftFx.motionBlur !== appliedFx.motionBlur || draftFx.solidSmoke !== appliedFx.solidSmoke
  }

  /**
   * 按下確定。**動到要重新載入的項目就先問過再套用** —— 沒問就重整會讓玩家
   * 在毫無預期之下丟掉進行中的戰鬥。
   */
  function applySettings(): void {
    if (antialiasNeedsReload(appliedAa, draftAa, effectsAvailable)) { openOverlay(reloadAsk); return }
    if (draftQuality !== appliedQuality) hooks.onQuality(draftQuality)
    if (draftAa !== appliedAa) hooks.onAntialias(draftAa)
    if (fxChanged()) hooks.onPostFx({ ...draftFx })
    if (draftVolume !== appliedVolume) hooks.onVolume(draftVolume)
    if (draftHud !== appliedHud) hooks.onHud(draftHud)
    if (draftAssist !== appliedAssist) hooks.onAimAssist(draftAssist)
    if (draftMouse !== appliedMouse) hooks.onMouseSensitivity(draftMouse)
    if (controlChanged()) hooks.onControl(draftMode, draftRecenter)
    if (cockpitChanged()) hooks.onCockpitView(draftFov, draftTilt)
    closeOverlay(settings)
    // 【最後才換語言】換語言會重畫整個選單，放在關設定之後，重畫的是關好的畫面
    if (draftLang !== appliedLang) hooks.onLang(draftLang)
  }

  /**
   * 警告框上按了「儲存並重新載入」。
   *
   * 【其餘的要先送】`onReload` 會重新載入，它之後的程式碼不保證跑得到；漏送的話
   * 玩家同時改的畫質、音量、瞄準輔助、滑鼠靈敏度會在重整後消失，而那看起來像是
   * 「確定沒有生效」。
   */
  function commitReload(): void {
    closeOverlay(reloadAsk)
    if (draftQuality !== appliedQuality) hooks.onQuality(draftQuality)
    if (fxChanged()) hooks.onPostFx({ ...draftFx })
    if (draftVolume !== appliedVolume) hooks.onVolume(draftVolume)
    if (draftHud !== appliedHud) hooks.onHud(draftHud)
    if (draftAssist !== appliedAssist) hooks.onAimAssist(draftAssist)
    if (draftMouse !== appliedMouse) hooks.onMouseSensitivity(draftMouse)
    if (controlChanged()) hooks.onControl(draftMode, draftRecenter)
    if (cockpitChanged()) hooks.onCockpitView(draftFov, draftTilt)
    if (draftLang !== appliedLang) hooks.onLang(draftLang)
    hooks.onReload(draftAa)
  }

  function renderLang(lang: Lang): void {
    appliedLang = lang
    draftLang = lang
    drawSettingRows()
  }

  function renderQuality(pixelRatio: number): void {
    appliedQuality = pixelRatio
    draftQuality = pixelRatio
    drawSettingRows()
  }

  function renderAntialias(aa: Antialias): void {
    appliedAa = aa
    draftAa = aa
    drawSettingRows()
  }

  /** `available`：這一次有畫面效果（裝置畫得了半浮點畫面，`render/hdrFrame.ts` 的 `hdrSupported`） */
  function renderEffectsAvailable(available: boolean): void {
    effectsAvailable = available
    drawSettingRows()
  }

  function renderPostFx(fx: PostFx): void {
    appliedFx = { ...fx }
    draftFx = { ...fx }
    drawSettingRows()
  }

  function renderVolume(db: number | null): void {
    appliedVolume = db
    draftVolume = db
    drawSettingRows()
  }

  function renderHud(on: boolean): void {
    appliedHud = on
    draftHud = on
    drawSettingRows()
  }

  function renderAimAssist(on: boolean): void {
    appliedAssist = on
    draftAssist = on
    drawSettingRows()
  }

  function renderMouseSensitivity(v: number): void {
    appliedMouse = v
    draftMouse = v
    drawSettingRows()
  }

  function renderControl(mode: ControlMode, recenter: StickRecenter): void {
    appliedMode = mode
    appliedRecenter = recenter
    draftMode = mode
    draftRecenter = recenter
    drawSettingRows()
  }

  function renderCockpitView(fov: number, tilt: number): void {
    appliedFov = fov
    appliedTilt = tilt
    draftFov = fov
    draftTilt = tilt
    drawSettingRows()
  }

  function cancelReload(): void {
    closeOverlay(reloadAsk)
    draftAa = appliedAa
    drawSettingRows()
  }

  return {
    openSettings, applySettings, resetSettings, commitReload, cancelReload, drawSettingRows,
    renderLang, renderQuality, renderAntialias, renderEffectsAvailable, renderPostFx, renderVolume, renderHud, renderAimAssist,
    renderMouseSensitivity, renderControl, renderCockpitView,
  }
}
