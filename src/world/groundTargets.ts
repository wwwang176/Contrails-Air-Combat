import { Euler, Quaternion, Vector3 } from 'three'
import { GROUND_GUN_MOUNTS } from '../specs/groundGunMounts'
import type { GunMount } from '../weapons/gunMount'
import { boundingRadius, type Box } from './hit'
import { GROUND_UNITS, type GroundUnit, type GroundUnitId } from '../specs/ground'
import type { StrikeTarget } from './strikeTarget'
import { resetGroundBattery } from './shipGuns'
import type { ShipGun } from './ships'
import type { GroundMotion } from './groundMotion'
import type { Team } from './team'
import type { TakeoffRoll } from '../control/takeoffRoll'
import type { AircraftSpec } from '../specs/types'
import { pushImpact, type ImpactEvents } from './events'

/**
 * # 場上的地面目標
 *
 * 戰車、卡車、砲位、火車、油廠的構件。**與船同一個性質，不是 `Combatant`**：
 * 沒有飛行模型、沒有控制器、不進記分板、不上 HUD 的接觸列表。它們也不動、
 * 不開火 —— 砲位是靶，陸上砲位的瞄準與發射沒有接（`shipGuns.ts` 綁在
 * `Ship` 上）。
 *
 * 它同時是 AI 轟炸機的打擊目標（`StrikeTarget`）：靜止、`hull` 就是命中盒、
 * 落點求解的平面是頂。
 *
 * ## 座標系
 *
 * 本體座標與 `render/geometry/ground` 一致：X 橫向、**Y 上**、**−Z 車頭**，
 * 原點在底面 × 中線。世界座標的 `position.y` 是**地面高度**，由
 * `settleGroundTargets` 在地形接上之後填 —— 擺放時 `World.groundAt` 還是
 * 預設的 0，先擺再落地。
 */

/**
 * 血量。**起始值，由試飛裁定。**
 *
 * 【尺是 20 mm 一發 5 傷害、炸彈爆心 `BOMB_BLAST_DAMAGE`（9,000）】卡車幾十發
 * 機砲就該燒起來；砲位介於兩者之間 —— 掃射得掉，但要一整條彈道。戰車的
 * 「要炸彈才炸得掉」不是靠血量，是靠 `GROUND_ARMOUR` 的口徑門檻。
 *
 * 【油廠的構件用「幾枚炸彈」訂】一枚 9,000、30 m 線性衰減，直擊算滿：塔、
 * 煙囪、油槽一枚，鍋爐房、氣櫃、冷卻塔兩枚。機槍打得到但 5 對 8,000 是
 * 實質免疫。
 */
export const GROUND_HP: Readonly<Record<GroundUnitId, number>> = {
  tank: 1_200,
  tankDug: 1_200,
  truck: 120,
  deTruck: 120,
  // 【SC 500 一發就毀】與輕型砲位同一個量級；露天砲座，機槍也打得掉
  atGun: 160,
  panzer4: 1_200,
  tiger: 1_500,
  // 一個班：近失彈就倒，機槍也掃得掉
  infantry: 60,
  // 砲組：近失彈就倒，機槍也掃得掉
  mortar: 60,
  flakHeavy: 400,
  flakLight: 160,
  // 美軍三台與上面對應的那三種同一個量級：戰車靠裝甲、卡車與防空車掃射得掉
  usTank: 1_200,
  usTruck: 120,
  usFlakTrack: 160,
  // 與 Flak 18 同一個量級的露天砲座
  usFlakHeavy: 400,
  locomotive: 800,
  tender: 300,
  boxcar: 200,
  flatcar: 200,
  hydroTower: 8_000,
  chimney: 8_000,
  boilerHouse: 16_000,
  oilTank: 6_000,
  gasHolder: 14_000,
  coolingTower: 14_000,
  // 【停放的 B-17 一枚炸毀】9,300 的彈 30 m 線性衰減，落在 20 m 內就掉到 0
  parkedB17: 3_000,
  fuelDump: 6_000,
  bombDump: 6_000,
  // 一條彈道打得掉
  searchlight: 200,
  // 【停放的 P-51 掃射得掉】與輕型砲位同一個量級：一次通場的機砲就夠
  parkedP51: 250,
}

