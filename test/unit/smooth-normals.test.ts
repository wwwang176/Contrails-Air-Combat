import { describe, expect, it } from 'vitest'
import { BoxGeometry, BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { smoothNormals } from '../../src/render/geometry/smoothNormals'

/** 正 n 邊形截面的筒（沒有蓋），非索引、每面自己的法線 —— GLB 低模匯出的樣子 */
function prism(n: number): BufferGeometry {
  const p: number[] = []
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2
    const a1 = ((i + 1) / n) * Math.PI * 2
    const [x0, y0, x1, y1] = [Math.cos(a0), Math.sin(a0), Math.cos(a1), Math.sin(a1)]
    p.push(x0, y0, 0, x1, y1, 0, x1, y1, 1, x0, y0, 0, x1, y1, 1, x0, y0, 1)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
  g.computeVertexNormals()
  return g
}

const normalAt = (g: BufferGeometry, i: number): Vector3 => new Vector3().fromBufferAttribute(g.getAttribute('normal'), i)
const posAt = (g: BufferGeometry, i: number): Vector3 => new Vector3().fromBufferAttribute(g.getAttribute('position'), i)

describe('法線平滑', () => {
  // 面法線與角的徑向差 22.5°（cos 0.924）。四邊形切成兩個三角形，一個角在一側算到兩個、
  // 另一側一個，面積加權會偏向一側，所以不是剛好徑向
  const RADIAL = 0.98

  it('緩折（八邊形筒 45°）：共用的角取平均，接近徑向', () => {
    const g = smoothNormals(prism(8), 50)
    for (let i = 0; i < g.getAttribute('position').count; i++) {
      const p = posAt(g, i)
      const radial = new Vector3(p.x, p.y, 0).normalize()
      expect(normalAt(g, i).dot(radial)).toBeGreaterThan(RADIAL)
    }
  })

  it('折角大於門檻（方塊 90°）：保留硬邊，法線就是面法線', () => {
    const box = new BoxGeometry(1, 1, 1).toNonIndexed()
    const before = box.getAttribute('normal').array.slice()
    const g = smoothNormals(box, 50)
    const after = g.getAttribute('normal').array
    for (let i = 0; i < before.length; i++) expect(after[i]).toBeCloseTo(before[i]!, 5)
  })

  it('門檻以下才平滑：同一個八邊形筒、門檻 30° 不動', () => {
    const src = prism(8)
    const g = smoothNormals(src, 30)
    const a = src.getAttribute('normal').array
    const b = g.getAttribute('normal').array
    for (let i = 0; i < a.length; i++) expect(b[i]).toBeCloseTo(a[i]!, 5)
  })

  it('有過渡帶時，稜的夾角在門檻上下飄一點，法線只跟著變一點', () => {
    // 兩面相接，折 d 度；回傳平放那一面的角的法線歪了幾度
    const tilt = (d: number, fade: number): number => {
      const t = (d * Math.PI) / 180
      const g0 = new BufferGeometry()
      g0.setAttribute('position', new BufferAttribute(new Float32Array([
        0, 0, 0, 1, 0, 0, 0, 0, -1, 1, 0, 0, 0, 0, 0, 0, -Math.sin(t), Math.cos(t),
      ]), 3))
      g0.computeVertexNormals()
      return (normalAt(smoothNormals(g0, 50, fade), 0).angleTo(new Vector3(0, 1, 0)) * 180) / Math.PI
    }
    expect(tilt(49, 0) - tilt(51, 0)).toBeGreaterThan(20)
    expect(Math.abs(tilt(49, 15) - tilt(51, 15))).toBeLessThan(3)
    expect(tilt(20, 15)).toBeCloseTo(10, 3)
    expect(tilt(80, 15)).toBeCloseTo(0, 3)
  })

  it('依面積加權：大面旁邊的細長三角形不會把角拉歪', () => {
    // 兩個面在 (0,0,0)-(1,0,0) 這條邊相接，折 20°：大面 10 m 寬、細面 1 cm 寬
    const t = (20 * Math.PI) / 180
    const big = [0, 0, 0, 1, 0, 0, 0, 0, -10]
    const sliver = [1, 0, 0, 0, 0, 0, 0, 0.01 * Math.sin(t), 0.01 * Math.cos(t)]
    const g0 = new BufferGeometry()
    g0.setAttribute('position', new BufferAttribute(new Float32Array([...big, ...sliver]), 3))
    g0.computeVertexNormals()
    const g = smoothNormals(g0, 50)
    // 原點那一角（大面的第 0 個頂點）幾乎就是大面的法線 (0,1,0)
    expect(normalAt(g, 0).dot(new Vector3(0, 1, 0))).toBeGreaterThan(0.9999)
  })

  it('繞向反的面照檔案的法線算朝向，不會被排除在平均之外', () => {
    const g0 = prism(8)
    const pos = g0.getAttribute('position')
    // 第一個三角形的後兩個角對調：繞向反了，法線屬性仍是朝外的
    for (const k of [0, 1, 2]) {
      const x = pos.getComponent(1, k)
      pos.setComponent(1, k, pos.getComponent(2, k))
      pos.setComponent(2, k, x)
    }
    const n = g0.getAttribute('normal')
    for (const k of [0, 1, 2]) {
      const x = n.getComponent(1, k)
      n.setComponent(1, k, n.getComponent(2, k))
      n.setComponent(2, k, x)
    }
    const g = smoothNormals(g0, 50)
    for (let i = 0; i < 3; i++) {
      const p = posAt(g, i)
      expect(normalAt(g, i).dot(new Vector3(p.x, p.y, 0).normalize())).toBeGreaterThan(RADIAL)
    }
  })

  it('零面積的面：法線是有限值（著色器裡正規化成 NaN 的話光暈會把整個畫面抹黑）', () => {
    const g0 = new BufferGeometry()
    g0.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]), 3))
    const g = smoothNormals(g0, 50)
    for (const v of g.getAttribute('normal').array) expect(Number.isFinite(v)).toBe(true)
    expect(normalAt(g, 0).length()).toBeCloseTo(1, 5)
  })

  it('有索引的輸入回傳有索引的幾何；其他屬性（UV）照留', () => {
    const box = new BoxGeometry(1, 1, 1)
    const g = smoothNormals(box, 50)
    expect(g.index).not.toBeNull()
    expect(g.getAttribute('uv')).toBeDefined()
    expect(g.getAttribute('position').count).toBe(box.getAttribute('position').count)
  })
})
