import { BufferAttribute, type BufferGeometry, type Vector3 } from 'three'

/**
 * # 車輛與地面砲的表面：每個頂點的資料與遮蔽的體積
 *
 * 表面的質感由著色器照模型座標算（`render/groundSkin.ts`），這裡給它三樣東西：
 *
 * - `skinAt`：頂點在**整台靜止姿勢**的位置（m）。砲塔拆開、轉動都不變，花紋跟著零件走
 * - `skinKind`：（表面種類，體積圖的第幾格）
 * - 體積：整台佔住的空間，著色器從它讀出凹處的暗部與外露的稜邊。載入時由幾何算出來，換模型不必另外處理；
 *   另外兩個通道是登記的使用痕跡（`SkinStain`）
 */

/** 表面的種類。烤漆依底漆分兩種：冬季的白漆磨掉之後露出來的是底漆 */
export const SKIN = { green: 0, yellow: 1, steel: 2, track: 3, tire: 4, canvas: 5, glass: 6 } as const

/** GLB 材質名 → 表面種類。表裡沒有的當綠色烤漆 */
export const SKIN_OF_MATERIAL: Readonly<Record<string, number>> = {
  LP_ArmorGreen: SKIN.green,
  LP_TruckGreen: SKIN.green,
  LP_GunGrey: SKIN.yellow,
  LP_Steel: SKIN.steel,
  LP_Track: SKIN.track,
  LP_Tire: SKIN.tire,
  LP_Canvas: SKIN.canvas,
  LP_Glass: SKIN.glass,
}

/** 一格體積的大小（x、y、z 各幾個格子）；整張圖橫、直各排幾格 */
export const SKIN_VOLUME = { x: 48, y: 24, z: 64, columns: 4, rows: 4 } as const
export const SKIN_CELLS = SKIN_VOLUME.columns * SKIN_VOLUME.rows
/** 模型四周留的空白，m。要大於著色器往外探的距離 */
const MARGIN = 0.5

/** 版面掛在幾何 `userData` 的這個鍵。低模與它的正式模型是同一份 */
export const SKIN_LAYOUT_KEY = 'skinLayout'

/**
 * 使用痕跡的一塊：從 `from` 到 `to` 的線段周圍 `radius` 以內，越靠近線段越重。座標是整台靜止姿勢的模型座標，m。
 * 兩種都給的地方是油污：黑而且有光澤
 */
export interface SkinStain {
  readonly from: readonly [number, number, number]
  readonly to: readonly [number, number, number]
  readonly radius: number
  /** 燻黑與油污，0…1：砲口、砲閂 */
  readonly grime?: number
  /** 磨損，0…1：踩踏的平台與腳架、手摸的把手與裝填的地方 */
  readonly wear?: number
}

/** 一支 GLB 的體積：第幾格、格子原點的模型座標、格子邊長（m） */
export interface GroundSkinLayout {
  readonly cell: number
  readonly origin: readonly [number, number, number]
  readonly step: number
  /** 泥巴濺多高，m。有履帶或輪子的才會濺高 */
  readonly mud: number
  readonly stains: readonly SkinStain[]
}

export function groundSkinLayout(
  min: Vector3, max: Vector3, cell: number, drives: boolean, stains: readonly SkinStain[] = [],
): GroundSkinLayout {
  if (cell < 0 || cell >= SKIN_CELLS) throw new Error(`車輛的體積圖只有 ${SKIN_CELLS} 格，第 ${cell} 格排不下`)
  const V = SKIN_VOLUME
  const step = Math.max(
    (max.x - min.x + 2 * MARGIN) / V.x, (max.y - min.y + 2 * MARGIN) / V.y, (max.z - min.z + 2 * MARGIN) / V.z)
  return {
    cell, step, stains, mud: drives ? 1 : 0.3,
    origin: [(min.x + max.x - V.x * step) / 2, min.y - MARGIN, (min.z + max.z - V.z * step) / 2],
  }
}

/** 寫 `skinAt`、`skinKind`。要在拆砲塔之前呼叫 */
export function applySkin(geo: BufferGeometry, kind: number, L: GroundSkinLayout): void {
  const n = geo.getAttribute('position').count
  geo.setAttribute('skinAt', geo.getAttribute('position').clone())
  const k = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    k[i * 2] = kind
    k[i * 2 + 1] = L.cell
  }
  geo.setAttribute('skinKind', new BufferAttribute(k, 2))
}

/** 沿一個軸的移動平均，半徑 `r` 格；超出範圍的當作最邊上那一格 */
function blur(src: Float32Array, n: readonly number[], axis: number, r: number): Float32Array {
  const out = new Float32Array(src.length)
  const stride = axis === 0 ? 1 : axis === 1 ? n[0]! : n[0]! * n[1]!
  const len = n[axis]!
  const w = 1 / (2 * r + 1)
  for (let i = 0; i < src.length; i++) {
    const at = Math.floor(i / stride) % len
    if (at !== 0) continue
    let sum = 0
    const read = (k: number): number => src[i + Math.min(len - 1, Math.max(0, k)) * stride]!
    for (let k = -r; k <= r; k++) sum += read(k)
    for (let k = 0; k < len; k++) {
      out[i + k * stride] = sum * w
      sum += read(k + r + 1) - read(k - r)
    }
  }
  return out
}

