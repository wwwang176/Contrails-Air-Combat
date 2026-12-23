import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { G0 } from '../core/math'
import type { Pilot } from './pilot'

const LOS = new Vector3(), SPIN = new Vector3(), LIFT = new Vector3(), TURN = new Vector3()

/**
 * 他的機頭相對於我掃得多快，弧度/秒：他航跡的轉動減掉「一直指著我」需要的轉動。
 * 0 = 穩穩跟著我；路過、交錯時很大
 */
export function sweepRate(enemy: Aircraft, self: Aircraft): number {
  const v = enemy.state.velocity
  LOS.copy(self.state.position).sub(enemy.state.position)
  SPIN.copy(self.state.velocity).sub(v)
  SPIN.crossVectors(LOS, SPIN).divideScalar(Math.max(1, LOS.lengthSq()))
  LIFT.set(0, 1, 0).applyQuaternion(enemy.state.orientation).multiplyScalar(enemy.diag.loadFactor * G0)
  LIFT.y -= G0
  return SPIN.sub(TURN.crossVectors(v, LIFT).divideScalar(Math.max(1, v.lengthSq()))).length()
}

/** 危險量表的旋鈕。防禦的進出門檻在 `RuleConfig.threatEnter`／`threatExit` */
export const DANGER = {
  /**
   * 他的機頭從我身上掃過去時，每掃快 1 弧度/秒，漲滿就多要幾秒。穩穩停在我身上的當步就滿；
   * 一掃而過的漲不到要防禦的程度。咬在後面的人不算掃過，機頭擺來擺去也當步就滿
   */
  glance: 8,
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
}

/**
 * 危險量表：被穩穩瞄準立刻跟上，被打中直接滿，他真的離開後方才慢慢退。
 *
 * 【只會比瞬時的警戒更不肯放，不會更遲鈍】漲的那一邊跟著瞬時值，有兩個例外。機頭只是
 * 掃過我的漲得慢：少了這一項，路過的人每掃一下就丟下手上的事去閃，一秒後又回來，機頭
 * 上下晃。自己正有射擊機會、他還遠、又沒被打中的時候打個折，那是想把這一輪打完。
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
   * @param sweep 他的機頭掃過我多快，弧度/秒（`sweepRate`）
   */
  update(danger: number, tail: boolean, nearness: number, hit: boolean, dt: number, pilot: Pilot, sweep = 0): number {
    this.hurt = hit ? 0 : this.hurt + dt
    if (tail) {
      this.clear = 0
      this.level = Math.min(1, this.level + DANGER.tailRate * nearness * dt / pilot.nerve)
    } else this.clear += dt
    // 【漲的時候不退】退得比掃過時漲得快，一起算就永遠漲不起來
    if (hit) this.level = 1
    else if (danger > this.level) {
      const seconds = tail ? 0 : DANGER.glance * sweep * pilot.nerve
      this.level = seconds > 0 ? Math.min(danger, this.level + danger * dt / seconds) : danger
    } else if (this.clear > DANGER.clearSeconds) this.level = Math.max(danger, this.level - DANGER.fall * dt)
    else if (this.level > DANGER.hold) this.level = Math.max(DANGER.hold, danger, this.level - DANGER.fall * 0.5 * dt)
    return this.level
  }

  /** 交給規則層的值：正有射擊機會時打個折 */
  felt(shooting: boolean, range: number, pilot: Pilot): number {
    if (!shooting || range < DANGER.courageRange || this.hurt < DANGER.hurtSeconds) return this.level
    return Math.max(0, this.level - DANGER.shotCourage * pilot.nerve)
  }
}
