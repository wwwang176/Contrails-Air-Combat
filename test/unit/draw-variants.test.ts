import { describe, expect, it } from 'vitest'
import { InstancedMesh, MeshBasicMaterial } from 'three'
import { variantMeshes } from '../../src/render/drawVariants'

describe('同一份材質的每種畫法', () => {
  it('一般、成批、成批帶顏色各一個，都用那一份材質', () => {
    const material = new MeshBasicMaterial()
    const [plain, batch, tinted] = variantMeshes(material, ['plain', 'instanced', 'instancedColor'])
    expect(plain).not.toBeInstanceOf(InstancedMesh)
    expect((batch as InstancedMesh).instanceColor).toBeNull()
    expect((tinted as InstancedMesh).instanceColor).not.toBeNull()
    for (const m of [plain, batch, tinted]) expect(m!.material).toBe(material)
  })
})
