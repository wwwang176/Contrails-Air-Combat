import { describe, it, expect } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { SHIP_CLASSES, createShip, type Ship } from '../../src/world/ships'
import {
  countGunLocks,
  FLAK_FUSE_ERROR, GUN_RECREW_SECONDS, SHIP_GUN_SPECS, SHIP_OWNER_BASE, createShipGuns, ownerShipIndex, shipOwner,
  stepGunPlatform,
} from '../../src/world/shipGuns'
import { Projectiles } from '../../src/world/Projectiles'
import { createFlak, type FlakShells } from '../../src/world/flak'
import type { ShipAATier } from '../../src/world/shipAA'
import type { TurretCombatant } from '../../src/world/turrets'
import { stepShipMounts } from '../../src/world/shipGunMounts'

/** 一架不會動的假飛機。只填 `stepGunPlatform` 讀得到的欄位。 */
function target(index: number, x: number, y: number, z: number, team = 'blue'): TurretCombatant {
  return {
    index, team, alive: true, hp: 100,
    aircraft: {
      spec: { turrets: [], role: 'fighter' },
      state: {
        position: new Vector3(x, y, z),
        velocity: new Vector3(0, 0, 0),
        orientation: new Quaternion(),
      },
    },
    turretStates: [], turretCooldowns: new Float32Array(0),
  } as unknown as TurretCombatant
}

/** 只留某一層砲位的船 —— 各層的射程與行為要分開驗。 */
function shipWith(tier: ShipAATier, cls = SHIP_CLASSES.wichita): Ship {
  const only = { ...cls, zones: cls.zones.filter((z) => z.tier === tier) }
  const s = createShip(0, only, 'red', 0, 0, 0, 0)
  s.guns = createShipGuns(only)
  s.gunCooldowns = new Float32Array(only.zones.length)
  return s
}

function run(
  ship: Ship, all: TurretCombatant[], seconds: number, flak: FlakShells = createFlak(),
): Projectiles {
  const p = new Projectiles(4096)
  const dt = 1 / 240
  for (let i = 0; i < seconds * 240; i++) stepGunPlatform(ship, all, p, flak, i * dt, dt)
  return p
}

describe('船砲彈的來源編碼', () => {
  /**
   * 【為什麼不能用 −1 也不能用 0..3】−1 是 `Projectiles` 的空槽標記，用它會讓
   * `liveCount` 加上去卻永遠不推進；0..3 會被 `resolveHits` 當成同索引的飛機，
   * 錯誤排除那一架，還把命中數與助攻記到它頭上。
   */
  it('編碼落在 −1 與所有 combatant 索引之外，而且解得回來', () => {
    for (let i = 0; i < 8; i++) {
      expect(shipOwner(i)).toBeLessThanOrEqual(SHIP_OWNER_BASE)
      expect(ownerShipIndex(shipOwner(i))).toBe(i)
    }
    expect(ownerShipIndex(-1)).toBe(-1)
    expect(ownerShipIndex(0)).toBe(-1)
    expect(ownerShipIndex(37)).toBe(-1)
  })
})

describe('createShipGuns', () => {
  it('每個砲區一門，血量與碰撞盒照那一層的規格', () => {
    const guns = createShipGuns(SHIP_CLASSES.wichita)
    expect(guns.length).toBe(SHIP_CLASSES.wichita.zones.length)
    for (const g of guns) {
      const spec = SHIP_GUN_SPECS[g.zone.tier]
      expect(g.hp).toBe(spec.hp)
      expect(g.alive).toBe(true)
      expect(g.box.half.x).toBe(spec.boxHalf)
      expect(g.box.center).toEqual(g.zone.position)
    }
  })

  /** 【射界錐朝舷外】不然左舷的砲會對著自己的上層建築打。 */
  it('射界錐的水平分量朝舷外，中線上的朝正上', () => {
    for (const g of createShipGuns(SHIP_CLASSES.wichita)) {
      const x = g.zone.position.x
      if (Math.abs(x) < 1) expect(g.axis.y).toBeCloseTo(1, 6)
      else expect(Math.sign(g.axis.x)).toBe(Math.sign(x))
      expect(g.axis.length()).toBeCloseTo(1, 6)
    }
  })

  /** 【相位要錯開】全部同步的話一整排砲會像一個人在開火。 */
  it('搖晃相位彼此不同', () => {
    const phases = createShipGuns(SHIP_CLASSES.wichita).map((g) => g.phase)
    expect(new Set(phases).size).toBe(phases.length)
  })
})

