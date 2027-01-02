import type { Aircraft } from '../aircraft/Aircraft'
import type { Command } from '../control/Controller'
import type { Ship, ShipClassId } from '../world/ships'
import type { GroundTarget } from '../world/groundTargets'
import type { StrikeTarget } from '../world/strikeTarget'
import type { Team } from '../world/team'
import type { GroundUnitId } from '../specs/ground'
import { BOMB_BLAST_RADIUS, BOMB_SALVO_INTERVAL, type BombBay } from '../weapons/bomb'
import type { OrdnanceKind } from '../weapons/stores'
import { GAUGES } from './gauges'
import type { TargetBoard } from './target'
import type { TerrainSource } from './terrainSense'
import type { FireAim } from './fire'
import type { GroundRunPlan } from './groundRun'
import type { RouteCost } from './routeCost'
import {
  createGroundStrafeState, groundAttackCommand, pickGroundTarget, pickShipTarget,
  resetGroundStrafe, shipAttackCommand, SHIP_ATTACK_RANGE,
  fighterShipAttackCommand, FIGHTER_BOMB_EGRESS_SCALE, breakGroundStrafe,
} from './shipAttack'
import type { createShipAim } from './shipAttack'
import {
  AI_RELEASE_FLOOR, BOMB_AIM_RANGE, GROUND_BOMB_AIM_RANGE, SHIP_INNER_SCALE, resetBombAim,
  noseToward, setBombBallistics, stepBombAim,
} from './bombRun'
import type { createBombAim } from './bombRun'
import { resetStrike, stepStrike, type StrikeProfile } from './strikeRun'
import type { createStrikeState } from './strikeRun'
import { DIVE_RANK_COUNT, pickDiveTarget, resetDiveBomb, stepDiveBomb } from './diveBomb'
import type { createDiveBombState } from './diveBomb'
import { setTorpedoBallistics } from './torpedoRun'

/** 攻擊流程所需的輸入與既有狀態；由呼叫端直接提供，不逐步建立快照。 */
export interface SurfaceAttackContext {
  readonly board: Pick<TargetBoard, 'candidates'> | null
  readonly selfIndex: number
  readonly ships: readonly Ship[]
  readonly groundTargets: readonly GroundTarget[]
  readonly airOnly: boolean
  readonly priorityShipClass: ShipClassId | null
  /** 小隊指定的那一艘船（`ships` 的序號）；−1 = 沒有指定 */
  readonly priorityShip: number
  readonly terrain: TerrainSource | null
  readonly stationReference: Aircraft | null
  readonly bombBay: BombBay | null
  readonly ordnanceKind: OrdnanceKind
  readonly bombDrag: number
  /** 掛的那一顆炸彈的殺傷半徑，m（`blastRadiusOf`）。掛彈戰鬥機的內窗用 */
  readonly bombBlastRadius: number
  /** 掃射一趟的飛法；null 或省略 = 直接對準壓下去，由防墜收尾 */
  readonly groundRun?: GroundRunPlan | null
  readonly strikeProfile: StrikeProfile
  readonly strikeRef: StrikeRef
  readonly strike: ReturnType<typeof createStrikeState>
  readonly shipAim: ReturnType<typeof createShipAim>
  readonly bombAim: ReturnType<typeof createBombAim>
  readonly diveBomb: ReturnType<typeof createDiveBombState>
}

export interface SurfaceAttackState {
  /** 地面目標清單的索引，−1 = 無；跨決策拍保留，與本步是否採用分開。 */
  groundAim: number
  /** 本物理步是否採用地面攻擊。控制器在每一步開始時清除。 */
  groundAttackActive: boolean
  /** 本步採用掃射才啟用防墜交還閘門；俯衝投彈不使用該閘門。 */
  groundStrafeActive: boolean
  /** 飛越目標後的離場狀態；不得因一般重選目標而重建。 */
  readonly groundStrafe: ReturnType<typeof createGroundStrafeState>
  /** 挑目標時怎麼算代價；null = 挑最近的。控制器每個決策拍填 */
  route: RouteCost | null
  /**
   * 掛彈戰鬥機的落彈點最後一次瞄的是哪一種目標：`'ground'` = `groundAim`、
   * `'ship'` = `shipAim`。攻擊流程沒跑的拍由 `judgeLockedBomb` 照它判斷放不放
   */
  bombLock: 'none' | 'ground' | 'ship'
}

