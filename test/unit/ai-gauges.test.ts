import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { AiController } from '../../src/ai/AiController'
import { Awareness } from '../../src/ai/awareness'
import { DangerGauge, DANGER, sweepRate } from '../../src/ai/dangerGauge'
import { createGroundRunPlan, holdForHeight, pullOutDue } from '../../src/ai/groundRun'
import { createPilot, NEUTRAL_PILOT, type Pilot } from '../../src/ai/pilot'
import { Resolve } from '../../src/ai/resolve'
import { applySafety } from '../../src/ai/safety'
import { matchup, slasher, Stalemate } from '../../src/ai/stalemate'
import { createDefendState, stepDefend } from '../../src/ai/defendState'
import { DEFAULT_RULES } from '../../src/ai/rules'
import { createTargetBoard, type TargetCandidate } from '../../src/ai/target'
import { TargetWill } from '../../src/ai/targetWill'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { createCommand } from '../../src/control/Controller'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { BF109K4 } from '../../src/specs/bf109k4'
import { P51D } from '../../src/specs/p51d'
import { F6F5 } from '../../src/specs/f6f5'
import { A6M5 } from '../../src/specs/a6m5'

const SPEC = applyFeel(P51D, GAME_FEEL)
const DEG = Math.PI / 180
const UP = new Vector3(0, 1, 0)

/** 擺在 (x, y, z)、航向 `heading`（0 = −Z，正 = 往右）的一架 */
function plane(x: number, y: number, z: number, heading = 0, tas = 150, dive = 0): Aircraft {
  const a = new Aircraft(SPEC, y, tas)
  a.state.position.set(x, y, z)
  a.state.orientation.setFromAxisAngle(UP, -heading)
  const c = Math.cos(dive)
  a.state.velocity.set(Math.sin(heading) * c, Math.sin(dive), -Math.cos(heading) * c).multiplyScalar(tas)
  return a
}
const wary: Pilot = { ...NEUTRAL_PILOT, vigilance: 1 }

describe('飛行員個性', () => {
  it('同種子同座位完全相同；不同座位有差異，而且都在範圍內', () => {
    expect(createPilot(7, 3)).toEqual(createPilot(7, 3))
    const all = Array.from({ length: 40 }, (_, i) => createPilot(7, i).patience)
    expect(new Set(all).size).toBe(40)
    expect(Math.max(...all) - Math.min(...all)).toBeGreaterThan(0.3)
    for (const p of all) expect(Math.abs(p - 1)).toBeLessThanOrEqual(0.35)
  })
})

