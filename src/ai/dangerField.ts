import { Vector3 } from 'three'
import type { Aircraft } from '../aircraft/Aircraft'
import { bestSustainedTurnSpeedCached, specificExcessPower } from '../analysis/envelope'
import { G0, hypot2 } from '../core/math'
import { SHIP_AA_ARC_DEFAULTS } from '../world/shipAA'
import { FLAK_WOBBLE_AMPLITUDE, SHIP_WOBBLE_AMPLITUDE, type GunPlatform, type ShipGunSpec } from '../world/shipGuns'

/** 危險錐體的旋鈕；展示與量測可以就地改，正式流程不改 */
export const CONES = {
  /** 錐體多長，m；此刻的半張角與每過一秒張開多少，度 */
  range: 1400, angle: 30, widen: 20,
  /** 只記多遠以內的敵機，m */
  look: 3000,
  /** 沿路每隔幾秒看一次、最多看到幾秒後；再久就猜不準他會指哪裡 */
  step: 1, until: 6,
}
/** 防空區的旋鈕：每一座砲的整個射界，越靠近越危險 */
export const FLAK_ZONES = {
  /** 一座砲對飛機每秒的期望傷害（`gunPower`）到這個數，危險程度算 1；5 吋砲約 0.5 */
  power: 37,
  /** 再弱的砲至少多危險。小砲打不太到橫越的飛機，但迎著它飛還是會中彈 */
  least: 0.05,
  /** 直射彈要離飛機中心多近才算打中，m */
  body: 5,
  /** 進到射程外這麼遠就開始記，m：推算十幾秒會飛這麼遠 */
  margin: 2500,
}
/** 最多記幾座砲；每一座存位置、射程、危險程度、射界的軸與半角餘弦 */
const GUNS = 24, GUN_SIZE = 9
const MUZZLE = new Vector3(), AXIS = new Vector3()

/**
 * 一座砲在射程一半的地方，對直直飛過的飛機每秒的期望傷害：單發傷害 × 射速 × 炸得到的比例。
 *
 * 【為什麼不看口徑】同樣是重砲，射控、射速與一朵雲的大小差很多：有雷達射控的 90 mm 比
 * 5 吋艦砲還會打死人
 */
export function gunPower(s: ShipGunSpec): number {
  const burst = s.maxFuse > 0, middle = s.muzzleVelocity * (burst ? s.maxFuse : s.life) / 2
  const wide = burst ? s.burstRadius : FLAK_ZONES.body
  // 引信的前後誤差與瞄準搖晃的平均值，合起來是平均偏多遠
  const miss = hypot2(middle * s.fuseError / 2, middle * (burst ? FLAK_WOBBLE_AMPLITUDE : SHIP_WOBBLE_AMPLITUDE) * 0.6)
  return (burst ? s.burstDamage : s.damage) * s.roundsPerMinute / 60 * wide * wide / (wide * wide + miss * miss)
}

/** 最多記最近的幾架；照他們此刻的轉彎往前推幾秒，之後停在那裡 */
const COUNT = 5, AHEAD = 3
/** 每一架每一秒存六個數：位置、航向 */
const SIZE = 6 * (AHEAD + 1)
const UP = new Vector3(), DIR = new Vector3(), POS = new Vector3()

/**
 * 附近哪裡危險，`at` 查一個點。敵機算機頭前方的錐體，敵方防空砲算整個射界。
 *
 * 每一架已發現的敵機，機頭前方各有一個危險錐體：越靠近他、越靠近正中間越危險，
 * 外面與他背後是 0。往後推算時照他此刻的轉彎移動，而且越久越寬。
 *
 * 【為什麼照轉彎又要張開】纏鬥時人人都在轉。假設他們直直飛的話，三秒後錐體擺的位置
 * 跟亂猜一樣，躲的都是空的地方。
 *
 * 【少了整個錐體會怎樣】離開、防禦、挑目標都只看正在交手的那一架，會為了躲他飛進旁邊
 * 另一架的槍口。正在交手的那一架不算在這裡：他會追著我轉，各招自己仔細推算。
 */
