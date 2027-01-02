import { hypot2 } from '../core/math'
import { AttackManeuvers } from './attackManeuvers'
import { AWARENESS, Awareness } from './awareness'
import { LastSeen } from './lastSeen'
import { DangerField, PICK, pickSeconds } from './dangerField'
import { DangerGauge, sweepRate } from './dangerGauge'
import { GAUGES } from './gauges'
import { NEUTRAL_PILOT, type Pilot } from './pilot'
import { Resolve } from './resolve'
import { RouteCost } from './routeCost'
import { TARGET_WILL, TargetWill } from './targetWill'
import { TargetPlan, type TargetSituation } from './targetPlan'
import { DodgeWill, GUARD } from './dodge'
import { HotEdge } from './hotEdge'
import { createGroundRunPlan, type GroundRunPlan } from './groundRun'
import { STALEMATE, Stalemate } from './stalemate'
import { TurnPlan } from './turnPlan'
import { limitDive } from './diveLimit'
import { LeadTurn } from './leadTurn'
import { FORESEE, Foresight } from './foresight'
import { LEAVE_PLAN, LeavePlan } from './leavePlan'
import { Apart, coming, running } from './parting'
import { createCommandOutputState, emitAiCommand, resetCommandOutputTerrain } from './commandOutput'
import { DefenceManeuvers } from './defenceManeuvers'
import { DefenceThreats } from './defenceThreats'
import {
  attackShip, createSurfaceAttackState, judgeLockedBomb, resetSurfaceAttack, strafeGround, usesFighterBombRun,
  type StrikeRef,
} from './surfaceAttack'
import { Vector3 } from 'three'
import {
  alarmFactor, alarmRamp, considerThreatFrom, createSituation, evaluateEnergy,
  evaluateGeometry, evaluateThreat, THREAT_RANGE, threatFactor, trackingFactor,
} from './assess'
import {
  createRuleState, stepRules, DEFAULT_RULES, type Intent, type RuleConfig,
} from './rules'
import { clearBandPerch, createBandState, stepBand } from './bandState'
import { anticipatesOvershoot, createAirPassState, resetAirPass, stepAirPass } from './airPass'
import {
  engageKnobs,
  redlineDiveIas,
  geometryGate,
  holdTurnLevel,
  shrinkTowardNose,
  unloadPull,
  steerCommand,
  TRACK_TURN_CONE,
  type Knobs,
  type SteerMode,
} from './steer'
import { createDefendState, stepDefend, stepExtendSide } from './defendState'
import { createTrackState, stepTrack } from './trackState'
import { DEFAULT_STEER } from './steerConfig'
import { buildEngageBasis, createEngageBasis } from './engageGeometry'
import { DEFAULT_DOCTRINE, energyPull, manoeuvreSpeed } from './doctrine'
import {
  BURST_LENGTH_MAX, BURST_LENGTH_MIN, DEFAULT_AI_BURST, DEFAULT_FIRE, burstDuty, shouldFire,
  type BurstConfig, type FireAim,
} from './fire'
import { resetBurst, stepRandomBurst } from '../weapons/burst'
import {
  createTargetState, selectTarget, DEFAULT_TARGET,
  type TargetBoard, type TargetConfig,
} from './target'
import type { SafetyAction } from './safety'
import type { TerrainSource } from './terrainSense'
import {
  DEFAULT_STATION, STATION_OFFSETS, stationCommand, stationPoint,
  type StationConfig, type StationOffset,
} from './station'
import {
  DEFAULT_WINGMAN, LEVEL_SELF_DEFENCE, createWingmanState, selectWingmanTarget,
  type WingmanConfig,
} from './wingman'
import { rallyCommand } from './rally'
import { createShipAim, pickShipTarget, resetGroundStrafe } from './shipAttack'
import {
  AI_RELEASE_FLOOR, BOMB_PROFILE, createBombAim, resetBombAim, stepBombReleaseWait,
} from './bombRun'
import type { StrikeProfile } from './strikeRun'
import { createStrikeState } from './strikeRun'
import {
  createDiveBombState, type DivePhase,
} from './diveBomb'
import { BOMB_BLAST_RADIUS, type BombBay } from '../weapons/bomb'
import type { Ship, ShipClassId } from '../world/ships'
import type { OrdnanceKind } from '../weapons/stores'
import type { GroundTarget } from '../world/groundTargets'
import type { GroundUnitId } from '../specs/ground'
import { ACE, type DifficultyProfile } from './profile'
import type { FlightOrder } from './commandTypes'
import { losBlocked } from '../world/occlusion'
import type { SkySight } from '../world/skySight'
import { NO_INTERCEPT } from '../world/lead'
import { bestSustainedTurnRadiusCached } from '../analysis/envelope'
import { scanThreat, type ThreatNotice } from './threatScan'
import { ESCORT_OFFSETS, selectEscortIndex } from './escortStation'
import { createConvoyInterceptState, resetConvoyIntercept, selectConvoyIntercept } from './convoyIntercept'

/**
 * 高度鎖的緩衝，m：鎖畫在參考高度（轟炸機／目標）下方這麼多。
 * 【為什麼不是旋鈕】它與 `floorAltExit`（出場遲滯）共同定義這條帶的形狀，
 * 兩個一起調才有意義；要掃描時再升格。
 */
const FLOOR_BUFFER = 100
/**
 * 追擊時允許沉到敵人下方多深，m。
 *
 * 【為什麼與 `FLOOR_BUFFER` 分家】兩條線守的東西不同：沉到**被護送者**
 * 下面是失職（緊，100）；沉到**敵人**下面 150~300 m 是低位 yo-yo ——
 * 教科書的纏鬥動作，切進圈內側換速度抄近路。共用 100 的帶寬時，跟著敵人
 * 迴旋的每一次 yo-yo 都觸發 extend(高度) 拉高 1~3 秒，一拉高敵人就飛走、
 * 咬住的尾就丟了。這條護欄要擋的是持續深潛（實測鑽到編隊下 280 m 不
 * 回頭），不是三秒的戰術下沉。
 */
const CHASE_FLOOR_BUFFER = 300
import type { Aircraft } from '../aircraft/Aircraft'
import { clearStick, createCommand, type Command, type Controller } from '../control/Controller'

/** 意圖仲裁與包絡查詢的頻率，Hz。 */
export const AI_DECISION_HZ = 10

export { AI_RELEASE_FLOOR }

const FWD = new Vector3(0, 0, -1)

/** 這個距離內瞄準條件成立才算「有射擊機會」，m；再遠打得到也多半打不中 */
const STALEMATE_SHOT_RANGE = 800
/** 後方多近才開始越來越緊張，m */
const DANGER_TAIL_RANGE = 1000
/** 隊友在這個距離內會喊「你後面有人」，m */
const MATE_WARN_RANGE = 2000
/** 不知道他在哪持續多久才算，s */
const AWARE_HOLD = 1.5
const HEARD_AT = new Vector3(), HEARD_V = new Vector3()
/** 算敵我人數的範圍，m */
const ODDS_RANGE = 2500
const AWAY = new Vector3()

/** 脫離時往遠離他的方向偏，一次最多偏 40°；俯仰沿用脫離本來的那一份 */
function headAway(self: Aircraft, target: Aircraft, aim: Vector3): void {
  const v = self.state.velocity, y = aim.y
  AWAY.copy(self.state.position).sub(target.state.position)
  const turn = Math.atan2(v.x * AWAY.z - v.z * AWAY.x, v.x * AWAY.x + v.z * AWAY.z)
  const a = Math.max(-0.7, Math.min(0.7, turn)), c = Math.cos(a), s = Math.sin(a)
  const h = Math.max(1, hypot2(v.x, v.z)), flat = Math.sqrt(Math.max(0, 1 - y * y))
  aim.set((v.x * c - v.z * s) / h * flat, y, (v.x * s + v.z * c) / h * flat)
}

/**
 * 護航長機守在友軍轟炸機的哪裡（`escortStation`）：後方 150 m、左右各 350 m、上方 450 m。
 * 索引是 `selfIndex % 2`，兩側輪流。**起始值，由試飛裁定。**
 *
 * 【上方 450 m】在轟炸機上方才看得出是護航；也在輕型防空的射程（2,640 m）之內，所以不再高。
 */
/**
 * 敵機 AI。實作 `control/Controller`，所以 `World` 一個字都不用改。
 *
 * 【全部的狀態都住在這裡】`assess` / `rules` / `steer` / `fire` / `safety`
 * 都是純函數（spec §4.3）——這是 L4 的對戰矩陣能在 node 裡跑幾百場的前提。
 */
export class AiController implements Controller, ThreatNotice {
  private readonly output = createCommandOutputState()
  /** 正式防禦換招預設啟用；展示區舊版對照可明確停用，避免疊加兩套操縱。 */
  defenceManeuversEnabled = true
  readonly defensive = new DefenceManeuvers()
  /** 攻擊換招預設啟用；展示區 A 組可停用以比較同一套正式流程。 */
  attackManeuversEnabled = true
  readonly offensive = new AttackManeuvers()
  /** 追擊的僵持量表：繞太久就換打法 */
  readonly stalemate = new Stalemate()
  readonly turnPlan = new TurnPlan()
  /** 打完一輪怎麼離開 */
  readonly leavePlan = new LeavePlan()
  readonly leadTurn = new LeadTurn()
  /** 追瞄時眼中的敵機：反應延遲之前看到的，推算到現在 */
  readonly foresight = new Foresight()
  /** 這一步照推算追瞄，瞄準方向不再延後 */
  foreseen = false
  private readonly apart = new Apart()
  private readonly leadAim = new Vector3()
  /** 危險量表：被追的時候多緊張，決定防禦守到什麼時候 */
  readonly danger = new DangerGauge()
  /** 俯衝轟炸機被戰鬥機咬住時想不想先閃 */
  readonly dodge = new DodgeWill()
  /** 打地面目標的戰鬥機想放下目標去自衛的意願。滿了就插隊，退完才回去打目標 */
  readonly guard = new DodgeWill(GUARD)
  /** 察覺量表：每一架敵機發現了沒有 */
  readonly awareness = new Awareness()
  /** 手上這個目標最後在哪裡看到；看不到時追的是猜的位置 */
  readonly lastSeen = new LastSeen()
  /** 雲與太陽擋不擋視線。null = 都看得到。由 `wireBattleAi` 接上 */
  sky: SkySight | null = null
  /** 上一個決策拍對付的來襲者被雲擋住 */
  private attackerHidden = false
  /** 附近哪裡危險：其他敵機的槍口、敵方防空區 */
  readonly dangerField = new DangerField()
  /** 挑地面與海上目標時，去打每一個要多少代價 */
  private readonly routeCost = new RouteCost(this.dangerField)
  /** 每一架候選：能不能挑、打他要多花幾秒、換算成評分的比例 */
  private known = new Uint8Array(0)
  private extra = new Float64Array(0)
  private worth = new Float64Array(0)
  /** 換目標與掩護隊友的意願 */
  readonly will = new TargetWill()
  /** 打每一架要幾秒，挑最快打得到的 */
  readonly targetPlan = new TargetPlan()
  /** 還遠的時候往哪裡飛 */
  readonly hotEdge = new HotEdge()
  private readonly situation: TargetSituation = {
    known: new Uint8Array(0), held: -1, focus: -1, lead: -1, wingman: false, strayed: false, intercept: false, floor: 0,
  }
  /** 戰意量表：想不想先離開 */
  readonly resolve = new Resolve()
  /** 上一步的血量，用來看有沒有被打中。NaN = 還沒量過 */
  private lastHp = NaN
  /** 上一個決策拍之後有沒有被打中 */
  private hitSinceDecision = false
  /** 上一個決策拍對現任有沒有射擊機會 */
  private hadShot = false
  private scanSelf: Aircraft | null = null
  private matesNear = false
  private wary = false
  /** 最後一次知道每一架敵機在哪是幾秒時 */
  private knownAt = new Float64Array(0)
  /** 這一架的個性。沒有接線時是中性的 */
  pilot: Pilot = NEUTRAL_PILOT
  /**
   * 量表這一整層的開關。false = 只剩固定規則，供新舊對照。
   */
  gaugesEnabled = true
  private readonly groundPlan = createGroundRunPlan()
  /** 掃射一趟的飛法，內容由 `update` 每步更新 */
  get groundRun(): GroundRunPlan | null { return this.gaugesEnabled && GAUGES.ground > 0 ? this.groundPlan : null }
  readonly defenceThreats = new DefenceThreats()
  /** 最近一筆有效 Worker 預演的連續改出風險；只供 HUD／探針觀測。 */
  get recoveryUrgency(): number { return this.output.recoveryAssist.urgency }
  /** 硬改出後正在水平捕獲；只供探針與測試觀測。 */
  get recoveryCapture(): boolean { return this.output.groundCapture.active }
  /** HUD 顯示的當前戰術階段；`off` 代表沒有比意圖更細的行為要補充。 */
  get hudPhase(): string { return this.defensive.label !== 'off' ? this.defensive.label
    : this.stalemate.phase !== 'off' ? this.stalemate.phase
    : this.leavePlan.choice >= 0 && this.intent === 'extend' ? this.leavePlan.label
    : this.offensive.phase !== 'off' ? this.offensive.phase
    : this.gaugeLabel() || this.output.tacticalPhase }
  private gaugeLabel(): string {
    return !this.lastSeen.seen ? '找人' : this.resolve.leaving ? '先脫離' : this.will.cover >= 0 ? '掩護隊友' : ''
  }
  /** HUD 顯示的安全接管；`off` 代表原本意圖仍掌握控制權。 */
  get hudOverride(): string { return this.output.controlOverride }
  /** 這一格實際正在掃射的地面目標；只供探針與測試觀測。 */
  get groundTarget(): GroundTarget | null {
    if (!this.surface.groundAttackActive || this.surface.groundAim < 0) return null
    return this.groundTargets[this.surface.groundAim] ?? null
  }
  /**
   * 交戰對象。`board` 為 null 時由 `main.ts` 或測試設定；否則由
   * `selectTarget` 在每個決策節拍改寫。
   */
  target: Aircraft | null = null
  /**
   * 該點的海面高度，m。**不含地形。**
   *
   * 【為什麼地形不寫進這裡】它還被 stationPoint、stationCommand、
   * steerCommand 讀。把「前方山高」寫進來，整套站位與操舵會以為地板
   * 抬高了，僚機會莫名其妙爬升。地形只在 emit 裡合成一個
   * 局部值餵給安全層。
   */
  seaHeight = 0

