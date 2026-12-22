import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { maxRollRate } from '../analysis/envelope'
import type { Command } from '../control/Controller'
import { G0 } from '../core/math'
import { WEP_THROTTLE } from '../physics/propulsion'
import type { DefenceThreats } from './defenceThreats'
import { advance, AIM, body, measure } from './flightForecast'
import { pilotRoll, type Pilot } from './pilot'

const RAD = Math.PI / 180

/** 選防禦招式的旋鈕；展示與量測可以就地改，正式流程不改 */
export const DEFENCE_PLAN = {
  /** 往前推算的步長與時間，s */
  step: 0.25, horizon: 8,
  /** 每隔這麼久重新比一次，s；換掉正在做的要贏 `keep` 秒 */
  every: 1.5, keep: 2,
  /**
   * 【代價一律換算成秒】在他槍口前幾秒、被咬在後面幾秒、收場時誰指著誰、總能量比他多掉
   * 多少要爬幾秒、整段防禦掉了多少高度、速度掉太低要加速幾秒、還差多遠才甩開。以下是權重。
   */
  exposed: 6.9, tailed: 1.8, position: 2.3, energy: 0.17, height: 2.6, slow: 0.66, near: 0.3,
  /** 旁邊其他追我的敵機，槍口前那幾秒的權重 */
  others: 3,
  /** 【高度越掉越貴】整段防禦一起算，掉到這麼多時的代價就是 `height` 秒，m */
  budget: 195,
  /** 最佳轉彎速度的幾倍才算有速度可用 */
  quick: 1.2,
  /** 拉開到這麼遠就算甩開，m */
  clear: 1500,
  /** 急轉時瞄準點離機頭多遠，度；坡度壓到多少，度；換邊時用得出最大滾轉率的幾成 */
  turn: 75, bank: 75, roll: 0.6,
  /** 他跟瞄準點慢多久，s；打得到的機身大小與散布，m */
  lag: 0.2, body: 5, spread: 20,
  /** 追我的人拉多少：持續轉得動的過載乘這個倍數 */
  chase: 1.24,
  /** 個人偏好的幅度，s */
  taste: 0.5,
  /** 推算的最低點離地低於這個高度、又比此刻更低就不選，m */
  floor: 250,
}

/** 防禦的招式：往哪一側轉（0 = 不轉）、航跡角 */
interface Option { side: number; pitch: number; label: DefenceMove }
export type DefenceMove = 'off' | '爬升急轉' | '水平急轉' | '下降急轉' | '俯衝甩開' | '放鬆加速'
export const DEFENCE_OPTIONS: readonly Option[] = [
  { side: 1, pitch: 0, label: '水平急轉' }, { side: -1, pitch: 0, label: '水平急轉' },
  { side: 1, pitch: 20 * RAD, label: '爬升急轉' }, { side: -1, pitch: 20 * RAD, label: '爬升急轉' },
  { side: 1, pitch: -15 * RAD, label: '下降急轉' }, { side: -1, pitch: -15 * RAD, label: '下降急轉' },
  { side: 0, pitch: -40 * RAD, label: '俯衝甩開' }, { side: 0, pitch: 3 * RAD, label: '放鬆加速' },
]

const ME = body(), HIM = body(), LIFT = new Vector3()

/**
 * 被咬的時候用哪一招防禦：每一招用自己的性能往前推算，對手用他的性能咬過來，挑代價
 * 最小的。要不要防禦、快被打中的短促閃避、他衝過頭時的反咬都不歸這裡。
 *
 * 【少了它會怎樣】每一招各看各的條件，同時成立時先寫的先贏；轉不贏的照樣一路急轉，
 * 轉到沒速度為止。
 */
export class DefencePlan {
  /** 正在用第幾招，−1 = 沒有 */
  choice = -1
  /** 上一次比較時各招的代價，s */
  readonly costs = new Float64Array(DEFENCE_OPTIONS.length)
  /** 一共換過幾次招 */
  count = 0
  private wait = 0
  private rolls = 0
  private target: Aircraft | null = null

  get label(): DefenceMove { return this.choice < 0 ? 'off' : DEFENCE_OPTIONS[this.choice]!.label }

  /** 下一步就重新比 */
  again(): void { this.wait = 0 }
  stop(): void { this.choice = -1; this.wait = 0; this.target = null }
  reset(): void { this.stop(); this.count = 0; this.rolls = 0 }

