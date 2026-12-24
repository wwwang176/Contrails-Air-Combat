import { Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { AWARENESS, Awareness, blindSpot } from '../../src/ai/awareness'
import { CONES, DangerField, gunPower, pickSeconds } from '../../src/ai/dangerField'
import { LEAVE_OPTIONS, LeavePlan } from '../../src/ai/leavePlan'
import { createPilot, NEUTRAL_PILOT } from '../../src/ai/pilot'
import { createTargetBoard, createTargetState, DEFAULT_TARGET, selectTarget, type TargetCandidate } from '../../src/ai/target'
import { chooseEgress, createGroundStrafeState } from '../../src/ai/shipAttack'
import { TARGET_WILL, TargetWill } from '../../src/ai/targetWill'
import { TURN_OPTIONS, TurnPlan } from '../../src/ai/turnPlan'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { A6M5 } from '../../src/specs/a6m5'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'
import type { AircraftSpec } from '../../src/specs/types'
import { createGroundBattery, GROUND_FLAK_SPEC, GROUND_LIGHT_FLAK_SPEC, SHIP_GUN_SPECS, type GunPlatform } from '../../src/world/shipGuns'

/**
 * # 混戰：避開旁邊其他敵機、挑目標
 *
 * 每一架已發現的敵機前方有一個危險錐體，沿路加總，算進各招與各目標的代價。
 */

const MUSTANG = applyFeel(P51D, GAME_FEEL), ZERO = applyFeel(A6M5, GAME_FEEL), DT = 1 / 240, DEG = Math.PI / 180

/** 在 (x, y, z)、朝航向 `heading` 度（0 = −Z，正 = 往右）平飛的一架；`bank` 是向右的坡度，度 */
function plane(x: number, y: number, z: number, heading = 0, tas = 150, bank = 0, spec: AircraftSpec = MUSTANG): Aircraft {
  const a = new Aircraft(spec, y, tas), h = heading * DEG
  a.state.position.set(x, y, z)
  a.state.velocity.set(Math.sin(h) * tas, 0, -Math.cos(h) * tas)
  a.state.orientation.setFromAxisAngle(new Vector3(0, 1, 0), -h)
  a.state.orientation.multiply(a.state.orientation.clone().setFromAxisAngle(new Vector3(0, 0, -1), bank * DEG))
  a.diag.aero.tas = tas
  a.diag.loadFactor = 1 / Math.cos(bank * DEG)
  return a
}
function around(...planes: Aircraft[]): DangerField {
  const c = new DangerField()
  for (const p of planes) c.add(p, p.state.position.length() % 2000)
  c.ready()
  return c
}

describe('危險錐體', () => {
  it('越靠近他、越靠近正中間越危險；錐體外面與背後是 0', () => {
    const c = around(plane(0, 3000, 0)), at = (x: number, z: number): number => c.at(x, 3000, z, 0, null)
    expect(at(0, -300)).toBeGreaterThan(at(0, -800))
    expect(at(0, -300)).toBeGreaterThan(at(80, -300))
    expect(at(80, -300)).toBeGreaterThan(at(140, -300))
    expect(at(300, -300)).toBe(0)
    expect(at(0, 300)).toBe(0)
    expect(at(0, -CONES.range - 1)).toBe(0)
  })

  it('他正在右轉，錐體就跟著往右掃', () => {
    const c = around(plane(0, 3000, 0, 0, 150, 75)), right = c.at(600, 3000, -400, 3, null), left = c.at(-600, 3000, -400, 3, null)
    expect(right).toBeGreaterThan(left + 0.1)
    // 平飛的左右一樣
    const level = around(plane(0, 3000, 0))
    expect(level.at(600, 3000, -400, 3, null)).toBeCloseTo(level.at(-600, 3000, -400, 3, null), 6)
  })

  it('越往後張得越開，太久以後不猜', () => {
    const c = around(plane(0, 3000, 0)), ahead = -150 * 2
    // 兩秒後他在 (0, −300)；偏 45° 的地方此刻不算，那時算
    expect(c.at(300, 3000, -300, 0, null)).toBe(0)
    expect(c.at(300, 3000, ahead - 300, 2, null)).toBeGreaterThan(0)
    expect(c.at(0, 3000, -900, CONES.until + 1, null)).toBe(0)
  })

  it('正在交手的那一架不算；只留最近的幾架', () => {
    const foe = plane(0, 3000, 0), c = around(foe)
    expect(c.at(0, 3000, -300, 0, foe)).toBe(0)
    const many = new DangerField()
    for (let i = 8; i > 0; i--) many.add(plane(i * 5000, 3000, 0), i * 100)
    many.ready()
    expect(many.at(5000, 3000, -300, 0, null)).toBeGreaterThan(0)
    expect(many.at(8 * 5000, 3000, -300, 0, null)).toBe(0)
    many.clear()
    expect(many.at(5000, 3000, -300, 0, null)).toBe(0)
  })
})

/** 在 (x, z) 的一座朝天頂的砲 */
function battery(x: number, z: number, heavy = true): GunPlatform {
  const guns = createGroundBattery(heavy ? SHIP_GUN_SPECS.flak : GROUND_LIGHT_FLAK_SPEC, heavy ? 'flak' : 'autocannon')
  return { guns, position: new Vector3(x, 0, z), orientation: new Quaternion(), team: 'red', alive: true, index: 0, gunCooldowns: new Float32Array(1) }
}
function flak(...platforms: GunPlatform[]): DangerField {
  const c = new DangerField()
  for (const b of platforms) c.addGuns(b, new Vector3(0, 1000, 0))
  return c
}

describe('防空區', () => {
  it('射界裡每個方向一樣危險，不看砲口朝哪；越遠越輕，射程外與死角是 0', () => {
    const b = battery(0, 0), c = flak(b)
    const around = [0, 90, 180, 270].map((a) => c.flak(1500 * Math.sin(a * DEG), 1500, 1500 * Math.cos(a * DEG)))
    for (const x of around) expect(x).toBeCloseTo(around[0]!, 2)
    expect(around[0]).toBeGreaterThan(c.flak(3000, 3000, 0))
    expect(c.flak(3000, 3000, 0)).toBeGreaterThan(0)
    expect(c.flak(0, 6000, 0)).toBe(0)
    // 貼著地平線飛：仰角不到射界下緣，砲壓不下來
    expect(c.flak(2000, 100, 0)).toBe(0)
  })

  it('5 吋砲比小砲危險很多；打掉的砲不算', () => {
    const heavy = battery(0, 0), at = (b: GunPlatform): number => flak(b).flak(0, 800, 0)
    expect(at(heavy)).toBeGreaterThan(at(battery(0, 0, false)) * 5)
    heavy.guns[0]!.alive = false
    expect(at(heavy)).toBe(0)
  })

  it('重砲照實際威力分高下，不看口徑：射控準、射得快、一朵雲重的比較危險', () => {
    const G = GROUND_FLAK_SPEC, base = gunPower(G)
    expect(gunPower({ ...G, fuseError: 0.02 })).toBeGreaterThan(base * 1.3)
    expect(gunPower({ ...G, roundsPerMinute: 30 })).toBeCloseTo(base * 2, 6)
    expect(gunPower({ ...G, burstDamage: 240 })).toBeCloseTo(base * 2, 6)
    expect(gunPower({ ...G, caliber: 20 })).toBe(base)
    const at = (spec: typeof G): number => {
      return flak({ ...battery(0, 0), guns: createGroundBattery(spec, 'flak') }).flak(0, 800, 0)
    }
    expect(at({ ...G, fuseError: 0.02 })).toBeGreaterThan(at(G) * 1.3)
  })

  it('小砲再多也不會把 5 吋砲擠掉', () => {
    const light = Array.from({ length: 40 }, () => battery(3000, 0, false)), at = (c: DangerField): number => c.flak(0, 800, 0)
    expect(at(flak(...light, battery(0, 0)))).toBeGreaterThan(at(flak(...light)) + 0.3)
    expect(at(flak(battery(0, 0), ...light))).toBeGreaterThan(at(flak(...light)) + 0.3)
    const full = Array.from({ length: 24 }, () => battery(0, 0))
    expect(at(flak(...full, ...light))).toBe(at(flak(...full)))
  })

  it('船轉向，舷側砲的射界跟著轉', () => {
    const b = battery(0, 0)
    ;(b.guns[0]!.axis as Vector3).set(Math.cos(30 * DEG), Math.sin(30 * DEG), 0)
    expect(flak(b).flak(1500, 800, 0)).toBeGreaterThan(0)
    expect(flak(b).flak(-1500, 800, 0)).toBe(0)
    b.orientation.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)
    expect(flak(b).flak(1500, 800, 0)).toBe(0)
    expect(flak(b).flak(-1500, 800, 0)).toBeGreaterThan(0)
  })
})

