import { hypot2 } from '../core/math'
import type { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { bestSustainedTurnRateCached } from '../analysis/envelope'
import { bending } from './parting'

const RAD = Math.PI / 180, TAU = 2 * Math.PI

/** 提前轉彎的旋鈕 */
export const LEAD_TURN = {
  /** 航向差這麼多以上才提前轉。小一點的角度，交錯時順著他轉就跟得上，提前轉反而錯過射擊 */
  from: 150 * RAD,
  /**
   * 轉完時想要他在我前面多遠，m。實飛轉得比估的慢，對準時會再遠幾百公尺；大了進不了射程，
   * 小了對頭那一輪來不及打
   */
  gap: 200,
  /** 他每秒轉不到這麼多才算照直飛，弧度/秒；得照直飛滿 `steady` 秒 */
  straight: 0.1, steady: 0.5,
  /** 整圈平均轉得比最佳持續轉彎快幾倍；滾到位要幾秒 */
  rate: 1.1, roll: 0.6,
  /** 轉到航向只差這麼多就交回正常追擊；也是瞄準點離航向的水平夾角 */
  lead: 75 * RAD,
  /** 繞遠路的那一側最多轉這麼多 */
  most: 230 * RAD,
  /** 一次最長轉幾秒 */
  longest: 8,
  /** 途中的俯仰上限 */
  pitch: 15 * RAD,
}

/** 從航向 (dx, dz) 往 `side` 那一側（正 = 右）轉到航向 (ex, ez) 還差多少，0..2π */
function remaining(dx: number, dz: number, ex: number, ez: number, side: number): number {
  const a = side * Math.atan2(dx * ez - dz * ex, dx * ex + dz * ez)
  // 【差一點點就是轉到了】剛好轉過頭時不能算成還要再轉一整圈
  return a < -20 * RAD ? a + TAU : Math.max(0, a)
}

/**
 * 對手照直從旁邊飛過去時，決定交錯之前什麼時候開始轉。
 *
 * 轉完要的時間乘上他的速度、扣掉我轉彎走的距離，就是轉完時他在我前面多遠；等於想要的
 * 距離時開始轉。夾角越大、飛機轉得越慢，就越早轉。
 *
 * 【少了它會怎樣】交錯之後才回頭的話，轉完半圈他已經飛出一公里多，速度又被硬轉耗掉，
 * 怎麼追都進不了射程。
 */
export class LeadTurn {
  /** 正在往哪一側轉，正 = 右，0 = 沒有在轉 */
  side = 0
  private elapsed = 0
  /** 他已經照直飛多久，s */
  private steady = 0
  private target: Aircraft | null = null

  reset(): void { this.side = 0; this.elapsed = 0; this.steady = 0; this.target = null }

  /** 每個物理步呼叫一次。回傳 true = `aim` 已改成轉彎的方向。熱路徑，不配置 */
  update(self: Aircraft, target: Aircraft, eligible: boolean, dt: number, aim: Vector3): boolean {
    if (target !== this.target || !eligible) { this.reset(); this.target = target }
    if (!eligible) return false
    const p = self.state.position, q = target.state.position, v = self.state.velocity, u = target.state.velocity
    this.steady = bending(target) < LEAD_TURN.straight ? this.steady + dt : 0
    if (this.side === 0) {
      if (this.steady >= LEAD_TURN.steady) this.choose(self, target)
      this.elapsed = 0
    } else {
      this.elapsed += dt
      // 【他一轉過來就放手】他不再是路過的人，照原本的追法跟他打
      if (this.steady === 0 || this.elapsed > LEAD_TURN.longest
        || remaining(v.x, v.z, u.x, u.z, this.side) < LEAD_TURN.lead) this.side = 0
    }
    if (this.side === 0) return false
    const h = hypot2(v.x, v.z) || 1, c = Math.cos(LEAD_TURN.lead), s = this.side * Math.sin(LEAD_TURN.lead)
    const most = Math.sin(LEAD_TURN.pitch), y = Math.max(-most, Math.min(most, (q.y - p.y) / Math.max(1, p.distanceTo(q))))
    const flat = Math.sqrt(1 - y * y) / h
    aim.set((v.x * c - v.z * s) * flat, y, (v.x * s + v.z * c) * flat)
    return true
  }

  private choose(self: Aircraft, target: Aircraft): void {
    const p = self.state.position, q = target.state.position, v = self.state.velocity, u = target.state.velocity
    const x = q.x - p.x, y = q.y - p.y, z = q.z - p.z
    // 【只管還沒交錯的】正在靠近、航向差得夠多才有提前轉的必要
    if (x * (u.x - v.x) + y * (u.y - v.y) + z * (u.z - v.z) >= 0
      || Math.abs(Math.atan2(v.x * u.z - v.z * u.x, v.x * u.x + v.z * u.z)) < LEAD_TURN.from) return
    // 【兩架真的迎面才算】航跡的立體夾角也要夠大：自己幾乎垂直往下時，水平航向相反只是交叉，
    // 照追就跟得上，提前轉反而把機頭帶開
    if (v.angleTo(u) < LEAD_TURN.from) return
    const mine = hypot2(v.x, v.z), his = Math.max(1, hypot2(u.x, u.z)), ux = u.x / his, uz = u.z / his
    const rate = Math.max(0.05, bestSustainedTurnRateCached(self.spec, p.y)) * LEAD_TURN.rate, radius = mine / rate
    let least = Infinity
    for (let side = -1; side <= 1; side += 2) {
      const turn = remaining(v.x, v.z, u.x, u.z, side)
      if (turn > LEAD_TURN.most) continue
      const s = Math.sin(turn), c = Math.cos(turn)
      // 轉完時他相對於我：沿他的航向多遠、橫向差多遠
      const ahead = x * ux + z * uz + his * (turn / rate + LEAD_TURN.roll) - radius * s - mine * LEAD_TURN.roll * c
      const across = Math.abs((z * ux - x * uz) * side + radius * (1 - c) + mine * LEAD_TURN.roll * s)
      if (ahead >= LEAD_TURN.gap && across < least) { least = across; this.side = side }
    }
  }
}
