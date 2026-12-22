import { describe, expect, it, vi } from 'vitest'
import { Color, Vector2, type WebGLRenderer, type WebGLRenderTarget } from 'three'
import { createShip, SHIP_CLASSES } from '../../src/world/ships'
import { createShipWakes } from '../../src/render/shipWakes'
import { shipWakeUniforms } from '../../src/render/shipWakeMask'

function surface() {
  const render = vi.fn()
  const dispose = vi.fn()
  const renderer = {
    render, autoClear: true, getRenderTarget: () => null, setRenderTarget: vi.fn((target: WebGLRenderTarget | null) => target?.addEventListener('dispose', dispose)),
    getClearAlpha: () => 0.25, getClearColor: (out: Color) => out.set(0x123456),
    setClearColor: vi.fn(), clear: vi.fn(),
  }
  return {
    renderer: renderer as unknown as WebGLRenderer, center: new Vector2(),
    uniforms: shipWakeUniforms(), render, dispose,
  }
}

describe('船艦航跡遮罩', () => {
  it('換海面與停船消散後清除舊遮罩，沒有海面時恢復白帶', () => {
    const ship = createShip(0, SHIP_CLASSES.fletcher, 'red', 0, 0, 0, 8)
    const wakes = createShipWakes([ship])
    const a = surface(), b = surface()
    wakes.bindOcean({}, a)
    wakes.step([ship], 0, 0, () => 0)
    expect(wakes.object.visible).toBe(false)
    expect(a.render).toHaveBeenCalledTimes(1)
    expect(a.uniforms.uTrailArea.value.z).toBeGreaterThan(0)
    expect(a.renderer.autoClear).toBe(true)
    expect(a.renderer.setRenderTarget).toHaveBeenLastCalledWith(null)
    expect(a.renderer.setClearColor).toHaveBeenLastCalledWith(new Color(0x123456), 0.25)
    wakes.bindOcean({}, b)
    expect(a.uniforms.uShipTrail.value).toBeNull()
    wakes.step([ship], 0, 0, () => 0)
    ship.speed = 0
    wakes.step([ship], 71, 71, () => 0)
    expect(b.uniforms.uTrailArea.value.z).toBe(0)
    expect(b.uniforms.uShipTrail.value).toBeNull()
    wakes.bindOcean(null)
    expect(wakes.object.visible).toBe(true)
    wakes.dispose()
  })

  it('分散編隊同時保有全圖和局部細節，離場時釋放兩張圖', () => {
    const ships = [0, 8000].map((x, i) => createShip(i, SHIP_CLASSES.fletcher, 'red', x, 0, 0, 12))
    const wakes = createShipWakes(ships)
    const a = surface()
    wakes.bindOcean({}, a)
    wakes.step(ships, 0, 0, () => 0)
    const u = a.uniforms
    expect(a.render).toHaveBeenCalledTimes(2)
    expect(1 / u.uTrailArea.value.z).toBeGreaterThan(8000)
    expect(u.uDetailArea.value.z).toBeGreaterThan(u.uTrailArea.value.z)
    wakes.dispose()
    expect(a.dispose).toHaveBeenCalledTimes(2)
    expect(u.uShipDetail.value).toBeNull()
    expect(u.uShipTrail.value).toBeNull()
  })
})