export function createSurfaceAttackState(): SurfaceAttackState {
  return {
    bombLock: 'none',
    groundAim: -1,
    groundAttackActive: false,
    groundStrafeActive: false,
    groundStrafe: createGroundStrafeState(),
    route: null,
  }
}

/** 依掛載容量而非剩餘彈數判斷，投完與補彈時仍完成同一趟離場。 */
export function usesFighterBombRun(ctx: Pick<SurfaceAttackContext, 'ordnanceKind' | 'bombBay'>, self: Aircraft): boolean {
  return self.spec.role === 'fighter' && self.spec.diveBomber !== true
    && ctx.ordnanceKind === 'bomb' && (ctx.bombBay?.capacity ?? 0) > 0
}

/** 換場時一併放掉對地、對艦與投彈的鎖定；一般重選目標不能呼叫。 */
export function resetSurfaceAttack(
  state: SurfaceAttackState,
  ctx: Pick<SurfaceAttackContext, 'strike' | 'bombAim' | 'diveBomb' | 'shipAim' | 'strikeRef'>,
): void {
  resetStrike(ctx.strike)
  resetBombAim(ctx.bombAim)
  resetDiveBomb(ctx.diveBomb)
  ctx.shipAim.ship = -1
  ctx.strikeRef.index = -1
  state.groundAim = -1
  state.bombLock = 'none'
  state.groundAttackActive = false
  state.groundStrafeActive = false
  resetGroundStrafe(state.groundStrafe)
}

/**
 * 投彈解算的步長。**必須與空中的炸彈相同** —— `World.step` 跑 240 Hz，
 * 兩邊不同的話 AI 算的落點與真正飛出去的那一顆會分家。
 */
const DT_SOLVE = 1 / 240

/**
 * 戰鬥機投彈時（對地、對艦），第一顆離目標至少要這麼高才放，m。整串最後一顆另看
 * `AI_RELEASE_FLOOR`（`stepBombAim` 的 `salvoFloor`）。
 *
 * 【為什麼】爆風炸得到僚機（`world/bombBlast.ts`，只放過投彈的那一架）。低空
 * 俯衝放手之後飛機差不多是從落點正上方掠過，跟在後面的僚機也是；炸彈落地那一刻
 * 離爆心大約就是這個高度 —— 要大過殺傷半徑（基準彈 30 m）一截。
 *
 * 【要高過 `AI_RELEASE_FLOOR`】那是 `World` 暫停連投的高度；放手低於它的話第一顆
 * 就卡在艙裡，拉起之後才拋出去。**起始值，由試飛裁定。**
 */
const AI_BOMB_MIN_HEIGHT = 80

/**
 * 對地帶彈進場守住的高度，m（`stepBombAim` 的 `holdHeight`）。落點碰到目標時要比
 * `AI_BOMB_MIN_HEIGHT` 高一截，留給瞄準律壓機首、等內窗的那幾拍。**起始值，由試飛裁定。**
 */
const GROUND_BOMB_HOLD_HEIGHT = 150

/**
 * 對地進場比目標高不到這麼多時保持正飛（`Command.upright`），m。
 *
 * 【少了它會怎樣】目標很近時瞄準方向很陡，指揮儀會翻成倒飛再往下拉。離地一百公尺倒著，防墜接手
 * 也要先花一兩秒滾正，來不及就撞地。【太高也不行】推頭比翻過去拉慢，門檻到六百公尺時機首壓不下去，
 * 常常整趟投不出來。
 */
const GROUND_UPRIGHT_HEIGHT = 150

/**
 * 對地內窗半徑的下限，m。決策拍之間落點移動三、四公尺；內窗比這個窄的話抽到內窗的
 * 那幾趟永遠是「最接近的一刻」才放，等於沒有內窗。
 */
