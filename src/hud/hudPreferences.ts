import type { MessageKey } from '../i18n'

/** 設定頁「HUD」的兩個選項 */
export const HUD_LEVELS: readonly { labelKey: MessageKey; value: boolean }[] = [
  { labelKey: 'common.on', value: true },
  { labelKey: 'common.off', value: false },
]

const HUD_KEY = 'view.hud'

export const DEFAULT_HUD = true

/** 讀寫都包 try，理由同 `render/quality.ts` 的 `readQuality`。不認得的值當成開：畫面上沒有 HUD 時玩家不會知道是存檔壞了 */
export function readHud(): boolean {
  try {
    return localStorage.getItem(HUD_KEY) !== '0'
  } catch {
    return DEFAULT_HUD
  }
}

export function saveHud(on: boolean): void {
  try {
    localStorage.setItem(HUD_KEY, on ? '1' : '0')
  } catch { /* 存不了就算了 */ }
}
