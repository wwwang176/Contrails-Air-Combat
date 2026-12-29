import { describe, expect, it } from 'vitest'
import { Matrix4, ShaderLib, Texture, Vector3, type MeshBasicMaterial, type WebGLRenderer } from 'three'
import { DIRT_LOOK, FIRE_CLOUD_LIFE, FIRE_CLOUD_PLAY, createFireClouds, fireCloudFrame, fireCloudReach } from '../../src/render/fireClouds'

const make = (): ReturnType<typeof createFireClouds> => createFireClouds(new Texture(), new Texture())

describe('火球與黑煙', () => {
  it('從第一格播到最後一格就停住，取景只放大不縮小', () => {
    expect(fireCloudFrame(0)).toBe(0)
    expect(fireCloudFrame(FIRE_CLOUD_PLAY)).toBe(63)
    expect(fireCloudFrame(FIRE_CLOUD_PLAY * 2)).toBe(63)
    let last = 0
    for (let f = 0; f <= 63; f += 0.5) {
      expect(fireCloudReach(f)).toBeGreaterThanOrEqual(last)
      last = fireCloudReach(f)
    }
    expect(last).toBe(1)
  })

  it('爆開之後跟著母機往前、很快煞住，時間到全部收掉', () => {
    const p = make(), m = new Matrix4(), at = new Vector3()
    p.burst(0, 100, 0, 80, 0, 0, 20, 3)
    const x = (): number => { p.object.getMatrixAt(0, m); return at.setFromMatrixPosition(m).x }
    for (let i = 0; i < 60; i++) p.step(1 / 60)
    const first = x()
    expect(p.live).toBeGreaterThan(1)
    expect(first).toBeGreaterThan(20)
    for (let i = 0; i < 60; i++) p.step(1 / 60)
    expect(x() - first).toBeLessThan(first / 2)
    for (let i = 0; i < FIRE_CLOUD_LIFE * 60; i++) p.step(1 / 60)
    expect(p.live).toBe(0)
    p.object.getMatrixAt(0, m)
    expect(m.elements[0]).toBe(0)
  })

  it('土柱站在原地不飄起來，也不跟著往外甩', () => {
    const p = createFireClouds(new Texture(), new Texture(), undefined, DIRT_LOOK), m = new Matrix4(), at = new Vector3()
    p.burst(0, 30, 0, 80, 0, 0, 28, 3)
    for (let i = 0; i < 300; i++) p.step(1 / 60)
    expect(p.live).toBe(2)
    p.object.getMatrixAt(0, m)
    at.setFromMatrixPosition(m)
    expect(at.y).toBe(30)
    expect(Math.hypot(at.x, at.z)).toBeLessThan(20)
    const s = { uniforms: {}, vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader }
    ;(p.object.material as MeshBasicMaterial).onBeforeCompile(s as never, null as unknown as WebGLRenderer)
    expect(s.vertexShader).toContain('float tilt = asin(above)')
  })

  it('換一場時清乾淨', () => {
    const p = make()
    p.burst(0, 0, 0, 0, 0, 0, 20, 1)
    p.step(0.5)
    p.reset()
    p.step(0.1)
    expect(p.live).toBe(0)
  })

  it('著色器的每一段都真的接上了', () => {
    const s = { uniforms: {}, vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader }
    ;(make().object.material as MeshBasicMaterial).onBeforeCompile(s as never, null as unknown as WebGLRenderer)
    for (const word of ['attribute vec4 aCloud', 'mvPosition.xy += mat2']) expect(s.vertexShader).toContain(word)
    for (const word of ['uniform sampler2D uCloudA', 'float cover', 'gl_FragColor.rgb += flame']) expect(s.fragmentShader).toContain(word)
  })
})
