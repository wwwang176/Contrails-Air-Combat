import type { Pilot } from './pilot'

/** 危險量表的旋鈕。防禦的進出門檻在 `RuleConfig.threatEnter`／`threatExit` */
export const DANGER = {
  /** 還沒被瞄準、但他已經在後面指著我：每秒最多漲多少 */
  tailRate: 0.22,
  /** 他還咬在後面時不會低於這裡。要高於 `threatExit`，低於 `threatEnter` */
  hold: 0.25,
  /** 他離開後方之後再守多久才算真的甩掉，s */
  clearSeconds: 0.8,
  /** 甩掉之後每秒退多少 */
  fall: 0.8,
  /** 正咬著人打的時候，危險要高出這麼多才放手 */
  shotCourage: 0.2,
  /** 他近到這裡就不逞強，m */
  courageRange: 450,
  /** 被打中之後多久內不逞強，s */
  hurtSeconds: 3,
} as const

/**
 * 危險量表：被瞄準立刻跟上，被打中直接滿，他真的離開後方才慢慢退。
 *
 * 【只會比瞬時的警戒更不肯放，不會更遲鈍】漲的那一邊永遠不低於瞬時值；唯一的
 * 例外是自己正有射擊機會、他還遠、又沒被打中的時候，那是飛行員想把這一輪打完。
 */
export class DangerGauge {
  level = 0
  private clear = Infinity
  private hurt = Infinity

  reset(): void { this.level = 0; this.clear = Infinity; this.hurt = Infinity }

  /**
   * @param danger 瞬時警戒，0..1
   * @param tail 他在我後半球、機頭大致指著我、而且在射得到的距離附近
   * @param nearness 他有多近多準，0..1，只在 `tail` 時讀
   */
  update(danger: number, tail: boolean, nearness: number, hit: boolean, dt: number, pilot: Pilot): number {
    this.hurt = hit ? 0 : this.hurt + dt
    if (tail) {
      this.clear = 0
      this.level = Math.min(1, this.level + DANGER.tailRate * nearness * dt / pilot.nerve)
    } else this.clear += dt
    if (this.clear > DANGER.clearSeconds) this.level -= DANGER.fall * dt
    else if (this.level > DANGER.hold) this.level = Math.max(DANGER.hold, this.level - DANGER.fall * 0.5 * dt)
    this.level = Math.max(this.level, danger, hit ? 1 : 0)
    return this.level
  }

  /** 交給規則層的值：正有射擊機會時打個折 */
  felt(shooting: boolean, range: number, pilot: Pilot): number {
    if (!shooting || range < DANGER.courageRange || this.hurt < DANGER.hurtSeconds) return this.level
    return Math.max(0, this.level - DANGER.shotCourage * pilot.nerve)
  }
}
