import { beforeAll, describe, expect, it } from 'vitest'
import { fieldGlsl, fieldGlslWithRows, fieldGlslWithSite, siteWarpGlsl } from '../../src/render/fieldShaders'
import { buildGroundDetail, DETAIL_LAYER } from '../../src/render/groundDetail'
import { ASCH_SITE, LEUNA_SITE, POLTAVA_SITE } from '../../src/render/terrainSites'

const SIZE = 512

describe('地面細節的貼圖', () => {
  let data: Uint8Array
  beforeAll(() => { data = buildGroundDetail() })
  const at = (layer: number, x: number, y: number, ch: number): number =>
    data[(layer * SIZE * SIZE + y * SIZE + x) * 4 + ch]!

  it('每一層的坡度與深淺平均是 0：遠處淡成平均色時明暗與色調不變', () => {
    for (const layer of Object.values(DETAIL_LAYER)) {
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) sum += at(layer, x, y, ch)
        expect(Math.abs(sum / (SIZE * SIZE) - 127.5), `層 ${layer} 通道 ${ch}`).toBeLessThan(1.5)
      }
    }
  })

  it('左右、上下接得起來：跨過邊界的落差與裡面相鄰兩格的差不多', () => {
    for (const layer of Object.values(DETAIL_LAYER)) {
      let seam = 0, inside = 0
      for (let i = 0; i < SIZE; i++) {
        seam += Math.abs(at(layer, 0, i, 3) - at(layer, SIZE - 1, i, 3)) + Math.abs(at(layer, i, 0, 3) - at(layer, i, SIZE - 1, 3))
        inside += Math.abs(at(layer, 200, i, 3) - at(layer, 199, i, 3)) + Math.abs(at(layer, i, 200, 3) - at(layer, i, 199, 3))
      }
      expect(seam, `層 ${layer}`).toBeLessThan(inside * 1.6)
    }
  })
})

describe('田色的算式另外寫出作物行', () => {
  const plain = fieldGlsl('summer', false, true, true)
  const rows = fieldGlslWithRows(plain, 'summer')

  it('田界、樹籬、樹林、空地的判斷與原來逐字相同：真的樹照它們種', () => {
    const body = (g: string): string => g.slice(g.indexOf('vec3 fieldColorAt('))
    // 只有這幾件事可以不同：另外寫出的變數、作物的色階、凹路的顏色
    const extra = /fieldRow|fieldKind|fieldPaved|fieldGrime|meadowPx|trackSurf|trackCover|TRACK_COLOR/
    const strip = (g: string): string => body(g)
      .replace(/ {4}(vec2 mid = |int t = )[\s\S]*?(?= {4}float k = )/, '')
      .split('\n').filter((l) => !extra.test(l)).join('\n')
    expect(strip(plain)).toContain('bool isHedge = ')
    expect(strip(plain)).toContain('if (isOpenParcel(parcel, fh)) {')
    expect(strip(rows)).toBe(strip(plain))
    const wood = (g: string): string => g.slice(g.indexOf('float openWoodNoise('), g.indexOf('}', g.indexOf('float openWoodCover(')))
    expect(wood(rows)).toBe(wood(plain))
  })

  it('每個季節都接得上', () => {
    for (const season of ['summer', 'lateAutumn', 'winterSteppe'] as const) {
      const glsl = fieldGlslWithRows(fieldGlsl(season, false, true, true), season)
      expect(glsl.match(/trackSurface\(world/g)).toHaveLength(1)
      expect(glsl.match(/int blended = /g)).toHaveLength(1)
      // 草原沒有空地
      expect(glsl.includes('c = meadow(c, w);')).toBe(season !== 'winterSteppe')
    }
  })

  it('空地與樹籬底下沒有行', () => {
    expect(rows).toContain('if (isOpenParcel(parcel, fh)) {\n    fieldRow.w = 0.0;')
    expect(rows).toContain('fieldRow.w *= 1.0 - hedgeCover;')
  })

  it('廠區與機場裡查田色的座標不歪；沒有廠區的地圖處處照歪', () => {
    expect(siteWarpGlsl(undefined)).toContain('return 1.0;')
    for (const site of [LEUNA_SITE, POLTAVA_SITE, ASCH_SITE]) {
      const rects = 1 + (site.padLobes?.length ?? 0) + (site.outposts?.length ?? 0)
      expect(siteWarpGlsl(site).match(/d = min\(d, dot\(q, q\)\)/g)).toHaveLength(rects)
    }
  })

  it('廠區與機場：沒有一格一格的髒污與鋸齒邊，鋪面算碎石、野戰機場的墊面算草', () => {
    for (const site of [LEUNA_SITE, POLTAVA_SITE, ASCH_SITE]) {
      const grass = site.padHex !== undefined
      const glsl = fieldGlslWithRows(fieldGlslWithSite('summer', site, false, true, true), 'summer', grass)
      expect(glsl).toContain('float siteGrime = 1.0;')
      expect(glsl).not.toMatch(/fieldHash2\(int\(floor\([^()]+\)\), -?\d+\) & 0xffu/)
      expect(glsl).toContain('fieldPaved = true;')
      expect(glsl).toContain(`if (padKeep < 0.5) { fieldKind = ${grass ? 'fieldPaved ? 3.0 : 0.0' : '3.0'};`)
    }
  })
})
