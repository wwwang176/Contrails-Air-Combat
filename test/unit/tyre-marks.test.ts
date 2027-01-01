import { BoxGeometry, type BufferGeometry, type Mesh, PerspectiveCamera, type Scene, type Vector4, type WebGLRenderer } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildTyreMarks, type Traffic, type TyreMarks } from '../../src/render/tyreMarks'

const FRAME = { pivot: { x: 1000, z: -2000 }, heading: 0, halfX: 600, halfZ: 600 }
const RAIL = { x0: 40, z0: -400, x1: 60, z1: 400 }
const TRAFFIC: Traffic = { x: [-520, 540], z: [520, -540], busy: { x: [-520], z: [520] }, apron: 30, avoid: [RAIL] }
/** 空地中間一棟 60 × 60 m 的房子，局部座標中心 (−60, −50) */
const HOUSE = { x: -60, z: -50, half: 30 }

describe('廠區地上的胎痕', () => {
  let marks: TyreMarks, inside: [number, number][]
  const meshes = (m: TyreMarks): Mesh<BufferGeometry>[] => m.view.children as Mesh<BufferGeometry>[]
  beforeAll(() => {
    const house = new BoxGeometry(60, 8, 60).translate(FRAME.pivot.x + HOUSE.x, 4, FRAME.pivot.z + HOUSE.z)
    marks = buildTyreMarks(TRAFFIC, FRAME, house)
    // 看得見的每一小段的中點，局部座標
    const at = marks.worn.getAttribute('position'), color = marks.worn.getAttribute('color'), index = marks.worn.index!
    inside = []
    for (let i = 0; i < index.count; i += 6) {
      const a = index.getX(i), b = index.getX(i + 1)
      if (Math.max(color.getW(a), color.getW(b)) === 0) continue
      inside.push([(at.getX(a) + at.getX(b + 1)) / 2 - FRAME.pivot.x, (at.getZ(a) + at.getZ(b + 1)) / 2 - FRAME.pivot.z])
    }
  })

  it('不穿過房子', () => {
    const through = inside.filter(([x, z]) => Math.abs(x - HOUSE.x) < HOUSE.half - 4 && Math.abs(z - HOUSE.z) < HOUSE.half - 4)
    expect(through).toEqual([])
  })

  it('不開進鐵路那種不准進的範圍', () => {
    const on = inside.filter(([x, z]) => x > RAIL.x0 + 4 && x < RAIL.x1 - 4 && z > RAIL.z0 + 4 && z < RAIL.z1 - 4)
    expect(on).toEqual([])
  })

  // 中間離巷道四百多公尺，從巷道轉進來的車開不到那麼深
  it('離巷道遠的空地也有', () => {
    for (const [x, z] of [[0, 60], [100, -30], [-60, 40], [-130, -50]] as const) {
      expect(inside.filter(([a, b]) => Math.hypot(a - x, b - z) < 40).length, `(${x}, ${z})`).toBeGreaterThan(5)
    }
  })

  it('切塊之後一個三角形都不少，而且每一塊的外接球包得住自己的頂點', () => {
    let total = 0
    expect(Array.from(marks.worn.getAttribute('position').array).every(Number.isFinite)).toBe(true)
    for (const { geometry } of meshes(marks)) {
      const index = geometry.index!, at = geometry.getAttribute('position'), ball = geometry.boundingSphere!
      total += index.count
      for (let i = 0; i < index.count; i++) {
        const v = index.getX(i)
        if (Math.hypot(at.getX(v) - ball.center.x, at.getZ(v) - ball.center.z) > ball.radius) throw new Error('頂點在外接球外面')
      }
    }
    expect(meshes(marks).length).toBeGreaterThan(1)
    expect(total).toBe(marks.worn.index!.count * 2)
  })

  it('近的整塊照畫，遠到看不見線的不送三角形', () => {
    const renderer = { getCurrentViewport: (v: Vector4) => v.set(0, 0, 1920, 1080) } as unknown as WebGLRenderer
    const camera = new PerspectiveCamera(55, 16 / 9, 1, 20000), m = meshes(marks)[0]!
    const sent = (height: number): number => {
      camera.position.copy(m.geometry.boundingSphere!.center).setY(height)
      camera.updateMatrixWorld()
      m.onBeforeRender(renderer, null as unknown as Scene, camera, m.geometry, m.material as never, null as never)
      return m.geometry.drawRange.count
    }
    expect(sent(6000)).toBe(0)
    expect(sent(300)).toBe(m.geometry.index!.count)
  })

  it('比煙先畫', () => {
    for (const m of meshes(marks)) expect(m.renderOrder).toBeLessThan(0)
  })
})