describe('stepGunPlatform', () => {
  it.each([0, 5, 14])('Fletcher 能對仰角 %s° 的低空目標開火，艦尾死角砲塔不分配射擊', pitch => {
    const ship = shipWith('flak', SHIP_CLASSES.fletcher)
    const gun = ship.guns[0]!
    const position = gun.zone.position.clone().add(new Vector3(0, Math.tan(pitch * Math.PI / 180) * 1000, -1000))
    run(ship, [target(0, position.x, position.y, position.z)], 12)
    expect(gun.shots).toBeGreaterThan(0)
    expect(gun.firedMountIndex).toBeLessThan(2)
    expect(gun.mountPoses!.slice(2).every(p => !p.ready)).toBe(true)
  })

  it.each([-1, 86])('Fletcher 不對仰角 %s° 的越界目標開火', pitch => {
    const ship = shipWith('flak', SHIP_CLASSES.fletcher)
    const gun = ship.guns[0]!
    const angle = pitch * Math.PI / 180
    const position = gun.zone.position.clone().add(new Vector3(-1000 * Math.cos(angle), 1000 * Math.sin(angle), 0))
    run(ship, [target(0, position.x, position.y, position.z)], 12)
    expect(gun.shots).toBe(0)
  })

  it('沒有目標時一發都不打', () => {
    expect(run(shipWith('mg'), [], 3).live).toBe(0)
  })

  it('目標在正上方 600 m 時 20 mm 會開火', () => {
    expect(run(shipWith('mg'), [target(0, 0, 600, 0)], 3).live).toBeGreaterThan(0)
  })

  /**
   * 【開火計數】開火聲比這個數字有沒有增加（`audio/cannonAudio.ts`）。槍焰只亮 0.03 s，
   * 低幀率時會在兩幀之間亮了又滅，看槍焰的話那一發就沒有聲音
   */
  it('每門砲累計開了幾發：沒目標是 0，開火後增加；每一層都算', () => {
    const idle = shipWith('mg')
    run(idle, [], 3)
    expect(idle.guns.every((g) => g.shots === 0)).toBe(true)
    for (const tier of ['mg', 'autocannon', 'flak'] as const) {
      const s = shipWith(tier)
      // Outboard target: individual physical mounts now respect deck/bridge blind sectors.
      run(s, [target(0, -100, tier === 'flak' ? 2500 : 600, 0)], 6)
      expect(s.guns.reduce((n, g) => n + g.shots, 0), tier).toBeGreaterThan(0)
    }
  })

  /** 【射程】20 mm 是 830 × 1.6 ≈ 1,330 m。3,000 m 外它不該有解。 */
  it('20 mm 打不到 3,000 m 外的目標', () => {
    expect(run(shipWith('mg'), [target(0, 0, 3000, 0)], 3).live).toBe(0)
  })

  /**
   * 【三層要疊出層次】同一條進場線上，三層各自在不同距離接手：
   * 20 mm 1,330 m、40 mm 2,990 m、5 吋 4,950 m。**每一層都要有一段
   * 只有它打得到的距離**，否則彈幕讀起來是一堵牆而不是三層。
   */
  it('三層的射程互相分開', () => {
    // 2,500 m：只有 40 mm（與 5 吋）打得到
    expect(run(shipWith('mg'), [target(0, 0, 2500, 0)], 3).live).toBe(0)
    expect(run(shipWith('autocannon'), [target(0, 0, 2500, 0)], 3).live).toBeGreaterThan(0)
    // 1,800 m：20 mm 還是打不到
    expect(run(shipWith('mg'), [target(0, 0, 1800, 0)], 3).live).toBe(0)
    // 3,500 m：連 40 mm 都打不到了
    expect(run(shipWith('autocannon'), [target(0, 0, 3500, 0)], 3).live).toBe(0)
  })

  /** 【停火時照常追瞄、不扣扳機】倫內爾島警戒前艦隊還沒發現陸攻 */
  it('停火時三層都一發不打、照常鎖定；解除後開火', () => {
    for (const tier of ['mg', 'autocannon', 'flak'] as const) {
      const ship = shipWith(tier)
      const all = [target(0, -100, 600, 0)]
      const p = new Projectiles(4096)
      const flak = createFlak()
      const dt = 1 / 240
      for (let i = 0; i < 3 * 240; i++) stepGunPlatform(ship, all, p, flak, i * dt, dt, undefined, true)
      expect(p.live, tier).toBe(0)
      expect(flak.live, tier).toBe(0)
      expect(ship.guns.some((g) => g.targetIndex === 0), tier).toBe(true)
      for (let i = 3 * 240; i < 6 * 240; i++) stepGunPlatform(ship, all, p, flak, i * dt, dt, undefined, false)
      expect(p.live + flak.live, tier).toBeGreaterThan(0)
    }
  })

  it('同隊的飛機不是目標', () => {
    expect(run(shipWith('mg'), [target(0, 0, 600, 0, 'red')], 3).live).toBe(0)
  })

  it('目標死了就不打', () => {
    const t = target(0, 0, 600, 0)
    t.alive = false
    expect(run(shipWith('mg'), [t], 3).live).toBe(0)
  })

  /** 【砲位死了完全不動】不搜尋、不轉、不開火。 */
  it('砲位全部打掉之後一發都不打', () => {
    const s = shipWith('mg')
    for (const g of s.guns) g.alive = false
    expect(run(s, [target(0, 0, 600, 0)], 3).live).toBe(0)
  })

  it('打掉的砲位隔一段時間有人接手，血量回滿、重新開火；再被打掉要從頭等', () => {
    const s = shipWith('mg'), all = [target(0, 0, 600, 0)]
    for (let round = 0; round < 2; round++) {
      for (const g of s.guns) { g.alive = false; g.hp = -5 }
      const before = s.guns.reduce((n, g) => n + g.shots, 0)
      run(s, all, GUN_RECREW_SECONDS - 0.5)
      expect(s.guns.some((g) => g.alive)).toBe(false)
      expect(s.guns.reduce((n, g) => n + g.shots, 0)).toBe(before)
      run(s, all, 3)
      for (const g of s.guns) expect([g.alive, g.hp]).toEqual([true, g.spec.hp])
      expect(s.guns.reduce((n, g) => n + g.shots, 0)).toBeGreaterThan(before)
    }
  })

  it('沉了的船沒有人接手', () => {
    const s = shipWith('mg')
    s.alive = false
    for (const g of s.guns) g.alive = false
    run(s, [target(0, 0, 600, 0)], GUN_RECREW_SECONDS + 1)
    expect(s.guns.some((g) => g.alive)).toBe(false)
  })

  /**
   * 【傷害是表上的值】照抄 `stepTurrets` 會套 `TURRET_DAMAGE_SCALE`
   * 與 `guns` —— 四聯裝 40 mm 會從 40 變成 150。
   */
  it('單發傷害等於表上的值，不乘 guns 也不乘 TURRET_DAMAGE_SCALE', () => {
    for (const tier of ['mg', 'autocannon'] as const) {
      const p = run(shipWith(tier), [target(0, 0, tier === 'mg' ? 600 : 1200, 0)], 3)
      const seen = new Set<number>()
      for (let i = 0; i < p.capacity; i++) if (p.owner[i] !== -1) seen.add(p.damage[i]!)
      expect([...seen]).toEqual([SHIP_GUN_SPECS[tier].damage])
    }
  })

  it('彈丸帶的是船的陣營、該層的壽命、以及船的來源編碼', () => {
    const p = run(shipWith('mg'), [target(0, 0, 600, 0)], 3)
    const i = p.owner.findIndex((o) => o !== -1)
    expect(p.team[i]).toBe(1)
    // 【toBeCloseTo 不是 toBe】life 是 Float32Array，1.6 存進去是 1.6000000238
    expect(p.life[i]).toBeCloseTo(SHIP_GUN_SPECS.mg.life, 6)
    expect(p.owner[i]).toBe(shipOwner(0))
  })

  /**
   * 【射速】20 mm 是 240 發/分 = 每秒 4 發。四個砲區、四秒，上界是 64 發。
   * 點放與追瞄會讓實際值低於它，但**不能超過** —— 超過就是射速時鐘接錯了。
   */
  it('射速不超過標稱值', () => {
    const s = shipWith('mg')
    const p = new Projectiles(4096)
    const dt = 1 / 240
    let fired = 0
    let prev = 0
    for (let i = 0; i < 4 * 240; i++) {
      stepGunPlatform(s, [target(0, 0, 600, 0)], p, createFlak(), i * dt, dt)
      const now = p.writeCursor
      fired += now - prev
      prev = now
    }
    expect(fired).toBeLessThanOrEqual(s.guns.length * (240 / 60) * 4)
  })

  /** 【5 吋砲不進彈丸池】它走近炸引信那條路。 */
  it('5 吋砲產生高砲彈而不是彈丸', () => {
    const f = createFlak()
    expect(run(shipWith('flak'), [target(0, -100, 2000, 0)], 3, f).live).toBe(0)
    expect(f.live).toBeGreaterThan(0)
  })

  /**
   * 【引信 = 發射瞬間解出的攔截時間】2,000 m 的靜止目標，初速 450 →
   * 約 4.4 秒。解不出來或超過上限就不開火。
   */
  it('引信約等於距離除以初速', () => {
    const s = shipWith('flak')
    const p = new Projectiles(64)
    const f = createFlak()
    const dt = 1 / 240
    // 【要等】20 發/分，而且砲要從仰角 55° 轉到正上方（20°/s，約 1.75 秒）。
    // 所以不是「跑一秒就有」——一出現就停，那一刻的引信才是發射時的值。
    let i = -1
    for (let k = 0; k < 10 * 240 && i < 0; k++) {
      stepGunPlatform(s, [target(0, -100, 2000, 0)], p, f, k * dt, dt)
      i = f.team.findIndex((t) => t !== -1)
    }
    expect(i).toBeGreaterThanOrEqual(0)
    const exact = 2000 / SHIP_GUN_SPECS.flak.muzzleVelocity
    expect(f.fuse[i]!).toBeGreaterThanOrEqual(exact * (1 - FLAK_FUSE_ERROR))
    expect(f.fuse[i]!).toBeLessThanOrEqual(exact * (1 + FLAK_FUSE_ERROR))
  })

  /**
   * 【引信帶誤差，雲才會開在目標前後】解出來的攔截時間是精確的，殺傷半徑
   * 50 m 在 2 km 上等於每一朵時機對的雲都扣得到血。誤差是逐發的確定性
   * 擾動：同一場同種子逐位元相同，但同一門砲連續幾發不會開在同一點。
   */
  it('引信誤差在 ±FLAK_FUSE_ERROR 之內、逐發不同、而且可重現', () => {
    function fuses(): number[] {
      const s = shipWith('flak')
      const p = new Projectiles(64)
      const f = createFlak()
      const dt = 1 / 240
      const out: number[] = []
      for (let k = 0; k < 60 * 240; k++) {
        stepGunPlatform(s, [target(0, -100, 2000, 0)], p, f, k * dt, dt)
        for (let i = 0; i < f.fuse.length; i++) {
          if (f.team[i] === -1) continue
          out.push(f.fuse[i]!)
          f.team[i] = -1
        }
      }
      return out
    }
    const a = fuses()
    expect(a.length).toBeGreaterThan(10)
    // 【多 1% 是槍口位置】攔截時間從砲區的位置解，不是從船的重心；砲區
    // 離重心最多幾十公尺，在 2 km 上不到 1%
    const exact = 2000 / SHIP_GUN_SPECS.flak.muzzleVelocity
    for (const x of a) {
      expect(x).toBeGreaterThanOrEqual(exact * (1 - FLAK_FUSE_ERROR - 0.01))
      expect(x).toBeLessThanOrEqual(exact * (1 + FLAK_FUSE_ERROR + 0.01))
    }
    // 兩端都用得到：不是一個縮在中間的小抖動
    const mean = a.reduce((s, x) => s + x, 0) / a.length
    expect(Math.min(...a)).toBeLessThan(mean * (1 - FLAK_FUSE_ERROR * 0.5))
    expect(Math.max(...a)).toBeGreaterThan(mean * (1 + FLAK_FUSE_ERROR * 0.5))
    expect(fuses()).toEqual(a)
  })

  /** 【超過引信上限就不開火】450 × 11 = 4,950 m 之外。 */
  it('5 吋砲打不到 6,000 m 外的目標', () => {
    const f = createFlak()
    run(shipWith('flak'), [target(0, 0, 6000, 0)], 3, f)
    expect(f.live).toBe(0)
  })
})