/**
 * 一台的四個通道（0…255）：近處（約 0.15 m）與附近（約 0.5 m）有多滿、燻黑與油污、磨損。
 * 模型是空殼，外面淹不到的格子算實心；地面（y < 0）也算實心，車底與輪子旁邊才會暗。
 *
 * @param parts 這一台的每一塊幾何，讀 `skinAt`（靜止姿勢）；三個頂點一個三角形、不共用頂點
 */
export function skinVolume(parts: readonly BufferGeometry[], L: GroundSkinLayout): Uint8Array {
  const n = [SKIN_VOLUME.x, SKIN_VOLUME.y, SKIN_VOLUME.z] as const
  const total = n[0] * n[1] * n[2]
  const [ox, oy, oz] = L.origin
  // 0 = 還不知道、1 = 模型的表面、2 = 外面
  const grid = new Uint8Array(total)
  for (const g of parts) {
    const p = g.getAttribute('skinAt').array
    for (let t = 0; t + 8 < p.length; t += 9) {
      const ax = p[t]!, ay = p[t + 1]!, az = p[t + 2]!
      const ux = p[t + 3]! - ax, uy = p[t + 4]! - ay, uz = p[t + 5]! - az
      const vx = p[t + 6]! - ax, vy = p[t + 7]! - ay, vz = p[t + 8]! - az
      const long = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz))
      const steps = Math.max(1, Math.ceil(long / (L.step * 0.5)))
      for (let i = 0; i <= steps; i++) {
        for (let j = 0; i + j <= steps; j++) {
          const a = i / steps, b = j / steps
          const x = Math.floor((ax + ux * a + vx * b - ox) / L.step)
          const y = Math.floor((ay + uy * a + vy * b - oy) / L.step)
          const z = Math.floor((az + uz * a + vz * b - oz) / L.step)
          grid[(z * n[1] + y) * n[0] + x] = 1
        }
      }
    }
  }
  const stack: number[] = []
  const visit = (x: number, y: number, z: number): void => {
    if (x < 0 || y < 0 || z < 0 || x >= n[0] || y >= n[1] || z >= n[2]) return
    const i = (z * n[1] + y) * n[0] + x
    if (grid[i] !== 0) return
    grid[i] = 2
    stack.push(i)
  }
  visit(0, n[1] - 1, 0)
  while (stack.length > 0) {
    const i = stack.pop()!
    const x = i % n[0], y = Math.floor(i / n[0]) % n[1], z = Math.floor(i / (n[0] * n[1]))
    visit(x - 1, y, z); visit(x + 1, y, z)
    visit(x, y - 1, z); visit(x, y + 1, z)
    visit(x, y, z - 1); visit(x, y, z + 1)
  }
  const floor = -oy / L.step
  const full = new Float32Array(total)
  for (let i = 0; i < total; i++) {
    const y = Math.floor(i / n[0]) % n[1]
    full[i] = grid[i] !== 2 ? 1 : Math.min(1, Math.max(0, floor - y))
  }
  const smooth = (from: Float32Array, meters: number, times: number): Float32Array => {
    const r = Math.max(1, Math.round(meters / L.step))
    let f = from
    for (let k = 0; k < times; k++) for (let a = 0; a < 3; a++) f = blur(f, n, a, r)
    return f
  }
  const near = smooth(full, 0.1, 1)
  const wide = smooth(full, 0.25, 2)
  const out = new Uint8Array(total * 4)
  for (let i = 0; i < total; i++) {
    out[i * 4] = Math.round(near[i]! * 255)
    out[i * 4 + 1] = Math.round(wide[i]! * 255)
  }
  for (const s of L.stains) {
    const d = [s.to[0] - s.from[0], s.to[1] - s.from[1], s.to[2] - s.from[2]] as const
    const long = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
    for (let i = 0; i < total; i++) {
      const x = ox + (i % n[0] + 0.5) * L.step - s.from[0]
      const y = oy + (Math.floor(i / n[0]) % n[1] + 0.5) * L.step - s.from[1]
      const z = oz + (Math.floor(i / (n[0] * n[1])) + 0.5) * L.step - s.from[2]
      const t = long === 0 ? 0 : Math.min(1, Math.max(0, (x * d[0] + y * d[1] + z * d[2]) / long))
      const near01 = 1 - Math.hypot(x - d[0] * t, y - d[1] * t, z - d[2] * t) / s.radius
      if (near01 <= 0) continue
      const amount = near01 * near01 * (3 - 2 * near01) * 255
      out[i * 4 + 2] = Math.max(out[i * 4 + 2]!, Math.round(amount * (s.grime ?? 0)))
      out[i * 4 + 3] = Math.max(out[i * 4 + 3]!, Math.round(amount * (s.wear ?? 0)))
    }
  }
  return out
}