/**
 * 裝甲，mm。**與 `ShipClass.armour` 同一條規則**（`weapons/armour.ts`）：口徑
 * 小於它的子彈只扣底線 1 點。
 *
 * 【戰車擋得住機砲】T-34 的車體裝甲 45 mm 傾斜、雪曼 51 mm，機槍與 20 mm 機砲
 * 都打不穿，30 mm 也打不穿 —— 所以戰車只有炸彈炸得掉，而不是靠一個很大的血量
 * 硬撐。卡車、露天砲座、火車、廠房都是 0：掃射就該打得爛（廠房是血量擋著）；
 * 半履帶車的 6 mm 比最小的機槍口徑還薄，一樣打得爛。
 */
export const GROUND_ARMOUR: Readonly<Record<GroundUnitId, number>> = {
  tank: 45,
  tankDug: 45,
  truck: 0,
  deTruck: 0,
  // 防盾只擋破片，擋不住任何一種機槍
  atGun: 0,
  // IV 號 H 型車體前方 80 mm、虎式 100 mm
  panzer4: 80,
  tiger: 100,
  infantry: 0,
  mortar: 0,
  flakHeavy: 0,
  flakLight: 0,
  // 雪曼車體前方 51 mm —— 與 T-34 一樣只有炸彈炸得掉
  usTank: 51,
  usTruck: 0,
  // 半履帶車的 6 mm 裝甲鋼板：擋不住任何一種機槍，只是照實填
  usFlakTrack: 6,
  usFlakHeavy: 0,
  locomotive: 0,
  tender: 0,
  boxcar: 0,
  flatcar: 0,
  hydroTower: 0,
  chimney: 0,
  boilerHouse: 0,
  oilTank: 0,
  gasHolder: 0,
  coolingTower: 0,
  parkedB17: 0,
  fuelDump: 0,
  bombDump: 0,
  searchlight: 0,
  parkedP51: 0,
}

/**
 * 攻擊機挑目標時的價值，**沒列的就用血量**。
 *
 * 【停放的 B-17 是關卡的目標本身】它的血量比油桶堆低，照血量挑的話 AI 會
 * 先去炸油桶堆、砲位 —— 而卡片寫的是「炸毀停放的 B-17」。給它比其他任何
 * 地面單位都高的價值，同價值再比距離。
 */
export const GROUND_VALUE: Readonly<Partial<Record<GroundUnitId, number>>> = {
  parkedB17: 20_000,
  // 同一個理由：德 M3 的目標就是它，血量卻比油桶堆低
  parkedP51: 20_000,
  // 【德 M4 的先後】反坦克砲（第一段）> 反擊的 T-34（第二段）> 第一線的 T-34。
  // 價值是固定的，所以第二段之前 AI 就會先去炸反坦克砲
  atGun: 5_000,
  tank: 2_000,
  tankDug: 600,
  // 步兵與迫擊砲不是任務目標，AI 不拿炸彈去追他們
  infantry: 10,
  mortar: 10,
}

