import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { wouldPushUp } from '../../src/ai/AiController'
import { CommandDelay } from '../../src/ai/delay'
import { FORESEE, Foresight } from '../../src/ai/foresight'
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
function follow(seconds: number, turn: (t: number) => number, sight = new Foresight()): number[] {
  const foe = make(BF109K4, 0, -600), miss: number[] = []
  let heading = 90
  for (let s = 0; s < seconds * 240; s++) {
    heading += turn(s * DT) * DT
    foe.state.velocity.set(Math.sin(heading * DEG) * 150, 0, -Math.cos(heading * DEG) * 150)
    foe.state.position.addScaledVector(foe.state.velocity, DT)
    sight.watch(foe, LAG, DT)
    miss.push(sight.position.distanceTo(foe.state.position))
  }
  return miss
}

/** 他在正前方 600 m、往右飛；自己帶著 `bank` 度的坡度（正 = 右），推算後瞄哪裡 */
function crossing(bank: number, spec = P51D, speed = 160): { seconds: number; right: number } {
  const me = make(spec, 0, 0), foe = make(BF109K4, 0, -600), sight = new Foresight()
  me.state.velocity.set(0, 0, -speed)
  me.state.orientation.setFromAxisAngle(new Vector3(0, 0, -1), bank * DEG)
  foe.state.velocity.set(130, 0, -speed)
  sight.watch(foe, 0, DT)
  const lead = new Vector3(0, 0, -1), aim = lead.clone()
  return { seconds: sight.aim(me, lead, aim), right: aim.x }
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

  it('換一架來看時不會把上一架的航跡混進來', () => {
    const sight = new Foresight()
    follow(1, () => 0, sight)
    const other = make(P51D, 4000, 4000)
    other.state.velocity.set(0, 0, -150)
    sight.watch(other, LAG, DT)
    expect(sight.position.distanceTo(other.state.position)).toBeLessThan(1)
  })
})

describe('橫越時提前換邊', () => {
  it('坡度跟他的去向相反時提前最多，已經跟著他轉就不提前', () => {
    const wrong = crossing(-70), level = crossing(0), right = crossing(60)
    expect(wrong.seconds).toBeGreaterThan(level.seconds)
    expect(level.seconds).toBeGreaterThan(right.seconds)
    expect(right.seconds).toBeLessThan(0.1)
    expect(wrong.right).toBeGreaterThan(right.right)
  })

  it('提前多久照這架飛機此刻的滾轉率算：滾得慢的時候提前得多', () => {
    expect(crossing(-70, P51D, 90).seconds).toBeGreaterThan(crossing(-70, P51D, 180).seconds * 1.3)
  })
})

describe('他從近處高速掠過', () => {
  it('提前量不超過上限，不會叫飛機指到他前面幾十度', () => {
    const me = make(P51D, 0, 0), foe = make(BF109K4, 0, -60), sight = new Foresight()
    me.state.velocity.set(0, 0, -160); foe.state.velocity.set(130, 0, -160)
    me.state.orientation.setFromAxisAngle(new Vector3(0, 0, -1), -90 * DEG)
    sight.watch(foe, 0, DT)
    const seconds = sight.aim(me, new Vector3(0, 0, -1), new Vector3(0, 0, -1))
    expect(seconds).toBeGreaterThan(0)
    expect(seconds * 130 / 60).toBeLessThanOrEqual(FORESEE.most + 1e-9)
  })
})

describe('瞄準已經是推算出來的', () => {
  it('瞄準、跟瞄與扳機不再延後一次；油門仍然延後', () => {
    const run = (foreseen: boolean) => {
      const delay = new CommandDelay(), input = createCommand(), out = createCommand()
      input.throttle = 0
      delay.push(input, LAG, DT, out, 0, 0.1, foreseen)
      input.aimWorld.set(1, 0, 0); input.trackTurn = true; input.firing = true; input.throttle = 1
      delay.push(input, LAG, DT, out, 0, 0.1, foreseen)
      return [out.aimWorld.x, out.trackTurn, out.firing, out.throttle]
    }
    expect(run(true)).toEqual([1, true, true, 0])
    expect(run(false)).toEqual([0, false, false, 0])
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
