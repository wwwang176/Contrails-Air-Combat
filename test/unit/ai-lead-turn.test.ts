import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { CONES, DangerField } from '../../src/ai/dangerField'
import { LEAD_TURN, LeadTurn } from '../../src/ai/leadTurn'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { F6F5 } from '../../src/specs/f6f5'
import { A6M5 } from '../../src/specs/a6m5'
import { FW190 } from '../../src/specs/fw190'
import { KI84 } from '../../src/specs/ki84'

const DEG = Math.PI / 180, DT = 1 / 240

/** 在 (x, z)、朝航向 `heading` 度（0 = −Z）平飛的一架；`g` 是向右壓坡度轉彎的過載 */
function plane(spec: typeof F6F5, x: number, z: number, heading: number, g = 1): Aircraft {
  const a = new Aircraft(applyFeel(spec, GAME_FEEL), 3000, 145), h = heading * DEG, q = a.state.orientation
  a.state.position.set(x, 3000, z)
  a.state.velocity.set(Math.sin(h) * 145, 0, -Math.cos(h) * 145)
  q.setFromAxisAngle(new Vector3(0, 1, 0), -h)
  q.multiply(q.clone().setFromAxisAngle(new Vector3(0, 0, -1), Math.acos(1 / g)))
  a.diag.loadFactor = g
  return a
}
const me = plane(F6F5, 0, 0, 0)
const run = (t: LeadTurn, foe: Aircraft, seconds = 1, aim = new Vector3(), self = me): number => {
  for (let s = 0; s < seconds; s += DT) t.update(self, foe, true, DT, aim)
  return t.side
}

describe('提前轉彎', () => {
  it('他照直從旁邊迎面飛過：快交錯時就開始轉，瞄準點在那一側', () => {
    const t = new LeadTurn(), aim = new Vector3(), foe = plane(KI84, 120, -350, 180)
    const side = run(t, foe, 1, aim)
    expect(side).not.toBe(0)
    expect(Math.sign(aim.x)).toBe(side)
    expect(Math.abs(aim.y)).toBeLessThan(0.05)
  })

  it('還遠、正在轉、已經交錯、夾角不夠大的都不提前轉', () => {
    expect(run(new LeadTurn(), plane(KI84, 120, -1500, 180))).toBe(0)
    expect(run(new LeadTurn(), plane(KI84, 120, -350, 180, 3))).toBe(0)
    expect(run(new LeadTurn(), plane(KI84, 120, 350, 180))).toBe(0)
    expect(run(new LeadTurn(), plane(KI84, 120, -350, 130))).toBe(0)
  })

  it('轉完時想離他近一點、或飛機轉得慢，就要早一點轉', () => {
    /** 從多遠開始會轉，m */
    const start = (gap: number, self = me): number => {
      const was = LEAD_TURN.gap
      LEAD_TURN.gap = gap
      let z = 1500
      while (z > 0 && run(new LeadTurn(), plane(KI84, 120, -z, 180), LEAD_TURN.steady + 0.1, new Vector3(), self) === 0) z -= 50
      LEAD_TURN.gap = was
      return z
    }
    expect(start(200) - start(500)).toBeGreaterThan(200)
    expect(start(500)).toBeGreaterThan(0)
    expect(start(200, plane(FW190, 0, 0, 0)) - start(200, plane(A6M5, 0, 0, 0))).toBeGreaterThan(200)
  })

  it('旁邊有別的敵機就不算落單，太遠的不算', () => {
    const field = new DangerField(), foe = plane(KI84, 120, -350, 180), other = plane(KI84, 500, -900, 180)
    expect(field.alone(foe)).toBe(true)
    field.add(foe, 370)
    expect(field.alone(foe)).toBe(true)
    field.add(other, CONES.look + 100)
    expect(field.alone(foe)).toBe(true)
    field.add(other, 1000)
    expect(field.alone(foe)).toBe(false)
  })

  it('他得照直飛一小段才算路過', () => {
    expect(run(new LeadTurn(), plane(KI84, 120, -350, 180), LEAD_TURN.steady * 0.8)).toBe(0)
  })

  it('轉到一半他突然轉過來，下一步就放手', () => {
    const t = new LeadTurn(), foe = plane(KI84, 120, -350, 180)
    expect(run(t, foe)).not.toBe(0)
    const turning = plane(KI84, 120, -350, 180, 3)
    foe.state.orientation.copy(turning.state.orientation); foe.diag.loadFactor = 3
    expect(t.update(me, foe, true, DT, new Vector3())).toBe(false)
  })

  it('航向跟他差不多了就交回正常追擊；不准用時立刻放手', () => {
    const t = new LeadTurn(), foe = plane(KI84, 120, -350, 180)
    expect(run(t, foe)).not.toBe(0)
    foe.state.velocity.set(Math.sin(40 * DEG * t.side) * 145, 0, -Math.cos(40 * DEG) * 145)
    expect(t.update(me, foe, true, DT, new Vector3())).toBe(false)
    const other = new LeadTurn(), passing = plane(KI84, 120, -350, 180)
    expect(run(other, passing)).not.toBe(0)
    expect(other.update(me, passing, false, DT, new Vector3())).toBe(false)
  })

  it('自己幾乎垂直往下時，水平航向相反只是交叉，不提前轉', () => {
    const foe = plane(KI84, 120, -350, 180)
    const from = (dive: number): Aircraft => {
      const a = plane(F6F5, 0, 0, 0)
      a.state.position.y = foe.state.position.y + 350 * Math.tan(dive * DEG)
      a.state.velocity.set(0, -Math.sin(dive * DEG) * 145, -Math.cos(dive * DEG) * 145)
      return a
    }
    expect(run(new LeadTurn(), foe, 1, new Vector3(), from(10))).not.toBe(0)
    expect(run(new LeadTurn(), foe, 1, new Vector3(), from(60))).toBe(0)
  })
})
