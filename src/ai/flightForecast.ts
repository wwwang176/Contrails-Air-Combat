import type { Aircraft } from '../aircraft/Aircraft'
import {
  bestSustainedTurnRateCached, bestSustainedTurnSpeedCached, dragAt, maxLoadFactorAero, specificExcessPower, thrustAt,
} from '../analysis/envelope'
import { G0 } from '../core/math'
import type { FlightSpec } from '../specs/types'

/**
 * 選招用的快速推算：一架飛機當成一個質點，用自己的推力、阻力與可用過載往前走。
 * 離開（`leavePlan.ts`）與防禦（`defencePlan.ts`）共用，不配置記憶體。
 */

/** 一架飛機此刻的性能：阻力兩項、推力、可用過載、速度上下限 */
export interface Body {
  y: number; v: number; dx: number; dy: number; dz: number
  power: number; parasite: number; induced: number; load: number; gMax: number
  /** 最佳轉彎速度、俯衝紅線（TAS）、持續轉彎率、爬升率 */
  best: number; most: number; rate: number; climb: number
}
export const body = (): Body => ({
  y: 0, v: 0, dx: 0, dy: 0, dz: 0, power: 0, parasite: 0, induced: 0, load: 0, gMax: 0, best: 0, most: 0, rate: 0, climb: 0,
})
/** 推算時的瞄準方向，單位向量；呼叫 `advance` 之前先寫好 */
export const AIM = { x: 0, y: 0, z: 0 }

/** 量一架此刻的狀態與性能，寫進 `b` */
export function measure(a: Aircraft, b: Body): void {
  const spec: FlightSpec & Aircraft['spec'] = a.spec, y = a.state.position.y, u = a.state.velocity
  const v = Math.max(40, u.length())
  b.y = y; b.v = v; b.dx = u.x / v; b.dy = u.y / v; b.dz = u.z / v
  // 【性能只在起點查一次】寄生阻力隨動壓、誘導阻力隨動壓倒數、推力隨速度倒數
  const most = maxLoadFactorAero(spec, y, v), lo = Math.min(1, most * 0.9), hi = Math.min(Math.max(1.5, spec.limits.gPositive * 0.6), most * 0.95)
  const flat = dragAt(spec, y, v, lo), hard = dragAt(spec, y, v, hi), span = hi * hi - lo * lo
  const k = span > 0.1 && Number.isFinite(hard) ? Math.max(0, hard - flat) / span : 0
  b.induced = k * v * v / spec.mass; b.parasite = Math.max(0, flat - k * lo * lo) / (v * v) / spec.mass
  b.power = thrustAt(spec, y, v) * v / spec.mass
  b.load = most * 0.7 / (v * v); b.gMax = spec.limits.gPositive * 0.6
  b.best = bestSustainedTurnSpeedCached(spec, y); b.rate = Math.max(0.05, bestSustainedTurnRateCached(spec, y))
  b.most = spec.limits.vne * 0.92 / Math.sqrt(Math.max(0.1, a.diag.air.sigma || 1))
  b.climb = Math.max(4, specificExcessPower(spec, y, b.best * 1.1, 1))
}

/** 航跡轉向 `AIM` 一步，順便算速度。`limit` 是這架此刻拉幾 G */
export function advance(b: Body, limit: number, dt: number): void {
  const along = Math.max(-1, Math.min(1, b.dx * AIM.x + b.dy * AIM.y + b.dz * AIM.z)), off = Math.acos(along)
  let n = 1
  if (off > 0.01) {
    n = Math.max(1, Math.min(b.load * b.v * b.v, limit))
    const turn = Math.min(off, Math.sqrt(Math.max(0.04, n * n - 1)) * G0 / b.v * dt), s = Math.sin(off)
    if (turn >= off * 0.8) n = 1.5
    if (s > 1e-3) {
      const p = Math.sin(off - turn) / s, q = Math.sin(turn) / s
      b.dx = b.dx * p + AIM.x * q; b.dy = b.dy * p + AIM.y * q; b.dz = b.dz * p + AIM.z * q
    }
  }
  const q = b.v * b.v
  b.v += (b.power / b.v - b.parasite * q - b.induced * n * n / q - G0 * b.dy) * dt
  if (b.v > b.most) b.v = b.most
  if (b.v < 40) b.v = 40
}
