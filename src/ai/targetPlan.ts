import type { Aircraft } from '../aircraft/Aircraft'
import { bestSustainedTurnRateCached } from '../analysis/envelope'
import { G0, smoothstep } from '../core/math'
import { threatFactor } from './assess'
import { CONES, type DangerField } from './dangerField'
import { limitAim } from './diveLimit'
import { advance, AIM, body, copyBody, measure, PULL, rollTime } from './flightForecast'
import { recoveryClearance } from './safety'
import { countLocks, type TargetBoard, type TargetCandidate } from './target'

const RAD = Math.PI / 180

/** 挑目標的旋鈕。代價一律換算成秒，最小的那一架最值得打 */
export const TARGET_PLAN = {
  /** 推算的步長與最長時間，s；多遠以外不推算、只用距離與角度估，m */
  step: 0.5, horizon: 14, far: 6000,
  /** 他照此刻的方向飛只算得準幾秒，之後當他留在那一帶，s */
  sure: 4,
  /** 進到多近、機頭離他幾度以內就算打得到 */
  reach: 900, cone: 20 * RAD,
  /**
   * 他在側後方時先平著轉過去：瞄準點離航向的水平夾角上限，途中往下、往上最多幾度。
   * 直接瞄他的話，最短路徑會翻下去，高度掉過頭
   */
  turn: 75 * RAD, dip: 25 * RAD, rise: 15 * RAD,
  /** 每一架隔幾拍重算一次；手上那一架每拍都算 */
  every: 5,
  /** 少掉的總能量補回來要幾秒，算幾成。往下追是拿高度換速度，不算少掉 */
  energy: 0.25,
  /** 每遠一公里多算幾秒：路上他會轉、別人會插進來。差不多快的時候挑近的 */
  away: 8,
  /** 沿路在別人槍口前或防空區裡，每一秒算幾秒 */
  danger: 2,
  /** 每有一架別隊的隊友在打他，多算幾秒 */
  crowd: 4,
  /** 他正瞄著我，少算幾秒 */
  threat: 2,
  /** 命令集火的、長機正在打的，少算幾秒 */
  focus: 4, lead: 4,
  /** 任務要攔截的、任務卡上比較值錢的，少算幾秒 */
  mission: 30,
  /** 僚機離開編隊去打，幾秒內要打得到；離編隊太遠時更嚴。手上那一架放寬 `hold` 倍 */
  wing: 12, strayed: 5, hold: 2,
  /** 「就在面前」：離航向幾度以內算滿、幾度以外不算；多近算滿、多遠不算，m；要留在面前幾秒，
   * 其中有幾秒能跟著轉過去 */
  front: 10 * RAD, side: 30 * RAD, close: 700, gone: 1100, stay: 2.4, follow: 0.9,
  /** 手上那一架幾秒內打得到就打完他；要這麼多秒以上才完全讓給面前的 */
  soon: 1.5, late: 4,
}

/**
 * 他有多像「就在面前」，0..1：現在離航向近，照兩邊此刻的速度再飛 `stay` 秒，扣掉我跟得上的
 * 角度之後也還在那裡。
 *
 * 【為什麼要看接下來】從機頭前橫越過去的，這一刻也在正前方，換過去卻瞄不到，還丟了原本那一架
 *
 * 熱路徑，不配置。
 */
export function inFront(self: Aircraft, enemy: Aircraft): number {
  const p = self.state.position, q = enemy.state.position, u = self.state.velocity, e = enemy.state.velocity, T = TARGET_PLAN
  const v = Math.max(1, u.length())
  const turn = bestSustainedTurnRateCached(self.spec, p.y) * T.follow
  let least = 1
  for (let i = 0; i < 2; i++) {
    const t = i * T.stay
    const x = q.x - p.x + (e.x - u.x) * t, y = q.y - p.y + (e.y - u.y) * t, z = q.z - p.z + (e.z - u.z) * t
    const d = Math.max(1, Math.sqrt(x * x + y * y + z * z))
    const off = Math.acos(Math.max(-1, Math.min(1, (u.x * x + u.y * y + u.z * z) / (v * d))))
    least = Math.min(least, (1 - smoothstep(T.front, T.side, off - turn * i)) * (1 - smoothstep(T.close, T.gone, d)))
  }
  return least
}

const ME = body(), RUN = body()

