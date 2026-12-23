import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { AiController } from '../../src/ai/AiController'
import { DODGE, DodgeWill, GUARD } from '../../src/ai/dodge'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { createTargetBoard } from '../../src/ai/target'
import { createCommand } from '../../src/control/Controller'
import { JU87 } from '../../src/specs/ju87'
import { P51D } from '../../src/specs/p51d'
import { KI84 } from '../../src/specs/ki84'
import { createBombBay } from '../../src/weapons/bomb'
import { loadoutOf } from '../../src/weapons/stores'
import { createGroundTarget } from '../../src/world/groundTargets'

/** 俯衝轟炸機平飛進場或脫離時被戰鬥機咬住：先閃，閃完再回來投彈 */
describe('想不想先閃', () => {
  const run = (w: DodgeWill, seconds: number, alarm: number, over: { tail?: number, hit?: boolean, to?: number } = {}): boolean => {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      w.update(alarm, over.tail ?? Infinity, over.hit ?? false, over.to ?? 60, 0.1, NEUTRAL_PILOT)
    }
    return w.active
  }

  it('被穩穩瞄著一下就閃；掃過一下不閃；被打中當下就閃', () => {
    expect(run(new DodgeWill(), DODGE.rise + 0.1, 1)).toBe(true)
    expect(run(new DodgeWill(), DODGE.rise / 2, 1)).toBe(false)
    expect(run(new DodgeWill(), 0.1, 0, { hit: true })).toBe(true)
  })

  it('甩掉之後過一會兒才停', () => {
    const w = new DodgeWill()
    run(w, 1, 1)
    expect(run(w, DODGE.clear / 2, 0)).toBe(true)
    expect(run(w, DODGE.clear, 0)).toBe(false)
  })

  it('帶著彈時閃太久就回去投；空手的不受限', () => {
    const w = new DodgeWill(), empty = new DodgeWill()
    expect(run(w, DODGE.patience + 1, 1)).toBe(false)
    expect(run(empty, DODGE.patience + 1, 1, { to: Infinity })).toBe(true)
  })

  it('快到目標上空了就不閃', () => {
    expect(run(new DodgeWill(), 2, 1, { to: DODGE.commit - 1 })).toBe(false)
  })
})

describe('控制器', () => {
  const DT = 1 / 240
  const craft = (spec: typeof JU87, z: number, speed: number): Aircraft => {
    const a = new Aircraft(spec, 1500, speed)
    a.state.position.set(0, 1500, z)
    a.state.velocity.set(0, 0, -speed)
    a.update(new Vector3(0, 0, -1), 0.7, DT)
    return a
  }
  const setup = () => {
    const self = craft(JU87, 0, 90), foe = craft(P51D, 350, 110), ai = new AiController(), out = createCommand()
    ai.board = createTargetBoard([
      { index: 0, aircraft: self, team: 'blue', alive: true }, { index: 1, aircraft: foe, team: 'red', alive: true }])
    ai.selfIndex = 0
    ai.groundTargets = [createGroundTarget(0, 'usTruck', 'red', 0, -5000, 0)]
    ai.bombBay = createBombBay(loadoutOf('ju87'))
    return { self, foe, ai, fly: (s: number) => { for (let i = 0; i < s * 240; i++) ai.update(self, DT, out); return out } }
  }

  it('平飛進場被咬就閃，不再直直飛向目標', () => {
    const c = setup(), out = c.fly(1.5)
    expect(c.ai.dodge.active).toBe(true)
    expect(c.ai.intent).toBe('defend')
    expect(Math.abs(out.aimWorld.x)).toBeGreaterThan(0.3)
  })

  it('已經翻轉或俯衝就不閃', () => {
    const c = setup()
    c.ai.diveBomb.phase = 'dive'
    c.ai.diveBomb.aim.set(0, 0, -900)
    c.fly(1.5)
    expect(c.ai.diveBomb.phase).toBe('dive')
    expect(c.ai.dodge.active).toBe(false)
  })

  it('敵機沒在瞄了、還沒放心之前也不去追他', () => {
    const c = setup()
    c.fly(1.5)
    c.foe.state.position.set(0, 1500, -2500)
    c.fly(DODGE.clear - 0.4)
    expect(c.ai.dodge.active).toBe(true)
    expect(c.ai.intent).toBe('defend')
  })

  it('敵機離開後回到投彈流程', () => {
    const c = setup()
    c.fly(1.5)
    c.foe.state.position.set(0, 1500, 9000)
    c.fly(DODGE.clear + 1.5)
    expect(c.ai.dodge.active).toBe(false)
    expect(c.ai.groundTarget).toBe(c.ai.groundTargets[0])
  })
})

/** 打地面目標的戰鬥機：有人瞄準就立刻自衛，但不因為他移開一下就回頭，免得來回換 */
describe('打地面的戰鬥機何時自衛', () => {
  /** 這一步是不是在打地面 */
  const strafing = (ai: AiController): boolean => ai['surface'].groundStrafeActive
  const DT = 1 / 240
  const setup = () => {
    const craft = (spec: typeof KI84, z: number): Aircraft => {
      const a = new Aircraft(spec, 600, 130)
      a.state.position.set(0, 600, z)
      a.state.velocity.set(0, 0, -130)
      a.update(new Vector3(0, 0, -1), 0.7, DT)
      return a
    }
    const self = craft(KI84, 0), foe = craft(P51D, 9000), ai = new AiController(), out = createCommand()
    const me = { index: 0, aircraft: self, team: 'blue' as const, alive: true, hp: 800 }
    ai.board = createTargetBoard([me, { index: 1, aircraft: foe, team: 'red', alive: true, hp: 800 }])
    ai.selfIndex = 0
    ai.groundTargets = [createGroundTarget(0, 'usTruck', 'red', 0, -6000, 0)]
    ai.priorityGroundUnit = 'usTruck'
    const fly = (s: number): void => { for (let i = 0; i < s * 240; i++) ai.update(self, DT, out) }
    fly(0.3)
    expect(strafing(ai)).toBe(true)
    return { ai, me, foe, fly }
  }
  const behind = 350, gone = 9000

  it('被瞄準就插隊；他移開後過一會兒才回去打地面', () => {
    const c = setup()
    c.foe.state.position.z = behind
    c.fly(0.3)
    expect(c.ai.guard.active).toBe(true)
    expect(strafing(c.ai)).toBe(false)
    c.foe.state.position.z = gone
    c.fly(GUARD.clear / 2)
    expect(strafing(c.ai)).toBe(false)
    c.fly(GUARD.clear)
    expect(c.ai.guard.active).toBe(false)
    expect(strafing(c.ai)).toBe(true)
  })

  it('附近沒有敵機威脅時被打中（高砲）不放下目標', () => {
    const c = setup()
    c.me.hp -= 100
    c.fly(0.3)
    expect(c.ai.guard.active).toBe(false)
    expect(strafing(c.ai)).toBe(true)
  })
})
