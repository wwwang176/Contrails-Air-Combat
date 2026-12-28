import { describe, expect, it } from 'vitest'
import { BATTLE_LOAD_STEPS, battleLoadPlan } from '../../src/app/battleLoadPlan'

describe('進關卡的進度分配', () => {
  it('一步接一步，從 0 走到 1', () => {
    const plan = battleLoadPlan('leuna')
    let at = 0
    for (const s of BATTLE_LOAD_STEPS) {
      expect(plan[s].from).toBeCloseTo(at, 9)
      expect(plan[s].to).toBeGreaterThan(plan[s].from)
      at = plan[s].to
    }
    expect(at).toBeCloseTo(1, 9)
  })

  it('照地圖分：洛伊納鋪地形佔的比海上多', () => {
    const share = (k: 'leuna' | 'sea'): number => { const s = battleLoadPlan(k)['loading.terrain']; return s.to - s.from }
    expect(share('leuna')).toBeGreaterThan(share('sea') * 3)
  })
})
