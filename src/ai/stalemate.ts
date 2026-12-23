import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import type { Command } from '../control/Controller'
import {
  bestSustainedTurnRadiusCached, bestSustainedTurnRateCached, bestSustainedTurnSpeedCached, specificExcessPower,
} from '../analysis/envelope'
import { G0 } from '../core/math'
import { WEP_THROTTLE } from '../physics/propulsion'
import { GAUGES } from './gauges'
import { parted } from './parting'
import { NEUTRAL_PILOT, pilotRoll, type Pilot } from './pilot'

const RAD = Math.PI / 180
const TAU = Math.PI * 2

/**
 * 僵持量表的旋鈕。動作做多久、拉多遠一律由飛機自己的性能算出來，這裡的秒數
 * 只有「追不上時的保底」。
 */
export const STALEMATE = {
  /** 中性飛行員同向繞幾圈會滿 */
  laps: 0.5,
  /** 這個距離以內才算纏鬥，m */
  range: 1800,
  /** 速度低於最佳持續轉彎速度時，量表最多多漲幾成 */
  slowGain: 0.5,
  /** 貼得很近又沒有射擊機會時每秒漲多少；多近由迴旋半徑的比例決定 */
  closeRate: 0.12, closeRadius: 0.45,
  /** 衝過頭那一下漲多少 */
  overshoot: 0.35,
  /** 有射擊機會時每秒退多少、沒在繞圈時每秒退多少 */
  shotRelief: 0.3, idleRelief: 0.06,
  /** 位置真的變好（比這一輪繞圈裡最好的再好這麼多）時退多少 */
  betterAngle: 15 * RAD, betterRelief: 0.2,
  /** 做完一招只退到這個比例；沒有打到就很快再滿 */
  keep: 0.5,
  /** 拉高的範圍，m；多出來的速度只拿這個比例換高度 */
  climbMin: 300, climbMax: 600, climbShare: 0.8, climbPitch: 24 * RAD,
  /** 往前拉開的終點 = 自己的迴旋直徑 + 這麼多秒的航程（留給轉回來之後瞄準） */
  settle: 2,
  /** 保底，s：拉不開或爬不上去時到此為止 */
  extendMax: 16, climbMax_s: 9, widenMax: 8,
  /**
   * 機種對比：轉彎率贏一成，耐性多一成 × `turnPatience`；爬升或高速的剩餘功率贏
   * `powerScale` m/s 就是滿分的優勢。`lean` 是優勢對選招的份量
   */
  turnPatience: 1.5, turnCap: 0.3, powerScale: 20, lean: 0.8,
  /** 爬升有優勢的拉開時帶多少爬升角 */
  extendClimb: 12 * RAD,
  /**
   * 掠襲：轉不贏他、手上又有多餘速度的，打過一輪、他一轉開就直接拉高，不跟著轉。
   * `slashTurn`／`slashSpeed` 把轉彎劣勢與高速優勢換成傾向（0..1），`slashRate` 是
   * 滿傾向時每秒漲多少，`slashAngle` 是他偏開多少才算轉開，`slashRange` 內對準過才算打過一輪
   */
  slashTurn: 5, slashSpeed: 0.6, slashRate: 1.5, slashAngle: 20 * RAD, slashRange: 1000,
  /** 傾向到這裡才算掠襲打法；拉回高處時多抬的角度 */
  slashMin: 0.25, slashPitch: 20 * RAD,
  /** 這麼多秒內連續兩招都沒有打到，就算對這個目標沒辦法 */
  tiredMemory: 60, tiredHold: 15,
} as const

/** 這架對那架的機種優勢，各 −1..1（轉彎是 ±`turnCap`），正 = 我比較好 */
export interface Matchup { turn: number; climb: number; speed: number }

/** 轉彎：最佳持續轉彎率差幾成。各看各的高度，查表 */
export function turnEdge(self: Aircraft, target: Aircraft): number {
  if (GAUGES.matchup === 0) return 0
  const his = bestSustainedTurnRateCached(target.spec, target.state.position.y)
  if (!(his > 0)) return 0
  const edge = bestSustainedTurnRateCached(self.spec, self.state.position.y) / his - 1
  return Math.max(-STALEMATE.turnCap, Math.min(STALEMATE.turnCap, edge))
}

/** 剩餘功率差換成 −1..1；升限附近算不出來時當作平手 */
function share(a: number, b: number): number {
  const d = (a - b) / STALEMATE.powerScale
  return Number.isFinite(d) ? Math.max(-1, Math.min(1, d)) : 0
}

/**
 * 三項一起算，寫進 `out`。爬升比的是各自剛好轉得動的速度，高速比的是同一個速度：
 * 兩架都飛那麼快時誰還有力氣加速。
 */
