import { describe, expect, it } from 'vitest'
import { BatchedMesh, BufferAttribute, BufferGeometry, Color, MeshStandardMaterial } from 'three'
import '../../src/render/terrainBatch'

describe('批次網格與 three 的著色器比對', () => {
  it('沒有逐件上色的批次 colorTexture 是 null，上過色的不是 —— undefined 會讓 three 每一幀都重查', () => {
    const batch = new BatchedMesh(2, 3, 3, new MeshStandardMaterial()) as BatchedMesh & { colorTexture: unknown }
    expect(batch.colorTexture).toBeNull()
    batch.addInstance(batch.addGeometry(triangle()))
    batch.setColorAt(0, new Color(1, 0, 0))
    expect(batch.colorTexture).not.toBeNull()
    expect(batch.colorTexture).toBeDefined()
  })
})

function triangle(): BufferGeometry {
  return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(9), 3)).setIndex([0, 1, 2])
}
