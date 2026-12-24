import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { AiController, wouldPushUp } from '../../src/ai/AiController'
import { CommandDelay } from '../../src/ai/delay'
import { FORESEE, Foresight } from '../../src/ai/foresight'
import { createPilot, NEUTRAL_PILOT } from '../../src/ai/pilot'
import { VETERAN } from '../../src/ai/profile'
import { createCommand } from '../../src/control/Controller'
import { BF109K4 } from '../../src/specs/bf109k4'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'

const DEG = Math.PI / 180, DT = 1 / 240, LAG = 0.3
const make = (spec: typeof P51D, x: number, z: number): Aircraft => {
  const a = new Aircraft(applyFeel(spec, GAME_FEEL), 3000, 160)
  a.state.position.set(x, 3000, z)
  return a
}

/** 他每秒轉 `turn(t)` 度地飛 `seconds` 秒；回傳推算的位置離他真正的位置多遠，每一步一個 */
function follow(seconds: number, turn: (t: number) => number, sight = new Foresight(), read = 1): number[] {
  const foe = make(BF109K4, 0, -600), miss: number[] = []
  let heading = 90
  for (let s = 0; s < seconds * 240; s++) {
    heading += turn(s * DT) * DT
    foe.state.velocity.set(Math.sin(heading * DEG) * 150, 0, -Math.cos(heading * DEG) * 150)
    foe.state.position.addScaledVector(foe.state.velocity, DT)
    sight.watch(foe, LAG, DT, read)
    miss.push(sight.position.distanceTo(foe.state.position))
  }
  return miss
}

/** 不累積他慣常的轉法時的結果 */
function unlearned<T>(run: () => T): T {
  const was = FORESEE.learn
  FORESEE.learn = Infinity
  try { return run() } finally { FORESEE.learn = was }
}

/** 他在 600 m 外、機鼻右邊 `off` 度，以每秒 `across` 公尺往右橫移，自己帶 `bank` 度坡度（正 = 右）；回傳機背要朝哪與瞄準偏右多少 */
function crossing(off: number, across = 130, spec = P51D, bank = 0, range = 600): { lift: Vector3; right: number } {
  const me = make(spec, 0, 0), foe = make(BF109K4, Math.sin(off * DEG) * range, -Math.cos(off * DEG) * range), sight = new Foresight()
  me.state.velocity.set(0, 0, -160)
  me.state.orientation.setFromAxisAngle(new Vector3(0, 0, -1), bank * DEG)
  foe.state.velocity.set(across, 0, -160)
  sight.watch(foe, 0, DT)
  const lead = new Vector3(0, 0, -1), aim = lead.clone()
  expect(sight.aim(me, lead, aim)).toBe(true)
  return { lift: sight.lift.clone(), right: aim.x }
}

