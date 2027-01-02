import { hypot2 } from '../core/math'
import { AdditiveBlending, NormalBlending, Vector3, type Color, type Object3D, type Texture } from 'three'
import type { GroundUnitId } from '../specs/ground'
import type { GroundTarget } from '../world/groundTargets'
import type { MissionTheater } from '../battle/missions/types'
import { createParticles } from './particles'
import { createDust } from './blast'
import { createVehicleDustEmission } from './groundVehicleDust'
export { TRACK_DUST_EVERY } from './groundVehicleDust'
import { createTracers } from './tracers'
import { createGroundShellPool } from './groundShellPool'
import { FIRE_SECONDS } from './shipFires'
import { solveArc, type ArcShot } from './arc'
import { createArcTrails } from './arcTrails'
import { hash01 } from '../core/hash'
import { burstTimesBetween, shotTimesBetween } from './groundBattleSchedule'
import { groundCannonScale, muzzleKindOf, type MuzzleKind } from './muzzleBlast'

/** 久燒的煙在這裡再冒一次，每 `BURN_EVERY` 秒叫一次。`age` 是這一處已經燒了幾秒 */
export type LongBurnFn = (x: number, y: number, z: number, age: number) => void

export interface GroundCannonEffects {
  muzzle(index: number, position: Vector3, direction: Vector3): boolean
  fire(x: number, y: number, z: number, dx: number, dy: number, dz: number, scale: number, kind: MuzzleKind): void
}

export { burstTimesBetween, shotTimesBetween, SHOT_JITTER } from './groundBattleSchedule'

/**
 * # 地面戰的戲
 *
 * 德 M4 的下面一直在打：坦克與反坦克砲互射、步兵開槍、砲兵的彈著揚起塵土、
 * 農舍的煙柱整場不熄、殘骸燒到熄、移動的坦克拖著塵土。**純畫面，不進模擬** —— 誰打中誰
 * 不改任何單位的血量（照劇本被打掉的那幾台由模擬自己處理，`GroundEntry.killAt`）。
 * 每一發（坦克、反坦克砲、步兵、迫擊砲）另外通報一次砲口的位置（`fired`），聲音由呼叫端放。
 *
 * ```
 *   坦克／反坦克砲一發   砲口槍焰＋一小團煙 → 機槍的曳光彈代表砲彈 → 彈著：火花或塵土
 *   步兵一串連發         沒有槍焰 → 一發一發細一半的曳光彈 → 彈著：一小團塵土；打完停一陣再打下一串
 * ```
 *
 * 【射擊時刻是時間的純函數】`shotTimesBetween`：第 i 台的第 k 發落在
 * `phase(i) + k × period` 附近、抖動 ±`SHOT_JITTER` 個週期。每一幀算 (上一幀, 這一幀]
 * 之間的發數 —— 不吃幀率，切成幾幀算都一樣。步兵用 `burstTimesBetween`：同一個起點，
 * 之後連發 `INFANTRY_BURST_SECONDS` 秒。
 *
 * 【挑目標在開火那一刻做】範圍內最近的存活敵方。不是每幀掃，所以開銷跟著發數走。
 *
 * 渲染幀率呼叫，不在物理步裡。熱路徑不配置。
 */

/**
 * 射擊時刻在格點附近的抖動幅度，週期的比例。相鄰兩發的間隔落在
 * (1 ± 2 × 這個值) 倍的週期，0.15 → 0.7～1.3 倍。< 0.5 才保證遞增
 */
/** 步兵的射程上限，m。步槍與機槍打不到一公里半外的坦克 */
const INFANTRY_RANGE = 600

/**
 * 步兵連發：一串 `INFANTRY_BURST_SECONDS` 秒、每秒 `INFANTRY_ROUNDS_PER_SECOND` 發，然後停到下一串。
 * 與轟炸機砲塔的機槍同一個節奏。**起始值，由試玩裁定。**
 *
 * 【週期要容得下連發加兩側抖動】串的起點在格點上抖動 ±`SHOT_JITTER` 個週期；
 * `INFANTRY_BURST_SECONDS + 2 × SHOT_JITTER × INFANTRY_BURST_PERIOD` 不小於週期的話，兩串會疊在一起，
 * 發射時間不再遞增。
 */
export const INFANTRY_BURST_PERIOD = 7
export const INFANTRY_BURST_SECONDS = 1.5
export const INFANTRY_ROUNDS_PER_SECOND = 10

/** 曳光彈的飛行速度，m/s。比真的砲彈慢，從空中才看得到它在飛 */
const SHELL_SPEED = 450
const BULLET_SPEED = 600

