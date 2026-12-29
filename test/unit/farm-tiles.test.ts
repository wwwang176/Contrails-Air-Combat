import { describe, expect, it } from 'vitest'
import { Vector3, type BufferAttribute } from 'three'
import { buildFarmTiles, FARM_STEPS } from '../../src/render/farmTiles'
import { terrainLevel, type TerrainLevel } from '../../src/render/terrainBatch'
import { createHeightField } from '../../src/world/heightfield'

const TILES = 3
const N = 15
const field = createHeightField(TILES * N + 1, 80)
for (let r = 0; r < field.size; r++) {
  for (let c = 0; c < field.size; c++) {
    field.data[r * field.size + c] = 60 * Math.sin(c * 0.31) * Math.cos(r * 0.23) + 9 * Math.sin(c * 1.7 + r * 2.3)
  }
}
const tiles = buildFarmTiles(field, TILES)

/** 一級的地面部分（不含裙邊）：每個三角形的重心與三條邊的中點，減掉 `field` 的高度 */
function gaps(level: TerrainLevel, step: number): number[] {
  const pos = level.geometry.getAttribute('position') as BufferAttribute, idx = level.geometry.getIndex()!
  const out: number[] = []
  for (let t = 0; t < (N / step) ** 2 * 6; t += 3) {
    const [a, b, c] = [0, 1, 2].map((q) => new Vector3().fromBufferAttribute(pos, idx.getX(t + q))) as [Vector3, Vector3, Vector3]
    for (const [u, v, w] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [1 / 3, 1 / 3, 1 / 3], [0.7, 0.2, 0.1], [0.2, 0.1, 0.7]] as const) {
      const p = a.clone().multiplyScalar(u).addScaledVector(b, v).addScaledVector(c, w)
      out.push(p.y - field.sample(p.x, p.z))
    }
  }
  return out
}

describe('農地的粗細網格', () => {
  it('粗的那幾級不高過原本的地面，也不低過標出來的誤差', () => {
    for (const levels of tiles) {
      expect(levels.map((l) => l.span)).toEqual(FARM_STEPS.map((s) => s * 80))
      levels.forEach((l, k) => {
        const g = gaps(l, FARM_STEPS[k]!)
        expect(Math.max(...g)).toBeLessThan(1e-3)
        expect(-Math.min(...g)).toBeLessThan(l.error + 1e-3)
        if (k > 0) expect(l.error).toBeGreaterThanOrEqual(levels[k - 1]!.error)
      })
    }
    expect(tiles[4]![3]!.error).toBeGreaterThan(20)
  })

  it('裙邊朝塊外，而且垂到鄰塊最低的那一級以下', () => {
    for (const [i, levels] of tiles.entries()) {
      levels.forEach((l, k) => {
        const m = N / FARM_STEPS[k]!, pos = l.geometry.getAttribute('position') as BufferAttribute, idx = l.geometry.getIndex()!
        const at = (t: number): Vector3 => new Vector3().fromBufferAttribute(pos, idx.getX(t))
        const mid = new Vector3((i % TILES - 1) * N * 80, 0, (Math.floor(i / TILES) - 1) * N * 80)
        expect(idx.count).toBe(m * m * 6 + 4 * m * 6)
        for (let t = m * m * 6; t < idx.count; t += 3) {
          const a = at(t), n = at(t + 1).sub(a).cross(at(t + 2).sub(a))
          expect(n.dot(a.clone().sub(mid).setY(0))).toBeGreaterThan(0)
        }
        for (let v = (m + 1) ** 2; v < pos.count; v++) {
          const x = pos.getX(v), z = pos.getZ(v)
          for (const [j, other] of tiles.entries()) {
            if (Math.abs(i % TILES - j % TILES) + Math.abs(Math.floor(i / TILES) - Math.floor(j / TILES)) !== 1) continue
            expect(pos.getY(v)).toBeLessThan(field.sample(x, z) - other[3]!.error)
          }
        }
      })
    }
  })

  it('全平的地不掛裙邊', () => {
    const flat = buildFarmTiles(createHeightField(31, 80), 2)
    expect(flat[0]![0]!.geometry.getIndex()!.count).toBe(15 * 15 * 6)
    expect(flat[0]!.map((l) => l.error)).toEqual([0, 0, 0, 0])
  })

  it('越遠越粗；視角拉近時變細；平地在近處也受邊長限制', () => {
    const levels = tiles[4]!, far = levels.map((_, k) => terrainLevel(levels, [0, 5e3, 1e4, 1e5][k]!, 1.732))
    expect(far[0]).toBe(0)
    expect(far[3]).toBe(3)
    expect([...far].sort()).toEqual(far)
    expect(terrainLevel(levels, 1e5, 1.732 * 40)).toBeLessThan(3)
    const flat = FARM_STEPS.map((s): TerrainLevel => ({ geometry: levels[0]!.geometry, error: 0, span: s * 80 }))
    expect([100, 800, 1500, 4000].map((d) => terrainLevel(flat, d, 1.732))).toEqual([0, 1, 2, 3])
  })
})