describe('照反應延遲之前看到的推算敵機現在在哪', () => {
  it('他一路直飛或一路繞同一個圈，推算的就是他真正的位置', () => {
    for (const rate of [0, 15, 30]) expect(Math.max(...follow(3, () => rate).slice(240))).toBeLessThan(2)
  })

  it('他突然反轉，反應延遲那段時間推算會錯，之後又跟上', () => {
    const miss = follow(4, (t) => (t < 2 ? 30 : -30)), at = (t: number): number => miss[Math.round(t * 240)]!
    expect(at(1.99)).toBeLessThan(2)
    expect(at(2 + LAG)).toBeGreaterThan(4)
    expect(at(3)).toBeLessThan(2)
  })

  it('他的轉彎只算進去幾成：轉彎時照比例偏，直飛照樣準', () => {
    const miss = (rate: number, read: number): number => unlearned(() => follow(3, () => rate, new Foresight(), read).at(-1)!)
    expect(miss(0, 0)).toBeLessThan(0.01)
    const none = miss(25, 0), half = miss(25, 0.5), all = miss(25, 1)
    expect(half / none).toBeCloseTo(0.5, 1)
    expect(all).toBeLessThan(none / 5)
  })

  it('他一直往同一邊轉，越看越準', () => {
    const turn = () => 25, fresh = unlearned(() => follow(3, turn, new Foresight(), 0.5).at(-1)!)
    const miss = follow(8, turn, new Foresight(), 0.5), at = (t: number): number => miss[Math.round(t * 240)]! / fresh
    expect(at(1)).toBeLessThan(0.85)
    expect(at(LAG + FORESEE.learn)).toBeCloseTo(Math.exp(-1), 1)
    expect(at(7.9)).toBeLessThan(0.15)
  })

  it('他換邊轉時，先前看慣的會叫推算偏得更多', () => {
    const run = (): number => follow(4.8, (t) => (t < 4 ? 25 : -25), new Foresight(), 0.5).at(-1)!
    expect(run()).toBeGreaterThan(unlearned(run) * 1.2)
  })

  it('換一架之後從頭看起', () => {
    const sight = new Foresight(), turn = () => 25
    follow(6, turn, sight, 0.5)
    expect(follow(2, turn, sight, 0.5)).toEqual(follow(2, turn, new Foresight(), 0.5))
  })

  it('控制器照每個人的眼力看：眼力差的對轉彎的敵機偏得多', () => {
    const miss = (eye: number): number => {
      const ai = new AiController(), me = make(P51D, 0, 0), foe = make(BF109K4, 0, -600), out = createCommand()
      ai.profile = VETERAN; ai.pilot = { ...NEUTRAL_PILOT, eye }; ai.target = foe
      for (let s = 0; s < 240; s++) {
        const h = 25 * DEG * s * DT
        foe.state.velocity.set(Math.sin(h) * 150, 0, -Math.cos(h) * 150)
        foe.state.position.addScaledVector(foe.state.velocity, DT)
        ai.update(me, DT, out)
      }
      return ai.foresight.position.distanceTo(foe.state.position)
    }
    const [poor, good] = unlearned(() => [miss(0.6), miss(1.4)] as const)
    expect((1 - 1.4 * FORESEE.read) / (1 - 0.6 * FORESEE.read)).toBeCloseTo(good / poor, 1)
  })

  it('眼力人人不同，都在三成到七成之間', () => {
    const read = Array.from({ length: 60 }, (_, i) => createPilot(5, i).eye * FORESEE.read)
    expect(Math.min(...read)).toBeGreaterThanOrEqual(0.3)
    expect(Math.max(...read)).toBeLessThanOrEqual(0.7)
    expect(Math.max(...read) - Math.min(...read)).toBeGreaterThan(0.3)
  })

  it('換一架來看時不會把上一架的航跡混進來', () => {
    const sight = new Foresight()
    follow(1, () => 0, sight)
    const other = make(P51D, 4000, 4000)
    other.state.velocity.set(0, 0, -150)
    sight.watch(other, LAG, DT)
    expect(sight.position.distanceTo(other.state.position)).toBeLessThan(1)
  })
})

