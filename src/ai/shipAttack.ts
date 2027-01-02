import { Vector3 } from 'three'
import { makeScratch } from '../core/pool'
import { WEP_THROTTLE } from '../physics/propulsion'
import { DEG, hypot2 } from '../core/math'
import { NO_INTERCEPT, solveLead } from '../world/lead'
import { PROJECTILE_LIFETIME } from '../world/Projectiles'
import { sustainedTurnRate } from '../analysis/envelope'
import { DEFAULT_STEER } from './steerConfig'
import { holdTurnLevel, TRACK_TURN_CONE } from './steer'
import { manoeuvreSpeed } from './doctrine'
import type { DangerField } from './dangerField'
import { ROUTE_COST, type RouteCost } from './routeCost'
import { DEFAULT_FIRE, type FireAim } from './fire'
import { losBlocked, type LandField } from '../world/occlusion'
import { GROUND_RUN, holdForHeight, pullOutDue, type GroundRunPlan } from './groundRun'
import type { Aircraft } from '../aircraft/Aircraft'
import type { Command } from '../control/Controller'
import type { Ship, ShipClassId } from '../world/ships'
import type { GroundTarget } from '../world/groundTargets'
import type { Team } from '../world/team'
import type { GroundUnitId } from '../specs/ground'

/**
 * # AI 的對艦索敵與掃射
 *
 * **與空戰完全平行的一條路徑。只在空戰那一側回傳「沒有目標」時才問。**
 * 有敵機在、或這一場沒有船，程式碼路徑與沒有這個模組時相同。
 *
 * `selectTarget`／`targetScore`（`ai/target.ts`）不涉入：它評的每一項
 * （機會、威脅、切換成本、視野）對一艘不會轉向、以砲位而非機首還手的船
 * 都沒有意義，而把船塞進 `TargetCandidate` 要給它一具假的 `Aircraft`。
 *
 * ## 目標是砲位
 *
 * 掃射艦隊做的事就是打掉防空砲，而砲位是這一期唯一打得掉的東西（船體要等
 * 魚雷）。瞄船體中心會讓飛機對著一塊沒有東西的甲板打。砲位全打光的船才
 * 改瞄船體 —— 那是魚雷的目標，也是攻擊航路的起點。
 *
 * ## 索敵不看自己有沒有武器
 *
 * 「能不能鎖定」與「打不打得動」是兩層。一式陸攻沒有固定槍，但它低空掠過
 * 去時側方與機腹的 20 mm 銃手會打砲位（`world/turrets.ts` 的 `pickTarget`）
 * —— 用武器擋索敵會讓那一整段行為消失。
 *
 * ## 這一層不做的
 *
 * - 不迴避彈幕。威脅評估只認得飛機。
 * - 不投雷、不投彈。
 * - 不編隊攻擊。僚機仍然走站位那一格。
 */

/**
 * 多遠之內才會把船當目標，m。
 *
 * 【為什麼要有上限】不擋的話，開場在 20 km 外、身邊沒有敵機的 AI 會立刻
 * 脫離編隊一路飛向艦隊，而那一段路上它什麼都不做。**起始值。**
 */
export const SHIP_ATTACK_RANGE = 8000

/**
 * 進到這麼近就拉起來脫離，m。
 *
 * 【它守的是撞船】撞船現在是致命的（`World.hitsShip`），而俯衝掃射的 AI
 * 沒有任何東西會叫它拉桿 —— `applySafety` 看的是地形與海面，不是船。
 *
 * 【它同時是落彈瞄準的下限】`bombRun.ts` 在這個斜距交還瞄準點，掛彈的
 * 戰鬥機能壓到多近才放手由它決定。100 m 讓側翼進場的零戰投得出彈；盟 M3
 * 無頭跑 240 秒，撞船與落海都是 0 —— 安全層在那之前就把機首拉起來了。
 * **起始值，由試飛裁定。**
 */
export const SHIP_BREAK_RANGE = 100

/** 機首與預瞄方向的夾角小於這個才開火，rad。 */
export const SHIP_FIRE_CONE = 3 * DEG

/**
 * 在錐內就開火，順手把夾角寫進 `aim`。
 *
 * 【為什麼要回報夾角】掃射也吃點放的工作週期（`ai/fire.ts` 的 `burstDuty`）——
 * 瞄得準就咬住，瞄得爛只點兩下，與打飛機同一條規則。不回報的話呼叫端得再算
 * 一次 acos，而這是每個物理步都跑的路徑。
 */
function fireWithinCone(dot: number, aim: FireAim | undefined): boolean {
  if (aim !== undefined) aim.error = Math.acos(Math.min(1, Math.max(-1, dot)))
  return dot > Math.cos(SHIP_FIRE_CONE)
}