const BOMB_INNER_MIN = 5

/** 對地的窗：落點在基準殺傷半徑兩倍之內。車身的窗太窄，見 `stepBombAim` 的 nearEnough */
const GROUND_BOMB_NEAR = BOMB_BLAST_RADIUS * 2

/** 對地的內窗：這一顆自己殺傷半徑的一半。零戰的 60 kg 只有 3 m 多，與 250 kg 不能共用 */
function groundInnerScale(ctx: Pick<SurfaceAttackContext, 'bombBlastRadius'>): number {
  return Math.min(1, Math.max(ctx.bombBlastRadius / 2, BOMB_INNER_MIN) / GROUND_BOMB_NEAR)
}

/** 艙裡剩下的彈一串投完要幾秒（`stepBombBay` 的節拍） */
function salvoSecondsOf(bay: BombBay): number {
  return BOMB_SALVO_INTERVAL * Math.max(0, bay.load - 1)
}

/**
 * 轟炸機鎖定的打擊目標：在哪一份清單、第幾個。`index` 為 −1 = 沒有。
 *
 * 【為什麼是 kind + index 而不是物件參考】兩份清單都是由 `wireTerrain`
 * 每幀重接的，存參考的話換場之後會指著上一場的船。與 `ShipAim.ship`
 * 同一個理由。
 */
export interface StrikeRef {
  kind: 'ship' | 'ground'
  index: number
}

/**
 * 沒有空中目標時，戰鬥機掃射敵方的地面目標。回傳 true 代表 `out` 已經寫滿。
 *
 * 【長機與僚機都打】排在站位之前 —— 地面目標就是那一關的目標，僚機飛回站位
 * 的話整隊只有長機在打。
 *
 * 【只給戰鬥機】轟炸機走 `attackShip` 的攻擊航路。沒有地面目標的關卡是一次
 * 早退，對艦與空戰的路徑一個位元都不動。
 *
 * 【撞地不靠不去打來避】`emit` 裡的 `applySafety` 與地形感知照樣最後接手。
 */
export function strafeGround(
  s: SurfaceAttackState, ctx: SurfaceAttackContext, self: Aircraft, decide: boolean, out: Command,
  aim: FireAim, burstOpen: boolean, onlyUnit: GroundUnitId | null = null,
): boolean {
  const dives = self.spec.diveBomber === true
  if (ctx.groundTargets.length === 0 || (self.spec.role !== 'fighter' && !dives)) {
    s.groundAim = -1
    resetGroundStrafe(s.groundStrafe)
    return false
  }
  const me = ctx.board?.candidates[ctx.selfIndex]
  if (me === undefined) {
    s.groundAim = -1
    resetGroundStrafe(s.groundStrafe)
    return false
  }
  // 【俯衝轟炸機走自己的行為】任務指定了優先地面單位、以及沒有空中目標時排在站位之前，都從這裡進
  if (dives) return diveBombGround(s, ctx, self, decide, out, onlyUnit)
  // 【只打飛機】排在俯衝轟炸機的分支之後：它們不受這個旋鈕管
  if (ctx.airOnly) {
    s.groundAim = -1
    resetGroundStrafe(s.groundStrafe)
    return false
  }
  // 【一趟認定一台】進場中別台變得比較近也不改挑，機頭才不會在兩台之間擺來擺去。
  // 只在離場途中、剛從空戰回來（航次狀態已清）、或手上那一台打不了時才挑。
  //
  // 離場途中挑到的是下一趟要打的那一台；離場拉開到它的回頭門檻才轉回來
  // （`groundStrafeCommand` 換目標時不打斷離場）。
  //
  // 【每一步都要複查】上一個決策拍之後它可能已經被打掉或起飛離場 —— 當場補挑，
  // 不等下一拍：少了這一格，掃射狀態會被清掉，離場做到一半就變成回頭進場
  const held = s.groundAim >= 0 ? ctx.groundTargets[s.groundAim] : undefined
  const keep = GAUGES.pass > 0 && held !== undefined && held.alive
    && s.groundStrafe.phase === 'approach' && s.groundStrafe.target === held
    && (onlyUnit === null || held.unit.id === onlyUnit)
    && self.state.position.distanceTo(held.position) <= SHIP_ATTACK_RANGE
  if (!keep && (decide || (held !== undefined && !held.alive))) {
    s.groundAim = pickGroundTarget(
      self.state.position, me.team, ctx.groundTargets, SHIP_ATTACK_RANGE, onlyUnit, s.route, s.groundAim,
    )
  }
  const t = s.groundAim >= 0 ? ctx.groundTargets[s.groundAim] : undefined
  if (t === undefined || !t.alive) {
    s.groundAim = -1
    resetGroundStrafe(s.groundStrafe)
    return false
  }
  groundAttackCommand(s.groundStrafe, self, t, decide, out, aim, ctx.terrain?.land ?? null,
    usesFighterBombRun(ctx, self) ? FIGHTER_BOMB_EGRESS_SCALE : 1,
    // 【帶著彈的那一趟照投彈的飛法】投彈要壓得更低，高度與改出由落彈點那一層管
    (ctx.bombBay?.load ?? 0) > 0 ? null : ctx.groundRun ?? null)
  // 【掃射也吃點放】瞄得準就咬住，瞄得爛只點兩下 —— 與打飛機同一條規則
  out.firing = out.firing && burstOpen
  bombGround(s, ctx, self, t, decide, out)
  // 轉彎中（目標還在側後方）不管：那時要的是坡度
  const p = self.state.position, dx = t.position.x - p.x, dy = t.position.y - p.y, dz = t.position.z - p.z
  if (s.groundStrafe.phase === 'approach' && -dy < GROUND_UPRIGHT_HEIGHT
    && noseToward(self, dx, dy, dz, Math.sqrt(dx * dx + dy * dy + dz * dz))) out.upright = true
  s.groundAttackActive = true
  s.groundStrafeActive = true
  return true
}

