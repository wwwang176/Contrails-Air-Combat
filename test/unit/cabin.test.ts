import { describe, expect, it, vi } from 'vitest'
import { CABIN, createCabin } from '../../src/audio/cabin'
import { dbToGain } from '../../src/audio/curves'

function context() {
  const params: { set: ReturnType<typeof vi.fn> }[] = []
  const param = () => {
    const p = { value: 0, set: vi.fn(), cancelScheduledValues() {}, setValueAtTime() {},
      setTargetAtTime(v: number, at: number, tau: number) { p.set(v, at, tau) } }
    params.push(p)
    return p
  }
  const node = () => ({ connect: (to: unknown) => to, disconnect() {} })
  const ctx = {
    currentTime: 3, sampleRate: 48000,
    createGain: () => ({ ...node(), gain: param() }),
    createIIRFilter: node,
    createBiquadFilter: () => ({ ...node(), frequency: param(), gain: param() }),
  }
  return { ctx: ctx as unknown as BaseAudioContext, sent: () => params.flatMap(p => p.set.mock.calls) }
}

const GROUPS = Object.keys(CABIN).length

describe('座艙隔音', () => {
  it('沒坐進去時不排任何變化；坐進去漸變一次，離開時全部回到原音', () => {
    const f = context(), cabin = createCabin(f.ctx, f.ctx.createGain())
    cabin.setInside(false)
    expect(f.sent()).toHaveLength(0)
    cabin.setInside(true)
    const inside = f.sent()
    expect(inside).toHaveLength(GROUPS * 4)
    for (const c of inside) expect(c[2]).toBeGreaterThan(0)
    expect(inside.map(c => c[0])).toContain(dbToGain(CABIN.outside.floorDb))
    cabin.setInside(true)
    expect(f.sent()).toHaveLength(GROUPS * 4)
    cabin.setInside(false)
    expect(f.sent()).toHaveLength(GROUPS * 8)
    // 每個參數排過兩次（進、出），單數位是離開的那次；每組依建立順序是整體、原音、低通、低音
    const leave = f.sent().map(c => c[0] as number).filter((_, i) => i % 2 === 1)
    for (let g = 0; g < GROUPS; g++) expect(leave.slice(g * 4, g * 4 + 4)).toEqual([1, 1, 0, 0])
  })

  it('不隔的那一組直接接輸出', () => {
    const f = context(), out = f.ctx.createGain()
    expect(createCabin(f.ctx, out).input.direct).toBe(out)
  })
})