/** 對地掃射脫離時的固定爬升角。它只作用在已飛越目標的離場段，不是低空偏好。 */
export const GROUND_STRAFE_EGRESS_CLIMB = 6 * DEG

/**
 * 船體瞄點比水線高多少，m。
 *
 * 【為什麼不是 0】艦體盒的原點在**水線**上（與 `shipAA.ts` 同一套座標），
 * 瞄它等於瞄海面。**只在砲位全打光、而且艦級沒有瞄點（或還沒挑）時用到**
 * —— 平常瞄的是砲位本身，砲位打光後瞄 `ShipClass.aimPoints`。
 */
export const SHIP_AIM_HEIGHT = 12

/**
 * 鎖定的東西：哪一艘船的哪一個砲位。
 *
 * `gun` 為 −1 代表「這艘船的砲位都打光了，機槍改瞄船體」。`point` 是
 * `ShipClass.aimPoints` 的索引，**一律會挑**：砲位打光後機槍瞄它，掛彈的
 * 戰鬥機落彈也瞄它。−1 = 還沒挑（瞄船心）。
 */
export interface ShipAim {
  ship: number
  gun: number
  point: number
}

export type GroundStrafePhase = 'approach' | 'egress'

/**
 * 戰鬥機的一次對地掃射航次。
 *
 * `armed` 代表這一趟曾把目標帶進武器射程；只有它成立後目標跑到身後，才算
 * 真正飛越。這可避免 AI 一開始就在近距離背對目標時，誤把「尚未進場」當成
 * 「已經飛越」。`target` 用物件身分防止換目標時沿用上一趟的離場承諾。
 */
export interface GroundStrafeState {
  phase: GroundStrafePhase
  armed: boolean
  target: GroundTarget | Ship | null
  readonly egressHeading: Vector3
  /** 本決策拍算出的回頭門檻，m；Infinity = 當下還做不出可持續迴轉。 */
  reattackRange: number
  /** 當前對地預瞄解的飛行時間，s；離場或無解時為 NO_INTERCEPT。 */
  interceptTime: number
  /** 附近的敵機槍口與防空區；null = 不避，照原航向直直離場。由控制器接上，重設不清 */
  danger: DangerField | null
  /** 還要多久重新比一次離場方向，s */
  egressWait: number
}

/** `replan` 多久來一次：控制器的決策節拍（10 Hz），s */
const REPLAN_SECONDS = 0.1

/** 選離場方向的旋鈕 */
export const EGRESS_PLAN = {
  /** 每一種多偏幾度、往前看幾秒 */
  step: 30, seconds: 10,
  /** 在危險區裡每一秒的權重；每偏一度算幾秒 */
  danger: 3, turn: 0.02,
  /** 每隔幾秒重比一次；換方向要贏這麼多，s */
  every: 1, keep: 0.5,
}

export function createGroundStrafeState(): GroundStrafeState {
  return {
    phase: 'approach',
    armed: false,
    target: null,
    egressHeading: new Vector3(0, 0, -1),
    reattackRange: 0,
    interceptTime: NO_INTERCEPT,
    danger: null,
    egressWait: 0,
  }
}

export function resetGroundStrafe(state: GroundStrafeState): void {
  state.phase = 'approach'
  state.armed = false
  state.target = null
  state.egressHeading.set(0, 0, -1)
  state.reattackRange = 0
  state.interceptTime = NO_INTERCEPT
  state.egressWait = 0
}

export function createShipAim(): ShipAim {
  return { ship: -1, gun: -1, point: -1 }
}

/**
 * 粗篩的餘裕，m。取最長的艦體半長（Essex 133 m）再放寬。
 *
 * 【它必須寬到不會假陰性】粗篩用船心、比距離用砲位，兩者最多差一個艦體
 * 半長。算小了的症狀是「艦艏的砲位永遠不會被選中」，而且沒有任何錯誤。
 */
const HULL_SLACK = 200

const P0 = /* @__PURE__ */ new Vector3()

/**
 * 挑一個對艦目標：敵隊、還浮著、在接戰半徑內。
 *
 * 先看任務指定的那一艘（`priorityShip`），再看指定的艦級，同順位保留有效的既有目標，
 * 尚未鎖定才挑代價最低的（`route`；沒給就挑最近的）。那一艘沉了或不在接戰半徑內就不在
 * 候選裡，自然落回艦級。
 * 選中之後取最近砲位；砲位打光改瞄船體。血量只決定耐打程度，不參與選船。
 *
 * @param priorityShip `ships` 的序號；−1 = 沒有指定
 *
 * 熱路徑（決策拍，10 Hz）：不配置。
 */
