import { Color, DynamicDrawUsage, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three'
import { MAX_MOUNTS, mountDirection, type Battery } from '../weapons/types'
import { MAX_TURRETS, turretMuzzle, wobbleBasis, type Turret } from '../weapons/turret'
import { BARREL_SPACING, TURRET_FLASH_SECONDS } from '../world/turrets'
import { FLASH_SECONDS } from '../weapons/muzzleFlash'
import { createFlareSeeds, createMuzzleMaterial, flareGeometry } from './muzzleFlare'

/**
 * 固定槍的槍焰畫出來只要這四格。**`Combatant` 天生滿足它。**
 *
 * 【為什麼要這個型別】機庫展示的那一架不是 combatant —— 它沒有控制器、沒有
 * 血量、不在任何一場戰鬥裡。要它去湊一個完整的 `Combatant` 只為了借用這個
 * 池，等於把戰鬥的資料結構搬進選單。反過來把需求縮到最小，兩邊共用同一份
 * 幾何與同一份材質。
 */
export interface MuzzleSource {
  readonly index: number
  readonly alive: boolean
  /** 每個掛架的槍焰剩餘秒數，對 `FLASH_SECONDS` 正規化成亮度 */
  readonly muzzleFlash: Float32Array
  readonly aircraft: { readonly spec: { readonly battery: Battery } }
}

/** 砲塔槍焰只讀槍口方向、亮度與最後擊發的槍管。 */
export interface TurretMuzzleSource {
  readonly index: number
  readonly alive: boolean
  readonly aircraft: { readonly spec: { readonly turrets: readonly Turret[] } }
  readonly turretStates: readonly {
    readonly aim: Vector3
    readonly flash: number
    readonly lastBarrel: number
  }[]
}

export interface Muzzles<T> {
  object: InstancedMesh
  /**
   * 寫入這一幀的實例矩陣。
   *
   * @param positions   依 `c.index` 索引的**內插後**位置
   * @param quaternions 依 `c.index` 索引的**內插後**姿態
   */
  update(
    combatants: readonly T[],
    positions: readonly Vector3[],
    quaternions: readonly Quaternion[],
  ): void
  dispose(): void
}

const UNIT_Z = new Vector3(0, 0, 1)
/** 熱路徑的暫存。模組私有、每幀重用（熱路徑零配置） */
const M = new Matrix4()
const POS = new Vector3()
const DIR = new Vector3()
const SCALE = new Vector3()
const ROT = new Quaternion()
const TINT = new Color()
const ZERO = new Vector3(0, 0, 0)
/** 砲塔槍焰的側偏基底。與 `DIR` 分開 —— 兩者在同一次迭代裡都活著。 */
const E1 = new Vector3()
const E2 = new Vector3()

/**
 * 槍焰 —— **單一** `InstancedMesh`，每個掛架一個實例。
 *
 * 【為什麼位置在這裡重算而不是由事件帶過來】事件會帶著**物理子步**的
 * 位置，而畫面上的飛機畫在**內插後**的位置 —— 200 m/s 下差 0.83 m，
 * 槍焰會相對機身前後抖動接近一個機身長度（M7 spec §2.1）。
 *
 * 形狀與材質見 `muzzleFlare.ts`。
 *
 * @param aircraftCapacity 最多幾架飛機。實例數是它乘上 `MAX_MOUNTS`
 */
export function createMuzzles(aircraftCapacity: number): Muzzles<MuzzleSource> {
  const geometry = flareGeometry()

  const material = createMuzzleMaterial()

  const capacity = aircraftCapacity * MAX_MOUNTS
  const object = new InstancedMesh(geometry, material, capacity)
  object.instanceMatrix.setUsage(DynamicDrawUsage)
  // 包圍球是建立時算的（全部在原點），開著視錐剔除的話相機一離開原點
  // 附近整批槍焰會一起消失 —— 與曳光彈同一個坑。
  object.frustumCulled = false

  M.compose(ZERO, ROT.identity(), ZERO)
  for (let i = 0; i < capacity; i++) {
    object.setMatrixAt(i, M)
    object.setColorAt(i, TINT.setRGB(0, 0, 0))
  }
  object.instanceMatrix.needsUpdate = true
  if (object.instanceColor) object.instanceColor.needsUpdate = true
  // 一發都還沒開就不必畫。InstancedMesh 建立時 count 等於容量
  object.count = 0

  /**
   * 上一幀這一格在 GPU 上是不是有東西。
   *
   * 【它在擋什麼】沒開火的槽位矩陣本來就是零，每幀再寫一次零是白工 —— 而對
   * 正在被 GPU 讀的緩衝呼叫 `bufferSubData` 會強迫管線同步。
   */
  const wasLive = new Uint8Array(capacity)
  const seedOf = createFlareSeeds(capacity)

  return {
    object,

    update(
      combatants: readonly MuzzleSource[],
      positions: readonly Vector3[],
      quaternions: readonly Quaternion[],
    ): void {
      let slot = 0
      let touched = false
      let lo = capacity
      let up = -1
      let hiLive = -1
      for (let k = 0; k < combatants.length; k++) {
        const c = combatants[k]!
        const battery = c.aircraft.spec.battery
        const flash = c.muzzleFlash
        const p = positions[c.index]
        const q = quaternions[c.index]

        for (let i = 0; i < MAX_MOUNTS; i++) {
          if (slot >= capacity) break
          const t = i < flash.length && c.alive && p !== undefined && q !== undefined
            ? flash[i]! / FLASH_SECONDS
            : 0
          if (t <= 0 || p === undefined || q === undefined) {
            if (wasLive[slot] === 1) {
              M.compose(ZERO, ROT.identity(), ZERO)
              object.setMatrixAt(slot, M)
              object.setColorAt(slot, TINT.setRGB(0, 0, 0))
              wasLive[slot] = 0
              touched = true
              if (slot < lo) lo = slot
              if (slot > up) up = slot
            }
            slot++
            continue
          }

          // 槍口的世界位置 = 掛架的機體座標 套上內插姿態 再加內插位置
          POS.copy(battery.mounts[i]!.position).applyQuaternion(q).add(p)
          // 朝向沿用匯聚幾何算好的射向，不另外定義一份
          mountDirection(battery, i, DIR).applyQuaternion(q)
          POS.addScaledVector(DIR, -(battery.mounts[i]!.flashBack ?? 0))
          ROT.setFromUnitVectors(UNIT_Z, DIR)
          SCALE.set(t, t, t)
          M.compose(POS, ROT, SCALE)
          object.setMatrixAt(slot, M)
          TINT.setRGB(t, seedOf(slot, t), 0)
          object.setColorAt(slot, TINT)
          wasLive[slot] = 1
          hiLive = slot
          touched = true
          if (slot < lo) lo = slot
          if (slot > up) up = slot
          slot++
        }
      }
      for (; slot < capacity; slot++) {
        if (wasLive[slot] === 0) continue
        M.compose(ZERO, ROT.identity(), ZERO)
        object.setMatrixAt(slot, M)
        wasLive[slot] = 0
        touched = true
        if (slot < lo) lo = slot
        if (slot > up) up = slot
      }
      // 【尾巴上的空槽連歸零都不必】它們在 count 之外，頂點著色器不會碰到
      object.count = hiLive + 1
      if (touched) {
        // 單位是型別化陣列的元素，不是 byte。矩陣 stride 16、顏色 stride 3
        object.instanceMatrix.addUpdateRange(lo * 16, (up - lo + 1) * 16)
        object.instanceMatrix.needsUpdate = true
        if (object.instanceColor) {
          object.instanceColor.addUpdateRange(lo * 3, (up - lo + 1) * 3)
          object.instanceColor.needsUpdate = true
        }
      }
    },

    dispose(): void {
      geometry.dispose()
      material.dispose()
      object.dispose()
    },
  }
}

/**
 * 砲塔的槍焰 —— 與 `createMuzzles` 共用 `flareGeometry()` 與同一份材質設定。
 *
 * 【為什麼是另一個池而不是把容量加大】固定槍的池容量是
 * `架數 × MAX_MOUNTS`，砲塔是 `架數 × MAX_TURRETS`。硬塞進同一個池要嘛
 * 讓兩邊共用一個更大的每架上界（浪費），要嘛讓槽位計算同時依賴兩個常數
 * （改一個就會靜靜地畫錯）。兩個池各自單純。
 *
 * 【槍焰要畫在剛剛發射的那一根管口上】雙聯砲塔的彈丸在兩根之間輪替
 * （見 `world/turrets.ts` 的 `lastBarrel`）。槍焰若固定畫在 `turret.position`，
 * 它會停在兩根管子**中間** —— 彈丸從管口出、火光在中間，一眼就看得出不對。
 *
 * @param aircraftCapacity 最多幾架飛機。實例數是它乘上 `MAX_TURRETS`
 */
export function createTurretMuzzles(aircraftCapacity: number): Muzzles<TurretMuzzleSource> {
  const geometry = flareGeometry()

  const material = createMuzzleMaterial()

  const capacity = aircraftCapacity * MAX_TURRETS
  const object = new InstancedMesh(geometry, material, capacity)
  object.instanceMatrix.setUsage(DynamicDrawUsage)
  // 見 createMuzzles：包圍球是建立時算的，開著視錐剔除會整批消失
  object.frustumCulled = false

  M.compose(ZERO, ROT.identity(), ZERO)
  for (let i = 0; i < capacity; i++) {
    object.setMatrixAt(i, M)
    object.setColorAt(i, TINT.setRGB(0, 0, 0))
  }
  object.instanceMatrix.needsUpdate = true
  if (object.instanceColor) object.instanceColor.needsUpdate = true
  // 一發都還沒開就不必畫。InstancedMesh 建立時 count 等於容量
  object.count = 0

  /**
   * 上一幀這一格在 GPU 上是不是有東西。
   *
   * 【它在擋什麼】沒開火的槽位矩陣本來就是零，每幀再寫一次零是白工 —— 而對
   * 正在被 GPU 讀的緩衝呼叫 `bufferSubData` 會強迫管線同步。
   */
  const wasLive = new Uint8Array(capacity)
  const seedOf = createFlareSeeds(capacity)

  return {
    object,

    update(
      combatants: readonly TurretMuzzleSource[],
      positions: readonly Vector3[],
      quaternions: readonly Quaternion[],
    ): void {
      let slot = 0
      let touched = false
      let lo = capacity
      let up = -1
      let hiLive = -1
      for (let k = 0; k < combatants.length; k++) {
        const c = combatants[k]!
        const turrets = c.aircraft.spec.turrets
        const p = positions[c.index]
        const q = quaternions[c.index]

        for (let i = 0; i < MAX_TURRETS; i++) {
          if (slot >= capacity) break
          const t = i < turrets.length ? turrets[i]! : undefined
          const st = i < c.turretStates.length ? c.turretStates[i] : undefined
          const f = t !== undefined && st !== undefined && c.alive
            && p !== undefined && q !== undefined
            ? st.flash / TURRET_FLASH_SECONDS
            : 0
          if (f <= 0 || t === undefined || st === undefined
            || p === undefined || q === undefined) {
            if (wasLive[slot] === 1) {
              M.compose(ZERO, ROT.identity(), ZERO)
              object.setMatrixAt(slot, M)
              object.setColorAt(slot, TINT.setRGB(0, 0, 0))
              wasLive[slot] = 0
              touched = true
              if (slot < lo) lo = slot
              if (slot > up) up = slot
            }
            slot++
            continue
          }

          // 側偏到剛剛發射的那一根管口 —— 與 stepTurrets 生彈丸、
          // turretBarrels 畫管子用的是同一組基底與同一個 BARREL_SPACING
          wobbleBasis(st.aim, E1, E2)
          const side = t.guns > 1 ? (st.lastBarrel === 0 ? -1 : 1) : 0
          // 【槍口跟著 aim 掃】與彈丸、槍管共用 turretMuzzle —— 三處各寫
          // 一份的話遲早有一份沒改到
          turretMuzzle(t, st.aim, POS).addScaledVector(E1, side * BARREL_SPACING)
            .applyQuaternion(q).add(p)
          DIR.copy(st.aim).applyQuaternion(q)
          ROT.setFromUnitVectors(UNIT_Z, DIR)
          SCALE.set(f, f, f)
          M.compose(POS, ROT, SCALE)
          object.setMatrixAt(slot, M)
          TINT.setRGB(f, seedOf(slot, f), 0)
          object.setColorAt(slot, TINT)
          wasLive[slot] = 1
          hiLive = slot
          touched = true
          if (slot < lo) lo = slot
          if (slot > up) up = slot
          slot++
        }
      }
      for (; slot < capacity; slot++) {
        if (wasLive[slot] === 0) continue
        M.compose(ZERO, ROT.identity(), ZERO)
        object.setMatrixAt(slot, M)
        wasLive[slot] = 0
        touched = true
        if (slot < lo) lo = slot
        if (slot > up) up = slot
      }
      // 【尾巴上的空槽連歸零都不必】它們在 count 之外，頂點著色器不會碰到
      object.count = hiLive + 1
      if (touched) {
        // 單位是型別化陣列的元素，不是 byte。矩陣 stride 16、顏色 stride 3
        object.instanceMatrix.addUpdateRange(lo * 16, (up - lo + 1) * 16)
        object.instanceMatrix.needsUpdate = true
        if (object.instanceColor) {
          object.instanceColor.addUpdateRange(lo * 3, (up - lo + 1) * 3)
          object.instanceColor.needsUpdate = true
        }
      }
    },

    dispose(): void {
      geometry.dispose()
      material.dispose()
      object.dispose()
    },
  }
}
