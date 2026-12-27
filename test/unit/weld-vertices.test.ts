import { BufferAttribute, BufferGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { fullness } from '../../src/render/geometry/ground/skin'
import { weldVertices } from '../../src/render/geometry/weld'

/** 兩個三角形拼成的正方形，加一個 `tag`：兩面不同的話，共用邊上的頂點不能併 */
function quad(tags: readonly [number, number]): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]), 3))
  g.setAttribute('tag', new BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 1].map((k) => tags[k]!)), 1))
  return g
}

describe('併頂點', () => {
  it('完全相同的併成一個，照索引展開後每個屬性與原來逐位元相同', () => {
    for (const [tags, left] of [[[7, 7], 4], [[7, 8], 6]] as const) {
      const g = quad(tags), out = weldVertices(g)
      expect(out.getAttribute('position').count).toBe(left)
      const back = out.toNonIndexed()
      for (const name of ['position', 'tag']) expect([...back.getAttribute(name).array]).toEqual([...g.getAttribute(name).array])
    }
  })
})

describe('佔住的空間', () => {
  it('封閉的盒子裡面算實心、外面是空的，近處那一份是三乘三乘三格的平均', () => {
    // 盒子的外殼佔第 3…6 格，裡面空心
    const lo = 3.5, hi = 6.5, soup: number[] = []
    for (let axis = 0; axis < 3; axis++) for (const w of [lo, hi]) {
      const at = (u: number, v: number): number[] => { const p = [0, 0, 0]; p[axis] = w; p[(axis + 1) % 3] = u; p[(axis + 2) % 3] = v; return p }
      soup.push(...at(lo, lo), ...at(hi, lo), ...at(hi, hi), ...at(lo, lo), ...at(hi, hi), ...at(lo, hi))
    }
    const n = [11, 10, 12] as const
    const [near] = fullness([soup], [0, 0, 0], n, 1, [1, 1], -Infinity)
    const solid = (x: number, y: number, z: number): number => [x, y, z].every((v) => v >= 3 && v <= 6) ? 1 : 0
    for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) {
      let sum = 0
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) sum += solid(x + a, y + b, z + c)
      expect(near[(z * n[1] + y) * n[0] + x], `${x},${y},${z}`).toBeCloseTo(sum / 27, 5)
    }
  })
})
