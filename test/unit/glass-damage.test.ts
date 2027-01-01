import { describe, expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry, Color, Texture, Vector3 } from 'three'
import { GlassHits } from '../../src/render/bulletHoles'
import { createGlassDamage, type GlassDamage } from '../../src/render/cockpit/glassDamage'

const EYE = [0, 0, 1] as const
/** 一片 0.8 m 見方、朝前的玻璃，正中間（x = 0.2）豎著一根窗框 */
function pane(): BufferGeometry {
  const n = 65, pos: number[] = [], nor: number[] = [], rim: number[] = [], index: number[] = []
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i / (n - 1) - 0.5) * 0.8, y = (j / (n - 1) - 0.5) * 0.8
    pos.push(x, y, 0); nor.push(0, 0, -1); rim.push(Math.max(0, Math.abs(x - 0.2) - 0.013), 0, 0)
    if (i < n - 1 && j < n - 1) { const a = j * n + i; index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1) }
  }
  const g = new BufferGeometry()
  for (const [name, list] of [['position', pos], ['normal', nor], ['rim', rim]] as const) g.setAttribute(name, new BufferAttribute(new Float32Array(list), 3))
  return g.setIndex(index)
}
function setup(armored: boolean): { glass: BufferGeometry; damage: GlassDamage; gone: () => number } {
  const glass = pane()
  const light = { uSun: { value: new Vector3(0, 1, 0) }, uSunLight: { value: new Color() }, uSkyLight: { value: new Color() }, uSunGain: { value: 1 } }
  const damage = createGlassDamage(glass, EYE, armored, light, new Texture())
  return {
    glass, damage,
    gone() { const a = glass.index!.array; let k = 0; for (let i = 0; i < a.length; i += 3) if (a[i] === a[i + 1]) k++; return k },
  }
}
function shot(...list: [x: number, y: number, z: number, caliber: number][]): GlassHits {
  const h = new GlassHits()
  for (const s of list) h.add(...s)
  return h
}

describe('座艙玻璃中彈', () => {
  it('有機玻璃會穿：破口裡的玻璃拿掉；換一架就補回來', () => {
    const { damage, gone } = setup(false)
    damage.show(shot([0, 0, 0, 20]))
    expect(damage.count).toBe(1)
    expect(gone()).toBeGreaterThan(20)
    damage.show(null)
    expect(damage.count).toBe(0)
    expect(gone()).toBe(0)
  })

  it('正前方的防彈玻璃不穿', () => {
    const { damage, gone } = setup(true)
    damage.show(shot([0, 0, 0, 20]))
    expect(damage.count).toBe(1)
    expect(gone()).toBe(0)
  })

  it('裂痕不跨過窗框', () => {
    const { damage, glass } = setup(false)
    damage.show(shot([0.12, 0, 0, 30]))
    const p = (damage.object.children.at(-1) as unknown as { geometry: BufferGeometry }).geometry.getAttribute('position')
    let most = -1
    for (let i = 0; i < p.count; i++) most = Math.max(most, p.getX(i))
    expect(most).toBeLessThan(0.23)
    expect(glass.index).not.toBeNull()
  })

  it('同一架後來再中的接著加；離座艙玻璃太遠的不算', () => {
    const { damage } = setup(false), h = shot([0, 0, 0, 12.7], [0, 0, 1, 12.7])
    damage.show(h)
    damage.show(h)
    expect(damage.count).toBe(1)
    h.add(-0.25, 0.2, 0, 12.7)
    damage.show(h)
    damage.show(h)
    expect(damage.count).toBe(2)
  })
})
