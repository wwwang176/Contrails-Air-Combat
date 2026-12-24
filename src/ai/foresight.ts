import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { maxLoadFactorAero, maxRollRate, rollSeconds } from '../analysis/envelope'
import { bankToward, createBankAttitude } from '../control/bankAttitude'
import { liftReference } from '../control/FlightDirector'
import { NO_INTERCEPT, solveLead } from '../world/lead'

/** 追瞄時預判的旋鈕 */
export const FORESEE = {
  /**
   * 離遇上他還剩多久就開始滾向他要去的那一側：這架飛機此刻滾半圈要的時間的幾成。大了滾得
   * 早、遇上時坡度最正，但機鼻太早不再迎向他，晚一點才對上
   */
  ahead: 0.4,
  /** 機鼻自己正往他靠的那一份算幾成；不算的話會低估多快遇上，滾得太晚 */
  own: 0.7,
  /**
   * 機背還沒滾到要朝的方向時，機鼻多瞄他前面一點：滾完剩下那段要的時間的幾成。滾到位之前拉桿
   * 帶不動機鼻往他要去的方向走，只瞄他現在的位置會一路慢半拍
   */
  share: 0.25,
  /** 最多瞄他前面多少，rad。近處高速掠過的目標不設限會叫飛機指到他前面幾十度 */
  most: 10 * Math.PI / 180,
  /** 用多長一段航跡看出他正在怎麼轉，s */
  watch: 0.2,
  /**
   * 他正在轉彎的那一份算進去幾成，再乘上每個人的眼力（`Pilot.eye`）。難度旋鈕：低了，轉彎
   * 閃躲的人比較難打；直飛與直線橫越的人不受影響
   */
  read: 0.5,
  /** 多遠以內才用，m */
  far: 1600,
}

/** 記多少步；要裝得下最長的反應延遲加 `watch` */
const SLOTS = 320
const P = new Vector3(), V = new Vector3(), A = new Vector3(), TURN = new Vector3(), NOSE = new Vector3(), NOW = new Vector3()
const BANK = createBankAttitude()

/**
 * 追瞄時眼中的敵機：看到的是反應延遲之前的他，照他那時的動向推算到現在。
 *
 * 【直線飛的沒有延遲】他一路橫越，推算的就是他真正的位置，可以先到前面等他。他在轉彎時只看
 * 得出 `read` 那幾成，瞄點落在轉彎的外側；他突然反轉的時候還要再錯一段反應延遲。
 */
export class Foresight {
  private readonly track = new Float64Array(SLOTS * 6)
  private target: Aircraft | null = null
  private write = 0
  private count = 0
  /** 推算出來他現在的位置與速度 */
  readonly position = new Vector3()
  readonly velocity = new Vector3()
  /** 照推算要瞄的方向，單位向量；`aim` 回傳 false 時無意義 */
  readonly toward = new Vector3()
  /** 機背要朝的方向，單位向量；`aim` 回傳 false 時無意義 */
  readonly lift = new Vector3()

  reset(): void { this.target = null }

  /** 每個物理步呼叫一次。`lag` 是反應延遲，s；`read` 是他的轉彎算進去幾成。熱路徑，不配置 */
  watch(target: Aircraft, lag: number, dt: number, read = 1): void {
    const p = target.state.position, v = target.state.velocity, k = this.track
    if (target !== this.target) { this.target = target; this.write = 0; this.count = 0 }
    const o = this.write * 6
    k[o] = p.x; k[o + 1] = p.y; k[o + 2] = p.z; k[o + 3] = v.x; k[o + 4] = v.y; k[o + 5] = v.z
    const span = Math.max(1, Math.round(FORESEE.watch / dt)), back = Math.min(this.count, SLOTS - 1 - span, Math.round(lag / dt))
    const s = this.slot(back)
    this.position.set(k[s]!, k[s + 1]!, k[s + 2]!); this.velocity.set(k[s + 3]!, k[s + 4]!, k[s + 5]!)
    const far = Math.min(this.count, back + span)
    if (back > 0 && far > back) {
      const e = this.slot(far), t = back * dt
      A.set(k[s + 3]! - k[e + 3]!, k[s + 4]! - k[e + 4]!, k[s + 5]! - k[e + 5]!).multiplyScalar(read / ((far - back) * dt))
      this.position.addScaledVector(this.velocity, t).addScaledVector(A, t * t / 2)
      this.velocity.addScaledVector(A, t)
    } else if (back > 0) this.position.addScaledVector(this.velocity, back * dt)
    this.write = (this.write + 1) % SLOTS
    this.count = Math.min(SLOTS - 1, this.count + 1)
  }

  private slot(back: number): number { return ((this.write - back + SLOTS) % SLOTS) * 6 }

  /**
   * 把 `aim` 移到推算中的他，並算出機背要朝哪（`lift`）；`lead` 是此刻真正的預瞄點。
   * 回傳 false = 沒有射擊解，`aim` 不動。
   *
   * 【機背朝哪】要的轉動 = 他在我眼前移動的速度 + 機鼻離他還差的角度 ÷ 時間。他還在左邊、正往
   * 右飛時兩份方向相反：差得多就先往左迎，快遇上時抵銷、拉平，遇上的那一刻只剩往右，順著他
   * 拉就一直貼著。時間由滾轉率算出，滾得慢的飛機早一點換邊。
   *
   * 【他橫移得慢就不會滾滿】換成升力方向時把重力算進去，用不到多少過載的轉彎坡度自然小。
   *
   * 熱路徑，不配置。
   */
  aim(self: Aircraft, lead: Vector3, aim: Vector3): boolean {
    const v = self.state.velocity, speed = v.length(), y = self.state.position.y, muzzle = self.spec.battery.sight.muzzleVelocity
    P.copy(this.position).sub(self.state.position)
    V.copy(this.velocity).sub(v)
    if (P.lengthSq() < 1 || solveLead(P, V, muzzle, this.toward) === NO_INTERCEPT) return false
    this.toward.normalize()

    TURN.crossVectors(P, V).divideScalar(P.lengthSq())
    const across = TURN.length()
    TURN.multiplyScalar(1 + FORESEE.own)
    // 機鼻自己轉多快，去掉滾轉那一份
    TURN.addScaledVector(NOW.copy(self.state.angularVelocity).setZ(0).applyQuaternion(self.state.orientation), -FORESEE.own)
    NOSE.set(0, 0, -1).applyQuaternion(self.state.orientation)
    TURN.addScaledVector(NOW.crossVectors(NOSE, this.toward), 1 / (FORESEE.ahead * rollSeconds(self.spec, y, speed, Math.PI)))
    if (liftReference(TURN, v, Math.min(self.spec.limits.gPositive, maxLoadFactorAero(self.spec, y, speed)), this.lift)) {
      const left = bankToward(self.state.orientation, this.lift, BANK), seconds = Math.min(
        FORESEE.most / Math.max(1e-3, across), Math.abs(left.angle) * FORESEE.share / Math.max(0.3, maxRollRate(self.spec, y, speed)),
      )
      if (solveLead(P.addScaledVector(V, seconds), V, muzzle, NOW) !== NO_INTERCEPT) this.toward.copy(NOW).normalize()
    } else this.lift.set(0, 0, 0)
    // 【只移動、不取代】原本的瞄準方向可能刻意偏前或偏後，那是別的地方決定的
    aim.add(this.toward).sub(NOW.copy(lead).normalize()).normalize()
    return true
  }
}
