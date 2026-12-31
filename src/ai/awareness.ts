import { Quaternion, Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { GAUGES } from './gauges'
import type { Pilot } from './pilot'

const RAD = Math.PI / 180

/** 察覺量表的旋鈕，單位 s：從完全不知道到發現要多久 */
export const AWARENESS = {
  /** 前方與側面看得到的範圍，離機頭幾度以內；到 `behind` 完全是死角 */
  sight: 110 * RAD, behind: 150 * RAD,
  /** 座艙的上下死角，離機翼平面幾度：從前一個數字開始變差，到後一個最差 */
  above: 55 * RAD, zenith: 85 * RAD, below: 25 * RAD, belly: 60 * RAD,
  /** 正上方最差只算半個死角：抬頭看得到，只是很少往那裡看；機腹底下完全看不到 */
  overhead: 0.5,
  /** 正後方要比剛進死角的地方慢幾倍 */
  deep: 1.6,
  sightSeconds: 0.3,
  /** 前方超過 `clear` 之後越遠越慢，到 `far` 要 `farSeconds`；更遠的靠地面管制報位置 */
  clear: 1500, far: 4000, farSeconds: 2.5,
  /** 後方貼近與遠處各要多久；中間照距離內插 */
  rearNear: 2.4, rearFar: 7, rearRange: 1200,
  /** 附近有隊友時縮短成這個比例：有人會喊 */
  warned: 0.65,
  /** 他對著我開火：看到曳光 */
  tracer: 0.1,
  /** 沒在看也沒被打之後，多久忘掉 */
  forget: 8,
  /** 看不到之後多久內還說得出他大概在哪裡：挑目標只挑這些 */
  recall: 5,
} as const

const FWD = new Vector3()
const LOS = new Vector3()
const TURN = new Quaternion()

/** 由 `from` 到 `to` 線性升到 1，兩端夾住 */
function ramp(x: number, from: number, to: number): number { return Math.max(0, Math.min(1, (x - from) / (to - from))) }

/** 他在我座艙視線的多死角，0（看得清楚）..1（完全看不到）。看的是機體方向：壓著坡度時死角跟著轉 */
export function blindSpot(self: Aircraft, enemy: Aircraft): number {
  LOS.copy(enemy.state.position).sub(self.state.position)
  const range = LOS.length()
  if (range < 1) return 0
  LOS.divideScalar(range).applyQuaternion(TURN.copy(self.state.orientation).invert())
  const off = Math.acos(Math.max(-1, Math.min(1, -LOS.z))), up = Math.asin(Math.max(-1, Math.min(1, LOS.y)))
  return Math.max(
    ramp(off, AWARENESS.sight, AWARENESS.behind),
    ramp(up, AWARENESS.above, AWARENESS.zenith) * AWARENESS.overhead,
    ramp(-up, AWARENESS.below, AWARENESS.belly),
  )
}

/** 對每一架敵機各記一格「發現了沒有」，0..1 */
export class Awareness {
  private seen = new Float32Array(0)
  /** 多久沒看到他了，s；要先發現過 */
  private lost = new Float32Array(0)

  reset(): void { this.seen.fill(0); this.lost.fill(Infinity) }

  /**
   * 說得出他此刻大概在哪裡：最近幾秒在前方或側面看到過，或他正瞄著我。比 `noticed` 嚴：
   * 身後的人就算知道有他，也不會丟下眼前的去找他
   */
  tracked(index: number): boolean { return this.noticed(index) && (this.lost[index] ?? 0) < AWARENESS.recall }

  /** 上一次 `observe` 之後，知不知道他在。還沒看過的當作知道 */
  noticed(index: number): boolean { return (this.seen[index] ?? 1) >= 1 }

  /**
   * 10 Hz，對每一架敵機呼叫一次。回傳現在知不知道他在。
   *
   * @param aimed 他正瞄著我（警戒大於 0）
   * @param firing 他正在開火
   * @param hit 我剛被打中：正在瞄我的當場發現
   * @param veil 太陽或雲讓他多難看到，0..1；1 = 完全看不到
   */
  observe(
    index: number, capacity: number, self: Aircraft, enemy: Aircraft, range: number,
    aimed: boolean, firing: boolean, hit: boolean, mates: boolean, dt: number, pilot: Pilot, veil = 0,
  ): boolean {
    if (pilot.vigilance === Infinity) return true
    if (this.seen.length < capacity) {
      const grown = new Float32Array(capacity)
      grown.set(this.seen)
      this.seen = grown
      const lost = new Float32Array(capacity).fill(Infinity)
      lost.set(this.lost)
      this.lost = lost
    }
    let level = this.seen[index]!
    this.lost[index] = this.lost[index]! + dt
    if (veil >= 1 && !(aimed && hit)) {
      // 剛剛還看得到的，過幾秒才算跟丟
      if (level < 1) level = Math.max(0, level - dt / AWARENESS.forget)
      else if (this.lost[index]! > AWARENESS.recall) { level = 0; this.lost[index] = 0 }
      this.seen[index] = level
      return level >= 1
    }
    if (aimed) this.lost[index] = 0
    if (aimed && hit) level = 1
    else {
      let blind: number
      if (GAUGES.blind > 0) blind = blindSpot(self, enemy)
      else {
        FWD.set(0, 0, -1).applyQuaternion(self.state.orientation)
        LOS.copy(enemy.state.position).sub(self.state.position)
        blind = range > 1 && FWD.angleTo(LOS) < AWARENESS.sight ? 0 : 1
      }
      if (blind < 0.5) this.lost[index] = 0
      // 【進了死角就會跟丟】他沒瞄著我的話，過幾秒要重新回頭找到他才算知道。少了這一段，
      // 發現過一次的人在身後永遠躲不掉，偷襲只有第一次有機會
      else if (GAUGES.blind > 0 && level >= 1 && this.lost[index]! > AWARENESS.recall) { level = 0; this.lost[index] = 0 }
      const deep = GAUGES.blind > 0 ? 1 + (AWARENESS.deep - 1) * blind : 1
      const slow = GAUGES.sight * Math.max(0, Math.min(1, (range - AWARENESS.clear) / (AWARENESS.far - AWARENESS.clear)))
      const clear = AWARENESS.sightSeconds + (AWARENESS.farSeconds - AWARENESS.sightSeconds) * slow
      let seconds: number
      if (aimed && firing) seconds = AWARENESS.tracer
      else if (blind <= 0) seconds = clear
      else if (blind < 1 || range < AWARENESS.rearRange * 1.5) {
        const far = Math.min(1, range / AWARENESS.rearRange)
        let rear = (AWARENESS.rearNear + (AWARENESS.rearFar - AWARENESS.rearNear) * far) / pilot.vigilance * deep
        if (mates) rear *= AWARENESS.warned
        seconds = clear + (Math.max(clear, rear) - clear) * blind
      } else seconds = -AWARENESS.forget
      level += seconds > 0 ? dt / seconds * (1 - veil) : dt / seconds
    }
    this.seen[index] = level < 0 ? 0 : level > 1 ? 1 : level
    return level >= 1
  }
}