/**
 * 俯衝投彈（`ai/diveBomb.ts`）：平飛到目標上方、壓機鼻俯衝、離目標 500 m 投彈、拉起。回傳 true
 * 代表 `out` 已經寫滿。**只給 `spec.diveBomber` 的機種。**
 *
 * 【各架挑不同的目標】名次是 `selfIndex` 對 `DIVE_RANK_COUNT` 取餘數，距離從長機的位置量（長機自己
 * 量自己的）：各架各量各的位置，排序會不同，不同名次不保證挑到不同的目標。
 *
 * 【一趟之內不換目標】名次靠後的目標，排序隨長機的位置每個決策拍都可能換；一直換目標就一直轉向、
 * 掉速、對不準，永遠壓不下機鼻。只在脫離時重挑，脫離結束前最後一次挑的就是下一趟的目標；目標死了
 * 或還沒有也補挑。翻轉、俯衝與拉起鎖著瞄準點，目標中途被炸掉也要把這一趟飛完，所以那三個相位沒有
 * 目標時照樣呼叫。
 *
 * 【不走掃射的解除閘門】那一套（`groundStrafeActive`）會在對地俯衝時驗證改出、必要時把機首拉平，
 * 為低空掃射設計；俯衝投彈自己決定幾時拉起，安全層（`applySafety`）仍是最後一道。
 */