export interface GroundTarget extends StrikeTarget {
  readonly kind: 'ground'
  readonly index: number
  readonly team: Team
  readonly unit: GroundUnit
  /** 裝甲，mm。見 `GROUND_ARMOUR`。 */
  readonly armour: number
  /** 世界座標，底面中心。`y` 是地面高度。沿路線移動的車每一步重寫 */
  readonly position: Vector3
  /**
   * 航向；車輛與人另外隨地面俯仰、側傾（`groundPose`）。命中盒、
   * 砲塔的瞄準與槍口都照這一份轉
   */
  readonly orientation: Quaternion
  readonly heading: number
  /** 開局位置。`resetGroundTarget` 抄回去。 */
  readonly spawn: Vector3
  /** 開局姿態，含坡度。`settleGroundTargets` 填、`resetGroundTarget` 抄回去 */
  readonly spawnOrientation: Quaternion
  /**
   * 包圍球半徑，m。**是上界** —— 命中盒最遠的角。算小了不會報錯，子彈只在
   * 特定角度穿過去（與 `hit.ts` 的 `boundingRadius` 同一條規則）。
   */
  readonly radius: number
  /** 就是 `unit.hull`。打擊目標視圖讀這一格 */
  readonly hull: readonly Box[]
  /**
   * 沿車頭（−Z）的速率，m/s。**靜止的目標恆為 0**；沿路線移動的車由
   * `world/groundMotion.ts` 每一步寫入。AI 的提前量讀它（與船同一條路）。
   */
  speed: number
  /** 沿路線移動的設定。**null = 不動**（停放的飛機、砲位、廠房） */
  readonly motion: GroundMotion | null
  /**
   * 出發時刻，世界秒。開局抄 `motion.departAt`；事件啟動的縱隊開局是 `Infinity`，
   * 由 `depart` 節拍寫成觸發那一刻（`battle/setup.ts`）。不動的目標恆為 `Infinity`
   */
  departAt: number
  /** 開局藏著：出發之前不在場上（見 `dormant`）。德 M4 的蘇軍反擊縱隊 */
  readonly hidden: boolean
  /**
   * 還沒出現。**`alive` 同時為 false**：不擋子彈、不是目標、畫面上不畫、不算摧毀。
   * 到了 `departAt` 由 `stepGroundMotion` 變回活的
   */
  dormant: boolean
  /** 照劇本在這一秒被打掉，世界秒。`Infinity` = 沒有劇本 */
  killAt: number
  /**
   * 是劇本打掉的。**不算摧毀**（`destroyedInPool`）—— 那是地面戰的戲，不是玩家的戰果
   */
  scripted: boolean
  /**
   * 走完路線退場了。**`alive` 同時為 false**：不擋子彈、不是目標、畫面上不畫。
   * **不算摧毀** —— 它是開到了，不是被打掉（`battle/objectiveQueries.ts` 的 `destroyedInPool`）。
   */
  arrived: boolean
  /** 落點求解的平面：地面高度加命中盒的頂，世界高度 */
  readonly impactY: number
  /** 選目標用：血量上限，或 `GROUND_VALUE` 另外給的值 */
  readonly value: number
  hp: number
  /**
   * 還在嗎。**血量歸零就是 false**：不再擋子彈、不再是目標。旗標而不是從
   * 陣列移除 —— `index` 是事件裡指認它的鍵。
   */
  alive: boolean
  /**
   * 起飛離場了（`battle/setup.ts` 的 `departParked`）。**`alive` 同時為 false**：
   * 不擋子彈、不是目標、畫面上不畫。它仍然在炸毀的池裡 —— 算不算摧毀看
   * `departedAs` 那一架。
   */
  departed: boolean
  /**
   * 從這一格起飛的那一架，`World.combatants` 的索引。沒有離場時是 −1。
   *
   * 【同一架飛機只算一次】離場之後停機墊這一格不再被打到，它的摧毀與否就是
   * 那一架還活不活著 —— 滑行、滾行、升空後被打掉都算。
   */
  departedAs: number
  /**
   * 滑行中的起飛腳本（`control/takeoffRoll.ts`）。**null = 停著或已離場。**
   *
   * 【在地上就是地面目標】滑行、排隊、滾行都由這一格推進（`World.step`），
   * 離地那一刻才交給 `departedAs` 那一席 —— 地上的飛機不進空中那一池，AI 的
   * 索敵、威脅與 HUD 的空中接觸點都看不到它。
   */
  taxi: TakeoffRoll | null
  /** 滑行腳本正在跑道加速段；地面姿態維持尾輪機抬頭。 */
  rolling: boolean
  /**
   * 這一台是一架飛機：血量、部位與防護力照飛機算（`World.resolveHits`）。
   * **null = 一般地面物件**。由建場填（`battle/setup.ts`），與上場的那一席是同一份
   * 規格（含手感）。
   */
  airframe: AircraftSpec | null
  /**
   * 這一台身上的防空砲。**空陣列 = 不還手** —— 戰車、卡車、火車、廠房都是
   * 空的；只有重高砲位由 `createGroundBattery()` 掛上一門。
   *
   * 掛上之後它就滿足 `GunPlatform`，跟一艘船一樣走 `stepGunPlatform`。
   */
  guns: ShipGun[]
  readonly projectileMount?: GunMount | undefined
  /** 射速時鐘，一門砲一格。`GunPlatform` 的約定 */
  readonly gunCooldowns: Float32Array
}

