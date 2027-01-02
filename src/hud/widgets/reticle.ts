import { HIT_FLASH_SECONDS, type HudFrame, type HudLayout } from '../types'
import { HUD_COLORS } from '../style'

/**
 * 命中 `X` 的四道短線與十字中心的距離，px（未乘 L.scale）。
 *
 * 命中的瞬間在 FAR，接著在 0.15 s 內收到 NEAR——「往內縮」讀起來就是
 * 彈著往目標收斂。連續命中時計時器一直被重置，X 會停在 FAR 不動，
 * 那正好是「還在打中」最清楚的狀態。
 */
const HIT_X_FAR = 17
const HIT_X_NEAR = 11

/**
 * 收縮動畫的長度，秒。
 *
 * **比 HIT_FLASH_SECONDS 短**：收縮在前 0.05 s 走完，剩下的時間停在 NEAR。
 * 攤在整個 0.15 s 上的話，動作慢到看起來像在飄而不是被打中。
 */
const HIT_X_SHRINK_SECONDS = 0.05

/**
 * 四個元件的線寬，px（未乘 `L.scale`）。
 *
 * 【命中 X 最粗】它是這一組裡唯一「剛剛發生了一件事」的東西，其餘三個
 * 是常駐的瞄準參考。一樣粗的話它在連射時讀不出來。
 *
 * 【連線最細】它只是把兩個準星連起來，讀的是**方向**不是位置。與準星
 * 同粗的話，畫面中央會變成一個三件東西打結的圖案。
 */
export const CIRCLE_WIDTH = 1.6
const CROSS_WIDTH = 1.6
const HIT_X_WIDTH = 2.2
const LINK_WIDTH = 1

/**
 * 飛機準星四條線的內端與外端離中心多遠，px（未乘 `L.scale`）。
 *
 * 【中間空一塊】四條線圍出一塊空心，中心點不被線蓋住，看得到後面的目標。
 * 兩準星之間的虛線也從缺口邊緣才開始畫，不穿進這塊空心
 */
const CROSS_GAP = 7
const CROSS_REACH = 16

/** 滑鼠圓圈的半徑，px（未乘 `L.scale`） */
const AIM_RADIUS = 11

/**
 * 搖桿指示的方框半寬（＝滿桿）與點的半徑，px（未乘 `L.scale`）。
 *
 * 【方框比十字大一圈】十字的外端在 16 px，方框邊在 48 px：十字落在方框裡面、不疊在線上，
 * 點走到滿桿也不會跟十字攪在一起。方框而不是圓：兩軸各自夾在 ±1，斜推到底的點在角上
 */
export const STICK_BOX_HALF = 48
export const STICK_DOT_RADIUS = 3.5

/** 迎角接近臨界時的警示色：滑鼠圓圈與搖桿的點共用 */
function stallColor(f: HudFrame): string {
  const stallRatio = Math.abs(f.alpha) / f.alphaCrit
  return stallRatio > 0.95 ? HUD_COLORS.danger : stallRatio > 0.85 ? HUD_COLORS.warn : HUD_COLORS.primary
}

/**
 * 滑鼠搖桿的位置：畫面中央一個細方框（可動範圍）＋一個點（目前位置）。點接手滑鼠圓圈的
 * 失速警示 —— 搖桿模式下沒有滑鼠圓圈
 */
function drawStickGauge(ctx: CanvasRenderingContext2D, L: HudLayout, f: HudFrame): void {
  const r = STICK_BOX_HALF * L.scale
  ctx.strokeStyle = HUD_COLORS.dim
  ctx.lineWidth = LINK_WIDTH * L.scale
  ctx.strokeRect(L.cx - r, L.cy - r, 2 * r, 2 * r)
  ctx.fillStyle = stallColor(f)
  ctx.beginPath()
  ctx.arc(L.cx + f.stickX * r, L.cy - f.stickY * r, STICK_DOT_RADIUS * L.scale, 0, Math.PI * 2)
  ctx.fill()
}

