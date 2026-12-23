import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { bestSustainedTurnRadiusCached, bestSustainedTurnRateCached } from '../analysis/envelope'
import { G0 } from '../core/math'
import { GAUGES } from './gauges'

/** 「兩架正背對背飛開」的旋鈕 */
export const PARTING = {
  /** 他的航跡與「我到他」連線的夾角餘弦大於這個 = 背對我飛走 */
  away: 0.3,
  /**
   * 他每秒轉不到這麼多 = 沒有要掉頭追過來，弧度/秒。太緊的話，左右擺一下就不算，兩架照樣
   * 越飛越遠；太寬的話，拉 4 G 急轉回來的人（約 0.25）也當成照直飛，回頭正好送到他槍口前
   */
  straight: 0.2,
  /** 離他超過我的迴旋直徑幾倍才算，太近的話一回頭就撞上 */
  room: 1,
  /** 他的航跡與「他到我」連線的夾角餘弦大於這個 = 正朝我飛來 */
  coming: 0.5,
  /** 不再成立之後，過幾倍「自己轉四分之一圈的時間」才算結束 */
  fade: 1,
}

const LINE = new Vector3(), LIFT = new Vector3()

/**
 * 兩架正背對背飛開：他飛走、沒有要掉頭追過來，我也背對著他，而且夠我掉頭了。這時該馬上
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

/**
 * 「背對背」的量表：成立就滿，不成立時照自己的轉彎率慢慢退，他朝我飛來就歸零。
 *
 * 【少了它會怎樣】他在門檻邊緣擺一下，回頭與離開就每零點幾秒換一次，機頭跟著上下晃
 */
export class Apart {
  private level = 0
  private target: Aircraft | null = null

  reset(): void { this.level = 0; this.target = null }

  /** 每個物理步呼叫一次。回傳 true = 該回頭，不要再離開 */
  update(self: Aircraft, target: Aircraft, dt: number): boolean {
    if (target !== this.target || coming(self, target)) { this.level = 0; this.target = target }
    if (parted(self, target)) this.level = 1
    else if (this.level > 0) {
      const quarter = Math.PI / 2 / Math.max(0.05, bestSustainedTurnRateCached(self.spec, self.state.position.y))
      this.level = PARTING.fade > 0 ? Math.max(0, this.level - dt / (quarter * PARTING.fade)) : 0
    }
    return this.level > 0
  }
}

/**
 * 他背對我飛走、沒有要掉頭、人在我下面，而且距離正在拉開：不必再往上爬，直接追。
 *
 * 【少了它會怎樣】俯衝打完一輪會爬回原本的高度再打下一輪，他要是趁這時候跑掉，爬那幾秒
 * 速度掉光、距離又拉開，回頭也追不上。距離還在縮短的不算：那是我從後面追上他，不拉起來
 * 會衝到他前面
 */
export function running(self: Aircraft, target: Aircraft): boolean {
  if (GAUGES.parting === 0 || self.state.position.y <= target.state.position.y) return false
  const v = target.state.velocity
  LINE.copy(target.state.position).sub(self.state.position)
  const range = LINE.length(), going = LINE.dot(v)
  if (range < 2 * PARTING.room * bestSustainedTurnRadiusCached(self.spec, self.state.position.y)) return false
  return going > PARTING.away * range * v.length() && going > LINE.dot(self.state.velocity) && bending(target) < PARTING.straight
}

/** 他正朝我飛來：會追上來、或馬上能打到我的。飛走的、路過的、去打別的目標的不算 */
export function coming(self: Aircraft, enemy: Aircraft): boolean {
  const v = enemy.state.velocity
  LINE.copy(self.state.position).sub(enemy.state.position)
  return LINE.dot(v) > PARTING.coming * LINE.length() * v.length()
}

/** 他的航跡每秒轉多少，弧度/秒：升力加重力，扣掉沿航跡的分量，除以速度 */
export function bending(target: Aircraft): number {
  const v = target.state.velocity, speed = Math.max(1, v.length())
  LIFT.set(0, 1, 0).applyQuaternion(target.state.orientation).multiplyScalar(target.diag.loadFactor * G0)
  LIFT.y -= G0
  LIFT.addScaledVector(v, -LIFT.dot(v) / (speed * speed))
  return LIFT.length() / speed
}
