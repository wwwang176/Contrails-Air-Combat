import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { AiController } from '../../src/ai/AiController'
import { Awareness } from '../../src/ai/awareness'
import { LastSeen } from '../../src/ai/lastSeen'
import { createPilot } from '../../src/ai/pilot'
import { createTargetBoard } from '../../src/ai/target'
import { createCommand } from '../../src/control/Controller'
import { P51D } from '../../src/specs/p51d'
import { COVER_Y } from '../../src/world/cloudField'
import { GLARE_FULL, RADIO, SkySight } from '../../src/world/skySight'

const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z)
const cloud = { x: 0, y: 1000, z: 0, radius: 200 }
const one = (): SkySight => new SkySight({ clouds: [cloud], cover: false, sun: null })
const plane = (at: Vector3, velocity = v(0, 0, -150)): Aircraft => {
  const a = new Aircraft(P51D); a.state.position.copy(at); a.state.velocity.copy(velocity); return a
}

describe('雲擋視線', () => {
  it('濃雲正中間隔開就看不到，兩個方向一樣；從旁邊、上面過的看得到', () => {
    const s = one(), a = v(-1500, 1040, 0), b = v(1500, 1040, 0)
    expect(s.hides(a, b)).toBe(true)
    expect(s.hides(b, a)).toBe(true)
    expect(s.hides(v(-1500, 1040, 400), v(1500, 1040, 400))).toBe(false)
    expect(s.hides(v(-1500, 1300, 0), v(1500, 1300, 0))).toBe(false)
    expect(s.hides(v(0, 3000, 0), v(0, 0, 0))).toBe(true)
  })

  it('格子只是加速：與逐朵單獨算的答案一樣', () => {
    let n = 7
    const rnd = (): number => { n = n * 16807 % 2147483647; return n / 2147483647 }
    const clouds = Array.from({ length: 60 }, (_, i) => ({ x: rnd() * 6000 - 3000, y: 900 + rnd() * 300, z: rnd() * 6000 - 3000, radius: 60 + rnd() * 160, lifted: i % 4 === 0 }))
    const all = new SkySight({ clouds, cover: false, sun: null })
    let hidden = 0
    for (let k = 0; k < 400; k++) {
      const a = v(rnd() * 8000 - 4000, 800 + rnd() * 600, rnd() * 8000 - 4000), b = v(rnd() * 8000 - 4000, 800 + rnd() * 600, rnd() * 8000 - 4000)
      // 位置序號決定雲形，所以單獨算時前面墊幾朵躲在天邊的
      const alone = clouds.some((c, i) => new SkySight({ clouds: [...Array.from({ length: i % 3 }, () => ({ x: 1e6, y: 0, z: 1e6, radius: 1 })), c], cover: false, sun: null }).hides(a, b))
      const both = all.hides(a, b)
      if (alone) expect(both).toBe(true)
      if (both) hidden++
    }
    expect(hidden).toBeGreaterThan(20)
    expect(hidden).toBeLessThan(380)
  })

  it('滿天的雲層隔開上下兩邊，同一邊不擋', () => {
    const s = new SkySight({ clouds: [], cover: true, sun: null })
    expect(s.hides(v(0, COVER_Y - 500, 0), v(800, COVER_Y + 700, 0))).toBe(true)
    expect(s.hides(v(0, COVER_Y - 500, 0), v(3000, COVER_Y - 200, 0))).toBe(false)
  })
})

describe('太陽刺眼', () => {
  it('只擋對著太陽看的那一邊；很近的蓋不住；站在雲的陰影裡不刺眼', () => {
    const sun = v(1, 0.2, 0).normalize(), s = new SkySight({ clouds: [], cover: false, sun })
    const eye = v(0, 3000, 0), high = eye.clone().addScaledVector(sun, 1000)
    expect(s.glare(eye, high)).toBe(1)
    expect(s.glare(high, eye)).toBe(0)
    expect(s.glare(eye, eye.clone().addScaledVector(sun, 200))).toBe(0)
    const side = sun.clone().applyAxisAngle(v(0, 1, 0), GLARE_FULL * 2).multiplyScalar(1000).add(eye)
    expect(s.glare(eye, side)).toBeGreaterThan(0)
    expect(s.glare(eye, side)).toBeLessThan(1)
    const shade = eye.clone().addScaledVector(sun, 2500)
    expect(new SkySight({ clouds: [{ x: shade.x, y: shade.y - 40, z: shade.z, radius: 220 }], cover: false, sun }).glare(eye, high)).toBe(0)
  })
})

