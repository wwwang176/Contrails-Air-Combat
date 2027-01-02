import { Vector3 } from 'three'
import type { Ship } from '../world/ships'
import type { GroundFires } from './groundFires'
import { FIRE_SECONDS, type ShipFires } from './shipFires'
import type { SmokeVolume } from './smokeVolume'

/**
 * 把地面與船上的火點接到立體煙柱。擠在一起的火點共用一根，火點越多柱子越大；
 * 柱子用完時，附近也沒有可以併的，那一處照舊用平面的煙（`covered` 是 0）。
 */
type Columns = Pick<SmokeVolume, 'burn' | 'carry' | 'feed' | 'resize' | 'columns'>

/** 多近的火併成一根，m。柱子用完時放寬到 `JOIN_FAR` */
const JOIN = 22, JOIN_FAR = 60
/** 一處火的大小：地面、船上。0.45 = 煙柱約 215 m 高、0.8 = 約 255 m */
const GROUND_SIZE = 0.45, SHIP_SIZE = 0.8
/** 併在一起的火點讓柱子最多大幾倍 */
const MOST = 1.6
/** 大小與船速跟上目標的時間常數，s */
const EASE = 1.5
/** 久燒的煙多久沒再報就熄，s。報的間隔是 `groundBattle.ts` 的 `BURN_EVERY`，要比它長得多 */
const HOLD = 2
const NONE = -1, FLAT = -2

const P = /* @__PURE__ */ new Vector3()