export function matchup(self: Aircraft, target: Aircraft, out: Matchup): Matchup {
  out.turn = turnEdge(self, target); out.climb = 0; out.speed = 0
  if (GAUGES.matchup === 0) return out
  const y = self.state.position.y
  const mine = bestSustainedTurnSpeedCached(self.spec, y), his = bestSustainedTurnSpeedCached(target.spec, y)
  const fast = (mine + his) * 0.75
  out.climb = share(specificExcessPower(self.spec, y, mine * 1.1, 1), specificExcessPower(target.spec, y, his * 1.1, 1))
  out.speed = share(specificExcessPower(self.spec, y, fast, 1), specificExcessPower(target.spec, y, fast, 1))
  return out
}

/** 多像掠襲打法，0..1 */
export function slasher(edge: Matchup): number {
  return Math.max(0, Math.min(1, -edge.turn * STALEMATE.slashTurn + edge.speed * STALEMATE.slashSpeed))
}

/** 比最佳轉彎速度多出來的速度能換多少高度，m */
function spareHeight(self: Aircraft): number {
  const v = self.state.velocity.length(), best = bestSustainedTurnSpeedCached(self.spec, self.state.position.y)
  return (v * v - best * best) / (2 * G0) * STALEMATE.climbShare
}

export type StalemateMove = 'off' | '拉高再進' | '拉開再進' | '放大半徑'

/**
 * 追擊時的僵持量表：一直繞圈、越飛越慢、貼太近打不到，就越來越想換打法；
 * 真的有射擊機會就退。滿了照此刻的速度與距離挑一招，把圈打斷。
 *
 * 【只寫延遲前的方向與油門】開火、防禦、防墜都由控制器原本的流程接手；受威脅時
 * 控制器把 `eligible` 關掉，這一招就中止。
 */
export class Stalemate {
  /** 0..1，1 = 滿 */
  level = 0
  phase: StalemateMove = 'off'
  /** 一共換過幾次打法 */
  changes = 0
  /** 連續幾招沒有打到。2 以上 = 這個目標先放掉 */
  misses = 0
  /** 還要多久才願意再把這個目標排回第一，s */
  tired = 0
  private elapsed = 0
  private sinceMove = Infinity
  private shotTime = 0
  private goalAltitude = 0
  private goalRange = 0
  private startRange = 0
  private bestAngle = Infinity
  private angleSum = 0
  private angleTime = 0
  private lastAspect = 0
  private ownHeading = NaN
  private enemyHeading = NaN
  private target: Aircraft | null = null
  private timer = 0
  /** 這一輪對準過他了 */
  private passed = false
  /** 打過一輪、手上的速度夠拉回高處，或正在拉。舊規則要拉開或回升時也讓它接手 */
  slashing = false
  private readonly edge: Matchup = { turn: 0, climb: 0, speed: 0 }
  private rolls = 0
  private readonly heading = new Vector3(0, 0, -1)
  private readonly los = new Vector3()

  reset(): void {
    this.level = 0; this.phase = 'off'; this.changes = 0; this.misses = 0; this.tired = 0
    this.sinceMove = Infinity; this.shotTime = 0; this.target = null; this.timer = 0; this.rolls = 0
    this.forget()
  }

  /** 換人或重開一輪：幾何的記憶不能帶過去 */
  private forget(): void {
    this.bestAngle = Infinity; this.angleSum = 0; this.angleTime = 0; this.lastAspect = 0
    this.ownHeading = NaN; this.enemyHeading = NaN; this.passed = false; this.slashing = false
  }

  interrupt(): void {
    if (this.phase !== 'off') this.finish()
  }

  /**
   * 每個物理步呼叫一次。回傳 true = 這一步的方向與油門由它決定。
   *
   * @param aspect 機頭離目標多少，rad
   * @param angleOffTail 離目標正後方多少，rad
   * @param shooting 此刻瞄準條件成立（不管點放開不開）
   * @param apart 兩架正背對背飛開
   */
  update(
    self: Aircraft, target: Aircraft, range: number, aspect: number, angleOffTail: number,
    shooting: boolean, dt: number, out: Command, eligible: boolean, pilot: Pilot = NEUTRAL_PILOT,
    apart = parted(self, target),
  ): boolean {
    this.tired = Math.max(0, this.tired - dt)
    this.sinceMove += dt
    if (target !== this.target) {
      this.target = target; this.level *= STALEMATE.keep; this.misses = 0; this.tired = 0
      this.forget()
      if (this.phase !== 'off') this.finish()
    }
    if (shooting) {
      this.shotTime += dt
      this.level = Math.max(0, this.level - STALEMATE.shotRelief * dt)
      if (this.shotTime > 0.7) { this.misses = 0; this.tired = 0 }
    } else this.shotTime = Math.max(0, this.shotTime - dt * 0.25)
    this.timer += dt
    if (this.timer >= 0.1) { this.gauge(self, target, range, aspect, angleOffTail, shooting, pilot); this.timer = 0 }
    if (this.phase !== 'off') {
      this.elapsed += dt
      if (!eligible || this.done(self, range, shooting) || apart) this.finish()
    } else if (eligible && this.level >= 1 && !shooting && !apart) this.begin(self, target, range, aspect, pilot)
    // 剛打斷的那一步交回正常流程
    if (this.phase === 'off') return false
    this.command(self, target, out)
    return true
  }