  /**
   * AI 的地形來源。null = 平海面，**走的是與地形進來之前逐位元相同的路徑**。
   *
   * headless 的對戰矩陣、AI 護欄與 replayDigest 都不設定它 —— 那是既有基準
   * 不必重錄的原因。由 main.ts 的 wireTerrain 注入。
   */
  terrain: TerrainSource | null = null

  /**
   * 這一場的船。**空陣列 = 這一場沒有船**，而那是絕大多數的場次 ——
   * 對艦那一段於是連問都不會問，一格成本都不多付。
   *
   * 【為什麼是注入而不是 import 一個世界】與 `terrain` 同一個理由：
   * `AiController` 不持有 `World`，而 `main.ts` 每幀掃一次把它接上
   * （見 `wireTerrain`）。
   */
  ships: readonly Ship[] = []

  /**
   * 這一場的地面目標。與 `ships` 同一個生命週期、同一個注入點 —— 漏接的
   * 症狀是轟炸機在純建築的關卡一枚都不投、畫面上一切正常。
   */
  groundTargets: readonly GroundTarget[] = []

  /**
   * 任務指定的優先掃射單位。null = 空戰照舊優先。核心只認單位，不認關卡；
   * 德 M3 的限定由任務卡接進來。
   */
  priorityGroundUnit: GroundUnitId | null = null
  /** 任務／小隊指定的優先艦級；null 表示依距離選船。 */
  priorityShipClass: ShipClassId | null = null
  /** 小隊指定的那一艘船（`ships` 的序號），蓋過艦級；−1 = 沒有指定。由接線抄自席位 */
  priorityShip = -1
  /** 與掛載同步；空艙補彈期間仍保留武器種類。 */
  ordnanceKind: OrdnanceKind = 'bomb'

  /**
   * 戰鬥機只打飛機、不去掃射地面（俯衝轟炸機照常）；沒有空中目標時守在友軍轟炸機旁。
   * false = 沒有空中目標就掃射。
   *
   * 【為什麼要它】沒被分到目標的僚機預設去掃射地面（`strafeGround`），長機在空戰時整隊只剩
   * 長機在打；敵機還沒進場時整隊也會離開轟炸機去掃地，或沒有目標的長機直飛出場。護航要留在轟炸機旁：
   * 僚機飛站位跟長機，長機飛站位跟最近的友軍轟炸機（`escortStation`）。
   * 任務卡由 `MissionTuning.airOnly` 接進來。
   */
  airOnly = false
  /** 任務指定優先攔截被護送編隊；由戰鬥指揮層依陣營接線。 */
  interceptConvoy = false
  readonly convoyIntercept = createConvoyInterceptState()
  /** `escortStation` 守著的友軍轟炸機，`board.candidates` 的索引；−1 = 沒有。只在決策拍重選 */
  private escortIndex = -1

  /**
   * 轟炸機目前鎖定的打擊目標。船或建築，價值優先（`attackShip`）。
   * 戰鬥機的掃射不讀它，讀的是 `shipAim`。
   */
  readonly strikeRef: StrikeRef = { kind: 'ship', index: -1 }

  /**
   * 這一台的彈艙。**`null` = 沒有接線**（試驗場與探針）。場上每一架都有彈艙物件，
   * 沒掛彈的容量是 0 —— 問「掛了彈沒有」要看 `capacity`。
   *
   * 【為什麼是本體而不是容量】狀態機要知道**現在還有沒有東西可以放** ——
   * 空了就該脫離。只給容量的話它會一直飛攻擊航路而不知道手上是空的
   * （實測累計 115 秒的「空手飛一趟」）。
   *
   * 【為什麼是注入】`AiController` 不持有 `Combatant`。由 `main.ts` 的
   * `wireTerrain` 每幀接一次，與 `ships` 同一個生命週期。
   */
  bombBay: BombBay | null = null

  /**
   * 炸彈的阻力係數。**必須與 `World.bombDrag` 是同一個值** —— 兩份會漂開，
   * 症狀是「AI 算的落點與飛出去的那一顆不一樣」而且畫面上只是投不準。
   */
  bombDrag = 0

  /** 掛的那一顆炸彈的殺傷半徑，m。`wireBattleAi` 由掛載接上；沒接時用基準彈 */
  bombBlastRadius = BOMB_BLAST_RADIUS

  /** 對艦攻擊的狀態機。與 `shipAim` 同一個性質。 */
  readonly strike = createStrikeState()

  /**
   * 這一台的攻擊剖面。**魚雷機換成雷擊那一份。**
   *
   * 【為什麼可注入】狀態機與武器無關（`ai/strikeRun.ts`），差異全在剖面上。
   * 寫死 `BOMB_PROFILE` 的話魚雷那一支要改這裡，而那正是不該共用的東西。
   */
  strikeProfile: StrikeProfile = BOMB_PROFILE

  /**
   * 目前鎖定的**艦上目標**：哪一艘船的哪一個砲位。`ship` 為 −1 = 沒有。
   *
   * 【為什麼與 `targetIndex` 分開】那一格是 `TargetBoard.candidates` 的
   * 索引，而船不在那張表裡。共用一個欄位就得在每個讀它的地方先問
   * 「這是飛機還是船」—— 那正是 spec §2 拒絕過的那種污染。
   *
   * 【為什麼要記到砲位】掃射艦隊做的事就是打掉防空砲，而砲位也是這一期
   * 唯一打得掉的東西。只記船的話飛機會瞄一塊空甲板。
   */
  readonly shipAim = createShipAim()

  /**
   * 掛彈戰鬥機的落彈點瞄準。**只有 `spec.role === 'fighter'` 用得到** ——
   * 轟炸機走的是 `strike` 那一套。
   */
  readonly bombAim = createBombAim()
  /** 對地航次的私有狀態，只在建立控制器時配置一次。 */
  private readonly surface = createSurfaceAttackState()
  /**
   * 俯衝投彈的狀態（`ai/diveBomb.ts`）。**只有 `spec.diveBomber` 的機種會動它**；其他機種這一份
   * 永遠是初始值。
   */
  readonly diveBomb = createDiveBombState()
  /** 俯衝投彈現在在哪一個相位。探針與測試讀 */
  get diveBombPhase(): DivePhase { return this.diveBomb.phase }
  /** 只供 HUD／探針／測試辨認目前是進場還是離場。 */
  get groundStrafePhase() { return this.surface.groundStrafe.phase }
  /** 本次離場動態算出的回頭門檻，m；非離場時為 0。 */
  get groundStrafeReattackRange() { return this.surface.groundStrafe.reattackRange }

  /**
   * 護航：飛站位守在最近的友軍轟炸機（`role === 'bomber'`）旁，偏置見 `ESCORT_OFFSETS`。回傳 true
   * 代表 `out` 已經寫滿；沒有友軍轟炸機（全滅或本來就沒有）回 false。
   *
   * 【站位點只跟水平航跡】`stationPoint` 的高度是轟炸機的高度加偏置，轟炸機俯衝時護航機跟著降到它上方，
   * 不會追進俯衝。【兩側輪流】左右由 `selfIndex` 的奇偶決定，兩個小隊的長機不會疊在同一點。
   * 【只在沒有目標時走到這裡】有空中目標就照自由獵手打，打完再回來。
   */
  private escortStation(self: Aircraft, decide: boolean, out: Command): boolean {
    // 【只給戰鬥機】轟炸機自己就是被守的那一個；放行的話它會挑到自己、對著自己飛站位
    if (self.spec.role !== 'fighter') return false
    const candidates = this.board?.candidates
    const me = candidates?.[this.selfIndex]
    if (candidates === undefined || me === undefined) return false
    this.escortIndex = selectEscortIndex(self, candidates, this.selfIndex, this.escortIndex, decide)
    if (this.escortIndex < 0) return false
    stationCommand(
      self, candidates[this.escortIndex]!.aircraft, ESCORT_OFFSETS[this.selfIndex % 2]!,
      this.seaHeight, out, this.stationConfig,
    )
    return true
  }

  /**
   * 清掉地形的鎖存。**換場、換座位、重生之後都要呼叫。**
   *
   * playerAi 跨場重用，resetBattle 在玩家接手過座位之後也會建新的控制器 ——
   * 上一場「我正在繞第 17 座島」的承諾不得帶進新的一場。
   */
  clearTerrainState(): void {
    resetCommandOutputTerrain(this.output, this.selfIndex)
    // 【攻擊狀態機也要清】上一場「我正在對第 3 艘做直飛」的鎖定不得帶進
    // 新的一場 —— 與地形的承諾同一個理由，也同一個呼叫點。
    resetSurfaceAttack(this.surface, this)
    this.escortIndex = -1
    this.dodge.reset()
    this.guard.reset()
    resetConvoyIntercept(this.convoyIntercept)
    this.resetAirTactics()
    this.resetGauges()
  }

  /**
   * 放掉空層鎖（連同它記住要回去的高度 `band.perch`）與空戰那一趟通過的上膛。
   *
   * 【跨場與重開一場都要】`playerAi` 跨場重用，`resetBattle` 也沿用原本的
   * 控制器，而重開之後的目標常常是同一架飛機 —— 「換目標就清」擋不住。
   * 留著的話開場第一次上鎖就會去爬上一場記下的那一層。
   */
  resetAirTactics(): void {
    this.offensive.reset()
    this.stalemate.reset()
    this.turnPlan.reset()
    this.leavePlan.reset()
    this.leadTurn.reset()
    this.foresight.reset()
    this.apart.reset()
    this.danger.reset()
    this.hadShot = false
    this.defensive.reset()
    this.defenceThreats.reset()
    this.band.kind = 'off'
    this.band.hold = 0
    clearBandPerch(this.band)
    this.bandTarget = null
    resetAirPass(this.airPass)
  }

  /**
   * 清掉跨目標的量表：發現了誰、想打誰、想不想走。換場、重開一場、重生時呼叫。
   *
   * 【不能併進 `resetAirTactics`】那一支在沒有空中目標時每一步都會跑。察覺量表跟著
   * 每步歸零的話，飛編隊的僚機永遠發現不了後方來的人，而且畫面上看不出原因
   */
  resetGauges(): void {
    this.awareness.reset()
    this.lastSeen.reset()
    this.knownAt.fill(-Infinity)
    this.attackerHidden = false
    this.dangerField.clear()
    this.will.reset()
    this.targetPlan.reset()
    this.hotEdge.reset()
    this.resolve.reset()
    this.lastHp = NaN
    this.hitSinceDecision = false
  }

  /** 丟掉反應延遲佇列裡排著的指令（見 `CommandDelay.reset`） */
  dropPendingCommands(): void {
    this.output.delay.reset()
  }
  profile: DifficultyProfile = ACE

  /**
   * 目標選擇的共享指派板。
   *
   * 【null 時完全是 M4 的行為】`target` 由外部指派、不做選擇。M4 的全部
   * 測試與 `bench/ai-load.ts` 因此一個字都不用改（M5 spec §6.6）。
   */
  board: TargetBoard | null = null
  /** 自己在 `board.candidates` 裡的索引。`board` 為 null 時不使用 */
  selfIndex = -1
  targetConfig: TargetConfig = DEFAULT_TARGET

  /**
   * 站位參考機，同時也是**掩護對象**（M6 spec §5.1）。
   *
   * 【null 時完全是 M5 的行為】自由選目標、沒有目標就平飛。Schwarm 長機、
   * 落單者、以及還沒接線的實例都走這一條，所以 M4 的全部測試與
   * `bench/ai-load.ts` 一個字都不用改。
   */
  stationReference: Aircraft | null = null
  /** 站位參考機在 `board.candidates` 裡的索引；−1 = 無 */
  stationReferenceIndex = -1
  /** 這一架的站位偏置。`stationReference` 為 null 時不使用 */
  stationOffset: StationOffset = STATION_OFFSETS[0]!
  stationConfig: StationConfig = DEFAULT_STATION
  wingmanConfig: WingmanConfig = DEFAULT_WINGMAN
  /**
   * 上一個決策節拍算出的站位誤差，m。供 HUD、telemetry 與測試讀取。
   *
   * 【為什麼是 10 Hz 而不是每步】只有僚機的目標選擇讀它，而那本來就是
   * 決策節拍。整合測試的抽樣頻率遠低於 10 Hz，讀得到的精度綽綽有餘。
   */
  stationError = 0

