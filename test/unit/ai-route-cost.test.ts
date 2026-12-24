import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { DangerField } from '../../src/ai/dangerField'
import { NEUTRAL_PILOT, type Pilot } from '../../src/ai/pilot'
import { ROUTE_COST, RouteCost } from '../../src/ai/routeCost'
import { createShipAim, pickGroundTarget, pickShipTarget, SHIP_ATTACK_RANGE } from '../../src/ai/shipAttack'
import { applyFeel, GAME_FEEL } from '../../src/specs/feel'
import { P51D } from '../../src/specs/p51d'
import { createGroundTarget, type GroundTarget } from '../../src/world/groundTargets'
import { createGroundBattery, SHIP_GUN_SPECS } from '../../src/world/shipGuns'
import { createShip, SHIP_CLASSES, type Ship } from '../../src/world/ships'

/**
 * # 挑地面與海上目標的代價
 *
 * 轉過去＋飛過去＋沿路與離開時待在危險裡的時間，全部換成秒，最小的先打。
 */

/** 在原點上空、朝 −Z 平飛 */
const ME = new Aircraft(applyFeel(P51D, GAME_FEEL), 1000, 150)
ME.state.position.set(0, 1000, 0)
ME.state.velocity.set(0, 0, -150)

const truck = (x: number, z: number, i = 0): GroundTarget => createGroundTarget(i, 'usTruck', 'red', x, z, 0)
/** 在 (x, z) 的一座重砲 */
function gunsAt(...at: [number, number][]): DangerField {
  const d = new DangerField()
  for (const [x, z] of at) {
    d.addGuns({ guns: createGroundBattery(SHIP_GUN_SPECS.flak, 'flak'), position: new Vector3(x, 0, z), orientation: new Quaternion() }, ME.state.position)
  }
  return d
}
const pick = (list: GroundTarget[], d: DangerField, pilot: Pilot = NEUTRAL_PILOT, held = -1): number =>
  pickGroundTarget(ME.state.position, 'blue', list, SHIP_ATTACK_RANGE, null, new RouteCost(d).from(ME, pilot), held)
const none = new DangerField()

describe('挑地面目標', () => {
  it('一樣遠、一樣角度，挑防空弱的那一台', () => {
    const list = [truck(-1500, -2600), truck(1500, -2600)]
    expect(pick(list, gunsAt([-1700, -2800]))).toBe(1)
    expect(pick(list, gunsAt([1700, -2800]))).toBe(0)
  })

  it('近的有防空、遠的沒有：多飛一點划算就去遠的，遠太多還是打近的', () => {
    const guns = gunsAt([-1500, -2000])
    expect(pick([truck(-1500, -2100), truck(2200, -2600)], none)).toBe(0)
    expect(pick([truck(-1500, -2100), truck(2200, -2600)], guns)).toBe(1)
    expect(pick([truck(-1500, -2100), truck(5200, 5200)], guns)).toBe(0)
  })

  it('一樣遠的，挑不用掉頭的', () => {
    expect(pick([truck(0, 2500), truck(0, -2500)], none)).toBe(1)
  })

  it('只剩有防空的那一台也照打；比較值錢的先打，不管多危險', () => {
    const guns = gunsAt([0, -2000], [200, -2200], [-200, -2200])
    expect(pick([truck(0, -2100)], guns)).toBe(0)
    const dear = truck(0, -2100), cheap = truck(3000, -500)
    ;(dear as { value: number }).value = cheap.value + 1
    expect(pick([cheap, dear], guns)).toBe(1)
    expect(pick([dear, cheap], guns)).toBe(0)
  })

  it('膽子小的把危險看得比較重；沒有危險時兩種人算出來一樣', () => {
    const guns = gunsAt([0, -2300]), near = truck(0, -2100), route = new RouteCost(guns)
    const bold = { ...NEUTRAL_PILOT, nerve: 1.35 }, shy = { ...NEUTRAL_PILOT, nerve: 0.65 }
    const n = near.position
    expect(route.from(ME, shy).seconds(n)).toBeGreaterThan(route.from(ME, bold).seconds(n) + 1)
    expect(new RouteCost(none).from(ME, shy).seconds(n)).toBe(new RouteCost(none).from(ME, bold).seconds(n))
  })

  it('差不多的兩台之間留著手上那一台', () => {
    const list = [truck(-1000, -2500), truck(1000, -2450)]
    expect(pick(list, none)).toBe(1)
    expect(pick(list, none, NEUTRAL_PILOT, 0)).toBe(0)
    expect(ROUTE_COST.keep).toBeGreaterThan(0)
  })
})

describe('挑船', () => {
  const ship = (i: number, x: number, z: number, cls = SHIP_CLASSES.fletcher): Ship => createShip(i, cls, 'red', x, z, 0, 0)
  const sail = (ships: Ship[], d: DangerField, priorityShip = -1, held = -1): number => {
    const aim = createShipAim()
    aim.ship = held
    pickShipTarget(ME.state.position, 'blue', ships, aim, ME.state.velocity, null, priorityShip, new RouteCost(d).from(ME, NEUTRAL_PILOT))
    return aim.ship
  }
  const ships = [ship(0, -1500, -2600), ship(1, 1500, -2600)], guns = gunsAt([-1700, -2800], [-1500, -2600])

  it('同順位挑防空弱的那一艘', () => {
    expect(sail(ships, guns)).toBe(1)
    expect(sail(ships, gunsAt([1700, -2800], [1500, -2600]))).toBe(0)
  })
  it('任務指定的那一艘再危險也打；已經鎖定的不換', () => {
    expect(sail(ships, guns, 0)).toBe(0)
    expect(sail(ships, guns, -1, 0)).toBe(0)
  })
})
