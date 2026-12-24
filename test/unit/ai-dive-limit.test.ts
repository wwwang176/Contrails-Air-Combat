import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { DIVE_LIMIT, limitAim, limitDive, pullOut, steepest } from '../../src/ai/diveLimit'
import { DEFAULT_SAFETY, recoveryAltitude, recoveryClearance } from '../../src/ai/safety'
import { secondsToShot } from '../../src/ai/targetPlan'
import { TURN_OPTIONS, TURN_PLAN, TurnPlan, type TurnForecast } from '../../src/ai/turnPlan'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { BF109K4 } from '../../src/specs/bf109k4'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'

const P51 = applyFeel(P51D, GAME_FEEL), K4 = applyFeel(BF109K4, GAME_FEEL)

const DEG = Math.PI / 180

describe('俯角上限', () => {
  it('越低、越快、拉得到的過載越少，准許的俯角越淺', () => {
    const base = steepest(150, 6, 500)
    expect(base).toBeGreaterThan(0.2)
    expect(base).toBeLessThan(1)
    expect(steepest(150, 6, 300)).toBeLessThan(base)
    expect(steepest(190, 6, 500)).toBeLessThan(base)
    expect(steepest(150, 3, 500)).toBeLessThan(base)
  })

  it('夠高時垂直也行，貼地時只能平飛', () => {
    expect(steepest(150, 6, 5000)).toBe(1)
    expect(steepest(150, 6, 0)).toBe(0)
    expect(steepest(150, 6, -50)).toBe(0)
    expect(steepest(40, 0.5, 100)).toBeGreaterThanOrEqual(0)
  })

  it('准許的俯角打完那幾秒之後，高度還在防墜線以上', () => {
    for (const v of [110, 150, 200]) for (const n of [4, 6, 8]) for (const h of [100, 300, 600, 1000]) {
      const s = steepest(v, n, h), left = h - s * v * DIVE_LIMIT.lead
      const need = recoveryAltitude(v, -Math.asin(s), n) * DEFAULT_SAFETY.factor
      expect(left, `v${v} n${n} h${h}`).toBeGreaterThanOrEqual(need - 1e-6)
    }
  })

  it('只抬俯仰，左右不動；往上的與夠淺的不碰', () => {
    const a = { x: 0.3, y: -0.9, z: -0.2 }, k = Math.hypot(a.x, a.y, a.z), aim = { x: a.x / k, y: a.y / k, z: a.z / k }
    limitAim(aim, 1, 0, 0, 150, 6, 300)
    expect(-aim.y).toBeCloseTo(steepest(150, 6, 300), 6)
    expect(Math.hypot(aim.x, aim.y, aim.z)).toBeCloseTo(1, 6)
    expect(aim.x / aim.z).toBeCloseTo(a.x / a.z, 6)
    for (const y of [0.5, -0.02]) {
      const b = { x: Math.sqrt(1 - y * y), y, z: 0 }
      limitAim(b, 0, 0, -1, 150, 6, 300)
      expect(b.y).toBe(y)
    }
  })

  it('航跡已經比上限陡時，左右收回目前航向', () => {
    // 往 −Z 陡俯衝，他在正下方偏右後
    const aim = { x: 0.2, y: -Math.sqrt(1 - 0.05), z: 0.1 }
    limitAim(aim, 0, -0.95, -Math.sqrt(1 - 0.95 ** 2), 150, 6, 300)
    expect(aim.z).toBeLessThan(0)
    expect(Math.abs(aim.x / aim.z)).toBeLessThan(0.05)
  })

  it('拉平要用掉的高度：往上不用，越陡越多', () => {
    expect(pullOut(150, 0.4, 6)).toBe(0)
    expect(pullOut(150, -0.9, 6)).toBeGreaterThan(pullOut(150, -0.4, 6))
    expect(pullOut(150, -0.4, 6)).toBeGreaterThan(0)
  })
})

describe('俯角上限用在 AI 身上', () => {
  const plane = (spec: typeof P51, x: number, y: number, z: number, heading: number, v = 145): Aircraft => {
    const a = new Aircraft(spec, y, v)
    a.state.position.set(x, y, z)
    a.state.velocity.set(Math.sin(heading) * v, 0, -Math.cos(heading) * v)
    a.state.orientation.setFromAxisAngle(new Vector3(0, 1, 0), -heading)
    return a
  }

  it('敵機在正下方時，低空不直直往下指', () => {
    const me = plane(K4, 0, 500, 0, 0), aim = new Vector3(0, -1, 0)
    limitDive(me, 0, aim)
    expect(aim.length()).toBeCloseTo(1, 5)
    expect(Math.asin(-aim.y) / DEG).toBeLessThan(50)
    expect(aim.z).toBeLessThan(0)
    // 地面高的地方，離地才算數
    const hill = new Vector3(0, -1, 0)
    limitDive(me, 300, hill)
    expect(hill.y).toBeGreaterThan(aim.y)
    // 一樣的情形在高空照舊
    me.state.position.y = 5000
    aim.set(0, -1, 0)
    limitDive(me, 0, aim)
    expect(aim.y).toBeLessThan(-0.99)
    expect(recoveryClearance(me.spec)).toBeGreaterThan(0)
  })

  it('他在前下方很陡的地方：貼海的比高空的慢很多才打得到', () => {
    for (const [spec, x, z] of [[K4, 0, -450], [P51, 423, -154]] as const) {
      const me = plane(spec, 0, 900, 0, 0, 140), foe = plane(P51, x, 60, z, 0, 125)
      expect(secondsToShot(me, foe, 0), spec.id).toBeGreaterThan(secondsToShot(me, foe, -4000) + 6)
    }
  })

  it('指到他時還夠高、接著拉平就不夠的，不選翻轉下拉', () => {
    const y = 3000, last = TURN_OPTIONS.length - 1
    const me = plane(K4, 0, y, 0, 0, 140), foe = plane(P51, 0, y - 840, 150, Math.PI)
    const out: TurnForecast = { seconds: 0, drop: 0, deep: 0, rise: 0, speed: 0, under: 0, exposed: 0, flak: 0 }
    new TurnPlan().predict(me, foe, last, out)
    expect(out.deep).toBeGreaterThan(out.drop + 50)
    const cost = (floor: number): number => {
      const t = new TurnPlan(), aim = foe.state.position.clone().sub(me.state.position).normalize()
      t.apply(me, foe, aim, 100 * DEG, 60 * DEG, floor, 0, NEUTRAL_PILOT, 1 / 240)
      return t.costs[last]!
    }
    expect(cost(y - TURN_PLAN.floor - (out.drop + out.deep) / 2)).toBeGreaterThan(100)
    expect(cost(y - TURN_PLAN.floor - out.deep - 1)).toBeLessThan(100)
  })
})