/** 打中的機率。打偏的落在目標旁 `MISS_NEAR`～`MISS_FAR` 公尺 */
const HIT_CHANCE = 0.3
const MISS_NEAR = 8
const MISS_FAR = 25

/** 長燒的煙每隔幾秒補一朵火 */
export const BURN_EVERY = 0.3
/** 卡片上的煙柱開場時已經燒了多久，s：一開場就是長成的，不從地面長起來 */
const SMOKE_AGE = 60
/** 殘骸在地面火燒完之前幾秒就開始報：晚了的話柱子先熄掉，同一處會再開一根疊上去 */
const HANDOVER = 1

/**
 * 殘骸冒煙的單位：只有坦克。砲位、步兵、卡車也冒的話火點多到幾十處，
 * 而地面火的池子是照一次轟炸的量訂的
 */
export const BURNS: ReadonlySet<GroundUnitId> = new Set<GroundUnitId>(['panzer4', 'tiger', 'tank', 'tankDug'])

/** 開場就燒著的殘骸：煙整段由地面戰冒，不另外點地面火 */
export function burnsFromStart(t: Pick<GroundTarget, 'killAt' | 'unit'>): boolean {
  return t.killAt === 0 && BURNS.has(t.unit.id)
}

/**
 * 殘骸在地面火（`FIRE_SECONDS`）之後再冒煙多久，s。到了就不再補煙，已經噴出去的煙自己散盡：
 * 一輛燒毀的戰車悶燒幾分鐘就熄，不是整場一直冒；整場的煙柱數也有上限。**起始值，由試飛裁定。**
 */
export const WRECK_SMOKE_SECONDS = 150

/**
 * 迫擊砲：高拋物線的間接射擊，**起始值，由試飛裁定**。
 *
 * 【仰角 60°】迫擊砲只能高角度發射（45°～85°）。彈道由距離反解（`arc.ts`），所以 1 km 外的
 * 目標飛約 19 秒、最高 430 m。
 */
export const MORTAR_ELEVATION = (60 * Math.PI) / 180
/** 射程的下界與上界，m。太近打不出弧線，太遠超出戰場 */
export const MORTAR_RANGE_MIN = 150
export const MORTAR_RANGE_MAX = 2600
/**
 * 【一輪一輪地打】每 `MORTAR_VOLLEY_PERIOD` 秒打一輪：連打 `MORTAR_VOLLEY_ROUNDS` 發、每發相隔
 * `MORTAR_ROUND_GAP` 秒，**同一輪打同一個目標**，落點在它周圍散開。平均每門每 12 秒一發。
 *
 * 【週期要容得下一輪加兩側抖動】一輪的起點在格點上抖動 ±`SHOT_JITTER` 個週期；
 * `(發數 − 1) × 間隔 + 2 × SHOT_JITTER × 週期` 不小於週期的話兩輪會疊在一起，發射時間不再遞增
 */
export const MORTAR_VOLLEY_PERIOD = 36
export const MORTAR_VOLLEY_ROUNDS = 3
export const MORTAR_ROUND_GAP = 2.5
/**
 * 開場補上多久之前發出的彈，s。要大於最遠一發的飛行時間（`MORTAR_RANGE_MAX` 約 30 秒），
 * 否則遠處的目標在開場時天上少了幾發
 */
export const MORTAR_OPENING = 32
/** 落點在目標周圍散佈的半徑，m。純畫面，不改任何單位的血量 */
export const MORTAR_SCATTER = 35
/** 砲口在模型裡的位置，m */
const MORTAR_MUZZLE = /* @__PURE__ */ new Vector3(0, 1.1, -0.26)
/** 步兵班五支步槍的槍口在模型裡的位置，m。與模型對不上的話槍火會浮在人的旁邊 */
export const RIFLE_MUZZLES: readonly Vector3[] = /* @__PURE__ */ [
  new Vector3(-2.93, 0.27, -1.26), new Vector3(3.16, 0.27, -1.39), new Vector3(-1.14, 0.27, -2.1),
  new Vector3(1.6, 0.27, -2.26), new Vector3(0.27, 0.27, -0.76),
]
const MUZZLE = /* @__PURE__ */ new Vector3()

/** 打間接射擊的單位 */
const ARC_SHOOTERS: ReadonlySet<GroundUnitId> = new Set<GroundUnitId>(['mortar'])

/** 戲裡同時在飛的曳光彈上限 */
const SHELL_CAPACITY = 256
const BULLET_CAPACITY = 256

/** 一幀最多處理幾發（一台）。長幀之後補發的上限 */
const MAX_SHOTS_PER_FRAME = 8