  /**
   * 目前對我威脅最大的敵機。`board` 為 null 時恆為 null（退化成 M4 行為）。
   *
   * 【為什麼要記住是誰】`defend` 的破防方向要繞著**真正在打我的那一架**算，
   * 而它常常不是我的目標 —— 實測 20v20，長機 97.8% 的鎖定來自非目標敵機。
   *
   * 【為什麼它不改變 `target`】「誰在打我」與「誰最好打」是兩個問題。把它們
   * 綁在一起會變成：他打我 → 我切過去 → 他拉開 → 我又切回來，也就是剛修掉的
   * A→B→A 猶豫。閃躲只改**動作**，不碰目標選擇；至於要不要轉去打他，
   * `selectTarget` 的評分裡本來就有威脅項，會走正常的、有遲滯保護的路徑。
   */
  threatSource: Aircraft | null = null

  /**
   * 指揮層下來的命令；`null` = 自由交戰。由 `setup.ts` 每步寫入。
   *
   * 【它是外部覆寫，不是仲裁表裡的一列】見 `update` 裡那兩行的註解。
   */
  order: FlightOrder | null = null

  /**
   * **無條件飛向 `order.point`。** 被護送的那幾架（編組表上 `duty === 'transit'`）
   * 由 `setup.ts` 每步寫成 true。
   *
   * ── 它與一般的集合令差在哪 ──────────────────────────────
   *
   * 一般的集合令仍然讓位給閃躲：`defendLatch` 一上，意圖就變成 `defend`
   * （「閃躲永遠優先」）。那對戰鬥機是對的 —— 撤退途中被咬住還硬飛就是
   * 送死。
   *
   * 對**被護送的**那幾架不是：轟炸機被瞄準就滾轉不合理，它需要一個無條件
   * 移動到集合點的行動狀態。實測值印證那個「不合理」：接觸之前滾轉恆為 0.0°，
   * 接觸之後衝到 85~89°，整隊的橫向散布由 600 m 撐開到 1,731 m ——
   * 畫面上是四架 B-17 一邊翻滾一邊各自跑掉，而真機的編隊是硬著頭皮飛完。
   *
   * ── 它關掉的**只有**閃躲 ───────────────────────────────
   *
   * 安全層（`applySafety`，拉平不撞海）照跑，砲塔照打（那一層完全不經過
   * 控制器，見 `world/turrets.ts`）。**這一條不是無敵，是不迴避。**
   */
  transit = false

  /**
   * 這一架在撤離：`order` 是飛往撤離點的集合令。由 `setup.ts` 每步寫入。
   *
   * 【它關掉的是對地與對艦】集合令只管「沒有空中目標時去哪裡」，而任務的
   * 地面優先目標、掃射與對艦都排在那之前 —— 不擋的話整隊會留在車隊上空
   * 繼續炸，撤離令永遠輪不到。空戰那一側由集合令本身壓成 rally／defend，
   * 所以照樣會閃躲，只是不回頭打。
   */
  evacuating = false

  /**
   * 集火命令指定的那一架。`null` = 沒有指定。由 `setup.ts` 每步寫入。
   *
   * 【為什麼不直接放在 `FlightOrder` 裡】命令住在 `src/ai/command.ts`，而
   * 那一層只吃索引不吃 `Aircraft`（規劃是純函數，見該檔的註解）。索引解析
   * 成 `Aircraft` 是 `battle` 層的事 —— 與 `stationReference` 同一個手法。
   *
   * 【陣亡由 `setup.ts` 擋】它解析索引時若那一架已經退場就寫 `null`。
   * `AiController` 不必知道「命令裡的索引可能過期」這回事。
   */
  focusTarget: Aircraft | null = null

  /** 供 HUD、telemetry 與測試讀取 */
  intent: Intent = 'approach'
  /**
   * 上一個決策節拍的幾何模式。**只為量測存在**，與 `intent` 同一個理由公開。
   *
   * 【為什麼光看 `intent` 不夠】幾何模式**壓過**意圖（`steerCommand` 的第一
   * 個分支），所以「AI 現在在做什麼」是 `(intent, mode)` 這一對決定的，不是
   * 意圖單獨決定的。診斷「AI 在原地垂直繞圈」時，只有意圖的時間序列看不出
   * 迴路 —— `extend` 與 `speedRecover` 都會壓機頭，而它們一個是意圖、一個
   * 是模式。見 `test/tools/stall-loop.probe.ts`。
   *
   * 沒有目標的那三條早退路徑不更新它（那些路徑根本不算幾何模式）。
   */
  mode: SteerMode = 'normal'
  safetyActive = false
  /**
   * 安全層這一格接管了哪一種：`'none'` / `'ground'`（撞地）/ `'stall'`（失速）。
   *
   * 【為什麼不只留 `safetyActive`】兩個接管的補救方向相反，量「安全層介入率」
   * 時混在一起會量到不相干的東西 —— 見 `SafetyAction` 的註解。`safetyActive`
   * 保留原語意（有沒有介入），需要分辨的護欄讀這一個。
   */
  safetyAction: SafetyAction = 'none'
  /**
   * 上一格的射擊解強度鏡像。**只為量測存在**（spec §7.3 的觀測值：「命令
   * 發出的那一格，受命飛機正握有射擊解」的次數）。
   *
   * 【為什麼不直接公開 `sit`】那會讓外部依賴整個 `Situation` 的形狀，而它是
   * 內部資料結構。鏡像一個純量的相依面積最小。
   *
   * 【為什麼不用 `intent === 'engage'` 當代理】代理量會把「approach 中被
   * 拉走」誤算成無害，而那正是要看的東西。
   */
  shotInstant = 0
  trackingSeconds = 0
  /**
   * 警戒（「有人的預瞄環套在我身上」）已經持續幾秒。
   *
   * 【為什麼與 `trackingSeconds` 分開】後者是在 `sit.threatInstant > 0` 時
   * 累積的，而那個量在 `THREAT_RANGE`（900 m）外恆為 0 —— 共用計時器等於
   * 把警戒也綁回 900 m，而警戒的射程是由武器決定的（約 1064 m）。飽和時間
   * 也刻意不同：警戒 0.5 s、跟蹤 1.0 s。
   */
  alarmSeconds = 0
  /**
   * 累計做過幾次意圖仲裁。
   *
   * 【為什麼公開】相位錯開（M5 spec §6.4）唯一可自動化的觀測量。人工驗收
   * 看的是「幀率沒有週期性頓挫」，那不可能寫成斷言；「40 架的決策沒有擠在
   * 同一步」則可以。
   */
  decisionsMade = 0

  /**
   * 這一格的態勢。**唯讀** —— 只有 `evaluateGeometry` / `evaluateEnergy` /
   * `evaluateThreat` 能寫。
   *
   * 【為什麼公開】與 `rules`、`defend`、`mode` 同一個理由：診斷「AI 為什麼
   * 這樣飛」時，行為是態勢的函數，只看輸出（`intent`、`aimWorld`）永遠只能
   * 猜。`test/tools/stall-loop.probe.ts` 讀 `cornerRatio` 與 `pullCeiling`
   * 去分辨「速度不足」與「拉桿被紀律夾住」——兩者的症狀一樣、修法相反。
   */
  readonly sit = createSituation()
  private readonly targetState = createTargetState()
  private readonly basis = createEngageBasis()
  /**
   * 規則層的閂鎖狀態。**唯讀** —— 只有 `stepRules` 能寫。
   *
   * 【為什麼公開】與 `intent`、`safetyActive` 同一個理由：測試要分辨
   * `extend` 是**哪一個理由**觸發的。三個理由裡兩個是「跟他比」、一個是
   * 「我自己飛不動了」，只看 `intent` 分不出來 —— 而「劣勢方應該更常脫離」
   * 這個主張只對前兩個成立（M11 spec §4.1）。
   */
  readonly rules = createRuleState()
  /**
   * 意圖仲裁的設定。**掃描與消融換這個欄位，不要改 `DEFAULT_RULES`** ——
   * 那是模組層級的共用物件，改它會讓同一支測試裡的兩檔互相污染，而且逼
   * 所有用到它的測試必須串行。
   */
  rulesConfig: RuleConfig = DEFAULT_RULES
  /**
   * 破防層的跨格狀態（目前只有反轉的倒數）。**唯讀** —— 只有 `stepDefend`
   * 能寫。與 `rules` 同一個理由公開：反轉是一個展開中的動作，有沒有真的
   * 發生過，只看 `intent` 是看不出來的。
   */
  readonly defend = createDefendState()
  /**
   * 「追不上預瞄點」的閂鎖。**唯讀** —— 只有 `stepTrack` 能改。
   * 探針與測試靠它讀閂鎖佔時。
   */
  readonly track = createTrackState()
  /**
   * 空層鎖的跨格狀態。與 `defend`、`track` 同一個位階 —— `steer.ts` 是純函式，
   * 「進入那一刻的高度」必須由持有狀態的這一層記。
   */
  readonly band = createBandState()
  /** `band.perch` 是對哪一個目標記的 */
  private bandTarget: Aircraft | null = null
  /** 空戰那一趟通過：上膛了沒。見 `stepAirPass` */
  private readonly airPass = createAirPassState()
  private readonly knobs: Knobs = { leadLag: 1, vertical: 0, diveIas: 0 }
  private readonly wingmanState = createWingmanState()
  private readonly station = new Vector3()
  /**
   * 延遲之前的指令。`update` 的三條輸出路徑全部寫進這裡，再由 `emit` 經過
   * 反應延遲流進呼叫端的 `out`。
   */
  private readonly raw = createCommand()
  /** 距離下一次意圖仲裁還有多久，s */
  private decisionTimer = 0
  /** 這一步是不是決策拍。`emit` 用它決定要不要補跑投彈判斷 */
  private decideNow = false

  /**
   * 扳機的點放狀態，滿足 `weapons/burst.ts` 的 `BurstCycle`。**唯讀** ——
   * 只有 `stepRandomBurst` / `resetBurst` 能寫。
   *
   * 【為什麼是三個公開欄位而不是一個私有物件】結構型相容要求欄位名逐字
   * 相同（`TurretState` 那一側先有這三個名字，而它被兩支快照測試釘住）。
   * 公開的另一個好處與 `rules`、`defend` 相同：測試分得出「沒開火」是
   * 幾何不成立還是正好在停火段。
   */
  burstFiring = true
  burstTimer = DEFAULT_AI_BURST.on
  burstScale = 1
  /** 點放抽過幾輪、這一輪開火段的長度，s。見 `stepRandomBurst` */
  burstDraw = 0
  burstLength = DEFAULT_AI_BURST.on

  /**
   * 上一個物理步瞄得多準，`shouldFire` 寫進來。**點放的工作週期讀它。**
   *
   * 【為什麼存在實例上】`stepBurst` 排在 `shouldFire` 之前（節拍要先算），
   * 所以用的一定是上一步的值 —— 差一個 4 ms 的子步，看不出也聽不出。
   */
  readonly aim: FireAim = { error: DEFAULT_FIRE.trackingCone }

  /** 這一步點放開著嗎。`update` 每步寫一次，掃射那條路徑讀它 */
  private burstOpen = false
  /**
   * 點放的節奏。**與 `targetConfig`、`wingmanConfig` 同一類：可注入。**
   * `{ on: 任意, off: 0 }` 等於關掉這一層 —— 消融用。
   */
  burstConfig: BurstConfig = DEFAULT_AI_BURST
  /**
   * 上一次拿來錯開點放的座位索引。**−2 是哨兵** —— `selfIndex` 的初值是
   * −1，兩者不同才保證第一次 `update` 一定會攤一次。
   *
   * 【為什麼是 lazy 而不是由 `setup.ts` 呼叫】`selfIndex` 在建構之後才寫入
   * （`setup.ts` 兩處、`main.ts` 兩處），要求四個呼叫端都記得再呼叫一次
   * 「攤點放」是一條遲早會漏掉的規矩，而漏掉的症狀是**整隊同一根扳機**
   * ——那正是這一層要避免的東西。索引換人（代飛）時也會自動重攤。
   */
  private burstSeed = -2

