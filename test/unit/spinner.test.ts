import { beforeAll, describe, expect, it } from 'vitest'
import { BufferAttribute, BufferGeometry, type Mesh, type MeshStandardMaterial } from 'three'
import { applySpinnerUv, spinnerLevel, spinnerRate, spiralAt, SPINNER_TRAIL } from '../../src/render/geometry/spinner'
import { BF109K4_MODEL } from '../../src/render/geometry/bf109k4.model'
import { buildAircraft } from '../../src/render/geometry/buildAircraft'
import { BF109K4 } from '../../src/specs/bf109k4'
import { FW190 } from '../../src/specs/fw190'
import { PROP_BLUR_SPIN, advancePropBlur } from '../../src/render/propBlur'
import { loadGlbTemplatesForNode } from '../fixtures/glb'

const paint = BF109K4_MODEL.spinner!

describe('整流罩的螺旋貼圖', () => {
  it('整圈接得起來：角度 0 與 1 同一個顏色', () => {
    for (let s = 0; s < 0.48; s += 0.01) expect(spiralAt(paint, 0, s)).toBeCloseTo(spiralAt(paint, 1, s), 9)
  })

  it('跨過接縫的三角形不會把整張圖倒著擠進去；軸心的點取另外兩點中間', () => {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, -0.1, 0.2, 1, 0.1, 0.2]), 3))
    applySpinnerUv(geo, paint, paint.tip)
    const uv = geo.getAttribute('uv')
    const u = [uv.getX(0), uv.getX(1), uv.getX(2)]
    expect(Math.max(...u) - Math.min(...u)).toBeLessThan(0.1)
    expect(u[0]).toBeCloseTo((u[1]! + u[2]!) / 2, 5)
    expect(uv.getY(0)).toBeCloseTo(0, 5)
  })

  it('停著用清楚的那張；轉起來一定有拖影，油門越大尾巴越長', () => {
    expect(spinnerLevel(false, 1)).toBe(0)
    expect(spinnerLevel(true, 0)).toBe(1)
    expect(spinnerLevel(true, 1)).toBe(SPINNER_TRAIL.length - 1)
    for (let t = 0; t < 1; t += 0.1) expect(spinnerLevel(true, t + 0.1)).toBeGreaterThanOrEqual(spinnerLevel(true, t))
  })
})

describe('整流罩跟著螺旋槳轉', () => {
  beforeAll(async () => { await loadGlbTemplatesForNode() })

  for (const spec of [BF109K4, FW190]) {
    it(`${spec.name}：殘影時槳葉藏起來、整流罩還在，貼圖換成有拖影的；槳葉數不受影響`, () => {
      const m = buildAircraft(spec)
      const all: Mesh[] = []
      m.group.traverse((o) => { if ((o as Mesh).isMesh) all.push(o as Mesh) })
      const cone = all.find((o) => o.userData['spinner'] === true)!
      const disc = all.find((o) => o.geometry.type === 'CircleGeometry')!
      m.setPropSpin(1, false)
      const sharp = cone.material
      m.setPropSpin(1, true, 1)
      expect(cone.visible).toBe(true)
      expect(cone.material).not.toBe(sharp)
      // 60 fps 走一幀：照自己的轉速往前，而且不到三分之一圈（再多就看不出往哪邊轉）
      const before = cone.rotation.z
      advancePropBlur(1 / 60)
      m.setPropSpin(1, true, 1)
      const moved = (cone.rotation.z - before + Math.PI * 2) % (Math.PI * 2)
      expect(moved).toBeCloseTo(spinnerRate(1) / 60, 6)
      expect(moved).toBeLessThan((Math.PI * 2) / 3)
      expect((disc.material as MeshStandardMaterial).userData['propBlades']).toBe(3)
      m.dispose()
      PROP_BLUR_SPIN.clock = 0
    })
  }
})
