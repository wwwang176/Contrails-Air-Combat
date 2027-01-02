import { Vector3 } from 'three'
import { makeScratch } from '../core/pool'
import { hash1 } from '../core/hash'
import { DEG, G0, hypot2, hypot3 } from '../core/math'
import { solveImpact, type BombState, type Impact } from '../world/bomb'
import {
  bestSustainedTurnRadiusCached, bestSustainedTurnRateCached, bestSustainedTurnSpeedCached,
  maxLoadFactorAero, maxRollRate,
} from '../analysis/envelope'
import type { Aircraft } from '../aircraft/Aircraft'
import { EGRESS_TURNS, type StrikeProfile } from './strikeRun'
import { deckHeightOf } from '../world/ships'
import { SHIP_BREAK_RANGE } from './shipAttack'
import { DEFAULT_STEER } from './steerConfig'
import { DEFAULT_SAFETY, flightPathRate, recoveryAltitude, recoveryClearance } from './safety'
import type { Box } from '../world/hit'
import type { StrikeTarget } from '../world/strikeTarget'

/**
 * # AI 的轟炸航路
 *
 * **與掃射（`ai/shipAttack.ts`）是兩個模式，只共用「哪一艘船」。**
 * 掃射對準砲位、俯衝、400 m 拉起脫離；轟炸要平飛、定高、穩定通過船的
 * 正上方 —— 照掃射的行為，飛機在投彈點之前就脫離了。
 *
 * 分流的判準是**有沒有彈艙**（`bombBayOf(spec.id) > 0`）。
 *
 * ## 釋放的判準是 `solveImpact`，不是另一條公式
 *
 * `world/bomb.ts` 已經有兩份必須逐位元一致的彈道（`Bombs.step` 與
 * `solveImpact`），它們的註解反覆寫著「差一個字就是準星與水柱分家」。
 * 這裡再推一份「該在幾公尺前放」的閉式解，就是第三份會漂開的東西。
 *
 * 所以問同一支函數：**現在投會落在哪**，再與**船屆時會在哪**比。
 *
 * ## 這一層不做的
 *
 * - 不迴避彈幕、不編隊轟炸。
 * - 不知道自己彈艙空了 —— `stepBombBay` 在回補期間吃掉扳機（`World`
 *   那一側），所以它會繼續飛航路、補完就投。
 */

/**
 * 這一顆炸彈**水平最遠飛得了多遠**的上界，由高度推。
 *
 * 【它是效能閘，不是判準】精確解一次要 58～188 µs（1,000 m 57.9、
 * 4,000 m 123.4、8,000 m 188.3），而 40 架 × 10 Hz 攤到物理步
 * 是 +96～+314 µs —— 超過 300 µs 的設計預算。從 8 km 外進場就每拍解算是
 * 浪費：那個距離上絕對投不到。
 *
 * 【必須是上界，算小了會漏掉釋放窗】無阻力自由落體的時間 `√(2h/g)` 是
 * **下界**（阻力讓它落得更久），但阻力同時也在削水平速度。取
 * `2h + 500` 這個線性上界實測涵蓋得很寬：
 *
 * ```
 *              實際水平行程   這個上界
 *   1,000 m       ~1,260 m     2,500 m
 *   4,000 m       ~2,700 m     8,500 m
 *   8,000 m       ~4,000 m    16,500 m
 * ```
 *
 * 而 `SHIP_ATTACK_RANGE` 本來就只有 8,000 m，所以低空那一段才是它真正
 * 在省的地方 —— 也正是 `japan-m3` 的 1,000 m。
 */
export function solveGateOf(altitude: number): number {
  return altitude * 2 + 500
}

/**
 * 解算用的落地平面高度：**主甲板**，不是海面。**定義在 `world/ships.ts`**
 * —— HUD 的標記高度用的是同一個數字，而 `hud/` 不能往上依賴 `ai/`。
 */
export { deckHeightOf }

/**
 * 轟炸的釋放窗是艦體的幾倍。**這一關難度的主旋鈕。**
 *
 * 【判準是玩起來好不好玩，不是命中率】1 倍等於「算出來會打中才准投」，
 * 而彈道解算精確到近乎作弊。放寬讓 AI 願意投，投出去中不中交給彈道。
 *
 * 【比雷擊那一份窄】放手的規則是「一進窗就投」，所以窗放寬不會讓落點分散，
 * 而是把每一次放手都推到窗的最外緣 —— 窗越寬，每一顆就越早出手。炸彈有
 * 爆風、落在旁邊還扣得到血，但太寬就變成整串都落在船前面。
 *
 * 【傷害判定不受影響】那是 `World` 那一側的事：炸彈量爆心到艦體盒的距離、
 * 魚雷是接觸引爆。這個窗只決定**扣不扣扳機**。
 *
 * **起始值，由試飛裁定。**
 */
export const RELEASE_HULLS = 1.5
/**
 * 橫過船身那一軸的倍率，**比沿船身寬**。
 *
 * 【為什麼橫向要更寬】正橫進場的落點掃過的是船身的短邊：Essex 半寬 14 m，
 * 1.5 倍只有 ±21 m，落點一拍走十幾公尺，側翼批次常常整趟扣不到扳機。
 * 沿船身那一軸有幾百公尺，放寬只會讓每一顆更早出手。
 *
 * **起始值，由試飛裁定。**
 */
export const RELEASE_ACROSS_HULLS = 2

/**
 * 釋放窗的半長與半寬，m。**沿船身與橫過船身各一個倍率。**
 *
 * 【為什麼不是一個半徑】艦體細長：弗萊徹半長 57.4 m 對半寬 6.04 m，差
 * 9.5 倍。用一個圓去比的話，取大的會投一堆從船頭前面擦過去的彈，取小的則
 * 正橫進場永遠不准投。
 *
 * 【第一個盒恆是艦體】Essex 有兩個盒：主艦體寬 28.4 m、飛行甲板寬 43 m。
 * 取極值會讓窗橫向放大 51%。
 */
