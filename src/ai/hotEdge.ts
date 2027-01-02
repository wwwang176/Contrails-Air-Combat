import { hypot2 } from '../core/math'
import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import type { TargetBoard, TargetCandidate } from './target'

/** 還遠的時候往敵群最近的邊緣飛，靠近才轉頭對準目標的旋鈕 */
export const HOT_EDGE = {
  /** 目標在這個距離內就只看他；這個距離外只看敵群，m。近的那一道太小會在轉頭前先被瞄上 */
  near: 2500, far: 4500,
  /** 比最近的那一架每遠這麼多，比重剩三分之一，m */
  spread: 600,
  /** 敵機照此刻的方向再飛幾秒的位置，s */
  ahead: 3,
  /** 一次最多往旁邊偏幾度：平著轉過去 */
  turn: 75 * Math.PI / 180,
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * 敵群離我最近的邊緣：越近的敵機比重越大。
 *
 * 【為什麼是邊緣不是中央】飛進中央會同時在好幾架的槍口前面
 */
export class HotEdge {
  readonly point = new Vector3()
  private ready = false

  reset(): void { this.ready = false }

  /** 10 Hz。`known` 是知道他在哪裡的那幾架 */
  look(board: TargetBoard, me: TargetCandidate, known: Uint8Array): void {
    const p = me.aircraft.state.position
    let near = Infinity
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (c.alive && c.team !== me.team && known[i] === 1) near = Math.min(near, c.aircraft.state.position.distanceTo(p))
    }
    this.ready = near < Infinity
    if (!this.ready) return
    let sum = 0
    this.point.set(0, 0, 0)
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (!c.alive || c.team === me.team || known[i] !== 1) continue
      const s = c.aircraft.state, w = Math.exp((near - s.position.distanceTo(p)) / HOT_EDGE.spread)
      this.point.addScaledVector(s.position, w).addScaledVector(s.velocity, w * HOT_EDGE.ahead)
      sum += w
    }
    this.point.divideScalar(sum)
  }

  /** 就地把 `aim` 的水平方位往敵群偏，越遠偏越多；俯仰不動。熱路徑，不配置 */
  steer(self: Aircraft, target: Aircraft, aim: Vector3): void {
    if (!this.ready) return
    const p = self.state.position, v = self.state.velocity, H = HOT_EDGE
    const t = Math.max(0, Math.min(1, (target.state.position.distanceTo(p) - H.near) / (H.far - H.near)))
    if (t === 0) return
    const heading = Math.atan2(v.z, v.x), yaw = Math.atan2(aim.z, aim.x)
    const side = Math.max(-H.turn, Math.min(H.turn, wrap(Math.atan2(this.point.z - p.z, this.point.x - p.x) - heading)))
    const next = yaw + wrap(heading + side - yaw) * t * t * (3 - 2 * t), flat = hypot2(aim.x, aim.z)
    aim.x = Math.cos(next) * flat; aim.z = Math.sin(next) * flat
  }
}
