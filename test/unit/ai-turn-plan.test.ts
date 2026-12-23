import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { TURN_OPTIONS, TURN_PLAN, TurnPlan, type TurnForecast } from '../../src/ai/turnPlan'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { bestSustainedTurnSpeedCached, specificExcessPower } from '../../src/analysis/envelope'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'

/**
 * # 回頭時選轉法
 *
 * 敵人在側後方時，每種轉法用自己的性能往前推算幾秒，代價換算成秒，挑最小的。
 */

const SPEC = applyFeel(P51D, GAME_FEEL), DEG = Math.PI / 180, DT = 1 / 240, CONE = 75 * DEG

/** 往 −Z 飛、機頭俯仰 `pitch`、右坡度 `bank` 的一架 */
function me(y: number, tas: number, pitch = 0, bank = 0): Aircraft {
  const a = new Aircraft(SPEC, y, tas)
  a.state.velocity.set(0, Math.sin(pitch * DEG) * tas, -Math.cos(pitch * DEG) * tas)
  a.state.orientation.setFromAxisAngle(new Vector3(1, 0, 0), pitch * DEG)
    .multiply(a.state.orientation.clone().setFromAxisAngle(new Vector3(0, 0, 1), -bank * DEG))
  return a
}
/** 在方位 `bearing`、距離 `range`、往外飛的敵機 */
function foe(y: number, bearing: number, range = 700): Aircraft {
  const a = new Aircraft(SPEC, y, 140), s = Math.sin(bearing * DEG), c = -Math.cos(bearing * DEG)
  a.state.position.set(s * range, y, c * range)
  a.state.velocity.set(s * 140, 0, c * 140)
  return a
}
/** 第一次比較選到的轉法 */
function pick(self: Aircraft, target: Aircraft, floor = 0, stale = 0, down = false): { side: number; pitch: number } {
  const p = new TurnPlan()
  p.apply(self, target, new Vector3(0, down ? -0.6 : 0, 0.8), Math.PI, CONE, floor, stale, NEUTRAL_PILOT, DT)
  return TURN_OPTIONS[p.choice]!
}

describe('回頭時選轉法', () => {
  it('同高度的敵人在正後方、自己機頭略低還帶著坡度：轉過去不會栽下去', () => {
    const self = me(4000, 150, -12, 100), target = foe(4000, 170)
    const plan = new TurnPlan(), aim = new Vector3(), los = new Vector3(), nose = new Vector3()
    let low = 4000, t = 0
    for (; t < 15; t += DT) {
      los.copy(target.state.position).sub(self.state.position).normalize(); aim.copy(los)
      nose.set(0, 0, -1).applyQuaternion(self.state.orientation)
      if (nose.angleTo(los) < 25 * DEG) break
      plan.apply(self, target, aim, nose.angleTo(los), CONE, 0, 0, NEUTRAL_PILOT, DT)
      self.update(aim, 1.1, DT, 0, false)
      target.state.position.addScaledVector(target.state.velocity, DT)
      low = Math.min(low, self.state.position.y)
    }
    expect(t).toBeLessThan(12)
    expect(4000 - low).toBeLessThan(150)
  })

  it('推算跟真的飛一次差不多：平著轉 180°', () => {
    const option = TURN_OPTIONS.findIndex((o) => o.side === 1 && o.pitch === 0)
    const self = me(3000, 150), target = foe(3000, 170)
    const out: TurnForecast = { seconds: 0, drop: 0, deep: 0, rise: 0, speed: 0, under: 0, exposed: 0, flak: 0 }
    new TurnPlan().predict(self, target, option, out)
    const aim = new Vector3(), los = new Vector3()
    let t = 0
    for (; t < 15; t += DT) {
      los.copy(target.state.position).sub(self.state.position).normalize()
      const v = self.state.velocity
      if (los.angleTo(v) < TURN_PLAN.done) break
      const h = Math.atan2(v.x, -v.z) + CONE
      if (los.angleTo(v) < CONE) aim.copy(los)
      else aim.set(Math.sin(h), 0, -Math.cos(h))
      self.update(aim, 1.1, DT, 0, false)
      target.state.position.addScaledVector(target.state.velocity, DT)
    }
    expect(Math.abs(out.seconds - t)).toBeLessThan(1)
    expect(Math.abs(out.speed - self.state.velocity.length())).toBeLessThan(15)
  })

  it('掉的高度與結束時比他低的高度，都照自己的爬升率算成秒', () => {
    const climb = specificExcessPower(SPEC, 4000, bestSustainedTurnSpeedCached(SPEC, 4000) * 1.1, 1)
    const out: TurnForecast = { seconds: 0, drop: 0, deep: 0, rise: 0, speed: 0, under: 0, exposed: 0, flak: 0 }
    const price = (target: Aircraft, option: number): number => {
      const plan = new TurnPlan(), self = me(4000, 150)
      plan.apply(self, target, new Vector3(0, -0.6, 0.8), Math.PI, CONE, 0, 0, NEUTRAL_PILOT, DT)
      plan.predict(self, target, option, out)
      return plan.costs[option]! - out.seconds + (plan.choice === option ? TURN_PLAN.keep : 0)
    }
    const dive = price(foe(4000, 170), TURN_OPTIONS.findIndex((o) => o.side === 1 && o.pitch < -40 * DEG))
    expect(out.drop).toBeGreaterThan(200)
    expect(dive).toBeGreaterThan((out.drop + out.under * 0.4) / climb)
    const flat = price(foe(4600, 170), TURN_OPTIONS.findIndex((o) => o.side === 1 && o.pitch === 0))
    expect(out.under).toBeGreaterThan(400)
    expect(flat).toBeGreaterThan((out.drop + out.under * 0.4) / climb)
  })

  it('他低很多就准往下轉；離地不夠就不往下', () => {
    expect(pick(me(3500, 130), foe(1500, 170), 0, 0, true).pitch).toBeLessThan(0)
    expect(pick(me(3500, 130), foe(1500, 170), 3350, 0, true).pitch).toBeGreaterThanOrEqual(0)
  })

  it('上面交代不准壓機鼻時，再划算也不選往下的', () => {
    expect(pick(me(3500, 130), foe(1500, 170)).pitch).toBeGreaterThanOrEqual(0)
  })

  it('同一個圈繞煩了就不再平著轉', () => {
    expect(pick(me(3000, 115), foe(2800, 110)).pitch).toBe(0)
    expect(pick(me(3000, 115), foe(2800, 110), 0, 1).pitch).not.toBe(0)
  })

  it('他在正後方左右晃，不會跟著換邊', () => {
    const plan = new TurnPlan(), self = me(3000, 150), target = foe(3000, 179), aim = new Vector3()
    const sides = new Set<number>()
    for (let i = 0; i < 960; i++) {
      target.state.position.x = Math.floor(i / 120) % 2 === 0 ? 40 : -40
      plan.apply(self, target, aim.set(0, 0, 1), Math.PI, CONE, 0, 0, NEUTRAL_PILOT, DT)
      sides.add(TURN_OPTIONS[plan.choice]!.side)
    }
    expect(sides.size).toBe(1)
  })

  it('敵人在前方時不動瞄準方向', () => {
    const plan = new TurnPlan(), aim = new Vector3(0.6, -0.8, 0)
    plan.apply(me(3000, 150), foe(3000, 60), aim, 60 * DEG, CONE, 0, 0, NEUTRAL_PILOT, DT)
    expect(aim.toArray()).toEqual([0.6, -0.8, 0])
    expect(plan.choice).toBe(-1)
  })
})
