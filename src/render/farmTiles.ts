import { BufferAttribute, BufferGeometry } from 'three'
import type { HeightFieldData } from '../world/heightfield'
import { writeFieldNormal } from './groundGeometry'
import type { TerrainLevel } from './terrainBatch'

/**
 * # 農地的地面網格：切塊，每一塊備好幾級粗細
 *
 * 遠處的格子比一個像素還小，而地面的片段著色器是全場最貴的：多重取樣在每一條三角形邊上
 * 都要多算一次，三角形越碎越慢。遠的塊改畫粗的那一級。哪一級由 `terrainBatch.ts` 照誤差
 * 在畫面上的大小挑。
 *
 * 【粗的那幾級整塊壓低，不高過第 0 級】河面、公路、村子的地面、暗影都照 `field` 的高度
 * 貼著地。粗網格在任何一點比它高，那一段路或河就被蓋掉。
 *
 * 【四邊往下掛一圈裙邊】相鄰兩塊的級數不同時邊對不齊，沒有裙邊會看穿地面。
 */

/** 每一級取幾格一個頂點。每一個都要整除塊的格數 */
export const FARM_STEPS = [1, 3, 5, 15] as const

/** 比過粗細的誤差之後，裙邊再多垂多少，m：蓋住內插的捨入 */
const SKIRT_MARGIN = 0.5

interface TileError {
  /** 粗網格最多高過 `field` 多少，m。整塊壓低這麼多 */
  readonly over: number
  /** 壓低之後最多比 `field` 低多少，m */
  readonly error: number
}

/**
 * 粗網格的誤差。只比格點就夠：粗的對角線與細的同方向，粗三角形的每一條邊都沿著細的邊走，
 * 兩個面的高度差在格點之間是線性的
 */
function tileError(field: HeightFieldData, c0: number, r0: number, n: number, step: number): TileError {
  const { size, data } = field
  let over = 0, under = 0
  for (let j = 0; j <= n; j++) {
    const rj = Math.min(n - step, j - j % step), tz = (j - rj) / step
    const i0 = (r0 + rj) * size, i1 = (r0 + rj + step) * size
    for (let i = 0; i <= n; i++) {
      const ci = Math.min(n - step, i - i % step), tx = (i - ci) / step
      const c = c0 + ci
      const h10 = data[i0 + c + step]!, h01 = data[i1 + c]!
      // 對角線與 `heightfield.ts` 的 `sample` 同一個方向
      const h = tx + tz <= 1
        ? data[i0 + c]! + (h10 - data[i0 + c]!) * tx + (h01 - data[i0 + c]!) * tz
        : data[i1 + c + step]! + (h01 - data[i1 + c + step]!) * (1 - tx) + (h10 - data[i1 + c + step]!) * (1 - tz)
      const d = h - data[(r0 + j) * size + c0 + i]!
      if (d > over) over = d
      else if (-d > under) under = -d
    }
  }
  return { over, error: over + under }
}

/**
 * 一塊地的一級。第 0 級的頂點高度就是 `field.data` 那一個，撞地判定查的也是它。
 * 前 (n/step + 1)² 個頂點是地面，之後是裙邊。`skirt` = 0 時不掛裙邊
 */
