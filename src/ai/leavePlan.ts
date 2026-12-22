import type { Aircraft } from '../aircraft/Aircraft'
import {
  bestSustainedTurnRadiusCached, bestSustainedTurnRateCached, bestSustainedTurnSpeedCached, dragAt,
  maxLoadFactorAero, specificExcessPower, thrustAt,
} from '../analysis/envelope'
import type { Command } from '../control/Controller'
import { G0 } from '../core/math'
import { WEP_THROTTLE } from '../physics/propulsion'
import type { FlightSpec } from '../specs/types'
import { pilotRoll, type Pilot } from './pilot'
import { matchup, slasher, type Matchup } from './stalemate'

const RAD = Math.PI / 180

/** 選怎麼離開的旋鈕；展示與量測可以就地改，正式流程不改 */
export const LEAVE_PLAN = {
  /** 往前推算的步長與時間，s */
  step: 0.4, horizon: 12,
  /** 每隔這麼久重新比一次；換掉正在做的要贏 `keep` 秒 */
  every: 6, keep: 8,
  /**
   * 【代價一律換算成秒】在他槍口前幾秒、離他還差多遠要飛幾秒、總能量輸他多少要爬
   * 幾秒、比他低多少要爬幾秒（比他高就倒扣）、飛太遠回來要幾秒、速度掉太低要加速
   * 幾秒。以下是各項的權重。
   */
  exposed: 1.8, short: 1.5, energy: 2, below: 0.2, far: 1.1, slow: 0.35,
  /** 最佳轉彎速度的幾倍才算有速度可用；低於這裡轉不動也跑不掉 */
  quick: 1.4,
  /** 比他高到這裡就夠了，再高不加分，m */
  enough: 1500,
  /** 他爬不到我這裡時，距離不夠的那一項只算這個比例 */
  safe: 0,
  /** 個人偏好的幅度，s */
  taste: 1,
  /** 他多快反應過來追我，s */
  react: 1,
  /** 推算的最低點離地低於這個高度、又比此刻更低就不選，m */
  floor: 300,
  /** 拉開的終點 = 自己的迴旋直徑 + 這麼多秒的航程 */
  settle: 2,
  /** 掉頭那段時間他追近的距離算幾成 */
  chased: 1.1,
  /** 離完之後幾個「掉頭的時間」內不再離開；機頭離他 `aimed` 以內就算找過機會 */
  again: 1, aimed: 20 * RAD,
  /** 機頭離他這麼近就先打，不開始離開；少了它會把剛佔到的正後方讓掉 */
  press: 10 * RAD,
  /** 他的機頭轉到這麼近算對著我：只是自己太慢或太低時，這樣才要離開（從他的正後方量起） */
  facing: 90 * RAD,
  /**
   * 回頭要的本錢：比他高多少，加上比最佳轉彎速度多出來的速度能換多少高度，m。這是完全
   * 轉不贏他的份量，轉得贏的不用存。離到 `tooFar` 倍的距離就不再等
   */
  bank: 700, tooFar: 2,
  /** 太慢、太低或能量輸他的時候，離他幾倍的距離以內才開始離開 */
  start: 1,
  /** 轉彎率比他好過這個比例，就不等恢復 */
  turner: 0.03,
  /** 保底，s：到這裡還存不夠就回去打 */
  longest: 40,
}

/** 離開的方式：航跡角，以及轉向正背對他（true）或維持此刻的航向（false） */
interface Option { pitch: number; away: boolean; label: LeaveMove }
export type LeaveMove = 'off' | '拉高離開' | '直直拉開' | '俯衝脫離'
export const LEAVE_OPTIONS: readonly Option[] = [
  { pitch: 45 * RAD, away: false, label: '拉高離開' }, { pitch: 45 * RAD, away: true, label: '拉高離開' },
  { pitch: 22 * RAD, away: false, label: '拉高離開' }, { pitch: 22 * RAD, away: true, label: '拉高離開' },
  { pitch: 4 * RAD, away: false, label: '直直拉開' }, { pitch: 4 * RAD, away: true, label: '直直拉開' },
  { pitch: -12 * RAD, away: false, label: '直直拉開' }, { pitch: -12 * RAD, away: true, label: '直直拉開' },
  { pitch: -45 * RAD, away: false, label: '俯衝脫離' }, { pitch: -45 * RAD, away: true, label: '俯衝脫離' },
]