export function pickShipTarget(
  selfPos: Vector3, selfTeam: Team, ships: readonly Ship[], out: ShipAim,
  selfVel: Vector3 | null = null,
  priorityClass: ShipClassId | null = null,
  priorityShip = -1,
  route: RouteCost | null = null,
): boolean {
  const heldShip = out.ship
  const heldPoint = out.point
  out.ship = -1
  out.gun = -1
  out.point = -1
  const rangeSq = SHIP_ATTACK_RANGE * SHIP_ATTACK_RANGE
  let bestPriority = -1
  let bestCost = Infinity
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i]!
    if (!s.alive || s.team === selfTeam) continue
    const priority = i === priorityShip ? 2 : s.cls.id === priorityClass ? 1 : 0
    if (priority < bestPriority) continue
    // 粗篩：船心離得比「接戰半徑 ＋ 一個艦體半長」還遠就一定不在範圍內
    const coarse = SHIP_ATTACK_RANGE + HULL_SLACK
    if (selfPos.distanceToSquared(s.position) > coarse * coarse) continue

    // 這一艘離自己多遠：取它最近的砲位，砲位全沒了取船體
    let nearSq = Infinity
    let gun = -1
    for (let g = 0; g < s.guns.length; g++) {
      if (!s.guns[g]!.alive) continue
      const d = selfPos.distanceToSquared(gunWorld(s, g, P0))
      if (d < nearSq) { nearSq = d; gun = g }
    }
    // 【瞄點一律挑】機槍有砲位就打砲位，但掛彈戰鬥機的落彈瞄的是這一點
    const point = pickHullPoint(s, selfPos, selfVel, i === heldShip ? heldPoint : -1)
    if (gun < 0) nearSq = selfPos.distanceToSquared(shipAimAt(s, -1, P0, point))

    if (nearSq > rangeSq) continue
    // 同順位不因距離交錯而換船；原目標失效時自然不會進入候選。
    if (priority === bestPriority && out.ship === heldShip) continue
    // 【代價只在同順位之間比】任務指定的船再危險也排在前面
    const cost = i === heldShip ? 0 : route !== null
      ? route.seconds(s.position, priority > bestPriority ? Infinity : bestCost) : nearSq
    if (priority === bestPriority && i !== heldShip && cost >= bestCost) continue
    bestPriority = priority
    bestCost = cost
    out.ship = i
    out.gun = gun
    out.point = point
  }
  return out.ship >= 0
}

const P1 = /* @__PURE__ */ new Vector3()

/**
 * 砲位打光的船上挑一個掃射瞄點（`ShipClass.aimPoints` 的索引）。
 *
 * 【一趟之內不換點】上一拍挑的點還在機首前方、而且在脫離半徑之外，就留著 ——
 * 點與點相隔 50 m 以內，每拍改取最近的話瞄點會在兩點之間來回跳。
 *
 * 【飛越之後換前方的下一點】前方（速度方向）脫離半徑之外最近的那一點；前方
 * 沒有點（正在離場）就取最近的，繞回來時再照前方重挑。沒給速度時不分前後。
 *
 * 熱路徑（決策拍，10 Hz）：不配置。
 */
function pickHullPoint(ship: Ship, pos: Vector3, vel: Vector3 | null, held: number): number {
  const n = ship.cls.aimPoints.length
  if (n === 0) return -1
  const breakSq = SHIP_BREAK_RANGE * SHIP_BREAK_RANGE
  if (held >= 0 && held < n) {
    const p = hullAimWorld(ship, held, P1)
    const ahead = vel === null
      || (p.x - pos.x) * vel.x + (p.y - pos.y) * vel.y + (p.z - pos.z) * vel.z > 0
    if (ahead && pos.distanceToSquared(p) > breakSq) return held
  }
  let front = -1
  let frontSq = Infinity
  let nearest = -1
  let nearestSq = Infinity
  for (let k = 0; k < n; k++) {
    const p = hullAimWorld(ship, k, P1)
    const d = pos.distanceToSquared(p)
    if (d < nearestSq) { nearestSq = d; nearest = k }
    const ahead = vel === null
      || (p.x - pos.x) * vel.x + (p.y - pos.y) * vel.y + (p.z - pos.z) * vel.z > 0
    if (ahead && d > breakSq && d < frontSq) { frontSq = d; front = k }
  }
  return front >= 0 ? front : nearest
}

