import { describe, expect, it } from 'vitest'
import { World } from '../../src/world/World'
import { Projectiles } from '../../src/world/Projectiles'
import { createHeightField } from '../../src/world/heightfield'
import type { LandField } from '../../src/world/occlusion'
import { clearImpacts } from '../../src/world/events'
import { createShip, SHIP_CLASSES } from '../../src/world/ships'
import { createGroundTarget } from '../../src/world/groundTargets'
import { RICOCHET_CHANCE_SCALE, RICOCHET_LIFE_SCALE, RICOCHET_SPEED_SCALE } from '../../src/weapons/ricochet'
import { NO_PENETRATION_DAMAGE } from '../../src/weapons/armour'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { P51D } from '../../src/specs/p51d'
import { Vector3 } from 'three'

/**
 * 跳彈接進命中判定。每一條都發一排平行的子彈（同一個角度、不同的落點）：會不會彈由每一發
 * 自己的種子決定，所以問的是「一排裡有多少彈開」與「彈開的那些長什麼樣」，不是某一發。
 * 下限跟著 `RICOCHET_CHANCE_SCALE` 走：這裡驗的是接線，機率本身在 ricochet.test.ts。
 */

const DT = 1 / 240
const DEG = Math.PI / 180
const SPEED = 800
const DAMAGE = 10
/** 高台高度。**要高於 0** —— 0 以下的高度場是海床，子彈不會撞「陸地」 */
const GROUND = 10

function plateau(height: number): LandField {
  const f = createHeightField(64, 40)
  f.data.fill(height)
  return { field: f, ceiling: height, landAbove: 0 }
}

function openSea(): LandField {
  const f = createHeightField(16, 40)
  f.data.fill(-8)
  return { field: f, ceiling: -8, landAbove: 0 }
}

/** 一排 n 發：從 (x0 + k·gap, y, z) 沿 +x 往下 `graze` 度打 */
function salvo(
  w: World, n: number, x0: number, gap: number, y: number, z: number, graze: number, caliber: number,
  zStep = 0,
): number[] {
  const slots: number[] = []
  for (let k = 0; k < n; k++) {
    slots.push(w.projectiles.spawn(
      x0, y, z + k * gap + zStep, Math.cos(graze * DEG) * SPEED, -Math.sin(graze * DEG) * SPEED, 0,
      DAMAGE, 0, 0, 3, caliber,
    ))
  }
  return slots
}

/** 跑到每一發都撞過一次（或飛完）為止，回傳撞擊後仍活著、而且彈過的槽位 */
function run(w: World, steps: number): void {
  for (let i = 0; i < steps; i++) {
    w.step(DT)
    clearImpacts(w.hitEvents)
    clearImpacts(w.terrainHitEvents)
    clearImpacts(w.splashEvents)
    clearImpacts(w.materialHits)
    w.damageEvents.count = 0
  }
}

