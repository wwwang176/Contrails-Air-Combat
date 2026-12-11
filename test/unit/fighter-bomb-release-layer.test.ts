import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { AiController } from '../../src/ai/AiController'
import { createTargetBoard } from '../../src/ai/target'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { World } from '../../src/world/World'
import { KI84 } from '../../src/specs/ki84'
import { createBombBay } from '../../src/weapons/bomb'
import { KI84_BOMB_LOADOUT } from '../../src/weapons/stores'
import { createGroundTarget } from '../../src/world/groundTargets'
import { BOMB_TERMINAL_SPEED, bombDragK, solveImpact, type BombState, type Impact } from '../../src/world/bomb'
import { createShip, SHIP_CLASSES } from '../../src/world/ships'
import {
  BOMB_AIM_RANGE, SHIP_INNER_SCALE, createBombAim, setBombBallistics, stepBombAim, stepBombReleaseWait,
} from '../../src/ai/bombRun'

const K = bombDragK(BOMB_TERMINAL_SPEED)
const DT = 1 / 240

/**
 * # 掛彈戰鬥機的投彈判斷不跟著攻擊流程走
 *
 * 落點對上鎖定的那個目標就放，不論這一步是在攻擊、離場，還是被防墜拉起。
 * 不在攻擊流程裡（沒有瞄準律把落點推向中心）時，只在殺傷半徑內放。
 */

const DEG = Math.PI / 180

function setup() {
  const world = new World()
  const ai = new AiController()
  const aircraft = new Aircraft(KI84, 200, 120)
  const c = world.add(aircraft, ai, 'blue', new Vector3(0, 200, 0), 200, 120)
  aircraft.state.position.copy(c.spawnPosition)
  c.bombBay = createBombBay(KI84_BOMB_LOADOUT)
  ai.bombBay = c.bombBay
  ai.bombDrag = world.bombDrag
  ai.board = createTargetBoard(world.combatants)
  ai.selfIndex = c.index
  ai.groundTargets = [createGroundTarget(0, 'usTruck', 'red', 0, 0, 0)]
  ai.priorityGroundUnit = 'usTruck'
  const update = () => ai.update(aircraft, 0.1, c.command)
  /** 沿目前速度飛，平移到落點落在 (x, z) 的位置 */
  const dropOn = (x: number, z: number) => {
    const p = aircraft.state.position
    const v = aircraft.state.velocity
    const hit: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
    const start: BombState = { x: 0, y: p.y, z: 0, vx: v.x, vy: v.y, vz: v.z }
    expect(solveImpact(start, world.bombDrag, () => ai.groundTargets[0]!.impactY, 1 / 240, hit)).toBe(true)
    p.x = x - hit.x
    p.z = z - hit.z
    aircraft.prevPosition.copy(p)
  }
  /** 平飛、目標在身後 300 m：第一拍就轉入離場 */
  const intoEgress = () => {
    aircraft.state.position.set(0, 200, -300)
    aircraft.state.velocity.set(0, 0, -120)
    update()
    expect(ai.groundStrafePhase).toBe('egress')
  }
  return { ai, c, aircraft, update, dropOn, intoEgress }
}

