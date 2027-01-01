import { describe, expect, it, vi } from 'vitest'
import { createBlastLightUniforms } from '../../src/render/blastLights'
import { createFlatBlasts } from '../../src/render/flatBlasts'

const image = {} as HTMLImageElement
function make(fetchImage: (url: string) => Promise<HTMLImageElement>) {
  const initTexture = vi.fn()
  return { initTexture, flat: createFlatBlasts({ initTexture }, createBlastLightUniforms(), fetchImage) }
}

describe('平面版爆炸的圖', () => {
  it('建立時不下載，要用才下載；同時要兩次只抓一份', async () => {
    const fetchImage = vi.fn(async () => image), { flat, initTexture } = make(fetchImage)
    expect(fetchImage).not.toHaveBeenCalled()
    expect(flat.ready).toBe(false)
    const seen: string[] = []
    expect(await Promise.all([flat.load(), flat.load((d, t) => seen.push(`${d}/${t}`))])).toEqual([true, true])
    expect(await flat.load()).toBe(true)
    expect(fetchImage).toHaveBeenCalledTimes(4)
    expect(initTexture).toHaveBeenCalledTimes(4)
    expect(seen).toEqual(['1/4', '2/4', '3/4', '4/4'])
  })

  it('有一張失敗就不算備好，下一次重新下載', async () => {
    let broken = true
    const { flat, initTexture } = make(async (url) => {
      if (broken && url.includes('dirt-burst-b')) throw new Error('斷線')
      return image
    })
    expect(await flat.load()).toBe(false)
    expect(flat.ready).toBe(false)
    expect(initTexture).not.toHaveBeenCalled()
    broken = false
    expect(await flat.load()).toBe(true)
  })
})