export function releaseWindowOf(
  boxes: readonly Box[], along = RELEASE_HULLS, across = RELEASE_ACROSS_HULLS,
): { along: number, across: number } {
  const hull = boxes[0]
  if (hull === undefined) return { along: 0, across: 0 }
  return { along: hull.half.z * along, across: hull.half.x * across }
}

/**
 * 落點與船的差向量在不在窗內。**炸彈與魚雷共用這一支。**
 *
 * @param ex 落點 − 船屆時的位置，世界座標的 x 分量
 * @param ez 同上的 z 分量
 * @param alongHulls 沿船身的窗是艦體的幾倍。**轟炸與雷擊各有自己的值**
 * @param acrossHulls 橫過船身的窗是艦體的幾倍。轟炸比沿船身寬，雷擊兩軸相同
 *
 * 【為什麼要拆進體軸】船是斜的時候，世界座標的差向量沒有意義 —— 沿船身
 * 差 50 m 仍然在船上，橫過船身差 50 m 早就落海了。
 *
 * 熱路徑（決策拍）：不配置。
 */
export function insideWindow(
  target: StrikeTarget, ex: number, ez: number,
  alongHulls = RELEASE_HULLS, acrossHulls = RELEASE_ACROSS_HULLS,
): boolean {
  const dir = S.v[1]!.set(0, 0, -1).applyQuaternion(target.orientation)
  const along = ex * dir.x + ez * dir.z
  const across = ex * dir.z - ez * dir.x
  const hull = target.hull[0]
  if (hull === undefined) return false
  return Math.abs(along) <= hull.half.z * alongHulls
    && Math.abs(across) <= hull.half.x * acrossHulls
}

/**
 * 放手判定往前多看的秒數：一個決策拍（`AI_DECISION_HZ` 的倒數，護欄在
 * `ai-bombing.test.ts`；不直接 import 是因為 `AiController` import 本檔）。
 *
 * 【為什麼要掃】判定只在決策拍跑，而落點每一拍前進十幾公尺、俯衝時前拋
 * 還跟著縮。正橫進場的窗只有 ±21 m，只看「此刻在不在窗內」會整個跳過去
 * —— 側翼批次直飛到航母卻一枚都不放。
 */
export const RELEASE_SWEEP_SECONDS = 0.1

/**
 * 落點在不在窗內，**連同這一拍之內它會掃過的那一段**。落點的世界速度近似
 * 等於飛機的水平速度，沿它在 ⅓ 與 ⅔ 拍各多採一點：相鄰兩拍的採樣點於是
 * 相距最多 ⅓ 拍（140 m/s 是 5 m），比任何一艘的窗窄得多。放手在拍與拍之
 * 間才對得上的情形，提前這一拍放：落點最多短 ⅔ 個掃距（約 9 m）。
 *
 * **`shouldRelease` 與 `stepBombAim` 共用**，兩邊的判準才是同一條。
 *
 * @param hx/hz 落點；ax/az 船屆時的位置；vx/vz 飛機的水平速度
 */
function sweptInsideWindow(
  target: StrikeTarget, hx: number, hz: number, ax: number, az: number,
  vx: number, vz: number,
): boolean {
  for (let k = 0; k <= 2; k++) {
    const t = (k * RELEASE_SWEEP_SECONDS) / 3
    if (insideWindow(target, hx + vx * t - ax, hz + vz * t - az)) return true
  }
  return false
}

/** 決策拍的間隔，s。`AiController` 的 10 Hz —— 不 import 的理由見上面 */
const DECIDE_SECONDS = 0.1

/**
 * 落點越過目標多遠才算錯過（`BombAimState.missed`），前拋距離的倍數。0 = 一越過就算；
 * 1 = 飛到目標頭上。對地讀 `missed` 決定帶著彈離場
 */
export const MISS_OVERSHOOT = 0.5

/** 掃過這一拍的兩個取樣時刻，s（與 `sweptInsideWindow` 相同；第一個是此刻） */
const SWEEP_T1 = RELEASE_SWEEP_SECONDS / 3
const SWEEP_T2 = (2 * RELEASE_SWEEP_SECONDS) / 3

/**
 * AI 投彈的離地高度下限，m（`Command.releaseFloor`）：基準彈爆炸半徑 30 m 的兩倍。
 * 排好的連投在這之下暫停，不會把自己炸下來
 */
export const AI_RELEASE_FLOOR = 60

/**
 * 落點在窗裡有多深：0 = 正中，1 = 窗緣，> 1 = 窗外。窗縮成 k 倍之後落點在不在
 * 裡面，就是深度 ≤ k。
 *
 * 窗是 `insideWindow` 那一個（艦體盒乘 `RELEASE_HULLS` / `RELEASE_ACROSS_HULLS`），
 * `nearEnough > 0` 時再聯集一個圓，取兩者較深的那一個。
 *
 * @param ex/ez 目標 − 落點，世界座標
 */
function windowDepth(target: StrikeTarget, ex: number, ez: number, nearEnough: number): number {
  let depth = Infinity
  const hull = target.hull[0]
  if (hull !== undefined && hull.half.x > 0 && hull.half.z > 0) {
    const dir = S.v[2]!.set(0, 0, -1).applyQuaternion(target.orientation)
    const along = ex * dir.x + ez * dir.z
    const across = ex * dir.z - ez * dir.x
    depth = Math.max(
      Math.abs(along) / (hull.half.z * RELEASE_HULLS),
      Math.abs(across) / (hull.half.x * RELEASE_ACROSS_HULLS),
    )
  }
  if (nearEnough > 0) depth = Math.min(depth, Math.sqrt(ex * ex + ez * ez) / nearEnough)
  return depth
}

