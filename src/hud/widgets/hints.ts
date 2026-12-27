import { t, type MessageKey } from '../../i18n'
import type { HudFrame, HudLayout } from '../types'
import { HUD_COLORS, hudFont } from '../style'

/**
 * 這一幀要顯示哪一行按鍵提示（文字表的鍵）。
 *
 * 【為什麼要分兩行】上帝視角下 W/S 不是油門。寫著油門就是騙人，而按鍵
 * 提示存在的全部理由就是「除了滑鼠以外的操作全部是不可發現的」。滑鼠搖桿多一項
 * A/D 方向舵，座艙裡多傾斜與視野，理由相同。
 */
export function hintKeys(godView: boolean, stick = false, cockpit = false): MessageKey {
  if (godView) return 'hud.godKeys'
  if (cockpit) return stick ? 'hud.keysCockpitStick' : 'hud.keysCockpit'
  return stick ? 'hud.keysStick' : 'hud.keys'
}

/**
 * 按鍵提示。原本長在 Task 20 的臨時鷹架上，鷹架隨 HUD 上線刪除，
 * 但這一行得留著——沒有它，除了滑鼠以外的操作全部是不可發現的。
 */
export function drawHints(ctx: CanvasRenderingContext2D, L: HudLayout, f: HudFrame): void {
  if (!f.touch) {
    ctx.fillStyle = HUD_COLORS.dim
    ctx.font = hudFont(11 * L.scale)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText(t(hintKeys(f.godView, f.stickMode, f.cockpit)), 30 * L.scale, L.height - 10 * L.scale)
  }

  // 【為什麼一定要有指示燈】接管與否從畫面上看不出來——飛機自己在動，
  // 而滑鼠沒有反應。沒有這一行，第一個反應會是「操縱壞了」。
  //
  // 【上帝視角的橫幅不一樣】那個模式下「飛機在動而滑鼠沒反應」根本不是
  // 症狀（鏡頭本來就不在飛機上），要講的是另外兩件事：自機交給誰了、
  // 以及指揮官現在管得到你。
  if (f.godView) {
    ctx.fillStyle = HUD_COLORS.warn
    ctx.font = hudFont(13 * L.scale, true)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.fillText(t('hud.godBanner'), L.cx, 18 * L.scale)
    return
  }
  if (!f.aiFlying) return
  ctx.fillStyle = HUD_COLORS.warn
  ctx.font = hudFont(13 * L.scale, true)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(t('hud.aiBanner'), L.cx, 18 * L.scale)

  // 【AI 現在以為自己在做什麼】飛機在做什麼看得見，AI 的判讀看不見。少了
  // 這一行，「它抬頭又低頭」這種回報對不回任何一條規則。
  //
  // 【為什麼跟橫幅放在一起而不是另開一個 widget】它與橫幅是同一件事的兩半
  // ——「誰在飛」與「它在想什麼」，而且生死條件完全相同（`aiFlying`）。
  ctx.fillStyle = HUD_COLORS.dim
  ctx.font = hudFont(12 * L.scale)
  ctx.fillText(aiStateLine(f), L.cx, 36 * L.scale)
}

/**
 * 代飛讀數的那一行。**抽出來是為了驗得到** —— canvas 在 node 環境驗不到，
 * 但「相位是 off 時不該印出一個空格子」這種事會壞。
 */
export function aiStateLine(f: HudFrame): string {
  // 理由與戰術階段都修飾原意圖，合併在同一組括號內；安全層接管則是另一件事。
  const details: string[] = []
  if (f.aiExtendWhy) details.push(f.aiExtendWhy)
  if (f.aiPhase && f.aiPhase !== 'off') details.push(f.aiPhase)
  const detail = details.length > 0 ? `（${details.join('／')}）` : ''
  const parts = [`意圖 ${f.aiIntent || '—'}${detail}`, `模式 ${f.aiMode || '—'}`]
  if (f.aiOverride && f.aiOverride !== 'off') parts.push(`介入 ${f.aiOverride}`)
  return parts.join('   ')
}
