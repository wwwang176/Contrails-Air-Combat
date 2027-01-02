import type { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { maxLoadFactorAero } from '../analysis/envelope'
import { DEFAULT_SAFETY, recoveryAltitude, recoveryClearance } from './safety'

const RAD = Math.PI / 180

/**
 * 對地掃射一趟的飛法：夠高才壓下去，壓下去就整個對準，自己提早改出。
 *
 * 【不改瞄準】開始俯衝之後瞄準點一個字都不動；這裡只決定「現在准不准俯衝」與
 * 「這一趟什麼時候結束」。改瞄準的話機頭會被抬離目標，一發都打不中。
 */
export const GROUND_RUN = {
  /** 目標在水平線下至少這麼多度才壓下去。太平的俯衝在一公里外就碰到防墜的線 */
  pushAngle: 13 * RAD,
  /** 離目標這麼近時一定要有上面那個角度，m。爬升要爬到多高由它決定 */
  pushRange: 1400,
  /** 已經近到這裡就不再爬，照手上的高度打，m */
  commitRange: 950,
  /** 爬升補高度的角度 */
  climb: 13 * RAD,
  /** 自己改出比防墜的線早多少：下沉率乘上這麼多秒，再加一段固定高度。留太多會少打一秒 */
  leadSeconds: 0.45, leadHeight: 0,
  /** 俯衝中速度高於機動速度的這個比例就收油門，以及收到多少。慢一點打得久、改出也低 */
  easeRatio: 0.85, easeThrottle: 0.2,
  /** 離場距離的倍率：打完時還沒飛過目標，照原距離拉開會多繞一段才回頭 */
  egressScale: 0.8,
  /** 改出時拉起的角度；平了之後回到離場的緩爬升 */
  pullPitch: 45 * RAD,
} as const

/** 每架一份，由控制器每步填好再交給掃射航次 */
export interface GroundRunPlan {
  /** 腳下與前方的地面高度，m（與防墜用同一個） */
  floor: number
  /** 防墜的完整預演說改出要多少高度，m；0 = 還沒有結果 */
  recoveryNeeded: number
  /** 上一步防墜接手了 */
  rescued: boolean
  /** 個人差異：壓得陡一點或平一點，倍率 */
  steepness: number
}

export function createGroundRunPlan(): GroundRunPlan {
  return { floor: 0, recoveryNeeded: 0, rescued: false, steepness: 1 }
}

/** 還不夠高：瞄準方向改成朝目標水平飛或爬升，寫進 `aim`（單位向量），回傳 true */
export function holdForHeight(
  plan: GroundRunPlan, self: Aircraft, dx: number, dy: number, dz: number, aim: Vector3,
): boolean {
  const range = Math.sqrt(dx * dx + dz * dz)
  if (range < GROUND_RUN.commitRange) return false
  const angle = GROUND_RUN.pushAngle * plan.steepness
  const height = -dy
  if (height >= range * Math.tan(angle)) return false
  // 已經在往下打的這一趟不回頭爬：機頭下壓又抬起就是要消掉的那種點頭
  if (self.state.velocity.y < -self.state.velocity.length() * Math.sin(angle * 0.6)) return false
  const wanted = GROUND_RUN.pushRange * Math.tan(angle)
  // 差得越少爬得越平，不會一路衝過頭再壓回來
  const pitch = Math.max(0, Math.min(GROUND_RUN.climb, (wanted - height) / 250 * GROUND_RUN.climb))
  const c = Math.cos(pitch) / range
  aim.set(dx * c, Math.sin(pitch), dz * c)
  return true
}

/** 該自己拉起來了嗎：再不拉就輪到防墜 */
export function pullOutDue(plan: GroundRunPlan, self: Aircraft): boolean {
  const v = self.state.velocity
  if (v.y >= 0) return false
  const tas = v.length()
  const y = self.state.position.y
  const nMax = Math.min(maxLoadFactorAero(self.spec, y, tas), self.spec.limits.gPositive)
  const gamma = Math.asin(Math.max(-1, v.y / tas))
  const needed = Math.max(
    recoveryAltitude(tas, gamma, nMax) * DEFAULT_SAFETY.factor + recoveryClearance(self.spec),
    plan.recoveryNeeded,
  )
  return y - plan.floor <= needed - v.y * GROUND_RUN.leadSeconds + GROUND_RUN.leadHeight
}