/**
 * 安全層再過一個決策拍會不會接管拉起。**接管會取消投彈**（`applySafety`），所以在窗內
 * 等的這一趟，接管前一拍就是最後機會。
 *
 * 與 `applySafety` 同一條判準：航跡角照它的 `lookahead` 外推、取較陡的那個，代進
 * `recoveryAltitude × factor + clearance`；高度外推兩拍，與 `mustGo` 的「看兩拍」同一個理由。
 *
 * 【量的是離目標的高度】安全層量的是離腳下地板（海面、地形感知）的高度，`rolloutNeeded`
 * 也不在這裡。地板高過目標、或正在滾轉改出時這裡會晚判，那一趟照舊白飛。
 */
export function safetyTakesOver(self: Aircraft, height: number): boolean {
  const v = self.state.velocity
  if (!(v.y < 0)) return false
  const tas = hypot3(v.x, v.y, v.z)
  const gamma = Math.asin(Math.max(-1, v.y / tas))
  const predicted = Math.max(-Math.PI / 2, gamma + flightPathRate(self) * DEFAULT_SAFETY.lookahead)
  const nMax = Math.min(
    maxLoadFactorAero(self.spec, self.state.position.y, tas), self.spec.limits.gPositive,
  )
  const needed = recoveryAltitude(tas, Math.min(gamma, predicted), nMax) * DEFAULT_SAFETY.factor
    + recoveryClearance(self.spec)
  return height + v.y * 2 * DECIDE_SECONDS <= needed
}

/**
 * 掛彈戰鬥機在外窗（窗緣到內窗之間）就放的趟數比例：其餘的趟等到內窗（`drawReleaseScale`）。
 *
 * 【為什麼不是一進窗就放】落點是從窗緣往目標推進的，一進窗就放等於每一顆都落在窗緣：
 * 對地固定短 60 多公尺、從艦艏艦艉進場整串落在船外。**起始值，由試飛裁定。**
 */
export const BOMB_EARLY_ODDS = 0.5

/** 對艦的內窗：窗縮成這個倍數時整個落在艦體盒裡（橫向的倍率是 2） */
export const SHIP_INNER_SCALE = 1 / RELEASE_ACROSS_HULLS

/**
 * 這一趟放手的深度（`windowDepth`），[0, 1]。`BOMB_EARLY_ODDS` 的機率落在
 * (`innerScale`, 1]（外窗就放），其餘落在 [0, `innerScale`]（內窗）。
 *
 * 【一趟抽一次，不是每拍擲骰】每拍的機率會隨決策頻率改變累積結果；抽一個深度的話，
 * 旋鈕就是落點分布本身。抽到的深度太深、落點到不了的，由 `decideRelease` 的
 * 「最接近的一刻」接住。
 *
 * @param seed 整數種子。**不用 `Math.random`** —— 模擬要逐位元重播
 */
export function drawReleaseScale(seed: number, innerScale: number): number {
  const h = hash1(seed | 0)
  const u = hash1(h) / 4294967296
  return h / 4294967296 < BOMB_EARLY_ODDS
    ? innerScale + (1 - innerScale) * u
    : innerScale * u
}

/**
 * 這一拍放不放。進窗那一拍抽這一趟的深度，之後：
 *
 * 1. 落點這一拍會掃到那個深度 → 放
 * 2. 落點不再接近（下一拍不比現在深） → 放：已經是這一趟最接近的一刻
 * 3. `mustGo`（快進拉起距離、快低於高度下限、安全層快接管） → 放：不放這一趟就白飛
 *
 * 出窗就解除這一趟，下一次進窗重抽。
 *
 * @param depthSwept 這一拍之內掃過的最淺深度（含此刻）
 * @param depthNow   此刻的深度
 * @param depthNext  下一個決策拍的深度
 */
export function decideRelease(
  state: BombAimState, depthSwept: number, depthNow: number, depthNext: number,
  mustGo: boolean, innerScale: number, seed: number,
): boolean {
  if (!(depthSwept <= 1)) {
    state.armed = false
    return false
  }
  if (!state.armed) {
    state.armed = true
    state.scale = drawReleaseScale(seed, innerScale)
  }
  return depthSwept <= state.scale || depthNext >= depthNow || mustGo
}

const S = /* @__PURE__ */ makeScratch(3)

/** 方向退化的下限。與 `shipAttack.ts` 的 `MIN_ERROR` 同一個手法。 */
const MIN_ERROR = 1e-6

/**
 * 船在 `t` 秒後的位置。就地寫 `out`。
 *
 * 【為什麼一定要外推】船以 8 m/s 固定艏向前進，而炸彈從 1,000 m 落下約
 * 14 秒 —— **112 m**。弗萊徹全長 114.75 m。不外推的話每一顆都會落在船尾
 * 之後接近一整個船身，而且**看起來只是「AI 投得不準」**。
 *
 * 【它是解析的】固定艏向、等速、不閃避 —— `world/ships.ts` 的 `stepShips`
 * 就是這麼跑的，所以這裡不是近似，是同一條式子。
 */
export function shipAt(target: StrikeTarget, t: number, out: Vector3): Vector3 {
  // 地面目標的 speed 是 0：退化成常數，同一條式子
  out.set(0, 0, -1).applyQuaternion(target.orientation)
  return out.multiplyScalar(target.speed * t).add(target.position)
}

/**
 * `solveImpact` 的落地平面。**模組層級的可變數 + 常駐閉包** —— 那一支收的
 * 是函數，而熱路徑不得每次配置一個。
 */
let deckY = 0
const DECK = (): number => deckY

/** 解算用的暫存。模組私有，禁止跨模組共用。 */
const START: BombState = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }
const HIT: Impact = { x: 0, y: 0, z: 0, seconds: 0, speed: 0 }
/** `stepBombAim` 的瞄點偏移，世界座標。不與 `S` 的索引共用 */
const AIM_OFFSET = /* @__PURE__ */ new Vector3()