/**
 * 挑地面目標。**與 `pickShipTarget` 同一條規則**：價值優先、同價值比代價（`route`；沒給就
 * 比距離），跳過死的與同隊的。地面目標沒有砲位，距離量到它的位置。
 *
 * 【與船分開一支】船那一支要掃砲位、要給戰鬥機掃射用，地面目標沒有那些。
 * 硬併成一支會讓兩邊都多一個「這是船還是建築」的分支。
 *
 * @param held 手上那一個的索引；用代價挑時讓它少算 `ROUTE_COST.keep` 秒，−1 = 沒有
 * @returns 目標在 `targets` 裡的索引，沒有就 −1
 *
 * 熱路徑（決策拍，10 Hz）：不配置。
 */
export function pickGroundTarget(
  selfPos: Vector3, selfTeam: Team, targets: readonly GroundTarget[], range: number,
  onlyUnit: GroundUnitId | null = null, route: RouteCost | null = null, held = -1,
): number {
  let best = -1
  let bestValue = -1
  let bestCost = Infinity
  const rangeSq = range * range
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!
    if (!t.alive || t.team === selfTeam) continue
    if (onlyUnit !== null && t.unit.id !== onlyUnit) continue
    if (t.value < bestValue) continue
    const d = selfPos.distanceToSquared(t.position)
    if (d > rangeSq) continue
    const keep = i === held ? ROUTE_COST.keep : 0
    const cost = route === null ? d
      : route.seconds(t.position, (t.value > bestValue ? Infinity : bestCost) + keep) - keep
    if (t.value === bestValue && cost >= bestCost) continue
    best = i
    bestValue = t.value
    bestCost = cost
  }
  return best
}

/**
 * 一個砲位的世界座標。就地寫 `out`。
 *
 * **與 `stepShipGuns` 的槍口、渲染層的槍焰是同一個算法** —— 三處分開寫會
 * 漂開，症狀是「打的地方跟看到的地方差幾公尺」。
 */
export function gunWorld(ship: Ship, gunIndex: number, out: Vector3): Vector3 {
  const g = ship.guns[gunIndex]
  if (g === undefined) return shipAimPoint(ship, out)
  return out.copy(g.zone.position).applyQuaternion(ship.orientation).add(ship.position)
}

/** 船體的瞄點：位置抬到上層建築的高度帶。 */
export function shipAimPoint(ship: Ship, out: Vector3): Vector3 {
  return out.set(ship.position.x, ship.position.y + SHIP_AIM_HEIGHT, ship.position.z)
}

/** 艦級的第 `k` 個掃射瞄點，世界座標。索引無效時退回船心的瞄點。 */
export function hullAimWorld(ship: Ship, k: number, out: Vector3): Vector3 {
  const p = ship.cls.aimPoints[k]
  if (p === undefined) return shipAimPoint(ship, out)
  return out.copy(p).applyQuaternion(ship.orientation).add(ship.position)
}

/** 鎖到砲位就瞄砲位；砲位打光瞄 `point` 那個船體瞄點，還沒挑就瞄船心。 */
export function shipAimAt(ship: Ship, gunIndex: number, out: Vector3, point = -1): Vector3 {
  if (gunIndex >= 0) return gunWorld(ship, gunIndex, out)
  return point >= 0 ? hullAimWorld(ship, point, out) : shipAimPoint(ship, out)
}

const S = /* @__PURE__ */ makeScratch(5)
const FWD = /* @__PURE__ */ new Vector3(0, 0, -1)
/** 方向退化的下限，m。與 `rallyAim` 同一個手法。 */
const MIN_ERROR = 1e-6

/**
 * 掃射一個目標。寫滿整個 `Command`。
 *
 * 三段：**遠了就飛過去、對準了就開火、太近就拉起來**。
 *
 * 【脫離優先於開火】兩者同時成立時（貼著船還對得很準）選脫離 —— 多打的
 * 那零點幾秒換不到一架飛機。
 *
 * 【`firing` 對沒有固定槍的機種是空轉】`World.fire` 跑的是 `battery.mounts`，
 * 空陣列就是零次迭代。它飛這一趟是為了讓自己的銃手打得到砲位。
 *
 * **呼叫端仍然要在之後套 `applySafety`**（spec §5.2：命令不豁免安全層）。
 *
 * 熱路徑：不配置。不修改 `self`，也不修改 `ship`。
 */
export function shipAttackCommand(
  self: Aircraft, ship: Ship, gunIndex: number, out: Command, point = -1, fireAim?: FireAim,
): void {
  const aim = shipAimAt(ship, gunIndex, S.v[0]!, point)
  const tv = S.v[3]!.set(0, 0, -1).applyQuaternion(ship.orientation).multiplyScalar(ship.speed)
  strafeCommand(self, aim, tv.x, tv.y, tv.z, out, fireAim)
}