describe('對地離場的方向', () => {
  /** 剛飛過目標（在身後 200 m）、原本往 −Z 離場；回傳偏了幾度，正 = 往右 */
  const turned = (danger: DangerField | null): number => {
    const s = createGroundStrafeState(), self = plane(0, 700, 0)
    s.danger = danger
    s.egressHeading.set(0, 0, -1)
    chooseEgress(s, self, 0, 200)
    return Math.round(Math.atan2(s.egressHeading.x, -s.egressHeading.z) / DEG)
  }
  it('前方偏右有重砲就往左，換到左邊就往右；小砲不值得繞', () => {
    expect(turned(flak(battery(900, -2200)))).toBeLessThan(0)
    expect(turned(flak(battery(-900, -2200)))).toBeGreaterThan(0)
    expect(turned(flak(battery(900, -2200, false)))).toBe(0)
  })
  it('沒有防空也沒有別的敵機時，航向一點都不動', () => {
    expect(turned(null)).toBe(0)
    expect(turned(new DangerField())).toBe(0)
  })
})

describe('選招時避開防空區與旁邊的敵機', () => {
  /** 右轉與左轉各自最便宜的那一種差幾秒；正 = 右轉比較貴 */
  const turnBias = (side: number): number => {
    const plan = new TurnPlan(), self = plane(0, 4000, 0)
    const zones = side === 0 ? null : flak(battery(side * 2500, 800))
    plan.apply(self, plane(0, 4000, 2500), new Vector3(0, 0, 1), Math.PI, 0.5, 0, 0, NEUTRAL_PILOT, DT, zones)
    const best = (s: number): number => Math.min(...TURN_OPTIONS.map((o, i) => o.side === s ? plan.costs[i]! : Infinity))
    return best(1) - best(-1)
  }
  it('回頭：防空區在右邊就右轉比較貴，換到左邊就反過來', () => {
    expect(turnBias(1)).toBeGreaterThan(turnBias(0) + 0.02)
    expect(turnBias(-1)).toBeLessThan(turnBias(0) - 0.02)
  })

  it('離開：會飛進別人槍口的那幾種比較貴，旁邊沒有別人時跟沒有錐體完全一樣', () => {
    const costs = (cones: DangerField | null): Float64Array => {
      const plan = new LeavePlan()
      plan.update(plane(0, 4000, 0, 0, 180), plane(200, 3900, 300, 180, 110, 0, ZERO), true, false, Math.PI, 0, NEUTRAL_PILOT, DT, cones)
      return plan.costs.slice()
    }
    const alone = costs(null)
    expect(costs(new DangerField())).toEqual(alone)
    // 前方有一架迎面而來：直直拉開會撞進去，拉高的偏離他的機頭
    const c = costs(around(plane(0, 4000, -1500, 180, 150)))
    const extra = (pitch: number): number => { const i = LEAVE_OPTIONS.findIndex((o) => !o.away && o.pitch === pitch); return c[i]! - alone[i]! }
    expect(extra(LEAVE_OPTIONS.find((o) => o.label === '直直拉開')!.pitch)).toBeGreaterThan(1)
    expect(extra(LEAVE_OPTIONS[0]!.pitch)).toBeLessThan(extra(LEAVE_OPTIONS.find((o) => o.label === '直直拉開')!.pitch))
  })
})