const UP = /* @__PURE__ */ new Vector3(0, 1, 0)
const byId = new Map<GroundUnitId, GroundUnit>(GROUND_UNITS.map((u) => [u.id, u]))

export function groundUnitOf(id: GroundUnitId): GroundUnit {
  const u = byId.get(id)
  if (u === undefined) throw new Error(`登記表裡沒有地面單位 ${id}`)
  return u
}

/** 命中盒的頂，本體座標 */
export function groundTopOf(unit: GroundUnit): number {
  let top = 0
  for (const b of unit.hull) {
    const t = b.center.y + b.half.y
    if (t > top) top = t
  }
  return top
}

export function createGroundTarget(
  index: number, id: GroundUnitId, team: Team,
  x: number, z: number, heading: number, motion: GroundMotion | null = null, hidden = false,
): GroundTarget {
  const unit = groundUnitOf(id)
  const position = new Vector3(x, 0, z)
  const top = groundTopOf(unit)
  return {
    kind: 'ground',
    index,
    team,
    unit,
    armour: GROUND_ARMOUR[id],
    position,
    orientation: new Quaternion().setFromAxisAngle(UP, heading),
    heading,
    spawn: new Vector3(x, 0, z),
    spawnOrientation: new Quaternion().setFromAxisAngle(UP, heading),
    radius: boundingRadius(unit.hull),
    hull: unit.hull,
    speed: 0,
    motion,
    departAt: motion?.departAt ?? Infinity,
    hidden,
    dormant: hidden,
    killAt: Infinity,
    scripted: false,
    arrived: false,
    // 【getter 而不是常數】`position.y` 由 `settleGroundTargets` 之後才填
    get impactY() { return position.y + top },
    value: GROUND_VALUE[id] ?? GROUND_HP[id],
    hp: GROUND_HP[id],
    alive: !hidden,
    departed: false,
    departedAs: -1,
    taxi: null,
    rolling: false,
    airframe: null,
    // 【預設不還手】掛砲是呼叫端的決定（`battle/setup.ts`）—— 同一個
    // `flakHeavy` 在別的關卡可以只是佈景
    guns: [],
    projectileMount: GROUND_GUN_MOUNTS[id],
    gunCooldowns: new Float32Array(1),
  }
}

/**
 * 把每一台放到地面上。**地形接上之後呼叫一次** —— `createBattle` 跑的時候
 * `World.groundAt` 還是預設的 0，擺在那個高度的戰車在山坡上會浮空或陷地，
 * 而且不報錯。`spawn` 一起填，重開一場才不會又回到 0。
 */
export function settleGroundTargets(
  targets: readonly GroundTarget[],
  groundAt: (x: number, z: number) => number,
): void {
  for (const t of targets) {
    const y = groundAt(t.position.x, t.position.z)
    t.position.y = y
    t.spawn.y = y
    groundPose(t, t.position.x, t.position.z, t.heading, groundAt)
    t.spawnOrientation.copy(t.orientation)
  }
}

