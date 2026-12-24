/**
 * 飛行員個性：同一個局面，每一架的門檻不同，動作才不會整隊一模一樣。
 *
 * 六個特質都是倍率，1 = 中性。中性時各量表照基準值走，沒有接線的控制器
 * （單機測試、試驗場）全部是中性的，而且全知（`vigilance` 無限大）。
 */
export interface Pilot {
  /** 耐性：僵持多久才換打法 */
  readonly patience: number
  /** 膽量：受威脅時多晚才放手、損傷多重才退 */
  readonly nerve: number
  /** 專注：對現在這個目標有多不肯放 */
  readonly loyalty: number
  /** 顧隊友：多快決定去幫忙 */
  readonly care: number
  /** 警覺：多快發現後方來的人。Infinity = 誰在哪裡都知道 */
  readonly vigilance: number
  /** 眼力：敵機在轉彎時，看得出他彎多少（乘在 `FORESEE.read` 上）。低的容易被閃掉 */
  readonly eye: number
  /** 這一架的亂數種子。`pilotRoll` 用它，不用全域亂數，同一場可以重現 */
  readonly seed: number
}

export const NEUTRAL_PILOT: Pilot = {
  patience: 1, nerve: 1, loyalty: 1, care: 1, vigilance: Infinity, eye: 1, seed: 0,
}

/** 特質離中性最多多遠，比例。0.35 = 最急的 0.65 倍、最有耐性的 1.35 倍 */
export const PILOT_SPREAD = 0.35
/** 眼力離中性最多多遠，比例 */
export const EYE_SPREAD = 0.4

/** 32 位整數雜湊，回傳 0..1。同樣的輸入永遠得到同樣的值 */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

/**
 * 由戰鬥種子與座位決定一位飛行員。
 *
 * 【取兩次平均】多數人接近中性，極端的個性少見。眼力只取一次，準的與容易被甩掉的一樣常見，
 * 不然每一架閃起來都差不多。
 */
export function createPilot(battleSeed: number, seat: number): Pilot {
  const seed = Math.floor(hash01(battleSeed, seat + 1) * 0x7fffffff) + 1
  const trait = (k: number): number =>
    1 + PILOT_SPREAD * (hash01(seed, 2 * k) + hash01(seed, 2 * k + 1) - 1)
  return {
    patience: trait(1), nerve: trait(2), loyalty: trait(3), care: trait(4), vigilance: trait(5),
    eye: 1 + EYE_SPREAD * (2 * hash01(seed, 12) - 1), seed,
  }
}

/** 這位飛行員第 `n` 次臨場的隨機值，−1..1。中性飛行員恆為 0 */
export function pilotRoll(pilot: Pilot, n: number): number {
  return pilot.seed === 0 ? 0 : 2 * hash01(pilot.seed, 1000 + n) - 1
}
