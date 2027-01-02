import { hypot2 } from '../core/math'
import type { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { bestSustainedTurnRateCached, bestSustainedTurnSpeedCached } from '../analysis/envelope'
import type { DangerField } from './dangerField'
import type { Pilot } from './pilot'

/** 挑地面與海上目標的旋鈕。代價一律換算成秒，最小的那一個最值得打 */
export const ROUTE_COST = {
  /** 沿路與打完離開時在防空區或敵機槍口前，每一秒算幾秒 */
  danger: 2,
  /** 飛過目標之後還要算幾秒：打完不會立刻脫離那一帶 */
  after: 6,
  /** 這一趟分成幾點來看危險 */
  samples: 10,
  /** 通過目標上空的高度，m；進場時由現在的高度降到這裡 */
  pass: 150,
  /** 手上那一個少算幾秒，差不多的兩個之間才不會換來換去 */
  keep: 3,
}

/**
 * 去打一個地面或海上目標要多少代價，s：轉過去＋飛過去＋這一趟待在危險裡的時間。
 *
 * 【只在同順位的目標之間比】任務指定的、比較值錢的由呼叫端先篩過；代價再高也不會改打
 * 別種目標，更不會變成不打。
 *
 * 【少了危險這一項會怎樣】只挑最近的，會先飛進高砲中間去打最近那一台，旁邊沒有防空的
 * 留到最後
 */
export class RouteCost {
  private self: Aircraft | null = null
  private pilot: Pilot | null = null

  constructor(private readonly zones: DangerField) {}

  from(self: Aircraft, pilot: Pilot): this { this.self = self; this.pilot = pilot; return this }

  /** 打 `target` 的代價；一超過 `limit` 就不再往下算 */
  seconds(target: Vector3, limit = Infinity): number {
    const C = ROUTE_COST, self = this.self!, p = self.state.position, v = self.state.velocity
    const dx = target.x - p.x, dz = target.z - p.z, range = Math.max(1, Math.sqrt(dx * dx + dz * dz))
    const speed = Math.max(v.length(), bestSustainedTurnSpeedCached(self.spec, p.y))
    const off = Math.acos(Math.max(-1, Math.min(1, (v.x * dx + v.z * dz) / (range * Math.max(1, hypot2(v.x, v.z))))))
    const there = range / speed, dt = (there + C.after) / C.samples, low = target.y + C.pass
    let cost = off / bestSustainedTurnRateCached(self.spec, p.y) + there
    // 【膽量】大膽的人把危險看得比較輕，肯為了近的目標冒險
    const each = C.danger * dt / this.pilot!.nerve
    for (let i = 1; i <= C.samples && cost < limit; i++) {
      const t = i * dt, f = t / there
      cost += this.zones.at(p.x + dx * f, p.y + (low - p.y) * Math.min(1, f), p.z + dz * f, t, null) * each
    }
    return cost
  }
}
