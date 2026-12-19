import { describe, expect, it } from 'vitest'
import { Color, MeshStandardMaterial, SRGBColorSpace, ShaderChunk, ShaderLib, Texture } from 'three'
import {
  ENV_GROUND_BAND, ENV_HEIGHT, ENV_WIDTH, GLOSS_FINISH, METAL_FINISH, REFLECTION, bareMetalMask, envColorAt,
  fillEnvironment,
  enableReflection, publishEnvironment, registerReflective, setEnvironmentMap, specularOnlyMaps,
} from '../../src/render/environment'
import { DAY_PALETTES, paletteSkyColorAt } from '../../src/render/timeOfDay'

const noon = DAY_PALETTES.noon
const close = (a: Color, b: Color): void => {
  expect(a.r).toBeCloseTo(b.r, 5)
  expect(a.g).toBeCloseTo(b.g, 5)
  expect(a.b).toBeCloseTo(b.b, 5)
}

describe('環境圖的顏色', () => {
  it('地平線以上與天空球同一條公式', () => {
    for (const y of [0, 0.2, 0.6, 1]) close(envColorAt(y, noon, new Color()), paletteSkyColorAt(y, noon, new Color()))
  })

  it('地平線以下一段距離之後是地面色', () => {
    close(envColorAt(-ENV_GROUND_BAND, noon, new Color()), new Color(noon.hemiGround))
    close(envColorAt(-1, noon, new Color()), new Color(noon.hemiGround))
  })

  it('地平線往下是漸變，不是一刀切', () => {
    const sky = paletteSkyColorAt(0, noon, new Color())
    const ground = new Color(noon.hemiGround)
    const mid = envColorAt(-ENV_GROUND_BAND / 2, noon, new Color())
    for (const k of ['r', 'g', 'b'] as const) {
      expect(mid[k]).toBeLessThan(Math.max(sky[k], ground[k]) + 1e-6)
      expect(mid[k]).toBeGreaterThan(Math.min(sky[k], ground[k]) - 1e-6)
    }
    expect(mid.equals(sky)).toBe(false)
    expect(mid.equals(ground)).toBe(false)
    // 平滑漸變：四分之一處的權重是 smoothstep(0.25)
    close(envColorAt(-ENV_GROUND_BAND / 4, noon, new Color()), sky.clone().lerp(ground, 0.15625))
  })

  it('等距長方圖：第 0 列是正下方、最後一列是正上方，同一列每一格相同', () => {
    const data = new Float32Array(ENV_WIDTH * ENV_HEIGHT * 4)
    fillEnvironment(noon, data)
    const at = (row: number, col: number): number[] => {
      const i = (row * ENV_WIDTH + col) * 4
      return [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!]
    }
    const rowDir = (row: number): number => Math.sin(((row + 0.5) / ENV_HEIGHT - 0.5) * Math.PI)
    const top = envColorAt(rowDir(ENV_HEIGHT - 1), noon, new Color())
    const bottom = envColorAt(rowDir(0), noon, new Color())
    expect(at(ENV_HEIGHT - 1, 0).slice(0, 3)).toEqual([top.r, top.g, top.b].map(Math.fround))
    expect(at(0, 0).slice(0, 3)).toEqual([bottom.r, bottom.g, bottom.b].map(Math.fround))
    expect(at(5, 0)).toEqual(at(5, ENV_WIDTH - 1))
    expect(at(5, 0)[3]).toBe(1)
  })
})

