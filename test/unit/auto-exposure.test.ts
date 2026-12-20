import { describe, expect, it } from 'vitest'
import { Vector3, type Mesh, type Scene, type ShaderMaterial, type Texture, type WebGLRenderer } from 'three'
import {
  ADAPT_FRAGMENT, AUTO_EXPOSURE, METER_FRAGMENT, adaptRates, createAutoExposure,
} from '../../src/render/autoExposure'
import { HDR_DEFAULTS, hdrOutputFragment } from '../../src/render/hdrFrame'

describe('adaptRates', () => {
  it('dt 0 不動；變亮比變暗快、長期平均最慢；夾在 0.25 秒', () => {
    const v = adaptRates(0, AUTO_EXPOSURE, new Vector3())
    expect([v.x, v.y, v.z]).toEqual([0, 0, 0])
    adaptRates(1 / 60, AUTO_EXPOSURE, v)
    expect(v.x).toBeGreaterThan(v.y)
    expect(v.y).toBeGreaterThan(v.z)
    expect(v.x).toBeCloseTo(1 - Math.exp(-1 / 60 / AUTO_EXPOSURE.darkenSeconds), 12)
    const big = adaptRates(5, AUTO_EXPOSURE, new Vector3())
    expect(big.x).toBeCloseTo(1 - Math.exp(-0.25 / AUTO_EXPOSURE.darkenSeconds), 12)
    expect(adaptRates(-1, AUTO_EXPOSURE, new Vector3()).x).toBe(0)
  })
})

describe('著色器', () => {
  it('測光量的是畫面加光暈的感知亮度、中央權重高', () => {
    expect(METER_FRAGMENT).toContain('c += uBloomStrength * texture2D( tBloom, uv ).rgb;')
    expect(METER_FRAGMENT).toContain('pow( max( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.0 ), 1.0 / 2.2 )')
    expect(METER_FRAGMENT).toContain('float w = exp( -dot( d, d ) );')
  })

  it('適應：比適應到的亮走快的那個、暗走慢的；倍率對長期平均算、夾上下限；剛開直接取實測值', () => {
    expect(ADAPT_FRAGMENT).toContain('float rate = now > prev.r ? uRates.x : uRates.y;')
    expect(ADAPT_FRAGMENT).toContain('float baseline = uSnap > 0.5 ? now : mix( prev.b, now, uRates.z );')
    expect(ADAPT_FRAGMENT).toContain(
      'float factor = clamp( pow( baseline / max( adapted, 1e-4 ), uExposure.x ), uExposure.y, uExposure.z );')
    expect(ADAPT_FRAGMENT).toContain('gl_FragColor = vec4( adapted, factor, baseline, 1.0 );')
  })

  it('輸出趟開著時乘倍率，排在曝光之後、曲線之前；預設開著', () => {
    const fs = hdrOutputFragment(false)
    const at = fs.indexOf('c *= texelFetch( tAdapt, ivec2( 0 ), 0 ).g;')
    expect(at).toBeGreaterThan(fs.indexOf('c *= uExposure;'))
    expect(at).toBeLessThan(fs.indexOf('#if HDR_CURVE'))
    expect(fs.lastIndexOf('#if HDR_AUTO_EXPOSURE', at)).toBeGreaterThan(fs.indexOf('c *= uExposure;'))
    expect(HDR_DEFAULTS.autoExposure).toBe(true)
  })
})

describe('createAutoExposure', () => {
  /** 假的渲染器：記下每一趟畫的材質與目標 */
  function fake(): { renderer: WebGLRenderer; passes: { name: string; target: unknown; snap: number | undefined }[] } {
    const passes: { name: string; target: unknown; snap: number | undefined }[] = []
    let target: unknown = null
    const renderer = {
      info: { autoReset: true },
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => { target = t },
      render: (scene: Scene) => {
        const m = (scene.children[0] as Mesh).material as ShaderMaterial
        const snap = m.uniforms['uSnap']?.value as number | undefined
        passes.push({ name: m.fragmentShader === METER_FRAGMENT ? 'meter' : 'adapt', target, snap })
      },
    }
    return { renderer: renderer as unknown as WebGLRenderer, passes }
  }

  it('每次先測光再適應；兩張適應結果輪流寫，讀的是上一次寫的那張；第一次與 snap 之後直接取實測值', () => {
    const { renderer, passes } = fake()
    const ae = createAutoExposure(renderer)
    try {
      const scene = {} as Texture
      ae.update(scene, null, 1, 0)
      const first = ae.texture
      ae.update(scene, null, 1, 1 / 60)
      const second = ae.texture
      expect(second).not.toBe(first)
      ae.snap()
      ae.update(scene, null, 1, 1 / 60)
      expect(ae.texture).toBe(first)
      expect(passes.map((p) => p.name)).toEqual(['meter', 'adapt', 'meter', 'adapt', 'meter', 'adapt'])
      expect(passes.filter((p) => p.name === 'adapt').map((p) => p.snap)).toEqual([1, 0, 1])
      // 適應那一趟讀的是上一次寫的那張
      const adapt = ae.materials[1]!
      expect(adapt.uniforms['tPrev']!.value).toBe(second)
    } finally { ae.dispose() }
  })

  it('光暈關著時光暈那一項乘 0', () => {
    const { renderer } = fake()
    const ae = createAutoExposure(renderer)
    try {
      ae.update({} as Texture, null, 1, 0)
      expect(ae.materials[0]!.uniforms['uBloomStrength']!.value).toBe(0)
      const bloom = {} as Texture
      ae.update({} as Texture, bloom, 0.8, 0)
      expect(ae.materials[0]!.uniforms['tBloom']!.value).toBe(bloom)
      expect(ae.materials[0]!.uniforms['uBloomStrength']!.value).toBe(0.8)
    } finally { ae.dispose() }
  })
})