export class DangerField {
  private readonly planes: (Aircraft | null)[] = Array.from({ length: COUNT }, () => null)
  private readonly ranges = new Float64Array(COUNT)
  private readonly track = new Float64Array(COUNT * SIZE)
  private readonly guns = new Float64Array(GUNS * GUN_SIZE)
  size = 0
  gunCount = 0

  clear(): void { this.size = 0; this.gunCount = 0; this.planes.fill(null) }

  /** 記一艘船或一座砲位上還能打的防空砲；`p` 是我的位置 */
  addGuns(platform: Pick<GunPlatform, 'guns' | 'position' | 'orientation'>, p: Vector3): void {
    for (const gun of platform.guns) {
      if (!gun.alive) continue
      const s = gun.spec, reach = s.muzzleVelocity * (s.maxFuse > 0 ? s.maxFuse : s.life)
      MUZZLE.copy(gun.zone.position).applyQuaternion(platform.orientation).add(platform.position)
      if (MUZZLE.distanceTo(p) > reach + FLAK_ZONES.margin) continue
      const g = this.guns, power = Math.max(FLAK_ZONES.least, gunPower(s) / FLAK_ZONES.power)
      let slot = this.gunCount
      if (slot < GUNS) this.gunCount++
      else {
        // 【記滿了，強的換掉最弱的】一支艦隊的小砲就佔得滿，5 吋砲會記不到
        slot = 0
        for (let i = 1; i < GUNS; i++) if (g[i * GUN_SIZE + 4]! < g[slot * GUN_SIZE + 4]!) slot = i
        if (g[slot * GUN_SIZE + 4]! >= power) continue
      }
      const o = slot * GUN_SIZE
      g[o] = MUZZLE.x; g[o + 1] = MUZZLE.y; g[o + 2] = MUZZLE.z; g[o + 3] = reach
      g[o + 4] = power
      AXIS.copy(gun.axis).applyQuaternion(platform.orientation)
      g[o + 5] = AXIS.x; g[o + 6] = AXIS.y; g[o + 7] = AXIS.z
      g[o + 8] = Math.cos((s.halfAngleDeg ?? SHIP_AA_ARC_DEFAULTS[gun.zone.tier].halfAngleDeg) * Math.PI / 180)
    }
  }

  /**
   * (x, y, z) 在防空區裡多危險，各座相加。
   *
   * 【不看砲口此刻朝哪】砲會轉過來，射界裡每個方向一樣危險；射界外是死角，算 0
   */
  flak(x: number, y: number, z: number): number {
    const g = this.guns
    let sum = 0
    for (let o = 0; o < this.gunCount * GUN_SIZE; o += GUN_SIZE) {
      const dx = x - g[o]!, dy = y - g[o + 1]!, dz = z - g[o + 2]!, range = Math.sqrt(dx * dx + dy * dy + dz * dz), share = range / g[o + 3]!
      if (share < 1 && dx * g[o + 5]! + dy * g[o + 6]! + dz * g[o + 7]! >= range * g[o + 8]!) sum += (1 - share) * g[o + 4]!
    }
    return sum
  }

  /** 記一架，留最近的幾架。全部記完要呼叫 `ready` */
  add(enemy: Aircraft, range: number): void {
    if (range > CONES.look) return
    let i = this.size
    while (i > 0 && this.ranges[i - 1]! > range) i--
    if (i >= COUNT) return
    for (let k = Math.min(this.size, COUNT - 1); k > i; k--) {
      this.planes[k] = this.planes[k - 1]!; this.ranges[k] = this.ranges[k - 1]!
    }
    this.planes[i] = enemy; this.ranges[i] = range
    if (this.size < COUNT) this.size++
  }

  /** 附近（`CONES.look` 以內）已發現的敵機戰鬥機，除了 `target` 沒有別架 */
  alone(target: Aircraft): boolean {
    for (let i = 0; i < this.size; i++) if (this.planes[i] !== target) return false
    return true
  }

