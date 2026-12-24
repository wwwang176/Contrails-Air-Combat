import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { GAUGES } from './gauges'
import type { Pilot } from './pilot'
import type { TargetBoard, TargetCandidate } from './target'

const RAD = Math.PI / 180

/** 換目標與掩護隊友兩個量表的旋鈕 */
export const TARGET_WILL = {
  /** 中性飛行員想換目標要持續想多久，s */
  seconds: 3,
  /** 換過去要快幾秒才值得想；快 `gain` 秒以上照 `seconds` 想，不到的想久一點 */
  least: 6, gain: 10,
  /** 新的那一架就在面前、現在這個還要好一陣子才打得到：想這麼久、快這麼多秒就換 */
  frontSeconds: 0.5, frontLeast: 1,
  /** 現在這個有射擊機會：要想幾倍久 */
  shotHold: 3,
  /** 新的那一架正瞄著我：想這麼久就換，s。閃避不靠換目標，這裡慢一點不會變遲鈍 */
  urgentSeconds: 0.5,
  /** 現在這個已經打不到了（太遠或甩到身後）：只要這個比例 */
  lost: 0.4, lostRange: 2200, lostAspect: 120 * RAD,
  /** 剛放掉的人多久內不會馬上回去找，以及要多想幾倍久 */
  recent: 8, recentHold: 2,
  /** 僚機手上沒人時，自己去打多近、離機頭幾度內的敵機 */
  freeRange: 1500, freeAspect: 70 * RAD,
  /** 每已有一架隊友在追他，等於遠了這麼多，m */
  freeCrowd: 600,
  /** 打他要多花的每一秒，等於遠了這麼多，m */
  freePick: 60,
  /** 掩護：隊友離我多近、咬他的人離他多近才算 */
  coverRange: 1800, coverTail: 900, coverCone: 20 * RAD,
  /** 想多久才去、咬尾的人離開多久才算幫完，s */
  coverSeconds: 0.8, coverRelease: 2,
} as const

const D = new Vector3()
const N = new Vector3()

/** 敵機咬在他後面、機頭指著他 */
export function onTailOf(hunter: Aircraft, victim: Aircraft, range: number, cone: number): boolean {
  D.copy(hunter.state.position).sub(victim.state.position)
  const d = D.length()
  if (d > range || d < 1) return false
  D.divideScalar(d)
  if (N.copy(victim.state.velocity).normalize().dot(D) > -0.5) return false
  return N.set(0, 0, -1).applyQuaternion(hunter.state.orientation).dot(D) < -Math.cos(cone)
}

/**
 * 換目標的意願：評分說「那一架比較好」還不算數，要一直這樣想到滿才真的換。
 *
 * 現任陣亡、離場，或自己正被瞄著，都不必等。
 */
export class TargetWill {
  /** 目前打的那一架，`board.candidates` 的索引；−1 = 沒有 */
  held = -1
  /** 想換到誰、想了多少，0..1 */
  challenger = -1
  level = 0
  /** 正在幫忙趕走的那一架，與被咬的隊友；−1 = 沒有 */
  cover = -1
  private mate = -1
  private coverLevel = 0
  private coverClear = 0
  private dropped = -1
  private droppedFor = Infinity

  reset(): void {
    this.held = -1; this.challenger = -1; this.level = 0; this.cover = -1; this.mate = -1
    this.coverLevel = 0; this.coverClear = 0; this.dropped = -1; this.droppedFor = Infinity
  }

  /**
   * 10 Hz。回傳這一拍真正要打的索引。
   *
   * @param wanted 評分選出來的那一架；−1 = 評分說沒有
   * @param now 不必想，立刻換過去
   * @param urgent 新的那一架正瞄著我
   * @param shooting 對現任有射擊機會
   * @param strayed 離編隊太遠了：打得到就打完，打不到就回去
   * @param gain 換過去可以快幾秒打到；NaN = 沒有推算，用固定的時間想
   * @param eager 該多快換，0..1（`TargetPlan.eager`）；0 = 照平常想
   */
  choose(
    board: TargetBoard, me: TargetCandidate, wanted: number, now: boolean, urgent: boolean, shooting: boolean,
    strayed: boolean, dt: number, pilot: Pilot, gain = NaN, eager = 0,
  ): number {
    this.droppedFor += dt
    const held = this.held >= 0 ? board.candidates[this.held] : undefined
    if (held === undefined || !held.alive || held.team === me.team) return this.take(wanted, false)
    if (wanted === this.held || !now && gain < TARGET_WILL.least + (TARGET_WILL.frontLeast - TARGET_WILL.least) * eager) {
      this.level = Math.max(0, this.level - dt); return this.held
    }
    if (now && wanted >= 0) return this.take(wanted, true)
    if (wanted !== this.challenger) { this.challenger = wanted; this.level *= 0.5 }
    let seconds = TARGET_WILL.seconds * pilot.loyalty
    const los = D.copy(held.aircraft.state.position).sub(me.aircraft.state.position)
    const far = los.length() > TARGET_WILL.lostRange
      || N.set(0, 0, -1).applyQuaternion(me.aircraft.state.orientation).angleTo(los) > TARGET_WILL.lostAspect
    if (gain > 0) seconds *= Math.max(1, TARGET_WILL.gain / Math.max(gain, TARGET_WILL.least))
    seconds += (TARGET_WILL.frontSeconds * pilot.loyalty - seconds) * eager
    if (shooting) seconds *= TARGET_WILL.shotHold
    else if (!(gain > 0) && (far || strayed && wanted < 0)) seconds *= TARGET_WILL.lost
    if (urgent) seconds = Math.min(seconds, TARGET_WILL.urgentSeconds)
    if (wanted === this.dropped && this.droppedFor < TARGET_WILL.recent) seconds *= 1 + (TARGET_WILL.recentHold - 1) * (1 - eager)
    this.level += dt / seconds
    return this.level >= 1 ? this.take(wanted, true) : this.held
  }