/**
 * 現在投得中嗎。
 *
 * 兩道閘：先用 `solveGateOf` 擋掉「絕對投不到」的距離（那是效能，見那個
 * 常數），再跑精確解。**精確解仍然是唯一的判準** —— 便宜的那一道只會
 * 讓它不被呼叫，不會自己說「投得中」。
 *
 * @param k  阻力係數。`World.bombDrag`
 * @param dt 解算步長。**必須與空中的炸彈相同**（1/240），否則落點會與
 *           真正飛出去的那一顆分家
 *
 * 熱路徑（決策拍，10 Hz）：不配置。
 */
export function shouldRelease(
  self: Aircraft, target: StrikeTarget, k: number, dt: number,
): boolean {
  const p = self.state.position
  const gate = solveGateOf(p.y)
  const dx = target.position.x - p.x
  const dz = target.position.z - p.z
  if (dx * dx + dz * dz > gate * gate) return false

  const v = self.state.velocity
  START.x = p.x; START.y = p.y; START.z = p.z
  START.vx = v.x; START.vy = v.y; START.vz = v.z
  deckY = target.impactY
  if (!solveImpact(START, k, DECK, dt, HIT, deckY)) return false

  const at = shipAt(target, HIT.seconds, S.v[0]!)
  return sweptInsideWindow(target, HIT.x, HIT.z, at.x, at.z, v.x, v.z)
}

/**
 * 轟炸的攻擊剖面。**狀態機在 `ai/strikeRun.ts`，這裡只填武器相關的那幾格。**
 *
 * 【`drag` 與 `dt` 為什麼是可變的模組變數】`StrikeProfile` 的方法簽名對
 * 轟炸與雷擊共用，不能為了彈道多兩個參數。呼叫端在跑狀態機之前用
 * `setBombBallistics` 設一次 —— 一場之內它們是常數。
 */
let drag = 0
let solveDt = 1 / 240

/**
 * 這一台在這個高度的最佳持續迴旋半徑，m。**脫離距離的尺，轟炸與雷擊共用。**
 *
 * 【為什麼是持續而不是瞬間】掉頭是一個 180° 的迴轉，撐不住的過載換不到
 * 那一整圈。
 *
 * 【為什麼是最佳而不是當下速度的】見 `bestSustainedTurnRadiusCached`。轟炸機
 * 投彈時開著 WEP、正好在持續迴旋半徑暴增的那一段，拿當下速度的半徑當尺的話
 * 同一架這一趟拉 1.9 km、下一趟拉 7 km。1,500 m：B-17G 281 m、He 111 353 m、
 * G4M 263 m。
 *
 * 【退化時回 0】表裡沒有解（升限之上）時脫離距離退化成只有 `lockRange`。
 * 那已經是一個安全的下限（進得了場）。熱路徑（決策拍）：查表，不配置。
 */
export function bestTurnRadius(self: Aircraft): number {
  return bestSustainedTurnRadiusCached(self.spec, self.state.position.y)
}

/**
 * 從最佳持續迴旋的坡度滾回水平、以現在的速度要飛多遠，m。
 *
 * 坡度 atan(v·ω/g) 取最佳持續迴旋那一點，除以現在速度的滿舵滾轉率。
 * 1,500 m 實測：B-17G（95 m/s）270 m、He 111（85 m/s）127 m、P-51D（95 m/s）91 m。
 */
function rollOutRange(self: Aircraft): number {
  const v = self.state.velocity
  const tas = hypot3(v.x, v.y, v.z)
  if (tas < MIN_ERROR) return 0
  const h = self.state.position.y
  const omega = bestSustainedTurnRateCached(self.spec, h)
  const p = maxRollRate(self.spec, h, tas)
  if (!(omega > 0) || !(p > 0)) return 0
  const bank = Math.atan((bestSustainedTurnSpeedCached(self.spec, h) * omega) / G0)
  return (tas * bank) / p
}

/**
 * 設定彈道參數。**`drag` 必須與 `World.bombDrag` 是同一個值**，`dt` 必須與
 * 空中的炸彈相同 —— 兩邊漂開的話 AI 算的落點與飛出去的那一顆不一樣，而
 * 症狀只是「投不準」。
 */
export function setBombBallistics(k: number, dt: number): void {
  drag = k
  solveDt = dt
}

/**
 * 【`abortRange` 為什麼是 600】放手點隨高度變（1,000 m 平飛約在船前 1.3 km），
 * 比它更近就代表這一趟已經錯過了。600 m 還在 20 mm 的有效射程之外一點，
 * 來得及掉頭。**起始值，由試飛裁定。**
 *
 * `lockRange` 與 `egressRange` 不是常數，每個決策拍由 `plan` 推導。
 */
/**
 * 鎖定航向之後到放手之前要留多長，m。
 *
 * 【它是投彈窗的餘裕，不能是 0】鎖定距離的本體（到瞄點的距離）指的是窗口
 * 的**正中央** —— 恰好那一點放手才打得中。窗口沿著航路只有正負幾十公尺寬
 * （艦寬的函數，埃塞克斯約 ±75 m），而投彈只在直飛段判定。餘裕是 0 的話
 * 飛機在窗口中央才轉直飛，前半個窗口整段是浪費的，而進場段任何一點偏差
 * 都會把剩下的半個窗口也吃掉，症狀是**整趟一枚都投不出來**。
 *
 * 【它不負責讓第一枚打得中】那是航向鎖定做的。直線段只影響連投的第二枚：
 * G4M 一趟兩枚間隔 0.35 s，機身還在轉的話第二枚會飛出去 45～54 m。
 *
 * 【代價】它同時把 `egressRange` 撐大同樣的量，一趟循環因此長一點。
 *
 * **起始值，由試飛裁定。**
 */
export const RUN_SETTLE = 150

/**
 * 鎖航向前的穩定門檻：坡度與航向變化率。在迴轉裡鎖住的話落點橫著掃過投彈窗。
 *
 * 【為什麼是這兩個值】乾淨的一趟實測鎖定時坡度 7° 以內、轉率 0.5°/s 以內，
 * 放得出來也落在建築上；盟 M2 放不出來的那幾趟是 10–52°、2–15°/s。
 *
 * **起始值，由試飛裁定。**
 */