  /** 每步一次：到時間就重新比，再把方向與油門寫進指令。`floor` 是地面或海面高度，`debt` 是這段防禦已經掉的高度 */
  update(
    self: Aircraft, enemy: Aircraft, floor: number, debt: number, group: DefenceThreats | undefined, pilot: Pilot, dt: number, out: Command,
  ): void {
    this.wait -= dt
    if (enemy !== this.target || this.choice < 0 || this.wait <= 0) {
      if (enemy !== this.target) this.rolls++
      this.target = enemy; this.wait = DEFENCE_PLAN.every
      this.choose(self, enemy, floor, debt, group, pilot)
    }
    const v = self.state.velocity, speed = Math.max(1, v.length())
    const most = self.spec.limits.vne * 0.92 / Math.sqrt(Math.max(0.1, self.diag.air.sigma || 1))
    aim(DEFENCE_OPTIONS[this.choice]!, v.x / speed, v.y / speed, v.z / speed, speed, most)
    out.aimWorld.set(AIM.x, AIM.y, AIM.z)
    out.throttle = WEP_THROTTLE; out.brake = 0; out.trackTurn = false
  }

  private choose(self: Aircraft, enemy: Aircraft, floor: number, debt: number, group: DefenceThreats | undefined, pilot: Pilot): void {
    let best = 0
    for (let i = 0; i < DEFENCE_OPTIONS.length; i++) {
      let cost = this.cost(self, enemy, DEFENCE_OPTIONS[i]!, floor, debt, group)
      if (i === this.choice) cost -= DEFENCE_PLAN.keep
      cost += pilotRoll(pilot, 9000 + this.rolls * DEFENCE_OPTIONS.length + i) * DEFENCE_PLAN.taste
      this.costs[i] = cost
      if (cost < this.costs[best]!) best = i
    }
    if (best !== this.choice) this.count++
    this.choice = best
  }

  private cost(self: Aircraft, enemy: Aircraft, o: Option, floor: number, debt: number, group: DefenceThreats | undefined): number {
    const w = DEFENCE_PLAN, dt = w.step
    measure(self, ME); measure(enemy, HIM)
    const y0 = ME.y, mine = ME.y + ME.v * ME.v / (2 * G0), his = HIM.y + HIM.v * HIM.v / (2 * G0)
    const bullet = enemy.spec.battery.sight.muzzleVelocity
    const chase = Math.sqrt(1 + (HIM.rate * HIM.best / G0) ** 2) * w.chase
    // 相對於自己起點的位置；其他敵機照此刻的速度直飛
    let mx = 0, mz = 0
    let x = enemy.state.position.x - self.state.position.x, z = enemy.state.position.z - self.state.position.z
    // 【換邊要先滾過去】滾的時候拉不了彎，等於直直飛給人打；少了這段，會在槍口前左右翻來翻去
    LIFT.set(0, 1, 0).applyQuaternion(self.state.orientation)
    const across = LIFT.z * ME.dx - LIFT.x * ME.dz
    const roll = Math.abs(o.side * w.bank * RAD - Math.atan2(across, LIFT.y)) / Math.max(0.3, maxRollRate(self.spec, ME.y, ME.v) * w.roll)
    let exposed = 0, tailed = 0, others = 0, low = y0, range = 0
    // 上一步他該瞄的方向與我的航向：他跟得上多少、我轉多急
    let px = 0, py = 0, pz = 0, ux = ME.dx, uy = ME.dy, uz = ME.dz
    for (let t = 0; t < w.horizon; t += dt) {
      const dx = x - mx, dy = HIM.y - ME.y, dz = z - mz
      range = Math.max(1, Math.hypot(dx, dy, dz))
      // 他要瞄的是預瞄點：子彈飛到之前我會跑到哪裡
      const flight = range / bullet
      let ax = -dx + (ME.dx * ME.v - HIM.dx * HIM.v) * flight
      let ay = -dy + (ME.dy * ME.v - HIM.dy * HIM.v) * flight
      let az = -dz + (ME.dz * ME.v - HIM.dz * HIM.v) * flight
      const a = Math.max(1, Math.hypot(ax, ay, az)); ax /= a; ay /= a; az /= a
      const facing = HIM.dx * ax + HIM.dy * ay + HIM.dz * az
      if (range < 900 && t > 0) {
        // 【這一槍差幾公尺】機頭偏多少、瞄準點移動時他慢多少、子彈飛的這段時間我又轉開多少。
        // 只看機頭有沒有大致指著我的話，急轉跟直直飛一樣危險
        const swing = Math.hypot(ax - px, ay - py, az - pz) / dt * w.lag
        const curve = Math.hypot(ME.dx - ux, ME.dy - uy, ME.dz - uz) / dt * ME.v
        const miss = range * (Math.acos(Math.min(1, Math.max(0, facing))) + swing) + 0.5 * curve * flight * flight
        exposed += dt * Math.max(0, Math.min(1, 1 - (miss - w.body) / w.spread)) * (1 - range / 1100)
      }
      px = ax; py = ay; pz = az; ux = ME.dx; uy = ME.dy; uz = ME.dz
      // 【越正後方越糟】朝他轉會很快把角度拉開，背對他轉則一直留在正後方
      if (range < 1200) tailed += dt * Math.max(0, facing) * Math.max(0, -(ME.dx * dx + ME.dy * dy + ME.dz * dz) / range)
      if (group !== undefined) others += this.others(self, enemy, group, mx, mz, t) * dt
      aim(o, ME.dx, ME.dy, ME.dz, ME.v, ME.most)
      advance(ME, t < roll ? 1 : ME.gMax, dt)
      AIM.x = ax; AIM.y = ay; AIM.z = az
      if (AIM.y > 0.05 && HIM.v < HIM.best * 0.8) { const f = Math.max(1e-3, Math.hypot(ax, az)); AIM.x = ax / f; AIM.z = az / f; AIM.y = 0 }
      advance(HIM, chase, dt)
      mx += ME.dx * ME.v * dt; mz += ME.dz * ME.v * dt; ME.y += ME.dy * ME.v * dt
      x += HIM.dx * HIM.v * dt; z += HIM.dz * HIM.v * dt; HIM.y += HIM.dy * HIM.v * dt
      if (ME.y < low) low = ME.y
    }
    const dx = x - mx, dy = HIM.y - ME.y, dz = z - mz
    range = Math.max(1, Math.hypot(dx, dy, dz))
    // 收場：他指著我扣分，我指著他加分；離得越遠越不重要
    const his2me = -(HIM.dx * dx + HIM.dy * dy + HIM.dz * dz) / range, me2him = (ME.dx * dx + ME.dy * dy + ME.dz * dz) / range
    const lost = (mine - ME.y - ME.v * ME.v / (2 * G0)) - (his - HIM.y - HIM.v * HIM.v / (2 * G0))
    let cost = exposed * w.exposed + tailed * w.tailed + others * w.others
      + (his2me - me2him) * w.position * Math.max(0, 1 - range / (2 * w.clear))
      + lost / ME.climb * w.energy + (Math.max(0, debt + y0 - ME.y) / w.budget) ** 2 * w.height
      + Math.max(0, (ME.best * w.quick) ** 2 - ME.v * ME.v) / (2 * G0) / ME.climb * w.slow
      + Math.max(0, w.clear - range) / ME.v * w.near
    // 【離地不夠就不准再往下】本來就低時只罰比此刻還低的
    if (low < floor + w.floor && low < y0 - 20) cost += 100 + (floor + w.floor - low) / ME.climb
    return cost
  }