describe('僵持量表', () => {
  /** 兩架在同一個圈上同向轉，直到換打法。回傳自己轉了幾圈，沒換就是 Infinity */
  function lapsUntilMove(pilot: Pilot, shooting: boolean, s = new Stalemate()): number {
    const rate = 0.4, out = createCommand()
    for (let i = 0; i < 240 * 60; i++) {
      const h = rate * i / 240
      const self = LOOP.self, foe = LOOP.foe
      self.state.velocity.set(Math.sin(h), 0, -Math.cos(h)).multiplyScalar(140)
      foe.state.velocity.set(Math.sin(h + 1), 0, -Math.cos(h + 1)).multiplyScalar(140)
      if (s.update(self, foe, 500, 50 * DEG, 60 * DEG, shooting, 1 / 240, out, true, pilot)) return h / (2 * Math.PI)
    }
    return Infinity
  }
  const LOOP = { self: plane(0, 3000, 0), foe: plane(300, 3000, -400) }

  it('打不到又一直同向繞：一圈左右就換打法，最有耐性的也不超過兩圈', () => {
    expect(lapsUntilMove(NEUTRAL_PILOT, false)).toBeGreaterThan(0.3)
    expect(lapsUntilMove(NEUTRAL_PILOT, false)).toBeLessThan(1.2)
    expect(lapsUntilMove({ ...NEUTRAL_PILOT, patience: 1.35 }, false)).toBeLessThan(2)
  })
  it('一直有射擊機會就繼續繞', () => {
    expect(lapsUntilMove(NEUTRAL_PILOT, true)).toBe(Infinity)
  })
  it('機種對比：轉得贏的多咬一會兒，轉不贏的早點換', () => {
    const P51 = plane(0, 3000, 0), K4 = new Aircraft(applyFeel(BF109K4, GAME_FEEL), 3000, 150)
    K4.state.position.set(300, 3000, -400)
    const laps = (self: Aircraft, foe: Aircraft): number => {
      const s = new Stalemate(), out = createCommand()
      for (let i = 0; i < 240 * 60; i++) {
        const h = 0.4 * i / 240
        self.state.velocity.set(Math.sin(h), 0, -Math.cos(h)).multiplyScalar(140)
        foe.state.velocity.set(Math.sin(h + 1), 0, -Math.cos(h + 1)).multiplyScalar(140)
        if (s.update(self, foe, 500, 50 * DEG, 60 * DEG, false, 1 / 240, out, true, NEUTRAL_PILOT)) return h
      }
      return Infinity
    }
    expect(laps(K4, P51)).toBeGreaterThan(laps(P51, K4) * 1.2)
  })
  it('機種對比：Bf 109 贏在轉彎與爬升，P-51 對 F6F 贏在高速；兩邊互為正負', () => {
    const at = (s: typeof P51D): Aircraft => new Aircraft(applyFeel(s, GAME_FEEL), 3000, 150)
    const out = (): { turn: number; climb: number; speed: number } => ({ turn: 0, climb: 0, speed: 0 })
    const k = matchup(at(BF109K4), at(P51D), out()), p = matchup(at(P51D), at(BF109K4), out())
    expect(k.turn).toBeGreaterThan(0.05); expect(p.turn).toBeLessThan(-0.05)
    expect(k.climb).toBeGreaterThan(0.3); expect(p.climb).toBeCloseTo(-k.climb, 5)
    expect(matchup(at(P51D), at(F6F5), out()).speed).toBeGreaterThan(0.2)
  })
  it('掠襲：P-51 衝過零戰、零戰一轉開就拉回高處；零戰對 P-51 留下來轉', () => {
    const make = (s: typeof P51D, z: number): Aircraft => {
      const a = new Aircraft(applyFeel(s, GAME_FEEL), 3000, 190)
      a.state.position.set(0, 3000, z); a.state.velocity.set(0, 0, -190)
      return a
    }
    /** 先對準 1 秒、再偏開 50°。回傳偏開之後 1.5 秒內選的招 */
    const pass = (me: typeof P51D, him: typeof P51D): string => {
      const s = new Stalemate(), self = make(me, 0), foe = make(him, -500), out = createCommand()
      for (let i = 0; i < 600; i++) {
        s.update(self, foe, 500, i < 240 ? 0 : 50 * DEG, 30 * DEG, false, 1 / 240, out, true, NEUTRAL_PILOT)
        if (s.phase !== 'off') return `${s.phase} ${out.aimWorld.y > Math.sin(30 * DEG)}`
      }
      return s.phase
    }
    expect(pass(P51D, A6M5)).toBe('拉高再進 true')
    expect(pass(A6M5, P51D)).toBe('off')
    const e = { turn: 0, climb: 0, speed: 0 }
    expect(slasher(e)).toBe(0)
  })
  it('同樣的位置，搶到射擊機會的那一個退得比較多', () => {
    const after = (shooting: boolean): number => {
      const s = new Stalemate()
      s.level = 0.7
      for (let i = 0; i < 240; i++) s.update(LOOP.self, LOOP.foe, 500, 2 * DEG, 20 * DEG, shooting, 1 / 240, createCommand(), true, NEUTRAL_PILOT)
      return s.level
    }
    expect(after(true)).toBeLessThan(after(false) - 0.15)
  })
  it('受威脅時立刻交回，量表只退一半', () => {
    const s = new Stalemate()
    lapsUntilMove(NEUTRAL_PILOT, false, s)
    expect(s.phase).not.toBe('off')
    expect(s.update(LOOP.self, LOOP.foe, 500, 1, 1, false, 1 / 240, createCommand(), false)).toBe(false)
    expect(s.phase).toBe('off')
    expect(s.level).toBeCloseTo(0.5, 5)
  })
})

