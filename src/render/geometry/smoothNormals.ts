import { BufferAttribute, type BufferGeometry } from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** 位置相同的判定格，m。小於它的差當成同一點 */
const SAME_POINT = 1e-4

/**
 * 外殼法線平滑的折角門檻，度；飛機、車輛、地面砲共用。機身截面、砲管相鄰兩面的夾角在這以下
 * （圓弧）平滑；翼根、前後緣、鋼板的折角比它尖，保留硬邊
 */
export const CREASE_DEG = 50

/**
 * 低模的法線在緩折處平滑：兩個面的夾角小於 `creaseDeg` 時，共用的角取兩面法線的平均；
 * 更尖的折保留硬邊。平的面因此照光、反射都像一片曲面，不會一面一面跳。
 *
 * - **依面積加權**：每個面以面積計入。等權的話，大面旁邊一條細長三角形把角拉得跟大面一樣
 *   多，那個角會亮一塊或暗一塊
 * - **朝向照檔案的法線**：繞向反了的面（匯出常見）以叉積算是朝內的，照檔案的法線翻回來；
 *   否則它被排除在鄰面的平均之外，自己也變暗
 * - **零面積的面**：沒有朝向。留檔案的法線，沒有就給朝上 —— 零向量在著色器裡正規化成
 *   NaN，經過光暈會把整個畫面抹黑
 *
 * - **`fadeDeg`**：門檻前後這麼多度之間逐漸由平滑過渡到硬邊。一條長稜的夾角在門檻上下飄的話，
 *   單一門檻會讓它一段平滑一段硬，交界的長三角形上拉出一片亮斑
 *
 * 回傳新的幾何；輸入有索引的話回傳也有索引（屬性全同的頂點共用）。只在載入時跑
 */
export function smoothNormals(g: BufferGeometry, creaseDeg: number, fadeDeg = 0): BufferGeometry {
  const flat = g.index !== null ? g.toNonIndexed() : g.clone()
  const pos = flat.getAttribute('position')
  const own = flat.getAttribute('normal') as BufferAttribute | undefined
  const faces = Math.floor(pos.count / 3)
  const RAD = Math.PI / 180
  /** 兩面夾角的餘弦 → 另一面計入多少 */
  const share = (dot: number): number => {
    if (fadeDeg <= 0) return dot < Math.cos(creaseDeg * RAD) ? 0 : 1
    const t = Math.min(1, Math.max(0, (creaseDeg + fadeDeg - Math.acos(Math.min(1, Math.max(-1, dot))) / RAD) / (2 * fadeDeg)))
    return t * t * (3 - 2 * t)
  }

  // 每個面：面積加權的法線（長度是面積的兩倍）與單位法線
  const area = new Float64Array(faces * 3)
  const unit = new Float64Array(faces * 3)
  for (let f = 0; f < faces; f++) {
    const i = 3 * f
    const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i)
    const bx = pos.getX(i + 1) - ax, by = pos.getY(i + 1) - ay, bz = pos.getZ(i + 1) - az
    const cx = pos.getX(i + 2) - ax, cy = pos.getY(i + 2) - ay, cz = pos.getZ(i + 2) - az
    let nx = by * cz - bz * cy
    let ny = bz * cx - bx * cz
    let nz = bx * cy - by * cx
    if (own !== undefined) {
      let d = 0
      for (let k = i; k < i + 3; k++) d += nx * own.getX(k) + ny * own.getY(k) + nz * own.getZ(k)
      if (d < 0) { nx = -nx; ny = -ny; nz = -nz }
    }
    area[i] = nx; area[i + 1] = ny; area[i + 2] = nz
    const l = Math.hypot(nx, ny, nz) || 1
    unit[i] = nx / l; unit[i + 1] = ny / l; unit[i + 2] = nz / l
  }

  // 同一點上的角
  const at = new Map<string, number[]>()
  const keyOf = (i: number): string =>
    `${Math.round(pos.getX(i) / SAME_POINT)},${Math.round(pos.getY(i) / SAME_POINT)},${Math.round(pos.getZ(i) / SAME_POINT)}`
  for (let i = 0; i < faces * 3; i++) {
    const k = keyOf(i)
    const list = at.get(k)
    if (list === undefined) at.set(k, [i])
    else list.push(i)
  }

  const normal = new Float32Array(pos.count * 3)
  const counted = new Set<number>()
  for (let i = 0; i < faces * 3; i++) {
    const f = Math.floor(i / 3) * 3
    let x = 0, y = 0, z = 0
    counted.clear()
    for (const j of at.get(keyOf(i))!) {
      const h = Math.floor(j / 3) * 3
      // 退化的細三角形可能有兩個角落在同一點：同一個面只算一次
      if (counted.has(h)) continue
      counted.add(h)
      const w = share(unit[f]! * unit[h]! + unit[f + 1]! * unit[h + 1]! + unit[f + 2]! * unit[h + 2]!)
      if (w === 0) continue
      x += area[h]! * w; y += area[h + 1]! * w; z += area[h + 2]! * w
    }
    const l = Math.hypot(x, y, z)
    if (l > 1e-12) {
      normal[3 * i] = x / l; normal[3 * i + 1] = y / l; normal[3 * i + 2] = z / l
    } else if (own !== undefined && Math.hypot(own.getX(i), own.getY(i), own.getZ(i)) > 0.5) {
      normal[3 * i] = own.getX(i); normal[3 * i + 1] = own.getY(i); normal[3 * i + 2] = own.getZ(i)
    } else {
      normal[3 * i + 1] = 1
    }
  }
  flat.setAttribute('normal', new BufferAttribute(normal, 3))
  if (g.index === null) return flat
  const out = mergeVertices(flat)
  flat.dispose()
  return out
}
