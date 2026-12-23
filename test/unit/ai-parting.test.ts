import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { bestSustainedTurnRadiusCached } from '../../src/analysis/envelope'
import { LeavePlan } from '../../src/ai/leavePlan'
import { Apart, coming, PARTING, parted, running } from '../../src/ai/parting'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { STALEMATE, Stalemate } from '../../src/ai/stalemate'
import { createCommand } from '../../src/control/Controller'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { F6F5 } from '../../src/specs/f6f5'
import { KI84 as KI84_SPEC } from '../../src/specs/ki84'

const DEG = Math.PI / 180, DT = 1 / 240, F6F = applyFeel(F6F5, GAME_FEEL), KI84 = applyFeel(KI84_SPEC, GAME_FEEL)

/** 平飛的一架；航向 0 = −Z、90 = +X；`g` 是向右壓坡度轉彎的過載 */
function plane(z: number, heading: number, g = 1, spec = KI84): Aircraft {
  const a = new Aircraft(spec, 3000, 145), h = heading * DEG, q = a.state.orientation
  a.state.position.set(0, 3000, z)
  a.state.velocity.set(Math.sin(h) * 145, 0, -Math.cos(h) * 145)
  q.setFromAxisAngle(new Vector3(0, 1, 0), -h)
  q.multiply(q.clone().setFromAxisAngle(new Vector3(0, 0, -1), Math.acos(1 / g)))
  a.diag.aero.tas = 145
  a.diag.loadFactor = g
  return a
}
/** 同一架換成另一個姿態與位置 */
function become(a: Aircraft, b: Aircraft): void {
  a.state.position.copy(b.state.position); a.state.velocity.copy(b.state.velocity)
  a.state.orientation.copy(b.state.orientation); a.diag.loadFactor = b.diag.loadFactor
}
const me = plane(0, 0, 1, F6F), room = 2 * bestSustainedTurnRadiusCached(F6F, 3000)

describe('兩架背對背飛開', () => {
  it('背對我飛走、離得夠我掉頭才算，輕微擺動也算；正在硬轉、迎面來、太近都不算', () => {
    expect(parted(me, plane(room + 300, 180))).toBe(true)
    expect(parted(me, plane(room + 300, 180, 2))).toBe(true)
    expect(parted(me, plane(room + 300, 180, 4))).toBe(false)
    expect(parted(me, plane(room + 300, 0))).toBe(false)
    expect(parted(me, plane(room + 300, 90))).toBe(false)
    expect(parted(me, plane(room * PARTING.room - 100, 180))).toBe(false)
    // 我從後面追著他
    expect(parted(plane(0, 180, 1, F6F), plane(room + 300, 180))).toBe(false)
  })

  it('朝我飛來的才算來找我；飛走的、從旁邊路過的不算', () => {
    expect(coming(me, plane(1000, 0))).toBe(true)
    expect(coming(me, plane(1000, 40))).toBe(true)
    expect(coming(me, plane(1000, 90))).toBe(false)
    expect(coming(me, plane(1000, 180))).toBe(false)
  })

  it('他在我下面跑掉了就不必再往上爬；比我高、硬轉回來、朝我來、我正追上他的照舊', () => {
    const up = plane(0, 180, 1, F6F)
    const below = (heading: number, g = 1, y = 2700): Aircraft => { const a = plane(-room - 300, heading, g); a.state.position.y = y; return a }
    expect(running(up, below(0))).toBe(true)
    expect(running(up, below(0, 1, 3300))).toBe(false)
    expect(running(up, below(0, 7))).toBe(false)
    expect(running(up, below(180))).toBe(false)
    expect(running(up, below(90))).toBe(false)
    // 我比他快，從後面追上他
    const fast = plane(0, 0, 1, F6F)
    fast.state.velocity.multiplyScalar(1.3)
    expect(running(fast, below(0))).toBe(false)
  })

  it('背對背的量表：他擺一下不會馬上不算，過一陣子才退掉；朝我飛來就立刻不算', () => {
    const away = plane(room + 300, 180), hard = plane(room + 300, 180, 7)
    const run = (seconds: number, then: Aircraft): boolean => {
      const a = new Apart(), foe = plane(room + 300, 180)
      expect(a.update(me, foe, DT)).toBe(true)
      become(foe, then)
      let on = true
      for (let t = 0; t < seconds; t += DT) on = a.update(me, foe, DT)
      return on
    }
    expect(run(1, hard)).toBe(true)
    expect(run(15, hard)).toBe(false)
    expect(run(15, away)).toBe(true)
    expect(run(DT, plane(room + 300, 0))).toBe(false)
  })

  it('離開到一半他照直飛走，馬上放手，不等選定的那幾秒；他在轉就照舊拉開', () => {
    const leaving = (after: Aircraft): boolean => {
      const plan = new LeavePlan(), update = (t: Aircraft): boolean => plan.update(me, t, true, true, Math.PI, 0, NEUTRAL_PILOT, 0.1)
      const foe = plane(400, 180, 7)
      expect(update(foe)).toBe(true)
      become(foe, after)
      return update(foe)
    }
    expect(leaving(plane(room + 200, 180, 7))).toBe(true)
    expect(leaving(plane(room + 200, 180))).toBe(false)
  })

  it('僵持量表滿了也不對著飛走的人換打法；已經在拉高的就中止', () => {
    const run = (s: Stalemate, foe: Aircraft): boolean => {
      s.level = 1
      return s.update(me, foe, foe.state.position.z, Math.PI, 0, false, DT, createCommand(), true)
    }
    const s = new Stalemate(), foe = plane(room + 200, 180, 7)
    run(s, foe)
    expect(run(s, foe)).toBe(true)
    become(foe, plane(room + 200, 180))
    expect(run(s, foe)).toBe(false)
    const fresh = new Stalemate()
    run(fresh, foe)
    expect(run(fresh, foe)).toBe(false)
    expect(STALEMATE.range).toBeGreaterThan(room + 200)
  })
})
