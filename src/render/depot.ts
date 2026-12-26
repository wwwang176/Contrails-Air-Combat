import { BufferAttribute, BufferGeometry, Color } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GROUND_UNITS } from '../specs/ground'
import { groundGeometry } from './geometry/ground'
import { PARKED_VEHICLES_KEY, type PlacedVehicle } from './parkedVehicles'
import { footprint, FOOTPRINTS_KEY } from './contactShade'
import { markStructures, STRUCTURE } from './structureDetail'
import type { CrateField, ParkedVehicle } from '../world/depot'

/**
 * # 補給場的佈景
 *
 * 木箱堆與停著不動的車，**沒有命中盒**，木箱合併成一顆網格 ——
 * 與洛伊納廠區的佈景同一個性質：子彈與炸彈穿過去落到地面。雷伊泰的灘頭與
 * Y-29 的營區共用。
 *
 * 【木箱是一個個立方體】每一堆由種子決定：格子上一疊一疊，1～3 層、每層略小
 * 一點、各自偏一點角度；每隔幾排留一條走道；偶爾一大塊蓋帆布的堆。顏色在
 * 幾種木箱色裡挑、每一箱再深淺抖一點 —— 從空中看是一片斑駁的補給場，不是
 * 一塊色塊。
 *
 * 【車子不併進來】併成一顆就沒辦法各自照距離換高低模。這裡只把擺位記在 `userData`，
 * 由 `createStaticScenery` 交給 `parkedVehicles.ts` 畫；腳下的暗影仍在這裡算，要讀車身的
 * 大小。**樣板要先載** —— 與地面目標同一個前提。
 */

/** 木箱的格距，m */
const CELL = 2.6
/** 一格放一疊的機率 */
const FILL = 0.78
/** 每隔幾排、幾欄留一條走道 */
const AISLE_ROW = 5
const AISLE_COL = 6
/** 蓋帆布的大堆佔幾成 */
const TARP = 0.07
/** 木箱色：漆成橄欖綠的、原木色、深褐、灰綠 */
const CRATE_COLORS = [0x5b5a3a, 0x8a7650, 0x4a4632, 0x676b4e, 0x7a6a48]
const TARP_COLOR = 0x6f6a50

/** 種子進、序列出（與 `world/leyte.ts` 的 `makeRand` 同一個 LCG） */
function lcg(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 一個立方體的 12 個三角形（36 個頂點），繞 Y 轉 `yaw`，底面中心在 (x, y, z) */
function pushBox(
  pos: number[], col: number[], c: Color,
  x: number, y: number, z: number, w: number, h: number, d: number, yaw: number,
): void {
  const cs = Math.cos(yaw), sn = Math.sin(yaw)
  const hw = w / 2, hd = d / 2
  // 8 個角：i 的位元 0 = x 正、1 = y 上、2 = z 正
  const cx = new Array<number>(8), cy = new Array<number>(8), cz = new Array<number>(8)
  for (let i = 0; i < 8; i++) {
    const lx = i & 1 ? hw : -hw
    const lz = i & 4 ? hd : -hd
    cx[i] = x + lx * cs + lz * sn
    cy[i] = y + (i & 2 ? h : 0)
    cz[i] = z - lx * sn + lz * cs
  }
  // 六個面，每面兩個三角形，逆時針朝外
  const faces = [
    [0, 4, 6, 2], [1, 3, 7, 5], // −x、+x
    [0, 1, 5, 4], [2, 6, 7, 3], // 底、頂
    [0, 2, 3, 1], [4, 5, 7, 6], // −z、+z
  ]
  for (const [a, b, e, f] of faces) {
    for (const k of [a!, b!, e!, a!, e!, f!]) {
      pos.push(cx[k]!, cy[k]!, cz[k]!)
      col.push(c.r, c.g, c.b)
    }
  }
}

const C = /* @__PURE__ */ new Color()

/** 一堆補給裡的木箱，寫進 pos／col */
function crates(
  dump: CrateField, heightAt: (x: number, z: number) => number, pos: number[], col: number[], marks: number[],
): void {
  const rand = lcg(dump.seed)
  const h = dump.heading
  // 深（沿 heading）與寬（右手）兩個方向
  const fx = -Math.sin(h), fz = -Math.cos(h)
  const rx = Math.cos(h), rz = -Math.sin(h)
  const cols = Math.max(1, Math.floor(dump.width / CELL))
  const rows = Math.max(1, Math.floor(dump.depth / CELL))
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const lat = (i - (cols - 1) / 2) * CELL
      const dep = (j - (rows - 1) / 2) * CELL
      // 亂數每一格都抽固定的次數，走道與空格才不會讓後面的格子整片換樣子
      const r0 = rand(), r1 = rand(), r2 = rand(), r3 = rand(), r4 = rand(), r5 = rand()
      if (dump.lane > 0 && Math.abs(lat) < dump.lane / 2) continue
      if (j % AISLE_ROW === AISLE_ROW - 1 || i % AISLE_COL === AISLE_COL - 1) continue
      if (r0 > FILL) continue
      const x = dump.x + rx * lat + fx * dep + (r1 - 0.5) * 0.5
      const z = dump.z + rz * lat + fz * dep + (r2 - 0.5) * 0.5
      const y = heightAt(x, z)
      const yaw = h + (r3 - 0.5) * 0.3
      if (r4 < TARP) {
        // 蓋帆布的大堆：兩格大、扁一點
        C.setHex(TARP_COLOR).multiplyScalar(0.92 + 0.16 * r5)
        pushBox(pos, col, C, x, y, z, CELL * 1.8, 1.5 + r5 * 0.6, CELL * 1.8, yaw)
        footprint(marks, { x, y, z, yaw, halfX: CELL * 0.9, halfZ: CELL * 0.9, height: 1.8 }, heightAt)
        continue
      }
      const base = CRATE_COLORS[Math.floor(r5 * CRATE_COLORS.length)]!
      let w = 1.3 + 0.8 * r1
      let d = 1.1 + 0.7 * r2
      let top = y
      footprint(marks, { x, y, z, yaw, halfX: w / 2, halfZ: d / 2, height: 1.5 }, heightAt)
      const layers = r4 < 0.35 ? 1 : r4 < 0.8 ? 2 : 3
      for (let k = 0; k < layers; k++) {
        const bh = 0.8 + 0.35 * rand()
        C.setHex(base).multiplyScalar(0.9 + 0.2 * rand())
        pushBox(pos, col, C, x + (rand() - 0.5) * 0.3, top, z + (rand() - 0.5) * 0.3, w, bh, d, yaw + (rand() - 0.5) * 0.25)
        top += bh
        w *= 0.88
        d *= 0.88
      }
    }
  }
}