/** 瞄準點與機首之間的虛線，從 (x, y) 外 `gap` 處畫到 (tx, ty) */
function drawLink(
  ctx: CanvasRenderingContext2D, L: HudLayout, x: number, y: number, tx: number, ty: number, gap: number,
): void {
  const dx = tx - x, dy = ty - y, len = Math.sqrt(dx * dx + dy * dy)
  if (len <= gap) return
  ctx.strokeStyle = HUD_COLORS.dim
  // 【虛線的格也要乘 scale】線寬乘了而格沒乘的話，高解析度下虛線會
  // 變成一條幾乎連續的線
  ctx.lineWidth = LINK_WIDTH * L.scale
  ctx.setLineDash([4 * L.scale, 4 * L.scale])
  ctx.beginPath()
  ctx.moveTo(x + (dx / len) * gap, y + (dy / len) * gap); ctx.lineTo(tx, ty)
  ctx.stroke()
  ctx.setLineDash([])
}

/** 座艙裡的那一條，見 `HudFrame.linkAlpha` */
function drawSeatedLink(ctx: CanvasRenderingContext2D, L: HudLayout, f: HudFrame, gap: number): void {
  if (f.linkAlpha <= 0) return
  const before = ctx.globalAlpha
  ctx.globalAlpha = before * f.linkAlpha
  drawLink(
    ctx, L, L.cx + f.aimX * L.unit, L.cy - f.aimY * L.unit,
    L.cx + f.linkX * L.unit, L.cy - f.linkY * L.unit, gap * L.scale,
  )
  ctx.globalAlpha = before
}

/** 命中的 `X`，畫在 (nx, ny) */
function drawHitMark(ctx: CanvasRenderingContext2D, L: HudLayout, f: HudFrame, nx: number, ny: number): void {
  // 0（剛命中）→ 1（收縮走完）。之後停在 NEAR 直到標記消失。
  const elapsed = HIT_FLASH_SECONDS - f.hitFlash
  const t = Math.min(1, elapsed / HIT_X_SHRINK_SECONDS)
  const d = (HIT_X_FAR + (HIT_X_NEAR - HIT_X_FAR) * t) * L.scale
  const w = 3.5 * L.scale
  // 【黃而不是紅】紅是 HUD 上「你有麻煩」的顏色（失速的圓、受擊的邊框、
  // 敵機的框）。打中人是好事，用同一個紅會讓一個正面回饋長得像警告
  ctx.strokeStyle = HUD_COLORS.warn
  ctx.lineWidth = HIT_X_WIDTH * L.scale
  ctx.beginPath()
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    ctx.moveTo(nx + sx * d, ny + sy * d)
    ctx.lineTo(nx + sx * (d + w), ny + sy * (d + w))
  }
  ctx.stroke()
}

/** 座艙裡滑鼠指的方向：小圓點的半徑，與外面那圈過熱警示的半徑，px（未乘 `L.scale`） */
const SIGHTED_DOT_RADIUS = 2.2
const HEAT_RING_RADIUS = 9

/**
 * 座艙裡有瞄準具的機種：機首方向看瞄準具，不畫十字。滑鼠圓圈縮成一個點 —— 飛機自己飛過去，沒有它
 * 就不知道指到哪了；失速的變色跟著它走。
 *
 * 【過熱警示是點外面的一圈】十字不在了，而玩家的眼睛一直跟著這個點：黃 = 快過熱、紅色閃爍 = 打不出去。
 * 搖桿模式沒有點，畫在畫面中央
 */