/**
 * 量坡度的半跨距，m：在車身中心的前後、左右各這麼遠取地面高度。
 *
 * 【越過折線不跳】地形是三角面，兩面之間的坡度是一步跳過去的。取 12 m 內的平均坡度，
 * 車身就隨著車開過這 12 m 由這一面的坡度線性過渡到下一面。跨距比車身短的話，
 * 折線兩側的取樣點各在一面上，過折線時是一頓
 */
export const TILT_REACH = 6

const EULER = /* @__PURE__ */ new Euler(0, 0, 0, 'YXZ')

/**
 * 依地面把 `t.orientation` 寫成航向 × 俯仰 × 側傾。**只有車輛**（`unit.vehicle`）
 * 與人（`unit.personnel`）會傾斜 —— 趴著的一個班寬 6 m、高 0.3 m，不跟著坡就有一半埋在土裡。
 * 砲位、建物、停放的飛機維持直立，只寫航向。
 *
 * 熱路徑（每一步每一台移動的車）：不配置。
 */
export function groundPose(
  t: GroundTarget, x: number, z: number, heading: number,
  groundAt: (x: number, z: number) => number,
): void {
  if (t.unit.vehicle !== true && t.unit.personnel !== true) {
    t.orientation.setFromAxisAngle(UP, heading)
    return
  }
  // 車頭（−Z）轉了 heading 之後朝 (−s, 0, −c)；右手（+X）朝 (c, 0, −s)
  const s = Math.sin(heading)
  const c = Math.cos(heading)
  const r = TILT_REACH
  const front = groundAt(x - s * r, z - c * r)
  const back = groundAt(x + s * r, z + c * r)
  const right = groundAt(x + c * r, z - s * r)
  const left = groundAt(x - c * r, z + s * r)
  // 繞 X 正轉是抬頭、繞 Z 正轉是右側抬高
  EULER.set(Math.atan2(front - back, 2 * r), heading, Math.atan2(right - left, 2 * r))
  t.orientation.setFromEuler(EULER)
}

/** 回到開局狀態。沒有波次的關重開不重建 World —— 與 `resetShip` 同一個理由。 */
export function resetGroundTarget(t: GroundTarget): void {
  t.position.copy(t.spawn)
  // 【飛機的血量是飛機的】讀 `GROUND_HP` 的話重開一場停著的 P-51 就回到 250
  t.hp = t.airframe?.hp ?? GROUND_HP[t.unit.id]
  t.alive = !t.hidden
  t.dormant = t.hidden
  t.departAt = t.motion?.departAt ?? Infinity
  t.scripted = false
  t.departed = false
  t.departedAs = -1
  t.arrived = false
  t.speed = 0
  t.taxi = null
  t.rolling = false
  // 【姿態也要回開局】移動的車整場都在改 orientation；靜止的目標抄回去不變
  t.orientation.copy(t.spawnOrientation)
  // 【砲也要回開局】留著上一場的目標與射速時鐘，重開之後第一步就會對著
  // 一個已經不存在的索引開火
  if (t.guns.length > 0) resetGroundBattery(t)
}

/**
 * 照劇本擊毀：到了 `killAt` 就走擊毀流程，推一筆擊毀事件（兇手 −1，戰報不通報）。
 * 標成 `scripted`，不算進摧毀數。
 *
 * 【開場殘骸不爆】`killAt === 0` 的那一筆 nz = 1：畫面那一層照「炸彈已經爆過」處理，
 * 只點火、不放爆炸與震動 —— 開場那一刻不該有一排爆炸。
 *
 * 熱路徑：一次比較，不配置。
 */
export function stepScriptedKill(t: GroundTarget, time: number, events: ImpactEvents): void {
  if (!t.alive || time < t.killAt) return
  t.hp = 0
  t.alive = false
  t.scripted = true
  pushImpact(events, t.position.x, t.position.y, t.position.z, t.index, -1, t.killAt === 0 ? 1 : 0)
}
