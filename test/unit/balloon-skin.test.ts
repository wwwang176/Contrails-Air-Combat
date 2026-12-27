import { describe, expect, it } from 'vitest'
import { Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three'
import { smoothSkin } from '../../src/render/balloons'

/** 沒帶法線的 GLB：載入器給的是沒有 normal 的幾何與 flatShading 的材質 */
function part(name: string): Mesh<SphereGeometry, MeshStandardMaterial> {
  const g = new SphereGeometry(5, 16, 12)
  g.deleteAttribute('normal')
  const m = new MeshStandardMaterial({ flatShading: true })
  m.name = name
  return new Mesh(g, m)
}

describe('氣球外皮的平滑', () => {
  it('外皮改用平滑法線、關掉一面一色；吊索不動', () => {
    const root = new Group(), skin = part('BLN_Skin'), wire = part('BLN_Wire')
    root.add(skin, wire)
    smoothSkin(root)
    expect(skin.material.flatShading).toBe(false)
    expect(wire.material.flatShading).toBe(true)
    // 球面上平滑的法線就是半徑方向
    const p = skin.geometry.getAttribute('position'), n = skin.geometry.getAttribute('normal')
    for (let i = 0; i < p.count; i++) {
      const dot = (p.getX(i) * n.getX(i) + p.getY(i) * n.getY(i) + p.getZ(i) * n.getZ(i)) / 5
      expect(dot).toBeGreaterThan(0.98)
    }
  })
})
