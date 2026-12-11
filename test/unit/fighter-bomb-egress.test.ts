import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { AiController } from '../../src/ai/AiController'
import { createTargetBoard } from '../../src/ai/target'
import { groundStrafeReattackRange, FIGHTER_BOMB_EGRESS_SCALE } from '../../src/ai/shipAttack'
import { sustainedTurnRate } from '../../src/analysis/envelope'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { World } from '../../src/world/World'
import { A6M5 } from '../../src/specs/a6m5'
import { KI84 } from '../../src/specs/ki84'
import { createBombBay } from '../../src/weapons/bomb'
import { A6M5_BOMB_LOADOUT, KI84_BOMB_LOADOUT } from '../../src/weapons/stores'
import { createShip, SHIP_CLASSES } from '../../src/world/ships'
import { createShipGuns } from '../../src/world/shipGuns'
import { createGroundTarget } from '../../src/world/groundTargets'
import { solveImpact, type BombState, type Impact } from '../../src/world/bomb'
import { MISS_OVERSHOOT } from '../../src/ai/bombRun'

function setup(ground = false) {
  const world = new World()
  const ai = new AiController()
  const aircraft = new Aircraft(ground ? KI84 : A6M5, 200, 120)
  const c = world.add(aircraft, ai, 'blue', new Vector3(0, 200, 600), 200, 120)
  aircraft.state.position.copy(c.spawnPosition)
  c.bombBay = createBombBay(ground ? KI84_BOMB_LOADOUT : A6M5_BOMB_LOADOUT)
  ai.bombBay = c.bombBay
  ai.bombDrag = world.bombDrag
  ai.board = createTargetBoard(world.combatants)
  ai.selfIndex = c.index
  if (ground) {
    ai.groundTargets = [createGroundTarget(0, 'usTruck', 'red', 0, 0, 0)]
    ai.priorityGroundUnit = 'usTruck'
  } else {
    const ship = createShip(0, SHIP_CLASSES.essex, 'red', 0, 0, 0, 8)
    ship.guns = createShipGuns(ship.cls)
    ai.ships = [ship]
  }
  const update = () => ai.update(aircraft, 0.1, c.command)
  /** 把飛機挪到落點正好在目標上的位置（沿 −Z 平飛）；回傳前拋距離 */
  const overTarget = (): number => {
    const p = aircraft.state.position
    const v = aircraft.state.velocity
    const target = ground ? ai.groundTargets[0]! : ai.ships[0]!
    const hit: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
    const start: BombState = { x: 0, y: p.y, z: 0, vx: v.x, vy: v.y, vz: v.z }
    expect(solveImpact(start, world.bombDrag, () => target.impactY, 1 / 240, hit)).toBe(true)
    p.z = target.position.z - hit.z
    return Math.abs(hit.z)
  }
  return { ai, c, aircraft, update, overTarget }
}

describe('掛炸彈戰鬥機離場', () => {
  for (const ground of [false, true]) {
    it(`${ground ? '疾風對地' : '零戰對艦'}飛越後離場，空艙不取消；拉開才回頭`, () => {
      const { ai, c, aircraft, update } = setup(ground)
      update()
      expect(ai.groundStrafePhase).toBe('approach')
      aircraft.state.position.z = -600
      update()
      expect(ai.groundStrafePhase).toBe('egress')
      expect(ai.bombAim.active).toBe(false)
      expect(c.command.upright).toBe(false)
      expect(ai.groundStrafeReattackRange).toBeCloseTo(
        groundStrafeReattackRange(aircraft, FIGHTER_BOMB_EGRESS_SCALE), 6)
      c.bombBay.load = 0
      c.bombBay.queue = 0
      update()
      expect(ai.groundStrafePhase).toBe('egress')
      expect(c.command.bombing).toBe(false)
      aircraft.state.position.z = -ai.groundStrafeReattackRange - 500
      update()
      expect(ai.groundStrafePhase).toBe('approach')
    })
  }

  for (const ground of [false, true]) {
    it(`${ground ? '對地' : '對艦'}只有接近投彈帶且有彈時限制坡度`, () => {
      const { c, aircraft, update, overTarget } = setup(ground)
      aircraft.state.position.z = 3000
      update()
      expect(c.command.upright).toBe(false)
      overTarget()
      update()
      expect(c.command.upright).toBe(true)
      c.bombBay.load = 0
      c.bombBay.queue = 0
      update()
      expect(c.command.upright).toBe(false)
    })
  }

  it('半距離仍不得小於迴轉直徑；純機槍保持原距離', () => {
    const { aircraft } = setup()
    for (const speed of [80, 120, 180]) {
      aircraft.state.velocity.set(0, 0, -speed)
      const full = groundStrafeReattackRange(aircraft)
      const short = groundStrafeReattackRange(aircraft, FIGHTER_BOMB_EGRESS_SCALE)
      const omega = sustainedTurnRate(aircraft.spec, aircraft.state.position.y, speed)
      if (!(omega > 0)) {
        expect(short).toBe(Infinity)
      } else {
        expect(short).toBeCloseTo(Math.max(full * 0.5, 2 * speed / omega), 6)
        expect(short).toBeLessThanOrEqual(full)
      }
    }
  })

  /**
   * 【錯過才提早離場】落點越過目標達前拋距離的 `MISS_OVERSHOOT` 倍、這一趟一顆都沒放；
   * 只越過一點不算。放過的那一趟照掃射航次飛完
   */
  for (const releasedFirst of [false, true]) {
    it(`對地落點越過目標：${releasedFirst ? '放過的這一趟不提早離場' : '沒放、越過前拋距離一半才離場'}`, () => {
      const { ai, c, aircraft, update, overTarget } = setup(true)
      // 60 m 低於第一顆的高度下限，整趟放不出來；200 m 放得出來
      aircraft.state.position.y = releasedFirst ? 200 : 60
      const overshoot = overTarget() * MISS_OVERSHOOT
      const p = aircraft.state.position
      const z0 = p.z
      p.z = z0 + 5
      update()
      expect(c.command.bombing).toBe(releasedFirst)
      p.z = z0 - 60
      update()
      expect(ai.groundStrafePhase).toBe('approach')
      p.z = z0 - (overshoot - 10)
      update()
      expect(ai.groundStrafePhase).toBe('approach')
      p.z = z0 - (overshoot + 10)
      update()
      expect(ai.groundStrafePhase).toBe(releasedFirst ? 'approach' : 'egress')
      if (!releasedFirst) expect(c.command.bombing).toBe(false)
    })
  }

  it('對地帶彈、落點還沒到目標：低於守住的高度時瞄準不往下', () => {
    const { ai, c, aircraft, update } = setup(true)
    aircraft.state.position.set(0, 100, 1500)
    update()
    expect(ai.bombAim.active).toBe(true)
    expect(c.command.aimWorld.y).toBeGreaterThan(0)
  })

  it('魚雷掛載與無掛載的戰鬥機不進入新攻艦離場流程', () => {
    for (const torpedo of [false, true]) {
      const { ai, c, aircraft, update } = setup()
      if (torpedo) ai.ordnanceKind = 'torpedo'
      else c.bombBay.capacity = 0
      update()
      aircraft.state.position.z = -600
      update()
      expect(ai.groundStrafePhase).toBe('approach')
    }
  })
})