function diveBombGround(
  s: SurfaceAttackState, ctx: SurfaceAttackContext, self: Aircraft, decide: boolean, out: Command,
  onlyUnit: GroundUnitId | null = null,
): boolean {
  const me = ctx.board?.candidates[ctx.selfIndex]
  if (me === undefined) return false
  const state = ctx.diveBomb
  const flying = state.phase === 'flip' || state.phase === 'dive' || state.phase === 'pullout'
  let target = s.groundAim >= 0 ? ctx.groundTargets[s.groundAim] : undefined
  if (!flying) {
    if ((decide && state.phase === 'egress') || target === undefined || !target.alive) {
      const ref = ctx.stationReference !== null ? ctx.stationReference.state.position : self.state.position
      const rank = ctx.selfIndex >= 0 ? ctx.selfIndex % DIVE_RANK_COUNT : 0
      s.groundAim = pickDiveTarget(ref, me.team, ctx.groundTargets, SHIP_ATTACK_RANGE, rank, onlyUnit)
      target = s.groundAim >= 0 ? ctx.groundTargets[s.groundAim] : undefined
    }
    if (target === undefined || !target.alive) {
      s.groundAim = -1
      return false
    }
  }
  const bay = ctx.bombBay
  const loaded = bay !== null && bay.capacity > 0 && (bay.load > 0 || bay.queue > 0)
  stepDiveBomb(state, self, target !== undefined && target.alive ? target : null, loaded, out)
  s.groundAttackActive = true
  return true
}

/**
 * 掛彈的戰鬥機對地面目標投彈：與對船同一套落彈點瞄準（`stepBombAim`）——
 * 近了就把瞄準點換成落彈解，機首自己壓下去把落點推到車上，放得中就放。
 * 投完（或沒掛彈）就什麼都不做，瞄準點留給機槍。**排在掃射之後**，它要
 * 覆寫的正是掃射寫好的那一格。
 *
 * 【脫離段不接手】那一段要飛開、繞回來再打一趟；這裡若還在寫瞄準點，會把
 * 飛機拉回車隊上方打轉。
 *
 * 【離目標太低不放】炸彈的爆風不分敵我、也炸得到投彈的自己（`World` 的
 * `applyBombBlast`）。投彈的包絡沒有高度下限（`BOMB_ENVELOPE`），投太低是
 * 玩家自己的代價；AI 不該為了投一顆彈把自己炸下來。
 */
function bombGround(
  s: SurfaceAttackState, ctx: SurfaceAttackContext, self: Aircraft, t: GroundTarget,
  decide: boolean, out: Command,
): void {
  const bay = ctx.bombBay
  const loaded = bay !== null && bay.capacity > 0 && (bay.load > 0 || bay.queue > 0)
  // 【掛彈戰鬥機不清這一趟的記憶】離場、空艙的拍由 `judgeLockedBomb` 接著判斷，
  // 拉起中的落點速度要用前後兩拍量
  const layered = usesFighterBombRun(ctx, self)
  if (layered) s.bombLock = 'ground'
  if (!loaded || s.groundStrafe.phase === 'egress') {
    if (!layered) resetBombAim(ctx.bombAim)
    return
  }
  setBombBallistics(ctx.bombDrag, DT_SOLVE)
  stepBombAim(
    ctx.bombAim, self, t, true, decide, null, GROUND_BOMB_AIM_RANGE, GROUND_BOMB_NEAR,
    groundInnerScale(ctx), AI_BOMB_MIN_HEIGHT, salvoSecondsOf(bay), AI_RELEASE_FLOOR,
    GROUND_BOMB_HOLD_HEIGHT,
  )
  // 【帶著彈錯過就離場】落點已經越過目標，再追下去只會貼著地面飛到目標頭上。
  // 放過的那一趟不走這裡：照掃射航次飛完、用機槍補。
  // 【只在決策拍讀】那一拍的 `missed` 一定是上面那一次算的；非決策拍讀到的可能是
  // 空戰中 `judgeLockedBomb` 補算留下的，回到攻擊流程的第一步就會離場
  if (decide && ctx.bombAim.missed) {
    breakGroundStrafe(s.groundStrafe, self, out, layered ? FIGHTER_BOMB_EGRESS_SCALE : 1)
    if (!layered) resetBombAim(ctx.bombAim)
    out.upright = false
    out.bombing = false
    return
  }
  out.upright = ctx.bombAim.upright
  if (ctx.bombAim.active) {
    out.aimWorld.copy(ctx.bombAim.aim)
    // 瞄準換成落彈解，已經不是掃射那一個要跟住的轉彎
    out.trackTurn = false
  }
  out.bombing = ctx.bombAim.release
}