describe('無線電', () => {
  it('晚一點才聽到，而且是當時的位置；太遠聽不到、過期作廢、重開清空', () => {
    const s = one(), at = v(0, 0, 0), speed = v(0, 0, 0), near = (): number => 1000
    s.time = 10; s.report(3, 1, v(5, 6, 7), v(1, 0, 0))
    s.time = 10 + RADIO.delay - 0.1; expect(s.heard(3, near, at, speed)).toBe(-Infinity)
    s.time = 10 + RADIO.delay + 0.1; expect(s.heard(3, near, at, speed)).toBe(10)
    expect(at.toArray()).toEqual([5, 6, 7])
    expect(s.heard(3, () => RADIO.range + 1, at, speed)).toBe(-Infinity)
    s.time = 30; expect(s.heard(3, near, at, speed)).toBe(-Infinity)
    s.time = 12; s.forget(); s.time = 12; expect(s.heard(3, near, at, speed)).toBe(-Infinity)
  })
})

describe('跟丟', () => {
  it('看不到時照最後的速度直飛去猜，不看他真正的位置；又看到就接回來', () => {
    const s = one(), self = plane(v(0, 2000, 1000)), foe = plane(v(0, 2000, 0)), seen = new LastSeen(), far = (): number => Infinity
    seen.look(self, foe, 1, 0, false, s, far)
    expect(seen.view(foe, 0, 0)).toBe(foe)
    s.time = 0.1; foe.state.position.set(900, 1500, 0); foe.state.velocity.set(150, 0, 0)
    seen.look(self, foe, 1, 0, true, s, far)
    const guess = seen.view(foe, 2, 0)
    expect(guess.state.position.toArray()).toEqual([0, 2000, -300])
    expect(guess.spec).toBe(foe.spec)
    expect(foe.state.position.x).toBe(900)
    s.time = 6; expect(seen.gone(s.time)).toBe(true)
    // 猜的那一架繞圈，不會越飛越遠
    expect(seen.view(foe, 15, 0).state.position.distanceTo(v(0, 2000, 0))).toBeLessThan(3500)
    seen.look(self, foe, 1, 0, false, s, far)
    expect(seen.view(foe, 6, 0)).toBe(foe)
  })

  it('隊友看到的比較新就改用隊友說的', () => {
    const s = one(), self = plane(v(0, 2000, 1000)), foe = plane(v(0, 2000, 0)), seen = new LastSeen()
    seen.look(self, foe, 1, 0, false, s, () => 500)
    s.time = 2; s.report(1, 2, v(700, 2000, 0), v(0, 0, 0))
    s.time = 4; seen.look(self, foe, 1, 0, true, s, () => 500)
    expect(seen.view(foe, 4, 0).state.position.x).toBe(700)
  })
})

describe('看得到才發現', () => {
  it('完全遮住時不會發現；遮一半比較慢', () => {
    const self = plane(v(0, 3000, 0)), foe = plane(v(0, 3000, -900)), pilot = createPilot(1, 0)
    const seconds = (veil: number): number => {
      const a = new Awareness()
      for (let k = 1; k < 100; k++) if (a.observe(0, 1, self, foe, 900, false, false, false, false, 0.1, pilot, veil)) return k
      return Infinity
    }
    expect(seconds(1)).toBe(Infinity)
    expect(seconds(0.7)).toBeGreaterThan(seconds(0))
  })

  it('目標隔著雲就不開火，沒有雲照打', () => {
    const fired = (sky: SkySight): number => {
      const ai = new AiController(), self = plane(v(0, 1040, 400)), foe = plane(v(0, 1040, 0))
      const board = createTargetBoard([
        { index: 0, aircraft: self, team: 'blue', alive: true }, { index: 1, aircraft: foe, team: 'red', alive: true },
      ])
      ai.board = board; ai.selfIndex = 0; ai.sky = sky; ai.burstConfig = { on: 1, off: 0 }
      const out = createCommand()
      let n = 0
      for (let k = 0; k < 240; k++) { sky.time += 1 / 240; ai.update(self, 1 / 240, out); if (out.firing) n++ }
      return n
    }
    expect(fired(new SkySight({ clouds: [], cover: false, sun: null }))).toBeGreaterThan(0)
    expect(fired(new SkySight({ clouds: [{ x: 0, y: 1000, z: 200, radius: 200 }], cover: false, sun: null }))).toBe(0)
  })
})