  /** 這一刻被幾架其他敵機指著（0..架數） */
  private others(self: Aircraft, enemy: Aircraft, group: DefenceThreats, mx: number, mz: number, t: number): number {
    let sum = 0
    for (let i = 0; i < group.records.length; i++) {
      const r = group.records[i]!
      if (!r.active || r.aircraft === enemy) continue
      const p = r.aircraft.state.position, v = r.aircraft.state.velocity, speed = Math.max(1, v.length())
      const dx = self.state.position.x + mx - p.x - v.x * t, dy = ME.y - p.y - v.y * t, dz = self.state.position.z + mz - p.z - v.z * t
      const range = Math.max(1, Math.hypot(dx, dy, dz))
      if (range > 1100) continue
      sum += Math.max(0, Math.min(1, ((dx * v.x + dy * v.y + dz * v.z) / range / speed - 0.85) / 0.12)) * (1 - range / 1100)
    }
    return sum
  }
}

/** 這一招此刻的瞄準方向，寫進 `AIM`。航跡往下掉時多抬一點，坡度大的時候才守得住高度 */
function aim(o: Option, dx: number, dy: number, dz: number, v: number, most: number): void {
  const h = Math.max(1e-3, Math.hypot(dx, dz)), turn = o.side * DEFENCE_PLAN.turn * RAD
  let pitch = o.pitch
  if (pitch < -30 * RAD && v > most * 0.97) pitch = 0
  if (pitch >= 0 && dy < 0) pitch += Math.min(12 * RAD, -dy * 1.5)
  const c = Math.cos(turn), s = Math.sin(turn), flat = Math.cos(pitch) / h
  AIM.x = (dx * c - dz * s) * flat; AIM.y = Math.sin(pitch); AIM.z = (dx * s + dz * c) * flat
}
