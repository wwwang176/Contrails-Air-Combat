import { BufferAttribute, BufferGeometry } from 'three'

/**
 * 每一個屬性都逐位元相同的頂點併成一個，改用索引。畫出來的每個像素都不變，
 * 只是顯示卡少存、少算一些頂點。回傳新的幾何；`g` 不能已經有索引，屬性都要是 `Float32Array`。
 */
export function weldVertices(g: BufferGeometry): BufferGeometry {
  if (g.index !== null) throw new Error('併頂點：幾何已經有索引')
  const names = Object.keys(g.attributes)
  const count = g.getAttribute('position').count
  const sources = names.map((name) => {
    const a = g.getAttribute(name)
    if (!(a instanceof BufferAttribute) || !(a.array instanceof Float32Array)) throw new Error(`併頂點：屬性 ${name} 不是 Float32Array`)
    return { name, size: a.itemSize, data: a.array, bits: new Uint32Array(a.array.buffer, a.array.byteOffset, a.array.length) }
  })
  // 開放定址的雜湊表，存「第幾個留下來的頂點 + 1」；大小是二的次方，最多半滿
  const mask = 2 ** Math.ceil(Math.log2(Math.max(2, count * 2))) - 1
  const table = new Uint32Array(mask + 1)
  const kept = new Uint32Array(count), index = new Uint32Array(count)
  let used = 0
  const same = (a: number, b: number): boolean => {
    for (const { size, bits } of sources) for (let c = 0; c < size; c++) if (bits[a * size + c] !== bits[b * size + c]) return false
    return true
  }
  for (let i = 0; i < count; i++) {
    let h = 0
    for (const { size, bits } of sources) for (let c = 0; c < size; c++) {
      h = Math.imul(h ^ bits[i * size + c]!, 0x9e3779b1)
      h ^= h >>> 15
    }
    let slot = h & mask
    while (table[slot] !== 0 && !same(kept[table[slot]! - 1]!, i)) slot = (slot + 1) & mask
    if (table[slot] === 0) {
      kept[used] = i
      table[slot] = ++used
    }
    index[i] = table[slot]! - 1
  }
  const out = new BufferGeometry()
  for (const { name, size, data } of sources) {
    const to = new Float32Array(used * size)
    for (let v = 0; v < used; v++) for (let c = 0; c < size; c++) to[v * size + c] = data[kept[v]! * size + c]!
    out.setAttribute(name, new BufferAttribute(to, size))
  }
  out.setIndex(new BufferAttribute(used <= 65535 ? Uint16Array.from(index) : index, 1))
  return out
}