/**
 * 沒有空中目標時，試著找一艘船打。回傳 true 代表 `out` 已經寫滿。
 *
 * 【為什麼獨立成函式】那一段本來就有三個 `return`
 * 與一堆鎖存維護，再塞五十行進去沒有人讀得完。而且這樣「沒有船就是
 * 一次早退」看得出來。
 *
 * 【重選只在決策拍】與空戰的目標選擇同一個節奏（10 Hz）。每個物理步
 * 重選的話，兩艘距離相近的船會讓機首在 240 Hz 下抖。
 */
export function attackShip(
  s: SurfaceAttackState, ctx: SurfaceAttackContext, self: Aircraft, decide: boolean, dt: number,
  out: Command, aim: FireAim, burstOpen: boolean,
): boolean {
  const fighterBombRun = usesFighterBombRun(ctx, self)
  if (!fighterBombRun) resetGroundStrafe(s.groundStrafe)
  // 【不看自己有沒有武器】索敵只回答「那裡有什麼值得去的東西」，
  // 開不開得了火是開火層的事。一式陸攻沒有固定槍，但它低空掠過去時
  // 側方與機腹的銃手會打砲位。
  // 【兩份都空才早退】只看船的話，純建築的關卡轟炸機永遠選不到目標
  if (ctx.ships.length === 0 && ctx.groundTargets.length === 0) {
    ctx.shipAim.ship = -1
    ctx.strikeRef.index = -1
    return false
  }
  // 【陣營從板子讀】`AiController` 自己沒有這一格 —— 它只知道自己在
  // `candidates` 裡的位置。拿不到板子就不打船（那是試驗場與探針的情形，
  // 那些場景本來就沒有船）。
  const me = ctx.board?.candidates[ctx.selfIndex]
  if (me === undefined) {
    ctx.shipAim.ship = -1
    ctx.strikeRef.index = -1
    return false
  }
  // 【俯衝轟炸機有地面目標就俯衝】沒有可打的地面目標（回傳 false）才往下走船的水平轟炸
  if (self.spec.diveBomber === true && ctx.groundTargets.length > 0
    && diveBombGround(s, ctx, self, decide, out)) {
    return true
  }
  const heldShip = ctx.shipAim.ship >= 0 ? ctx.ships[ctx.shipAim.ship] : undefined
  if (decide || (heldShip !== undefined && !heldShip.alive)) {
    pickShipTarget(
      self.state.position, me.team, ctx.ships, ctx.shipAim, self.state.velocity, ctx.priorityShipClass,
      ctx.priorityShip, s.route,
    )
  }
  const bay = ctx.bombBay
  const loaded = bay !== null && (bay.load > 0 || bay.queue > 0)
  if (bay !== null && bay.capacity > 0) {
    // 【兩份都設】剖面由 `strikeProfile` 決定，而這裡不知道是哪一份 ——
    // 兩支的參數是同一組值（阻力與步長），設漏一支的症狀只是「投不準」
    setBombBallistics(ctx.bombDrag, DT_SOLVE)
    setTorpedoBallistics(ctx.bombDrag, DT_SOLVE)
    // 【轟炸機走攻擊航路，戰鬥機走掃射】攻擊航路是「進場→鎖航向直飛→
    // 脫離」的循環，它要求平飛穩定通過船的正上方，換來的是一整艙彈能撒
    // 成一串。戰鬥機掛的是兩顆 60 kg —— 為兩顆彈飛完整條循環，換到的是
    // 一台在艦隊上空平飛的戰鬥機。
    if (self.spec.role !== 'fighter') {
      const target = pickStrike(ctx, self, me.team, decide)
      if (target === null) return false
      stepStrike(
        ctx.strike, self, target, ctx.strikeRef.index, ctx.strikeProfile,
        loaded, decide, dt, out,
      )
      return true
    }
  }
  const ship = ctx.shipAim.ship >= 0 ? ctx.ships[ctx.shipAim.ship] : undefined
  // 【每一步都要複查】上一個決策拍之後它可能已經沉了，而下一次重選要
  // 到 100 ms 後 —— 那一段時間對著一艘沉船掃射看起來就是壞掉。
  if (ship === undefined || !ship.alive) {
    ctx.shipAim.ship = -1
    return false
  }
  // 【砲位也要複查】它可能在這 100 ms 之內被打掉了。掉回瞄船體，
  // 而不是繼續瞄一個已經不存在的東西。
  if (ctx.shipAim.gun >= 0 && !(ship.guns[ctx.shipAim.gun]?.alive ?? false)) {
    ctx.shipAim.gun = -1
  }
  if (fighterBombRun) {
    s.bombLock = 'ship'
    fighterShipAttackCommand(s.groundStrafe, self, ship, ctx.shipAim.gun, decide,
      out, ctx.shipAim.point, aim, ctx.terrain?.land ?? null)
    s.groundStrafeActive = true
    // 離場指令不能被後面的落彈點瞄準蓋回去。放不放由 `judgeLockedBomb` 接著判斷，
    // 這一趟的記憶不清
    if (s.groundStrafe.phase === 'egress') {
      out.bombing = false
      return true
    }
  } else {
    shipAttackCommand(self, ship, ctx.shipAim.gun, out, ctx.shipAim.point, aim)
  }
  // 【掃射也吃點放】理由見 `strafeGround`
  out.firing = out.firing && burstOpen
  const bombPoint = ship.cls.aimPoints[ctx.shipAim.point] ?? null
  // 【掛彈的戰鬥機：近了就把瞄準點換成落彈解】投完（或還沒進到那個距離）
  // 就什麼都不做，瞄準點留給機槍。**排在掃射之後** —— 它要覆寫的正是
  // 掃射寫好的那一格
  if (loaded) {
    stepBombAim(
      ctx.bombAim, self, ship, loaded, decide, bombPoint,
      BOMB_AIM_RANGE, 0, SHIP_INNER_SCALE, AI_BOMB_MIN_HEIGHT, bay === null ? 0 : salvoSecondsOf(bay),
      AI_RELEASE_FLOOR,
    )
    if (ctx.bombAim.active) out.aimWorld.copy(ctx.bombAim.aim)
    out.bombing = ctx.bombAim.release
    out.upright = ctx.bombAim.upright
  } else if (!fighterBombRun) {
    resetBombAim(ctx.bombAim)
  }
  return true
}