/** 劇本打掉的那一台，在 `killAt` 前幾秒內開始找人補最後一發，s。要大於砲彈最長的飛行時間（射程 ÷ 砲彈速度） */
const KILL_SHOT_LEAD = 6

/** 砲塔的瞄準目標多久檢查一次還有沒有效，s */
const AIM_CHECK_EVERY = 1

const TWO_PI = Math.PI * 2

/**
 * (t0, t1] 之間第 `i` 台的射擊時刻，依序寫進 `out`，回傳幾發。
 *
 * 第 k 發 = `phase + k × period + (2h − 1) × SHOT_JITTER × period`，h 是 (i, k) 的雜湊。
 * 抖動小於半個週期，所以序列遞增，區間的左開右閉保證跨幀不重複也不漏。
 *
 * @param kMin 最小的發序，預設 0（開場之後才有）。傳負數或 −Infinity 可以取開場之前的發
 *   （迫擊砲開場時天上已經在飛的那幾發）
 */
/**
 * 連發的射擊時刻：第 `i` 個射手每 `period` 秒打一串，一串 `burstSeconds` 秒、每秒 `roundsPerSecond` 發，
 * 回傳 (`t0`, `t1`] 內的發數並寫進 `out`（滿了就停）。
 *
 * 【與 `shotTimesBetween` 同一個道理】串的起點是 `phase(i) + k × period` 加抖動，時間的純函數 ——
 * 不吃幀率，切成幾幀算都一樣。串內的每一發是固定間距。
 */
/** 能開火、能被瞄的：存活、已經出現 */
function inPlay(t: GroundTarget): boolean {
  return t.alive && !t.dormant
}

/**
 * 第 `s` 台的射程內最近的存活敵方，回傳索引；沒有就 −1。
 *
 * @param isTarget 只挑這些單位（省略 = 全部）。戲只在戰鬥單位之間打，不打卡車
 */
export function nearestEnemy(
  targets: readonly GroundTarget[], s: number, range: number,
  isTarget?: (id: GroundUnitId) => boolean,
): number {
  const me = targets[s]!
  let best = -1
  let bestD2 = range * range
  for (let j = 0; j < targets.length; j++) {
    const t = targets[j]!
    if (t.team === me.team || !inPlay(t)) continue
    if (isTarget !== undefined && !isTarget(t.unit.id)) continue
    const dx = t.position.x - me.position.x
    const dz = t.position.z - me.position.z
    const d2 = dx * dx + dz * dz
    if (d2 < bestD2) {
      bestD2 = d2
      best = j
    }
  }
  return best
}

export interface GroundBattle {
  /** 加進場景的物件 */
  readonly objects: readonly Object3D[]
  /** 開場到現在打了幾發（坦克與步兵合計）。量測用 */
  readonly shots: number
  /** 其中瞄準點就是目標、會爆出火光的（命中）有幾發。量測用 */
  readonly hitShots: number
  /** 迫擊砲開場到現在發了幾發（高拋物線，不計入 `shots`），與其中已經落地的。量測用 */
  readonly arcShots: number
  readonly arcLanded: number
  /** 最近一發落在哪裡（還沒落過就是原點）。量測用：驗收要把鏡頭擺到落點旁 */
  readonly arcLastLanding: Readonly<{ x: number; y: number; z: number }>
  /**
   * @param time 世界秒數（`world.time`），排程吃它
   * @param frameDt 這一幀世界前進了多少秒，粒子與曳光吃它
   */
  update(
    targets: readonly GroundTarget[], time: number, frameDt: number,
    groundAt: (x: number, z: number) => number,
  ): void
  /** 重開一場：清掉在飛的與在飄的 */
  reset(): void
  /**
   * 第 `s` 台（`update` 收到的那一份清單的序號）砲塔該指著誰：清單序號，−1 = 沒有。
   * 開砲打誰就是誰；失效了每秒重挑射程內最近的敵方。只有直射的戰車與砲有
   */
  aimTarget(s: number): number
  /** 第 `s` 台的砲塔先轉向第 `j` 台（開場導覽要拍它開火，開火那一刻砲管要已經對著目標） */
  aimAt(s: number, j: number): void
  /**
   * 第 `s` 台現在朝第 `j` 台開一發，**落在目標旁 (`missX`, `missZ`) 公尺**（世界座標的偏移）。
   * 砲口閃光、砲煙、砲彈、開火通報與排程裡的一發相同，落地交給 `landed`。開場導覽用
   */
  scriptShot(
    targets: readonly GroundTarget[], s: number, j: number, missX: number, missZ: number,
    groundAt: (x: number, z: number) => number,
  ): void
  dispose(): void
}

