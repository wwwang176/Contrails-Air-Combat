import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { MOTION_BLUR, drawsVelocity, isCameraCut, tileSize, velocityScale } from '../../src/render/motionBlur'

describe('動態模糊的格子與倍率', () => {
  it('格子邊長是畫面高的 1/40，再小也有 4 像素', () => {
    expect(tileSize(900)).toBe(23)
    expect(tileSize(1800)).toBe(45)
    expect(tileSize(40)).toBe(4)
  })

  it('拖影是快門那麼多秒的移動：幀率加倍，一幀只走一半，倍率加倍', () => {
    const s = MOTION_BLUR.shutter
    expect(velocityScale(s)).toBeCloseTo(1)
    expect(velocityScale(s / 2)).toBeCloseTo(2)
    expect(velocityScale(s * 2)).toBeCloseTo(0.5)
    expect(velocityScale(0)).toBe(0)
  })
})

describe('換鏡頭的判斷', () => {
  const q0 = new Quaternion()
  const p0 = new Vector3()

  it('一幀之內移動或轉向超過門檻才算換鏡頭', () => {
    const near = new Vector3(0, 0, MOTION_BLUR.cutMetres - 1)
    const far = new Vector3(0, 0, MOTION_BLUR.cutMetres + 1)
    expect(isCameraCut(p0, near, q0, q0)).toBe(false)
    expect(isCameraCut(p0, far, q0, q0)).toBe(true)
    const turn = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (deg * Math.PI) / 180)
    expect(isCameraCut(p0, p0, q0, turn(MOTION_BLUR.cutDegrees - 1))).toBe(false)
    expect(isCameraCut(p0, p0, q0, turn(MOTION_BLUR.cutDegrees + 1))).toBe(true)
  })
})

describe('速度趟畫哪些零件', () => {
  const solid = { visible: true, transparent: false, colorWrite: true, opacity: 1 }

  it('只畫看得到的不透明零件', () => {
    expect(drawsVelocity(solid)).toBe(true)
    expect(drawsVelocity({ ...solid, transparent: true })).toBe(false)
    expect(drawsVelocity({ ...solid, colorWrite: false })).toBe(false)
    expect(drawsVelocity({ ...solid, opacity: 0.5 })).toBe(false)
    expect(drawsVelocity({ ...solid, visible: false })).toBe(false)
  })

  it('多材質的零件：有一個看得到的不透明材質就畫', () => {
    expect(drawsVelocity([{ ...solid, transparent: true }, solid])).toBe(true)
    expect(drawsVelocity([{ ...solid, transparent: true }, { ...solid, colorWrite: false }])).toBe(false)
  })
})
