import type { Pilot } from './pilot'

/** 戰意量表的旋鈕 */
export const RESOLVE = {
  /** 血量低於這個比例開始想走，每秒最多漲多少 */
  hurtBelow: 0.45, hurtRate: 0.12,
  /** 附近每多一個朝我飛來的敵人（扣掉隊友）每秒漲多少 */
  outnumberedRate: 0.03,
  /** 能量比對方低這麼多（m）開始算吃虧，每秒最多漲多少 */
  energyBelow: -500, energyRate: 0.05,
  /** 沒有上面任何一項時每秒退多少 */
  calm: 0.08,
  /** 有射擊機會時每秒退多少 */
  shotRelief: 0.4,
  /** 退到這裡就回去打 */
  resume: 0.35,
  /** 保底：一次最多離開多久、回來之後多久內不再離開，s */
  leaveMax: 18, cooldown: 40,
} as const

/** 戰意量表：受傷、寡不敵眾、能量見底時越來越想先離開，滿了就脫離去恢復 */
export class Resolve {
  level = 0
  leaving = false
  private time = 0
  private rest = 0

  reset(): void { this.level = 0; this.leaving = false; this.time = 0; this.rest = 0 }

  /**
   * 10 Hz。
   *
   * @param health 剩餘血量比例
   * @param odds 附近朝我飛來的敵人減掉隊友（自己不算）
   * @param energy 能量優勢，m
   * @param nearest 最近敵機的距離，m
   * @param chased 附近有沒有敵機朝我飛來
   *
   * 【沒人追就不走，正在走的馬上結束】少了它，對頭交錯之後兩架背對背飛，每秒差三百
   * 公尺，離開的條件還沒滿足人已經在三公里外
   */
  update(
    health: number, odds: number, energy: number, nearest: number, shooting: boolean, dt: number, pilot: Pilot,
    chased = true,
  ): boolean {
    this.rest = Math.max(0, this.rest - dt)
    if (this.leaving) {
      this.time += dt
      if (nearest > 1500) this.level -= dt * 0.12
      if (!chased || this.level <= RESOLVE.resume || this.time > RESOLVE.leaveMax) {
        this.leaving = false; this.rest = RESOLVE.cooldown; this.level = 0
      }
      return this.leaving
    }
    let rate = 0
    if (health < RESOLVE.hurtBelow) rate += RESOLVE.hurtRate * (1 - health / RESOLVE.hurtBelow)
    if (odds > 1) rate += RESOLVE.outnumberedRate * (odds - 1)
    if (energy < RESOLVE.energyBelow) rate += RESOLVE.energyRate * Math.min(1, energy / RESOLVE.energyBelow - 1)
    this.level += (rate > 0 ? rate / pilot.nerve : -RESOLVE.calm) * dt
    if (shooting) this.level -= RESOLVE.shotRelief * dt
    this.level = Math.max(0, Math.min(1, this.level))
    if (this.level >= 1 && this.rest === 0 && chased) { this.leaving = true; this.time = 0 }
    return this.leaving
  }
}
