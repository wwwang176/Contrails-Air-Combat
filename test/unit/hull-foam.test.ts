import { expect, it } from 'vitest'
import { Texture } from 'three'
import { createHullFoam } from '../../src/render/hullFoam'
import { SHIP_CLASSES, createShip } from '../../src/world/ships'

it('舷浪隨速度變寬、變濃，停船不留下遮罩範圍', () => {
  const ship = createShip(0, SHIP_CLASSES.fletcher, 'red', 0, 0, 0, 3)
  const sides = createHullFoam(1, new Texture())
  const g = sides.mesh.geometry
  const positions = g.getAttribute('position')
  const alpha = g.getAttribute('aAlpha')
  const width = () => Math.max(...positions.array.filter((_, i) => i % 3 === 0))
  sides.update([ship], {}, 3, 0.5)
  const slowWidth = width()
  const slowStrength = Math.max(...alpha.array)
  ship.speed = 14
  sides.update([ship], {}, 3, 0.5)
  expect(width()).toBeGreaterThan(slowWidth)
  expect(Math.max(...alpha.array)).toBeGreaterThan(slowStrength)
  ship.speed = 0
  sides.update([ship], {}, 4, 0.5)
  expect(g.drawRange.count).toBe(0)
  expect(Math.max(...alpha.array)).toBe(0)
  sides.dispose()
})

it('轉向後兩舷仍沿船身展開，擱淺登陸艦不產生舷浪', () => {
  const ship = createShip(0, SHIP_CLASSES.wichita, 'red', 100, 200, Math.PI / 2, 10)
  const lst = createShip(1, SHIP_CLASSES.lst, 'red', 0, 0, 0, 0)
  const sides = createHullFoam(2, new Texture())
  sides.update([ship, lst], {}, 0, 0.5)
  const g = sides.mesh.geometry
  const p = g.getAttribute('position')
  const n = p.count / 2
  expect(g.drawRange.count).toBe(g.index!.count / 2)
  expect(p.getX(0)).toBeLessThan(20)
  expect(p.getX(n / 2 - 1)).toBeGreaterThan(180)
  expect(p.getZ(n / 4)).toBeGreaterThan(200)
  expect(p.getZ(3 * n / 4)).toBeLessThan(200)
  sides.dispose()
})