/**
 * 幾秒後打得到他：用自己的滾轉、轉彎、俯衝與爬升性能往前推算。
 *
 * 【為什麼用推算而不是把距離、角度各打一個折扣】後方低處的近敵，轉過去的同時還在加速；
 * 同高度的遠敵要平著轉一大圈、掉速度才追。分開打折看不出這個差別
 *
 * 【他不會一直直直飛】照直線推十幾秒的話，近的早就飛過頭，反而比遠的難打
 *
 * 呼叫前先用 `measure` 量好 `ME`。
 */
function forecast(self: Aircraft, enemy: Aircraft, floor: number, zones: DangerField | null): number {
  const p = self.state.position, q = enemy.state.position, e = enemy.state.velocity, T = TARGET_PLAN
  let dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, range = Math.max(1, Math.sqrt(dx * dx + dy * dy + dz * dz))
  const facing = (ME.dx * dx + ME.dy * dy + ME.dz * dz) / range
  let off = Math.acos(Math.max(-1, Math.min(1, facing)))
  if (range > T.far) return off / ME.rate + (range + (e.x * dx + e.y * dy + e.z * dz) / range * T.sure) / ME.v
  copyBody(ME, RUN)
  // 滾到位之前轉不動：正前方的不用滾
  const side = ME.dx * dz - ME.dz * dx > 0 ? 1 : -1, roll = off < T.cone ? 0 : Math.min(2, rollTime(self, ME, side))
  let x = 0, y = 0, z = 0, time = 0, danger = 0, look: number = CONES.step
  const room = p.y - floor - recoveryClearance(self.spec), most = self.spec.limits.gPositive, load = RUN.load / PULL
  while (time < T.horizon && !(range < T.reach && off < T.cone)) {
    const lead = Math.min(2, range / 900) * Math.exp(-time / T.sure)
    const ax = dx + e.x * lead, ay = dy + e.y * lead, az = dz + e.z * lead
    const a = Math.max(1, Math.sqrt(ax * ax + ay * ay + az * az))
    const cross = RUN.dx * az - RUN.dz * ax, along = RUN.dx * ax + RUN.dz * az, yaw = Math.atan2(cross, along)
    if (time < roll) { AIM.x = RUN.dx; AIM.y = RUN.dy; AIM.z = RUN.dz } else if (Math.abs(yaw) > T.turn) {
      const h = Math.atan2(RUN.dz, RUN.dx) + (Math.abs(yaw) > Math.PI / 2 ? side : Math.sign(yaw)) * T.turn
      const up = Math.max(-T.dip, Math.min(T.rise, Math.asin(ay / a))), c = Math.cos(up)
      AIM.x = Math.cos(h) * c; AIM.y = Math.sin(up); AIM.z = Math.sin(h) * c
    } else { AIM.x = ax / a; AIM.y = ay / a; AIM.z = az / a }
    // 【太陡的拉不起來】直直往下最近，不過轉到一半就要改出，一槍都打不到
    limitAim(AIM, RUN.dx, RUN.dy, RUN.dz, RUN.v, Math.min(load * RUN.v * RUN.v, most), room + y)
    advance(RUN, RUN.gMax, T.step)
    x += RUN.dx * RUN.v * T.step; y += RUN.dy * RUN.v * T.step; z += RUN.dz * RUN.v * T.step
    time += T.step
    const gone = T.sure * (1 - Math.exp(-time / T.sure))
    dx = q.x + e.x * gone - p.x - x; dy = q.y + e.y * gone - p.y - y; dz = q.z + e.z * gone - p.z - z
    range = Math.max(1, Math.sqrt(dx * dx + dy * dy + dz * dz))
    off = Math.acos(Math.max(-1, Math.min(1, (RUN.dx * dx + RUN.dy * dy + RUN.dz * dz) / range)))
    if (zones !== null && time >= look && look <= CONES.until) {
      danger += zones.at(p.x + x, p.y + y, p.z + z, look, enemy) * CONES.step
      look += CONES.step
    }
  }
  let seconds = time + danger * T.danger
  if (off >= T.cone) seconds += (off - T.cone) / RUN.rate
  if (range > T.reach) seconds += (range - T.reach) / RUN.v
  const lost = (ME.v * ME.v - RUN.v * RUN.v) / (2 * G0) - y
  return seconds + Math.max(0, lost) / ME.climb * T.energy
}

/** 單獨推算一架。只給量測與測試用 */
export function secondsToShot(self: Aircraft, enemy: Aircraft, floor: number, zones: DangerField | null = null): number {
  measure(self, ME)
  return forecast(self, enemy, floor, zones)
}

