import type { Vector3 } from 'three'
import type { Team } from '../world/team'
import type { AircraftSpec } from '../specs/types'
import type { FlightPlan } from './order'
import type { SideEntry } from './entry'
import type { GroundUnitId } from '../specs/ground'
import type { MessageKey } from '../i18n'
import type { MissionRules } from './mission'

/**
 * # 節拍 —— 一場仗中途會發生的事
 *
 * 規劃裡的每一關都有「第二波」的節拍：
 *
 * ```
 *   德 M1  發現 B-17 編隊 → 「敵方護航機！」P-51 出現
 *   盟 M3  打退 A6M5 → 雷達發現低空目標 → 魚雷機正朝航母接近
 *   德 M3  友軍逐漸減少 → 任務更新：返航
 * ```
 *
 * 最後一條與前兩條不同：它不生增援，它**改任務目標**。同一套條件判斷接
 * 不同的效果 —— 所以條件與效果是兩件事。
 *
 * ## 為什麼是兩個具名節拍，不是「條件 × 效果」矩陣
 *
 * 可任意交叉的話會產生一堆目前沒有合法語意的組合（「時鐘到了把 convoy
 * 規則換成任意其他規則」）。實際需求只有兩類，所以就寫兩類。有第三個真實
 * 案例再談抽象。
 */

/** 條件的成立與否只看**當步的狀態**，是純函數。 */
export type BeatCondition =
  /** 開場後第 `at` 秒 */
  | { readonly kind: 'clock'; readonly at: number }
  /**
   * 指定隊伍（可再限定機種角色）的存活數降到 `atMost` 以下。
   *
   * 【`role` 是必要的，不是裝飾】盟 M3 是「打退**戰鬥機**之後魚雷機才來」，
   * 不是「紅隊剩幾架」。日 M2 同理。之後補這一格會很痛。
   *
   * 【`byLatest` 是必填的兜底】玩家太慢（打不完第一波）或太快（繞過去）時
   * 條件可能永遠不成立，那一關就卡死了。到了這個秒數無條件成立。
   */
  | {
    readonly kind: 'alive'
    readonly team: Team
    readonly role?: AircraftSpec['role']
    readonly atMost: number
    readonly byLatest: number
  }
  /**
   * 重生節拍已經預警的批數達到 `at`。
   *
   * 【沒有 `byLatest`】批數只增不減，而每一批的殲滅是防空砲保證的；到不了
   * `at` 的情形只有藍方全滅或要害艦沉沒，那兩條都已經判輸。
   */
  | { readonly kind: 'batch'; readonly at: number }
  /**
   * 敵方（紅隊）地面目標的摧毀數。**到了 `byLatest` 秒才判斷**，那一刻
   * 摧毀數不到 `below` 就成立。
   *
   * 【之前一律不成立】開場摧毀數是 0，「不到 below」從第一步就為真 ——
   * 不擋時間的話條件在開場那一步就成立。
   *
   * 【摧毀數追上之後永遠不成立】摧毀數只增不減。玩家在時限前打掉夠多，
   * 那一批就不會來 —— 這是這個條件存在的理由。
   */
  | { readonly kind: 'ground'; readonly below: number; readonly byLatest: number }
  /**
   * 敵方地面目標的摧毀數達到 `atLeast`。**`unit` 省略 = 敵方地面目標全部。**
   *
   * 與 `ground` 相反：那一條是「時限到了還沒炸夠」，這一條是「炸夠了」。
   * 摧毀數只增不減，成立之後保持成立。開到終點退場的不算摧毀。
   *
   * 【`byLatest` 是選填的兜底】到了這個秒數無條件成立。「玩家開始攻擊之後
   * 敵機才來」那種波次要它 —— 玩家遲遲不動手，敵機仍然要來。
   *
   * 【計數由呼叫端依 `unit` 數好】`conditionMet` 讀第五個參數，不自己掃目標
   * （`objectiveQueries.ts` 的 `countDestroyed`）。
   */
  | {
    readonly kind: 'destroyed'
    readonly atLeast: number
    readonly unit?: GroundUnitId
    readonly byLatest?: number
  }

