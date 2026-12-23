import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { maxRollRate } from '../analysis/envelope'
import { liftReference } from '../control/FlightDirector'
import { NO_INTERCEPT, solveLead } from '../world/lead'

/** 追瞄時預判的旋鈕 */
export const FORESEE = {
  /** 照這架飛機此刻的最大滾轉率滾到位要多久，提前其中幾成 */
  share: 0.25,
  /**
   * 最多提前到他前面幾度，rad。他從近處高速掠過時半秒就轉過去幾十度，那本來就跟不上；照著
   * 指的話飛機會丟下手上的動作（例如俯衝拉起）去滾轉
   */
  most: 10 * Math.PI / 180,
  /** 用多長一段航跡看出他正在怎麼轉，s */
  watch: 0.2,
  /** 多遠以內才用，m */
  far: 1600,
}

/** 記多少步；要裝得下最長的反應延遲加 `watch` */
const SLOTS = 320
const P = new Vector3(), V = new Vector3(), A = new Vector3(), OMEGA = new Vector3(), WANT = new Vector3(), UP = new Vector3()
const NOSE = new Vector3(), NOW = new Vector3()

/**
 * 追瞄時眼中的敵機：看到的是反應延遲之前的他，照他那時的動向推算到現在。
 *
 * 【可以預料的動作沒有延遲】他一路橫越、一路繞同一個圈，推算的就是他真正的位置，可以先到
 * 前面等他。他突然反轉的時候推算才會錯，錯的那一段正好是反應延遲。
 */
export class Foresight {
  private readonly track = new Float64Array(SLOTS * 6)
  private target: Aircraft | null = null
  private write = 0
  private count = 0
  /** 推算出來他現在的位置與速度 */
  readonly position = new Vector3()
  readonly velocity = new Vector3()
  /** 推算之後要瞄的方向，單位向量；`aim` 回傳 −1 時無意義 */
  readonly toward = new Vector3()

  reset(): void { this.target = null }

  /** 每個物理步呼叫一次。`lag` 是反應延遲，s。熱路徑，不配置 */
  watch(target: Aircraft, lag: number, dt: number): void {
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
      A.set(k[s + 3]! - k[e + 3]!, k[s + 4]! - k[e + 4]!, k[s + 5]! - k[e + 5]!).divideScalar((far - back) * dt)
      this.position.addScaledVector(this.velocity, t).addScaledVector(A, t * t / 2)
      this.velocity.addScaledVector(A, t)
    } else if (back > 0) this.position.addScaledVector(this.velocity, back * dt)
    this.write = (this.write + 1) % SLOTS
    this.count = Math.min(SLOTS - 1, this.count + 1)
  }

  private slot(back: number): number { return ((this.write - back + SLOTS) % SLOTS) * 6 }

  /**
   * 把 `aim` 移到「推算中的他，再過一小段時間」的方向；`lead` 是此刻真正的預瞄點。回傳
   * 提前幾秒，−1 = 沒有射擊解，`aim` 不動。
   *
   * 【提前多久】從現在的坡度滾到「跟著他一起轉」的坡度要多久，就照那個時間提前。少了它，
   * 他從左前方橫越到右前方時會一路帶著左坡度過去；對上的那一刻他正往右跑，滾回來的一兩秒
   * 他已經跑掉二十幾度。坡度對了提前量自己變成 0，不會瞄到他前面去。滾轉率隨機種、高度與
   * 速度變，提前量跟著變。
   */
  aim(self: Aircraft, lead: Vector3, aim: Vector3): number {
    const v = self.state.velocity, bullet = self.spec.battery.sight.muzzleVelocity
    P.copy(this.position).sub(self.state.position)
    V.copy(this.velocity).sub(v)
    // 視線轉多快 → 跟著他轉要的升力方向
    OMEGA.crossVectors(P, V).divideScalar(Math.max(1, P.lengthSq()))
    let seconds = 0
    if (liftReference(OMEGA, v, self.spec.limits.gPositive, WANT)) {
      NOSE.set(0, 0, -1).applyQuaternion(self.state.orientation)
      UP.set(0, 1, 0).applyQuaternion(self.state.orientation)
      WANT.addScaledVector(NOSE, -WANT.dot(NOSE))
      if (WANT.lengthSq() > 1e-6) {
        seconds = Math.min(FORESEE.most / Math.max(1e-3, OMEGA.length()), UP.angleTo(WANT) * FORESEE.share
          / Math.max(0.3, maxRollRate(self.spec, self.state.position.y, Math.max(40, v.length()))))
      }
    }
    P.addScaledVector(V, seconds)
    if (P.lengthSq() < 1 || solveLead(P, V, bullet, WANT) === NO_INTERCEPT) return -1
    this.toward.copy(WANT).normalize()
    // 【只移動、不取代】原本的瞄準方向可能刻意偏前或偏後，那是別的地方決定的
    aim.add(WANT).sub(NOW.copy(lead).normalize()).normalize()
    return seconds
  }
}