export const LOCK_BANK = 10 * DEG
export const LOCK_TURN_RATE = 1 * DEG

/**
 * 造一份轟炸剖面。
 *
 * 【為什麼是工廠不是常數】魚雷那一支要換掉整份剖面，而這一支的兩個幾何
 * 旋鈕（直線段長度、脫離距離）還在試飛階段 —— 用工廠才比較得出來。
 *
 * @param runSettle  鎖定航向之後到放手之前的窗口餘裕，m。見 `RUN_SETTLE`
 * @param egressTurns 脫離在鎖定距離之外再拉開幾個迴旋直徑。見 `EGRESS_TURNS`
 */
export function makeBombProfile(runSettle = RUN_SETTLE, egressTurns = EGRESS_TURNS): StrikeProfile {
  return {
  runAltitude: null,
  lockCone: 25 * DEG,
  lockBank: LOCK_BANK,
  lockTurnRate: LOCK_TURN_RATE,
  abortRange: 600,
  runSeconds: 60,
  egressClimb: 12 * DEG,

  /**
   * 瞄「船在落彈時刻的位置」。
   *
   * - 放手距離 ＝ 前拋距離 ＋ 船沿視線靠近的量
   * - 鎖定距離 ＝ 放手距離 ＋ `RUN_SETTLE` ＋ 從最佳持續迴旋的坡度滾回水平的那一段
   * - 脫離距離 ＝ 鎖定距離 ＋ `EGRESS_TURNS` 個最佳持續迴旋直徑
   *
   * 【滾回水平那一段】鎖定要等飛機穩住（`LOCK_BANK`），滾得慢的機種要更早
   * 開始改平，這一段就是它在改平時飛掉的距離。
   *
   * 【為什麼不是接近時刻】航向要對準的是炸彈**最後會落到**的那一點，不是
   * 飛機會飛到的那一點。兩者差 112 m（8 m/s × 14 s），而窗只有 18.82 m。
   *
   * 【解算失敗就退回接近時刻】那發生在高度不夠或速度太低時，此時它還在
   * 進場段，一個粗略的前置量比什麼都不給好。
   */
  plan(self, ship, out) {
    const p = self.state.position
    const v = self.state.velocity
    START.x = p.x; START.y = p.y; START.z = p.z
    START.vx = v.x; START.vy = v.y; START.vz = v.z
    deckY = ship.impactY
    const settle = runSettle + rollOutRange(self)
    const turns = egressTurns * 2 * bestTurnRadius(self)
    if (drag > 0 && solveImpact(START, drag, DECK, solveDt, HIT, deckY)) {
      shipAt(ship, HIT.seconds, out.aim)
      // 【放手點 ＝ 前拋距離 ＋ 船沿視線靠近的量】炸彈落在自己前方 `throw`
      // 處，而它要落在**船的未來位置**上 —— 船迎面開來時那一點比現在的船更
      // 近，所以該放手的距離比前拋遠一個 `lead`。少了它，投彈窗整段落在鎖定
      // 距離之外，而投彈只在直飛段判定：整趟扣不到扳機，一枚都投不出去。
      //
      // 【不能直接用「到瞄點的距離」】那個量會隨著飛機接近一起縮，鎖定條件
      // 於是永遠差一點點（同 `ai/torpedoRun.ts` 記過的那個陷阱）。前拋與
      // `lead` 都不隨距離變，這個閘門才是一個固定的接戰距離。
      const throwRange = hypot2(HIT.x - p.x, HIT.z - p.z)
      const range = hypot2(ship.position.x - p.x, ship.position.z - p.z)
      const lead = range - hypot2(out.aim.x - p.x, out.aim.z - p.z)
      out.releaseRange = throwRange + lead
      out.lockRange = out.releaseRange + settle
      out.egressRange = out.lockRange + turns
      return
    }
    const speed = hypot2(v.x, v.z)
    const range = hypot2(ship.position.x - p.x, ship.position.z - p.z)
    shipAt(ship, speed > MIN_ERROR ? range / speed : 0, out.aim)
    out.releaseRange = 0
    out.lockRange = settle
    out.egressRange = settle + turns
  },

  shouldRelease(self, ship) {
    return shouldRelease(self, ship, drag, solveDt)
  },
  }
}

/** 目前上場的那一份。 */
export const BOMB_PROFILE = makeBombProfile()

// ── 戰鬥機的掛彈掃射 ─────────────────────────────────────────────────

/**
 * 距離多近才把瞄準點換成落彈解，m。**斜距。**
 *
 * 【它是保險栓，不是投彈條件】投不投由 `shouldRelease` 那條窗決定。這個
 * 上限擋的是「數學上成立但戰術上很蠢」的解 —— 平飛在三公里外就找得到一個
 * 落點對得上的姿態，那一趟等於遠遠丟出去，而這個戰法要的是衝進去。
 *
 * 【下限不在這裡】掃射的 `SHIP_BREAK_RANGE` 一到就交還瞄準點，脫離優先。
 *
 * **起始值，由試飛裁定。**
 */
export const BOMB_AIM_RANGE = 1000

/**
 * 對地面目標時的同一個上限，m。**比對船遠。**
 *
 * 【為什麼】對地掃射的進場是低空滑降，一公里處只剩兩百公尺高 —— 那個高度與
 * 速度下炸彈要往前拋一公里多，放得中的地方在一公里半左右，1,000 m 才接手的話
 * 整趟都已經太近、落點永遠在車的後面。**起始值，由試飛裁定。**
 */
export const GROUND_BOMB_AIM_RANGE = 2000

/**
 * 落點離目標在「真空速 × 這麼多秒」之內就保持正飛（`Command.upright`），s。
 *
 * 看的是落點不是距離：放彈點隨高度、速度、俯衝角從幾百公尺跑到兩公里多，固定
 * 距離不是太早綁住（回頭的轉彎被限在 80° 坡度、只能推頭）就是太晚放平。機頭
 * 沒對準時落點離目標很遠，所以轉向不受限。**起始值，由試飛裁定。**
 */