describe('機背朝他要去的方向', () => {
  it('他還在左邊時機背朝左去迎他，遇上的那一刻已經朝右；機鼻一直指著他', () => {
    const far = crossing(-40), met = crossing(0)
    expect(far.lift.x).toBeLessThan(-0.5)
    expect(far.right).toBeLessThan(-0.3)
    expect(met.lift.x).toBeGreaterThan(0.8)
  })

  it('他橫移得慢就不滾滿，機背大致朝上', () => {
    const slow = crossing(0, 3)
    expect(Math.abs(slow.lift.x)).toBeLessThan(0.4)
    expect(slow.lift.y).toBeGreaterThan(0.9)
  })

  it('滾得慢的飛機早一點換邊：離他一樣遠時，機背已經比較偏右', () => {
    const heavy = { ...P51D, moments: { ...P51D.moments, clDa: P51D.moments.clDa / 2 } }
    expect(crossing(-25, 130, heavy).lift.x).toBeGreaterThan(crossing(-25).lift.x + 0.2)
  })

  it('機背還沒滾到位時機鼻多瞄他前面一點，滾到位就只瞄他現在的位置', () => {
    const wrong = crossing(0, 130, P51D, -70).right, half = crossing(0).right, there = crossing(0, 130, P51D, 75).right
    expect(wrong).toBeGreaterThan(half + 0.02)
    expect(half).toBeGreaterThan(there + 0.02)
  })

  it('近處高速掠過的目標，多瞄的角度有上限', () => {
    const near = Math.asin(crossing(0, 130, P51D, -90, 60).right) / DEG, there = Math.asin(crossing(0, 130, P51D, 80, 60).right) / DEG
    expect(near - there).toBeLessThan(12)
  })
})

describe('指揮儀照指定的機背方向滾', () => {
  /** 平飛、瞄準在正左方 `off` 度，飛 0.3 秒之後的滾轉角速度（正 = 左滾） */
  const roll = (lift: Vector3 | null, track = true, off = 10): number => {
    const me = make(P51D, 0, 0), aim = new Vector3(-Math.sin(off * DEG), 0, -Math.cos(off * DEG))
    for (let s = 0; s < 72; s++) me.update(aim, 1, DT, 0, false, track, false, null, lift)
    return me.state.angularVelocity.z
  }
  it('瞄準在左、機背要朝右時往右滾；沒有指定或沒有在跟瞄時照瞄準往左滾', () => {
    expect(roll(new Vector3(1, 0, 0))).toBeLessThan(-0.3)
    expect(roll(null)).toBeGreaterThan(0.3)
    expect(roll(new Vector3())).toBe(roll(null))
    expect(roll(new Vector3(1, 0, 0), false)).toBe(roll(null, false))
  })
  it('已經對準時交給跟瞄的改平，不照它大幅滾', () => {
    expect(Math.abs(roll(new Vector3(1, 0, 0), true, 0))).toBeLessThan(0.1)
  })
})

describe('瞄準已經是推算出來的', () => {
  it('瞄準、機背方向、跟瞄與扳機不再延後一次；油門仍然延後', () => {
    const run = (foreseen: boolean) => {
      const delay = new CommandDelay(), input = createCommand(), out = createCommand()
      input.throttle = 0
      delay.push(input, LAG, DT, out, 0, 0.1, foreseen)
      input.aimWorld.set(1, 0, 0); input.trackTurn = true; input.firing = true; input.throttle = 1; input.lift.set(1, 0, 0)
      delay.push(input, LAG, DT, out, 0, 0.1, foreseen)
      return [out.aimWorld.x, out.trackTurn, out.firing, out.throttle, out.lift.x]
    }
    expect(run(true)).toEqual([1, true, true, 0, 1])
    expect(run(false)).toEqual([0, false, false, 0, 0])
  })
})

describe('倒飛時不推頭', () => {
  const at = (bank: number, nose: number, aim: number): boolean => {
    const me = make(P51D, 0, 0), up = (deg: number) => new Vector3(0, Math.sin(deg * DEG), -Math.cos(deg * DEG))
    me.state.orientation.setFromAxisAngle(new Vector3(1, 0, 0), nose * DEG)
    me.state.orientation.multiply(me.state.orientation.clone().setFromAxisAngle(new Vector3(0, 0, -1), bank * DEG))
    return wouldPushUp(me, up(aim))
  }
  it('倒掛著又要抬機鼻才算；正飛、或倒掛著往下拉都不算', () => {
    expect(at(150, -50, -30)).toBe(true)
    expect(at(-150, -50, -30)).toBe(true)
    expect(at(60, -50, -30)).toBe(false)
    expect(at(150, -30, -50)).toBe(false)
  })
})
