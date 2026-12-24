import { beforeAll, describe, expect, it } from 'vitest'
import { fieldGlsl, fieldGlslWithRows } from '../../src/render/fieldShaders'
import { buildGroundDetail } from '../../src/render/groundDetail'

const SIZE = 512

describe('地面細節的貼圖', () => {
  let data: Uint8Array
  beforeAll(() => { data = buildGroundDetail() })
  const at = (layer: number, x: number, y: number, ch: number): number =>
    data[(layer * SIZE * SIZE + y * SIZE + x) * 4 + ch]!

  it('每一層的坡度與深淺平均是 0：遠處淡成平均色時明暗與色調不變', () => {
    for (let layer = 0; layer < 4; layer++) {
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) sum += at(layer, x, y, ch)
        expect(Math.abs(sum / (SIZE * SIZE) - 127.5), `層 ${layer} 通道 ${ch}`).toBeLessThan(1.5)
      }
    }
  })

  it('左右、上下接得起來：跨過邊界的落差與裡面相鄰兩格的差不多', () => {
    for (let layer = 0; layer < 4; layer++) {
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
  const rows = fieldGlslWithRows(plain)

  it('只多寫 fieldRow：拿掉那幾行，剩下的與原來逐字相同', () => {
    expect(rows.split('\n').filter((l) => !l.includes('fieldRow')).join('\n')).toBe(plain)
  })

  it('空地與樹籬底下沒有行', () => {
    expect(rows).toContain('if (isOpenParcel(parcel, fh)) {\n    fieldRow.w = 0.0;')
    expect(rows).toContain('fieldRow.w *= 1.0 - hedgeCover;')
  })
})
