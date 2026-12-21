import { describe, expect, it } from 'vitest'
import type { Mesh, Scene, ShaderMaterial, Texture, WebGLRenderer } from 'three'
import { PREFILTER_FRAGMENT, bloomMipSizes, createBloom } from '../../src/render/bloom'

describe('bloomMipSizes', () => {
  it('第一級是畫面的一半（無條件進位），之後逐級減半', () => {
    expect(bloomMipSizes(2560, 1440, 6)).toEqual([
      [1280, 720], [640, 360], [320, 180], [160, 90], [80, 45], [40, 23],
    ])
  })

  it('奇數長寬進位，不會少掉最後一列', () => {
    expect(bloomMipSizes(1707, 961, 2)).toEqual([[854, 481], [427, 241]])
  })

  it('最小是 1 × 1', () => {
    expect(bloomMipSizes(3, 2, 4)).toEqual([[2, 1], [1, 1], [1, 1], [1, 1]])
  })
})

describe('預濾', () => {
  it('每個原始像素先各自判門檻再混合：不用硬體插值讀來源', () => {
    // 硬體插值先把細亮線和旁邊的暗像素平均，1 像素寬的曳光彈就掉到門檻下
    expect(PREFILTER_FRAGMENT).not.toMatch(/texture2D\(\s*tSource/)
    expect(PREFILTER_FRAGMENT).toMatch(/pick\(\s*texelFetch\(\s*tSource/)
  })
})

describe('有記號的像素：小光暈', () => {
  const PARAMS = { threshold: 2, knee: 0.5, cap: 16, weights: [0.4, 0.6, 0.9, 1.4, 1.8, 2.0] }

  /** 記下每一趟放大的權重。假的渲染器：只換目標、記材質的 uniform */
  function recordUp(tightWeights: number[], next?: number[]): { wide: number[]; tight: number[] } {
    const wide: number[] = []
    const tight: number[] = []
    let target: unknown = null
    const renderer = {
      info: { autoReset: true },
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => { target = t },
      render: (scene: Scene) => {
        const m = (scene.children[0] as Mesh).material as ShaderMaterial
        if (m.uniforms['uTightWeight'] === undefined) return
        wide.push(m.uniforms['uWeight']!.value as number)
        tight.push(m.uniforms['uTightWeight']!.value as number)
      },
    }
    const bloom = createBloom(renderer as unknown as WebGLRenderer, { ...PARAMS, tightWeights })
    try {
      if (next !== undefined) bloom.setParams({ ...PARAMS, tightWeights: next })
      bloom.setSize(64, 64)
      bloom.render(null as unknown as Texture)
    } finally { bloom.dispose() }
    return { wide, tight }
  }

  it('預濾把透明度低於 1 的那一份移到 alpha；透明度 1 以上（一般的像素）一點都不分', () => {
    expect(PREFILTER_FRAGMENT).toContain('float tight = clamp( 1.0 - encoded.a, 0.0, 1.0 );')
    expect(PREFILTER_FRAGMENT).toContain(
      'return vec4( over * ( 1.0 - tight ), max( over.r, max( over.g, over.b ) ) * tight );')
  })

  it('縮小時 alpha 跟著一起平均，放大時照自己那一組權重加回', () => {
    const bloom = createBloom({} as WebGLRenderer, { ...PARAMS, tightWeights: [1, 0, 0, 0, 0, 0] })
    try {
      const [prefilter, down, up] = bloom.materials
      // 預濾與縮小都整個 vec4 寫出去、縮小讀整個 vec4：alpha 寫死成 1 的話每個像素都多一份小光暈，
      // 讀的時候丟掉的話小光暈只剩第一級
      expect(prefilter!.fragmentShader).toContain('gl_FragColor = g0 * 0.5 + ( g1 + g2 + g3 + g4 ) * 0.125;')
      expect(down!.fragmentShader).toContain('gl_FragColor = g0 * 0.5 + ( g1 + g2 + g3 + g4 ) * 0.125;')
      expect(down!.fragmentShader).toContain('return texture2D( tSource, vUv + o * uTexel );')
      expect(up!.fragmentShader).toContain('vec3 c = d.rgb * uWeight + vec3( d.a * uTightWeight );')
    } finally { bloom.dispose() }
  })

  it('每一級放大的記號權重照設定、由小往大；換設定就地生效', () => {
    const first = recordUp([1, 2, 3, 4, 5, 6])
    expect(first.tight).toEqual([6, 5, 4, 3, 2, 1])
    expect(first.wide).toEqual([...PARAMS.weights].reverse())
    expect(recordUp([1, 2, 3, 4, 5, 6], [9, 8, 0, 0, 0, 0]).tight).toEqual([0, 0, 0, 0, 8, 9])
  })
})