describe('挑目標', () => {
  const none = new DangerField()
  it('比我高、追不上、沿路有人瞄著的，要多花的秒數比較多；不看受傷', () => {
    const self = plane(0, 3000, 0, 0, 120), level = plane(0, 3000, -1200, 90)
    expect(pickSeconds(self, plane(0, 3900, -1200, 90), none)).toBeGreaterThan(pickSeconds(self, level, none) + 5)
    expect(pickSeconds(self, plane(0, 3000, -1200, 0, 150), none)).toBeGreaterThan(pickSeconds(self, level, none) + 5)
    const guard = around(plane(500, 3000, -600, -90))
    expect(pickSeconds(self, level, guard)).toBeGreaterThan(pickSeconds(self, level, none) + 1)
  })

  const make = (...planes: [Aircraft, 'blue' | 'red'][]): TargetCandidate[] =>
    planes.map(([aircraft, team], index) => ({ index, aircraft, team, alive: true }))
  it('不能挑的不挑，評分乘上比例之後才比', () => {
    const cs = make([plane(0, 3000, 0), 'blue'], [plane(0, 3000, -500), 'red'], [plane(0, 3000, -900), 'red'])
    const board = createTargetBoard(cs)
    const pick = (known?: number[], worth?: number[]): number => {
      const s = createTargetState()
      selectTarget(s, board, 0, 0.1, DEFAULT_TARGET, known && Uint8Array.from(known), worth && Float64Array.from(worth))
      return s.current
    }
    expect(pick()).toBe(1)
    expect(pick([0, 0, 1])).toBe(2)
    expect(pick(undefined, [1, 0.05, 1])).toBe(2)
  })

  it('沒人可打的僚機不跟著擠：已經有隊友在追的算比較遠', () => {
    const near = plane(0, 3000, -600), far = plane(300, 3000, -900)
    const cs = make([plane(0, 3000, 0), 'blue'], [plane(-100, 3000, 0), 'blue'], [near, 'red'], [far, 'red'])
    const board = createTargetBoard(cs)
    expect(new TargetWill().free(board, cs[0]!)).toBe(2)
    board.assignments[1] = 2
    expect(new TargetWill().free(board, cs[0]!)).toBe(3)
    // 每一架都有人追了，就不去湊熱鬧
    cs[3]!.alive = false
    near.state.position.z = -TARGET_WILL.freeRange + 100
    expect(new TargetWill().free(board, cs[0]!)).toBe(-1)
  })

  it('轉到身後看不到的人，幾秒後就不挑；他瞄著我就還知道', () => {
    const a = new Awareness(), pilot = createPilot(1, 0), self = plane(0, 3000, 0), ahead = plane(0, 3000, -900), behind = plane(0, 3000, 900)
    const look = (enemy: Aircraft, seconds: number, aimed = false): boolean => {
      for (let t = 0; t < seconds; t += 0.1) a.observe(0, 1, self, enemy, 900, aimed, false, false, false, 0.1, pilot)
      return a.tracked(0)
    }
    expect(look(ahead, 1)).toBe(true)
    expect(look(behind, AWARENESS.recall - 1)).toBe(true)
    // 跟丟了；要再回頭找一陣子，或他開始瞄著我才重新知道
    expect(look(behind, 1.5)).toBe(false)
    expect(a.noticed(0)).toBe(false)
    expect(look(behind, AWARENESS.rearFar * AWARENESS.deep / pilot.vigilance, true)).toBe(true)
    expect(look(behind, AWARENESS.recall - 1)).toBe(true)
  })

  it('座艙死角：正後方與機腹下看不到，正上方差一點；壓著坡度時跟著機體轉', () => {
    const self = plane(0, 3000, 0), at = (x: number, y: number, z: number): number => blindSpot(self, plane(x, 3000 + y, z))
    expect(at(0, 0, -500)).toBe(0)
    expect(at(500, 0, 0)).toBe(0)
    expect(at(0, 0, 500)).toBe(1)
    expect(at(0, -500, 0)).toBe(1)
    expect(at(0, 500, 0)).toBeCloseTo(AWARENESS.overhead, 5)
    // 向右壓 90°：右邊變成機腹的方向，左邊在頭頂
    const banked = plane(0, 3000, 0, 0, 150, -89.9)
    expect(blindSpot(banked, plane(500, 3000, 0))).toBe(1)
    expect(blindSpot(banked, plane(-500, 3000, 0))).toBeLessThan(0.6)
  })

  it('越死角發現得越慢，但他一開火就立刻知道', () => {
    const pilot = createPilot(1, 0), self = plane(0, 3000, 0)
    const seconds = (x: number, y: number, z: number, firing = false): number => {
      const a = new Awareness(), enemy = plane(x, 3000 + y, z)
      for (let i = 1; i <= 200; i++) if (a.observe(0, 1, self, enemy, 800, true, firing, false, false, 0.1, pilot)) return i / 10
      return Infinity
    }
    const side = seconds(800, 0, 0), over = seconds(0, 800, 0), belly = seconds(0, -800, 0), six = seconds(0, 0, 800)
    expect(over).toBeGreaterThan(side + 0.5)
    expect(belly).toBeGreaterThan(over + 0.5)
    expect(six).toBeGreaterThan(over + 0.5)
    expect(seconds(0, 0, 800, true)).toBeLessThanOrEqual(0.2)
    expect(seconds(0, -800, 0, true)).toBeLessThanOrEqual(0.2)
  })

  it('前方的人越遠越慢發現', () => {
    const pilot = createPilot(1, 0), self = plane(0, 3000, 0)
    const seconds = (range: number): number => {
      const a = new Awareness(), enemy = plane(0, 3000, -range, 180)
      for (let i = 1; i <= 100; i++) if (a.observe(0, 1, self, enemy, range, false, false, false, false, 0.1, pilot)) return i / 10
      return Infinity
    }
    expect(seconds(1000)).toBeLessThanOrEqual(0.4)
    expect(seconds(AWARENESS.far)).toBeGreaterThan(seconds(2500))
    expect(seconds(2500)).toBeGreaterThan(seconds(1000))
  })
})