  /**
   * 當前目標在指派板上的索引。−1 = 沒有目標。
   *
   * 【為什麼不用 `board.assignments[selfIndex]`】集火時 `this.target` 被
   * `focusTarget` 覆寫，而 `assignments` 沒有跟著更新（焦點索引是 `battle`
   * 層另外解析的）。戰術層用它判斷「換目標了沒有」，錯的識別會讓計量的重置
   * 每一拍都誤觸發。
   */
  targetIndex = -1
  update(self: Aircraft, dt: number, out: Command): void {
    const period = 1 / AI_DECISION_HZ
    const reference = this.stationReference
    const raw = this.raw
    // 掛炸彈戰鬥機攻艦可被直接威脅打斷；魚雷機、轟炸機與俯衝轟炸機維持原流程。
    const fighterShipSelfDefence = usesFighterBombRun(this, self) && this.ships.length > 0
    this.surface.groundAttackActive = false
    this.surface.groundStrafeActive = false
    // 【投彈每步先歸零】`raw` 是長存物件，別的航路不寫這一格。不清的話
    // 一次釋放之後它會殘留 true，整艙會在下一次進入任何航路時倒光。
    raw.bombing = false
    // 只有追瞄那一段會設；殘留的話別的航路會跳過反應延遲
    this.foreseen = false
    raw.lift.set(0, 0, 0)
    // 【正飛的提示同理】投彈準備會寫它；殘留的話空戰也會被綁成只准推頭
    raw.upright = false
    // 【強制翻轉後拉同理】只有俯衝投彈的翻轉相位寫它
    raw.pull = false
    // 【跟瞄同理】只有空戰交戰那一條寫它；對地、對艦、站位、集合、平飛都早退
    raw.trackTurn = false
    // 【投彈高度下限直接寫進輸出】不走延遲緩衝；每一條路徑都一樣，沒有要延遲的東西
    out.releaseFloor = AI_RELEASE_FLOOR
    clearStick(out)
    const plan = this.groundPlan
    plan.floor = Math.max(this.seaHeight, this.output.sense.floor)
    plan.recoveryNeeded = this.output.recoveryNeeded
    plan.rescued = this.output.groundRescue
    plan.steepness = 1 + (this.pilot.nerve - 1) * 0.5
    // 【排定的放手每步倒數】要在任何一條分支讀 `bombAim.release` 之前
    stepBombReleaseWait(this.bombAim, dt)

    // 【點放每步恰好推進一次，而且要在早退路徑之前】下面有三條 `return`
    // （飛站位、飛集合點、平飛）。只在交戰那條路徑推進的話，扳機的時鐘會
    // 在沒有目標的那幾秒**停住** —— 於是每一架一咬上目標都是從各自停下來
    // 的地方繼續，錯開的相位一場打下來就糊掉了。
    const burst = this.burstConfig
    if (this.burstSeed !== this.selfIndex) {
      this.burstSeed = this.selfIndex
      // `selfIndex` 為 −1（沒接指派板）時全部落在 k = 0，那本來就是
      // 「單機測試」的場景，沒有要錯開的對象
      resetBurst(this, Math.max(this.selfIndex, 0), burst.on, burst.off)
      this.burstDraw = 0
      this.burstLength = burst.on * this.burstScale
    }
    // 【工作週期跟著上一步瞄得多準】開火與停火的比例跟著準度走（`burstDuty`）；
    // 每次扣扳機多久在進入開火段時隨機決定（`stepRandomBurst`），平均不變；
    // 停火段不隨機。
    //
    // 【`off === 0` 就是沒有這一層】停火段的長度為 0 時會在同一步立刻翻回
    // 開火段（while 迴圈），所以恆為 true —— 消融不必另開分支。那時工作週期
    // 恆為 1，這一層照樣是關掉的
    const cycle = burst.on + burst.off
    const duty = burst.off > 0 ? burstDuty(this.aim.error, DEFAULT_FIRE.trackingCone) : 1
    // 【掃射那條路徑也要讀它】`strafeGround` 寫完 `raw` 就直接 emit 回去，
    // 拿不到這個區域變數 —— 存成欄位，兩條路徑才是同一根扳機
    this.burstOpen = stepRandomBurst(
      this, dt, cycle, duty, Math.max(this.selfIndex, 0), BURST_LENGTH_MIN, BURST_LENGTH_MAX,
    )
    const burstOpen = this.burstOpen

    const hit = this.takeHit()
    // 【節拍先算，分支後用】決策這一步要不要跑，必須在「有沒有目標」之前
    // 決定 —— 否則沒有目標時計時器不會前進，board 一設上去就會變成每個
    // 物理步都在選目標。
    this.decisionTimer -= dt
    const decide = this.decisionTimer <= 0
    this.decideNow = decide
    if (decide) {
      this.decisionTimer += period
      this.decisionsMade++
      this.bombAim.fresh = false
      if (reference) {
        stationPoint(reference, this.stationOffset, this.seaHeight, this.station)
        this.stationError = this.station.distanceTo(self.state.position)
      } else {
        this.stationError = 0
      }
      this.threatSource = this.scanThreat(self, period)
      // 危險圖這一拍重建過才拿來挑地面與海上目標（`sizeUp`）
      this.surface.route = null
      this.feelDodge(self, hit, period)
      this.feelGuard(self, hit, period, fighterShipSelfDefence)
      // 任務選敵先於一般空戰；沒有護送目標時原路回退，不改其他場次。
      const intercepting = this.interceptConvoy && !this.transit && !this.evacuating
        && this.board !== null && selectConvoyIntercept(
          this.convoyIntercept, this.board, this.selfIndex,
          reference === null ? -1 : this.stationReferenceIndex, period, this.targetConfig,
        )
      if (!intercepting) resetConvoyIntercept(this.convoyIntercept)
      if (this.transit) {
        // 【被護送的不挑目標，而且要把槽位還回去】`assignments` 是全場共用
        // 的一份，`countLocks` 靠它算分攤折扣。一架永遠不會開火的轟炸機
        // 若「鎖著」某個敵人，真正在打的護航機就會以為那一架已經有人顧了
        // ——一個看不出來的、只表現成「火力莫名其妙變弱」的損失。
        this.target = null
        this.targetIndex = -1
        const b = this.board
        if (b && this.selfIndex >= 0 && this.selfIndex < b.assignments.length) {
          b.assignments[this.selfIndex] = -1
        }
      } else if (intercepting && this.board !== null) {
        this.targetIndex = this.convoyIntercept.targetIndex
        this.target = this.board.candidates[this.targetIndex]?.aircraft ?? null
        // 還在編隊接近時沒有目標；進場之後才自己衡量先打誰
        if (this.targetIndex >= 0 && this.gauged(self) && GAUGES.shot > 0) {
          this.sizeUp(self, reference !== null)
          this.applyWill(period, reference !== null, true)
        } else this.will.reset()
      } else if (this.board) {
        const sized = this.gauged(self)
        if (sized) this.sizeUp(self, reference !== null)
        // 【角色分派】有站位參考機 = 僚機，走四級準則；否則是自由獵手
        this.target = reference
          ? selectWingmanTarget(
            this.wingmanState, this.board, this.selfIndex,
            this.stationReferenceIndex, this.stationError, period, this.wingmanConfig,
            this.gauged(self) && this.pilot.vigilance < Infinity && GAUGES.aware > 0 ? this.awareness : null,
          )
          : selectTarget(
            this.targetState, this.board, this.selfIndex, period, this.targetConfig,
            sized && GAUGES.sight > 0 && this.pilot.vigilance < Infinity ? this.known : undefined,
            sized && GAUGES.pick > 0 && GAUGES.shot === 0 ? this.worth : undefined,
          )
        // 【這裡讀 `assignments` 是對的】上面那兩支函數就是它的作者
        this.targetIndex = this.selfIndex >= 0
          && this.selfIndex < this.board.assignments.length
          ? this.board.assignments[this.selfIndex]! : -1
        // 【評分只是提議】真的換要等意願量表滿。集合令照命令；集火令只是加分
        const free = this.order === null || this.order.kind === 'focus'
        if (this.gauged(self) && free && (reference !== null || this.focusTarget === null || GAUGES.shot > 0)) {
          this.applyWill(period, reference !== null, false)
        } else this.will.reset()
      }
      // 【命令對僚機的意思】不是「你也飛去集合點」—— 那會讓編隊在路上散成
      // 一排。是「停止出擊」，於是它掉進下面「沒有目標 → 飛站位」那一格，
      // 自動貼著長機一起走。不需要任何新的協調機制（spec §5.3、§5.4）。
      //
      // 【LEVEL_SELF_DEFENCE 照樣插隊】「有人正在打我」不能被命令擋住，
      // 那與 rules.ts 讓 defend 豁免 minDwell、wingman.ts 讓跨級插隊豁免
      // switchMargin 是同一條原則。
      // 【集火時僚機不能被清掉目標】它要靠既有的 LEVEL_FOCUS（「打參考機
      // 正在打的那一架」）跟上長機。清掉會讓它掉進「沒有目標 → 飛站位」，
      // 集火就只剩長機一架在打 —— 那個戰術的整個意義就沒了
      if (!intercepting && this.order !== null && this.order.kind !== 'focus'
        && reference && this.wingmanState.level > LEVEL_SELF_DEFENCE) {
        this.target = null
        this.targetIndex = -1
      }
      // 【只覆寫長機】僚機走 LEVEL_FOCUS，那一級本來就有自衛與掩護插隊，
      // 「有人正在打我」不會被集火命令擋住。與集合點同一個手法：只操縱
      // 長機，編隊靠既有機制跟上，wingman.ts 一個字不動
      // 【量表服務的戰鬥機不覆寫】集火在挑目標時已經加分，旁邊有快得多就打得到的先打他
      if (!intercepting && this.focusTarget !== null && !reference && !(this.gauged(self) && GAUGES.shot > 0)) {
        this.target = this.focusTarget
        // 【集火的權威索引在命令上】`assignments` 那一格是它自由選的那一架
        this.targetIndex = this.order !== null ? this.order.focusIndex : -1
      }

      // 地面任務與掛炸彈戰鬥機攻艦都允許直接威脅插隊；空戰應接手來襲者，而非原本自由選的目標。
      if (!intercepting && (this.priorityGroundUnit !== null || fighterShipSelfDefence) && !this.evacuating) {
        const threat = this.guard.active ? this.threatSource ?? this.defenceThreats.reference : null
        const threatIndex = threat !== null
          ? this.board?.candidates.findIndex((candidate) => candidate.aircraft === threat) ?? -1
          : -1
        const preferred = threatIndex >= 0 ? this.board?.candidates[threatIndex] : undefined
        const me = this.board?.candidates[this.selfIndex]
        // 只有原本能攻擊的敵艦才啟用攻艦自衛；共用選船規則，不因友船、沉船或超距船改寫空戰命令。
        const canInterrupt = this.priorityGroundUnit !== null
          || (threatIndex >= 0 && me !== undefined && pickShipTarget(
            self.state.position, me.team, this.ships, this.shipAim, self.state.velocity, this.priorityShipClass,
            this.priorityShip, this.surface.route,
          ))
        if (preferred !== undefined && preferred.alive && canInterrupt) {
          this.target = preferred.aircraft
          this.targetIndex = threatIndex
          if (this.board !== null && this.selfIndex >= 0) {
            this.board.assignments[this.selfIndex] = threatIndex
          }
        }
      }
    }

    // 【俯衝轟炸機在閃】不挑空中目標，只對付咬著它的那一架
    const dodge = this.dodge.active
    if (dodge) this.target = this.defenceThreats.reference ?? this.threatSource ?? this.target
    // 攔截期間不接受一般集火／集合改派；撤離與巡航在上面已排除。
    const intercepting = this.convoyIntercept.phase !== 'none'
    const order = intercepting ? null : this.order
    // 攻艦每一步都照當下的威脅；打任務地面目標的照累積的意願
    const directThreat = this.priorityGroundUnit !== null ? this.guard.active
      : this.threatSource !== null && threatFactor(this.threatSource, self) > 0

    // ── 轟炸機的對艦排在空中接戰與站位之前 ────────────────────
    //
    // 【為什麼要插在這裡】對艦分支若包在 `if (!target)` 裡、站位又排在它
    // 前面，實跑 `japan-m3` 48 步，五架 AI 一式陸攻的 `shipAim.ship` 全是
    // −1：長機選了空中目標，僚機都有站位參考。**整個功能會靜靜地不動作。**
    //
    // 轟炸機出擊就是為了炸船，空中目標與編隊都不該蓋過它。
    //
    // 【只對掛了彈的成立】每一架都有彈艙物件（沒掛彈的容量是 0），所以要看容量
    // 不能看 null。沒掛彈的戰鬥機進了這一支會丟下空中的敵機去掃射船；它們走
    // 下面的空戰仲裁，沒有空中目標時才由「沒有目標」那一支去打船。
    // `attackShip` 在沒有船時是一次早退，所以絕大多數場次連問都不會問。
    //
    // 【目標選擇仍然照跑】這一段排在 `if (decide)` 之後 —— 記分板的
    // assignments 與閂鎖不能因為「這一架去炸船了」而停止維護。
    //
    // 【任務指定了地面優先目標就不插隊】日 M2 灘頭擱淺的 LST 是紅隊的船，
    // 這一段排在卡車分支之前 —— 不擋的話疾風整隊掛著炸彈去炸 LST，車隊沒人管。
    // 地面目標打光之後，下面「沒有目標」那一支的對艦仍然接得住
    if (!dodge && !intercepting && this.bombBay !== null && this.bombBay.capacity > 0
      && this.priorityGroundUnit === null && !this.evacuating
      && !(fighterShipSelfDefence && directThreat)
      && attackShip(this.surface, this, self, decide, dt, raw, this.aim, this.burstOpen)) {
      // 與地面路徑同一個理由：空層鎖不沿用到對艦航路之後
      this.resetAirTactics()
      this.emit(self, dt, out)
      return
    }

    // ── 任務指定的地面優先目標 ─────────────────────────────
    //
    // 卡片只給單位 id；這裡不看國家、機種或關卡。沒有指定時短路，其他任務
    // 逐字走原路徑。敵機已經取得直接射擊解時，`threatFactor > 0` 與僚機的
    // LEVEL_SELF_DEFENCE 使用同一定義，先讓自衛插隊，不能為任務目標白白送命。
    const priorityGround = this.evacuating || intercepting ? null : this.priorityGroundUnit
    if (priorityGround !== null && !dodge && !(directThreat && !this.dives(self))
      && strafeGround(this.surface, this, self, decide, raw, this.aim, this.burstOpen, priorityGround)) {
      // 地面航次不沿用上一個空中目標的跟蹤／空層狀態；但 `target` 與指派板仍
      // 照常維護，直接威脅出現時下一格便有空戰目標可接手。
      stepTrack(this.track, 0, 0, false, dt)
      this.resetAirTactics()
      this.intent = 'approach'
      this.mode = 'normal'
      this.emit(self, dt, out)
      return
    }

    const real = this.target
    if (decide && this.sky !== null) {
      this.lastSeen.look(self, real, this.targetIndex, this.selfIndex, real !== null && this.veilOf(self, real) >= 1, this.sky, this.mateRange)
    }
    // 【以下全部照看到的飛】看不到他的時候 `target` 是猜的那一架，`real` 只拿來認是不是同一個人
    const target = real !== null && this.sky !== null
      ? this.lastSeen.view(real, this.sky.time, Math.max(this.seaHeight, this.output.sense.floor)) : real
    const seen = target === real
    if (!target || !real) {
      // 【目標消失就放掉】那條路徑下面有三個 `return`（飛站位、飛集合點、
      // 平飛），走不到下面的 `stepTrack`。少了這一行，閂鎖會帶著上一個目標
      // 的狀態一路殘留到下一次接敵。與同一個分支裡「戰術層在這裡歸零」
      // 同一個理由。
      stepTrack(this.track, 0, 0, false, dt)
      // 【目標消失就放掉】與上一行同一個理由：下面三條 `return` 走不到維護點，
      // 鎖會帶著上一個目標的高度一路殘留到下一次接敵；上膛也要清，否則重新
      // 取得同一架時不會觸發換目標的重置，一回來就誤判成飛過頭
      this.resetAirTactics()

      if (!intercepting && !this.evacuating && strafeGround(this.surface, this, self, decide, raw, this.aim, this.burstOpen)) {
        // 【地面目標排在站位之前】理由見 `strafeGround`。`raw` 已經寫滿
      } else if (reference && !this.evacuating) {
        // 【撤離時不回站位】長機可能是玩家，玩家留下來打的話僚機也會被綁在
        // 戰區裡。各自飛撤離點，起點相近，路上自然還是一團
        //
        // 【隊形保持就在這一格】沒有值得打的敵人時飛回站位。
        //
        // 它**不進** `arbitrate` 的優先序：engage / merge / approach 全都
        // 要求有目標，所以「沒有目標」這一格本來就是它的位置。代價是這條
        // 分支跳過整條態勢評估，`defend` 因此結構上不可能觸發 —— 補法是
        // 僚機目標優先序最上面的那一級「自衛」，而不是在 rules.ts 開特例
        // （M6 spec §3.2）。
        stationCommand(
          self, reference, this.stationOffset, this.seaHeight, raw, this.stationConfig,
        )
      } else if (this.airOnly && !this.evacuating && this.escortStation(self, decide, raw)) {
        // 【護航的長機守在友軍轟炸機旁】`raw` 已經寫滿。沒有友軍轟炸機時落到下面的平飛
      } else if (!this.evacuating && !(fighterShipSelfDefence && directThreat)
        && attackShip(this.surface, this, self, decide, dt, raw, this.aim, this.burstOpen)) {
        // 【對艦掃射排在站位之後、集合點之前】
        //
        // 站位在前：僚機沒有空中目標時該回編隊，不是各自跑去打船 ——
        // 那會讓整隊在艦隊上空散開。
        //
        // 集合點在後：指揮官叫你去某個點時，那是命令；自己找船打是
        // 「沒有更好的事做」。命令的位階比較高。
        //
        // 這一格什麼都不必做，`attackShip` 已經寫滿 `raw` 了。
      } else if (order !== null && order.kind !== 'focus') {
        // 【長機收到命令且場上沒有值得打的敵人】飛集合點。這一格與下面的
        // 平飛是同一個位置的兩種答案 —— 有命令就有地方去。
        //
        // 【集火要排除】它的 `point` 是零向量。這一格不看意圖，所以少了
        // 這個條件，「集火令的長機在目標剛陣亡的那一瞬沒有目標」就會變成
        // 「往世界原點的海平面俯衝」
        rallyCommand(self, order.point, raw, order.cruiseTas)
      } else {
        // 沒有目標也沒有站位時維持機首方向平飛。這比「保持上一格的指令」
        // 安全——上一格可能是一個俯衝中的脫離向量。
        raw.aimWorld.copy(FWD).applyQuaternion(self.state.orientation)
        raw.throttle = 0.7
        raw.brake = 0
        raw.firing = false
      }
      // 【拉桿紀律連早退路徑也涵蓋，甜蜜區不涵蓋】兩者的位階不同：甜蜜區
      // 是戰術偏好，指揮官比它高，執行命令時讓位；拉桿紀律是「不要弄壞
      // 自己」—— **沒有任何命令的內容是「把自己拉爆」**，所以它在任何時候
      // 都生效，包括飛去集合點與飛回站位的途中。見 spec §4.4。
      //
      // 【為什麼不能靠 steerCommand】上面三個分支直接寫 `aimWorld` 然後
      // return，根本不經過 `steerCommand`，那一層的紀律對它們無效。
      //
      // 【為什麼直接算而不是讀 sit.cornerRatio】這條路徑沒有目標，
      // `evaluateEnergy` 因此沒有跑過，`this.sit` 是上一次有目標時的舊值。
      // 直接算 —— 這個量本來就只與自己有關。
      //
      // 【分母必須與 `assess.ts` 是同一個】兩邊都用 `manoeuvreSpeed`，否則
      // 「有目標」與「沒目標」兩條路徑會用不同的尺標量同一件事。
      //
      // 【安全層仍然有最後決定權】`emit` 裡的 `applySafety` 排在這之後，
      // 撞地與失速的硬接管會整個換掉 `aimWorld`。順序是對的。
      const ceiling = energyPull(
        self.diag.aero.tas / manoeuvreSpeed(self.spec, self.state.position.y),
        DEFAULT_DOCTRINE,
      )
      shrinkTowardNose(self, ceiling, raw.aimWorld)
      this.emit(self, dt, out)
      return
    }

    // 空戰（包含直接威脅插隊）中止對地航次；之後重新取得地面目標會從進場開始。
    resetGroundStrafe(this.surface.groundStrafe)
    // 投彈解也一併清掉，避免威脅解除的非決策拍沿用中斷前的落點與投放指令。
    // 掛彈戰鬥機不清：空戰中照樣由 `emit` 判斷放不放，這一趟的記憶要連續
    if (!usesFighterBombRun(this, self)) resetBombAim(this.bombAim)

    // ── 240 Hz：便宜的運動學 ──────────────────────────────
    // 【意圖是 10 Hz，但它引用的幾何不能是 10 Hz 的舊值】高速近距離時
    // 100 ms 足以讓「超前」的態勢完全改變。
    evaluateGeometry(self, target, this.sit)
    evaluateThreat(self, target, this.sit)
    // 只為量測存在，見欄位註解
    this.shotInstant = this.sit.shotInstant
    // 【威脅來源每步重算，但「是誰」只在決策節拍找】掃全場要對每架敵機解
    // 預瞄，240 Hz 跑不起；而「誰在打我」是慢變量，10 Hz 找一次夠了。找到
    // 之後那一架的威脅值仍然每步更新 —— 與幾何 240 Hz、能量 10 Hz 同一個
    // 分頻原則（spec §4.2）。
    const src = this.threatSource
    if (src !== null && src !== target) considerThreatFrom(self, src, this.sit)
    // 【誰在打我】`scanThreat` 已經用 `alarmFactor` 掃過全場（含當前目標），
    // 所以它挑出來的那一架就是警戒值最大的。`board` 為 null 時退回目標。
    // 短暫偏離準星時仍觀察原追擊者；死亡或離場的記憶在決策節拍清除。
    const group = this.defenceManeuversEnabled && this.nimble(self)
      && this.board !== null ? this.defenceThreats : undefined
    if (decide && this.board !== null && this.defensive.source !== null && !group?.reference
      && !this.board.candidates.some(c => c.alive && c.aircraft === this.defensive.source)) this.defensive.reset()
    const attacker = group?.reference ?? src ?? (this.defenceManeuversEnabled ? this.defensive.source : null) ?? target
    buildEngageBasis(self, target, this.basis)

    // 跟蹤計時器：在他的射擊錐內才累積，離開立刻歸零
    this.trackingSeconds = this.sit.threatInstant > 0 ? this.trackingSeconds + dt : 0
    const threat = this.sit.threatInstant * trackingFactor(this.trackingSeconds)

    // 警戒：「他的預瞄環套在我身上嗎」。這是**閃躲的觸發判準**，與上面那個
    // 「他打得中我的機率」分開 —— 後者的距離因子讓閃躲門檻在幾何上等價於
    // 「他必須進到 585 m 以內」，實測 700/900 m 被連續射擊 180 秒，`defend`
    // 進入率 0.0%。完整推導見 `assess.ts` 的 `alarmFactor`。
    // 即時警戒仍看最高威脅；機動幾何沿用穩定參考，避免多架輪替就重新開始。
    const alarmInstant = group ? Math.max(group.alarm, src && group.records.some(r=>r.active && r.aircraft===src)
      ? alarmFactor(src, self) : 0) : alarmFactor(attacker, self)
    // 【自己的計時器】`trackingSeconds` 是在 `threatInstant > 0` 時累積的，
    // 而那個量在 900 m 外恆為 0 —— 共用等於把警戒也綁回 900 m。
    this.alarmSeconds = alarmInstant > 0 ? this.alarmSeconds + dt : 0
    const alarm = alarmInstant * alarmRamp(this.alarmSeconds)
    // 【為什麼是 max】`alarm ≥ threat` 在幾何上恆成立（同樣的錐、同樣的預瞄
    // 解，只是少乘一個 ≤1 的距離因子，有單元測試釘住）。所以 `max` 等於
    // 「以警戒為準，但保證絕不比原本遲鈍」—— 新機制只能讓閃躲**更早**觸發，
    // 不可能讓任何既有的觸發消失。
    //
    // ── 地形遮蔽 ──────────────────────────────────────────
    //
    // 【為什麼 mask 套在這裡，不是套進 assess.ts】`threatFactor` 與
    // `alarmFactor` 的呼叫端有四處（`evaluateThreat` 兩次、
    // `considerThreatFrom`、`targetScore` 兩次）。把地形做成可選參數穿過去，
    // 漏接哪一條都**不會有型別錯誤** —— 而症狀是「測試全綠但飛機照樣閃山
    // 後面的瞄準」。這裡是一個地方、一條路。
    //
    // 【threat 與 alarm 一定要一起歸零】上面那個不變量是 `max` 的前提。
    // 只擋一邊等於沒擋。
    const land = this.terrain?.land
    let danger = group ? Math.max(Math.min(threat, alarmInstant), alarm) : Math.max(threat, alarm)
    let attackerVisible = true
    const gauged = group !== undefined && this.gauged(self)
    if ((danger > 0 || this.defensive.source !== null) && land !== undefined && land !== null) {
      const p = self.state.position
      const q = attacker.state.position
      if (losBlocked(p.x, p.y, p.z, q.x, q.y, q.z, land)) { danger = 0; attackerVisible = false }
    }
    if (this.sky !== null) {
      if (decide) this.attackerHidden = attacker === target ? !seen : this.sky.hides(self.state.position, attacker.state.position)
      if (this.attackerHidden || attacker === target && !seen) { danger = 0; attackerVisible = false }
    }
    if (gauged && GAUGES.danger > 0) {
      const q = attacker.state.position, p = self.state.position
      const range = q.distanceTo(p)
      const tail = attackerVisible && group.tail && range < DANGER_TAIL_RANGE
      danger = this.danger.update(
        danger, tail, tail ? 1 - range / DANGER_TAIL_RANGE : 0, hit && attackerVisible, dt, this.pilot, danger > 0 ? sweepRate(attacker, self) : 0,
      )
      danger = this.danger.felt(this.hadShot, range, this.pilot)
    }
    // 警戒已成立但距離威脅因子仍為零時，也要朝實際來襲者防禦。
    // 此修正只適用戰鬥機；轟炸機與俯衝轟炸機保留原本的威脅方向判斷。
    if (this.defenceManeuversEnabled && this.nimble(self)
      && (danger > 0 || group?.tail)) {
      this.sit.threatLos.copy(attacker.state.position).sub(self.state.position).normalize()
    }

    // ── 10 Hz：昂貴的包絡查詢與意圖仲裁 ────────────────────
    if (decide) {
      evaluateEnergy(self, target, this.sit)
      // ── 高度鎖（10 Hz 重算）───────────────────────────
      //
      // 【地板是什麼】護送 = 存活被護送單位的最低高度 − 100；一般追擊 =
      // 目標高度 − 100；兩者都有取較高者。俯衝攻擊可以壓到目標的高度，
      // 但不准鑽到他（或轟炸機編隊）下面。
      //
      // 【為什麼在這裡算而不是 assess.ts】被護送單位要掃 `board` 的
      // `protectedMask`，態勢層看不到指派板 —— 與 rallyPoint 走參數是
      // 同一個分界。掃一圈 40 格、10 Hz，成本可忽略。
      const targetAlt = target.state.position.y
      let floorAlt = targetAlt - CHASE_FLOOR_BUFFER
      // 追擊空層（band 基準）：敵人那層，護送中不低於最低的被護送者。
      // 【與 floorAlt 各算各的】兩條地板線分家之後（敵人 −300、轟炸機
      // −100），「floorAlt + 緩衝」不再等於這個量 —— 空層要貼的是敵人
      // **本人**的高度，不是地板線。
      let chase = targetAlt
      if (this.board !== null && this.selfIndex >= 0) {
        const myTeam = this.board.candidates[this.selfIndex]?.team
        let low = Infinity
        const all = this.board.candidates
        for (let i = 0; i < all.length; i++) {
          const c = all[i]!
          if (!c.alive || c.team !== myTeam) continue
          if (this.board.protectedMask[c.index] === 0) continue
          const y = c.aircraft.state.position.y
          if (y < low) low = y
        }
        if (low !== Infinity) {
          if (low - FLOOR_BUFFER > floorAlt) floorAlt = low - FLOOR_BUFFER
          if (low > chase) chase = low
        }
      }
      this.sit.floorGap = self.state.position.y - floorAlt
      this.sit.chaseAlt = chase
      // 【extend 的爬升參考也認地板】跌破時爬的對象是「地板上方兩個出場
      // 遲滯」——正好穿過閂鎖的出場線（+150）而不是漸近地貼著它。追高處
      // 的敵人時 min() 不起作用，行為一個字不變。
      this.sit.altitudeAdvantage = Math.min(
        this.sit.altitudeAdvantage,
        this.sit.floorGap - 2 * this.rulesConfig.floorAltExit,
      )
      // 【俯衝中】上一格算出來的俯衝目標還沒到 —— 規則 3 的上限換成
      // trackDiveMax。讀上一格的 knobs 差 100 ms，對一個以秒計的上限沒差
      this.sit.reengageRange = this.gaugesEnabled && GAUGES.stalemate > 0 && self.spec.role === 'fighter'
        ? 2 * bestSustainedTurnRadiusCached(self.spec, self.state.position.y)
          + self.state.velocity.length() * STALEMATE.settle
        : Infinity
      const diving = this.knobs.diveIas > 0
        && self.diag.aero.tas * Math.sqrt(self.diag.air.sigma) < this.knobs.diveIas
      this.intent = stepRules(
        this.rules, this.sit, danger, period, this.rulesConfig,
        self.spec.role === 'fighter', diving,
      )
      // 【命令是外部覆寫，不是 arbitrate 的一列】那個函式的優先序關係是
      // 實測逐條談定的（相對理由 vs 絕對理由、defend 的絕對優先權，見
      // rules.ts 的長註解）。把命令插進去會動到那整組關係；覆寫在外面則
      // 一條都不受影響。
      //
      // 【stepRules 照常呼叫】閂鎖要繼續維護，否則命令解除的那一格會拿到
      // 一組停在幾秒前的閂鎖。
      //
      // 【閃躲永遠優先】撤退也一樣。「強制
      // 脫離」的意思是「不抵抗、不回頭打」，不是「不閃彈」。
      //
      // 【集火不碰意圖】它是三種命令裡唯一「要交戰」的一種（spec §5.4）。
      // rally 與 flank 是「不要打，去那裡」，focus 是「打那一架」——
      // 壓成 rally 會讓集火命令反而停止交戰，那是完全相反的效果
      //
      // 【transit 連閃躲都不讓位】那是「無條件飛完航程」的**全部意思**，
      // 見 `transit` 的註解。寫在這一行而不是另開一個 `Intent` 值：轉向的
      // 行為與 rally **逐字相同**（純追擊一個固定點、不開火），差別只在
      // 「有沒有東西搶得走它」—— 那是一個條件，不是一種飛法。
      if (order !== null && order.kind !== 'focus') {
        this.intent = !this.transit && this.rules.defendLatch ? 'defend' : 'rally'
      }
      // 它不跟戰鬥機纏鬥：在閃就只閃
      if (dodge) this.intent = 'defend'

    }

    if (decide && gauged && GAUGES.resolve > 0) this.feelResolve(self, period)
    // 【想先離開的時候】閃避照舊優先，命令照舊優先；其餘的意圖讓位給脫離
    const leaving = this.resolve.leaving && order === null && this.intent !== 'defend'
    if (leaving) this.intent = 'extend'
    // 【迎面交錯前就開始轉】轉到一半不讓「打不到他就先離開」打斷，那正是要避免的事
    const crossing = this.leadTurn.update(
      self, target,
      gauged && GAUGES.lead > 0 && !leaving && !this.transit && (order === null || order.kind === 'focus')
        && self.spec.role === 'fighter' && !self.spec.diveBomber && target.spec.role === 'fighter'
        // 【旁邊還有別的敵機就不用】混戰裡也用的話，8 對 8 受傷會多一成多
        && this.dangerField.alone(target)
        // 【路過的人看起來像在瞄我】他照直飛、機頭又朝著這邊，防禦會去閃他；沒打到我、也沒
        // 人咬在後面時照樣提前轉
        && (this.intent !== 'defend' || attacker === target && !hit && !group?.tail)
        && this.intent !== 'rally' && (this.intent !== 'extend' || this.leadTurn.side !== 0),
      dt, this.leadAim,
    )
    if (crossing) { this.intent = 'approach'; this.rules.trackExtend = 0 }
    const apart = this.gaugesEnabled && this.apart.update(self, target, dt)
    // 【離開的理由各條規則自己判斷，怎麼離開歸這裡】選定就做完；被咬、接到命令、有射擊
    // 機會時放手。對手不是戰鬥機的照舊：他不會追過來
    if (gauged && GAUGES.leave > 0 && (order === null || order.kind === 'focus') && target.spec.role === 'fighter'
      && this.intent !== 'defend' && this.intent !== 'rally' && !this.hadShot && this.stalemate.phase === 'off') {
      const ground = Math.max(this.seaHeight, this.output.sense.floor), plan = this.leavePlan
      const r = this.rules, poor = r.extendEnergyLatch && !r.extendRecoveredLatch
      const slow = r.extendFloorLatch || r.altFloorLatch, weak = slow || poor
      // 【只是自己太慢或太低】他沒對著我、或已經有要爬回去的高度時，補回來就好，照舊由
      // 規則與空層鎖處理；當成離開的話，會把正後方的位置白白讓掉，也爬不回原本那一層
      const wanted = this.intent === 'extend' && (poor || r.trackExtend > 0 || leaving
        || this.sit.angleOffTail > LEAVE_PLAN.facing && !Number.isFinite(this.band.perch))
      if (plan.update(self, target, wanted, weak, this.sit.aspectAngle, ground, this.pilot, dt, this.others(), apart)) this.intent = 'extend'
      // 已經夠遠、或剛離完：回頭去找機會，規則那邊的理由可能還沒消失。自己太慢或太低時
      // 不回頭，照規則先補回來，慢慢迎上去只是給他打；兩架背對背飛開時沒有這個顧慮
      else if (!leaving && (wanted && !slow || this.intent === 'extend' && apart)) { this.intent = 'approach'; this.rules.trackExtend = 0 }
    } else this.leavePlan.stop()

    // ── 240 Hz：轉向、開火 ────────────────────────────────
    engageKnobs(this.sit, this.knobs)
    // 【規則 3 的俯衝目標】steerCommand 讀不到 RuleState，這裡算好塞進 knobs。
    // 只在規則 3 的脫離期間非 0 —— 能量／見底型脫離沒有上限，往紅線壓會一路
    // 俯衝到海
    this.knobs.diveIas = this.rules.trackExtend > 0
      ? redlineDiveIas(self.spec.limits.vne, target.spec.limits.vne)
      : 0
    const mode = geometryGate(this.sit, this.basis)
    this.mode = mode
    // 【意圖是上一個決策節拍的值】反轉的觸發只在進入的那一格用得上，晚一個
    // 物理步（4 ms）不影響；重要的是這裡讀到的意圖與下面 `steerCommand`
    // 讀到的是**同一個**，不能半新半舊。
    stepDefend(this.defend, self, attacker, this.intent === 'defend', dt, undefined, gauged && GAUGES.side > 0)
    if (group?.blocksReversal(attacker)) this.defend.reversal = 0
    // 【與 stepDefend 同一個位階】`extend` 的轉向側也是跨格記憶，必須由持有
    // 狀態的這一層決定 —— `steerCommand` 是純函數，它沒有「這是不是第一格」
    // 的資訊。錨點是攻擊目標，與 `basis` 一致（見 steerCommand 的 extend 分支）。
    stepExtendSide(this.defend, self, target, this.intent === 'extend')
    // 【與 stepDefend 同一個位階】追不追得上是跨格的閂鎖，必須由持有者每步
    // 維護。訊號本身只有 1.7 秒，讀瞬時值會讓機首每兩秒抖一次。
    stepTrack(this.track, this.sit.trackRatio, this.sit.losRate, true, dt)
    // 【與 stepDefend 同一個位階】鎖住的高度是跨格記憶。`active` 只在攻擊意圖下
    // 成立 —— 見 `stepBand` 的 `@param active`。
    //
    // 【換目標就忘掉要回去的高度】那一層是對上一個目標記的。正在回升的話連鎖
    // 一起放掉 —— 回升的基準是 `anchor`，只清記憶的話它照樣往上一個目標的
    // 那一層爬
    if (real !== this.bandTarget) {
      if (this.band.kind === 'regain') {
        this.band.kind = 'off'
        this.band.hold = 0
      }
      clearBandPerch(this.band)
      this.bandTarget = real
    }
    // 【飛過頭就往上拉】見 `stepAirPass`：它只設下回升的高度，拉起由下面的
    // `stepBand` 做。閃避與服從命令時不拉；已經有要回去的高度（從上方俯衝的
    // 那一趟）就不另設。有足夠動能的尾追提前六秒預判，其餘保留原本的三秒觸發。
    const highYoYo = (this.intent === 'engage' || this.intent === 'approach')
      && mode === 'normal' && anticipatesOvershoot(this.sit, self)
    stepAirPass(
      this.airPass, this.band, self, target, this.sit.range, this.sit.closureRate,
      this.basis.interceptTime, this.sit.angleOffTail, this.sit.trackRatio,
      this.intent !== 'defend' && this.intent !== 'rally' && !this.transit
        && self.spec.role === 'fighter' && !Number.isFinite(this.band.perch)
        && (this.sit.airframeTurnAdvantage < -this.rulesConfig.turnEnter || highYoYo),
      DEFAULT_STEER, highYoYo,
    )
    if (gauged && target.spec.role === 'fighter' && Number.isFinite(this.band.perch) && running(self, target)) {
      if (this.band.kind === 'regain') { this.band.kind = 'level'; this.band.anchor = self.state.position.y }
      clearBandPerch(this.band)
    }
    stepBand(
      this.band,
      this.intent === 'engage' || this.intent === 'approach' || this.intent === 'merge',
      this.sit, this.basis, self, dt,
    )
    steerCommand(
      this.intent, mode, this.sit, this.basis, self, this.seaHeight,
      this.knobs, this.defend,
      // 【集火沒有點】它的 `point` 是一個沒有意義的零向量。意圖不會是
      // 'rally' 所以那個分支不會跑，但傳一個假的點進去是在賭別人不會改
      // 那個分支
      order === null || order.kind === 'focus' ? null : order.point,
      raw, DEFAULT_STEER, this.track.latched, this.band,
    )
    if (leaving) headAway(self, target, raw.aimWorld)
    if (this.leavePlan.choice >= 0) {
      this.leavePlan.command(self, target, raw)
      shrinkTowardNose(
        self, Math.min(mode === 'unload' ? unloadPull(this.sit.stallMargin) : 1, this.sit.pullCeiling), raw.aimWorld,
      )
    }
    this.foresight.watch(target, this.profile.reactionDelay, dt, FORESEE.read * this.pilot.eye, real)
    // 【迴轉時不壓機鼻】見 `holdTurnLevel`。只管朝敵人轉的意圖 —— 脫離、防禦、
    // 集合的瞄準方向不是朝敵人的
    if (crossing) {
      raw.aimWorld.copy(this.leadAim); raw.throttle = 1; raw.brake = 0
      shrinkTowardNose(
        self, Math.min(mode === 'unload' ? unloadPull(this.sit.stallMargin) : 1, this.sit.pullCeiling), raw.aimWorld,
      )
      holdTurnLevel(
        raw.aimWorld, this.sit.aspectAngle, this.sit.altitudeAdvantage,
        bestSustainedTurnRadiusCached(self.spec, self.state.position.y), self.state.velocity, DEFAULT_STEER,
      )
      this.turnPlan.reset()
    } else if (this.intent === 'engage' || this.intent === 'approach' || this.intent === 'merge') {
      const radius = bestSustainedTurnRadiusCached(self.spec, self.state.position.y)
      holdTurnLevel(
        raw.aimWorld, this.sit.aspectAngle, this.sit.altitudeAdvantage, radius, self.state.velocity, DEFAULT_STEER,
      )
      // 【終點歸上面，怎麼轉過去歸這裡】排在 `holdTurnLevel` 之後，蓋掉它的俯仰；
      // 找回速度、快撞上與回升各有自己的俯仰，不搶
      if (this.gaugesEnabled && GAUGES.plan > 0) {
        if (mode !== 'speedRecover' && mode !== 'overshoot' && this.band.kind !== 'regain') {
          this.turnPlan.apply(
            self, target, raw.aimWorld, this.sit.aspectAngle, DEFAULT_STEER.turnFrontCone,
            Math.max(this.seaHeight, this.output.sense.floor), this.stalemate.level, this.pilot, dt, gauged && GAUGES.flak > 0 ? this.dangerField : null,
          )
          shrinkTowardNose(
            self, Math.min(mode === 'unload' ? unloadPull(this.sit.stallMargin) : 1, this.sit.pullCeiling), raw.aimWorld,
          )
          // 鬆桿把瞄準點往機鼻收，機鼻低著的時候又會收到水平以下，再抬一次
          holdTurnLevel(
            raw.aimWorld, this.sit.aspectAngle, this.sit.altitudeAdvantage, radius, self.state.velocity, DEFAULT_STEER,
          )
        } else this.turnPlan.reset()
        // 【任務目標與救隊友照直飛過去】其餘的還遠時先往敵群靠，近了才對準他
        if (gauged && GAUGES.hot > 0 && seen && !intercepting && this.will.cover < 0 && target.spec.role === 'fighter'
          && (order === null || order.kind === 'focus')) this.hotEdge.steer(self, target, raw.aimWorld)
        // 【他在前方】照推算追瞄：機鼻對他現在的位置，機背朝他接下來要去的方向，遇上時正好順著他拉。
        // 側後方的歸 `turnPlan`
        if (gauged && GAUGES.foresee > 0 && mode === 'normal' && this.band.kind !== 'regain' && this.turnPlan.choice < 0
          && this.sit.range < FORESEE.far && this.sit.aspectAngle < DEFAULT_STEER.turnFrontCone) {
          this.foreseen = this.foresight.aim(self, this.basis.leadPoint, raw.aimWorld)
          if (this.foreseen) raw.lift.copy(this.foresight.lift)
        }
      }
    } else this.turnPlan.reset()
    const defendingOrFighting = this.intent === 'defend' || this.intent === 'engage'
      || this.intent === 'approach' || this.intent === 'merge'
    const defensiveChanged = this.defensive.update(
      self, attacker, attackerVisible ? alarmInstant : 0, dt, raw,
      this.defenceManeuversEnabled && this.nimble(self)
        && !this.transit && attackerVisible && defendingOrFighting && !crossing
        && (!this.evacuating || this.intent === 'defend'),
      Math.max(this.seaHeight, this.output.sense.floor),
      this.safetyAction !== 'none' || mode === 'speedRecover' || mode === 'unload',
      this.defend.reversal > 0,
      this.intent === 'defend',
      group,
      mode === 'unload' && this.safetyAction === 'none',
      gauged && GAUGES.defence > 0, this.pilot, this.others(),
    )
    if (this.defensive.planned) {
      const up = raw.aimWorld.y
      shrinkTowardNose(
        self, Math.min(mode === 'unload' ? unloadPull(this.sit.stallMargin) : 1, this.sit.pullCeiling), raw.aimWorld,
      )
      // 【往機鼻收只收左右】連高低角一起收的話，水平轉彎會一路往下沉，一分鐘掉五百公尺
      if (raw.aimWorld.y < up) raw.aimWorld.setY(up).normalize()
    }
    // 攻擊換招只服務戰鬥機的空戰路徑，原版回升、緊急防禦與安全層優先。
    // 在 emit 前寫入，同樣經過既有反應延遲、地形感知與防墜，避免展示版的額外輸出層。
    const attackAllowed = this.attackManeuversEnabled && self.spec.role === 'fighter' && !self.spec.diveBomber
      && !this.transit && !this.evacuating && !defensiveChanged
      && this.safetyAction === 'none' && mode !== 'speedRecover' && !crossing
      && alarmInstant < 0.35 && this.defend.reversal <= 0
    const pressing = this.intent === 'engage' || this.intent === 'approach' || this.intent === 'merge'
    // 【僵持量表排在小幅換招前面】它滿了才接手，平常那些小幅修正照做
    const shooting = seen && this.basis.interceptTime !== NO_INTERCEPT && this.sit.range < STALEMATE_SHOT_RANGE
      && this.aim.error < DEFAULT_FIRE.trackingCone
    if (decide) this.hadShot = shooting
    const breaking = this.gaugesEnabled && GAUGES.stalemate > 0 && this.stalemate.update(
      self, target, this.sit.range, this.sit.aspectAngle, this.sit.angleOffTail, shooting, dt, raw,
      // 【掠襲拉回高處與「拉開」「回升」是同一個方向】擋在外面的話，他會在最有
      // 本錢拉起來的那幾秒照舊規則轉回去跟著繞
      attackAllowed && this.leavePlan.choice < 0 && (this.stalemate.slashing ? pressing || this.intent === 'extend' : pressing && this.band.kind !== 'regain'),
      this.pilot, apart,
    )
    const offensiveChanged = breaking || this.offensive.update(
      self, target, this.basis, dt, raw,
      attackAllowed && pressing && mode !== 'overshoot' && this.band.kind !== 'regain',
      group,
    )
    if (offensiveChanged) {
      // 卸載是收小拉桿，不是禁止換方向；換招仍套用同一份失速與能量拉桿上限。
      const stallPull = mode === 'unload' ? unloadPull(this.sit.stallMargin) : 1
      shrinkTowardNose(self, Math.min(stallPull, this.sit.pullCeiling), raw.aimWorld)
    }
    // 【追誰、怎麼轉都不能俯衝到拉不起來】排在所有攻擊的瞄準之後；防禦有自己的餘裕
    if (gauged && GAUGES.dive > 0 && this.intent !== 'defend' && !defensiveChanged) {
      limitDive(self, Math.max(this.seaHeight, this.output.sense.floor), raw.aimWorld)
    }
    // 【rally 與 flank 途中不交戰】兩份 spec 都這樣寫（第一份 §4.4、第二份
    // §4.4），而 `rallyCommand` 也確實把 `firing` 設成 false —— 但它只在
    // 「沒有目標」那條分支跑。**有目標的長機走的是這一行**，於是命令期間
    // 照樣扣扳機：強制注入側翼實測 11814/115200 個取樣在開火。
    //
    // 意圖是唯一該讀的判準：`focus` 的意圖不會是 rally（它要交戰），
    // 而破防閂上時意圖是 defend —— 「不回頭打」不包含「不閃彈」，也不
    // 包含閃躲過程中打到的那一槍。
    //
    // 【點放是最後一道閘】它與四條幾何條件是 AND，位置刻意放在最外層：
    // `shouldFire` 是純函數而且被一整支單元測試逐條釘住，把跨格狀態塞進去
    // 會讓「幾何上打不打得到」與「現在該不該扣」混成一件事。見 `AI_BURST_ON`。
    //
    raw.firing = burstOpen && seen
      && (this.intent === 'rally'
        ? false
        : shouldFire(this.sit, this.basis, self, undefined, this.terrain?.land ?? null, this.aim))
    // 【跟瞄】瞄準方向貼著預瞄點時，指揮儀的改平改到那個轉彎要的坡度。見
    // `Command.trackTurn` 與 `TRACK_TURN_CONE`
    raw.trackTurn = !offensiveChanged && !defensiveChanged && (this.intent === 'engage' || this.intent === 'approach' || this.intent === 'merge')
      && this.basis.interceptTime !== NO_INTERCEPT
      // 【推算的方向也要真的瞄著才算】俯衝上限把瞄準點抬高之後就不是在跟著他轉了
      && raw.aimWorld.angleTo(this.foreseen ? this.foresight.toward : this.basis.leadPoint) <= TRACK_TURN_CONE

    // 換招與閃躲蓋掉了追瞄的方向，那些是反應，照樣有延遲
    if (offensiveChanged || defensiveChanged) this.foreseen = false
    if (gauged && GAUGES.belly > 0 && wouldPushUp(self, raw.aimWorld)) raw.pull = true
    this.emit(self, dt, out)
  }