  private take(index: number, left: boolean): number {
    if (left && this.held !== index) { this.dropped = this.held; this.droppedFor = 0 }
    this.held = index; this.challenger = -1; this.level = 0
    return index
  }

  /**
   * 沒人可打的僚機：附近、機頭前方就有敵機時自己去打。回傳索引或 −1。
   *
   * 【手上那一個還在附近就繼續打他】每拍都挑最近的話，兩架交錯飛過時會來回換
   *
   * 【已經有人在追的算比較遠】少了這一項，剛接觸時附近每一架僚機都撲向最前面那一架
   *
   * @param extra 打每一架要多花幾秒；null = 不看
   */
  free(board: TargetBoard, me: TargetCandidate, extra: Float64Array | null = null): number {
    const held = this.held >= 0 ? board.candidates[this.held] : undefined
    if (held !== undefined && held.alive && held.team !== me.team
      && held.aircraft.state.position.distanceTo(me.aircraft.state.position) < TARGET_WILL.freeRange * 1.3) return this.held
    let best = -1, near: number = TARGET_WILL.freeRange
    N.set(0, 0, -1).applyQuaternion(me.aircraft.state.orientation)
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (!c.alive || c.team === me.team) continue
      D.copy(c.aircraft.state.position).sub(me.aircraft.state.position)
      let d = D.length()
      if (d >= near) continue
      if (GAUGES.spread > 0) d += this.chasers(board, me, i) * TARGET_WILL.freeCrowd
      if (extra !== null) d += extra[i]! * TARGET_WILL.freePick
      if (d < near && N.angleTo(D) < TARGET_WILL.freeAspect) { near = d; best = i }
    }
    return best
  }

  /**
   * 10 Hz：附近有隊友被咬就越來越想去幫。滿了回傳咬他的那一架，幫到他離開為止；
   * 沒有就回 −1。
   *
   * @param busy 自己正被追或正有射擊機會，走不開
   */
  protect(board: TargetBoard, me: TargetCandidate, busy: boolean, dt: number, pilot: Pilot): number {
    if (this.cover >= 0) {
      const foe = board.candidates[this.cover], mate = board.candidates[this.mate]
      const done = foe === undefined || !foe.alive || mate === undefined || !mate.alive
      this.coverClear = !done && onTailOf(foe.aircraft, mate.aircraft, TARGET_WILL.coverTail * 1.3, 60 * RAD)
        ? 0 : this.coverClear + dt
      if (done || this.coverClear > TARGET_WILL.coverRelease) { this.cover = -1; this.coverLevel = 0 }
      return this.cover
    }
    let foe = -1, mate = -1, near: number = TARGET_WILL.coverRange
    if (!busy) {
      for (let m = 0; m < board.candidates.length; m++) {
        const friend = board.candidates[m]!
        if (friend === me || !friend.alive || friend.team !== me.team) continue
        const away = friend.aircraft.state.position.distanceTo(me.aircraft.state.position)
        if (away > near) continue
        for (let e = 0; e < board.candidates.length; e++) {
          const enemy = board.candidates[e]!
          if (!enemy.alive || enemy.team === me.team) continue
          if (!onTailOf(enemy.aircraft, friend.aircraft, TARGET_WILL.coverTail, TARGET_WILL.coverCone)) continue
          // 【一個人去就夠】已經有隊友在追他，就不再擠過去
          if (this.taken(board, me, e)) continue
          foe = e; mate = m; near = away
          break
        }
      }
    }
    if (foe < 0) { this.coverLevel = Math.max(0, this.coverLevel - dt); return -1 }
    this.coverLevel += dt * pilot.care / TARGET_WILL.coverSeconds
    if (this.coverLevel < 1) return -1
    this.cover = foe; this.mate = mate; this.coverClear = 0
    return foe
  }

  private taken(board: TargetBoard, me: TargetCandidate, enemy: number): boolean {
    return this.chasers(board, me, enemy) > 0
  }

  /** 幾架隊友正在打他，同小隊的也算 */
  private chasers(board: TargetBoard, me: TargetCandidate, enemy: number): number {
    let n = 0
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (c !== me && c.alive && c.team === me.team && board.assignments[i] === enemy) n++
    }
    return n
  }
}