describe('危險量表', () => {
  const run = (d: DangerGauge, seconds: number, danger: number, tail: boolean): number => {
    for (let i = 0; i < seconds * 240; i++) d.update(danger, tail, 0.5, false, 1 / 240, NEUTRAL_PILOT)
    return d.level
  }
  it('瞬時警戒當步就跟上；他還咬在後面時不會退到防禦的出場門檻以下', () => {
    const d = new DangerGauge()
    expect(d.update(0.9, true, 0.5, false, 1 / 240, NEUTRAL_PILOT)).toBeGreaterThanOrEqual(0.9)
    expect(run(d, 6, 0, true)).toBeGreaterThan(DEFAULT_RULES.threatExit)
    expect(run(d, DANGER.clearSeconds + 1.2, 0, false)).toBeLessThan(DEFAULT_RULES.threatExit)
  })
  it('機頭一掃而過漲不到要防禦；穩穩停在我身上、咬在後面、或被打中就立刻', () => {
    const after = (sweep: number, hit: boolean, tail = false): number => {
      const d = new DangerGauge()
      // 平常沒危險的時間不能先欠著，等一下要補才漲得上來
      for (let i = 0; i < 2400; i++) d.update(0, false, 0, false, 1 / 240, NEUTRAL_PILOT)
      for (let i = 0; i < 72; i++) d.update(0.9, tail, 0, hit, 1 / 240, NEUTRAL_PILOT, sweep)
      return d.level
    }
    expect(after(0.35, false)).toBeLessThan(DEFAULT_RULES.threatEnter)
    expect(after(0.35, false)).toBeGreaterThan(0.05)
    expect(after(0, false)).toBeGreaterThanOrEqual(0.9)
    expect(after(0.35, true)).toBe(1)
    expect(after(0.35, false, true)).toBeGreaterThanOrEqual(0.9)
  })
  it('從旁邊飛過的掃得快；跟在後面、迎面對著的幾乎不動', () => {
    const me = plane(0, 3000, 0)
    const level = (a: Aircraft): Aircraft => { a.diag.loadFactor = 1; return a }
    expect(sweepRate(level(plane(0, 3000, 500)), me)).toBeLessThan(0.02)
    expect(sweepRate(level(plane(0, 3000, -500, Math.PI)), me)).toBeLessThan(0.02)
    expect(sweepRate(level(plane(300, 3000, -300, Math.PI)), me)).toBeGreaterThan(0.3)
  })
  it('被打中直接滿，而且不再逞強把這一輪打完', () => {
    const d = new DangerGauge()
    d.update(0.4, true, 0.5, false, 1 / 240, NEUTRAL_PILOT)
    expect(d.felt(true, 800, NEUTRAL_PILOT)).toBeLessThan(DEFAULT_RULES.threatEnter)
    expect(d.update(0, false, 0, true, 1 / 240, NEUTRAL_PILOT)).toBe(1)
    expect(d.felt(true, 800, NEUTRAL_PILOT)).toBe(1)
  })
})

describe('察覺量表', () => {
  const self = plane(0, 3000, 0), behind = plane(0, 3000, 900)
  function seconds(aimed: boolean, firing: boolean, pilot: Pilot, enemy = behind): number {
    const a = new Awareness()
    for (let i = 1; i <= 100; i++) {
      if (a.observe(0, 1, self, enemy, 900, aimed, firing, false, false, 0.1, pilot)) return i / 10
    }
    return Infinity
  }
  it('後方來的人要一陣子才發現；對著我開火或在前方就很快', () => {
    expect(seconds(true, false, wary)).toBeGreaterThan(1.5)
    expect(seconds(true, true, wary)).toBeLessThanOrEqual(0.2)
    expect(seconds(true, false, wary, plane(0, 3000, -900, Math.PI))).toBeLessThanOrEqual(0.4)
  })
  it('沒有接上飛行員的控制器全知', () => {
    expect(seconds(true, false, NEUTRAL_PILOT)).toBe(0.1)
    const far = plane(0, 3000, 2500)
    expect(new Awareness().observe(0, 1, self, far, 2500, false, false, false, false, 0.1, NEUTRAL_PILOT)).toBe(true)
    expect(new Awareness().observe(0, 1, self, far, 2500, false, false, false, false, 0.1, wary)).toBe(false)
  })
  it('沒有空中目標時每步的重置不能洗掉察覺：飛編隊的僚機也要發現得了後方', () => {
    const ai = new AiController()
    ai.awareness.observe(0, 1, self, behind, 900, true, true, false, false, 0.1, wary)
    ai.resetAirTactics()
    expect(ai.awareness.noticed(0)).toBe(true)
    ai.resetGauges()
    expect(ai.awareness.noticed(0)).toBe(false)
  })
})

