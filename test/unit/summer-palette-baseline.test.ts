import { describe, expect, it } from 'vitest'
import { Color } from 'three'
import { FIELD_GLSL } from '../../src/render/fieldShaders'
import { fieldSurfaceColor } from '../../src/render/fields'
import { createFloraGeometries, disposeFloraGeometries } from '../../src/render/floraShapes'
import { FLORA_COLORS } from '../../src/render/season'

/**
 * 夏季色盤的凍結基準。
 *
 * 【為什麼要凍結】田區的地色與樹冠色吃季節參數，改別的季節時可能連夏季一起動到，而那沒有錯誤
 * 訊息 —— 色值漂一點點畫面還是綠的。三個雜湊是認可的夏季畫面，不是要改夏季的話必須相同。
 */
function hash(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h.toString(16)
}

describe('夏季色盤的凍結基準', () => {
  it('FIELD_GLSL 逐字相同', () => {
    expect(hash(FIELD_GLSL)).toBe('522f23a5')
  })

  it('fieldSurfaceColor 的取樣表相同', () => {
    const out = new Color()
    const rows: string[] = []
    for (let i = 0; i < 40; i++) {
      for (let j = 0; j < 40; j++) {
        fieldSurfaceColor(i * 137.3 - 2700, j * 91.7 - 1800, out)
        rows.push(`${String(out.r)} ${String(out.g)} ${String(out.b)}`)
      }
    }
    expect(hash(rows.join(','))).toBe('b453a2d4')
  })

  /** 【比的是逐三角形展開的頂點色】建築的幾何有索引，展開回每個三角形三個頂點再比 */
  it('房子的頂點色相同', () => {
    const g = createFloraGeometries()
    const rows: string[] = []
    for (const k of ['barn', 'barnTar', 'church', 'house', 'houseSlate'] as const) {
      const flat = g[k].toNonIndexed()
      const col = flat.getAttribute('color').array as Float32Array
      flat.dispose()
      rows.push(k + ':' + Array.from(col, (v) => String(v)).join(','))
    }
    disposeFloraGeometries(g)
    expect(hash(rows.join('\n'))).toBe('fb878434')
  })

  it('夏季的樹冠色相同', () => {
    expect(FLORA_COLORS.summer).toEqual({ broadLeaf: 0x3f5233, conifer: 0x2f4530, bushLeaf: 0x33452c })
  })
})