/**
 * 掛彈戰鬥機這個決策拍攻擊流程沒跑 `stepBombAim` 時（空戰、離場、站位……），對
 * 鎖定的那個目標補跑一次**沒有瞄準律**的放手判斷：只在掃過的落點進到殺傷範圍
 * （對地：殺傷半徑；對艦：艦體盒）時放。鎖定無效、目標死了或同隊就不放。
 *
 * 呼叫端：`AiController.emit`，決策拍而 `bombAim.fresh` 為 false 時。
 *
 * 熱路徑：不配置。
 */
export function judgeLockedBomb(
  s: SurfaceAttackState, ctx: SurfaceAttackContext, self: Aircraft,
): void {
  const state = ctx.bombAim
  const bay = ctx.bombBay
  const me = ctx.board?.candidates[ctx.selfIndex]
  const loaded = bay !== null && bay.capacity > 0 && (bay.load > 0 || bay.queue > 0)
  if (s.bombLock === 'ground') {
    const t = s.groundAim >= 0 ? ctx.groundTargets[s.groundAim] : undefined
    if (t !== undefined && t.alive && me !== undefined && t.team !== me.team) {
      setBombBallistics(ctx.bombDrag, DT_SOLVE)
      stepBombAim(
        state, self, t, loaded, true, null, GROUND_BOMB_AIM_RANGE, GROUND_BOMB_NEAR,
        groundInnerScale(ctx), AI_BOMB_MIN_HEIGHT, bay === null ? 0 : salvoSecondsOf(bay),
        AI_RELEASE_FLOOR, 0, false, Math.max(ctx.bombBlastRadius, BOMB_INNER_MIN),
      )
      return
    }
  } else if (s.bombLock === 'ship') {
    const ship = ctx.shipAim.ship >= 0 ? ctx.ships[ctx.shipAim.ship] : undefined
    if (ship !== undefined && ship.alive && me !== undefined && ship.team !== me.team) {
      setBombBallistics(ctx.bombDrag, DT_SOLVE)
      stepBombAim(
        state, self, ship, loaded, true, ship.cls.aimPoints[ctx.shipAim.point] ?? null,
        BOMB_AIM_RANGE, 0, SHIP_INNER_SCALE, AI_BOMB_MIN_HEIGHT, bay === null ? 0 : salvoSecondsOf(bay),
        AI_RELEASE_FLOOR, 0, false, 0,
      )
      return
    }
  }
  state.release = false
  state.active = false
  state.missed = false
}