/** 一支增援進場。條件成立後先顯示 `warnKey`，過 `warnLead` 秒才真的來。 */
export interface ReinforceBeat {
  readonly kind: 'reinforce'
  readonly when: BeatCondition
  /** 畫面中心的預警文字的鍵（`src/i18n`） */
  readonly warnKey: MessageKey
  /** 預警到進場之間的秒數 */
  readonly warnLead: number
  readonly flight: FlightPlan
}

/** 任務目標改成「飛到某個點」。德 M3 的 返航。 */
export interface WithdrawBeat {
  readonly kind: 'withdraw'
  readonly when: BeatCondition
  /** 畫面中心的文字的鍵 */
  readonly messageKey: MessageKey
  /**
   * 撤離點的世界座標。`fromPlayer` 時是相對位移：生效那一刻加上玩家的水平位置，
   * 高度照用 `point.y`
   */
  readonly point: Vector3
  readonly fromPlayer: boolean
  readonly radius: number
  readonly seconds: number
}

/**
 * 開場的小隊被殲滅之後整隊重生。**席位回收，不佔預留。**
 *
 * 【為什麼是整隊而不是補半隊】`compactFlights` 會把復活的席位編回原小隊，
 * 補半隊的話新機會成為還活著那兩架的僚機，而那兩架已經在敵陣裡 —— 新機
 * 從進場點跨越幾公里去歸隊。
 *
 * 【`batches` 是預警的次數上限】用完之後小隊死光就死光，勝負判定才收得了尾。
 */
export interface RecycleBeat {
  readonly kind: 'recycle'
  readonly team: Team
  /** 只回收這個角色的小隊（看 roster 第一席）。省略 = 該隊全部 */
  readonly role?: AircraftSpec['role']
  readonly batches: number
  readonly warnKey: MessageKey
  readonly warnLead: number
  /** 重生的進場座標框，同 `ReinforceBeat.flight.entry` */
  readonly entry: SideEntry
  /**
   * 依序交給重生、而且還沒有指定船的小隊（`World.ships` 的序號）。已經有指定的小隊
   * 重生時不換、也不佔用這一份。省略 = 不發
   */
  readonly ships?: readonly number[]
}

/** 一枚照明彈：世界座標、點燃高度、比節拍晚幾秒點燃 */
export interface FlarePoint {
  readonly x: number
  readonly z: number
  /** 點燃的高度，m。每一枚不同，地上的光照角度才不同 */
  readonly altitude: number
  /** 節拍生效之後幾秒點燃。照明機是一枚一枚投的，不是同一刻全亮 */
  readonly delay: number
}

/**
 * 在幾個點上點照明彈。**沒有預警、沒有訊息** —— 照明機飛過去投下，玩家看到
 * 的就是天上亮起來。條件到了就生效，同一步；各枚的時間差由 `delay` 給。
 */
export interface FlareBeat {
  readonly kind: 'flare'
  readonly when: BeatCondition
  readonly points: readonly FlarePoint[]
}

/**
 * 轟炸機流的傳送帶：transit 的那幾架飛到終點（`BattleConfig.route`）就離場，
 * 同一個席位在自己的出生點重新進場。**沒有條件、沒有預警，整場都在跑。**
 *
 * 【不是 `recycle`】那一個是整隊被殲滅才回來；這一個只管抵達的。被擊落的不補。
 *
 * 【離場不走 `World.destroy`】那會推一筆擊墜事件，`hunt` 的擊落數就平白多一架。
 */
export interface ConveyorBeat {
  readonly kind: 'conveyor'
}

/**
 * 一支地面縱隊出發：`world.groundTargets[first, first + count)` 的出發時刻寫成
 * 條件成立的那一刻。**沒有預警、沒有訊息** —— 車動起來就是通知。
 *
 * 【用索引範圍】縱隊在 `ground` 清單裡是連續的一段（`missions/index.ts` 展開時
 * 排好），而地面目標的索引就是它在清單裡的位置。
 */
