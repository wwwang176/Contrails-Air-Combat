import type { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { maxLoadFactorAero } from '../analysis/envelope'
import { G0, hypot2 } from '../core/math'
import { DEFAULT_SAFETY, recoveryClearance } from './safety'

/** 俯角上限的旋鈕 */
export const DIVE_LIMIT = {
  /** 俯到那個角度之後，留幾秒瞄準、開火才拉起，s */
  lead: 2.5,
  /** 拉起只用拉得到的過載的幾成；用滿的話，滾平與建立過載的時間都不夠 */
  pull: 0.8,
  /** 俯角的正弦超過上限多少時，完全照目前航向拉起、不管左右 */
  over: 0.15,
}

/** 拉起的弧，m：垂直俯衝拉平要用掉的高度，俯角 γ 時乘 (1 − cos γ) */
function arc(v: number, n: number): number {
  // 太慢、拉不動時當成只拉得到 1.2 G：公式在 1 G 是無限大
  const g = Math.max(1.2, n * DIVE_LIMIT.pull)
  return DEFAULT_SAFETY.factor * v * v / (G0 * Math.sqrt(g * g - 1))
}

/** 以速度 `v`、航跡的垂直分量 `dy` 往下，拉平要用掉幾公尺 */
export function pullOut(v: number, dy: number, n: number): number {
  return dy < 0 ? arc(v, n) * (1 - Math.sqrt(Math.max(0, 1 - dy * dy))) : 0
}

/**
 * 以速度 `v`、離地 `height`（先扣掉固定餘裕），最陡能往下幾度還來得及打完再拉起；
 * 回傳俯角的正弦，0..1，1 = 垂直也行。`n` 是拉得到的過載。
 *
 * 俯角 γ 要用掉的高度 = 拉起的弧 `A·(1 − cos γ)`（與防墜同一條公式）+ 打的那幾秒
 * `B·sin γ`，反過來解 γ。
 *
 * 【為什麼用要去的俯角算下沉，不用此刻的】平飛時此刻不下沉，會放行很陡的俯角，等真的
 * 俯下去高度已經不夠了
 *
 * 熱路徑，不配置。
 */
export function steepest(v: number, n: number, height: number): number {
  if (!(height > 0)) return 0
  const A = arc(v, n), B = v * DIVE_LIMIT.lead
  if (height >= A + B) return 1
  return Math.max(0, Math.sin(Math.acos((A - height) / Math.sqrt(A * A + B * B)) - Math.atan2(B, A)))
}

/**
 * 瞄準方向太陡就抬到拉得起來的俯角，寫回 `out`。(dx, dy, dz) 是此刻的航跡方向，都是單位向量。
 * 推算與實際飛行用同一把尺，推算才算數。
 *
 * 【航跡已經比上限陡時，左右跟著收回航向】這時他多半在正下方，左右方向轉得飛快；照著指的話
 * 飛機忙著滾轉，拉不起來
 */
export function limitAim(
  out: { x: number; y: number; z: number }, dx: number, dy: number, dz: number, v: number, n: number, height: number,
): void {
  if (!(out.y < 0)) return
  const s = steepest(v, n, height)
  if (-out.y <= s) return
  const level = Math.sqrt(dx * dx + dz * dz), side = hypot2(out.x, out.z)
  let x = side > 1e-3 ? out.x / side : 0, z = side > 1e-3 ? out.z / side : 0
  if (level > 1e-3) {
    const w = side > 1e-3 ? Math.max(0, Math.min(1, (-dy - s) / DIVE_LIMIT.over)) : 1
    x += (dx / level - x) * w; z += (dz / level - z) * w
  }
  const h = Math.sqrt(x * x + z * z)
  if (h < 1e-3) return
  const c = Math.sqrt(1 - s * s) / h
  out.x = x * c; out.y = -s; out.z = z * c
}

/**
 * 把這一步的瞄準點抬到拉得起來的俯角。
 *
 * 【少了它會怎樣】敵機在正下方低處時會直直往下指著他，轉到一半就輪到防墜搶走操縱：
 * 收油門硬拉起來，一槍沒開，高度和速度都沒了
 */
export function limitDive(self: Aircraft, floor: number, aim: Vector3): void {
  if (!(aim.y < 0)) return
  const u = self.state.velocity, v = Math.max(1, u.length()), y = self.state.position.y
  const n = Math.min(maxLoadFactorAero(self.spec, y, v), self.spec.limits.gPositive)
  limitAim(aim, u.x / v, u.y / v, u.z / v, v, n, y - floor - recoveryClearance(self.spec))
}