/** 掛彈戰鬥機對艦沿用掃射航次，保留飛越後的離場承諾。 */
export function fighterShipAttackCommand(
  state: GroundStrafeState, self: Aircraft, ship: Ship, gunIndex: number,
  replan: boolean, out: Command, point = -1, fireAim?: FireAim,
  land: LandField | null = null,
): void {
  const aim = shipAimAt(ship, gunIndex, S.v[0]!, point)
  const tv = S.v[3]!.set(0, 0, -1).applyQuaternion(ship.orientation).multiplyScalar(ship.speed)
  groundStrafeCommand(state, ship, self, aim, tv.x, tv.y, tv.z, replan, out,
    fireAim, land, FIGHTER_BOMB_EGRESS_SCALE)
}

/**
 * 掃射一個地面目標。掛彈戰鬥機的對艦攻擊也共用此航次核心。
 *
 * 【瞄命中盒的半高】瞄地面高度的話彈道打在停放機腳下的土裡。
 *
 * 【沿路線移動的車要帶速度】掃射核心拿它算提前量，與船同一個寫法。靜止的
 * 目標 `speed` 是 0，走 `0, 0, 0` 那一條，行為與沒有移動目標時逐位元相同。
 *
 * **呼叫端仍然要在之後套 `applySafety`** —— 俯衝掃射追到地面的風險由安全層擋。
 *
 * @param land 地形。預瞄射線被它擋住就不開火（與空戰的 `shouldFire` 同一條）；
 *   null = 沒有地形
 */
export function groundAttackCommand(
  state: GroundStrafeState, self: Aircraft, target: GroundTarget, replan: boolean, out: Command,
  fireAim?: FireAim, land: LandField | null = null,
  reattackScale = 1, plan: GroundRunPlan | null = null,
): void {
  const p = target.position
  const aim = S.v[0]!.set(p.x, (p.y + target.impactY) / 2, p.z)
  if (target.speed === 0) {
    groundStrafeCommand(state, target, self, aim, 0, 0, 0, replan, out, fireAim, land, reattackScale, plan)
    return
  }
  const tv = S.v[3]!.set(0, 0, -1).applyQuaternion(target.orientation).multiplyScalar(target.speed)
  groundStrafeCommand(state, target, self, aim, tv.x, tv.y, tv.z, replan, out, fireAim, land, reattackScale, plan)
}

/** 掛炸彈的戰鬥機採較短航次；實際距離仍不得小於持續迴轉的直徑。 */
export const FIGHTER_BOMB_EGRESS_SCALE = 0.5

/**
 * 這架機在目前高度與速度下，完成下一次對地進場至少要拉開的水平距離。
 *
 * 槍的準備距離取「槍口初速＋飛機前進速度」在彈丸壽命內能覆蓋的距離；其後
 * 再加一個 180° 持續迴轉的直徑。回傳 Infinity 不是錯誤，而是此速度下連
 * 1 g 都無法維持或沒有可持續轉彎解，必須先沿離場方向消耗速度。
 */
export function groundStrafeReattackRange(self: Aircraft, scale = 1): number {
  const tas = self.state.velocity.length()
  const omega = sustainedTurnRate(self.spec, self.state.position.y, tas)
  if (!(omega > 0)) return Infinity
  const weaponPreparation = (
    self.spec.battery.sight.muzzleVelocity + tas
  ) * PROJECTILE_LIFETIME
  const turnDiameter = 2 * tas / omega
  return Math.max((weaponPreparation + turnDiameter) * scale, turnDiameter)
}

function enterGroundEgress(state: GroundStrafeState, self: Aircraft, reattackScale: number): void {
  state.phase = 'egress'
  state.armed = false
  state.interceptTime = NO_INTERCEPT
  const heading = state.egressHeading.copy(self.state.velocity)
  heading.y = 0
  if (heading.lengthSq() < MIN_ERROR) {
    heading.copy(FWD).applyQuaternion(self.state.orientation)
    heading.y = 0
  }
  if (heading.lengthSq() < MIN_ERROR) heading.set(0, 0, -1)
  else heading.normalize()
  state.reattackRange = groundStrafeReattackRange(self, reattackScale)
  state.egressWait = 0
}

/**
 * 離場往哪邊走：原航向與左右各偏 30°、60°，挑沿路經過防空區與敵機槍口最少的。沒有危險時
 * 不動航向。`dx, dz` 是到剛打完的目標的水平向量。
 *
 * 【少了它會怎樣】打完一律照原航向直直飛出去，前面是整排防空砲也照飛。
 */