  /** 算好每一架接下來幾秒在哪裡、指著哪裡 */
  ready(): void {
    const dt = 0.5
    for (let i = 0; i < this.size; i++) {
      const s = this.planes[i]!.state, speed = Math.max(1, s.velocity.length())
      POS.copy(s.position); DIR.copy(s.velocity).divideScalar(speed)
      // 升力加重力，扣掉沿航跡的分量，除以速度 = 航跡每秒轉多少
      const n = this.planes[i]!.diag.loadFactor
      UP.set(0, 1, 0).applyQuaternion(s.orientation).multiplyScalar(n * G0)
      UP.y -= G0
      UP.addScaledVector(DIR, -UP.dot(DIR)).divideScalar(speed)
      const rate = UP.length()
      if (rate > 1e-3) UP.divideScalar(rate)
      const c = Math.cos(rate * dt), k = Math.sin(rate * dt)
      for (let t = 0; t <= AHEAD; t++) {
        const o = i * SIZE + t * 6, a = this.track
        a[o] = POS.x; a[o + 1] = POS.y; a[o + 2] = POS.z; a[o + 3] = DIR.x; a[o + 4] = DIR.y; a[o + 5] = DIR.z
        for (let half = 0; half < 2; half++) {
          const x = DIR.x, y = DIR.y, z = DIR.z
          DIR.multiplyScalar(c).addScaledVector(UP, k)
          UP.multiplyScalar(c); UP.x -= x * k; UP.y -= y * k; UP.z -= z * k
          POS.addScaledVector(DIR, speed * dt)
        }
      }
    }
  }

  /** `t` 秒後在世界座標 (x, y, z) 有多危險，各架相加；`skip` 是正在交手的那一架 */
  at(x: number, y: number, z: number, t: number, skip: Aircraft | null): number {
    let sum = this.gunCount > 0 ? this.flak(x, y, z) : 0
    if (t > CONES.until + 1e-6) return sum
    const wide = Math.min(90, CONES.angle + CONES.widen * t), a = this.track, when = Math.min(AHEAD, Math.round(t))
    for (let i = 0; i < this.size; i++) {
      if (this.planes[i] === skip) continue
      const o = i * SIZE + when * 6
      const dx = x - a[o]!, dy = y - a[o + 1]!, dz = z - a[o + 2]!, range = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (range > CONES.range || range < 1) continue
      const facing = (dx * a[o + 3]! + dy * a[o + 4]! + dz * a[o + 5]!) / range
      if (facing <= 0) continue
      const angle = Math.acos(Math.min(1, facing)) * 180 / Math.PI
      if (angle < wide) sum += (1 - angle / wide) * (1 - range / CONES.range)
    }
    return sum
  }
}

/** 挑目標時打不打得起來的旋鈕 */
export const PICK = {
  /** 爬上去、追上去、沿路在別人槍口前，各一秒算幾秒 */
  climb: 0.5, chase: 0.25, danger: 2,
  /** 沿路最多看幾秒；追不上時最多算幾秒 */
  ahead: 6, most: 40,
  /** 多花這麼多秒，評分剩一半 */
  half: 12,
}

/**
 * 打這一架要多花幾秒：爬到他的高度、追上他、沿路在別的敵機槍口前。只拿來比哪一架比較
 * 好打，不決定要不要打。不看他受傷沒有。
 */
export function pickSeconds(self: Aircraft, enemy: Aircraft, cones: DangerField): number {
  const p = self.state.position, q = enemy.state.position, v = self.state.velocity, e = enemy.state.velocity
  const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, range = Math.max(1, Math.sqrt(dx * dx + dy * dy + dz * dz))
  const best = bestSustainedTurnSpeedCached(self.spec, p.y), mine = Math.max(v.length(), best)
  let seconds = 0
  // 比最佳轉彎速度多出來的速度可以直接換高度，剩下的才要爬
  const climb = dy - (mine * mine - best * best) / (2 * G0)
  if (climb > 0) seconds += Math.min(PICK.most, climb / Math.max(5, specificExcessPower(self.spec, p.y, best * 1.1, 1))) * PICK.climb
  const closing = Math.max(1, mine - (e.x * dx + e.y * dy + e.z * dz) / range)
  seconds += Math.min(PICK.most, Math.max(0, range / closing - range / mine)) * PICK.chase
  const time = Math.min(PICK.ahead, range / mine)
  for (let t = CONES.step; t <= time; t += CONES.step) {
    const f = mine * t / range
    seconds += cones.at(p.x + dx * f, p.y + dy * f, p.z + dz * f, t, enemy) * CONES.step * PICK.danger
  }
  return seconds
}
