import { beforeAll, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { AiController } from '../../src/ai/AiController'
import { createBattle, stepBattle } from '../../src/battle/setup'
import { battleConfigFrom, uniform } from '../../src/battle/skirmish'
import { clearImpacts } from '../../src/world/events'
import { clearKills } from '../../src/world/kills'

/**
 * # 低空的敵機在側後下方：不俯衝到要防墜來救
 *
 * 我在 900 m，他貼海平直飛、在我側後方 450 m。直直往下指著他的話會俯到 −80° 以上，
 * 防墜搶走操縱硬拉，一槍沒開，高度與速度都沒了。
 */
describe('低空的敵機在側後下方', () => {
  let grabbed = 0, low = Infinity, slow = Infinity
  beforeAll(() => {
    const b = createBattle(new AiController(), { ...battleConfigFrom(uniform('bf109k4', 1, 'p51d', 1)), altitude: 1500 }, 1)
    const me = b.world.combatants[0]!, foe = b.world.combatants[1]!, ai = me.controller as AiController
    const put = (c: typeof me, x: number, y: number, z: number, v: number): void => {
      const s = c.aircraft.state
      s.position.set(x, y, z); s.velocity.set(0, 0, -v); s.orientation.setFromAxisAngle(new Vector3(0, 1, 0), 0)
    }
    foe.controller.update = () => {}
    put(me, 0, 900, 0, 140)
    me.aircraft.prevPosition.copy(me.aircraft.state.position)
    for (let i = 0; i < 9 * 240; i++) {
      const t = i / 240
      put(foe, 345, 60, 289 - 125 * t, 125)
      foe.hp = 1e6
      stepBattle(b, 1 / 240)
      clearImpacts(b.world.hitEvents); clearKills(b.world.killEvents)
      const u = me.aircraft.state.velocity, down = Math.asin(-u.y / u.length()) * 180 / Math.PI
      low = Math.min(low, me.aircraft.state.position.y); slow = Math.min(slow, u.length())
      if (down > 25 && (ai as unknown as { safetyAction: string }).safetyAction === 'ground') grabbed++
    }
  })

  it('有往下追，俯衝中不用防墜來救', () => {
    expect(low).toBeLessThan(600)
    expect(grabbed).toBe(0)
  })

  it('速度沒有被硬拉掉', () => { expect(slow).toBeGreaterThan(130) })
})