export const BOMB_UPRIGHT_LEAD = 1

/**
 * 落彈點瞄準的狀態。**由 `AiController` 持有**，與 `StrikeState` 同一個性質。
 */
export interface BombAimState {
  /** 修正後的瞄準方向，單位向量。`active` 為 false 時內容沒有意義 */
  readonly aim: Vector3
  /** 這一步要不要放。呼叫端寫進 `Command.bombing` */
  release: boolean
  /** 這一拍有沒有接手瞄準點 */
  active: boolean
  /** 落點這一拍在不在窗內（`shouldRelease` 那一個窗）。`release` 是它的子集 */
  inWindow: boolean
  /** 這一趟已經抽過放手深度（`decideRelease`） */
  armed: boolean
  /** 這一趟的放手深度。`armed` 為 false 時沒有意義 */
  scale: number
  /** 上一個決策拍的「目標 − 落點」，估落點的移動速度用。`hasPrev` 為 false 時沒有意義 */
  hasPrev: boolean
  prevEx: number
  prevEz: number
  /**
   * 上面那些記憶屬於哪一個目標、哪一個瞄點。換了的話兩拍的「目標 − 落點」差的是
   * 兩個目標的距離，當成落點速度會掃過整個窗、當場放掉
   */
  prevTarget: StrikeTarget | null
  prevAimPoint: Vector3 | null
  /** 要不要保持正飛（`BOMB_UPRIGHT_LEAD`）。呼叫端寫進 `Command.upright` */
  upright: boolean
  /** 這一趟放過了（記憶規則與 `armed` 相同） */
  released: boolean
  /** 這一拍落點越過了目標，而這一趟一顆都沒放：錯過了。呼叫端據此離場 */
  missed: boolean
  /**
   * 這個決策拍 `stepBombAim` 跑過了。控制器在決策拍開頭清掉；攻擊流程沒跑的話，`emit`
   * 對鎖定目標補跑一次沒有瞄準律的判斷（`judgeLockedBomb`）。一拍只解算一次
   */
  fresh: boolean
  /**
   * 排定的放手還要等幾秒；−1 = 沒有排定。`stepBombReleaseWait` 每步倒數，到了把
   * `release` 設成 true。下一個決策拍重算
   */
  releaseWait: number
}

export function createBombAim(): BombAimState {
  return {
    aim: new Vector3(), release: false, active: false, inWindow: false,
    armed: false, scale: 0, hasPrev: false, prevEx: 0, prevEz: 0, prevTarget: null, prevAimPoint: null,
    upright: false, released: false, missed: false, fresh: false, releaseWait: -1,
  }
}

/**
 * 每個物理步呼叫一次：排定的放手時刻到了就把 `release` 設成 true（`stepBombAim` 的
 * 「排定放手時刻」）。
 *
 * 熱路徑：不配置。
 */
export function stepBombReleaseWait(s: BombAimState, dt: number): void {
  if (s.releaseWait < 0) return
  // 【排程跟著目標】倒數跨物理步，期間目標可能被別人打掉；不取消的話會對著空地放
  if (s.prevTarget === null || !s.prevTarget.alive) {
    s.releaseWait = -1
    return
  }
  s.releaseWait -= dt
  if (s.releaseWait <= 0) {
    s.releaseWait = -1
    s.release = true
  }
}

export function resetBombAim(s: BombAimState): void {
  s.aim.set(0, 0, 0)
  s.release = false
  s.active = false
  s.inWindow = false
  s.armed = false
  s.hasPrev = false
  s.prevTarget = null
  s.prevAimPoint = null
  s.upright = false
  s.released = false
  s.missed = false
  s.fresh = false
  s.releaseWait = -1
}

/** 修正量的角度上限，rad。 */
const AIM_CLAMP = 30 * DEG

const NOSE = /* @__PURE__ */ new Vector3()

/** 目標在機頭前方 `turnFrontCone` 之內嗎。`dx, dy, dz` 是到目標的向量，`range` 是它的長度 */
export function noseToward(self: Aircraft, dx: number, dy: number, dz: number, range: number): boolean {
  const n = NOSE.set(0, 0, -1).applyQuaternion(self.state.orientation)
  return n.x * dx + n.y * dy + n.z * dz >= range * Math.cos(DEFAULT_STEER.turnFrontCone)
}

/** 低於 `holdHeight` 時瞄準的最小仰角，rad：掉到 0 m 時的值，往上線性減到 0 */
const HOLD_CLIMB = 6 * DEG