  /** 所有戰術分支都經過同一條延遲與安全輸出流程。 */
  private emit(self: Aircraft, dt: number, out: Command): void {
    // 【掛彈戰鬥機的放手不跟著攻擊流程走】這一個決策拍攻擊流程沒有判斷的話（空戰、
    // 離場、站位……），對鎖定的那個目標補判一次
    const layered = usesFighterBombRun(this, self)
    if (layered && this.decideNow && !this.bombAim.fresh) judgeLockedBomb(this.surface, this, self)
    emitAiCommand(this.output, this, self, dt, out, this.raw, this.surface)
    // 【寫在防墜之後】防墜與補高捕獲會清掉投彈：轟炸機與 Ju 87 的放手照航路算，航向被
    // 接管時清掉是對的。掛彈戰鬥機的判斷只看此刻的彈道，被拉起時落點掃過目標照樣放
    if (layered) out.bombing = this.bombAim.release
    if (this.safetyAction !== 'none') { this.defensive.interrupt(); this.offensive.interrupt(); this.stalemate.interrupt() }
  }

  /** 玩家切回代飛時呼叫：手飛期間這一趟的落點與放手判斷都過期了 */
  resumeFromManual(): void {
    resetBombAim(this.bombAim)
  }

  /**
   * 掃全場找出對我威脅最大的敵機。`board` 為 null 時回 null。
   *
   * 【為什麼是這裡而不是 assess.ts】掃描需要指派板，而板是 AI 層的概念；
   * `assess.ts` 只認兩架飛機（spec §4.3）。
   *
   * 【為什麼不重用僚機的自衛級】那一級的產出是**目標**，這裡要的是**威脅
   * 來源**，兩者刻意分開（見 `threatSource` 的註解）。僚機兩者都要，所以
   * 兩條路徑各自掃一次 —— 都在 10 Hz，成本可以接受。
   *
   * 10 Hz 掃描；多威脅紀錄只在敵機加入或離開追擊時增減。
   */
  private scanThreat(self: Aircraft, dt: number): Aircraft | null {
    const group = this.defenceManeuversEnabled && (this.nimble(self) || this.dives(self))
      ? this.defenceThreats : undefined
    group?.beginScan(dt)
    // 【俯衝轟炸機沒有後方死角】後座的機槍手就面向那邊
    const wary = group !== undefined && !self.spec.diveBomber && this.gauged(self) && GAUGES.aware > 0
    this.scanSelf = self
    this.wary = wary
    if (wary) {
      this.matesNear = this.board!.candidates.some((c) => c.alive && c.index !== this.selfIndex
        && c.team === this.board!.candidates[this.selfIndex]?.team
        && c.aircraft.state.position.distanceTo(self.state.position) < MATE_WARN_RANGE)
    }
    const source = scanThreat(
      this.board, this.selfIndex, self, this.sit, group, this.terrain?.land ?? null, wary || this.sky !== null ? this : null,
    )
    this.hitSinceDecision = false
    group?.endScan()
    return source
  }

