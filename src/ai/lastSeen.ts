import { hypot2 } from '../core/math'
import { Quaternion, Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import type { FlightState } from '../physics/types'
import type { SkySight } from '../world/skySight'
import { AWARENESS } from './awareness'

/** 跟丟之後的旋鈕 */
export const LAST_SEEN = {
  /** 地面管制多久報一次遠處的敵機、跟丟多久之後近的也報，s */
  control: 5, desperate: 20,
  /** 找不到之後在那一帶繞多大的圈，m */
  circle: 1200,
  /** 猜的位置離地面至少多高，m */
  floor: 200,
}

const DIR = new Vector3(), POS = new Vector3(), VEL = new Vector3(), YAW = new Quaternion(), PITCH = new Quaternion()
const UP = new Vector3(0, 1, 0), RIGHT = new Vector3(1, 0, 0)

/**
 * 手上這個目標最後在哪裡看到。看不到的時候 `view` 給的是一架「猜的飛機」：從最後看到的位置照當時的
 * 速度直飛，過了 `AWARENESS.recall` 秒就在那一帶繞圈。
 *
 * 【不把真正的位置交出去】只停火、照樣讀真正的位置的話，他在雲裡每個彎都跟得上，躲了等於沒躲
 */
export class LastSeen {
  /** 此刻親眼看得到 */
  seen = true
  private target: Aircraft | null = null
  private ghost: Aircraft | null = null
  /** 那一筆位置是幾秒時的 */
  private at = -Infinity
  private lostAt = -Infinity
  private readonly position = new Vector3()
  private readonly velocity = new Vector3()
  private readonly state: FlightState = {
    position: new Vector3(), velocity: new Vector3(), orientation: new Quaternion(), angularVelocity: new Vector3(),
  }

  reset(): void { this.seen = true; this.target = null; this.ghost = null; this.at = this.lostAt = -Infinity }

  /** 看不到、也太久沒有新消息：說不出他在哪裡了 */
  gone(now: number): boolean { return !this.seen && now - this.at > AWARENESS.recall }

  /**
   * 10 Hz，挑完目標之後。
   *
   * @param hidden 此刻看不到他
   * @param near 第幾架隊友離我多遠，m
   */
  look(self: Aircraft, target: Aircraft | null, index: number, me: number, hidden: boolean, sky: SkySight | null, near: (by: number) => number): void {
    if (sky === null || target === null) { this.reset(); return }
    const s = target.state, now = sky.time, fresh = target !== this.target
    if (fresh) { this.target = target; this.ghost = null; this.at = -Infinity; this.lostAt = now }
    if (!hidden) {
      this.seen = true; this.lostAt = now
      this.note(s.position, s.velocity, now)
      if (index >= 0) sky.report(index, me, s.position, s.velocity)
      return
    }
    this.seen = false
    const t = index < 0 ? -Infinity : sky.heard(index, near, POS, VEL)
    if (t > this.at) this.note(POS, VEL, t)
    // 【太遠的、找太久的由地面管制報】少了它，他飛走之後這一架會永遠在原地繞
    const far = s.position.distanceTo(self.state.position) > AWARENESS.far
    if (now - this.at > LAST_SEEN.control && (far || this.at === -Infinity || now - this.lostAt > LAST_SEEN.desperate)) {
      this.note(s.position, s.velocity, now); this.lostAt = now
    }
  }

  private note(position: Vector3, velocity: Vector3, at: number): void {
    this.position.copy(position); this.velocity.copy(velocity); this.at = at
  }

  /** 每個物理步。看得到就是他本人，看不到就是猜的那一架 */
  view(target: Aircraft, now: number, floor: number): Aircraft {
    if (this.seen || target !== this.target) return target
    const s = this.state, age = Math.max(0, now - this.at), straight = Math.min(age, AWARENESS.recall), v = this.velocity
    s.position.copy(this.position).addScaledVector(v, straight)
    s.velocity.copy(v)
    if (age > straight) {
      // 往右繞一圈，圓與直飛的那一段相切
      const flat = Math.max(60, hypot2(v.x, v.z)), a = (age - straight) * flat / LAST_SEEN.circle, x = v.x / flat, z = v.z / flat
      s.position.x += LAST_SEEN.circle * (x * Math.sin(a) - z * (1 - Math.cos(a)))
      s.position.z += LAST_SEEN.circle * (z * Math.sin(a) + x * (1 - Math.cos(a)))
      s.velocity.set(flat * (x * Math.cos(a) - z * Math.sin(a)), 0, flat * (z * Math.cos(a) + x * Math.sin(a)))
    }
    if (s.position.y < floor + LAST_SEEN.floor) { s.position.y = floor + LAST_SEEN.floor; s.velocity.y = Math.max(0, s.velocity.y) }
    DIR.copy(s.velocity)
    if (DIR.lengthSq() < 1) DIR.set(0, 0, -1)
    DIR.normalize()
    s.orientation.copy(YAW.setFromAxisAngle(UP, Math.atan2(-DIR.x, -DIR.z))).multiply(PITCH.setFromAxisAngle(RIGHT, Math.asin(Math.max(-1, Math.min(1, DIR.y)))))
    // 只換運動狀態，機種與其他資料照他本人的
    this.ghost ??= Object.create(target, { state: { value: s } }) as Aircraft
    return this.ghost
  }
}
