import { BoxGeometry, CylinderGeometry, Quaternion, Vector3, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { describe, expect, it } from 'vitest'
import { markStructures, STRUCTURE } from '../../src/render/structureDetail'
import { createContactShade, footprint, FOOTPRINT_STRIDE } from '../../src/render/contactShade'
import { floraSplats } from '../../src/render/buildingBake'
import { FloraKind, pushFlora, type FloraSource } from '../../src/core/floraBuffer'

const box = (w: number, h: number, d: number, x: number, y: number, yaw = 0): BufferGeometry =>
  new BoxGeometry(w, h, d).toNonIndexed().rotateY(yaw).translate(x, y + h / 2, 0)

describe('建築表面的標記', () => {
  it('一件一件分開認：廠房、儲槽、管線、屋頂板各是各的，轉了角度也一樣', () => {
    const parts = [box(40, 8, 20, 0, 0, 0.35), new CylinderGeometry(4, 4, 12, 10).toNonIndexed().translate(60, 6, 0),
      box(60, 0.6, 0.6, 120, 6, 0.35), box(30, 0.6, 15, 200, 9, 0.35)]
    const n = parts.map((p) => p.getAttribute('position').count)
    const g = mergeGeometries(parts)
    markStructures(g)
    const k = g.getAttribute('surfKind')
    const want = [STRUCTURE.hall, STRUCTURE.tank, STRUCTURE.pipe, STRUCTURE.roof]
    let at = 0
    n.forEach((c, i) => { for (let v = 0; v < c; v++) expect(k.getX(at + v), `${i}`).toBe(want[i]); at += c })
  })

  it('牆上的位置是公尺：高度從 0 到牆高、寬度左右對稱', () => {
    const g = box(40, 8, 20, 5, 3, 0.35)
    markStructures(g)
    const a = g.getAttribute('surfAt'), k = g.getAttribute('surfKind')
    let lo = 9e9, hi = -9e9, left = 9e9, right = -9e9
    for (let i = 0; i < a.count; i++) {
      if (k.getZ(i) === 1) continue
      lo = Math.min(lo, a.getY(i) / 32); hi = Math.max(hi, a.getY(i) / 32)
      left = Math.min(left, a.getX(i) / 32); right = Math.max(right, a.getX(i) / 32)
    }
    expect([lo, hi, left, right].map((v) => Math.round(v * 10) / 10)).toEqual([0, 8, -20, 20])
  })

  it('只有落在地上的那幾件有暗影，大小與方向跟著它', () => {
    const g = mergeGeometries([box(12, 4, 6, 0, 0, 0.35), box(12, 4, 6, 40, 9)])
    const m = markStructures(g)
    expect(m.length).toBe(FOOTPRINT_STRIDE)
    expect(m[8]! + m[9]!).toBeCloseTo(9, 1)
    const long = new Vector3(m[8]! > m[9]! ? 1 : 0, 0, m[8]! > m[9]! ? 0 : 1).applyQuaternion(new Quaternion(m[4], m[5], m[6], m[7]))
    expect(Math.abs(long.dot(new Vector3(Math.cos(0.35), 0, -Math.sin(0.35))))).toBeCloseTo(1, 3)
  })
})

describe('腳下的暗影', () => {
  it('斜坡上的跟著地面傾斜', () => {
    const out: number[] = []
    footprint(out, { x: 0, y: 0, z: 0, yaw: 0.6, halfX: 2, halfZ: 4, height: 2 }, (x) => x * 0.2)
    const up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion(out[4], out[5], out[6], out[7]))
    expect(up.x / up.y).toBeCloseTo(-0.2, 3)
  })

  it('藏起來的收掉，再出現時恢復', () => {
    const out: number[] = []
    footprint(out, { x: 0, y: 0, z: 0, yaw: 0, halfX: 2, halfZ: 4, height: 2 })
    const s = createContactShade(out, true)
    const w = (): number => s.mesh.geometry.getAttribute('span').getW(0)
    const was = w()
    s.place(0, new Vector3(1, 2, 3), new Quaternion(), false)
    expect(w()).toBe(0)
    s.place(0, new Vector3(1, 2, 3), new Quaternion(), true)
    expect(w()).toBe(was)
    s.dispose()
  })
})

describe('房子腳下的暗影', () => {
  const at = (kind: FloraKind): FloraSource => (x0, z0, x1, z1, h, out) => {
    if (x0 <= 10 && 10 < x1 && z0 <= 20 && 20 < z1) pushFlora(out, 10, h(10, 20), 20, 0.4, 1, 0.5, kind)
  }
  const marks = (kind: FloraKind, snow: boolean): number[] => {
    const out: number[] = []
    floraSplats([at(kind)], -2000, -2000, 2000, 2000, 'winterSteppe', { out, reach: 2000, heightAt: () => 7, snow }).dispose()
    return out
  }

  it('一棟一片，站在房子的位置與地面高度；雪地上比較深', () => {
    const m = marks(FloraKind.House, false)
    expect(m.length).toBe(FOOTPRINT_STRIDE)
    expect(m.slice(0, 3)).toEqual([10, 7, 20])
    expect(marks(FloraKind.House, true)[11]).toBeGreaterThan(m[11]!)
  })

  it('樹只有雪地才有', () => {
    expect(marks(FloraKind.BroadTree, false)).toHaveLength(0)
    expect(marks(FloraKind.BroadTree, true)).toHaveLength(FOOTPRINT_STRIDE)
  })
})