describe('掛彈戰鬥機的投彈判斷獨立於攻擊流程', () => {
  it('防墜撞地接管中、落點壓在鎖定目標上：照樣放', () => {
    const { ai, c, aircraft, update, dropOn } = setup()
    // 250 m、−55°、170 m/s：改出要的高度遠大於 250 m，防墜一定接管
    aircraft.state.position.y = 250
    aircraft.state.orientation.copy(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -55 * DEG))
    aircraft.state.velocity.set(0, 0, -1).applyQuaternion(aircraft.state.orientation).multiplyScalar(170)
    dropOn(0, 0)
    update()
    expect(ai.safetyAction).toBe('ground')
    expect(c.command.bombing).toBe(true)
  })

  /**
   * 【嚴格判準以艦體量，不以瞄點量】瞄點在艉部時，繞它縮小的窗會伸出艦尾外；
   * 落點在艦尾後面也會通過
   */
  describe('對艦、沒有瞄準律', () => {
    const cls = SHIP_CLASSES.essex
    const stern = cls.aimPoints.reduce((a, b) => (b.z > a.z ? b : a))
    function judge(dropZ: number): boolean {
      const ship = createShip(0, cls, 'red', 0, 0, 0, 0)
      const a = new Aircraft(KI84, 300, 100)
      a.state.velocity.set(0, 0, -100)
      const hit: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
      const start: BombState = { x: 0, y: 300, z: 0, vx: 0, vy: 0, vz: -100 }
      expect(solveImpact(start, K, () => stern.y, DT, hit)).toBe(true)
      a.state.position.set(0, 300, dropZ - hit.z)
      setBombBallistics(K, DT)
      const state = createBombAim()
      stepBombAim(state, a, ship, true, true, stern, BOMB_AIM_RANGE, 0, SHIP_INNER_SCALE, 80, 0, 60,
        0, false, 0)
      return state.release
    }

    it('落點在艉部瞄點上：放', () => {
      expect(judge(stern.z)).toBe(true)
    })

    it('落點在艦尾後面、但離艉部瞄點不遠：不放', () => {
      // 落在艦尾外、超過這一顆的殺傷半徑
      const end = cls.hull[0]!.half.z
      expect(stern.z + 50).toBeGreaterThan(end + 15)
      expect(judge(stern.z + 50)).toBe(false)
    })
  })

  /**
   * 【排定放手時刻】此刻的落點還差一點，這一拍之內會掃過：等到那一刻才放。
   * 當下就放的話炸彈落在此刻的落點
   */
  it('這一拍之內才會掃進殺傷半徑：排定稍後放，到時候才放', () => {
    setBombBallistics(K, DT)
    const t = createGroundTarget(0, 'usTruck', 'red', 0, 0, 0)
    const a = new Aircraft(KI84, 200, 120)
    a.state.velocity.set(0, 0, -120)
    const hit: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
    const start: BombState = { x: 0, y: 200, z: 0, vx: 0, vy: 0, vz: -120 }
    expect(solveImpact(start, K, () => t.impactY, DT, hit)).toBe(true)
    // 落點離目標 35 m（殺傷半徑 30 m 外），以 120 m/s 接近：約 0.04 s 後進到半徑內
    a.state.position.set(0, 200, 35 - hit.z)
    const state = createBombAim()
    stepBombAim(state, a, t, true, true, null, 2000, 60, 0.25, 80, 0, 60, 0, false, 30)
    expect(state.release).toBe(false)
    expect(state.releaseWait).toBeGreaterThan(0)
    stepBombReleaseWait(state, state.releaseWait / 2)
    expect(state.release).toBe(false)
    stepBombReleaseWait(state, state.releaseWait)
    expect(state.release).toBe(true)
  })

  /** 【高度下限以放手那一刻量】等待中還在往下掉，到時候低於下限就不排 */
  it('排定的那一刻會低於高度下限：不排', () => {
    setBombBallistics(K, DT)
    const t = createGroundTarget(0, 'usTruck', 'red', 0, 0, 0)
    const a = new Aircraft(KI84, 200, 120)
    a.state.velocity.set(0, -20, -120)
    const hit: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
    const start: BombState = { x: 0, y: 81, z: 0, vx: 0, vy: -20, vz: -120 }
    expect(solveImpact(start, K, () => t.impactY, DT, hit)).toBe(true)
    // 81 m、每秒掉 20 m：0.033 s 後就低於 80 m 下限
    a.state.position.set(0, 81, 35 - hit.z)
    const state = createBombAim()
    stepBombAim(state, a, t, true, true, null, 2000, 60, 0.25, 80, 0, 0, 0, false, 30)
    expect(state.release).toBe(false)
    expect(state.releaseWait).toBe(-1)
  })

  describe('不在攻擊流程裡（離場中）', () => {
    /** 控制器每個物理步都要倒數；只在決策拍倒數的話要等到下一拍、已經掃過目標 */
    function scheduled() {
      const k = setup()
      k.intoEgress()
      // 瞬移會讓前後兩拍量出假的落點速度：清掉前一拍，退回「落點跟著飛機走」
      k.ai.resumeFromManual()
      k.dropOn(0, 35)
      k.update()
      expect(k.c.command.bombing).toBe(false)
      expect(k.ai.bombAim.releaseWait).toBeGreaterThan(0)
      // 下一個決策拍推到 0.099 s 後：這段只剩倒數在動
      k.ai.setDecisionPhase(0.99)
      return k
    }

    it('排定稍後放：控制器在決策拍之間倒數，到時候放', () => {
      const { ai, c, aircraft } = scheduled()
      let at = -1
      for (let i = 0; i < 20 && at < 0; i++) {
        ai.update(aircraft, DT, c.command)
        if (c.command.bombing) at = i
      }
      expect(at).toBeGreaterThan(0)
    })

    it('排定後目標被打掉：取消', () => {
      const { ai, c, aircraft } = scheduled()
      ai.groundTargets[0]!.alive = false
      for (let i = 0; i < 20; i++) {
        ai.update(aircraft, DT, c.command)
        expect(c.command.bombing).toBe(false)
      }
    })

    it('代飛恢復：清掉留下來的放手與排程', () => {
      const { ai } = scheduled()
      ai.bombAim.release = true
      ai.resumeFromManual()
      expect(ai.bombAim.release).toBe(false)
      expect(ai.bombAim.releaseWait).toBe(-1)
    })

    it('落點在殺傷半徑內：放', () => {
      const { ai, c, update, dropOn, intoEgress } = setup()
      intoEgress()
      dropOn(0, 0)
      update()
      expect(ai.groundStrafePhase).toBe('egress')
      expect(c.command.bombing).toBe(true)
    })

    it('落點只切過窗緣（窗內、殺傷半徑外）：不放', () => {
      const { ai, c, update, dropOn, intoEgress } = setup()
      intoEgress()
      dropOn(45, 0)
      update()
      expect(ai.groundStrafePhase).toBe('egress')
      expect(ai.bombAim.inWindow).toBe(true)
      expect(c.command.bombing).toBe(false)
    })

    /** 【只在決策拍讀】空戰中補算留下的 `missed`，不能在回到攻擊流程的非決策拍觸發離場 */
    it('非決策拍不讀留下來的 missed', () => {
      const { ai, c, aircraft, update } = setup()
      aircraft.state.position.set(0, 200, 1500)
      aircraft.state.velocity.set(0, 0, -120)
      update()
      expect(ai.groundStrafePhase).toBe('approach')
      ai.setDecisionPhase(0.5)
      ai.bombAim.missed = true
      ai.update(aircraft, 0.001, c.command)
      expect(ai.groundStrafePhase).toBe('approach')
    })

    it('落點壓在沒鎖定的敵方目標上：不放', () => {
      const { ai, c, update, dropOn, intoEgress } = setup()
      // 鍋爐房不是任務指定的單位，不會被鎖定
      ai.groundTargets = [ai.groundTargets[0]!, createGroundTarget(1, 'boilerHouse', 'red', 600, 0, 0)]
      intoEgress()
      dropOn(600, 0)
      update()
      expect(ai.groundStrafePhase).toBe('egress')
      expect(c.command.bombing).toBe(false)
    })
  })
})