/**
 * 推進一步：算出「把落點推到船上」要往哪飛，以及現在放不放得中。
 *
 * ## 瞄準律
 *
 * 落點在自己前方 `throw` 處，而瞄準點轉 θ 會讓落點移動約 `θ × throw`。
 * 所以要把落點移動 `err`，瞄準點就轉 `err / throw` —— 把那個小向量加到
 * 視線的單位向量上即可。
 *
 * **每一拍都從視線重算，不是在上一拍的指令上疊加。** 疊加的話指令角度會
 * 每格滾雪球（`ai/steer.ts` 的 `unloadAim` 記過那個實測：4 秒由 −27° 跑到
 * −56°）。從視線重算讓它是當前狀態的純函數。
 *
 * 【俯衝是它自己長出來的，不是規則寫的】太高太平時前拋遠大於距離，落點
 * 落在船的另一邊，修正量於是一路把機首往下壓 —— 直到前拋縮到與距離相等。
 *
 * @param loaded 艙裡還有東西嗎。空了就把瞄準點交還給機槍
 * @param decide 這一步是不是決策拍。**解算只在決策拍跑**（一次 170 µs）
 * @param range 斜距多近才接手，m。對船 `BOMB_AIM_RANGE`、對地 `GROUND_BOMB_AIM_RANGE`
 * @param nearEnough 落點離目標這麼近也算在窗內，m；0 = 只看艦體的窗。**對地用** ——
 *   車只有幾公尺寬，照車身算的窗 AI 幾乎瞄不進去，而爆風有三十公尺
 * @param innerScale 內窗是窗的幾倍（`drawReleaseScale`）
 * @param minHeight 第一顆放手時離目標至少要這麼高，m。快要低於它時算最後機會
 * @param salvoSeconds 這一串從第一顆到最後一顆要幾秒
 * @param salvoFloor 最後一顆放手時離目標至少要這麼高，m（`AI_RELEASE_FLOOR`）
 * @param holdHeight 落點還沒到目標時不低於這個高度，m；0 = 不守。**對地用** —— 瞄準律
 *   沿視線滑向目標，落點要貼到地面附近才碰得到車，那時已經低於 `minHeight`、整趟放不出來
 * @param steered 攻擊流程在帶著瞄準律。false = 只判斷放不放（不寫瞄準、不抽外窗），
 *   掃過的落點要打得到目標本身才放
 * @param strictRadius `steered` 為 false 時：> 0 = 落點離目標中心這麼近（對地：殺傷半徑），
 *   m；0 = 落點在艦體盒內（對艦）
 *
 * 熱路徑：不配置。不修改 `self`，也不修改 `ship`。
 */