export function chooseEgress(state: GroundStrafeState, self: Aircraft, dx: number, dz: number): void {
  const danger = state.danger
  if (danger === null || (danger.size === 0 && danger.gunCount === 0)) return
  const h = state.egressHeading, p = self.state.position, v = Math.max(1, self.state.velocity.length())
  const away = Math.max(1, Math.sqrt(dx * dx + dz * dz)), climb = Math.sin(GROUND_STRAFE_EGRESS_CLIMB) * v
  let best = Infinity, bx = h.x, bz = h.z
  for (let k = -2; k <= 2; k++) {
    const a = k * EGRESS_PLAN.step * DEG, c = Math.cos(a), s = Math.sin(a)
    const x = h.x * c - h.z * s, z = h.x * s + h.z * c
    // 【不准繞回目標】只有原航向可以朝著它（剛改出、還沒飛過去的時候）
    if (k !== 0 && (x * dx + z * dz) / away > 0.3) continue
    let cost = Math.abs(k) * EGRESS_PLAN.step * EGRESS_PLAN.turn + (k === 0 ? 0 : EGRESS_PLAN.keep)
    for (let t = 1; t <= EGRESS_PLAN.seconds; t++) {
      cost += danger.at(p.x + x * v * t, p.y + climb * t, p.z + z * v * t, t, null) * EGRESS_PLAN.danger
    }
    if (cost < best) { best = cost; bx = x; bz = z }
  }
  h.set(bx, 0, bz)
}

/** 這一趟現在就結束、轉入離場，並寫好這一步的離場指令 */
export function breakGroundStrafe(
  state: GroundStrafeState, self: Aircraft, out: Command, reattackScale: number,
): void {
  enterGroundEgress(state, self, reattackScale)
  commandGroundEgress(state, out)
}

function commandGroundEgress(state: GroundStrafeState, out: Command): void {
  const h = state.egressHeading
  const c = Math.cos(GROUND_STRAFE_EGRESS_CLIMB)
  out.aimWorld.set(h.x * c, Math.sin(GROUND_STRAFE_EGRESS_CLIMB), h.z * c)
  out.throttle = WEP_THROTTLE
  out.brake = 0
  out.firing = false
  out.trackTurn = false
}

/**
 * 地面掃射與掛彈戰鬥機攻艦共用的航次；未掛炸彈的攻艦保留原本近距離拉起。
 */