export interface DepartBeat {
  readonly kind: 'depart'
  readonly when: BeatCondition
  readonly first: number
  readonly count: number
}

/**
 * 任務目標換成炸毀另一種單位。德 M4：反坦克砲炸完，換成反擊的 T-34。
 *
 * 【規則在建場時就建好】條件成立的那一步在物理步裡，換的只是參考，不配置。
 *
 * 【同一步不判勝】`stepBeats` 在 `stepMission` 之前跑，炸掉最後一個舊目標的那一步
 * 先換規則；新規則的單位要是還沒出場（藏著的縱隊），摧毀數從 0 起算。
 */
export interface RetargetBeat {
  readonly kind: 'retarget'
  readonly when: BeatCondition
  /** 畫面中心的文字的鍵，同時取代 HUD 目標列 */
  readonly messageKey: MessageKey
  readonly rules: MissionRules
}

/**
 * 條件成立之後，這一種單位剩下還活著的，在隨後 `within` 秒內被劇本打掉（地面戰的己方戰車打的，
 * 畫面上由地面戰的戲補一發命中的砲彈）。德 M4：炸掉七門砲之後，剩下的由前進的德軍坦克處理。
 *
 * 【劇本打掉的不算摧毀數】與 `GroundEntry.killAt` 同一條路（`GroundTarget.scripted`）。
 * **沒有訊息** —— 前進的坦克開砲就是通知。
 */
export interface MopUpBeat {
  readonly kind: 'mopUp'
  readonly when: BeatCondition
  readonly unit: GroundUnitId
  /** 每一個剩下的在條件成立後第幾秒被打掉，s；各自依索引雜湊散在這個範圍裡 */
  readonly within: readonly [number, number]
}

export type Beat =
  | ReinforceBeat | WithdrawBeat | RecycleBeat | FlareBeat | ConveyorBeat | DepartBeat | RetargetBeat | MopUpBeat

/** 一個節拍走到哪裡。**執行狀態放這裡，不放 `MissionCard`** —— 見下。 */
export type BeatPhase = 'waiting' | 'warned' | 'done'

/**
 * 節拍的執行狀態。
 *
 * 【為什麼不放在 `Beat` 上】`MISSIONS` 是模組級常數、跨場重用。把 `fired`
 * 寫回卡片的話，同一張卡第二次開場時波次已經是 fired，而重置沒有任何波次
 * 邏輯 —— **同一組設定跑兩次會得到不同結果**。
 */
export interface BeatState {
  phase: BeatPhase
  /** 預警之後，到了這個世界時間就生效。`waiting` 時無意義 */
  dueAt: number
}

export function createBeatStates(beats: readonly Beat[]): BeatState[] {
  return beats.map(() => ({ phase: 'waiting' as BeatPhase, dueAt: 0 }))
}

/**
 * 判斷條件成立與否。**純函數，只讀當步的快照。**
 *
 * @param aliveOf 指定隊伍（與角色）的存活數。呼叫端**在套用任何效果之前**
 *   數好一次 —— 見 `stepBeats` 的「先判斷後套效果」。
 * @param batches 重生節拍已經預警的批數。只有 `batch` 條件讀它
 * @param destroyed 敵方地面目標已摧毀的數量。只有 `ground` 與 `destroyed` 條件讀它
 *   —— 後者由呼叫端依條件自己的 `unit` 數好再傳
 */
export function conditionMet(
  when: BeatCondition, time: number, aliveOf: (team: Team, role?: AircraftSpec['role']) => number,
  batches = 0, destroyed = 0,
): boolean {
  if (when.kind === 'clock') return time >= when.at
  if (when.kind === 'batch') return batches >= when.at
  if (when.kind === 'ground') return time >= when.byLatest && destroyed < when.below
  if (when.kind === 'destroyed') {
    return destroyed >= when.atLeast || (when.byLatest !== undefined && time >= when.byLatest)
  }
  if (time >= when.byLatest) return true
  return aliveOf(when.team, when.role) <= when.atMost
}

/** 畫面中心訊息從生效那一刻起再顯示幾秒 */
export const MESSAGE_SECONDS = 4
