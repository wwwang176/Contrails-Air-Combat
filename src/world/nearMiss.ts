import type { Vector3 } from 'three'
import type { Projectiles } from './Projectiles'

/** 從機身外緣算起，子彈從多近的地方飛過算擦過，m */
export const NEAR_MISS_MARGIN = 15

/**
 * 這一個物理步裡從 `position` 旁邊擦過的敵方子彈，每一發叫一次 `pass`，給的是**來彈方向**
 * （世界座標單位向量，與 `damage.ts` 同一個意思）。每個物理步之後呼叫一次。
 *
 * 【只認最接近的那一步】看的是子彈相對於飛機的運動，由靠近轉為遠離的那一步才算，所以一發只叫
 * 一次；用絕對位置的話，追尾的子彈與自己飛得差不多快，會漏掉或重複。
 *
 * 【打中的不會叫】命中的子彈在同一步就回收了。彈開過的只是畫面，不算。
 *
 * 熱路徑（4,000 格 × 240 Hz）：不配置，離得遠的只比一次座標就跳過。
 *
 * @param team 自己的陣營，0 = 藍、1 = 紅（與 `Projectiles.team` 同一套）
 * @param previous 這一步開始時的位置
 */
export function eachNearMiss(
  p: Projectiles, team: number, previous: Vector3, position: Vector3, radius: number,
  pass: (x: number, y: number, z: number) => void,
): void {
  if (p.live === 0) return
  for (let i = 0; i < p.capacity; i++) {
    if (p.owner[i] === -1 || p.team[i] === team || p.bounced[i] !== 0) continue
    const bx = p.x[i]! - position.x
    const ax = p.sx[i]! - previous.x
    // 這一步的兩端都在同一側的範圍外：碰不到
    if ((bx > radius && ax > radius) || (bx < -radius && ax < -radius)) continue
    const by = p.y[i]! - position.y, bz = p.z[i]! - position.z
    const ay = p.sy[i]! - previous.y, az = p.sz[i]! - previous.z
    const dx = bx - ax, dy = by - ay, dz = bz - az
    const before = ax * dx + ay * dy + az * dz
    if (before >= 0 || bx * dx + by * dy + bz * dz < 0) continue
    if (ax * ax + ay * ay + az * az - before * before / (dx * dx + dy * dy + dz * dz) > radius * radius) continue
    const vx = p.vx[i]!, vy = p.vy[i]!, vz = p.vz[i]!
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz)
    if (speed > 0) pass(-vx / speed, -vy / speed, -vz / speed)
  }
}