  /** 10 Hz：量表漲退 */
  private gauge(
    self: Aircraft, target: Aircraft, range: number, aspect: number, angleOffTail: number,
    shooting: boolean, pilot: Pilot,
  ): void {
    const own = Math.atan2(self.state.velocity.x, -self.state.velocity.z)
    const enemy = Math.atan2(target.state.velocity.x, -target.state.velocity.z)
    const mine = wrap(own - this.ownHeading), his = wrap(enemy - this.enemyHeading)
    this.ownHeading = own; this.enemyHeading = enemy
    const previous = this.lastAspect
    this.lastAspect = aspect
    if (!Number.isFinite(mine) || this.phase !== 'off') return
    const step = this.timer
    const near = range < STALEMATE.range
    const circling = near && mine * his > 0 && Math.abs(mine) > 3 * RAD * step && Math.abs(his) > 3 * RAD * step
    if (circling && !shooting) {
      const best = bestSustainedTurnSpeedCached(self.spec, self.state.position.y)
      const slow = Math.max(0, Math.min(1, 1.15 - self.state.velocity.length() / best)) / 0.4
      // 【轉得贏就多咬一會兒】再繞下去位置會變好；轉不贏的越繞越糟，早點換
      const patience = pilot.patience * (1 + turnEdge(self, target) * STALEMATE.turnPatience)
      this.level += Math.abs(mine) / (TAU * STALEMATE.laps * patience)
        * (1 + STALEMATE.slowGain * Math.min(1, slow))
      // 【位置真的變好才退】拿一小段的平均跟這一輪最好的比，機頭晃一下不算
      this.angleSum += (aspect + angleOffTail) * step; this.angleTime += step
      if (this.angleTime >= 3) {
        const average = this.angleSum / this.angleTime
        if (average < this.bestAngle - STALEMATE.betterAngle) {
          if (this.bestAngle < Infinity) this.level -= STALEMATE.betterRelief
          this.bestAngle = average
        }
        this.angleSum = 0; this.angleTime = 0
      }
    } else if (!circling) this.level -= STALEMATE.idleRelief * step
    if (range < STALEMATE.slashRange && aspect < STALEMATE.slashAngle) { this.passed = true; this.slashing = false }
    else {
      const slash = this.passed && near && !shooting && spareHeight(self) >= STALEMATE.climbMin
        ? slasher(matchup(self, target, this.edge)) : 0
      this.level += slash * STALEMATE.slashRate * step
      this.slashing = slash >= STALEMATE.slashMin
    }
    const radius = bestSustainedTurnRadiusCached(self.spec, self.state.position.y)
    if (!shooting && range < radius * STALEMATE.closeRadius) this.level += STALEMATE.closeRate * step / pilot.patience
    // 【衝過頭】他剛剛還在前面，現在到了側後方，而且就在身邊
    if (near && range < radius && previous < 80 * RAD && aspect >= 80 * RAD) this.level += STALEMATE.overshoot
    this.level = Math.max(0, Math.min(1, this.level))
  }

  private begin(self: Aircraft, target: Aircraft, range: number, aspect: number, pilot: Pilot): void {
    if (this.sinceMove < STALEMATE.tiredMemory) this.misses++
    else this.misses = 1
    if (this.misses >= 2) this.tired = STALEMATE.tiredHold
    const speed = self.state.velocity.length()
    const best = bestSustainedTurnSpeedCached(self.spec, self.state.position.y)
    const radius = bestSustainedTurnRadiusCached(self.spec, self.state.position.y)
    const spare = spareHeight(self)
    // 每一招此刻的合適程度，再加上個人偏好與一點臨場變化；不合適的不參加
    const lean = pilot.nerve - 1, edge = matchup(self, target, this.edge), w = STALEMATE.lean
    const slash = slasher(edge)
    const climb = spare >= STALEMATE.climbMin ? 1 + spare / STALEMATE.climbMax * 0.5 + lean + edge.climb * w + slash : -Infinity
    const close = range < radius || aspect > 80 * RAD
    const extend = (close ? 1.2 : 0.9) + (this.misses >= 2 ? 0.5 : 0) - lean * 0.5 + edge.speed * w
    const widen = !close && this.misses < 2 && speed < best * 1.05 ? 1 + lean * 0.5 + edge.turn * 2 * w : -Infinity
    const roll = (): number => pilotRoll(pilot, this.rolls++) * 0.35
    const c = climb + roll(), e = extend + roll(), r = widen + roll()
    this.phase = c >= e && c >= r ? '拉高再進' : e >= r ? '拉開再進' : '放大半徑'
    this.changes++; this.elapsed = 0; this.startRange = range
    this.goalAltitude = self.state.position.y
      + Math.max(STALEMATE.climbMin, Math.min(STALEMATE.climbMax * (1 + slash), spare))
    this.passed = false
    this.setExtendRange(self)
    this.heading.copy(self.state.velocity).setY(0)
    if (this.heading.lengthSq() < 1) this.heading.set(0, 0, -1)
    else this.heading.normalize()
    // 【他就在正前方時偏開一點】照直飛會撞上去，也拉不開
    this.los.copy(target.state.position).sub(self.state.position).setY(0).normalize()
    if (this.phase === '拉開再進' && this.heading.dot(this.los) > Math.cos(25 * RAD)) {
      rotate(this.heading, this.heading.x * this.los.z - this.heading.z * this.los.x >= 0 ? -30 * RAD : 30 * RAD)
    }
  }