/** 打偏的落點相對目標的偏移，m */
interface MissOffset { x: number; z: number }
/** `scriptShot` 的偏移暫存，不配置 */
const SCRIPT_MISS: MissOffset = { x: 0, z: 0 }

function flashColor(t: number, out: Color): void {
  out.setRGB(1, 0.75 - 0.35 * t, 0.35 - 0.3 * t)
}
function gunSmokeColor(_t: number, out: Color): void {
  out.setRGB(0.55, 0.54, 0.5)
}

/**
 * @param burn 長燒的煙。立體煙柱或平面的火由呼叫端選（`main.ts` 的 `burnLong`）
 * @param smokeTexture 塵土的不透明度貼圖，與爆炸的塵土同一張
 * @param impact 小爆炸，世界座標：迫擊砲彈落地、戰車與反坦克砲的砲彈擊中目標時放。**與炸彈同一份
 *   火球與粒子的配方，只是縮小**（`main.ts` 的 `emitMortarBlast`）；省略 = 沒有表現
 * @param fired 開一發時呼叫：開砲的單位 id、砲口的世界座標、開砲那一台在 `targets` 裡的序號（聲音
 *   每一台各自限頻率）。劇本打掉前的最後一發也算；迫擊砲只算現在發射的，開場前就已經在天上的不算。
 *   省略 = 不通報。**熱路徑：呼叫端不配置**
 * @param landed 戰車與反坦克砲打偏、砲彈落地時呼叫，落點在地面上。遊戲接的是戰鬥機機槍打到地面
 *   那一套土柱（`render/dirtImpact.ts`）。省略 = 一小團塵土。**熱路徑：呼叫端不配置**
 * @param bulletLanded 步兵的槍彈打偏、落地時呼叫，落點在地面上；塵土照揚，遊戲接的是彈著聲。
 *   **熱路徑：呼叫端不配置**
 * @param shelled 遠處砲兵的一發落在無人地帶。回 true = 呼叫端已經放了土柱；回 false 或省略 = 這裡揚一柱塵土
 */