describe('艦隊的砲位分攤目標', () => {
  it.each([90, 0])('Wichita 近天頂保留水平朝向 %s°，索敵與實際砲座判定一致', yaw => {
    const s = shipWith('flak')
    s.guns = s.guns.filter(g => g.zone.id === 'flak_p')
    const gun = s.guns[0]!
    gun.aim.set(0, 1000, -10).normalize()
    gun.muzzleYaw = yaw * Math.PI / 180
    const ready = stepShipMounts(gun, true, 100)
    expect(ready).toBe(yaw === 90)
    const position = gun.zone.position.clone().add(new Vector3(0, 1000, -10))
    run(s, [target(0, position.x, position.y, position.z)], 0.3)
    expect(gun.targetIndex).toBe(ready ? 0 : -1)
  })

  it('關閉任務偏好時，5 吋砲恢復選擇較近的戰鬥機', () => {
    const s = shipWith('flak', SHIP_CLASSES.fletcher)
    s.guns = createShipGuns(s.cls, { flak: 1 })
    const all = [target(0, -200, 500, 0), target(1, -400, 600, 0)]
    all[1]!.aircraft.spec.role = 'bomber'
    run(s, all, 1)
    expect(s.guns[0]!.targetIndex).toBe(0)
  })

  it('5 吋砲偏好較遠的轟炸機，但 40 mm 與 20 mm 維持原選擇', () => {
    const all = [target(0, -200, 500, 0), target(1, -400, 600, 0)]
    all[1]!.aircraft.spec.role = 'bomber'
    for (const tier of ['flak', 'autocannon', 'mg'] as const) {
      const s = shipWith(tier, SHIP_CLASSES.fletcher)
      s.guns = s.guns.slice(0, 1)
      run(s, all, 1)
      expect(s.guns[0]!.targetIndex, tier).toBe(tier === 'flak' ? 1 : 0)
    }
  })

  it.each(['過遠', '越過仰角', '死亡', '友軍'] as const)('優先轟炸機%s時，改打可射擊的戰鬥機', reason => {
    const s = shipWith('flak', SHIP_CLASSES.fletcher)
    const all = [target(0, -500, 200, 0), target(1, -800, 300, 0)]
    const bomber = all[1]!
    bomber.aircraft.spec.role = 'bomber'
    if (reason === '過遠') bomber.aircraft.state.position.set(-10000, 300, 0)
    if (reason === '越過仰角') bomber.aircraft.state.position.copy(s.guns[0]!.zone.position).y += 1000
    if (reason === '死亡') bomber.alive = false
    if (reason === '友軍') Object.assign(bomber, { team: 'red' })
    run(s, all, 8)
    expect(s.guns[0]!.targetIndex).toBe(0)
    expect(s.guns[0]!.shots).toBeGreaterThan(0)
  })

  it('偏好仍分攤火力，並在增援轟炸機出現後重新選擇', () => {
    const ships = Array.from({ length: 5 }, () => shipWith('flak', SHIP_CLASSES.fletcher))
    const all = [target(0, -500, 200, 0), target(1, -800, 300, 0)]
    all[1]!.aircraft.spec.role = 'bomber'
    all[1]!.alive = false
    settle(ships, all)
    expect(locksOf(ships, 2)).toEqual([5, 0])
    all[1]!.alive = true
    settle(ships, all, 1)
    expect(locksOf(ships, 2)).toEqual([1, 4])
  })

  /**
   * 四架疊在同一條垂線上、距離不同：每一門砲的「最近」都是最低的那一架。
   * 900 m 起算，四挺 20 mm 才全部有解（更低的話艦艏艦艉的射界錐蓋不到）。
   */
  function stack(): TurretCombatant[] {
    return [target(0, 0, 900, 0), target(1, 0, 1000, 0), target(2, 0, 1100, 0), target(3, 0, 1200, 0)]
  }

  /** 兩艘各四挺 20 mm 的船，並排在同一點上 —— 八門砲看到同一組目標 */
  function fleet(): Ship[] {
    return [shipWith('mg'), shipWith('mg')]
  }

  function locksOf(ships: readonly Ship[], n: number): number[] {
    const locks = new Array<number>(n).fill(0)
    for (const s of ships) for (const g of s.guns) if (g.targetIndex >= 0) locks[g.targetIndex]!++
    return locks
  }

  function step(ships: readonly Ship[], all: TurretCombatant[], p: Projectiles, f: FlakShells, t: number): void {
    for (const s of ships) stepGunPlatform(s, all, p, f, t, 1 / 240, ships)
  }

  /** 搜尋的冷卻逐門錯開，要走完一整個 SEARCH_INTERVAL 每一門才都挑過一次 */
  function settle(ships: readonly Ship[], all: TurretCombatant[], from = 0): void {
    const p = new Projectiles(64)
    const f = createFlak()
    for (let i = 0; i < 240; i++) step(ships, all, p, f, from + i / 240)
  }

  /** 【一步只數一次】`World` 走這一條。途中打掉一架，逼砲位放手重挑 */
  it('先數一次再逐艘傳 null：每一步的鎖定都與逐艘從頭數相同', () => {
    const [once, each] = [fleet(), fleet()]
    const [a, b] = [stack(), stack()]
    const [pa, pb, fa, fb] = [new Projectiles(64), new Projectiles(64), createFlak(), createFlak()]
    const seen = new Set<string>()
    for (let i = 0; i < 720; i++) {
      if (i === 300) { (a[1] as { alive: boolean }).alive = false; (b[1] as { alive: boolean }).alive = false }
      countGunLocks(once, a)
      for (const s of once) stepGunPlatform(s, a, pa, fa, i / 240, 1 / 240, null)
      step(each, b, pb, fb, i / 240)
      expect(locksOf(once, 4)).toEqual(locksOf(each, 4))
      seen.add(locksOf(once, 4).join())
    }
    expect(locksOf(once, 4)[1]).toBe(0)
    expect(seen.size).toBeGreaterThan(4)
  })

  /**
   * 【一架不會被整個艦隊的砲一起打】每門砲各挑最近的話，一支四機小隊壓
   * 進來，九艘船的砲全部咬長機，長機死了下一秒全部轉到第二架 —— 四架
   * 依序死在同一段距離上。分攤讓八門砲攤在四架身上，每架兩門。
   */
  it('鎖定數在整個艦隊裡攤平：八門砲、四架，每架兩門', () => {
    const ships = fleet()
    const all = stack()
    settle(ships, all)
    expect(locksOf(ships, 4)).toEqual([2, 2, 2, 2])
  })

  /** 【分攤不能讓砲位閒著】只有一架在射程內時全艦隊照打 */
  it('只有一架時全艦隊照打', () => {
    const ships = fleet()
    const all = [target(0, 0, 900, 0)]
    settle(ships, all)
    expect(locksOf(ships, 1)[0]).toBe(8)
  })

  /** 目標死了，鎖定數跟著釋放，下一次搜尋補到其他架上、仍然攤平 */
  it('目標死了之後其餘的砲重新攤平', () => {
    const ships = fleet()
    const all = stack()
    settle(ships, all)
    all[0]!.alive = false
    // 下一次搜尋（SEARCH_INTERVAL 之後）
    settle(ships, all, 1)
    const locks = locksOf(ships, 4)
    expect(locks[0]).toBe(0)
    expect(Math.max(...locks) - Math.min(locks[1]!, locks[2]!, locks[3]!)).toBeLessThanOrEqual(1)
    expect(locks[1]! + locks[2]! + locks[3]!).toBe(8)
  })

  /** 沒有給艦隊時只數自己：單艦的呼叫端（測試、探針）行為不變 */
  it('省略艦隊參數時只數這一艘', () => {
    const s = shipWith('mg')
    const all = stack()
    const p = new Projectiles(64)
    const f = createFlak()
    for (let i = 0; i < 240; i++) stepGunPlatform(s, all, p, f, i / 240, 1 / 240)
    expect(locksOf([s], 4)).toEqual([1, 1, 1, 1])
  })
})
