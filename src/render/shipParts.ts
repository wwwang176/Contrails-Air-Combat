import type { BufferGeometry } from 'three'

/**
 * 零件的一種：它的色階，與認它的框。框量的是零件重心（艦體座標，m）；`x` 比的是
 * |x|，兩舷對稱的零件寫一個框就好。`dx`／`dy`／`dz` 量的是零件外框的長寬高 ——
 * 同一種零件散在船上各處、位置不規則時（航艦走廊上的機砲），認尺寸比認位置穩。
 * 省略的條件不限。
 */
export interface ShipPartBox {
  readonly x?: readonly [number, number]
  readonly y?: readonly [number, number]
  readonly z?: readonly [number, number]
  readonly dx?: readonly [number, number]
  readonly dy?: readonly [number, number]
  readonly dz?: readonly [number, number]
}

export interface ShipPartKind {
  readonly name: string
  /** 畫面上的明暗倍率（sRGB）。寫進頂點色時換成線性，見 `partTones` */
  readonly tone: number
  readonly boxes: readonly ShipPartBox[]
}

/** 第 `p` 塊零件落在哪一種的框裡；依表的順序取第一個，都不在回 null */
export function shipPartKind(
  kinds: readonly ShipPartKind[], parts: ShipParts, p: number,
): ShipPartKind | null {
  const c = parts.centroid
  const e = parts.extent
  const ax = Math.abs(c[p * 3]!)
  const inRange = (v: number, r: readonly [number, number] | undefined) =>
    r === undefined || (v >= r[0] && v <= r[1])
  for (const k of kinds) {
    for (const b of k.boxes) {
      if (inRange(ax, b.x) && inRange(c[p * 3 + 1]!, b.y) && inRange(c[p * 3 + 2]!, b.z)
        && inRange(e[p * 3]!, b.dx) && inRange(e[p * 3 + 1]!, b.dy) && inRange(e[p * 3 + 2]!, b.dz)) {
        return k
      }
    }
  }
  return null
}

export interface ShipParts {
  /** 零件數 */
  readonly count: number
  /** 第 i 個三角形屬於第幾塊 */
  readonly of: Int32Array
  /** 每一塊的重心，xyz 連排 */
  readonly centroid: Float64Array
  /** 每一塊外框的長寬高，xyz 連排 */
  readonly extent: Float64Array
  /** 每一塊外框的最小角，xyz 連排 */
  readonly origin: Float64Array
}

/**
 * 把幾何拆成零件：共用頂點（位置相同）連在一起的三角形是一塊。**幾何要是沒有索引的。**
 * 塊的編號依第一次出現的三角形排，同一份幾何每次結果相同。
 */
export function shipParts(geo: BufferGeometry): ShipParts {
  if (geo.index !== null) throw new Error('拆零件要沒有索引的幾何')
  const pos = geo.getAttribute('position')
  const n = pos.count
  // 位置相同的頂點合成一個節點，再用併查集把三角形連起來
  const ids = new Map<string, number>()
  const node = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const k = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`
    let id = ids.get(k)
    if (id === undefined) { id = ids.size; ids.set(k, id) }
    node[i] = id
  }
  const parent = new Int32Array(ids.size)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const find = (a: number): number => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]! }
    return a
  }
  for (let i = 0; i + 2 < n; i += 3) {
    const a = find(node[i]!)
    parent[find(node[i + 1]!)] = a
    parent[find(node[i + 2]!)] = a
  }
  // 併查集的根 → 塊的編號；每一塊的頂點數、座標和與外框
  const slot = new Map<number, number>()
  const of = new Int32Array(Math.floor(n / 3))
  const sums: number[] = []
  const verts: number[] = []
  const lo: number[] = []
  const hi: number[] = []
  for (let i = 0; i + 2 < n; i += 3) {
    const r = find(node[i]!)
    let p = slot.get(r)
    if (p === undefined) {
      p = slot.size
      slot.set(r, p)
      sums.push(0, 0, 0)
      verts.push(0)
      lo.push(Infinity, Infinity, Infinity)
      hi.push(-Infinity, -Infinity, -Infinity)
    }
    of[i / 3] = p
    for (let k = 0; k < 3; k++) {
      const v = [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)]
      for (let a = 0; a < 3; a++) {
        sums[p * 3 + a]! += v[a]!
        if (v[a]! < lo[p * 3 + a]!) lo[p * 3 + a] = v[a]!
        if (v[a]! > hi[p * 3 + a]!) hi[p * 3 + a] = v[a]!
      }
    }
    verts[p]! += 3
  }
  const centroid = new Float64Array(slot.size * 3)
  const extent = new Float64Array(slot.size * 3)
  const origin = new Float64Array(lo)
  for (let p = 0; p < slot.size; p++) {
    for (let a = 0; a < 3; a++) {
      centroid[p * 3 + a] = sums[p * 3 + a]! / verts[p]!
      extent[p * 3 + a] = hi[p * 3 + a]! - lo[p * 3 + a]!
    }
  }
  return { count: slot.size, of, centroid, extent, origin }
}

/**
 * 每一塊零件依種類的色階，逐頂點、rgb 同值，給頂點色用。**幾何要是沒有索引的。**
 *
 * 【為什麼要深淺】Measure 21 整艘同一個色，低多邊形的方塊零件疊在一起就糊成一團。
 * 依種類給色階，艦橋、甲板室、砲、射控才分得開。
 *
 * 【認不出來就丟】漏了一種的話那一塊靜靜地維持原色，看起來像忘了塗。`label` 是
 * 丟錯時說是哪一個網格。
 *
 * 【頂點色是線性的】它在著色器裡與線性的材質色相乘，直接寫 1.4 的話畫面上只亮
 * 16%。寫 `tone^2.2`，畫面上的明暗才是 `tone` 倍。
 *
 * 載入期跑一次，不在熱路徑上。
 */
export function partTones(
  geo: BufferGeometry, kinds: readonly ShipPartKind[], label: string, parts: ShipParts = shipParts(geo),
): Float32Array {
  const tone = new Float32Array(parts.count)
  for (let p = 0; p < parts.count; p++) {
    const k = shipPartKind(kinds, parts, p)
    if (k === null) {
      const f = (a: Float64Array) => [0, 1, 2].map((i) => a[p * 3 + i]!.toFixed(1)).join(', ')
      throw new Error(`${label} 的第 ${p} 塊零件（重心 ${f(parts.centroid)}、長寬高 ${f(parts.extent)}）認不出種類`)
    }
    tone[p] = Math.pow(k.tone, 2.2)
  }
  const n = geo.getAttribute('position').count
  const out = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const t = tone[parts.of[Math.floor(i / 3)]!]!
    out[i * 3] = t; out[i * 3 + 1] = t; out[i * 3 + 2] = t
  }
  return out
}