export function stepBombAim(
  state: BombAimState, self: Aircraft, ship: StrikeTarget,
  loaded: boolean, decide: boolean, aimPoint: Vector3 | null = null,
  range = BOMB_AIM_RANGE, nearEnough = 0, innerScale = SHIP_INNER_SCALE, minHeight = 0,
  salvoSeconds = 0, salvoFloor = 0, holdHeight = 0, steered = true, strictRadius = 0,
): void {
  if (!decide) return
  state.fresh = true
  state.active = false
  state.release = false
  state.releaseWait = -1
  state.inWindow = false
  state.upright = false
  state.missed = false
  // 【這一趟的記憶只活過同一個目標、連續解得出來的拍】任何一個早退都等於這一趟斷了
  const same = state.prevTarget === ship && state.prevAimPoint === aimPoint
  const hadPrev = state.hasPrev && same
  const wasArmed = state.armed && same
  const wasReleased = state.released && same
  state.hasPrev = false
  state.armed = false
  state.released = false
  state.prevTarget = ship
  state.prevAimPoint = aimPoint
  if (!loaded) return

  // 【瞄船身上的那一點】`aimPoint` 是艦體座標（`ShipClass.aimPoints`），轉進
  // 世界之後瞄準、落彈面與放手的窗都以它為準；沒給就是船心與甲板
  const off = aimPoint === null
    ? AIM_OFFSET.set(0, 0, 0)
    : AIM_OFFSET.copy(aimPoint).applyQuaternion(ship.orientation)
  const p = self.state.position
  const dx = ship.position.x + off.x - p.x
  const dy = ship.position.y + off.y - p.y
  const dz = ship.position.z + off.z - p.z
  const slant = Math.sqrt(dx * dx + dy * dy + dz * dz)
  const v = self.state.velocity
  const lead = hypot3(v.x, v.y, v.z) * BOMB_UPRIGHT_LEAD
  // 【上限與下限】進到拉起距離就交還 —— 脫離要背離船並爬升，這一層若還在寫
  // 瞄準點，飛機會被拉回船上撞上去。上限多解 `lead` 那一段：放彈只在 `range`
  // 之內，而機翼要在放彈前 `BOMB_UPRIGHT_LEAD` 秒就放平
  if (slant > range + lead || slant < SHIP_BREAK_RANGE || slant < MIN_ERROR) return

  START.x = p.x; START.y = p.y; START.z = p.z
  START.vx = v.x; START.vy = v.y; START.vz = v.z
  deckY = aimPoint === null ? ship.impactY : ship.position.y + off.y
  if (drag <= 0 || !solveImpact(START, drag, DECK, solveDt, HIT, deckY)) return

  const at = shipAt(ship, HIT.seconds, S.v[0]!)
  at.x += off.x
  at.z += off.z
  const ex = at.x - HIT.x
  const ez = at.z - HIT.z
  state.upright = Math.sqrt(ex * ex + ez * ez) <= lead
  // 【沿航向的「目標 − 落點」】正 = 落點還沒到目標。前一拍用此刻的航向量，只看正負號
  const hv = hypot2(v.x, v.z)
  const hx = hv > MIN_ERROR ? v.x / hv : 0
  const hz = hv > MIN_ERROR ? v.z / hv : 0
  const along = ex * hx + ez * hz
  // 【錯過＝落點越過目標一段】門檻是前拋距離的 `MISS_OVERSHOOT` 倍：一越過就算的話，
  // 擦邊而過的一趟馬上離場；飛到目標頭上（越過一整段前拋）又拖太久
  const throwRange = hypot2(HIT.x - p.x, HIT.z - p.z)
  const overshoot = -throwRange * MISS_OVERSHOOT
  const crossed = hadPrev && state.prevEx * hx + state.prevEz * hz > overshoot && along <= overshoot
  // 【落點的移動速度用前後兩拍量】俯衝時前拋一路縮短，落點每秒只前進三、四十公尺，
  // 遠慢於飛機。第一拍沒有前一拍，退回「落點跟著飛機走」（與 `shouldRelease` 同一個假設）
  let wx = -v.x
  let wz = -v.z
  if (hadPrev) {
    wx = (ex - state.prevEx) / DECIDE_SECONDS
    wz = (ez - state.prevEz) / DECIDE_SECONDS
  }
  state.hasPrev = true
  state.prevEx = ex
  state.prevEz = ez
  // 瞄準帶外只綁坡度：不接手瞄準點、不放。前一拍的落點照記，進帶第一拍就有落點速度
  if (slant > range) return
  state.armed = wasArmed

  // 掃過這一拍：取樣點與 `sweptInsideWindow` 相同
  const depthNow = windowDepth(ship, ex, ez, nearEnough)
  const depth1 = windowDepth(ship, ex + wx * SWEEP_T1, ez + wz * SWEEP_T1, nearEnough)
  const depth2 = windowDepth(ship, ex + wx * SWEEP_T2, ez + wz * SWEEP_T2, nearEnough)
  const depthSwept = Math.min(depthNow, depth1, depth2)
  const depthNext = windowDepth(ship, ex + wx * DECIDE_SECONDS, ez + wz * DECIDE_SECONDS, nearEnough)
  state.inWindow = depthSwept <= 1

  // 【最後一顆另看一個下限】連投每顆隔 `salvoSeconds` 的一部分，俯衝中最後一顆放手時
  // 已經低了一截；低於 `World` 暫停連投的高度（`salvoFloor`）的話，那一顆卡在艙裡、拉起
  // 之後才拋出去。多算一拍是命令到 `World` 之間的延遲
  const height = -dy
  const lastHeight = height + Math.min(0, v.y) * (salvoSeconds + DECIDE_SECONDS)
  // 【看兩拍】俯衝還在變陡，下一拍真正掉的比 `v.y × 一拍` 多；剛好卡在邊上的話，這一拍
  // 判「還來得及」、下一拍已經低於下限，整趟白飛。多看一拍，最多早一拍放
  const drop = v.y * 2 * DECIDE_SECONDS
  const mustGo = height + drop < minHeight || lastHeight + drop < salvoFloor
    || hypot3(dx - v.x * DECIDE_SECONDS, dy - v.y * DECIDE_SECONDS, dz - v.z * DECIDE_SECONDS)
      < SHIP_BREAK_RANGE
    // 【防墜快接管只在落點已經越過目標時算最後機會】落點還沒到目標的話，拉起會把落點
    // 往前推、掃過目標 —— 那一刻由放手判斷接住（拉起中照樣判斷），不必在窗緣先放
    || (safetyTakesOver(self, height) && along <= 0)
  // 種子：位置取整公尺（`torpedoAimAlong` 同一個手法）
  const seed = Math.imul(Math.round(p.x) ^ Math.imul(Math.round(p.z), 0x9e3779b1), 0x85ebca6b)
  const heightOk = height >= minHeight && lastHeight >= salvoFloor
  // 【排定放手時刻】判斷的是「這一拍之內會不會掃過」，掃過的是第幾個取樣就等到那一刻
  // 再放。當下就放的話炸彈落在當下的落點：拉起中落點每秒移動幾百公尺，早 0.067 秒
  // 就偏五、六十公尺。**高度下限以放手那一刻量**：等待中還在往下掉
  const sink = Math.min(0, v.y)
  let wait = -1
  if (steered) {
    if (decideRelease(state, depthSwept, depthNow, depthNext, mustGo, innerScale, seed) && heightOk) {
      const s = state.scale
      wait = depthNow <= s || mustGo ? 0 : depth1 <= s ? SWEEP_T1 : depth2 <= s ? SWEEP_T2 : 0
      // 等到那一刻已經低於下限：此刻放（此刻還在窗內、高度夠）
      if (height + sink * wait < minHeight || lastHeight + sink * wait < salvoFloor) wait = 0
    }
  } else if (heightOk) {
    // 【沒有瞄準律：掃過的落點要打得到】沒人把落點推向中心，「最接近的一刻」可能只是
    // 切過窗緣。**以目標本身量**：誤差 `ex, ez` 是對瞄點量的，而窗的大小是整艘船
    for (let k = 0; k <= 2 && wait < 0; k++) {
      const t = k === 0 ? 0 : k === 1 ? SWEEP_T1 : SWEEP_T2
      if (height + sink * t < minHeight || lastHeight + sink * t < salvoFloor) break
      const cx = ex - off.x + wx * t
      const cz = ez - off.z + wz * t
      if (strictRadius > 0 ? Math.sqrt(cx * cx + cz * cz) <= strictRadius : insideWindow(ship, cx, cz, 1, 1)) wait = t
    }
  }
  state.release = wait === 0
  state.releaseWait = wait > 0 ? wait : -1
  state.released = wasReleased || wait >= 0
  state.missed = crossed && !state.released
  if (!steered) return
  // 【目標還沒轉到前方就不接手】回頭是水平轉（`holdTurnLevel`）。這裡把瞄準換成指向地面
  // 目標的話，飛機會一邊轉一邊往下栽，對準時已經低於放手的高度下限，整趟投不出去
  if (!noseToward(self, dx, dy, dz, slant)) return
  const aim = state.aim.set(dx / slant, dy / slant, dz / slant)
  if (throwRange > MIN_ERROR) {
    // 【夾住修正量】前拋很短時（貼著船、機首朝下）除法會炸開，而一個
    // 90° 的修正只會讓飛機翻過去。夾在 30° 之內，收斂交給下一拍
    const scale = Math.min(1, (AIM_CLAMP * throwRange) / Math.max(Math.sqrt(ex * ex + ez * ez), MIN_ERROR))
    aim.x += (ex / throwRange) * scale
    aim.z += (ez / throwRange) * scale
    aim.normalize()
  }
  // 【守高度】落點還沒到目標就照視線往下滑的話，碰到目標時已經太低。低於 `holdHeight`
  // 時瞄準至少平飛，越低越往上拉；落點到了目標才交回瞄準律往下壓
  if (height < holdHeight && along > 0) {
    const minPitch = HOLD_CLIMB * Math.min(1, (holdHeight - height) / holdHeight)
    const sinMin = Math.sin(minPitch)
    const level = hypot2(aim.x, aim.z)
    if (aim.y < sinMin && level > MIN_ERROR) {
      const k = Math.cos(minPitch) / level
      aim.set(aim.x * k, sinMin, aim.z * k)
    }
  }
  state.active = true
}
