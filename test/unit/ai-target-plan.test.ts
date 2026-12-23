import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { AiController } from '../../src/ai/AiController'
import { HOT_EDGE, HotEdge } from '../../src/ai/hotEdge'
import { NEUTRAL_PILOT } from '../../src/ai/pilot'
import { createTargetBoard, type TargetCandidate } from '../../src/ai/target'
import { inFront, secondsToShot, TARGET_PLAN, TargetPlan, type TargetSituation } from '../../src/ai/targetPlan'
import { TARGET_WILL, TargetWill } from '../../src/ai/targetWill'
import { createCommand } from '../../src/control/Controller'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'

const SPEC = applyFeel(P51D, GAME_FEEL), DEG = Math.PI / 180, UP = new Vector3(0, 1, 0)

/** 擺在 (x, y, z)、航向 `heading` 度（0 = −Z，正 = 往左）的一架 */
function plane(x: number, y: number, z: number, heading = 0): Aircraft {
  const a = new Aircraft(SPEC, y, 150)
  a.state.position.set(x, y, z)
  a.state.orientation.setFromAxisAngle(UP, heading * DEG)
  a.state.velocity.set(0, 0, -150).applyQuaternion(a.state.orientation)
  a.update(new Vector3(0, 0, -1).applyQuaternion(a.state.orientation), 0.7, 1 / 240)
  a.state.position.set(x, y, z)
  return a
}

/** 第 0 架是自己；`foes` 是敵機，`mates` 排在最後 */
function scene(foes: Aircraft[], mates: Aircraft[] = [], over: Partial<TargetSituation> = {}) {
  const all: TargetCandidate[] = [plane(0, 3000, 0), ...foes, ...mates].map((aircraft, index) => (
    { index, aircraft, team: index > 0 && index <= foes.length ? 'red' : 'blue', alive: true }))
  const board = createTargetBoard(all)
  const s: TargetSituation = {
    known: new Uint8Array(all.length).fill(1), held: -1, focus: -1, lead: -1, wingman: false, strayed: false,
    intercept: false, floor: 0, ...over,
  }
  const plan = new TargetPlan()
  return { all, board, s, plan, best: () => plan.best(board, all[0]!, s, null) }
}

describe('幾秒後打得到他', () => {
  const me = plane(0, 3000, 0), at = (a: Aircraft): number => secondsToShot(me, a, 0)

  it('已經在前方射程內是 0 秒；越遠越久、在後方比在前方久', () => {
    expect(at(plane(0, 3000, -300))).toBe(0)
    expect(at(plane(0, 3000, -2500))).toBeGreaterThan(at(plane(0, 3000, -1500)))
    expect(at(plane(200, 3000, 1500))).toBeGreaterThan(at(plane(200, 3000, -1500)))
  })

  it('前方同樣遠的，要爬上去的比往下打的久', () => {
    expect(at(plane(300, 4000, -1200))).toBeGreaterThan(at(plane(300, 2000, -1200)))
  })
})