describe('換目標與掩護的意願', () => {
  const make = (...planes: [Aircraft, 'blue' | 'red'][]): TargetCandidate[] =>
    planes.map(([aircraft, team], index) => ({ index, aircraft, team, alive: true }))
  it('評分換了人也要想一陣子；兩架交替領先時不跟著來回換；現任陣亡就立刻換', () => {
    const cs = make([plane(0, 3000, 0), 'blue'], [plane(-100, 3000, -600), 'red'], [plane(100, 3000, -600), 'red'])
    const board = createTargetBoard(cs), w = new TargetWill(), me = cs[0]!
    const pick = (wanted: number): number => w.choose(board, me, wanted, false, false, false, false, 0.1, NEUTRAL_PILOT)
    expect(pick(1)).toBe(1)
    expect(pick(2)).toBe(1)
    for (let i = 0; i < 200; i++) expect(pick(i % 2 === 0 ? 2 : 1)).toBe(1)
    for (let i = 0; i < 40; i++) pick(2)
    expect(w.held).toBe(2)
    cs[2]!.alive = false
    expect(pick(1)).toBe(1)
  })
  it('隊友被咬就去幫，幫到他離開；已經有人去了就不擠', () => {
    const foe = plane(0, 3000, 400)
    const cs = make([plane(600, 3000, 0), 'blue'], [plane(0, 3000, 0), 'blue'], [foe, 'red'], [plane(-600, 3000, 0), 'blue'])
    const board = createTargetBoard(cs), w = new TargetWill()
    const help = (n: number): number => {
      let r = -1
      for (let i = 0; i < n; i++) r = w.protect(board, cs[0]!, false, 0.1, NEUTRAL_PILOT)
      return r
    }
    expect(help(3)).toBe(-1)
    expect(help(10)).toBe(2)
    foe.state.position.set(0, 3000, 5000)
    expect(help(30)).toBe(-1)
    foe.state.position.set(0, 3000, 400)
    board.assignments[3] = 2
    expect(help(20)).toBe(-1)
  })
})

describe('戰意量表', () => {
  it('重傷會想離開，離開有上限；沒受傷、人數相當就不會', () => {
    const calm = new Resolve(), hurt = new Resolve()
    let left = 0
    for (let i = 0; i < 600; i++) {
      expect(calm.update(1, 0, 0, 600, false, 0.1, NEUTRAL_PILOT)).toBe(false)
      if (hurt.update(0.15, 1, 0, 600, false, 0.1, NEUTRAL_PILOT)) left += 0.1
    }
    expect(left).toBeGreaterThan(1)
    expect(left).toBeLessThan(40)
  })

  it('沒有人朝我飛來就不離開；離開到一半沒人追了，馬上結束', () => {
    const r = new Resolve(), step = (chased: boolean): boolean => r.update(1, 8, 0, 600, false, 0.1, NEUTRAL_PILOT, chased)
    for (let i = 0; i < 200; i++) expect(step(false)).toBe(false)
    expect(step(true)).toBe(true)
    expect(step(true)).toBe(true)
    expect(step(false)).toBe(false)
  })
})

describe('對地掃射一趟的高度', () => {
  const plan = { ...createGroundRunPlan(), floor: 0 }
  it('太低就先朝目標爬升；夠高就不碰瞄準', () => {
    const aim = new Vector3(0, 0, -1)
    expect(holdForHeight(plan, plane(0, 80, 0), 0, -80, -3000, aim)).toBe(true)
    expect(aim.y).toBeGreaterThan(0.1)
    expect(aim.z).toBeLessThan(-0.9)
    aim.set(0.5, 0.5, 0)
    expect(holdForHeight(plan, plane(0, 900, 0), 0, -900, -2500, aim)).toBe(false)
    expect(aim.toArray()).toEqual([0.5, 0.5, 0])
  })
  it('自己拉起一定早於防墜接手，而且不會早太多', () => {
    let own = 0, rescued = 0
    for (let y = 900; y > 20; y -= 2) {
      const a = plane(0, y, 0, 0, 160, -18 * DEG)
      if (own === 0 && pullOutDue(plan, a)) own = y
      if (rescued === 0 && applySafety(a, 0, createCommand()) === 'ground') rescued = y
    }
    expect(own).toBeGreaterThan(rescued + 10)
    expect(own).toBeLessThan(rescued + 60)
  })
})

describe('破防的轉向', () => {
  it.each([[1, 1], [-1, -1]])('他在後方偏一側時朝他那一側轉（%i），不管當下坡度', (side, sign) => {
    const self = plane(0, 3000, 0)
    self.state.orientation.setFromAxisAngle(new Vector3(0, 0, -1), -side * 0.6)
    const foe = plane(side * 300, 3000, 500)
    const d = createDefendState()
    stepDefend(d, self, foe, true, 1 / 240, undefined, true)
    expect(d.axisSign).toBe(sign)
  })
})