  /** 量表只服務接上指派板的戰鬥機；轟炸機、俯衝轟炸機與被護送的照固定規則 */
  private gauged(self: Aircraft): boolean {
    return this.gaugesEnabled && this.board !== null && !this.transit && !this.evacuating && this.nimble(self)
  }

  /** 會照戰鬥機那一套閃避的：戰鬥機，以及正在閃的俯衝轟炸機 */
  private nimble(self: Aircraft): boolean {
    return self.spec.role === 'fighter' && !self.spec.diveBomber || this.dodge.active
  }

  /** 掛著彈、場上有地面目標的俯衝轟炸機 */
  private dives(self: Aircraft): boolean {
    return self.spec.diveBomber === true && this.groundTargets.length > 0 && (this.bombBay?.capacity ?? 0) > 0
  }

  /**
   * 10 Hz，`scanThreat` 之後：俯衝轟炸機要不要先閃。
   *
   * 【翻轉、俯衝與拉起不閃】那一段停在半路會撞地，而且俯衝本身就會甩開後面的人
   */
  private feelDodge(self: Aircraft, hit: boolean, dt: number): void {
    if (!this.dives(self)) return
    const b = this.diveBomb, was = this.dodge.active
    if (GAUGES.dodge === 0 || !this.gaugesEnabled || this.board === null || this.transit || this.evacuating
      || b.phase !== 'level' && b.phase !== 'egress') { this.dodge.reset(); return }
    const g = this.defenceThreats, r = g.reference, p = self.state.position, v = self.state.velocity
    const alarm = Math.max(g.alarm, this.threatSource !== null ? alarmFactor(this.threatSource, self) : 0)
    const loaded = this.bombBay!.load > 0
    const away = b.phase === 'level' ? hypot2(b.aim.x - p.x, b.aim.z - p.z) / Math.max(1, v.length()) : 1e6
    this.dodge.update(alarm, g.tail && r !== null ? r.state.position.distanceTo(p) : Infinity, hit, loaded ? away : Infinity, dt, this.pilot)
    // 【閃完從脫離段接回去】高度與方向都變了，由它判斷要先爬回去還是直接進場
    if (was && !this.dodge.active) { b.phase = 'egress'; b.holdAlt = 0; this.resetAirTactics(); this.intent = 'approach' }
  }