describe('挑目標', () => {
  /** 後方低處的近敵在前面，索引 1；後方同高度的遠敵，索引 2 */
  const behind = () => [plane(300, 2600, 600, 90), plane(300, 3000, 2200, 90)]

  it('後方低處的近敵，比後方同高度的遠敵優先', () => {
    expect(scene(behind()).best()).toBe(1)
  })

  it('差不多快時挑近的，即使遠的推算快一兩秒', () => {
    const near = plane(300, 3000, 500), far = plane(300, 3600, 1200), me = plane(0, 3000, 0)
    expect(secondsToShot(me, far, 0)).toBeLessThan(secondsToShot(me, near, 0))
    expect(scene([near, far]).best()).toBe(1)
  })

  it('命令與長機的目標只是加分：差不多快時聽命令，旁邊有快很多的先打他', () => {
    const near = () => [plane(-300, 3000, -1200), plane(300, 3000, -1300)]
    expect(scene(near()).best()).toBe(1)
    expect(scene(near(), [], { focus: 2 }).best()).toBe(2)
    expect(scene(near(), [], { lead: 2 }).best()).toBe(2)
    expect(scene([plane(0, 3000, -500), plane(300, 3000, 2500)], [], { focus: 2 }).best()).toBe(1)
  })

  it('別隊的隊友已經在打的往後排', () => {
    const c = scene([plane(-300, 3000, -1200), plane(300, 3000, -1300)], [plane(900, 3000, 900), plane(-900, 3000, 900)])
    c.board.assignments[3] = 1; c.board.assignments[4] = 1
    expect(c.best()).toBe(2)
  })

  it('攔截時被護送的優先，即使戰鬥機比較近', () => {
    const foes = () => [plane(0, 3000, -500), plane(0, 3000, -2000)]
    const c = scene(foes(), [], { intercept: true })
    c.board.protectedMask[2] = 1
    expect(c.best()).toBe(2)
    expect(scene(foes()).best()).toBe(1)
  })

  it('不知道他在的不挑', () => {
    const c = scene(behind())
    c.s.known[1] = 0
    expect(c.best()).toBe(2)
  })

  it('僚機不離隊去打要很久的；已經在追更遠的時，近的不受限', () => {
    const slow = secondsToShot(plane(0, 3000, 0), behind()[0]!, 0)
    expect(slow).toBeGreaterThan(TARGET_PLAN.wing)
    expect(scene(behind(), [], { wingman: true }).best()).toBe(-1)
    const c = scene(behind(), [], { wingman: true, lead: 2 })
    c.best()
    for (let i = 0; i < TARGET_PLAN.every; i++) c.best()
    expect(c.plan.of(1)).toBeLessThan(Infinity)
  })
})

describe('換目標的意願：快幾秒才換', () => {
  /** 一直說換過去快 `gain` 秒，幾秒後真的換；沒換回 Infinity */
  const wait = (gain: number): number => {
    const c = scene([plane(0, 3000, -800), plane(400, 3000, -800)]), will = new TargetWill()
    const step = (wanted: number) => will.choose(c.board, c.all[0]!, wanted, false, false, false, false, 0.1, NEUTRAL_PILOT, gain)
    step(1)
    for (let i = 1; i <= 200; i++) if (step(2) === 2) return i / 10
    return Infinity
  }

  it('快不到幾秒的不換；快越多換得越早', () => {
    expect(wait(TARGET_WILL.least - 0.5)).toBe(Infinity)
    expect(wait(TARGET_WILL.gain)).toBeCloseTo(TARGET_WILL.seconds, 0)
    expect(wait(TARGET_WILL.least + 0.5)).toBeGreaterThan(wait(TARGET_WILL.gain) + 1)
  })
})

describe('就在面前', () => {
  const me = plane(0, 3000, 0)

  it('前方近處同方向飛的算滿；太遠、偏太多、在後方的不算', () => {
    expect(inFront(me, plane(0, 3000, -500))).toBeCloseTo(1)
    expect(inFront(me, plane(0, 3000, -TARGET_PLAN.gone - 50))).toBe(0)
    expect(inFront(me, plane(500, 3000, -300))).toBe(0)
    expect(inFront(me, plane(0, 3000, 500))).toBe(0)
  })

  it('從機頭前橫越過去的不算，即使這一刻在正前方', () => {
    expect(inFront(me, plane(0, 3000, -400, 90))).toBeLessThan(0.1)
  })
})

describe('該多快改打面前那一架', () => {
  /** 手上那一架是索引 1，面前的是索引 2 */
  const eager = (held: Aircraft): number => {
    const c = scene([held, plane(0, 3000, -500)], [], { held: 1 })
    c.best()
    return c.plan.eager(c.all[0]!.aircraft, c.all[2]!.aircraft, 1)
  }

  it('手上那一架還要好一陣子才打得到：很急；他也快打到了：不急', () => {
    expect(eager(plane(300, 3000, 2500))).toBeGreaterThan(0.9)
    expect(eager(plane(0, 3000, -600))).toBe(0)
  })
})

