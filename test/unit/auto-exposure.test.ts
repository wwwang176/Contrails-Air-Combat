import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Vector3, type Mesh, type Scene, type ShaderMaterial, type Texture, type WebGLRenderer, type WebGLRenderTarget,
} from 'three'
import {
  ADAPT_FRAGMENT, AUTO_EXPOSURE, METER_FRAGMENT, adaptRates, createAutoExposure,
} from '../../src/render/autoExposure'
import { HDR_DEFAULTS, createHdrFrame, hdrOutputFragment, type HdrOptions } from '../../src/render/hdrFrame'

describe('adaptRates', () => {
  it('dt 0 不動；變亮比變暗快、長期平均最慢；夾在 0.25 秒', () => {
    const v = adaptRates(0, AUTO_EXPOSURE, new Vector3())
    expect([v.x, v.y, v.z]).toEqual([0, 0, 0])
    adaptRates(1 / 60, AUTO_EXPOSURE, v)
    expect(v.x).toBeGreaterThan(v.y)
    expect(v.y).toBeGreaterThan(v.z)
    expect(v.x).toBeCloseTo(1 - Math.exp(-1 / 60 / AUTO_EXPOSURE.darkenSeconds), 12)
    expect(v.y).toBeCloseTo(1 - Math.exp(-1 / 60 / AUTO_EXPOSURE.brightenSeconds), 12)
    expect(v.z).toBeCloseTo(1 - Math.exp(-1 / 60 / AUTO_EXPOSURE.baselineSeconds), 12)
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
    expect(ADAPT_FRAGMENT).toContain('float adapted = fresh ? now : mix( prev.r, now, rate );')
    expect(ADAPT_FRAGMENT).toContain('float baseline = fresh ? now : mix( prev.b, now, uRates.z );')
    // context 恢復後貼圖歸零：當成剛開，不從 0 慢慢爬
    expect(ADAPT_FRAGMENT).toContain(
      'bool fresh = uSnap > 0.5 || !( prev.r > 0.0 && prev.b > 0.0 && prev.r < 1e4 && prev.b < 1e4 );')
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
      // 適應那一趟讀的是上一次寫的那張、寫的是這一次的結果（讀寫同一張會被丟掉）
      const adapt = ae.materials[1]!
      expect(adapt.uniforms['tPrev']!.value).toBe(second)
      const adaptTargets = passes.filter((p) => p.name === 'adapt').map((p) => (p.target as WebGLRenderTarget).texture)
      expect(adaptTargets).toEqual([first, second, first])
      // 測光寫自己那張小圖，不是適應結果
      const meterTarget = passes[0]!.target as WebGLRenderTarget
      expect([first, second]).not.toContain(meterTarget.texture)
      expect(adapt.uniforms['tMeter']!.value).toBe(meterTarget.texture)
      // 畫完還原呼叫前的目標與統計設定
      expect(renderer.getRenderTarget()).toBe(null)
      expect(renderer.info.autoReset).toBe(true)
    } finally { ae.dispose() }
  })

  it('著色器拿到的曝光參數是 (strength, min, max)', () => {
    const { renderer } = fake()
    const ae = createAutoExposure(renderer, { ...AUTO_EXPOSURE, strength: 0.3, min: 0.7, max: 1.4 })
    try {
      ae.update({} as Texture, null, 1, 0)
      const v = ae.materials[1]!.uniforms['uExposure']!.value as Vector3
      expect([v.x, v.y, v.z]).toEqual([0.3, 0.7, 1.4])
    } finally { ae.dispose() }
  })

  it('hold：停住時適應的比例全是 0，放開後照 dt 走', () => {
    const { renderer } = fake()
    const ae = createAutoExposure(renderer)
    try {
      const rates = ae.materials[1]!.uniforms['uRates']!.value as Vector3
      ae.hold(true)
      ae.update({} as Texture, null, 1, 1 / 60)
      expect([rates.x, rates.y, rates.z]).toEqual([0, 0, 0])
      ae.hold(false)
      ae.update({} as Texture, null, 1, 1 / 60)
      expect(rates.x).toBeGreaterThan(0)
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

describe('HDR 畫面的 present 接自動曝光', () => {
  function frame(initial: Partial<HdrOptions> = {}, samples: Int32Array | null = null) {
    let target: unknown = null
    const gl = {
      RENDERBUFFER: 1, RGBA16F: 2, SAMPLES: 3, FRAMEBUFFER: 4, FRAMEBUFFER_COMPLETE: 5,
      getInternalformatParameter: () => samples, checkFramebufferStatus: () => 5,
    }
    const renderer = {
      info: { autoReset: true },
      getContext: () => gl,
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => { target = t },
      render: () => {},
    }
    const hdr = createHdrFrame(renderer as unknown as WebGLRenderer, { aa: 'fxaa', ...initial })
    const output = (hdr.outputScene.children[0] as Mesh).material as ShaderMaterial
    const [meter, adapt] = hdr.exposure.materials as [ShaderMaterial, ShaderMaterial]
    return { hdr, output, meter, adapt }
  }

  afterEach(() => vi.restoreAllMocks())

  it('輸出趟讀這一幀寫的那張；dt 是兩次 present 之間的秒數；設定一改就直接取實測值', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    const { hdr, output, adapt } = frame()
    try {
      expect(output.defines['HDR_AUTO_EXPOSURE']).toBe(1)
      hdr.present()
      expect(output.uniforms['tAdapt']!.value).toBe(hdr.exposure.texture)
      expect(adapt.uniforms['uSnap']!.value).toBe(1)
      now.mockReturnValue(1100)
      hdr.present()
      expect(output.uniforms['tAdapt']!.value).toBe(hdr.exposure.texture)
      expect(adapt.uniforms['uSnap']!.value).toBe(0)
      const rates = adapt.uniforms['uRates']!.value as Vector3
      expect(rates.x).toBeCloseTo(1 - Math.exp(-0.1 / AUTO_EXPOSURE.darkenSeconds), 9)
      hdr.setOptions({ knee: 0.4 })
      now.mockReturnValue(1116)
      hdr.present()
      expect(adapt.uniforms['uSnap']!.value).toBe(1)
    } finally { hdr.dispose() }
  })

  it('光暈關著時測光不加光暈；自動曝光關著時不量、輸出趟不乘', () => {
    const { hdr, output, meter } = frame({ bloom: false })
    try {
      hdr.present()
      expect(meter.uniforms['tBloom']!.value).toBe(null)
      expect(meter.uniforms['uBloomStrength']!.value).toBe(0)
      hdr.setOptions({ bloom: true })
      hdr.present()
      expect(meter.uniforms['tBloom']!.value).not.toBe(null)
      expect(meter.uniforms['uBloomStrength']!.value).toBe(hdr.options.bloomStrength)
      hdr.setOptions({ autoExposure: false })
      expect(output.defines['HDR_AUTO_EXPOSURE']).toBe(0)
      meter.uniforms['tScene']!.value = null
      hdr.present()
      expect(meter.uniforms['tScene']!.value).toBe(null)
    } finally { hdr.dispose() }
  })

  it('抗鋸齒換到 FXAA、關再換回多重取樣：取樣數回到想要的值', () => {
    const { hdr } = frame({ aa: 'msaa', samples: 4 }, new Int32Array([8, 4, 2]))
    try {
      expect(hdr.target.samples).toBe(4)
      for (const aa of ['fxaa', 'none'] as const) {
        hdr.setOptions({ aa })
        expect(hdr.target.samples).toBe(0)
        hdr.setOptions({ aa: 'msaa' })
        expect(hdr.options.aa).toBe('msaa')
        expect(hdr.target.samples).toBe(4)
      }
    } finally { hdr.dispose() }
  })
})