describe('反射材質登記', () => {
  it('登記時套上現有的環境圖與強度；換圖、拿掉都跟著改', () => {
    const tex = new Texture()
    setEnvironmentMap(tex)
    const paint = new MeshStandardMaterial()
    registerReflective(paint, 'paint')
    expect(paint.envMap).toBe(tex)
    expect(paint.envMapIntensity).toBe(REFLECTION.paint)

    const glass = new MeshStandardMaterial()
    registerReflective(glass, 'glass')
    const v0 = glass.version
    const tex2 = new Texture()
    setEnvironmentMap(tex2)
    expect(glass.envMap).toBe(tex2)
    // 同樣有圖換成另一張：程式不變，不必重編
    expect(glass.version).toBe(v0)

    setEnvironmentMap(null)
    expect(paint.envMap).toBeNull()
    expect(glass.envMap).toBeNull()
    expect(glass.version).toBeGreaterThan(v0)
  })

  it('強度改了重新套用就生效', () => {
    const m = new MeshStandardMaterial()
    registerReflective(m, 'glass')
    setEnvironmentMap(new Texture())
    const old = REFLECTION.glass
    REFLECTION.glass = old + 0.5
    setEnvironmentMap(m.envMap)
    expect(m.envMapIntensity).toBe(old + 0.5)
    REFLECTION.glass = old
    setEnvironmentMap(null)
  })

  it('玩家關掉反光：換時段畫好的新環境圖先收著不套，開回來才套上', () => {
    const m = new MeshStandardMaterial()
    registerReflective(m, 'paint')
    const tex = new Texture()
    publishEnvironment(tex)
    expect(m.envMap).toBe(tex)
    enableReflection(false)
    expect(m.envMap).toBeNull()
    const tex2 = new Texture()
    publishEnvironment(tex2)
    expect(m.envMap).toBeNull()
    enableReflection(true)
    expect(m.envMap).toBe(tex2)
    setEnvironmentMap(null)
  })

  it('材質 dispose 之後不再被更新', () => {
    const m = new MeshStandardMaterial()
    registerReflective(m, 'paint')
    m.dispose()
    setEnvironmentMap(new Texture())
    expect(m.envMap).toBeNull()
    setEnvironmentMap(null)
  })

  it('金屬：有環境圖時才有金屬度，沒有時 0（關著畫面效果與原本相同）', () => {
    const m = new MeshStandardMaterial()
    registerReflective(m, 'metal')
    setEnvironmentMap(null)
    expect(m.metalness).toBe(0)
    setEnvironmentMap(new Texture())
    expect(m.metalness).toBe(METAL_FINISH.metalness)
    expect(m.envMapIntensity).toBe(REFLECTION.metal)
    setEnvironmentMap(null)
    expect(m.metalness).toBe(0)
  })

  it('光面漆：有環境圖時換成光面的粗糙度，沒有時回到材質原本的值；金屬度一直是 0', () => {
    // 原本的粗糙度與光面的不同，還原那一步才驗得到東西
    const own = GLOSS_FINISH.roughness + 0.25
    const m = new MeshStandardMaterial({ roughness: own })
    registerReflective(m, 'gloss')
    setEnvironmentMap(new Texture())
    expect(m.roughness).toBe(GLOSS_FINISH.roughness)
    expect(m.metalness).toBe(0)
    expect(m.envMapIntensity).toBe(REFLECTION.gloss)
    setEnvironmentMap(null)
    expect(m.roughness).toBe(own)
    expect(m.metalness).toBe(0)
  })

  it('環境圖只給反射：拿掉漫射的那一行，其餘照原文', () => {
    const src = '#include <common>\n#include <metalnessmap_fragment>\n#include <lights_fragment_maps>\nvoid main(){}'
    const out = specularOnlyMaps(src)
    expect(out).not.toContain('#include <lights_fragment_maps>')
    expect(out).not.toContain('getIBLIrradiance')
    expect(out).toContain('getIBLRadiance')
    expect(out).toContain('#include <common>')
    expect(ShaderChunk.lights_fragment_maps).toContain('getIBLIrradiance')
  })

  it('平面著色：有環境圖時關掉（吃平滑過的法線），沒有時回到原本', () => {
    const flat = new MeshStandardMaterial({ flatShading: true })
    const smooth = new MeshStandardMaterial({ flatShading: false })
    registerReflective(flat, 'paint')
    registerReflective(smooth, 'glass')
    setEnvironmentMap(new Texture())
    expect(flat.flatShading).toBe(false)
    expect(smooth.flatShading).toBe(false)
    setEnvironmentMap(null)
    expect(flat.flatShading).toBe(true)
    expect(smooth.flatShading).toBe(false)
  })

  it('登記的材質編譯真正的標準著色器時：沒有環境圖漫射、有反射與金屬遮罩', () => {
    const m = new MeshStandardMaterial()
    registerReflective(m, 'paint')
    const shader = { fragmentShader: ShaderLib.standard.fragmentShader, uniforms: {} as Record<string, unknown> }
    m.onBeforeCompile(shader as never, undefined as never)
    expect(shader.fragmentShader).not.toContain('getIBLIrradiance')
    expect(shader.fragmentShader).toContain('getIBLRadiance')
    expect(shader.fragmentShader).toContain('bareMetal( diffuseColor.rgb )')
    // 粗糙度照遮罩混、不照金屬度混：金屬的部分拿到完整的金屬粗糙度
    expect(shader.fragmentShader).toContain('mix( roughnessFactor, uMetalRoughness, metalMask )')
    // 金屬度 0 的材質（漆、玻璃、反射關著時的一切）遮罩是 0：灰色迷彩漆不會被換成金屬的粗糙度
    expect(shader.fragmentShader).toContain('metalMask = metalnessFactor > 0.0 ? bareMetal( diffuseColor.rgb ) : 0.0')
    // 金屬的粗糙度是所有材質共用的那一個 uniform 物件，`__env` 改了立刻生效
    expect(shader.fragmentShader).toContain('uniform float uMetalRoughness;')
    expect(shader.uniforms['uMetalRoughness']).toBe(METAL_FINISH.roughness)
  })

  it('材質已經有 onBeforeCompile 就丟', () => {
    const m = new MeshStandardMaterial()
    m.onBeforeCompile = () => {}
    expect(() => registerReflective(m, 'paint')).toThrow()
  })

  it('金屬遮罩接在 metalnessmap 之後；找不到就丟', () => {
    const src = '#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <lights_fragment_maps>'
    const out = specularOnlyMaps(src)
    const at = out.indexOf('#include <metalnessmap_fragment>')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(out.indexOf('bareMetal( diffuseColor.rgb )')).toBeGreaterThan(at)
    expect(() => specularOnlyMaps('#include <lights_fragment_maps>')).toThrow()
  })
})

describe('裸金屬遮罩', () => {
  // 塗裝用色（sRGB 0–255）
  const srgb = (r: number, g: number, b: number): number => {
    const c = new Color().setRGB(r / 255, g / 255, b / 255, SRGBColorSpace)
    return bareMetalMask(c.r, c.g, c.b)
  }

  it('金屬底色、分片線、窗框色是金屬', () => {
    expect(srgb(176, 181, 186)).toBe(1)
    expect(srgb(120, 124, 130)).toBe(1)
    expect(srgb(0x8d, 0x92, 0x99)).toBe(1)
    expect(srgb(0x9a, 0xa7, 0xb4)).toBe(1)
  })

  it('漆面不是金屬：防眩橄欖綠、紅、國籍藍、白、黑', () => {
    const paints: [number, number, number][] = [[82, 80, 58], [170, 32, 30], [28, 46, 92], [236, 236, 232], [22, 22, 24], [28, 28, 30]]
    for (const [r, g, b] of paints) expect(srgb(r, g, b)).toBe(0)
  })
})
