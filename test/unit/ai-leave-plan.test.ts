import { beforeEach, describe, expect, it } from 'vitest'
import { createCommand } from '../../src/control/Controller'
import { LEAVE_OPTIONS, LEAVE_PLAN, LeavePlan, leaveRange } from '../../src/ai/leavePlan'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { A6M5 } from '../../src/specs/a6m5'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'
import type { AircraftSpec } from '../../src/specs/types'

/**
 * # 選怎麼離開
 *
 * 打完一輪或打不下去時，每種離開方式用兩架的性能往前推算，代價換算成秒，挑最小的。
 */

const MUSTANG = applyFeel(P51D, GAME_FEEL), ZERO = applyFeel(A6M5, GAME_FEEL), DT = 1 / 240

/** 在 (x, y, z)、朝航向 `heading` 度（0 = −Z）平飛的一架 */
function plane(spec: AircraftSpec, x: number, y: number, z: number, heading: number, tas: number): Aircraft {
  const a = new Aircraft(spec, y, tas), h = heading * Math.PI / 180
  a.state.position.set(x, y, z)
  a.state.velocity.set(Math.sin(h) * tas, 0, -Math.cos(h) * tas)
  return a
}
/** 規則一直想離開，跑 `seconds` 秒；兩架都不動，只看選擇 */
function run(plan: LeavePlan, self: Aircraft, foe: Aircraft, seconds: number, wanted = true, weak = false, floor = 0, aspect = Math.PI): boolean {
  let on = false
  for (let t = 0; t < seconds; t += DT) on = plan.update(self, foe, wanted, weak, aspect, floor, NEUTRAL_PILOT, DT)
  return on
}
/** 真的要走的話，最便宜的那一種往上還是往下 */
function pitchOf(self: Aircraft, foe: Aircraft, floor = 0): number {
  const plan = new LeavePlan()
  run(plan, self, foe, DT, true, false, floor)
  let best = 0
  LEAVE_OPTIONS.forEach((o, i) => { if (o.side === undefined && plan.costs[i]! < plan.costs[best]!) best = i })
  return LEAVE_OPTIONS[best]!.pitch
}

describe('選怎麼離開', () => {
  let plan: LeavePlan
  beforeEach(() => { plan = new LeavePlan() })

  it('規則不想離開就不動', () => {
    expect(run(plan, plane(MUSTANG, 0, 4000, 0, 0, 180), plane(ZERO, 0, 3900, 300, 0, 110), 1, false)).toBe(false)
    expect(plan.choice).toBe(-1)
  })

  it('俯衝打完、速度很快、人在他上方：不往下送高度', () => {
    expect(pitchOf(plane(MUSTANG, 0, 4000, 0, 0, 185), plane(ZERO, 0, 3900, 300, 180, 100))).toBeGreaterThan(0)
  })

  it('同樣被咬在後面，不同飛機選的不一樣：俯衝快的往下衝，俯衝慢的不衝', () => {
    const chased = (self: AircraftSpec, foe: AircraftSpec): number =>
      pitchOf(plane(self, 0, 4000, 0, 0, 130), plane(foe, 0, 4000, 400, 0, 140))
    expect(chased(MUSTANG, ZERO)).toBeLessThan(-30 * Math.PI / 180)
    expect(chased(ZERO, MUSTANG)).toBeGreaterThan(-20 * Math.PI / 180)
  })

  it('他正咬在後面時，直直走是在他槍口前飛：先不走', () => {
    expect(run(plan, plane(MUSTANG, 0, 4000, 0, 0, 150), plane(MUSTANG, 0, 4000, 400, 0, 160), 0.5)).toBe(false)
    expect(plan.count).toBe(0)
  })

  it('同一個位置，他的機頭指著我時直直走比較貴', () => {
    const straight = (heading: number): number => {
      const p = new LeavePlan()
      run(p, plane(MUSTANG, 0, 4000, 0, 0, 150), plane(MUSTANG, 0, 4000, 400, heading, 160), DT)
      const at = (stay: boolean): number => Math.min(...LEAVE_OPTIONS.map((o, i) => (o.side !== undefined) === stay ? p.costs[i]! : Infinity))
      return at(false) - at(true)
    }
    expect(straight(0)).toBeGreaterThan(10)
    expect(straight(180)).toBeLessThan(0)
  })

  it('離地不夠時不選會撞地的方式', () => {
    const self = plane(MUSTANG, 0, 450, 0, 0, 130), foe = plane(ZERO, 0, 700, 350, 0, 130)
    expect(pitchOf(self, foe)).toBeGreaterThan(-20 * Math.PI / 180)
  })

  it('比他低又貼著海面時，俯衝再快也不往下', () => {
    const self = plane(MUSTANG, 0, 180, 0, 0, 105), foe = plane(ZERO, 0, 360, 330, 0, 102)
    expect(pitchOf(self, foe)).toBeGreaterThanOrEqual(0)
    // 已經低於下限時，不再往下的那幾種照常比，不跟著一起判不合格
    run(plan, self, foe, DT)
    expect(Math.min(...plan.costs)).toBeLessThan(90)
  })

  it('機頭正對著他就先打，不離開', () => {
    const self = plane(MUSTANG, 0, 4000, 0, 0, 160), foe = plane(ZERO, 0, 4000, -500, 0, 130)
    expect(run(plan, self, foe, 1, true, false, 0, 0.05)).toBe(false)
    expect(run(plan, self, foe, 1, true, false, 0, 1)).toBe(true)
  })

  it('已經離得夠遠就不用離開', () => {
    expect(run(plan, plane(MUSTANG, 0, 4000, 0, 0, 180), plane(ZERO, 0, 3500, 9000, 0, 110), 1)).toBe(false)
  })

  it('選定之後至少做一段時間，不會每次決策換一種', () => {
    const self = plane(MUSTANG, 0, 4000, 0, 0, 130), foe = plane(ZERO, 0, 4000, 400, 0, 140)
    run(plan, self, foe, DT)
    const first = plan.choice
    // 局面整個反過來：重選的話會改成拉高
    self.state.velocity.set(0, 0, -185); foe.state.position.y = 3900; foe.state.velocity.set(0, 0, 100)
    expect(pitchOf(self, foe)).toBeGreaterThan(0)
    run(plan, self, foe, 3.5)
    expect(plan.choice).toBe(first)
    expect(plan.count).toBe(1)
  })

  it('轉得贏他的不等恢復：夠遠就回頭；轉不贏的要等', () => {
    const far = (self: AircraftSpec, foe: AircraftSpec): boolean => {
      const p = new LeavePlan(), a = plane(self, 0, 4000, 0, 0, 190), b = plane(foe, 0, 4000, 300, 90, 120)
      expect(run(p, a, b, DT, true, true)).toBe(true)
      b.state.position.z = leaveRange(a, b, self === MUSTANG ? 1 : 0) * 1.3
      return run(p, a, b, LEAVE_PLAN.every + 0.2, true, true)
    }
    expect(far(ZERO, MUSTANG)).toBe(false)
    expect(far(MUSTANG, ZERO)).toBe(true)
  })

  it('寫進指令的方向是單位向量，而且全油門', () => {
    const self = plane(MUSTANG, 0, 4000, 0, 0, 180), foe = plane(ZERO, 0, 3900, 300, 0, 110), out = createCommand()
    run(plan, self, foe, DT); plan.command(self, foe, out)
    expect(out.aimWorld.length()).toBeCloseTo(1, 5)
    expect(out.throttle).toBeGreaterThan(1)
  })
})
