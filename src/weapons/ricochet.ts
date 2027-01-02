import { hash1 } from '../core/hash'

/**
 * # 跳彈
 *
 * 子彈打到表面時有機會彈開，而不是停在撞擊點。擦過角（速度與表面的夾角）越小越容易彈：
 *
 * ```
 *   彈開機率 = max(1 − 擦過角 ÷ maxGrazeDeg,  tail × (1 − 擦過角 ÷ 90°)) × RICOCHET_CHANCE_SCALE
 * ```
 *
 * 前一項是擦過去的那一段，到 `maxGrazeDeg` 降到 0；後一項是陡角度偶爾也會彈的尾巴，到正面
 * 90° 降到 0 —— **正面一律不彈**，否則彈出來是一顆幾乎停在表面、慢慢飄走的曳光。
 *
 * 【彈開之後只是畫面】彈過的子彈不打任何東西，只有落地、入水會結束它（`projectileHits.ts`）。
 *
 * 【法線只是基準】遊戲是低多邊形：船殼與車輛是盒子（6 個方向）、海面的判定是平面、地形一格
 * 一個斜面。照幾何法線反射的話，一排子彈彈出來是一排平行線。所以每一發先把法線往隨機方向偏
 * `roughDeg` 以內再反射，出射方向再散 `scatterDeg` 以內。**會不會彈用真正的法線判**，往哪裡
 * 彈才用偏過的 —— 否則粗糙度會把正面命中也變成彈開。
 *
 * 【擦過角的反射幾乎不會往側面偏】法線往側面傾斜 20°，以 1° 擦過的子彈也只偏 0.7°。側向的散開
 * 靠的是 `scatterDeg`，不是 `roughDeg`；後者管的是出射仰角。
 *
 * 【出射一定在真正的表面上方】偏過的法線與散佈都可能把方向推到表面以下，最後一步把仰角夾到
 * 至少 `RICOCHET_MIN_EXIT`。不夾的話，彈開的那一發下一步就鑽回地裡，等於沒彈。
 *
 * 【決定性】亂數全部由呼叫端給的整數種子雜湊而來，不用 `Math.random`：同一場重播逐位元相同。
 */

/** 一種表面的跳彈參數 */
export interface RicochetSurface {
  /** 擦過的那一段在幾度降到 0，度 */
  readonly maxGrazeDeg: number
  /** 陡角度的尾巴：擦過角 0° 時的高度（0–1），往 90° 線性降到 0。0 = 超過上限就一律打進去 */
  readonly tail: number
  /** 法線的隨機偏轉上限，度。表面有多粗糙 */
  readonly roughDeg: number
  /** 出射方向的隨機散佈上限，度 */
  readonly scatterDeg: number
}

/** 海面：低角度打水會跳，浪讓它有一點起伏。**沒有尾巴** —— 陡角度打水會鑽進去 */
export const RICOCHET_WATER: RicochetSurface = { maxGrazeDeg: 8, tail: 0, roughDeg: 18, scatterDeg: 15 }

/** 地面：土塊、石頭、坑洞，最粗糙。陡角度打到石頭、硬土也會彈 */
export const RICOCHET_GROUND: RicochetSurface = { maxGrazeDeg: 15, tail: 0.25, roughDeg: 45, scatterDeg: 30 }

/** 打不穿的裝甲（船殼、戰車）。**只在打不穿時才問這一份** —— 打得穿的照樣停在裡面 */
export const RICOCHET_ARMOUR: RicochetSurface = { maxGrazeDeg: 45, tail: 0.3, roughDeg: 8, scatterDeg: 8 }

/** 出射方向與真正表面的最小夾角，rad */
export const RICOCHET_MIN_EXIT = 1 * (Math.PI / 180)

/** 彈開時剩下的壽命乘這個倍率（`Projectiles.bounce`） */
export const RICOCHET_LIFE_SCALE = 0.75

/** 彈開機率整體再乘這個倍率 */
export const RICOCHET_CHANCE_SCALE = 0.25

/** 出射速度在反射之後再乘這個倍率 */
export const RICOCHET_SPEED_SCALE = 0.5

/** 彈開時往表面外推的距離，m。從表面上開始的下一步不會在 t = 0 又撞回同一面 */
export const RICOCHET_LIFT = 0.05

const DEG = Math.PI / 180
const TWO_PI = Math.PI * 2
const U = 1 / 4294967296

/** 出射方向的暫存（單位向量） */
const D = { x: 0, y: 0, z: 0 }
/** 垂直於某個方向的兩個基底 */
const B1 = { x: 0, y: 0, z: 0 }
const B2 = { x: 0, y: 0, z: 0 }