function groundStrafeCommand(
  state: GroundStrafeState,
  target: GroundTarget | Ship,
  self: Aircraft,
  aim: Vector3,
  tvx: number,
  tvy: number,
  tvz: number,
  replan: boolean,
  out: Command,
  fireAim: FireAim | undefined,
  land: LandField | null,
  baseScale: number,
  plan: GroundRunPlan | null = null,
): void {
  // 離場中每次決策都重算回頭距離，所以倍率在最前面套一次
  const reattackScale = plan === null ? baseScale : baseScale * GROUND_RUN.egressScale
  const los = S.v[1]!.copy(aim).sub(self.state.position)
  const horizontalRange = hypot2(los.x, los.z)
  const nose = S.v[2]!.copy(FWD).applyQuaternion(self.state.orientation)

  if (state.target !== target) {
    // 【離場中換目標不重置】離場要拉開到的是**下一趟要打的那一台**的回頭門檻。
    // 換了目標就回到進場的話，身後幾百公尺那一台會被直接回頭俯衝去打，
    // 轉回來時它已經在正下方
    if (state.phase === 'egress') {
      state.armed = false
      state.target = target
    } else {
      resetGroundStrafe(state)
      state.target = target
      // 【新的一趟從太近的地方開始，先拉開】目標不在機頭前方、又在回頭門檻以內
      // （被空戰打斷後回來、換到另一台）時，水平轉永遠把它轉不進前方 —— 它在
      // 轉彎圈裡面 —— 最後只剩近垂直俯衝。先離場，拉開到門檻再回頭
      const range = los.length()
      if (range > MIN_ERROR && horizontalRange < groundStrafeReattackRange(self, reattackScale)
        && nose.dot(los) < range * Math.cos(DEFAULT_STEER.turnFrontCone)) {
        enterGroundEgress(state, self, reattackScale)
      }
    }
  }

  if (state.phase === 'egress') {
    if (replan || !(state.reattackRange > 0)) {
      state.reattackRange = groundStrafeReattackRange(self, reattackScale)
    }
    // 【還在往下掉時不選】改出要先把機翼擺平拉起來，這時候帶坡度會撞地
    if (replan && self.state.velocity.y >= 0) {
      state.egressWait -= REPLAN_SECONDS
      if (state.egressWait <= 0) { chooseEgress(state, self, los.x, los.z); state.egressWait = EGRESS_PLAN.every }
    }
    if (horizontalRange < state.reattackRange) {
      commandGroundEgress(state, out)
      // 【改出要拉得夠乾脆】還在往下掉時用離場的緩爬升角，會慢到又輪到防墜接手
      if (plan !== null && self.state.velocity.y < 0) {
        const c = Math.cos(GROUND_RUN.pullPitch), h = state.egressHeading
        out.aimWorld.set(h.x * c, Math.sin(GROUND_RUN.pullPitch), h.z * c)
      }
      return
    }
    state.phase = 'approach'
    state.armed = false
    state.reattackRange = 0
  }

  const range = los.length()
  if (range < SHIP_BREAK_RANGE || range < MIN_ERROR) {
    enterGroundEgress(state, self, reattackScale)
    commandGroundEgress(state, out)
    return
  }

  // 目標在速度向量前方才有資格把本航次上膛；一開始背對近距離目標仍應回頭
  // 進場，而不是誤判為剛飛越。目標移動量一併算進閉合速度。
  const relVelocity = S.v[3]!.set(tvx, tvy, tvz).sub(self.state.velocity)
  const closing = -relVelocity.dot(los) / range
  const wasArmed = state.armed

  const lead = S.v[4]!
  const t = solveLead(los, relVelocity, self.spec.battery.sight.muzzleVelocity, lead)
  state.interceptTime = t
  const weaponReach = t !== NO_INTERCEPT && t <= PROJECTILE_LIFETIME
  if (weaponReach && closing > 0) state.armed = true

  // 曾進入射程後閉合速度翻成負值，就是實際飛過最近點。即使 Worker 為了
  // 地形提早把航線抬開、沒有鑽進 100 m，也要在此鎖住離場，不能下一格回瞄。
  if (wasArmed && closing <= 0) {
    enterGroundEgress(state, self, reattackScale)
    commandGroundEgress(state, out)
    return
  }

  // 【這一趟到此為止】自己先拉起來；防墜已經接手的話也不再壓回去 —— 兩邊輪流
  // 拉扯就是機頭上下點的那個動作。離場拉開之後重新取得高度再來
  if (plan !== null && state.armed && (plan.rescued || pullOutDue(plan, self))) {
    enterGroundEgress(state, self, reattackScale)
    commandGroundEgress(state, out)
    return
  }

  los.divideScalar(range)
  // 【瞄預瞄點，與空戰相同：有解就用，不看射程】彈丸帶著飛機自己的速度，而飛機
  // 的速度方向與機鼻差一個攻角、又在下滑 —— 機鼻對著目標本身的話，彈道落在目標
  // 前面的地上，靜止的目標也打不中；移動中的再加上它自己的提前量。無解才瞄目標
  out.aimWorld.copy(t !== NO_INTERCEPT ? lead : los)
  // 【油門與減速板與空戰相同】遠高於角落速度才開減速板（`steerCommand` 的同一條）。
  // 俯衝進場一路加速的話，改出要的高度跟著變大，更早被防墜拉起
  const cornerRatio = self.state.velocity.length() / manoeuvreSpeed(self.spec, self.state.position.y)
  out.throttle = WEP_THROTTLE
  out.brake = cornerRatio > DEFAULT_STEER.brakeCornerRatio
    ? Math.min(1, cornerRatio - DEFAULT_STEER.brakeCornerRatio)
    : 0
  if (plan !== null && state.armed && self.state.velocity.y < 0 && cornerRatio > GROUND_RUN.easeRatio) {
    out.throttle = GROUND_RUN.easeThrottle
  }
  // 【回頭進場不壓機鼻】與空戰同一條規則（`holdTurnLevel`）：目標還在機頭
  // 75° 以外就水平轉，轉到前方才往下。瞄準直接指著地上的目標的話，回頭會變成
  // 滾過 90° 的螺旋俯衝，γ −35° 左右被防墜硬拉起。
  //
  // 【對地沒有高度例外】空戰「低我 1.5 個迴旋半徑以上准俯衝迴轉」的門檻在低空
  // 只有約 210 m，離場爬到的高度一定超過它 —— 留著這條規則就等於沒有。
  // 半徑給 Infinity 讓那一條永遠不成立
  const aspect = Math.acos(Math.max(-1, Math.min(1, nose.dot(los))))
  holdTurnLevel(
    out.aimWorld, aspect, self.state.position.y - aim.y, Infinity,
    self.state.velocity, DEFAULT_STEER,
  )
  // 【跟瞄與空戰相同】瞄準貼著預瞄點時，指揮儀把改平改到那個轉彎要的坡度
  out.trackTurn = t !== NO_INTERCEPT && out.aimWorld.angleTo(lead) <= TRACK_TURN_CONE
  // 【不夠高就先別壓下去】朝目標平飛或爬升，等目標落到機頭下方夠低再整個對準。
  // 轉彎中（目標還在側後方）由上面那條水平轉的規則管
  if (plan !== null && aspect <= DEFAULT_STEER.turnFrontCone && holdForHeight(
    plan, self, los.x * range, los.y * range, los.z * range, out.aimWorld,
  )) {
    out.trackTurn = false
    out.brake = 0
  }

  // ── 開火：與空戰的 `shouldFire` 同一組條件 ──────────────────
  //
  // 一、彈丸飛得到攔截點。二、最近距離由上面的 `SHIP_BREAK_RANGE` 擋（它比
  // `DEFAULT_FIRE.minRange` 遠，到那裡已經離場）。三、視線角速度。四、機鼻對著
  // 預瞄方向。五、預瞄射線沒有被地形擋住
  if (fireAim !== undefined) fireAim.error = SHIP_FIRE_CONE
  if (!weaponReach) {
    out.firing = false
    return
  }
  const radial = relVelocity.dot(los)
  const tangentialSq = relVelocity.lengthSq() - radial * radial
  if (tangentialSq > 0 && Math.sqrt(tangentialSq) / range > DEFAULT_FIRE.maxLosRate) {
    out.firing = false
    return
  }
  out.firing = fireWithinCone(nose.dot(lead), fireAim)
  if (out.firing && land !== null) {
    // 預瞄點 = 目標現在的位置 + 相對速度 × 攔截時間（與 `buildEngageBasis` 相同）
    const p = self.state.position
    out.firing = !losBlocked(
      p.x, p.y, p.z,
      p.x + los.x * range + relVelocity.x * t,
      p.y + los.y * range + relVelocity.y * t,
      p.z + los.z * range + relVelocity.z * t,
      land,
    )
  }
}

