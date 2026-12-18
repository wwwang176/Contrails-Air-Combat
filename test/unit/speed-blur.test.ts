import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Vector2, Vector3, Vector4 } from 'three'
import {
  SPEED_BLUR, createSpeedBlur, motionCenter, ownMask, speedBlurAmount,
} from '../../src/render/speedBlur'

function camera(): PerspectiveCamera {
  const c = new PerspectiveCamera(60, 16 / 9, 1, 10000)
  c.position.set(0, 100, 0)
  c.lookAt(0, 100, -1)
  c.updateMatrixWorld(true)
  return c
}

describe('速度模糊的強度', () => {
  it('看的是速度除以離地高度：高空沒有、貼地高速最強', () => {
    expect(speedBlurAmount(200, 3000)).toBe(0)
    expect(speedBlurAmount(150, 30)).toBeCloseTo(SPEED_BLUR.strength, 6)
    expect(speedBlurAmount(300, 10)).toBeCloseTo(SPEED_BLUR.strength, 6)
  })

  it('從門檻開始線性增加', () => {
    const mid = (SPEED_BLUR.from + SPEED_BLUR.full) / 2
    expect(speedBlurAmount(mid * 100, 100)).toBeCloseTo(SPEED_BLUR.strength / 2, 6)
    expect(speedBlurAmount(SPEED_BLUR.from * 100, 100)).toBe(0)
  })

  it('離地高度貼近 0 或負的（地形取樣誤差）不會爆掉', () => {
    for (const h of [0, -5]) {
      const a = speedBlurAmount(150, h)
      expect(Number.isFinite(a)).toBe(true)
      expect(a).toBeLessThanOrEqual(SPEED_BLUR.strength)
    }
  })
})

describe('往哪裡衝', () => {
  it('正前方飛：畫面正中央', () => {
    const out = new Vector2()
    expect(motionCenter(camera(), new Vector3(0, 0, -150), out)).toBe(true)
    expect(out.x).toBeCloseTo(0.5, 5)
    expect(out.y).toBeCloseTo(0.5, 5)
  })

  it('往右下飛：中心偏右下（y 朝上）', () => {
    const out = new Vector2()
    expect(motionCenter(camera(), new Vector3(30, -20, -150), out)).toBe(true)
    expect(out.x).toBeGreaterThan(0.5)
    expect(out.y).toBeLessThan(0.5)
  })

  it('橫著看（前進方向偏到畫面一個寬以外）：沒有中心', () => {
    const out = new Vector2()
    for (const deg of [75, 85, 89.9]) {
      const a = (deg * Math.PI) / 180
      expect(motionCenter(camera(), new Vector3(150 * Math.sin(a), 0, -150 * Math.cos(a)), out)).toBe(false)
    }
    expect(motionCenter(camera(), new Vector3(150 * Math.sin(0.5), 0, -150 * Math.cos(0.5)), out)).toBe(true)
    expect(Math.abs(out.x - 0.5)).toBeLessThanOrEqual(1)
  })

  it('往鏡頭後面或不動：沒有中心', () => {
    const out = new Vector2()
    expect(motionCenter(camera(), new Vector3(0, 0, 150), out)).toBe(false)
    expect(motionCenter(camera(), new Vector3(), out)).toBe(false)
  })
})

describe('每一幀的驅動', () => {
  function sink() {
    const got = { amount: -1, center: new Vector2(), mask: new Vector4() }
    return {
      got,
      setBlur(c: Vector2, a: number, m: Vector4) { got.amount = a; got.center.copy(c); got.mask.copy(m) },
    }
  }
  const forward = new Vector3(0, 0, -150)
  const plane = new Vector3(0, 100, -20)

  it('強度平滑地追上去，不是一幀跳滿', () => {
    const s = sink()
    const blur = createSpeedBlur(s)
    blur.update(1 / 60, camera(), plane, forward, 10, 6, true)
    expect(s.got.amount).toBeGreaterThan(0)
    expect(s.got.amount).toBeLessThan(SPEED_BLUR.strength / 2)
    for (let i = 0; i < 240; i++) blur.update(1 / 60, camera(), plane, forward, 10, 6, true)
    expect(s.got.amount).toBeCloseTo(SPEED_BLUR.strength, 4)
    expect(s.got.center.x).toBeCloseTo(0.5, 5)
    expect(s.got.mask.w).toBeGreaterThan(0)
  })

  it('不在玩家視角（上帝視角、導覽、陣亡）時當下就是 0', () => {
    const s = sink()
    const blur = createSpeedBlur(s)
    for (let i = 0; i < 240; i++) blur.update(1 / 60, camera(), plane, forward, 10, 6, true)
    blur.update(1 / 60, camera(), plane, forward, 10, 6, false)
    expect(s.got.amount).toBe(0)
  })

  it('轉頭看到前進方向出了畫面：漸漸退掉，中心留在畫面附近', () => {
    const s = sink()
    const blur = createSpeedBlur(s)
    for (let i = 0; i < 240; i++) blur.update(1 / 60, camera(), plane, forward, 10, 6, true)
    const side = new Vector3(150, 0, -1)
    blur.update(1 / 60, camera(), plane, side, 10, 6, true)
    expect(s.got.amount).toBeGreaterThan(0)
    for (let i = 0; i < 240; i++) blur.update(1 / 60, camera(), plane, side, 10, 6, true)
    expect(s.got.amount).toBeLessThan(1e-4)
    expect(Math.abs(s.got.center.x - 0.5)).toBeLessThanOrEqual(1)
  })

  it('離開戰鬥立刻歸零', () => {
    const s = sink()
    const blur = createSpeedBlur(s)
    for (let i = 0; i < 240; i++) blur.update(1 / 60, camera(), plane, forward, 10, 6, true)
    blur.clear()
    expect(s.got.amount).toBe(0)
    blur.update(1 / 60, camera(), plane, forward, 10, 6, true)
    expect(s.got.amount).toBeLessThan(SPEED_BLUR.strength / 2)
  })

  it('沒有半浮點畫面時什麼都不做', () => {
    const blur = createSpeedBlur(null)
    expect(() => { blur.update(1 / 60, camera(), plane, forward, 10, 6, true); blur.clear() }).not.toThrow()
  })
})

describe('自己的飛機不糊', () => {
  it('橢圓在飛機的位置，半徑隨距離縮小，寬度依畫面比例換算', () => {
    const c = camera()
    const near = new Vector4()
    const far = new Vector4()
    expect(ownMask(c, new Vector3(0, 100, -20), 6, near)).toBe(true)
    expect(ownMask(c, new Vector3(0, 100, -40), 6, far)).toBe(true)
    expect(near.x).toBeCloseTo(0.5, 5)
    expect(near.y).toBeCloseTo(0.5, 5)
    expect(far.w).toBeCloseTo(near.w / 2, 5)
    // 畫面寬是高的 16/9 倍：同一個半徑在寬方向占的比例小
    expect(near.z).toBeCloseTo(near.w * 9 / 16, 5)
    // 60° 垂直視角、20 m 外 6 m 的半徑：6 / (20·tan30°) 的一半個畫面高
    expect(near.w).toBeCloseTo(6 / (20 * Math.tan(Math.PI / 6)) / 2, 5)
  })

  it('飛機在鏡頭後面：沒有橢圓', () => {
    expect(ownMask(camera(), new Vector3(0, 100, 20), 6, new Vector4())).toBe(false)
  })
})
