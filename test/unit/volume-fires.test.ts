import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { createGroundFires, lightGroundFire, stepGroundFires } from '../../src/render/groundFires'
import { createShipFires, type ShipFires } from '../../src/render/shipFires'
import { createVolumeFires } from '../../src/render/volumeFires'
import type { Ship } from '../../src/world/ships'

function setup(columns = 4) {
  const free = Array.from({ length: columns }, () => true)
  const at: number[][] = [], fed: number[] = [], size: number[] = []
  const volume = {
    columns,
    burn(x: number, y: number, z: number, s: number): number {
      const i = free.indexOf(true)
      if (i >= 0) { free[i] = false; at[i] = [x, y, z]; size[i] = s }
      return i
    },
    carry(i: number, x: number, y: number, z: number, vx: number, vz: number): void { at[i] = [x, y, z, vx, vz] },
    feed(i: number, s: number): void { fed[i] = s },
    resize(i: number, s: number): void { size[i] = s },
  }
  const ground = createGroundFires(16), ship = createShipFires(8)
  return { volume, ground, ship, at, fed, size, free, fires: createVolumeFires(volume, ground, ship) }
}
const lit = (ship: ShipFires, k: number, index: number, x: number, left = 60): void => {
  ship.ship[k] = index; ship.x[k] = x; ship.y[k] = 5; ship.z[k] = 0; ship.left[k] = left
}

describe('火點接到立體煙柱', () => {
  it('靠近的火併成一根、遠的另開；併的越多柱子越大', () => {
    const s = setup()
    lightGroundFire(s.ground, 0, 0, 0)
    lightGroundFire(s.ground, 10, 0, 0)
    lightGroundFire(s.ground, 200, 0, 0)
    for (let i = 0; i < 100; i++) s.fires.sync([], 0.1)
    expect(s.at.length).toBe(2)
    expect(s.size[0]!).toBeGreaterThan(s.size[1]!)
    expect([...s.fires.covered.ground.slice(0, 4)]).toEqual([1, 1, 1, 0])
  })

  it('有柱子的那一處不再冒平面的煙，但照樣計時', () => {
    const s = setup(1)
    lightGroundFire(s.ground, 0, 0, 0)
    lightGroundFire(s.ground, 500, 0, 0)
    s.fires.sync([], 0.1)
    const puffs: number[] = []
    stepGroundFires(s.ground, 0.1, (x) => { puffs.push(x) }, undefined, s.fires.covered.ground)
    expect(puffs).toEqual([500])
    expect(s.ground.left[0]).toBeCloseTo(s.ground.left[1]!)
  })

  it('火燒完就熄柱子；同一格換成新的火會重新找柱子', () => {
    const s = setup()
    lightGroundFire(s.ground, 0, 0, 0)
    s.fires.sync([], 0.1)
    expect(s.fed[0]).toBe(60)
    s.ground.live[0] = 0
    s.fires.sync([], 0.1)
    expect(s.fed[0]).toBe(0)
    s.ground.live[0] = 1; s.ground.x[0] = 900; s.ground.left[0] = 60
    s.fires.sync([], 0.1)
    expect(s.at[1]![0]).toBe(900)
  })

  it('船上的柱子跟著船走，並把船速交出去讓煙往後拖', () => {
    const s = setup()
    const ship = { index: 0, position: new Vector3(), orientation: new Quaternion() } as unknown as Ship
    lit(s.ship, 0, 0, 20)
    for (let i = 0; i < 200; i++) { ship.position.x += 1; s.fires.sync([ship], 0.1) }
    expect(s.at[0]![0]).toBeCloseTo(220)
    expect(s.at[0]![1]).toBe(5)
    expect(s.at[0]![3]!).toBeCloseTo(10, 1)
  })

  it('久燒的煙一直報就一直燒，附近有火點的柱子就接著用；沒再報才熄', () => {
    const s = setup()
    lightGroundFire(s.ground, 0, 0, 0)
    s.fires.sync([], 0.1)
    s.ground.live[0] = 0
    for (let i = 0; i < 100; i++) { if (i % 3 === 0) expect(s.fires.keep(3, 0, 0, 60)).toBe(true); s.fires.sync([], 0.1); expect(s.fed[0]).toBeGreaterThan(0) }
    expect(s.at.length).toBe(1)
    for (let i = 0; i < 30; i++) s.fires.sync([], 0.1)
    expect(s.fed[0]).toBe(0)
  })

  it('柱子用完就回報要放平面的', () => {
    const s = setup(1)
    expect(s.fires.keep(0, 0, 0, 0)).toBe(true)
    expect(s.fires.keep(500, 0, 0, 0)).toBe(false)
  })

  it('換一場之後不記得上一場的柱子', () => {
    const s = setup()
    lightGroundFire(s.ground, 0, 0, 0)
    s.fires.sync([], 0.1)
    s.fires.reset()
    s.free.fill(true)
    expect(s.fires.covered.ground[0]).toBe(0)
    s.fires.sync([], 0.1)
    expect(s.free[0]).toBe(false)
  })
})
