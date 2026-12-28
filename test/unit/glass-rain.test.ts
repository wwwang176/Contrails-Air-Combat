import { describe, expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry } from 'three'
import { glassShelter } from '../../src/render/cockpit/glassRain'

/** 右側窗，x = 0.4，機頭在 −z。`near` 是離窗框多遠 */
function sideWindow(near: (y: number, z: number) => number): BufferGeometry {
  const corners = [[0, 0], [0.05, 0], [0, 0.05], [0.05, 0.05]] as const
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(corners.flatMap(([y, z]) => [0.4, y, z])), 3))
  g.setAttribute('rim', new BufferAttribute(new Float32Array(corners.flatMap(([y, z]) => [near(y, z), 0, 0])), 3))
  g.setIndex([0, 1, 2, 1, 3, 2])
  return g
}

describe('窗框的背風面', () => {
  it('窗框在前面：這裡背風', () => {
    for (const s of glassShelter(sideWindow((_, z) => z), 0)) expect(s).toBeCloseTo(1, 3)
  })
  it('窗框在後面：迎風，不積水', () => {
    for (const s of glassShelter(sideWindow((_, z) => 0.05 - z), 0)) expect(s).toBeCloseTo(-1, 3)
  })
  it('順著氣流的窗框兩邊都不算', () => {
    for (const s of glassShelter(sideWindow((y) => y), 0)) expect(Math.abs(s)).toBeLessThan(0.15)
  })
})