  /**
   * 10 Hz，`scanThreat` 之後：打任務地面目標（或掛彈攻艦）的戰鬥機要不要先放下目標自衛。
   *
   * 【為什麼要累積】照「這一刻有沒有被瞄著」切換的話，敵機每掃過一次就丟下目標、一移開又回頭，
   * 幾秒之內來回好幾次，兩邊都做不成
   */
  private feelGuard(self: Aircraft, hit: boolean, dt: number, antiShip: boolean): void {
    const g = this.guard
    if (this.transit || this.evacuating || this.priorityGroundUnit === null && !antiShip) { g.reset(); return }
    const source = this.threatSource, direct = source !== null && threatFactor(source, self) > 0
    // 【攻艦照這一刻的威脅】威脅一解除就回頭炸船，不等意願退完
    if (GAUGES.guard === 0 || this.priorityGroundUnit === null || !this.gauged(self)) { g.active = direct; return }
    const group = this.defenceThreats, r = group.reference, p = self.state.position, sf = this.surface
    const alarm = Math.max(group.alarm, source !== null ? alarmFactor(source, self) : 0)
    const t = sf.groundStrafe.phase === 'approach' && sf.groundAim >= 0 ? this.groundTargets[sf.groundAim] : undefined
    const away = t !== undefined && t.alive ? t.position.distanceTo(p) / Math.max(1, self.state.velocity.length()) : 1e6
    // 【已經有直接射擊解的立刻插隊】進去要快，退出來才慢
    if (direct) g.level = 1
    // 【有敵機威脅時才算被打中】灘頭的高砲一直在打；那個躲不掉，丟下目標去找敵機也沒有意義
    g.update(alarm, group.tail && r !== null ? r.state.position.distanceTo(p) : Infinity, hit && (source !== null || r !== null),
      (this.bombBay?.load ?? 0) > 0 ? away : Infinity, dt, this.pilot)
  }