export function createGroundBattle(
  theater: MissionTheater, burn: LongBurnFn, smokeTexture?: Texture,
  impact: (x: number, y: number, z: number) => void = () => {},
  fired: (unit: GroundUnitId, x: number, y: number, z: number, index: number) => void = () => {},
  landed?: (x: number, y: number, z: number) => void,
  cannon?: GroundCannonEffects,
  bulletLanded?: (x: number, y: number, z: number) => void,
  shelled: (x: number, y: number, z: number) => boolean = () => false,
): GroundBattle {
  const shooters = new Set<GroundUnitId>(theater.shooters)
  const isTarget = (id: GroundUnitId): boolean => shooters.has(id)
  /** 劇本打掉的最後一發由戰車與砲打（直射的砲彈）：步兵的槍打不穿，迫擊砲的彈是高拋的 */
  const isTank = (id: GroundUnitId): boolean => shooters.has(id) && id !== 'infantry' && !ARC_SHOOTERS.has(id)
  const muzzlePosition = new Vector3()
  const muzzleDirection = new Vector3()

  // 【比真的大一號】玩家在 1.5～2 km 外往下看，照實的 3 m 槍焰只有兩三個像素
  const flash = createParticles({
    capacity: 256, blending: AdditiveBlending, life: 0.18, sizeFrom: 7, sizeTo: 2,
    gravity: 0, drag: 0, alphaFrom: 1, color: flashColor, glow: 'muzzle',
  })
  const gunSmoke = createParticles({
    capacity: 512, blending: NormalBlending, wind: true, life: 3, lifeJitter: 0.3, sizeFrom: 5, sizeTo: 14,
    cameraSmoke: true,
    gravity: 0.6, drag: 1.2, alphaFrom: 0.55, shadeJitter: 0.3, color: gunSmokeColor,
  })
  const dust = createDust(1024, 1, smokeTexture)
  const vehicleDust = createVehicleDustEmission(dust)
  const shells = createGroundShellPool(SHELL_CAPACITY, false, flash, dust, impact, landed)
  const bullets = createGroundShellPool(BULLET_CAPACITY, true, flash, dust, impact, bulletLanded)
  const shellTracers = createTracers(SHELL_CAPACITY)
  const bulletTracers = createTracers(BULLET_CAPACITY, 0.5)
  const arcTrails = createArcTrails()
  // 【命名】量測出口（`__sceneList`）靠名字認出這幾池（尾流自己取名）
  flash.object.name = 'groundBattle.flash'
  gunSmoke.object.name = 'groundBattle.gunSmoke'
  dust.object.name = 'groundBattle.dust'
  shellTracers.object.name = 'groundBattle.shells'
  bulletTracers.object.name = 'groundBattle.bullets'

  const shotBuf = new Float64Array(MAX_SHOTS_PER_FRAME)
  /** 迫擊砲每一發在排程裡的「輪序 × 每輪發數 + 輪內序」，與 `shotBuf` 同一格 */
  const shotIndexBuf = new Float64Array(MAX_SHOTS_PER_FRAME)

  /** 第 `s` 台迫擊砲在 (`t0`, `t1`] 的發射時刻寫進 `shotBuf`、序號寫進 `shotIndexBuf`，回傳幾發 */
  function mortarTimes(s: number, t0: number, t1: number, kMin: number): number {
    return burstTimesBetween(s, MORTAR_VOLLEY_PERIOD, MORTAR_VOLLEY_ROUNDS * MORTAR_ROUND_GAP,
      1 / MORTAR_ROUND_GAP, t0, t1, shotBuf, kMin, shotIndexBuf)
  }
  /** 每一台的車尾塵土計時，第一次 `update` 時依單位數配置 */
  /** 每一台第一次被看到死掉的世界秒數；−1 = 還活著。長燒的煙從它起算 */
  let diedAt = new Float32Array(0)
  /** 每一台劇本打掉前的那一發補過了沒（1 = 補過）。`reset` 清掉 */
  let killShot = new Uint8Array(0)
  /** 每一台直射砲的瞄準目標（砲塔指向它）；−1 = 沒有。`reset` 清掉 */
  let aimTargets = new Int32Array(0)
  /** 每一台下一次檢查瞄準目標還有沒有效的倒數，秒。初值依序號錯開 */
  let aimClock = new Float32Array(0)
  let burnClock = 0
  let artilleryClock = 0
  let lastTime = -1
  let arcShots = 0
  let arcLanded = 0
  const arcLastLanding = { x: 0, y: 0, z: 0 }
  /** `lob` 解出來的彈道，交給尾流之前的暫存。熱路徑：不配置 */
  const arcShot: ArcShot = { x0: 0, y0: 0, z0: 0, vx: 0, vy: 0, vz: 0, flight: 0 }

  /** 檢查倒數的初值：依序號錯開，全場不在同一幀一起掃 */
  function resetAimClock(): void {
    for (let s = 0; s < aimClock.length; s++) aimClock[s] = ((s * 0.618034) % 1) * AIM_CHECK_EVERY
  }

  /** 第 `s` 台的瞄準目標 `j` 還能打：存在、在場上、是敵方、在射程內 */
  function aimValid(targets: readonly GroundTarget[], s: number, j: number): boolean {
    const t = j >= 0 ? targets[j] : undefined
    if (t === undefined || !inPlay(t)) return false
    const me = targets[s]!
    if (t.team === me.team) return false
    const dx = t.position.x - me.position.x
    const dz = t.position.z - me.position.z
    return dx * dx + dz * dz <= theater.range * theater.range
  }

  /** 迫擊砲彈落地：爆炸交給呼叫端（炸彈的火球與粒子，縮小一號），與直射砲彈擊中同一份 */
  function land(x: number, y: number, z: number): void {
    arcLanded++
    arcLastLanding.x = x
    arcLastLanding.y = y
    arcLastLanding.z = z
    impact(x, y, z)
  }

  /**
   * 第 `s` 台（迫擊砲）發一發高拋物線的彈：射程內任何還活著的敵方單位，挑哪一個由那一輪的雜湊決定
   * （同一輪打同一個）；落點在它周圍散佈，每一發各自的雜湊。沒有目標、或解不出彈道就不發
   *
   * @param shot 排程的「輪序 × 每輪發數 + 輪內序」
   * @param flown 這一發已經飛了幾秒，預設 0（現在才發）。開場前發出的那幾發給正數：從那個位置
   *   接著飛，沒有砲口的槍焰；已經落地的（`flown` ≥ 飛行時間）不加
   */
  function lob(
    targets: readonly GroundTarget[], s: number, shot: number,
    groundAt: (x: number, z: number) => number, flown = 0,
  ): void {
    const me = targets[s]!
    const near = MORTAR_RANGE_MIN * MORTAR_RANGE_MIN
    const far = MORTAR_RANGE_MAX * MORTAR_RANGE_MAX
    // 兩趟：先數有幾個候選，再取第 `pick` 個 —— 不配置陣列
    let n = 0
    for (let j = 0; j < targets.length; j++) {
      const t = targets[j]!
      if (t.team === me.team || !inPlay(t)) continue
      const dx = t.position.x - me.position.x
      const dz = t.position.z - me.position.z
      const d2 = dx * dx + dz * dz
      if (d2 >= near && d2 <= far) n++
    }
    if (n === 0) return
    const volley = Math.floor(shot / MORTAR_VOLLEY_ROUNDS)
    let pick = Math.min(n - 1, Math.floor(hash01(s * 7919 + volley * 4 + 3) * n))
    let them: GroundTarget | null = null
    for (let j = 0; j < targets.length && them === null; j++) {
      const t = targets[j]!
      if (t.team === me.team || !inPlay(t)) continue
      const dx = t.position.x - me.position.x
      const dz = t.position.z - me.position.z
      const d2 = dx * dx + dz * dz
      if (d2 >= near && d2 <= far && pick-- === 0) them = t
    }
    if (them === null) return
    const seed = (s * 7919 + shot) * 4
    const a = hash01(seed + 1) * TWO_PI
    const r = Math.sqrt(hash01(seed + 2)) * MORTAR_SCATTER
    const tx = them.position.x + Math.cos(a) * r
    const tz = them.position.z + Math.sin(a) * r
    MUZZLE.copy(MORTAR_MUZZLE).applyQuaternion(me.orientation).add(me.position)
    const ox = MUZZLE.x, oy = MUZZLE.y, oz = MUZZLE.z
    if (!solveArc(ox, oy, oz, tx - ox, groundAt(tx, tz) - oy, tz - oz, MORTAR_ELEVATION, arcShot)) return
    if (flown >= arcShot.flight) return
    arcTrails.spawn(arcShot, flown)
    arcShots++
    if (flown > 0) return
    // 砲口：垂直的管子，一小團槍焰與往上飄的煙
    flash.emit(ox, oy, oz, 0, 0, 0, 0.8)
    gunSmoke.emit(ox, oy + 0.3, oz, 0, 4, 0, 1)
    fired(me.unit.id, ox, oy, oz, s)
  }

  /**
   * 第 `s` 台開一發。`victim` ≥ 0 時打指定的那一台、而且必中（劇本打掉的那一台的最後一發）；
   * 省略時挑射程內最近的存活敵方，打中的機率 `HIT_CHANCE`
   */
  function shoot(
    targets: readonly GroundTarget[], s: number, k: number,
    groundAt: (x: number, z: number) => number, victim = -1, missOffset: MissOffset | null = null,
  ): void {
    const me = targets[s]!
    const infantry = me.unit.id === 'infantry'
    const j = victim >= 0 ? victim
      : nearestEnemy(targets, s, infantry ? Math.min(INFANTRY_RANGE, theater.range) : theater.range, isTarget)
    if (j < 0) return
    // 【砲塔指著這一發的目標】包括劇本指定的 `victim`：它不是最近的敵方
    if (!infantry) aimTargets[s] = j
    const them = targets[j]!
    const dx = them.position.x - me.position.x
    const dz = them.position.z - me.position.z
    const d = Math.sqrt(dx * dx + dz * dz)
    if (d < 1) return
    const ux = dx / d
    const uz = dz / d
    // 有模型時使用目前砲管的實際位置；沒有模型的工具頁維持近似出膛點。
    const reach = me.unit.realLength / 2
    let ox = me.position.x + ux * reach
    let oz = me.position.z + uz * reach
    let oy = me.position.y + me.unit.realHeight * 0.8
    const cannonScale = groundCannonScale(me.unit.id)
    const modeled = cannonScale > 0 && cannon?.muzzle(s, muzzlePosition, muzzleDirection) === true
    if (modeled) {
      ox = muzzlePosition.x
      oy = muzzlePosition.y
      oz = muzzlePosition.z
    }
    const seed = s * 7919 + k
    if (infantry) {
      // 每一發由班裡的一個人打
      const man = Math.min(RIFLE_MUZZLES.length - 1, Math.floor(hash01(seed + 3) * RIFLE_MUZZLES.length))
      MUZZLE.copy(RIFLE_MUZZLES[man]!).applyQuaternion(me.orientation).add(me.position)
      ox = MUZZLE.x
      oy = MUZZLE.y
      oz = MUZZLE.z
    }
    const hit = missOffset === null && (victim >= 0 || hash01(seed) < HIT_CHANCE)
    let tx = them.position.x
    let tz = them.position.z
    let ty = them.position.y + them.unit.realHeight * 0.5
    if (missOffset !== null) {
      tx += missOffset.x
      tz += missOffset.z
      ty = groundAt(tx, tz)
    } else if (!hit) {
      const a = hash01(seed + 1) * TWO_PI
      const r = MISS_NEAR + hash01(seed + 2) * (MISS_FAR - MISS_NEAR)
      tx += Math.cos(a) * r
      tz += Math.sin(a) * r
      ty = groundAt(tx, tz)
    }
    if (infantry) {
      fired(me.unit.id, ox, oy, oz, s)
      bullets.fire(ox, oy, oz, tx, ty, tz, BULLET_SPEED, hit)
      return
    }
    if (modeled) {
      cannon!.fire(ox, oy, oz, muzzleDirection.x, muzzleDirection.y, muzzleDirection.z, cannonScale, muzzleKindOf(me.unit.id))
    } else {
      flash.emit(ox, oy, oz, 0, 0, 0, 1)
      gunSmoke.emit(ox, oy, oz, ux * 2, 0.5, uz * 2, 1)
    }
    fired(me.unit.id, ox, oy, oz, s)
    shells.fire(ox, oy, oz, tx, ty, tz, SHELL_SPEED, hit)
  }

  return {
    objects: [
      flash.object, gunSmoke.object, dust.object, shellTracers.object, bulletTracers.object, arcTrails.object,
    ],
    get shots() { return shells.shots + bullets.shots },
    get hitShots() { return shells.hitShots + bullets.hitShots },
    get arcShots() { return arcShots },
    get arcLanded() { return arcLanded },
    get arcLastLanding() { return arcLastLanding },

    update(targets, time, frameDt, groundAt) {
      if (diedAt.length !== targets.length) {
        diedAt = new Float32Array(targets.length).fill(-1)
        killShot = new Uint8Array(targets.length)
        aimTargets = new Int32Array(targets.length).fill(-1)
        aimClock = new Float32Array(targets.length)
        resetAimClock()
      }
      // 【第一幀不補發】開場那一刻沒有「上一幀」，從 0 算的話會一口氣補上開場前的發數
      const first = lastTime < 0
      const t0 = first || time < lastTime ? time : lastTime
      lastTime = time

      for (let s = 0; s < targets.length; s++) {
        const me = targets[s]!
        if (!inPlay(me)) continue
        // 【砲塔的瞄準目標】失效了才重挑最近的 —— 每次都換成最近的話，劇本補發之後砲塔馬上轉走
        if (isTank(me.unit.id)) {
          const c = aimClock[s]! - frameDt
          if (c <= 0) {
            aimClock[s] = Math.max(0, c + AIM_CHECK_EVERY)
            if (!aimValid(targets, s, aimTargets[s]!)) {
              aimTargets[s] = nearestEnemy(targets, s, theater.range, isTarget)
            }
          } else {
            aimClock[s] = c
          }
        }
        if (shooters.has(me.unit.id)) {
          if (ARC_SHOOTERS.has(me.unit.id)) {
            // 【開場天上就有彈】戰鬥是從中途開始的：第一幀補上開場前 `MORTAR_OPENING` 秒內發出、
            // 還沒落地的那幾發，從它們已經飛到的位置接著飛。排程是時間的純函數，所以每次開場都一樣
            if (first) {
              const m = mortarTimes(s, time - MORTAR_OPENING, time, -Infinity)
              for (let k = 0; k < m; k++) lob(targets, s, shotIndexBuf[k]!, groundAt, time - shotBuf[k]!)
            }
            const n = mortarTimes(s, t0, time, 0)
            for (let k = 0; k < n; k++) lob(targets, s, shotIndexBuf[k]!, groundAt)
          } else if (me.unit.id === 'infantry') {
            // 【種子用百分之一秒】一串裡的每一發相隔 0.1 s，取十分之一秒的話相鄰兩發的種子會撞在一起
            const n = burstTimesBetween(
              s, INFANTRY_BURST_PERIOD, INFANTRY_BURST_SECONDS, INFANTRY_ROUNDS_PER_SECOND, t0, time, shotBuf,
            )
            for (let k = 0; k < n; k++) shoot(targets, s, Math.round(shotBuf[k]! * 100), groundAt)
          } else {
            const n = shotTimesBetween(s, theater.period, t0, time, shotBuf)
            for (let k = 0; k < n; k++) shoot(targets, s, Math.round(shotBuf[k]! * 10), groundAt)
          }
        }
        // 【照劇本被打掉的，最後挨一發命中的砲彈】`killAt` 在未來 `KILL_SHOT_LEAD` 秒內的，由射程內
        // 最近的敵方戰車（不是步兵）補一發必中、算好飛行時間讓它在 `killAt` 落地：看得到是誰打的，
        // 不是憑空爆炸。每一台一發。開場殘骸（`killAt` 0）不在未來，不算
        if (killShot[s] === 0 && me.killAt > time && me.killAt - time < KILL_SHOT_LEAD) {
          const j = nearestEnemy(targets, s, theater.range, isTank)
          if (j >= 0) {
            const d = hypot2(targets[j]!.position.x - me.position.x, targets[j]!.position.z - me.position.z)
            if (time >= me.killAt - d / SHELL_SPEED) {
              killShot[s] = 1
              shoot(targets, j, Math.round(time * 10), groundAt, s)
            }
          }
        }
      }
      vehicleDust.update(targets, frameDt)

      // 【砲兵】無人地帶的雜湊位置揚起一柱塵土
      const art = theater.artillery
      if (art !== undefined) {
        artilleryClock -= frameDt
        if (artilleryClock <= 0) {
          artilleryClock += art.period
          const seed = Math.floor(time * 10)
          const a = (hash01(seed * 3 + 1) * 2 - 1) * art.halfAcross
          const b = (hash01(seed * 3 + 2) * 2 - 1) * art.halfAlong
          const x = art.x + a * art.across.x + b * art.along.x
          const z = art.z + a * art.across.z + b * art.along.z
          const y = groundAt(x, z)
          if (!shelled(x, y, z)) {
            // 【比照實比例大】從 1.5～2 km 往下看要讀得出是一柱土
            flash.emit(x, y + 1, z, 0, 0, 0, 3)
            for (let k = 0; k < 6; k++) {
              dust.emit(x, y + 1, z, (hash01(seed + k) - 0.5) * 8, 8 + k * 3, (hash01(seed + k + 9) - 0.5) * 8, 2.2)
            }
          }
        }
      }

      // 【長燒的煙】卡片上的點，加上坦克的殘骸。地面火（`groundFires`）燒頭 60 秒，
      // 之後由這裡接手；劇本打掉的從 `killAt` 起算，其餘的從第一次看到它死起算
      burnClock -= frameDt
      if (burnClock <= 0) {
        burnClock += BURN_EVERY
        for (const p of theater.smokes ?? []) burn(p.x, groundAt(p.x, p.z), p.z, SMOKE_AGE)
        for (let s = 0; s < targets.length; s++) {
          const t = targets[s]!
          if (t.alive || t.dormant || t.arrived || !BURNS.has(t.unit.id)) continue
          if (diedAt[s]! < 0) diedAt[s] = t.scripted ? t.killAt : time
          const since = time - diedAt[s]!
          // 開場殘骸沒有地面火（`emitGroundKills` 略過它），從第一刻就由這裡冒，而且一開場就是長成的
          const opened = burnsFromStart(t)
          if ((!opened && since < FIRE_SECONDS - HANDOVER) || since >= FIRE_SECONDS + WRECK_SMOKE_SECONDS) continue
          burn(t.position.x, t.position.y, t.position.z, opened ? since + SMOKE_AGE : since)
        }
      }

      arcTrails.step(frameDt, land)
      shells.step(frameDt)
      bullets.step(frameDt)
      shellTracers.update(shells.source)
      bulletTracers.update(bullets.source)
      flash.step(frameDt)
      gunSmoke.step(frameDt)
      dust.step(frameDt)
    },

    reset() {
      shells.reset()
      bullets.reset()
      flash.reset()
      gunSmoke.reset()
      dust.reset()
      lastTime = -1
      arcShots = 0
      arcLanded = 0
      arcLastLanding.x = 0
      arcLastLanding.y = 0
      arcLastLanding.z = 0
      arcTrails.reset()
      burnClock = 0
      artilleryClock = 0
      vehicleDust.reset()
      diedAt.fill(-1)
      killShot.fill(0)
      aimTargets.fill(-1)
      resetAimClock()
    },

    aimTarget(s) {
      return s >= 0 && s < aimTargets.length ? aimTargets[s]! : -1
    },

    aimAt(s, j) {
      if (s >= 0 && s < aimTargets.length) aimTargets[s] = j
    },

    scriptShot(targets, s, j, missX, missZ, groundAt) {
      SCRIPT_MISS.x = missX
      SCRIPT_MISS.z = missZ
      shoot(targets, s, 0, groundAt, j, SCRIPT_MISS)
    },

    dispose() {
      flash.dispose()
      gunSmoke.dispose()
      dust.dispose()
      shellTracers.dispose()
      bulletTracers.dispose()
      arcTrails.dispose()
    },
  }
}