/**
 * 掃射的核心：遠了就飛過去、對準了就開火、太近就拉起來。
 *
 * @param aim 瞄點，世界座標。**不可以是 `S.v[1]`…`S.v[4]`** —— 那幾格在這裡改寫
 * @param tvx 目標速度，m/s
 */
function strafeCommand(
  self: Aircraft, aim: Vector3, tvx: number, tvy: number, tvz: number, out: Command,
  fireAim?: FireAim,
): void {
  const los = S.v[1]!.copy(aim).sub(self.state.position)
  const range = los.length()

  out.throttle = WEP_THROTTLE
  out.brake = 0

  // ── 脫離 ──────────────────────────────────────────────
  //
  // 【往上，而且保留現在的水平方向】單純「機首朝上」會讓飛機在船正上方
  // 拉成一個垂直圓、然後再掉回來。保留水平分量才是掠過去。
  if (range < SHIP_BREAK_RANGE || range < MIN_ERROR) {
    const fwd = S.v[2]!.copy(FWD).applyQuaternion(self.state.orientation)
    fwd.y = 0
    if (fwd.lengthSq() < MIN_ERROR) fwd.set(0, 0, -1)
    else fwd.normalize()
    // 30° 爬升 —— 夠拉開，又不會把速度全部換成高度
    out.aimWorld.set(fwd.x * 0.866, 0.5, fwd.z * 0.866).normalize()
    out.firing = false
    return
  }

  los.divideScalar(range)
  out.aimWorld.copy(los)

  // ── 開火 ──────────────────────────────────────────────
  //
  // 【射程判準是彈丸飛不飛得到】與空戰的 `shouldFire` 同一條規則：解得出
  // 攔截點，而且彈丸活得夠久飛到那裡。寫死一個距離的話，槍口初速不同的
  // 機種共用同一個射程，而那個數字只對訂它的那一台成立。
  //
  // 【目標的速度要進去】船 8 m/s 在一秒的彈道上是 8 m，比船寬小，但攔截解
  // 本來就吃得下它 —— 少給一個已經有的量沒有好處。地面目標給 0
  const sv = S.v[3]!.set(tvx, tvy, tvz).sub(self.state.velocity)
  // 【借用 los 那一格】它已經寫進 `out.aimWorld`，之後不再用到
  const rel = S.v[1]!.copy(aim).sub(self.state.position)
  const lead = S.v[4]!
  const t = solveLead(rel, sv, self.spec.battery.sight.muzzleVelocity, lead)
  if (t === NO_INTERCEPT || t > PROJECTILE_LIFETIME) {
    out.firing = false
    return
  }

  // 【用機首而不是瞄準線】`aimWorld` 是**想要**的方向，機首是**現在**的
  // 方向。用前者的話飛機在掉頭途中就會開火，子彈往天空飛。
  const nose = S.v[2]!.copy(FWD).applyQuaternion(self.state.orientation)
  out.firing = fireWithinCone(nose.dot(lead), fireAim)
}