  private setExtendRange(self: Aircraft): void {
    this.goalRange = 2 * bestSustainedTurnRadiusCached(self.spec, self.state.position.y)
      + self.state.velocity.length() * STALEMATE.settle
    if (this.misses >= 2) this.goalRange *= 1.4
  }

  private done(self: Aircraft, range: number, shooting: boolean): boolean {
    const speed = self.state.velocity.length()
    const best = bestSustainedTurnSpeedCached(self.spec, self.state.position.y)
    if (shooting && this.shotTime > 0.2) return true
    if (this.phase === '拉高再進') {
      return self.state.position.y >= this.goalAltitude || speed < best || this.elapsed > STALEMATE.climbMax_s * (1 + slasher(this.edge) * 0.6)
    }
    if (this.phase === '拉開再進') {
      if (range >= this.goalRange) return true
      // 【他跟著來、拉不開】速度夠就改成拉高，不夠就認了
      if (this.elapsed > 5 && range < this.startRange + 100) {
        const spare = spareHeight(self)
        if (spare < STALEMATE.climbMin) return this.elapsed > STALEMATE.extendMax / 2
        this.phase = '拉高再進'; this.elapsed = 0
        this.goalAltitude = self.state.position.y + Math.min(STALEMATE.climbMax, spare)
        return false
      }
      return this.elapsed > STALEMATE.extendMax
    }
    return speed > best * 1.2 || this.elapsed > STALEMATE.widenMax
  }

  private finish(): void {
    this.slashing = false
    this.phase = 'off'; this.sinceMove = 0; this.level = Math.min(this.level, STALEMATE.keep)
    this.forget()
  }

  private command(self: Aircraft, target: Aircraft, out: Command): void {
    let pitch = 0
    const h = this.los.copy(this.heading)
    if (this.phase === '拉高再進') pitch = STALEMATE.climbPitch + slasher(this.edge) * STALEMATE.slashPitch
    else if (this.phase === '拉開再進') {
      // 【慢的時候低頭一點換速度】高度夠才這樣做，低空維持平飛
      const best = bestSustainedTurnSpeedCached(self.spec, self.state.position.y)
      const speed = self.state.velocity.length()
      const slow = speed < best * 1.25 && self.state.position.y > 1000
      // 【爬升贏他的帶著高度走】他跟上來只會越落越後面；自己慢到剩最佳轉彎速度就不爬
      if (this.edge.climb > 0 && speed > best) pitch = 1 * RAD + this.edge.climb * STALEMATE.extendClimb
      else pitch = slow ? -5 * RAD : 1 * RAD
    } else {
      // 放大半徑：照樣朝他轉，但只轉一點點，把速度養回來
      h.copy(self.state.velocity).setY(0).normalize()
      const dx = target.state.position.x - self.state.position.x
      const dz = target.state.position.z - self.state.position.z
      rotate(h, h.x * dz - h.z * dx >= 0 ? 14 * RAD : -14 * RAD)
      pitch = self.state.position.y > 1000 ? -3 * RAD : 0
    }
    const c = Math.cos(pitch)
    out.aimWorld.set(h.x * c, Math.sin(pitch), h.z * c)
    out.throttle = WEP_THROTTLE; out.brake = 0; out.trackTurn = false
  }
}

function wrap(x: number): number {
  return Math.atan2(Math.sin(x), Math.cos(x))
}

/** 就地在水平面上轉 `a`，正 = 往右 */
function rotate(v: Vector3, a: number): void {
  const c = Math.cos(a), s = Math.sin(a), x = v.x, z = v.z
  v.x = x * c - z * s; v.z = x * s + z * c
}
