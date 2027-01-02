import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import {
  bestSustainedTurnRateCached, bestSustainedTurnSpeedCached, dragAt, maxLoadFactorAero, maxRollRate, specificExcessPower, thrustAt,
} from '../analysis/envelope'
import { G0, hypot3 } from '../core/math'
import type { FlightSpec } from '../specs/types'

/**
 * 選招用的快速推算：一架飛機當成一個質點，用自己的推力、阻力與可用過載往前走。
 * 離開（`leavePlan.ts`）與防禦（`defencePlan.ts`）共用，不配置記憶體。
 */

/** 推算時只用得到氣動過載上限的幾成 */
export const PULL = 0.7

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
/** 抄一份。逐欄寫：`Object.assign` 走不到快路徑，每抄一次就把十幾個小數各包成一個物件 */
export function copyBody(from: Body, to: Body): void {
  to.y = from.y; to.v = from.v; to.dx = from.dx; to.dy = from.dy; to.dz = from.dz
  to.power = from.power; to.parasite = from.parasite; to.induced = from.induced; to.load = from.load; to.gMax = from.gMax
  to.best = from.best; to.most = from.most; to.rate = from.rate; to.climb = from.climb
}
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
  b.load = most * PULL / (v * v); b.gMax = spec.limits.gPositive * 0.6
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

/** 判斷他打不打得到我、我滾得多快的旋鈕 */
export const GUNLINE = {
  /** 他跟瞄準點慢多久，s；打得到的機身大小與散布，m */
  lag: 0.2, body: 5, spread: 20,
  /** 轉彎時坡度壓到多少，度；換邊時用得出最大滾轉率的幾成 */
  bank: 75, roll: 0.6,
}

/** 他該瞄的方向（預瞄點），單位向量；`underFire` 寫進來 */
export const LEAD = { x: 0, y: 0, z: 0, facing: 0 }
/** 上一步我的航向 */
const LAST = { x: 0, y: 0, z: 0 }
const LIFT = new Vector3()

/**
 * 這一步 `him` 打得到 `me` 幾成，0..1。(dx, dy, dz) 是他相對於我的位置，`first` 是推算的
 * 第一步。每一步都要呼叫，順便把他該瞄的方向寫進 `LEAD`。
 *
 * 【這一槍差幾公尺】機頭偏多少、瞄準點移動時他慢多少、子彈飛的這段時間我又轉開多少。
 * 只看機頭有沒有大致指著我的話，急轉跟直直飛一樣危險。
 */
export function underFire(me: Body, him: Body, dx: number, dy: number, dz: number, range: number, bullet: number, dt: number, first: boolean): number {
  const flight = range / bullet, px = LEAD.x, py = LEAD.y, pz = LEAD.z
  const x = -dx + (me.dx * me.v - him.dx * him.v) * flight
  const y = -dy + (me.dy * me.v - him.dy * him.v) * flight
  const z = -dz + (me.dz * me.v - him.dz * him.v) * flight
  const a = Math.max(1, Math.sqrt(x * x + y * y + z * z))
  LEAD.x = x / a; LEAD.y = y / a; LEAD.z = z / a
  LEAD.facing = him.dx * LEAD.x + him.dy * LEAD.y + him.dz * LEAD.z
  let hit = 0
  if (range < 900 && !first) {
    const swing = hypot3(LEAD.x - px, LEAD.y - py, LEAD.z - pz) / dt * GUNLINE.lag
    const curve = hypot3(me.dx - LAST.x, me.dy - LAST.y, me.dz - LAST.z) / dt * me.v
    const miss = range * (Math.acos(Math.min(1, Math.max(0, LEAD.facing))) + swing) + 0.5 * curve * flight * flight
    hit = Math.max(0, Math.min(1, 1 - (miss - GUNLINE.body) / GUNLINE.spread)) * (1 - range / 1100)
  }
  LAST.x = me.dx; LAST.y = me.dy; LAST.z = me.dz
  return hit
}

/** 滾到往 `side` 那一側轉的坡度要幾秒；滾的時候拉不了彎。`me` 先用 `measure` 量好 */
export function rollTime(self: Aircraft, me: Body, side: number): number {
  LIFT.set(0, 1, 0).applyQuaternion(self.state.orientation)
  const across = LIFT.z * me.dx - LIFT.x * me.dz
  return Math.abs(side * GUNLINE.bank * Math.PI / 180 - Math.atan2(across, LIFT.y))
    / Math.max(0.3, maxRollRate(self.spec, me.y, me.v) * GUNLINE.roll)
}