/**
 * 木箱堆加上呼叫端自己的零件，併成一顆網格；停著的車只記擺位。**每次建一份新的** ——
 * 呼叫端 dispose 的是它自己的那份。
 *
 * @param heightAt 地面高度（畫出來的那一份，與撞地同一個高度場）
 * @param extra 已經擺好位置的零件：非索引、只有 position／color／normal。
 *   這裡會 dispose 它們
 */
export function buildDepot(
  fields: readonly CrateField[], vehicles: readonly ParkedVehicle[],
  heightAt: (x: number, z: number) => number,
  extra: readonly BufferGeometry[] = [],
): BufferGeometry {
  const pos: number[] = []
  const col: number[] = []
  const marks: number[] = []
  for (const d of fields) crates(d, heightAt, pos, col, marks)
  const boxes = new BufferGeometry()
  boxes.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  boxes.setAttribute('color', new BufferAttribute(new Float32Array(col), 3))
  boxes.computeVertexNormals()
  markStructures(boxes, STRUCTURE.crate)

  const parts: BufferGeometry[] = [boxes]
  const placed: PlacedVehicle[] = []
  for (const v of vehicles) {
    const unit = GROUND_UNITS.find((u) => u.id === v.unit)!
    const g = groundGeometry(unit)
    if (g.boundingBox === null) g.computeBoundingBox()
    const b = g.boundingBox!
    const y = heightAt(v.x, v.z)
    placed.push({ unit: v.unit, x: v.x, y, z: v.z, heading: v.heading })
    footprint(marks, {
      x: v.x, y, z: v.z, yaw: v.heading, halfX: (b.max.x - b.min.x) / 2, halfZ: (b.max.z - b.min.z) / 2, height: b.max.y,
    }, heightAt)
  }
  for (const g of extra) {
    // 每一件自己的最低點就是地面
    marks.push(...markStructures(g, STRUCTURE.hut))
    parts.push(g)
  }
  const merged = mergeGeometries(parts)
  if (merged === null) throw new Error('補給場佈景合併失敗 —— 屬性不一致')
  for (const p of parts) p.dispose()
  merged.userData[FOOTPRINTS_KEY] = marks
  merged.userData[PARKED_VEHICLES_KEY] = placed
  merged.computeBoundingSphere()
  return merged
}
