import { describe, expect, it } from 'vitest'
import { Data3DTexture } from 'three'
import { createLongTrail } from '../../src/render/longTrail'

describe('長煙的分配', () => {
  it('不搶還在冒的；有人停了就讓出來', () => {
    const trails = createLongTrail(new Data3DTexture(new Uint8Array(4), 1, 1, 1))
    const used: number[] = []
    for (let t = trails.start(); t >= 0; t = trails.start()) used.push(t)
    expect(new Set(used).size).toBe(used.length)
    expect(used.length).toBeGreaterThan(0)
    trails.advance(-1, 0, 0, 0, 1)
    trails.stop(-1)
    trails.stop(used[3]!)
    expect(trails.start()).toBe(used[3])
    expect(trails.start()).toBe(-1)
  })

  it('先挑散完的，不挑剛停、還看得到的', () => {
    const trails = createLongTrail(new Data3DTexture(new Uint8Array(4), 1, 1, 1))
    const a = trails.start()
    for (let i = 0; i < 10; i++) { trails.advance(a, i * 5, 0, 0, 1); trails.step(0.1) }
    trails.stop(a)
    for (let t = trails.start(), last = -1; t !== a; last = t, t = trails.start()) expect(t).not.toBe(last)
    expect(trails.start()).toBe(-1)
  })
})