export function createVolumeFires(volume: Columns, ground: GroundFires, ship: ShipFires) {
  /** 每一處火用哪一根柱子 */
  const groundOf = new Int16Array(ground.capacity).fill(NONE), shipOf = new Int16Array(ship.capacity).fill(NONE)
  /** 上一幀還剩幾秒。變多了就是這一格換成新的火 */
  const groundLeft = new Float64Array(ground.capacity), shipLeft = new Float64Array(ship.capacity)
  const covered = { ground: new Uint8Array(ground.capacity), ship: new Uint8Array(ship.capacity) }
  const n = volume.columns
  /** 每一根柱子：有沒有在用、在哪艘船上（−1 = 地面）、位置（船上的是艦體座標）、大小 */
  const used = new Uint8Array(n), owner = new Int16Array(n), size = new Float64Array(n)
  const px = new Float64Array(n), py = new Float64Array(n), pz = new Float64Array(n)
  const wx = new Float64Array(n), wz = new Float64Array(n), vx = new Float64Array(n), vz = new Float64Array(n)
  const count = new Uint16Array(n), left = new Float64Array(n), hold = new Float64Array(n)
  let born = 0

  function nearest(who: number, x: number, z: number, reach: number): number {
    let best = NONE, most = reach * reach
    for (let i = 0; i < n; i++) {
      if (used[i] === 0 || owner[i] !== who) continue
      const d = (px[i]! - x) ** 2 + (pz[i]! - z) ** 2
      if (d < most) { most = d; best = i }
    }
    return best
  }

  /** (x, y, z) 是這處火自己的座標，(at) 是世界座標，`age` 是已經燒了幾秒 */
  function assign(who: number, x: number, y: number, z: number, at: Vector3, age: number): number {
    const near = nearest(who, x, z, JOIN)
    if (near !== NONE) return near
    const base = who < 0 ? GROUND_SIZE : SHIP_SIZE, i = volume.burn(at.x, at.y, at.z, base, 1, ++born, age)
    if (i < 0) {
      const far = nearest(who, x, z, JOIN_FAR)
      return far === NONE ? FLAT : far
    }
    used[i] = 1; hold[i] = 0; owner[i] = who; size[i] = base
    px[i] = x; py[i] = y; pz[i] = z
    wx[i] = at.x; wz[i] = at.z; vx[i] = vz[i] = 0
    return i
  }

  function reset(): void {
    groundOf.fill(NONE); shipOf.fill(NONE)
    covered.ground.fill(0); covered.ship.fill(0)
    used.fill(0)
  }

  return {
    /** 1 = 這一處的煙由立體柱子負責，平面的不必再冒 */
    covered,
    reset,
    /**
     * 久燒的煙（戰場上的煙柱、悶燒的殘骸）：每隔一小段時間報一次，沒再報就熄。附近已經有柱子就接著用，
     * 地面火燒完交棒給它時煙不會斷。`age` 是新開的柱子已經燒了幾秒。回 false = 柱子用完，呼叫端放平面的
     */
    keep(x: number, y: number, z: number, age: number): boolean {
      P.set(x, y, z)
      const i = assign(-1, x, y, z, P, age)
      if (i < 0) return false
      hold[i] = HOLD
      return true
    },
    /** 每幀一次，排在兩支火點的 step 之前 */
    sync(ships: readonly Ship[], dt: number): void {
      count.fill(0); left.fill(0)
      for (let k = 0; k < ground.capacity; k++) {
        if (ground.live[k] === 0) { groundOf[k] = NONE; covered.ground[k] = 0; continue }
        const now = ground.left[k]!
        if (groundOf[k] === NONE || now > groundLeft[k]!) {
          P.set(ground.x[k]!, ground.y[k]!, ground.z[k]!)
          groundOf[k] = assign(-1, P.x, P.y, P.z, P, FIRE_SECONDS - now)
        }
        groundLeft[k] = now
        const i = groundOf[k]!
        covered.ground[k] = i >= 0 ? 1 : 0
        if (i >= 0) { count[i]!++; left[i] = Math.max(left[i]!, now) }
      }
      for (let k = 0; k < ship.capacity; k++) {
        const s = ship.ship[k] === -1 ? undefined : ships[ship.ship[k]!]
        if (s === undefined) { shipOf[k] = NONE; covered.ship[k] = 0; continue }
        const now = ship.left[k]!
        if (shipOf[k] === NONE || now > shipLeft[k]!) {
          P.set(ship.x[k]!, ship.y[k]!, ship.z[k]!).applyQuaternion(s.orientation).add(s.position)
          shipOf[k] = assign(ship.ship[k]!, ship.x[k]!, ship.y[k]!, ship.z[k]!, P, FIRE_SECONDS - now)
        }
        shipLeft[k] = now
        const i = shipOf[k]!
        covered.ship[k] = i >= 0 ? 1 : 0
        if (i >= 0) { count[i]!++; left[i] = Math.max(left[i]!, now) }
      }
      const k = Math.min(1, dt / EASE)
      for (let i = 0; i < n; i++) {
        if (used[i] === 0) continue
        if (hold[i]! > 0) { count[i]!++; left[i] = Math.max(left[i]!, hold[i]!); hold[i]! -= dt }
        // 沒有火點了就熄；煙還在往上收，柱子要等它散完才會空出來
        volume.feed(i, count[i] === 0 ? 0 : left[i]!)
        const s = owner[i]! < 0 ? undefined : ships[owner[i]!]
        if (count[i] === 0 || (owner[i]! >= 0 && s === undefined)) { used[i] = 0; continue }
        const base = s === undefined ? GROUND_SIZE : SHIP_SIZE
        size[i]! += (base * Math.min(MOST, Math.cbrt(count[i]!)) - size[i]!) * k
        volume.resize(i, size[i]!)
        if (s === undefined || dt <= 0) continue
        P.set(px[i]!, py[i]!, pz[i]!).applyQuaternion(s.orientation).add(s.position)
        vx[i]! += ((P.x - wx[i]!) / dt - vx[i]!) * k; vz[i]! += ((P.z - wz[i]!) / dt - vz[i]!) * k
        wx[i] = P.x; wz[i] = P.z
        // 沉船斜下去，火點會沒入水中：剩下的油在水面上燒
        volume.carry(i, P.x, Math.max(0, P.y), P.z, vx[i]!, vz[i]!)
      }
    },
  }
}
