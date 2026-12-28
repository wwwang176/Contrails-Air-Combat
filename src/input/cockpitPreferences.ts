import type { MessageKey } from '../i18n'

/** 設定頁「座艙視野」拉桿的範圍與步距：垂直視野，度 */
export const COCKPIT_FOV_MIN = 40
export const COCKPIT_FOV_MAX = 95
export const COCKPIT_FOV_STEP = 5
export const DEFAULT_COCKPIT_FOV = 75

/** 設定頁「座艙傾斜」的三檔。數值是畫面跟著機身傾斜多少（`InputState.headTilt`） */
export const HEAD_TILT_LEVELS: readonly { labelKey: MessageKey; value: number }[] = [
  { labelKey: 'settings.cockpitTilt.full', value: 1 },
  { labelKey: 'settings.cockpitTilt.half', value: 0.5 },
  { labelKey: 'settings.cockpitTilt.level', value: 0 },
]
export const DEFAULT_HEAD_TILT = 1

const FOV_KEY = 'view.cockpitFov'
const TILT_KEY = 'view.cockpitTilt'

/** 讀寫都包 try，理由同 `aimAssistPreferences.ts`。空字串、超出範圍當成沒設定 */
export function readCockpitFov(): number {
  try {
    const raw = localStorage.getItem(FOV_KEY)
    const v = raw === null || raw.trim() === '' ? NaN : Number(raw)
    return v >= COCKPIT_FOV_MIN && v <= COCKPIT_FOV_MAX ? v : DEFAULT_COCKPIT_FOV
  } catch {
    return DEFAULT_COCKPIT_FOV
  }
}

export function saveCockpitFov(fov: number): void {
  try {
    localStorage.setItem(FOV_KEY, String(fov))
  } catch { /* 存不了就算了 */ }
}

export function readHeadTilt(): number {
  try {
    const raw = localStorage.getItem(TILT_KEY)
    return HEAD_TILT_LEVELS.find((lv) => String(lv.value) === raw)?.value ?? DEFAULT_HEAD_TILT
  } catch {
    return DEFAULT_HEAD_TILT
  }
}

export function saveHeadTilt(tilt: number): void {
  try {
    localStorage.setItem(TILT_KEY, String(tilt))
  } catch { /* 存不了就算了 */ }
}