function buildTile(
  field: HeightFieldData, c0: number, r0: number, n: number, step: number, drop: number, skirt: number,
): BufferGeometry {
  const { size, cell, data } = field
  const half = (size - 1) / 2
  const m = n / step, nv = m + 1
  const rim = skirt > 0 ? 4 * nv : 0
  const positions = new Float32Array((nv * nv + rim) * 3)
  const normals = new Float32Array((nv * nv + rim) * 3)
  const one = [0, 0, 0] as unknown as Float32Array
  const reach = step >> 1
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nv; i++) {
      const col = c0 + i * step, row = r0 + j * step, v = (j * nv + i) * 3
      positions[v] = (col - half) * cell
      positions[v + 1] = data[row * size + col]! - drop
      positions[v + 2] = (row - half) * cell
      // 粗的頂點取它管的那一片的平均坡向。只取一點的話，換級時整塊的明暗會跳
      let x = 0, y = 0, z = 0
      for (let dj = -reach; dj <= reach; dj++) {
        for (let di = -reach; di <= reach; di++) {
          writeFieldNormal(field, Math.max(0, Math.min(size - 1, col + di)),
            Math.max(0, Math.min(size - 1, row + dj)), one, 0)
          x += one[0]!; y += one[1]!; z += one[2]!
        }
      }
      const len = Math.hypot(x, y, z)
      normals[v] = x / len
      normals[v + 1] = y / len
      normals[v + 2] = z / len
    }
  }

  // 【對角線的方向必須跟著 heightfield.ts 的 sample】那裡是 a,c,b 與 b,c,d，
  // 對角線是 b–c。動了這裡就要動那裡，否則格子內部兩份會分家 ——
  // 而只比頂點的測試抓不到那件事
  const indices = new Uint32Array(m * m * 6 + (rim > 0 ? 4 * m * 6 : 0))
  let k = 0
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) {
      const a = j * nv + i, b = a + 1, c = a + nv, d = c + 1
      indices[k++] = a; indices[k++] = c; indices[k++] = b
      indices[k++] = b; indices[k++] = c; indices[k++] = d
    }
  }
  if (rim > 0) {
    // 四邊各走一趟，方向讓裙邊的正面朝塊外：站在塊裡看不到它，背面剔除掉
    const edges = [[0, 1], [m, nv], [m * nv + m, -1], [m * nv, -nv]] as const
    let v = nv * nv
    for (const [start, stride] of edges) {
      for (let i = 0; i < nv; i++, v++) {
        const top = start + i * stride
        for (let q = 0; q < 3; q++) {
          positions[v * 3 + q] = positions[top * 3 + q]!
          normals[v * 3 + q] = normals[top * 3 + q]!
        }
        positions[v * 3 + 1]! -= skirt
        if (i === m) continue
        indices[k++] = top; indices[k++] = top + stride; indices[k++] = v
        indices[k++] = top + stride; indices[k++] = v + 1; indices[k++] = v
      }
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(positions, 3))
  geo.setIndex(new BufferAttribute(indices, 1))
  geo.setAttribute('normal', new BufferAttribute(normals, 3))
  geo.computeBoundingSphere()
  return geo
}

/** 整片農地：`tiles`² 塊，每一塊由細到粗 `FARM_STEPS` 那幾級 */
export function buildFarmTiles(field: HeightFieldData, tiles: number): TerrainLevel[][] {
  const n = (field.size - 1) / tiles
  const at = (i: number, j: number): number => j * tiles + i
  const errors: TileError[][] = []
  for (let j = 0; j < tiles; j++) {
    for (let i = 0; i < tiles; i++) {
      let floor = 0
      errors.push(FARM_STEPS.map((step) => {
        if (step === 1) return { over: 0, error: 0 }
        const e = tileError(field, i * n, j * n, n, step)
        // 粗一級的誤差不小於細一級：挑級數時一路往粗的走，遇到不合格就停
        floor = Math.max(floor, e.error)
        return { over: e.over, error: floor }
      }))
    }
  }
  const out: TerrainLevel[][] = []
  const coarsest = FARM_STEPS.length - 1
  for (let j = 0; j < tiles; j++) {
    for (let i = 0; i < tiles; i++) {
      // 縫最深是鄰塊壓得最低的那一級；平地全部是 0，不必掛裙邊
      let deepest = 0
      for (const [di, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di, nj = j + dj
        if (ni >= 0 && ni < tiles && nj >= 0 && nj < tiles) deepest = Math.max(deepest, errors[at(ni, nj)]![coarsest]!.error)
      }
      const skirt = deepest > 0 ? deepest + SKIRT_MARGIN : 0
      out.push(FARM_STEPS.map((step, k) => {
        const e = errors[at(i, j)]![k]!
        return { geometry: buildTile(field, i * n, j * n, n, step, e.over, skirt), error: e.error, span: step * field.cell }
      }))
    }
  }
  return out
}
