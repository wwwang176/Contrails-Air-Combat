import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { bestSustainedTurnRadiusCached } from '../analysis/envelope'
import { G0 } from '../core/math'
import { GAUGES } from './gauges'

/** 「兩架正背對背飛開」的旋鈕 */
export const PARTING = {
  /** 他的航跡與「我到他」連線的夾角餘弦大於這個 = 背對我飛走 */
  away: 0.3,
  /** 他每秒轉不到這麼多 = 照直飛，沒有要追過來，弧度/秒 */
  straight: 0.1,
  /** 離他超過我的迴旋直徑幾倍才算，太近的話一回頭就撞上 */
  room: 1,
}

const LINE = new Vector3(), LIFT = new Vector3()

/**
 * 兩架正背對背飛開：他照直飛走、沒有要追過來，我也背對著他，而且夠我掉頭了。這時該馬上
 * 回頭，不要再拉開或爬高存本錢。我從後面追著他的不算。
 *
 * 【少了它會怎樣】對頭交錯之後兩架背對背飛，每秒差三百公尺；照樣等高度、等距離的話，
 * 回頭時人已經在三公里外。
 */
export function parted(self: Aircraft, target: Aircraft): boolean {
  if (GAUGES.parting === 0) return false
  const p = self.state.position, v = target.state.velocity, speed = Math.max(1, v.length())
  LINE.copy(target.state.position).sub(p)
  const range = Math.max(1, LINE.length())
  if (range < 2 * bestSustainedTurnRadiusCached(self.spec, p.y) * PARTING.room) return false
  if (LINE.dot(v) / range / speed < PARTING.away || LINE.dot(self.state.velocity) >= 0) return false
  return bending(target) < PARTING.straight
}

/** 他的航跡每秒轉多少，弧度/秒：升力加重力，扣掉沿航跡的分量，除以速度 */
export function bending(target: Aircraft): number {
  const v = target.state.velocity, speed = Math.max(1, v.length())
  LIFT.set(0, 1, 0).applyQuaternion(target.state.orientation).multiplyScalar(target.diag.loadFactor * G0)
  LIFT.y -= G0
  LIFT.addScaledVector(v, -LIFT.dot(v) / (speed * speed))
  return LIFT.length() / speed
}