function drawSightedAim(ctx: CanvasRenderingContext2D, L: HudLayout, f: HudFrame): void {
  const x = f.aimVisible ? L.cx + f.aimX * L.unit : L.cx
  const y = f.aimVisible ? L.cy - f.aimY * L.unit : L.cy
  drawSeatedLink(ctx, L, f, HEAT_RING_RADIUS)
  if (f.aimVisible) {
    ctx.fillStyle = stallColor(f)
    ctx.beginPath()
    ctx.arc(x, y, SIGHTED_DOT_RADIUS * L.scale, 0, Math.PI * 2)
    ctx.fill()
  }
  if (f.gunHeat === 'warn' || (f.gunHeat === 'hot' && f.gunHeatBlink)) {
    ctx.strokeStyle = f.gunHeat === 'hot' ? HUD_COLORS.danger : HUD_COLORS.warn
    ctx.lineWidth = CIRCLE_WIDTH * L.scale
    ctx.beginPath()
    ctx.arc(x, y, HEAT_RING_RADIUS * L.scale, 0, Math.PI * 2)
    ctx.stroke()
  }
  if (f.noseVisible && f.hitFlash > 0) {
    drawHitMark(ctx, L, f, L.cx + (f.noseX * L.width) / 2, L.cy - (f.noseY * L.height) / 2)
  }
}

/**
 * 滑鼠準星（圓）與飛機準星（十字）。兩者的分離距離就是「飛機跟不上意圖」的視覺化。
 *
 * 相機跟著瞄準點走，所以圓圈恆在畫面正中央，會漂的是十字。沒有可動範圍的
 * 邊界可畫——瞄準點不受任何夾制（見 input/aim.ts）。
 */
export function drawReticle(
  ctx: CanvasRenderingContext2D,
  L: HudLayout,
  f: HudFrame,
): void {
  if (f.stickMode) drawStickGauge(ctx, L, f)
  if (f.cockpitSight) {
    drawSightedAim(ctx, L, f)
    return
  }
  // 滑鼠準星（圓形）。接近失速時轉為警示色
  const mx = L.cx + f.aimX * L.unit
  const my = L.cy - f.aimY * L.unit
  if (f.aimVisible) {
    ctx.strokeStyle = stallColor(f)
    ctx.lineWidth = CIRCLE_WIDTH * L.scale
    ctx.beginPath()
    ctx.arc(mx, my, AIM_RADIUS * L.scale, 0, Math.PI * 2)
    ctx.stroke()
    drawSeatedLink(ctx, L, f, AIM_RADIUS)
  }

  // 飛機準星（十字），位於機首方向的投影處
  if (f.noseVisible) {
    const nx = L.cx + (f.noseX * L.width) / 2
    const ny = L.cy - (f.noseY * L.height) / 2
    const a = CROSS_REACH * L.scale
    const gap = CROSS_GAP * L.scale
    // 【前機槍的熱度】綠：冷；黃：快過熱，還能開火；紅：過熱打不出去，閃爍（`control/gunHeat.ts`）
    if (f.gunHeat !== 'hot' || f.gunHeatBlink) {
      ctx.strokeStyle = f.gunHeat === 'hot' ? HUD_COLORS.danger
        : f.gunHeat === 'warn' ? HUD_COLORS.warn : HUD_COLORS.primary
      ctx.lineWidth = CROSS_WIDTH * L.scale
      ctx.beginPath()
      ctx.moveTo(nx - a, ny); ctx.lineTo(nx - gap, ny)
      ctx.moveTo(nx + gap, ny); ctx.lineTo(nx + a, ny)
      ctx.moveTo(nx, ny - a); ctx.lineTo(nx, ny - gap)
      ctx.moveTo(nx, ny + gap); ctx.lineTo(nx, ny + a)
      ctx.stroke()
    }

    // 命中回饋：`X` 標記。血量在二戰題材上說不通——你看不出對方的結構
    // 完整度——所以回饋就是這個標記，那是這個世界裡真的存在的東西
    // （彈著的閃光）。0.15 s，期間再命中則重新計時（spec §8）。
    if (f.hitFlash > 0) drawHitMark(ctx, L, f, nx, ny)

    // 兩準星之間的連線，強化「跟不上」的感受。從十字的缺口邊緣畫起；兩者
    // 近到還沒出缺口時不畫 —— 那時本來就對準了
    if (f.aimVisible && !f.cockpit) drawLink(ctx, L, nx, ny, mx, my, gap)
  }
}