/** 第 `index` 艘船的任務順位，與 `pickShipTarget` 同一套：指定的那一艘 2、指定艦級 1、其他 0 */
function shipPriorityRank(ctx: SurfaceAttackContext, index: number): number {
  if (index >= 0 && index === ctx.priorityShip) return 2
  return ctx.ships[index]?.cls.id === ctx.priorityShipClass ? 1 : 0
}

/**
 * 轟炸機先攻擊任務指定的那一艘、再來是指定艦級；沒有指定目標時，船與地面候選以距離比較。
 * 地面候選仍沿用既有選擇規則；船艦血量不再參與跨類型比較。
 *
 * 【每一步都要複查】上一個決策拍之後它可能已經沉了或炸毀了。死了就放掉，
 * 下一個決策拍重選。
 *
 * @returns 目標的視圖，沒有就 null（並把 `strikeRef.index` 設成 −1）
 */
function pickStrike(
  ctx: SurfaceAttackContext, self: Aircraft, team: Team, decide: boolean,
): StrikeTarget | null {
  const ref = ctx.strikeRef
  if (decide) {
    const g = pickGroundTarget(self.state.position, team, ctx.groundTargets, SHIP_ATTACK_RANGE)
    const ship = ctx.shipAim.ship >= 0 ? ctx.ships[ctx.shipAim.ship] : undefined
    const ground = g >= 0 ? ctx.groundTargets[g] : undefined
    const shipRank = ship === undefined ? 0 : shipPriorityRank(ctx, ctx.shipAim.ship)
    const preferredShip = shipRank > 0
    // 跨類型只比較位置；任務指定的船優先。
    const p = self.state.position
    const takeGround = ground !== undefined && !preferredShip && (ship === undefined
      || p.distanceToSquared(ground.position) < p.distanceToSquared(ship.position))
    // 【一趟只打一個目標】同價值的候選隨距離輪流變成最近的那個，照單全收的
    // 話進場到一半瞄點跳走，飛機帶著坡度鎖航向、整趟放不出來。所以只在
    // 這幾種時候換：手上沒有或死了、脫離結束回頭進場（`StrikeState.repick`）、
    // 進場段出現指定的船，或更高價值的地面目標（保留原本工廠攻擊規則）
    const held = ref.index < 0 ? undefined
      : ref.kind === 'ship' ? ctx.ships[ref.index] : ctx.groundTargets[ref.index]
    const heldInRange = held !== undefined
      && p.distanceToSquared(held.position) <= SHIP_ATTACK_RANGE * SHIP_ATTACK_RANGE
    const upgrade = preferredShip && (ref.kind !== 'ship' || shipPriorityRank(ctx, ref.index) < shipRank)
      || (takeGround && ref.kind === 'ground' && held !== undefined && ground!.value > held.value)
    if (held === undefined || !held.alive || !heldInRange || ctx.strike.repick
      || (ctx.strike.phase === 'approach' && upgrade)) {
      ctx.strike.repick = false
      if (takeGround) {
        ref.kind = 'ground'
        ref.index = g
      } else {
        ref.kind = 'ship'
        ref.index = ctx.shipAim.ship
      }
    }
  }
  if (ref.index < 0) return null
  const target = ref.kind === 'ship' ? ctx.ships[ref.index] : ctx.groundTargets[ref.index]
  if (target === undefined || !target.alive) {
    ref.index = -1
    return null
  }
  return target
}
