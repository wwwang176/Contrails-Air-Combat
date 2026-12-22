import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import type { Pilot } from './pilot'

const RAD = Math.PI / 180

/** 察覺量表的旋鈕，單位 s：從完全不知道到發現要多久 */
export const AWARENESS = {
  /** 前方與側面看得到的範圍，離機頭幾度以內 */
  sight: 110 * RAD,
  sightSeconds: 0.3,
  /** 後方貼近與遠處各要多久；中間照距離內插 */
  rearNear: 1.2, rearFar: 3.5, rearRange: 1200,
  /** 附近有隊友時縮短成這個比例：有人會喊 */
  warned: 0.65,
  /** 他對著我開火：看到曳光 */
  tracer: 0.1,
  /** 沒在看也沒被打之後，多久忘掉 */
  forget: 8,
} as const

const FWD = new Vector3()
const LOS = new Vector3()

/** 對每一架敵機各記一格「發現了沒有」，0..1 */
export class Awareness {
  private seen = new Float32Array(0)

  reset(): void { this.seen.fill(0) }

  /** 上一次 `observe` 之後，知不知道他在。還沒看過的當作知道 */
  noticed(index: number): boolean { return (this.seen[index] ?? 1) >= 1 }

  /**
   * 10 Hz，對每一架敵機呼叫一次。回傳現在知不知道他在。
   *
   * @param aimed 他正瞄著我（警戒大於 0）
   * @param firing 他正在開火
   * @param hit 我剛被打中：正在瞄我的當場發現
   */
  observe(
    index: number, capacity: number, self: Aircraft, enemy: Aircraft, range: number,
    aimed: boolean, firing: boolean, hit: boolean, mates: boolean, dt: number, pilot: Pilot,
  ): boolean {
    if (pilot.vigilance === Infinity) return true
    if (this.seen.length < capacity) {
      const grown = new Float32Array(capacity)
      grown.set(this.seen)
      this.seen = grown
    }
    let level = this.seen[index]!
    if (aimed && hit) level = 1
    else {
      FWD.set(0, 0, -1).applyQuaternion(self.state.orientation)
      LOS.copy(enemy.state.position).sub(self.state.position)
      const front = range > 1 && FWD.angleTo(LOS) < AWARENESS.sight
      let seconds: number
      if (aimed && firing) seconds = AWARENESS.tracer
      else if (front) seconds = AWARENESS.sightSeconds
      else if (range < AWARENESS.rearRange * 1.5) {
        const far = Math.min(1, range / AWARENESS.rearRange)
        seconds = (AWARENESS.rearNear + (AWARENESS.rearFar - AWARENESS.rearNear) * far) / pilot.vigilance
        if (mates) seconds *= AWARENESS.warned
      } else seconds = -AWARENESS.forget
      level += dt / seconds
    }
    this.seen[index] = level < 0 ? 0 : level > 1 ? 1 : level
    return level >= 1
  }
}