  /** `scanThreat` 對每一架敵機問一次：我知道他在嗎 */
  notices(index: number, enemy: Aircraft, range: number, alarm: number, firing: boolean): boolean {
    const self = this.scanSelf!, sky = this.sky, near = range < AWARENESS.far
    const hidden = sky !== null && near && sky.hides(self.state.position, enemy.state.position)
    const veil = hidden ? 1 : sky !== null && near ? sky.glare(self.state.position, enemy.state.position) : 0
    const known = !this.wary || this.awareness.observe(
      index, this.board!.assignments.length, self, enemy, range,
      alarm > 0 && !hidden, firing, this.hitSinceDecision, this.matesNear, 1 / AI_DECISION_HZ, this.pilot, veil,
    )
    if (sky !== null && known && (this.wary || veil < 1)) {
      if (this.knownAt.length <= index) {
        const grown = new Float64Array(this.board!.assignments.length).fill(-Infinity)
        grown.set(this.knownAt)
        this.knownAt = grown
      }
      this.knownAt[index] = sky.time
    }
    if (sky !== null && known && near && veil < 1) sky.report(index, this.selfIndex, enemy.state.position, enemy.state.velocity)
    return known && !hidden
  }

  /**
   * 知不知道第 `index` 架在哪，給 HUD 用。正在追的看有沒有跟丟；其餘的看最近有沒有發現。
   *
   * 【不知道要持續一下才算】他一回頭又看到你，標示會一直跳色
   */
  aware(index: number): boolean {
    if (this.sky === null) return true
    const now = this.sky.time, age = now - (this.knownAt[index] ?? -Infinity)
    return this.targetIndex === index && this.target !== null && !this.lastSeen.gone(now)
      || age >= 0 && age < (this.wary ? AWARE_HOLD : AWARENESS.recall)
  }

  /** 雲或太陽讓我多看不到他，0..1 */
  private veilOf(self: Aircraft, enemy: Aircraft): number {
    const p = self.state.position, q = enemy.state.position
    return this.sky === null ? 0 : this.sky.hides(p, q) ? 1 : this.sky.glare(p, q)
  }

  /** 第幾架隊友離我多遠，m；不在了就是無限遠 */
  private readonly mateRange = (by: number): number => {
    const c = this.board?.candidates[by], me = this.board?.candidates[this.selfIndex]
    return c === undefined || me === undefined || !c.alive || c.team !== me.team ? Infinity
      : c.aircraft.state.position.distanceTo(me.aircraft.state.position)
  }

  /** 每步比一次血量：掉了就是被打中 */
  private takeHit(): boolean {
    const hp = this.board?.candidates[this.selfIndex]?.hp
    if (hp === undefined) return false
    const hit = hp < this.lastHp
    this.lastHp = hp
    if (hit) this.hitSinceDecision = true
    return hit
  }

  /** 選招時要避開的其他敵機；關掉時是 null */
  private others(): DangerField | null { return GAUGES.cones > 0 ? this.dangerField : null }

  /**
   * 10 Hz，挑目標之前：記下附近已發現的敵機，再替每一架算能不能挑、好不好打。
   *
   * 【長機只能挑自己知道的】自己發現的、正在追的、附近隊友正在打的，或遠到靠地面管制
   * 報位置的。少了它會丟下眼前的人，掉頭去追一架從來沒看過的
   */
  private sizeUp(self: Aircraft, wingman: boolean): void {
    const board = this.board!, me = board.candidates[this.selfIndex], n = board.candidates.length
    if (this.known.length < board.assignments.length) {
      this.known = new Uint8Array(board.assignments.length)
      this.extra = new Float64Array(board.assignments.length)
      this.worth = new Float64Array(board.assignments.length)
    }
    this.dangerField.clear()
    if (me === undefined) return
    const p = self.state.position, all = this.pilot.vigilance === Infinity || self.spec.diveBomber === true
    let any = false
    for (let i = 0; i < n; i++) {
      const c = board.candidates[i]!
      this.known[i] = 0
      if (!c.alive || c.team === me.team) continue
      const range = c.aircraft.state.position.distanceTo(p), seen = all || this.awareness.noticed(i)
      if (seen && c.aircraft.spec.role === 'fighter') this.dangerField.add(c.aircraft, range)
      if (all || this.awareness.tracked(i) || range > AWARENESS.far || i === this.targetState.current || i === this.will.held || !wingman && this.called(board, me, i)) {
        this.known[i] = 1; any = true
      }
    }
    this.dangerField.ready()
    if (this.sky !== null && this.targetIndex >= 0 && this.lastSeen.gone(this.sky.time)) this.giveUp(board, p, n)
    if (GAUGES.flak > 0) {
      for (const s of this.ships) if (s.alive && s.team !== me.team) this.dangerField.addGuns(s, p)
      for (const t of this.groundTargets) if (t.guns.length > 0 && t.alive && t.team !== me.team) this.dangerField.addGuns(t, p)
    }
    this.surface.groundStrafe.danger = GAUGES.flak > 0 ? this.dangerField : null
    this.surface.route = GAUGES.route > 0 ? this.routeCost.from(self, this.pilot) : null
    // 【一架都不知道時照舊全部能挑】不然會停在原地沒有目標
    if (!any) this.known.fill(1)
    if (GAUGES.pick === 0 || GAUGES.shot > 0) return
    for (let i = 0; i < n; i++) {
      const c = board.candidates[i]!
      if (!c.alive || c.team === me.team) continue
      this.extra[i] = pickSeconds(self, c.aircraft, this.dangerField)
      this.worth[i] = PICK.half / (PICK.half + this.extra[i]!)
    }
  }

  /** 手上這個目標說不出在哪了：附近還有別的就放掉他，沒有就留在那一帶繞 */
  private giveUp(board: TargetBoard, p: Vector3, n: number): void {
    const lost = this.targetIndex
    for (let i = 0; i < n; i++) {
      if (i === lost || this.known[i] !== 1 || board.candidates[i]!.aircraft.state.position.distanceTo(p) > AWARENESS.far) continue
      this.known[lost] = 0
      this.will.reset()
      this.targetState.current = this.wingmanState.current = -1
      return
    }
  }

  /** 附近有隊友正在打他：無線電會報 */
  private called(board: TargetBoard, me: TargetBoard['candidates'][number], enemy: number): boolean {
    // 有雲的場次照真的目擊：看到的人講得出來、晚一點才聽到
    if (this.sky !== null) return this.sky.heard(enemy, this.mateRange, HEARD_AT, HEARD_V) > -Infinity
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (c !== me && c.alive && c.team === me.team && board.assignments[i] === enemy
        && c.aircraft.state.position.distanceTo(board.candidates[enemy]!.aircraft.state.position) < TARGET_WILL.freeRange) return true
    }
    return false
  }

  /** 把評分選出來的目標過一次意願量表，並把結果寫回選目標的狀態與指派板 */
  private applyWill(dt: number, wingman: boolean, intercept: boolean): void {
    const board = this.board!
    const me = board.candidates[this.selfIndex]
    if (me === undefined || !me.alive) { this.will.reset(); return }
    let wanted = this.targetIndex
    const wing = this.wingmanState
    const shot = GAUGES.shot > 0
    // 【有人瞄我歸防禦管】閃他不必先把他當目標；一有人掃過就換，會一直被牽著走
    const urgent = !shot && wingman && wing.level === LEVEL_SELF_DEFENCE
    let now = false, gain = NaN, eager = 0
    const strayed = wingman && !intercept && this.stationError > this.wingmanConfig.breakExit * 1.5
    if (GAUGES.will > 0) {
      if (shot) {
        const s = this.situation, lead = wingman ? board.assignments[this.stationReferenceIndex] ?? -1 : -1
        s.known = this.known; s.held = this.will.held; s.wingman = wingman; s.strayed = strayed; s.intercept = intercept
        s.focus = -1
        if (!intercept && this.focusTarget !== null) {
          for (let i = 0; i < board.candidates.length; i++) if (board.candidates[i]!.aircraft === this.focusTarget) s.focus = i
        }
        // 【長機還在接近時不跟】開場就陪他飛過去，編隊會融成一條線
        s.lead = lead >= 0 && (intercept || wing.engaging && board.candidates[lead]!.aircraft.state.position
          .distanceTo(board.candidates[this.stationReferenceIndex]!.aircraft.state.position) < THREAT_RANGE) ? lead : -1
        s.floor = Math.max(this.seaHeight, this.output.sense.floor)
        wanted = this.targetPlan.best(board, me, s, this.dangerField)
        this.hotEdge.look(board, me, this.known)
        if (wanted >= 0 && s.held >= 0) {
          gain = this.targetPlan.of(s.held) - this.targetPlan.of(wanted)
          // 【正在閃避時照平常想】換過去也沒空打
          if (GAUGES.front > 0 && this.intent !== 'defend') eager = this.targetPlan.eager(me.aircraft, board.candidates[wanted]!.aircraft, s.held)
        }
      } else if (wingman && wanted < 0 && !strayed) wanted = this.will.free(board, me, GAUGES.pick > 0 ? this.extra : null)
      // 【對這個人已經連續兩招沒辦法】附近還有別人就先換
      if (this.stalemate.tired > 0 && wanted === this.will.held && !this.hadShot) {
        const other = this.otherNear(board, me, wanted)
        if (other >= 0) { wanted = other; now = true }
      }
      wanted = this.will.choose(board, me, wanted, now, urgent, this.hadShot, strayed, dt, this.pilot, gain, eager)
    }
    if (GAUGES.cover > 0) {
      const busy = this.danger.level > this.rulesConfig.threatExit || this.hadShot || urgent
      const foe = this.will.protect(board, me, busy, dt, this.pilot)
      if (foe >= 0 && !urgent) { wanted = foe; this.will.held = foe }
    }
    if (wanted === this.targetIndex) return
    this.targetIndex = wanted
    this.target = wanted >= 0 ? board.candidates[wanted]!.aircraft : null
    board.assignments[this.selfIndex] = wanted
    if (wingman) wing.current = wanted
    else this.targetState.current = wanted
  }

  /** 除了 `skip` 之外最近的敵機；太遠就算沒有 */
  private otherNear(board: TargetBoard, me: TargetBoard['candidates'][number], skip: number): number {
    let best = -1, near: number = TARGET_WILL.lostRange
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (i === skip || !c.alive || c.team === me.team) continue
      const d = c.aircraft.state.position.distanceTo(me.aircraft.state.position)
      if (d < near) { near = d; best = i }
    }
    return best
  }

  private feelResolve(self: Aircraft, dt: number): void {
    const board = this.board!
    const me = board.candidates[this.selfIndex]
    if (me === undefined) return
    let odds = 0, chased = false
    for (let i = 0; i < board.candidates.length; i++) {
      const c = board.candidates[i]!
      if (!c.alive || c === me || c.aircraft.spec.role !== 'fighter') continue
      if (c.aircraft.state.position.distanceTo(self.state.position) >= ODDS_RANGE) continue
      if (c.team === me.team) odds--
      // 【只算朝我飛來的】掛彈去炸船的一大群從旁邊飛過，不是寡不敵眾
      else if (coming(self, c.aircraft)) { odds++; chased = true }
    }
    this.resolve.update(
      me.hp === undefined ? 1 : me.hp / self.spec.hp, odds, this.sit.energyAdvantage, this.sit.nearestRange,
      this.hadShot, dt, this.pilot, chased,
    )
  }

  /**
   * 錯開決策相位（M5 spec §6.4）。
   *
   * 【為什麼需要】40 架的 `decisionTimer` 都從 0 起算，會在**同一個物理步**
   * 一起做昂貴的包絡查詢，變成每 100 ms 一次的週期性尖峰。
   *
   * 【它不解決分攤的順序相依】那件事無法消除，只能換一種形式 —— 見
   * M5 spec §6.4。這裡要保證的是決定性，不是順序無關。
   *
   * @param fraction 0..1，在一個決策週期裡的位置
   */
  setDecisionPhase(fraction: number): void {
    let f = fraction % 1
    if (f < 0) f += 1
    this.decisionTimer = f * (1 / AI_DECISION_HZ)
  }
}

/**
 * 倒飛著、又要把機鼻往上抬。這時要滾正再拉，不能推頭：倒掛著用負過載往天空頂，掉高度又轉得
 * 慢，等防墜接手已經來不及滾正。
 */
export function wouldPushUp(self: Aircraft, aim: Vector3): boolean {
  const q = self.state.orientation
  // 世界上方在機體上方軸的分量、機鼻的仰角正弦
  return 1 - 2 * (q.x * q.x + q.z * q.z) < 0 && aim.y > 2 * (q.w * q.x - q.y * q.z)
}