describe('面前有更好打的：很快就換', () => {
  const wait = (gain: number, eager: number, shooting = false): number => {
    const c = scene([plane(0, 3000, -800), plane(400, 3000, -800)]), will = new TargetWill()
    const step = (wanted: number) => will.choose(c.board, c.all[0]!, wanted, false, false, shooting, false, 0.1, NEUTRAL_PILOT, gain, eager)
    step(1)
    for (let i = 1; i <= 200; i++) if (step(2) === 2) return i / 10
    return Infinity
  }

  it('越急換得越早，而且不必快好幾秒', () => {
    const gain = TARGET_WILL.least - 1
    expect(wait(gain, 0)).toBe(Infinity)
    expect(wait(gain, 1)).toBeLessThanOrEqual(TARGET_WILL.frontSeconds + 0.1)
    expect(wait(TARGET_WILL.gain, 0.5)).toBeLessThan(wait(TARGET_WILL.gain, 0) - 0.5)
  })

  it('新的那一架沒有比較快就不換；手上正有射擊機會時多想一下', () => {
    expect(wait(0, 1)).toBe(Infinity)
    expect(wait(TARGET_WILL.gain, 1, true)).toBeGreaterThan(wait(TARGET_WILL.gain, 1) + 0.5)
  })
})

describe('控制器：追的人飛遠了，面前出現另一架', () => {
  it('一秒內就改打面前那一架', () => {
    const held = plane(0, 3000, -900), other = plane(4000, 3000, 3000), c = scene([held, other])
    const ai = new AiController(), out = createCommand(), me = c.all[0]!.aircraft
    ai.board = c.board; ai.selfIndex = 0
    const decide = (n: number): void => { for (let i = 0; i < n; i++) ai.update(me, 0.1, out) }
    decide(2)
    expect(ai.target).toBe(held)
    held.state.position.set(300, 3000, 1800)
    other.state.position.set(0, 3000, -500)
    decide(10)
    expect(ai.target).toBe(other)
  })
})

describe('有人瞄著我', () => {
  it('僚機不會因此立刻換目標：閃避歸防禦管', () => {
    const held = plane(0, 3000, -900), other = plane(4000, 3000, -900), c = scene([held, other], [plane(200, 3000, -100)])
    const ai = new AiController(), out = createCommand(), me = c.all[0]!.aircraft
    ai.board = c.board; ai.selfIndex = 0; ai.stationReference = c.all[3]!.aircraft; ai.stationReferenceIndex = 3
    const decide = (n: number): void => { for (let i = 0; i < n; i++) ai.update(me, 0.1, out) }
    decide(2)
    expect(ai.target).toBe(held)
    held.state.position.set(0, 3000, 1500)
    other.state.position.set(0, 3000, -600)
    other.state.orientation.setFromAxisAngle(UP, Math.PI)
    other.state.velocity.set(0, 0, 150)
    decide(12)
    expect(ai.target).toBe(held)
  })
})

describe('還遠的時候往敵群最近的邊緣飛', () => {
  const look = (foes: Aircraft[]) => {
    const c = scene(foes), edge = new HotEdge()
    edge.look(c.board, c.all[0]!, c.s.known)
    return { edge, me: c.all[0]!.aircraft }
  }

  it('瞄的是靠我這一側，不是中央', () => {
    const { edge } = look([plane(0, 3000, -5000), plane(0, 3000, -7000), plane(0, 3000, -9000)])
    expect(edge.point.z).toBeGreaterThan(-5800 - 150 * HOT_EDGE.ahead)
  })

  it('目標近了就完全照原本的瞄準；遠的時候偏過去，俯仰不變', () => {
    const { edge, me } = look([plane(3000, 3000, -4000)])
    const close = new Vector3(0, 0.2, -1).normalize(), far = close.clone(), before = close.clone()
    edge.steer(me, plane(0, 3000, -HOT_EDGE.near + 100), close)
    expect(close.distanceTo(before)).toBeLessThan(1e-9)
    edge.steer(me, plane(0, 3000, -HOT_EDGE.far - 100), far)
    expect(far.x).toBeGreaterThan(0.3)
    expect(far.y).toBeCloseTo(before.y)
    expect(far.length()).toBeCloseTo(1)
  })

  it('敵群在後方時一次只偏到側面：平著轉過去', () => {
    const { edge, me } = look([plane(500, 3000, 6000)])
    const aim = new Vector3(0, 0, -1)
    edge.steer(me, plane(500, 3000, 6000), aim)
    expect(Math.abs(Math.atan2(aim.x, -aim.z))).toBeLessThanOrEqual(HOT_EDGE.turn + 1e-6)
  })
})
