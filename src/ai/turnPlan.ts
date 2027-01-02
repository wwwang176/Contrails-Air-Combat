import type { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import {
  bestSustainedTurnRateCached, bestSustainedTurnSpeedCached, dragAt, maxLoadFactorAero, maxRollRate,
  specificExcessPower, thrustAt,
} from '../analysis/envelope'
import { G0, hypot3 } from '../core/math'
import { CONES, type DangerField } from './dangerField'
import { pullOut } from './diveLimit'
import type { Pilot } from './pilot'
import { pilotRoll } from './pilot'

const RAD = Math.PI / 180

/** 選轉法的旋鈕；展示與量測可以就地改，正式流程不改 */
export const TURN_PLAN = {
  /** 往前推算的步長與最長時間，s */
  step: 0.2, horizon: 9,
  /** 每隔這麼久重新比一次，s */
  every: 0.5,
  /** 瞄準點離此刻航向的水平夾角上限。90° 以上，指揮儀的最短路徑會離開水平面 */
  lead: 75 * RAD,
  /** 航跡離他這麼近就算轉到了 */
  done: 25 * RAD,
  /** 實際拉得到的比例：氣動上限的幾成、滿舵滾轉率的幾成 */
  pull: 0.85, roll: 0.6,
  /**
   * 【代價一律換算成秒】轉到位要幾秒、掉的高度爬回來要幾秒、少掉的總能量補回來要
   * 幾秒、在他槍口前幾秒。以下是各項的權重；爬升與補能量都用這架飛機自己的爬升率。
   */
  drop: 1, energy: 0.5, below: 0.5, exposed: 1.5,
  /** 沿路在敵方防空區裡，每一秒的權重 */
  flak: 3,
  /** 跟他繞同一個圈繞煩了（僵持量表滿）時，平著轉多算幾秒 */
  stale: 3,
  /** 換掉正在做的轉法要贏這麼多才換，s */
  keep: 1,
  /** 個人偏好的幅度，s */
  taste: 0.6,
  /** 推算的最低點（含最後拉平要用掉的）離地低於這個高度就不選，m */
  floor: 200,
}

/** 轉法：往哪一側、途中的俯仰；`side` 0 是直上（筋斗）或直下（翻轉下拉） */
interface Option { side: number; pitch: number }
export const TURN_OPTIONS: readonly Option[] = [
  ...[-50, -25, 0, 20, 45].flatMap((p) => [{ side: 1, pitch: p * RAD }, { side: -1, pitch: p * RAD }]),
  { side: 0, pitch: 80 * RAD }, { side: 0, pitch: -80 * RAD },
]

/** 一種轉法推算出來的結果 */
export interface TurnForecast {
  /** 轉到位的秒數；時間內轉不到位的加上剩餘角度要的秒數 */ seconds: number
  /** 途中最多掉多少、結束時比開始高多少，m */ drop: number; rise: number
  /** 途中任何一刻改成拉平，最低會比開始低多少，m */ deep: number
  /** 結束時的速度，m/s */ speed: number
  /** 結束時他比我高多少，m */ under: number
  /** 在他槍口前的秒數 */ exposed: number
  /** 沿路在敵方防空區裡的分量 */ flak: number
}

/** 途中瞄準點，寫進 `W` */
const W = { x: 0, y: 0, z: 0 }

/**
 * 此刻航跡 `d`、到他的方向 `l`（都是單位向量）、用第 `o` 種轉法時該瞄哪裡。
 * 正式飛行與推算用同一個，推算才算數。
 */
function waypoint(dx: number, dz: number, lx: number, lz: number, o: Option): void {
  const h = Math.sqrt(dx * dx + dz * dz), a = Math.sqrt(lx * lx + lz * lz)
  const hx = h > 1e-3 ? dx / h : lx / Math.max(a, 1e-3), hz = h > 1e-3 ? dz / h : lz / Math.max(a, 1e-3)
  const p = Math.cos(o.pitch)
  W.y = Math.sin(o.pitch)
  if (o.side === 0) { W.x = hx * p; W.z = hz * p; return }
  const far = Math.abs(Math.atan2(hx * lz - hz * lx, hx * lx + hz * lz))
  const turn = o.side * Math.min(far, TURN_PLAN.lead)
  const c = Math.cos(turn), s = Math.sin(turn)
  W.x = (hx * c - hz * s) * p
  W.z = (hx * s + hz * c) * p
}

/** 此刻的狀態與這架飛機的性能，一次算好給每種轉法共用 */
const K = {
  y: 0, v: 0, dx: 0, dy: 0, dz: 0, ux: 0, uy: 0, uz: 0,
  rx: 0, ry: 0, rz: 0, ex: 0, ey: 0, ez: 0, turn: 0,
  load: 0, gMax: 0, roll: 0, thrust: 0, parasite: 0, induced: 0, rate: 0,
}

function measure(self: Aircraft, target: Aircraft, turn: number): void {
  const p = self.state.position, v = self.state.velocity, q = self.state.orientation, spec = self.spec
  const speed = Math.max(40, v.length()), y = p.y
  K.y = y; K.v = speed; K.dx = v.x / speed; K.dy = v.y / speed; K.dz = v.z / speed
  // 機體上方，扣掉沿航跡的分量：升力往哪邊拉
  K.ux = 2 * (q.x * q.y - q.w * q.z); K.uy = 1 - 2 * (q.x * q.x + q.z * q.z); K.uz = 2 * (q.y * q.z + q.w * q.x)
  K.rx = target.state.position.x - p.x; K.ry = target.state.position.y - y; K.rz = target.state.position.z - p.z
  K.ex = target.state.velocity.x; K.ey = target.state.velocity.y; K.ez = target.state.velocity.z
  K.turn = turn
  // 【性能只在起點查一次】過載上限與寄生阻力隨動壓、誘導阻力隨動壓倒數、推力隨速度倒數
  const most = maxLoadFactorAero(spec, y, speed)
  K.load = most * TURN_PLAN.pull / (speed * speed); K.gMax = spec.limits.gPositive
  K.roll = maxRollRate(spec, y, speed) * TURN_PLAN.roll
  const n = Math.max(1.5, Math.min(K.gMax, most * 0.9)), g2 = spec.mass
  const flat = dragAt(spec, y, speed, Math.min(1, most * 0.9)), hard = dragAt(spec, y, speed, Math.min(n, most * 0.99))
  const span = Math.min(n, most * 0.99) ** 2 - Math.min(1, most * 0.9) ** 2
  const k = span > 0.1 && Number.isFinite(hard) ? Math.max(0, hard - flat) / span : 0
  K.induced = k * speed * speed / g2; K.parasite = Math.max(0, flat - k) / (speed * speed) / g2
  K.thrust = thrustAt(spec, y, speed) * speed / g2
  K.rate = Math.max(0.1, bestSustainedTurnRateCached(spec, y))
}

/** 用第 `o` 種轉法往前推算。質點模型：滾轉、過載上限、阻力與重力都算 */
function forecast(o: Option, out: TurnForecast, self: Aircraft, zones: DangerField | null): void {
  const dt = TURN_PLAN.step
  let x = 0, y = 0, z = 0, v = K.v, dx = K.dx, dy = K.dy, dz = K.dz, ux = K.ux, uy = K.uy, uz = K.uz
  let tx = K.rx, ty = K.ry, tz = K.rz, ex = K.ex, ez = K.ez, low = 0, deep = 0, exposed = 0, time = 0, off = Math.PI
  const p = self.state.position
  let flak = 0, look = CONES.step
  const cone = Math.cos(TURN_PLAN.lead), turnC = Math.cos(K.turn * dt), turnS = Math.sin(K.turn * dt)
  const him = hypot3(K.ex, K.ey, K.ez) || 1
  while (time < TURN_PLAN.horizon) {
    let lx = tx - x, ly = ty - y, lz = tz - z
    const range = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1
    lx /= range; ly /= range; lz /= range
    const ahead = dx * lx + dy * ly + dz * lz
    off = Math.acos(Math.max(-1, Math.min(1, ahead)))
    if (off < TURN_PLAN.done) break
    if (zones !== null && time >= look) { flak += zones.flak(p.x + x, p.y + y, p.z + z) * CONES.step; look += CONES.step }
    if (range < 900 && -(lx * ex + ly * K.ey + lz * ez) > him * 0.9) exposed += dt
    // 他進到前方就直接指著他；直上直下的要翻過一半才算
    if (ahead > cone) { W.x = lx; W.y = ly; W.z = lz } else waypoint(dx, dz, lx, lz, o)
    if (o.side === 0 && ahead <= cone && dx * lx + dz * lz > 0 && Math.abs(dy) > 0.5) { W.x = lx; W.y = ly; W.z = lz }
    // 升力轉向瞄準點那一側：滾多快由滾轉率決定，沒滾到位之前只拉得到一部分
    const along = W.x * dx + W.y * dy + W.z * dz
    let wx = W.x - along * dx, wy = W.y - along * dy, wz = W.z - along * dz
    const side = Math.sqrt(wx * wx + wy * wy + wz * wz)
    const err = Math.atan2(side, along)
    if (side > 1e-6) { wx /= side; wy /= side; wz /= side }
    const lift = ux * dx + uy * dy + uz * dz
    ux -= lift * dx; uy -= lift * dy; uz -= lift * dz
    const un = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1
    ux /= un; uy /= un; uz /= un
    const px = dy * uz - dz * uy, py = dz * ux - dx * uz, pz = dx * uy - dy * ux
    const roll = Math.atan2(wx * px + wy * py + wz * pz, wx * ux + wy * uy + wz * uz)
    const step = Math.max(-K.roll * dt, Math.min(K.roll * dt, roll))
    const c = Math.cos(step), s = Math.sin(step)
    ux = ux * c + px * s; uy = uy * c + py * s; uz = uz * c + pz * s
    const q = v * v
    const n = Math.min(K.load * q, K.gMax) * Math.max(0, Math.cos(roll - step)) * Math.min(1, err / 0.2)
    const a = K.thrust / v - K.parasite * q - K.induced * n * n / q - G0 * dy
    const pull = n * G0 / v * dt, sink = G0 / v * dt
    dx += ux * pull + dx * dy * sink; dz += uz * pull + dz * dy * sink
    dy += uy * pull - (1 - dy * dy) * sink
    const dn = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1
    dx /= dn; dy /= dn; dz /= dn
    v = Math.max(40, v + a * dt)
    x += dx * v * dt; y += dy * v * dt; z += dz * v * dt
    low = Math.min(low, y)
    // 【指到他不算完】機頭朝下指著他的那一刻高度還夠，接著拉平就不夠了
    deep = Math.min(deep, y - pullOut(v, dy, Math.min(K.load / TURN_PLAN.pull * v * v, K.gMax)))
    tx += ex * dt; ty += K.ey * dt; tz += ez * dt
    const kx = ex * turnC - ez * turnS
    ez = ex * turnS + ez * turnC; ex = kx
    time += dt
  }
  out.seconds = time + (off > TURN_PLAN.done ? (off - TURN_PLAN.done) / K.rate : 0)
  out.drop = -low; out.deep = -deep; out.rise = y; out.speed = v; out.under = ty - y; out.exposed = exposed; out.flak = flak
}

/**
 * 敵人在側後方時選一種轉法過去：每種都用自己的性能往前推算幾秒，挑代價最小的。
 *
 * 【少了它會怎樣】AI 只給終點，怎麼轉過去由指揮儀決定，而指揮儀只挑角度最短的那條
 * 弧。機頭略低於水平、敵人在正後方時，最短的是翻過來往下拉，同高度的敵人一個回頭
 * 就掉 400–700 m。
 */
export class TurnPlan {
  /** 正在用第幾種，−1 = 沒有在轉 */
  choice = -1
  /** 上一次比較時各種轉法的代價，s */
  readonly costs = new Float64Array(TURN_OPTIONS.length)
  private readonly result: TurnForecast = { seconds: 0, drop: 0, deep: 0, rise: 0, speed: 0, under: 0, exposed: 0, flak: 0 }
  private wait = 0
  private rolls = 0
  private heading = NaN
  private headingAge = 0
  private turnRate = 0
  private target: Aircraft | null = null

  reset(): void {
    this.choice = -1; this.wait = 0; this.heading = NaN; this.headingAge = 0; this.turnRate = 0; this.target = null
  }

  /**
   * 就地改 `aim`。傳進來的 `aim` 往下才准選往下的轉法：敵人沒有低很多時，迴轉不壓機鼻
   * （`holdTurnLevel` 已經把它抬到水平）。`aspect` 是機頭到敵人的夾角，`cone` 以內不管；`floor` 是地面或海面
   * 高度；`stale` 是僵持量表 0..1。熱路徑，不配置。
   */
  apply(
    self: Aircraft, target: Aircraft, aim: Vector3, aspect: number, cone: number, floor: number,
    stale: number, pilot: Pilot, dt: number, zones: DangerField | null = null,
  ): void {
    this.watch(target, dt)
    if (!(aspect > cone)) { this.choice = -1; this.wait = 0; return }
    this.wait -= dt
    const sink = aim.y < 0
    if (this.wait <= 0 || (!sink && TURN_OPTIONS[this.choice]!.pitch < 0)) {
      this.choose(self, target, sink, floor, stale, pilot, zones); this.wait = TURN_PLAN.every
    }
    const v = self.state.velocity, o = TURN_OPTIONS[this.choice]!
    const lx = target.state.position.x - self.state.position.x, lz = target.state.position.z - self.state.position.z
    // 直上直下的：過了垂直、航向已經朝著他，就交回去直接指著他
    if (o.side === 0 && v.x * lx + v.z * lz > 0 && Math.abs(v.y) > 0.5 * v.length()) return
    waypoint(v.x, v.z, lx, lz, o)
    aim.set(W.x, W.y, W.z)
  }

  /** 他轉多快：0.5 秒的航向變化 */
  private watch(target: Aircraft, dt: number): void {
    if (target !== this.target) { this.reset(); this.target = target }
    this.headingAge += dt
    if (this.headingAge < 0.5) return
    const h = Math.atan2(target.state.velocity.x, -target.state.velocity.z), d = h - this.heading
    this.turnRate = Number.isFinite(d) ? Math.atan2(Math.sin(d), Math.cos(d)) / this.headingAge : 0
    this.heading = h; this.headingAge = 0
  }

  private choose(self: Aircraft, target: Aircraft, sink: boolean, floor: number, stale: number, pilot: Pilot, zones: DangerField | null): void {
    measure(self, target, this.turnRate)
    const spec = self.spec, y = self.state.position.y, r = this.result
    const climb = Math.max(5, specificExcessPower(spec, y, bestSustainedTurnSpeedCached(spec, y) * 1.1, 1))
    const fresh = this.choice < 0
    if (fresh) this.rolls++
    // 【他本來就低的那一段不算虧】往下追他，掉的高度是要去的地方
    const free = Math.max(0, -K.ry)
    let best = -1
    for (let i = 0; i < TURN_OPTIONS.length; i++) {
      const o = TURN_OPTIONS[i]!
      if (o.pitch < 0 && !sink) { this.costs[i] = Infinity; continue }
      forecast(o, r, self, zones)
      const lost = (K.v * K.v - r.speed * r.speed) / (2 * G0) - r.rise
      let cost = r.seconds + r.exposed * TURN_PLAN.exposed + r.flak * TURN_PLAN.flak
        + Math.max(0, r.drop - free) / climb * TURN_PLAN.drop
        + Math.max(0, lost) / climb * TURN_PLAN.energy
        + Math.max(0, r.under) / climb * TURN_PLAN.below
      if (Math.abs(o.pitch) < 10 * RAD) cost += stale * TURN_PLAN.stale
      if (y - r.deep < floor + TURN_PLAN.floor) cost += 100 + r.drop / climb
      if (i === this.choice) cost -= TURN_PLAN.keep
      cost += pilotRoll(pilot, this.rolls * TURN_OPTIONS.length + i) * TURN_PLAN.taste
      this.costs[i] = cost
      if (best < 0 || cost < this.costs[best]!) best = i
    }
    this.choice = best
  }

  /** 單獨推算一種轉法。只給量測用：拿來跟真的飛一次比 */
  predict(self: Aircraft, target: Aircraft, option: number, out: TurnForecast): void {
    measure(self, target, this.turnRate)
    forecast(TURN_OPTIONS[option]!, out, self, null)
  }
}
