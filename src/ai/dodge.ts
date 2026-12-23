import type { Pilot } from './pilot'

export interface DodgeTuning {
  rise: number; tail: number; tailRange: number; clear: number; patience: number; rest: number; commit: number
}

/** 俯衝轟炸機「先閃再說」的旋鈕 */
export const DODGE = {
  /** 他穩穩瞄著我時，想閃的意願多久漲滿，s；咬在後面還沒瞄準的照距離漲得慢 */
  rise: 0.5, tail: 0.35, tailRange: 900,
  /** 沒人瞄、也沒人咬之後多久退完，s */
  clear: 2,
  /** 還帶著彈時一次最多閃多久，s；之後不管有沒有甩掉都回去投彈 */
  patience: 12,
  /** 閃過之後，累積的閃避時間每秒退多少。退到一半以下才肯再閃 */
  rest: 0.6,
  /** 再這麼多秒就到目標上空了：不閃，直接翻下去，俯衝本身就會甩開他 */
  commit: 5,
}

/**
 * 打任務地面目標的戰鬥機放下目標去自衛的旋鈕，意義同 `DODGE`。
 *
 * 【退得比俯衝轟炸機慢】敵機掃過一次，幾秒後常常又回來；太快回頭打地面的話，會在兩邊之間來回。
 * 【只是跟在後面不算】`tail` 為 0：沒瞄著我就先把這一趟打完
 */
export const GUARD: DodgeTuning = { rise: 0.5, tail: 0, tailRange: 900, clear: 4, patience: 12, rest: 0.6, commit: 5 }

/**
 * 俯衝轟炸機平飛進場與脫離時的閃避意願，0..1：滿了就暫停轟炸去閃，退完再回來投彈。
 * 打地面的戰鬥機用同一套決定何時自衛。
 *
 * 【為什麼要有 `patience`】它跑不贏也甩不掉戰鬥機；一直閃下去彈永遠投不出去，
 * 飛到目標的那幾架也沒有意義
 */
export class DodgeWill {
  active = false
  level = 0
  /** 最近閃了多久，s */
  spent = 0

  constructor(private readonly tuning: DodgeTuning = DODGE) {}

  reset(): void { this.active = false; this.level = 0; this.spent = 0 }

  /**
   * 10 Hz。回傳這一拍閃不閃。
   *
   * @param alarm 他瞄我瞄得多準，0..1
   * @param tailRange 咬在後面的那一架離我多遠，m；沒有 = Infinity
   * @param hit 剛被打中
   * @param toTarget 還要幾秒飛到目標上空；沒有要投彈 = Infinity
   */
  update(alarm: number, tailRange: number, hit: boolean, toTarget: number, dt: number, pilot: Pilot): boolean {
    const w = this.tuning, loaded = toTarget < Infinity
    const near = Math.max(0, 1 - tailRange / w.tailRange)
    const push = Math.max(alarm / w.rise, near * w.tail / w.rise)
    if (hit) this.level = 1
    else this.level = Math.max(0, Math.min(1, this.level + (push > 0 ? push : -1 / w.clear) * dt))
    const most = w.patience / pilot.nerve
    if (this.active) {
      this.spent += dt
      if (this.level <= 0 || loaded && this.spent >= most) this.active = false
    } else {
      this.spent = Math.max(0, this.spent - w.rest * dt)
      this.active = this.level >= 1 && toTarget > w.commit && (!loaded || this.spent < most / 2)
    }
    if (!this.active && this.spent >= most) this.level = 0
    return this.active
  }
}