/** 寫出垂直於單位向量 (x, y, z) 的兩個單位基底到 B1、B2 */
function basis(x: number, y: number, z: number): void {
  // 取一條不平行的參考軸做外積
  let rx = 0, ry = 1, rz = 0
  if (Math.abs(y) > 0.9) { rx = 1; ry = 0 }
  let ax = y * rz - z * ry
  let ay = z * rx - x * rz
  let az = x * ry - y * rx
  const al = Math.sqrt(ax * ax + ay * ay + az * az)
  ax /= al; ay /= al; az /= al
  B1.x = ax; B1.y = ay; B1.z = az
  B2.x = y * az - z * ay
  B2.y = z * ax - x * az
  B2.z = x * ay - y * ax
}

/**
 * 這一發彈不彈；彈的話把出射速度寫進 `out`。
 *
 * @param nx,ny,nz 真正的表面法線（單位向量，朝外）
 * @param seed      這一發這一次撞擊的整數種子
 * @returns false = 打進去（`out` 不動）
 */
export function ricochet(
  vx: number, vy: number, vz: number,
  nx: number, ny: number, nz: number,
  surface: RicochetSurface, seed: number,
  out: { x: number; y: number; z: number },
): boolean {
  const speed = Math.sqrt(vx * vx + vy * vy + vz * vz)
  if (speed < 1e-6) return false
  // 往表面裡打的分量；≤ 0 = 平行或正在離開，沒有撞擊可言
  const into = -(vx * nx + vy * ny + vz * nz) / speed
  if (into <= 0) return false
  const graze = Math.asin(Math.min(1, into)) / DEG

  const chance = Math.max(1 - graze / surface.maxGrazeDeg, surface.tail * (1 - graze / 90)) * RICOCHET_CHANCE_SCALE
  let h = hash1(seed | 0)
  if (h * U >= chance) return false

  // ── 偏過的法線 ──
  h = hash1(h)
  const tilt = surface.roughDeg * DEG * Math.sqrt(h * U)
  h = hash1(h)
  const phi = TWO_PI * (h * U)
  basis(nx, ny, nz)
  const st = Math.sin(tilt), ct = Math.cos(tilt)
  const cp = Math.cos(phi), sp = Math.sin(phi)
  let px = nx * ct + (B1.x * cp + B2.x * sp) * st
  let py = ny * ct + (B1.y * cp + B2.y * sp) * st
  let pz = nz * ct + (B1.z * cp + B2.z * sp) * st
  let vn = vx * px + vy * py + vz * pz
  // 偏過頭，變成「正在離開」那一面：退回真正的法線
  if (vn >= 0) {
    px = nx; py = ny; pz = nz
    vn = vx * nx + vy * ny + vz * nz
  }

  // ── 反射：沿表面的保留一大半，垂直表面的大多被吃掉 ──
  h = hash1(h)
  const keep = 0.55 + 0.25 * (h * U)
  h = hash1(h)
  const bounce = 0.15 + 0.2 * (h * U)
  let ox = (vx - vn * px) * keep - vn * px * bounce
  let oy = (vy - vn * py) * keep - vn * py * bounce
  let oz = (vz - vn * pz) * keep - vn * pz * bounce
  const outSpeed = Math.sqrt(ox * ox + oy * oy + oz * oz)
  D.x = ox / outSpeed; D.y = oy / outSpeed; D.z = oz / outSpeed

  // ── 出射方向再散一點 ──
  h = hash1(h)
  const spread = surface.scatterDeg * DEG * Math.sqrt(h * U)
  h = hash1(h)
  const psi = TWO_PI * (h * U)
  basis(D.x, D.y, D.z)
  const ss = Math.sin(spread), cs = Math.cos(spread)
  const cq = Math.cos(psi), sq = Math.sin(psi)
  let dx = D.x * cs + (B1.x * cq + B2.x * sq) * ss
  let dy = D.y * cs + (B1.y * cq + B2.y * sq) * ss
  let dz = D.z * cs + (B1.z * cq + B2.z * sq) * ss

  // ── 夾在真正的表面上方 ──
  const minUp = Math.sin(RICOCHET_MIN_EXIT)
  const up = dx * nx + dy * ny + dz * nz
  if (up < minUp) {
    let tx = dx - up * nx, ty = dy - up * ny, tz = dz - up * nz
    let tl = Math.sqrt(tx * tx + ty * ty + tz * tz)
    if (tl < 1e-6) {
      // 正好垂直往下：沿入射的切向出去
      tx = vx - (vx * nx + vy * ny + vz * nz) * nx
      ty = vy - (vx * nx + vy * ny + vz * nz) * ny
      tz = vz - (vx * nx + vy * ny + vz * nz) * nz
      tl = Math.sqrt(tx * tx + ty * ty + tz * tz)
    }
    const c = Math.cos(RICOCHET_MIN_EXIT) / tl
    dx = tx * c + nx * minUp
    dy = ty * c + ny * minUp
    dz = tz * c + nz * minUp
  }

  const exit = outSpeed * RICOCHET_SPEED_SCALE
  out.x = dx * exit
  out.y = dy * exit
  out.z = dz * exit
  return true
}
