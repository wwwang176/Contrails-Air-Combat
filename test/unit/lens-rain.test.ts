import { describe, expect, it } from 'vitest'
import { lensFlow, lensWetness } from '../../src/render/lensRain'

type Wind = { x: number; y: number; z: number }
const TAN = Math.tan(30 * Math.PI / 180)
const flow = (w: Wind, x: number, y: number) => {
  const out = { x: 0, y: 0 }
  lensFlow(w, TAN, x, y, out)
  return out
}
/** 鏡頭往右轉這麼多度、飛機往前飛 130 m/s 時，鏡頭座標的風 */
const turned = (deg: number): Wind => {
  const a = deg * Math.PI / 180
  return { x: 130 * Math.sin(a), y: 0, z: 130 * Math.cos(a) }
}

describe('鏡頭上的水往哪裡流', () => {
  it('風迎面吹來：從中央往四周散', () => {
    const w = turned(0)
    expect(flow(w, 0.8, 0).x).toBeGreaterThan(0.5)
    expect(flow(w, -0.8, 0).x).toBeLessThan(-0.5)
    expect(flow(w, 0, 0.8).y).toBeGreaterThan(0.5)
    expect(flow(w, 0, -0.8).y).toBeLessThan(-0.5)
  })
  it('轉到側面：整片往同一邊', () => {
    for (const x of [-0.8, 0, 0.8]) expect(flow(turned(90), x, 0).x).toBeGreaterThan(0.5)
  })
  it('背風：只往下滑', () => {
    const f = flow(turned(180), 0.8, 0.8)
    expect(f.x).toBeCloseTo(0)
    expect(f.y).toBeLessThan(0)
  })
})

describe('飛機前進的方向沒有水', () => {
  it('轉頭時跟著那個方向在畫面上移走，水也從那一點散開', () => {
    for (const deg of [0, 20, 35]) {
      const x = -Math.tan(deg * Math.PI / 180) / TAN
      expect(lensWetness(turned(deg), TAN, x, 0)).toBeCloseTo(0)
      expect(Math.abs(flow(turned(deg), x, 0).x)).toBeLessThan(1e-6)
    }
  })
  it('離它越遠越多', () => {
    const w = turned(0)
    expect(lensWetness(w, TAN, 0.4, 0)).toBeLessThan(lensWetness(w, TAN, 0.9, 0))
    expect(lensWetness(w, TAN, 1.7, 0)).toBeCloseTo(1)
    expect(lensWetness(turned(90), TAN, 0, 0)).toBeCloseTo(1)
  })
})
