import { Vector3 } from 'three'
import { beforeEach, describe, expect, it } from 'vitest'
import { createCommand } from '../../src/control/Controller'
import { DEFENCE_OPTIONS, DEFENCE_PLAN, DefencePlan } from '../../src/ai/defencePlan'
import { DefenceThreats } from '../../src/ai/defenceThreats'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { A6M5 } from '../../src/specs/a6m5'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'
import type { AircraftSpec } from '../../src/specs/types'

/**
 * # 用哪一招防禦
 *
 * 被咬的時候，每一招用兩架的性能往前推算，代價換算成秒，挑最小的。
 */

const MUSTANG = applyFeel(P51D, GAME_FEEL), ZERO = applyFeel(A6M5, GAME_FEEL), DT = 1 / 240

/** 在 (x, y, z)、朝航向 `heading` 度（0 = −Z）平飛的一架 */
function plane(spec: AircraftSpec, x: number, y: number, z: number, heading: number, tas: number): Aircraft {
  const a = new Aircraft(spec, y, tas), h = heading * Math.PI / 180
  a.state.position.set(x, y, z)
  a.state.velocity.set(Math.sin(h) * tas, 0, -Math.cos(h) * tas)
  return a
}
/** 各招的代價 */
function costs(self: Aircraft, foe: Aircraft, floor = 0, debt = 0): Float64Array {
  const plan = new DefencePlan()
  plan.update(self, foe, floor, debt, undefined, NEUTRAL_PILOT, DT, createCommand())
  return plan.costs
}
const cheapest = (c: Float64Array, wanted: (o: typeof DEFENCE_OPTIONS[number]) => boolean): number =>
  Math.min(...DEFENCE_OPTIONS.map((o, i) => wanted(o) ? c[i]! : Infinity))

describe('用哪一招防禦', () => {
  let plan: DefencePlan
  beforeEach(() => { plan = new DefencePlan() })

  it('近距離被指著時，直直飛比急轉貴', () => {
    for (const spec of [MUSTANG, ZERO]) {
      const c = costs(plane(spec, 0, 3000, 0, 0, 150), plane(ZERO, 0, 3000, 400, 0, 160))
      const straight = cheapest(c, (o) => o.side === 0 && o.pitch > 0), turning = cheapest(c, (o) => o.side !== 0)
      // 他跟得上機頭，但追不上急轉的提前量：差的是好幾秒的槍口前時間
      expect(straight).toBeGreaterThan(turning + 20)
    }
  })

  it('朝他那一側轉，比把背給他便宜', () => {
    // 他在右後方，機頭指著我
    const c = costs(plane(MUSTANG, 0, 3000, 0, 0, 150), plane(ZERO, 350, 3000, 560, -32, 160))
    expect(cheapest(c, (o) => o.side > 0)).toBeLessThan(cheapest(c, (o) => o.side < 0))
  })

  it('離地不夠時不往下，高度夠就只是比較貴', () => {
    const down = (y: number): number => {
      const c = costs(plane(MUSTANG, 0, y, 0, 0, 150), plane(ZERO, 0, y, 400, 0, 150))
      return cheapest(c, (o) => o.pitch < 0) - cheapest(c, (o) => o.pitch >= 0)
    }
    expect(down(330)).toBeGreaterThan(80)
    expect(down(3000)).toBeLessThan(40)
  })

  it('已經向右壓著坡度時，換到左邊比較貴：滾過去的那段拉不了彎', () => {
    const self = plane(MUSTANG, 0, 3000, 0, 0, 150), foe = plane(ZERO, 0, 3000, 400, 0, 160)
    const level = costs(self, foe)
    expect(level[0]).toBeCloseTo(level[1]!, 3)
    self.state.orientation.setFromAxisAngle(new Vector3(0, 0, -1), 75 * Math.PI / 180)
    const banked = costs(self, foe)
    expect(banked[0]).toBeLessThan(banked[1]! - 1)
  })

  it('這段防禦已經掉很多高度時，再往下更貴', () => {
    const self = plane(MUSTANG, 0, 3000, 0, 0, 150), foe = plane(ZERO, 0, 3000, 400, 0, 160)
    const extra = (debt: number): number => {
      const c = costs(self, foe, 0, debt)
      return cheapest(c, (o) => o.pitch < 0 && o.side !== 0) - cheapest(c, (o) => o.pitch === 0)
    }
    expect(extra(300)).toBeGreaterThan(extra(0) + 1)
  })

  it('另一架敵機指著的那一側比較貴', () => {
    const self = plane(MUSTANG, 0, 3000, 0, 0, 150), foe = plane(ZERO, 0, 3000, 400, 0, 160)
    // 第二架從右前方迎面飛來，向右轉會轉進他的槍口
    const second = plane(ZERO, 1300, 3000, -400, -90, 140), group = new DefenceThreats()
    second.state.orientation.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
    group.beginScan(DT)
    group.observe(self, foe, 1, 400, null); group.observe(self, second, 1, 1360, null); group.endScan()
    const plan = new DefencePlan()
    plan.update(self, foe, 0, 0, group, NEUTRAL_PILOT, DT, createCommand())
    const alone = costs(self, foe)
    expect(plan.costs[0]! - alone[0]!).toBeGreaterThan(plan.costs[1]! - alone[1]! + 0.5)
  })

  it('還沒到下一次比較就不換招', () => {
    const self = plane(MUSTANG, 0, 3000, 0, 0, 150), foe = plane(ZERO, 0, 3000, 400, 0, 160), out = createCommand()
    plan.update(self, foe, 0, 0, undefined, NEUTRAL_PILOT, DT, out)
    const first = plan.choice
    foe.state.position.set(-400, 3000, 200)
    for (let t = DT; t < DEFENCE_PLAN.every - 0.1; t += DT) plan.update(self, foe, 0, 0, undefined, NEUTRAL_PILOT, DT, out)
    expect(plan.choice).toBe(first)
    expect(plan.count).toBe(1)
  })

  it('方向是單位向量，油門全開，停下來就忘掉', () => {
    const out = createCommand()
    plan.update(plane(MUSTANG, 0, 3000, 0, 0, 150), plane(ZERO, 0, 3000, 400, 0, 160), 0, 0, undefined, NEUTRAL_PILOT, DT, out)
    expect(out.aimWorld.length()).toBeCloseTo(1, 5)
    expect(out.throttle).toBeGreaterThanOrEqual(1)
    expect(plan.label).not.toBe('off')
    plan.stop()
    expect(plan.label).toBe('off')
  })
})