/** 這一拍挑目標時的處境 */
export interface TargetSituation {
  /** 能挑的，1 = 能；命令與長機指的那一架不受限 */
  known: Uint8Array
  /** 現在打的、命令集火的、長機正在打的，`board.candidates` 的索引；−1 = 沒有 */
  held: number; focus: number; lead: number
  /** 是不是僚機、離編隊是不是太遠了 */
  wingman: boolean; strayed: boolean
  /** 正在執行攔截任務：被護送的那幾架少算幾秒 */
  intercept: boolean
  /** 地面或海面高度，m */
  floor: number
}

/**
 * 挑目標：每一架算出「幾秒後打得到」，再加減分工、任務與命令，挑最小的。
 *
 * 【命令是加分不是指定】集火、跟長機、攔截都只少算幾秒。寫成指定的話，旁邊明明有一架
 * 轉過去就打得到的也不會去看
 */
export class TargetPlan {
  /** 每一架的代價，s；NaN = 還沒算過 */
  private cost = new Float64Array(0)
  /** 還沒加減分工、任務與命令的推算秒數；NaN = 還沒算過 */
  private raw = new Float64Array(0)
  private tick = 0

  reset(): void { this.cost.fill(NaN); this.raw.fill(NaN) }

  /** 打第 `index` 架的代價，s。沒算過、已經不在的是 Infinity */
  of(index: number): number { const c = this.cost[index]; return c === undefined || Number.isNaN(c) ? Infinity : c }

  /**
   * 該多快改打 `index`，0..1：他就在面前，而手上那一架還要好一陣子才打得到。
   * 0 = 照平常慢慢想。先呼叫過 `best` 才有值
   */
  eager(self: Aircraft, enemy: Aircraft, held: number): number {
    const wait = this.raw[held]
    return wait === undefined || Number.isNaN(wait) ? 0
      : inFront(self, enemy) * smoothstep(TARGET_PLAN.soon, TARGET_PLAN.late, wait)
  }

  /** 10 Hz。回傳最值得打的索引；僚機附近沒有值得離隊去打的，回 −1 */
  best(board: TargetBoard, me: TargetCandidate, s: TargetSituation, zones: DangerField | null): number {
    const n = board.candidates.length, T = TARGET_PLAN, self = me.aircraft
    if (this.cost.length < board.assignments.length) {
      const grown = new Float64Array(board.assignments.length).fill(NaN)
      grown.set(this.cost)
      this.cost = grown
      this.raw = new Float64Array(board.assignments.length).fill(NaN)
    }
    this.tick++
    measure(self, ME)
    // 【僚機只離隊去打很快打得到的】不然開場就各自散開。比手上的、比跟長機去打還快的不受限，
    // 不然會放著近的不管，跟著去追遠的
    const already = (i: number): number => i >= 0 && this.raw[i]! > 0 ? this.raw[i]! : 0
    const limit = s.strayed ? T.strayed : Math.max(T.wing, already(s.lead), already(s.held))
    let best = -1
    for (let i = 0; i < n; i++) {
      const c = board.candidates[i]!
      if (!c.alive || c.team === me.team || s.known[i] !== 1 && i !== s.focus && i !== s.lead && i !== s.held) { this.cost[i] = this.raw[i] = NaN; continue }
      // 【就在面前的每拍重算】隔半秒才看一次的話，他多半已經飛走了；近的推算一步就結束，不貴
      if (Number.isNaN(this.cost[i]!) || i === s.held || (this.tick + i) % T.every === 0 || inFront(self, c.aircraft) > 0) {
        let cost = forecast(self, c.aircraft, s.floor, zones)
        this.raw[i] = cost
        if (s.wingman && !s.intercept && i !== s.lead
          && cost > (i === s.held ? (s.strayed ? T.strayed : T.wing) * T.hold : limit)) cost = Infinity
        cost += c.aircraft.state.position.distanceTo(self.state.position) / 1000 * T.away
        cost += countLocks(board, me.team, me.index, i) * T.crowd - threatFactor(c.aircraft, self) * T.threat
        if (i === s.focus) cost -= T.focus
        if (i === s.lead) cost -= T.lead
        if (s.intercept ? board.protectedMask[i] !== 0 : board.priority[i]! > 1) cost -= T.mission
        this.cost[i] = cost
      }
      if (this.cost[i]! < Infinity && (best < 0 || this.cost[i]! < this.cost[best]!)) best = i
    }
    return best
  }
}