describe('跳彈接進命中判定', () => {
  it('擦過地面：有一批彈開、在地面上方往上飛、變慢、曳光從零長', () => {
    // 同一步撞地的事件有上限，一個世界只打 40 發；四個世界 z 錯開，加總看
    let total = 0
    for (let r = 0; r < 4; r++) {
      const w = new World()
      w.land = plateau(GROUND)
      // 1° 往下、離地 3 m：約 170 m 後落地，0.22 秒
      const slots = salvo(w, 40, -200, 2, GROUND + 3,-40, 1, 12.7, r * 0.5)
      let terrain = 0
      for (let i = 0; i < 60; i++) {
        w.step(DT)
        terrain += w.terrainHitEvents.count
        clearImpacts(w.terrainHitEvents)
        clearImpacts(w.hitEvents)
        clearImpacts(w.materialHits)
      }
      // 撞地的效果照舊：每一發都有一次土柱
      expect(terrain).toBe(40)
      const p = w.projectiles
      const alive = slots.filter(i => p.owner[i] !== -1)
      total += alive.length
      for (const i of alive) {
        expect(p.bounced[i]).toBe(1)
        expect(p.y[i]).toBeGreaterThan(GROUND)
        expect(p.vy[i]).toBeGreaterThan(0)
        // 沿表面最多留 80%
        expect(Math.hypot(p.vx[i]!, p.vy[i]!, p.vz[i]!)).toBeLessThan(SPEED * 0.8 * RICOCHET_SPEED_SCALE + 1)
        // 曳光從撞擊點重新長：飛行時間比整段飛行短
        expect(p.age[i]).toBeLessThan(60 * DT - 0.2)
        // 剩下的壽命打折：撞擊時刻 = 現在 − 彈開後飛的時間
        const hitAt = 60 * DT - p.age[i]!
        expect(p.life[i]).toBeCloseTo((3 - hitAt) * RICOCHET_LIFE_SCALE, 4)
      }
    }
    expect(total).toBeGreaterThan(160 * 0.75 * RICOCHET_CHANCE_SCALE)
  })

  it('槽位重用時新的子彈還沒彈過', () => {
    const p = new Projectiles(1)
    p.spawn(0, 0, 0, 1, 0, 0, DAMAGE, 0, 0, 3, 12.7)
    p.bounce(0, 0, 0, 0, 1, 1, 0, 0.5)
    expect(p.bounced[0]).toBe(1)
    p.spawn(0, 0, 0, 1, 0, 0, DAMAGE, 0, 0, 3, 12.7)
    expect(p.bounced[0]).toBe(0)
  })

  it('彈過的子彈只是畫面：穿過飛機與船，不扣血、不算命中、不推受擊事件', () => {
    const w = new World()
    const ship = createShip(0, SHIP_CLASSES.fletcher!, 'red', 0, 0, 0, 0)
    w.ships.push(ship)
    const at = new Vector3(0, 60, -200)
    const plane = w.add(new Aircraft(P51D), { update() {} }, 'red', at)
    plane.aircraft.state.position.copy(at)
    const shipHp = ship.hp
    const planeHp = plane.hp
    // 一發橫穿船身、一發正對飛機飛過去，都已經彈過。射手是藍隊一艘不在場的船（owner 在船的負數區）
    const a = w.projectiles.spawn(-30, 1, 0, SPEED, 0, 0, DAMAGE, -1000 - 9, 0, 3, 12.7)
    const b = w.projectiles.spawn(at.x - 30, at.y, at.z, SPEED, 0, 0, DAMAGE, -1000 - 9, 0, 3, 12.7)
    w.projectiles.bounced[a] = 1
    w.projectiles.bounced[b] = 1
    let hits = 0, damage = 0, material = 0
    for (let k = 0; k < 30; k++) {
      w.step(DT)
      hits += w.hitEvents.count
      damage += w.damageEvents.count
      material += w.materialHits.count
      clearImpacts(w.hitEvents)
      clearImpacts(w.materialHits)
      w.damageEvents.count = 0
    }
    expect(ship.hp).toBe(shipHp)
    expect(plane.hp).toBe(planeHp)
    expect(hits).toBe(0)
    expect(damage).toBe(0)
    expect(material).toBe(0)
  })

  it('同樣的子彈沒彈過就照常命中（上一條的對照組）', () => {
    const w = new World()
    const ship = createShip(0, SHIP_CLASSES.fletcher!, 'red', 0, 0, 0, 0)
    w.ships.push(ship)
    const at = new Vector3(0, 60, -200)
    const plane = w.add(new Aircraft(P51D), { update() {} }, 'red', at)
    plane.aircraft.state.position.copy(at)
    const shipHp = ship.hp
    const planeHp = plane.hp
    w.projectiles.spawn(-30, 1, 0, SPEED, 0, 0, DAMAGE, -1000 - 9, 0, 3, 12.7)
    w.projectiles.spawn(at.x - 30, at.y, at.z, SPEED, 0, 0, DAMAGE, -1000 - 9, 0, 3, 12.7)
    run(w, 30)
    expect(ship.hp).toBeLessThan(shipHp)
    expect(plane.hp).toBeLessThan(planeHp)
  })

  it('垂直打進地面不彈', () => {
    const w = new World()
    w.land = plateau(GROUND)
    for (let k = 0; k < 20; k++) w.projectiles.spawn(k * 3, 50, 0, 0, -SPEED, 0, DAMAGE, 0, 0, 3, 12.7)
    run(w, 40)
    expect(w.projectiles.live).toBe(0)
  })

  it('每發只彈一次：彈過的再擦地就停住', () => {
    const w = new World()
    w.land = plateau(GROUND)
    const slots = salvo(w, 20, -200, 2, GROUND + 3,-20, 1, 12.7)
    for (const i of slots) w.projectiles.bounced[i] = 1
    run(w, 60)
    expect(w.projectiles.live).toBe(0)
  })

  it('彈開的子彈不會在下一步又撞回同一面（撞擊後還活得過接下來幾步）', () => {
    const w = new World()
    w.land = plateau(GROUND)
    const slots = salvo(w, 40, -200, 2, GROUND + 3,-40, 1, 12.7)
    run(w, 60)
    const p = w.projectiles
    const alive = slots.filter(i => p.owner[i] !== -1).length
    run(w, 10)
    expect(slots.filter(i => p.owner[i] !== -1).length).toBe(alive)
  })

  it('落在凹折線上的跳彈不會被推到隔壁斜面的地下', () => {
    // V 形谷：h = 10 + 1.9|x|，折線在 x = 0。順著折線往前擦過去，撞在折線左邊一點點
    const f = createHeightField(3, 40)
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) f.data[r * 3 + c] = 10 + 1.9 * Math.abs((c - 1) * 40)
    // 一排沿 z 錯開，取彈開的那幾發來驗（每發彈不彈是隨機的）
    const w = new World()
    w.land = { field: f, ceiling: 86, landAbove: 0 }
    const slots: number[] = []
    for (let k = 0; k < 40; k++) {
      slots.push(w.projectiles.spawn(-0.001, 10.0219, k * 0.05, 0, -10, SPEED, DAMAGE, 0, 0, 3, 12.7))
    }
    w.step(DT)
    const p = w.projectiles
    const bounced = slots.filter(i => p.bounced[i] === 1)
    expect(bounced.length).toBeGreaterThan(0)
    for (const i of bounced) expect(p.y[i]).toBeGreaterThan(f.sample(p.x[i]!, p.z[i]!))
  })

  it('擦過海面：水柱照舊、有一批彈到水面上方', () => {
    // 同一步的水柱事件有上限，一個世界只打 40 發；四個世界 z 錯開，加總看
    let total = 0
    for (let r = 0; r < 4; r++) {
      const w = new World()
      w.land = openSea()
      const slots = salvo(w, 40, -100, 2, 1, -40, 0.5, 12.7, r * 0.5)
      let splashes = 0
      for (let i = 0; i < 60; i++) {
        w.step(DT)
        splashes += w.splashEvents.count
        clearImpacts(w.splashEvents)
      }
      expect(splashes).toBe(40)
      // 沒彈的照舊在水下慢慢沉到回收深度，所以「活著」不等於「彈開」，分開看
      const p = w.projectiles
      const bounced = slots.filter(i => p.owner[i] !== -1 && p.bounced[i] === 1)
      total += bounced.length
      for (const i of bounced) {
        expect(p.y[i]).toBeGreaterThan(0)
        expect(p.vy[i]).toBeGreaterThan(0)
      }
      for (const i of slots) {
        if (p.owner[i] !== -1 && p.bounced[i] === 0) expect(p.y[i]).toBeLessThan(0)
      }
    }
    expect(total).toBeGreaterThan(160 * 0.75 * RICOCHET_CHANCE_SCALE)
  })

  it('垂直打進海面不彈，照舊沉到回收深度', () => {
    const w = new World()
    w.land = openSea()
    for (let k = 0; k < 10; k++) w.projectiles.spawn(k * 3, 20, 0, 0, -SPEED, 0, DAMAGE, 0, 0, 3, 12.7)
    run(w, 60)
    expect(w.projectiles.live).toBe(0)
  })

  it('打不穿的船殼擦過會彈，照樣扣底線傷害；打得穿的停在裡面', () => {
    const deck = (caliber: number): { alive: number; bounced: number; lost: number } => {
      const w = new World()
      const ship = createShip(0, SHIP_CLASSES.fletcher!, 'red', 0, 0, 0, 0)
      w.ships.push(ship)
      const before = ship.hp
      const top = ship.position.y + 3.5
      // 10° 往下打在艉甲板，那一段上面沒有東西擋：起點在 60 m 外
      const slots = salvo(w, 40, -60 + 0, 0, top + 60 * Math.tan(10 * DEG), 43, 10, caliber, 0)
      for (let k = 0; k < slots.length; k++) w.projectiles.z[slots[k]!] = 43 + k * 0.2
      run(w, 40)
      const p = w.projectiles
      const alive = slots.filter(i => p.owner[i] !== -1)
      return { alive: alive.length, bounced: alive.filter(i => p.bounced[i] === 1).length, lost: before - ship.hp }
    }
    // Fletcher 的裝甲 13 mm：12.7 打不穿
    const mg = deck(12.7)
    expect(mg.alive).toBeGreaterThan(40 * 0.4 * RICOCHET_CHANCE_SCALE)
    expect(mg.bounced).toBe(mg.alive)
    expect(mg.lost).toBeCloseTo(40 * NO_PENETRATION_DAMAGE, 5)
    // 20 mm 打得穿：全部停在船裡，傷害照原值
    const cannon = deck(20)
    expect(cannon.alive).toBe(0)
    expect(cannon.lost).toBeCloseTo(40 * DAMAGE, 5)
  })

  it('打不穿的戰車擦過會彈', () => {
    const w = new World()
    const tank = createGroundTarget(0, 'tank', 'red', 0, 0, 0)
    w.groundTargets.push(tank)
    // 最高的那一個盒子的頂面：上面沒有別的盒子擋
    let topBox = tank.unit.hull[0]!
    for (const b of tank.unit.hull) if (b.center.y + b.half.y > topBox.center.y + topBox.half.y) topBox = b
    const top = tank.position.y + topBox.center.y + topBox.half.y
    const slots: number[] = []
    for (let k = 0; k < 40; k++) {
      const z = tank.position.z + topBox.center.z + (k - 19.5) * (topBox.half.z / 24)
      const x = tank.position.x + topBox.center.x - 40
      slots.push(w.projectiles.spawn(
        x, top + 40 * Math.tan(8 * DEG), z, Math.cos(8 * DEG) * SPEED, -Math.sin(8 * DEG) * SPEED, 0,
        DAMAGE, 0, 0, 3, 12.7,
      ))
    }
    run(w, 30)
    const p = w.projectiles
    const alive = slots.filter(i => p.owner[i] !== -1)
    expect(alive.length).toBeGreaterThan(40 * 0.4 * RICOCHET_CHANCE_SCALE)
    for (const i of alive) {
      expect(p.bounced[i]).toBe(1)
      expect(p.vy[i]).toBeGreaterThan(0)
    }
  })
})
