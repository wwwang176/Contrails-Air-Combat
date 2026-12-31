import { describe, expect, it } from 'vitest'
import { createCloudBaker, LX, LY, LZ, NX, NY, NZ, SHAPES } from '../../src/render/cloudVolumeData'

describe('立體雲的資料', () => {
  const baker = createCloudBaker()

  it('每種雲形中間是雲、盒子邊上都是空的：碰到邊的話雲會被切平', () => {
    const { far } = baker.shapes()
    for (let k = 0; k < SHAPES; k++) {
      const at = (x: number, y: number, z: number): number => far[((k * NZ + z) * NY + y) * NX + x]!
      let most = 255, edge = 255, under = 255
      for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
        const v = at(x, y, z)
        most = Math.min(most, v)
        if (x === 0 || z === 0 || y === NY - 1 || x === NX - 1 || z === NZ - 1) edge = Math.min(edge, v)
        if (y === 0) under = Math.min(under, v)
      }
      expect(most).toBeLessThan(20)
      expect(edge).toBeGreaterThan(127)
      // 底下要多留細紋推出去的份
      expect(under).toBeGreaterThan(160)
    }
  })

  it('太陽在哪一邊，那一邊就亮', () => {
    const mean = (g: Uint8Array, right: boolean): number => {
      let sum = 0, n = 0
      for (let i = 0; i < LX * LY * LZ; i++) if ((i % LX >= LX / 2) === right) { sum += g[i * 2]!; n++ }
      return sum / n
    }
    const east = baker.light([0.98, 0.2, 0]), west = baker.light([-0.98, 0.2, 0])
    expect(mean(east, true)).toBeGreaterThan(mean(east, false) + 5)
    expect(mean(west, false)).toBeGreaterThan(mean(west, true) + 5)
  })
})