/** 一架飛機此刻的性能：阻力兩項、推力、可用過載、速度上下限 */
interface Body {
  y: number; v: number; dx: number; dy: number; dz: number
  power: number; parasite: number; induced: number; load: number; gMax: number
  /** 最佳轉彎速度、俯衝紅線（TAS）、持續轉彎率、爬升率 */
  best: number; most: number; rate: number; climb: number
}
const body = (): Body => ({
  y: 0, v: 0, dx: 0, dy: 0, dz: 0, power: 0, parasite: 0, induced: 0, load: 0, gMax: 0, best: 0, most: 0, rate: 0, climb: 0,
})
const ME = body(), HIM = body()
const AIM = { x: 0, y: 0, z: 0 }

function measure(a: Aircraft, b: Body): void {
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

/** 航跡轉向瞄準方向一步，順便算速度。`limit` 是這架此刻拉幾 G */
function advance(b: Body, limit: number, dt: number): void {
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

/** 此刻該飛的航跡角：拉高拉到最佳轉彎速度為止、俯衝到紅線附近為止 */
function pitchNow(o: Option, v: number, best: number, most: number): number {
  if (o.pitch > 10 * RAD) return o.pitch * Math.max(0, Math.min(1, (v / best - 1) / 0.12))
  if (o.pitch < -30 * RAD && v > most * 0.97) return 0
  return o.pitch
}

/**
 * 打完一輪、轉不到他、或手上不夠打的時候，選一種離開的方式：每種都用自己的性能往前
 * 推算，對手用他的性能追過來，挑代價最小的，選定就做到離得夠遠或他搆不到為止。
 *
 * 【少了它會怎樣】每一條脫離規則各自決定往上還是往下。俯衝極速比對手高的飛機一轉不到
 * 他就用 45° 往下衝，明明在他上方，十幾秒把一公里高度送掉，再從下方被咬住。
 */
export class LeavePlan {
  /** 正在用第幾種，−1 = 沒有 */
  choice = -1
  /** 上一次比較時各種離開方式的代價，s */
  readonly costs = new Float64Array(LEAVE_OPTIONS.length)
  /** 一共離開過幾次 */
  count = 0
  private elapsed = 0
  private wait = 0
  /** 離完之後還要多久才會再離開，s */
  private rest = 0
  private rolls = 0
  private side = 1
  private hx = 0
  private hz = -1
  private target: Aircraft | null = null
  private readonly edge: Matchup = { turn: 0, climb: 0, speed: 0 }
  /** 對這個對手多像掠襲打法，0..1；開始離開時算一次 */
  private slash = 0

  get label(): LeaveMove { return this.choice < 0 ? 'off' : LEAVE_OPTIONS[this.choice]!.label }

  stop(): void { this.choice = -1; this.elapsed = 0; this.wait = 0; this.target = null }
  reset(): void { this.stop(); this.rest = 0; this.count = 0; this.rolls = 0 }

  /** 開始離開，記住此刻的航向。`floor` 是地面或海面高度 */
  private begin(self: Aircraft, target: Aircraft, floor: number, pilot: Pilot): void {
    this.stop()
    this.target = target; this.count++; this.rolls++
    const v = self.state.velocity, h = Math.max(1, Math.hypot(v.x, v.z))
    this.hx = v.x / h; this.hz = v.z / h
    const lx = target.state.position.x - self.state.position.x, lz = target.state.position.z - self.state.position.z
    const l = Math.max(1, Math.hypot(lx, lz))
    // 【他就在正前方時偏開一點】照直飛會撞上去，也拉不開
    this.side = this.hx * lz - this.hz * lx >= 0 ? -1 : 1
    if ((this.hx * lx + this.hz * lz) / l > Math.cos(25 * RAD)) {
      const c = Math.cos(30 * RAD), s = this.side * Math.sin(30 * RAD), x = this.hx
      this.hx = x * c - this.hz * s; this.hz = x * s + this.hz * c
    }
    this.choose(self, target, floor, pilot)
    this.wait = LEAVE_PLAN.every
  }

  /**
   * 每步一次，`wanted` 是規則此刻想不想離開，`weak` 是太慢、太低或能量輸他
   * （轉不贏他的沒恢復之前不回頭），`aspect` 是機頭離他多少。回傳 true = 正在離開。
   *
   * 【離完先回頭找一次機會】離開的理由（轉不到、太慢、比他弱）常常在夠遠之後還成立，
   * 只看理由的話，每兩秒離開一次又回頭一次。對準過他就算找過了，隨時可以再走
   */
  update(
    self: Aircraft, target: Aircraft, wanted: boolean, weak: boolean, aspect: number, floor: number,
    pilot: Pilot, dt: number,
  ): boolean {
    this.rest = aspect < LEAVE_PLAN.aimed ? 0 : Math.max(0, this.rest - dt)
    if (this.choice < 0 && wanted && this.rest <= 0) this.slash = slasher(matchup(self, target, this.edge))
    // 【轉得贏他的不等恢復】他本來就該靠轉彎打，直線又跑不掉，等下去只會一路給人追
    if (this.edge.turn > LEAVE_PLAN.turner) weak = false
    if (this.choice >= 0) return this.step(self, target, weak, floor, pilot, dt)
    if (!wanted || this.rest > 0 || aspect < LEAVE_PLAN.press) return false
    const goal = leaveRange(self, target, this.slash) * (weak ? LEAVE_PLAN.start : 1)
    if (self.state.position.distanceTo(target.state.position) >= goal) return false
    this.begin(self, target, floor, pilot)
    return true
  }

  private step(self: Aircraft, target: Aircraft, weak: boolean, floor: number, pilot: Pilot, dt: number): boolean {
    if (target !== this.target) { this.stop(); return false }
    this.elapsed += dt; this.wait -= dt
    if (this.wait > 0) return true
    this.wait += 0.1
    if (this.done(self, target, weak)) {
      this.stop()
      // 掉頭再對準他要多久，由這架飛機的轉彎率決定
      this.rest = Math.PI / Math.max(0.05, bestSustainedTurnRateCached(self.spec, self.state.position.y)) * LEAVE_PLAN.again
      return false
    }
    if (this.elapsed >= LEAVE_PLAN.every && Math.floor(this.elapsed / LEAVE_PLAN.every) !== Math.floor((this.elapsed - 0.1) / LEAVE_PLAN.every)) {
      this.choose(self, target, floor, pilot)
    }
    return true
  }

  private done(self: Aircraft, target: Aircraft, weak: boolean): boolean {
    if (this.elapsed > LEAVE_PLAN.longest) return true
    const p = self.state.position, q = target.state.position, range = p.distanceTo(q), goal = leaveRange(self, target, this.slash)
    if (range >= goal * LEAVE_PLAN.tooFar) return true
    if (weak) return false
    const v = self.state.velocity.length(), best = bestSustainedTurnSpeedCached(self.spec, p.y)
    // 【本錢沒存夠就不回頭】轉不贏他的一慢下來就只剩跟他繞圈，越繞越慢
    const spare = p.y - q.y + (v * v - best * best) / (2 * G0)
    if (spare < this.slash * LEAVE_PLAN.bank) return false
    // 夠遠了；或拉高的速度用完、人也在他上方，回頭往下打
    return range >= goal || LEAVE_OPTIONS[this.choice]!.pitch > 10 * RAD && v < best * 1.03 && p.y > q.y
  }

  /** 把方向與油門寫進指令 */
  command(self: Aircraft, target: Aircraft, out: Command): void {
    const o = LEAVE_OPTIONS[this.choice]!, v = self.state.velocity, p = self.state.position, q = target.state.position
    const spec = self.spec
    const pitch = pitchNow(o, v.length(), bestSustainedTurnSpeedCached(spec, p.y),
      spec.limits.vne * 0.92 / Math.sqrt(Math.max(0.1, self.diag.air.sigma || 1)))
    this.heading(o, v.x, v.z, p.x - q.x, p.z - q.z, pitch)
    out.aimWorld.set(AIM.x, AIM.y, AIM.z)
    out.throttle = WEP_THROTTLE; out.brake = 0; out.trackTurn = false
  }

  /** 瞄準方向寫進 `AIM`；一次最多往旁邊帶 60°，免得最短路徑翻過去 */
  private heading(o: Option, vx: number, vz: number, ax: number, az: number, pitch: number): void {
    const h = Math.max(1e-3, Math.hypot(vx, vz))
    const x = vx / h, z = vz / h
    let wx = this.hx, wz = this.hz
    if (o.away) { const a = Math.max(1e-3, Math.hypot(ax, az)); wx = ax / a; wz = az / a }
    let turn = Math.atan2(x * wz - z * wx, x * wx + z * wz)
    if (Math.abs(turn) > 170 * RAD) turn = this.side * Math.abs(turn)
    turn = Math.max(-60 * RAD, Math.min(60 * RAD, turn))
    const c = Math.cos(turn), s = Math.sin(turn), flat = Math.cos(pitch)
    AIM.x = (x * c - z * s) * flat; AIM.y = Math.sin(pitch); AIM.z = (x * s + z * c) * flat
  }

  private choose(self: Aircraft, target: Aircraft, floor: number, pilot: Pilot): void {
    let best = 0
    for (let i = 0; i < LEAVE_OPTIONS.length; i++) {
      let cost = this.cost(self, target, LEAVE_OPTIONS[i]!, floor)
      if (i === this.choice) cost -= LEAVE_PLAN.keep
      cost += pilotRoll(pilot, 7000 + this.rolls * LEAVE_OPTIONS.length + i) * LEAVE_PLAN.taste
      this.costs[i] = cost
      if (cost < this.costs[best]!) best = i
    }
    this.choice = best
  }

  private cost(self: Aircraft, target: Aircraft, o: Option, floor: number): number {
    const dt = LEAVE_PLAN.step, w = LEAVE_PLAN
    measure(self, ME); measure(target, HIM)
    let x = target.state.position.x - self.state.position.x, z = target.state.position.z - self.state.position.z
    let exposed = 0, low = ME.y, range = 0
    // 他沿著持續轉得動的過載追過來
    const chase = Math.sqrt(1 + (HIM.rate * HIM.best / G0) ** 2) * 1.15
    for (let t = 0; t < w.horizon; t += dt) {
      const y = HIM.y - ME.y
      range = Math.max(1, Math.hypot(x, y, z))
      const facing = -(HIM.dx * x + HIM.dy * y + HIM.dz * z) / range
      if (range < 900 && facing > 0.97) exposed += dt * (1 - range / 1200)
      this.heading(o, ME.dx, ME.dz, -x, -z, pitchNow(o, ME.v, ME.best, ME.most))
      advance(ME, ME.gMax, dt)
      if (t >= w.react) {
        AIM.x = -x / range; AIM.y = -y / range; AIM.z = -z / range
        // 【他也不會爬到失速】慢下來就只能平飛追
        if (AIM.y > 0.05 && HIM.v < HIM.best * 0.85) { const f = Math.max(1e-3, Math.hypot(AIM.x, AIM.z)); AIM.x /= f; AIM.z /= f; AIM.y = 0 }
        advance(HIM, chase, dt)
      }
      ME.y += ME.dy * ME.v * dt; HIM.y += HIM.dy * HIM.v * dt
      x += (HIM.dx * HIM.v - ME.dx * ME.v) * dt; z += (HIM.dz * HIM.v - ME.dz * ME.v) * dt
      if (ME.y < low) low = ME.y
    }
    range = Math.hypot(x, HIM.y - ME.y, z)
    const goal = leaveRange(self, target, this.slash), energy = ME.y - HIM.y + (ME.v * ME.v - HIM.v * HIM.v) / (2 * G0)
    const reach = HIM.y + Math.max(0, HIM.v * HIM.v - (HIM.best * 0.8) ** 2) / (2 * G0)
    let cost = exposed * w.exposed - energy / ME.climb * w.energy
      + Math.max(-w.enough, HIM.y - ME.y) / ME.climb * w.below
      + Math.max(0, goal - range) / ME.v * w.short * (ME.y > reach ? w.safe : 1)
      + Math.max(0, range - goal * 1.4) / ME.v * w.far
      + Math.max(0, (ME.best * w.quick) ** 2 - ME.v * ME.v) / (2 * G0) / ME.climb * w.slow
    // 【離地不夠就不准再往下】本來就低於這個高度時，每一種都不合格等於沒有限制，
    // 所以只罰比此刻還低的
    if (low < floor + w.floor && low < self.state.position.y - 20) cost += 100 + (floor + w.floor - low) / ME.climb
    return cost
  }
}

/**
 * 離多遠才夠回頭，m。轉得贏他的只要迴旋直徑再加幾秒航程；轉不贏的（`slash` 越接近 1）
 * 還要加上掉頭那段時間他會追近的距離，少了它，一轉回來人就在他槍口前。
 */
export function leaveRange(self: Aircraft, target: Aircraft, slash: number): number {
  const y = self.state.position.y
  const back = Math.PI / Math.max(0.05, bestSustainedTurnRateCached(self.spec, y))
  return 2 * bestSustainedTurnRadiusCached(self.spec, y) + self.state.velocity.length() * LEAVE_PLAN.settle
    + slash * back * target.state.velocity.length() * LEAVE_PLAN.chased
}
