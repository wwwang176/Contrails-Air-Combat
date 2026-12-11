import { describe, expect, it } from 'vitest'
import {
  RICOCHET_ARMOUR, RICOCHET_CHANCE_SCALE, RICOCHET_GROUND, RICOCHET_MIN_EXIT, RICOCHET_SPEED_SCALE,
  RICOCHET_WATER, ricochet,
  type RicochetSurface,
} from '../../src/weapons/ricochet'

const DEG = Math.PI / 180
const OUT = { x: 0, y: 0, z: 0 }

/** 一發以擦過角 `graze` 度打向法線 n 的平面、速度 800 m/s；回傳入射速度 */
function incoming(graze: number, n: readonly [number, number, number]): [number, number, number] {
  // 取一條與 n 垂直的切線，往表面裡打
  const [nx, ny, nz] = n
  let tx = 1, ty = 0, tz = 0
  if (Math.abs(nx) > 0.9) { tx = 0; ty = 0; tz = 1 }
  const d = tx * nx + ty * ny + tz * nz
  tx -= d * nx; ty -= d * ny; tz -= d * nz
  const tl = Math.hypot(tx, ty, tz)
  tx /= tl; ty /= tl; tz /= tl
  const c = Math.cos(graze * DEG) * 800
  const s = Math.sin(graze * DEG) * 800
  return [tx * c - nx * s, ty * c - ny * s, tz * c - nz * s]
}

function bounces(graze: number, surface: RicochetSurface, seeds: number, n: [number, number, number] = [0, 1, 0]): number {
  const [vx, vy, vz] = incoming(graze, n)
  let count = 0
  for (let s = 0; s < seeds; s++) {
    if (ricochet(vx, vy, vz, n[0], n[1], n[2], surface, s, OUT)) count++
  }
  return count
}

describe('跳彈', () => {
  it('正面（90°）一律不彈', () => {
    for (const surface of [RICOCHET_WATER, RICOCHET_GROUND, RICOCHET_ARMOUR]) {
      expect(bounces(90, surface, 2000)).toBe(0)
    }
  })

  it('超過上限仍有機會彈，機率照尾巴往 90° 降到 0', () => {
    const rate = (graze: number, surface: RicochetSurface): number => bounces(graze, surface, 8000) / 8000
    const tail = (graze: number, surface: RicochetSurface): number =>
      surface.tail * (1 - graze / 90) * RICOCHET_CHANCE_SCALE
    for (const [graze, surface] of [[30, RICOCHET_GROUND], [45, RICOCHET_GROUND], [60, RICOCHET_ARMOUR]] as const) {
      expect(rate(graze, surface)).toBeGreaterThan(tail(graze, surface) - 0.02)
      expect(rate(graze, surface)).toBeLessThan(tail(graze, surface) + 0.02)
    }
    // 陡角度打水會鑽進去：海面沒有尾巴
    expect(RICOCHET_WATER.tail).toBe(0)
    expect(bounces(RICOCHET_WATER.maxGrazeDeg, RICOCHET_WATER, 2000)).toBe(0)
    expect(bounces(30, RICOCHET_WATER, 2000)).toBe(0)
  })

  it('越貼著表面越容易彈：上限的一半約是貼著打的一半', () => {
    const half = bounces(RICOCHET_GROUND.maxGrazeDeg / 2, RICOCHET_GROUND, 4000) / 4000
    expect(half).toBeGreaterThan(0.5 * RICOCHET_CHANCE_SCALE - 0.03)
    expect(half).toBeLessThan(0.5 * RICOCHET_CHANCE_SCALE + 0.03)
    const shallow = bounces(RICOCHET_GROUND.maxGrazeDeg / 10, RICOCHET_GROUND, 4000) / 4000
    expect(shallow).toBeGreaterThan(0.85 * RICOCHET_CHANCE_SCALE)
    expect(shallow).toBeLessThan(0.95 * RICOCHET_CHANCE_SCALE)
  })

  it('沒有往表面裡打（平行或離開）就不彈', () => {
    expect(ricochet(800, 0, 0, 0, 1, 0, RICOCHET_GROUND, 1, OUT)).toBe(false)
    expect(ricochet(800, 50, 0, 0, 1, 0, RICOCHET_GROUND, 1, OUT)).toBe(false)
  })

  it('彈出去一定在真正的表面上方，而且變慢', () => {
    const normals: [number, number, number][] = [
      [0, 1, 0], [1, 0, 0], [0, 0, -1], [0.6, 0.8, 0], [-0.48, 0.6, 0.64],
    ]
    const minSin = Math.sin(RICOCHET_MIN_EXIT) - 1e-6
    let seen = 0
    for (const n of normals) {
      for (const surface of [RICOCHET_WATER, RICOCHET_GROUND, RICOCHET_ARMOUR]) {
        const [vx, vy, vz] = incoming(surface.maxGrazeDeg * 0.2, n)
        for (let s = 0; s < 500; s++) {
          if (!ricochet(vx, vy, vz, n[0], n[1], n[2], surface, s, OUT)) continue
          seen++
          const speed = Math.hypot(OUT.x, OUT.y, OUT.z)
          // 沿表面最多保留 0.8，再乘速度倍率
          expect(speed).toBeLessThanOrEqual(800 * 0.8 * RICOCHET_SPEED_SCALE + 1e-6)
          expect(speed).toBeGreaterThan(100 * RICOCHET_SPEED_SCALE)
          const up = (OUT.x * n[0] + OUT.y * n[1] + OUT.z * n[2]) / speed
          expect(up).toBeGreaterThanOrEqual(minSin)
        }
      }
    }
    expect(seen).toBeGreaterThan(1000)
  })

  it('同一顆種子同一個結果；不同種子散開，不是一排平行線', () => {
    const [vx, vy, vz] = incoming(1, [0, 1, 0])
    const a = { x: 0, y: 0, z: 0 }
    const b = { x: 0, y: 0, z: 0 }
    expect(ricochet(vx, vy, vz, 0, 1, 0, RICOCHET_GROUND, 42, a)).toBe(true)
    expect(ricochet(vx, vy, vz, 0, 1, 0, RICOCHET_GROUND, 42, b)).toBe(true)
    expect(b).toEqual(a)

    // 平地上的出射方向：左右（z）要散得開，才看得出粗糙度
    let minZ = Infinity, maxZ = -Infinity
    for (let s = 0; s < 200; s++) {
      if (!ricochet(vx, vy, vz, 0, 1, 0, RICOCHET_GROUND, s, OUT)) continue
      const dz = OUT.z / Math.hypot(OUT.x, OUT.y, OUT.z)
      if (dz < minZ) minZ = dz
      if (dz > maxZ) maxZ = dz
    }
    expect(maxZ - minZ).toBeGreaterThan(Math.sin(10 * DEG))
  })

  it('地面最粗糙、散得最開', () => {
    for (const other of [RICOCHET_WATER, RICOCHET_ARMOUR]) {
      expect(RICOCHET_GROUND.roughDeg).toBeGreaterThan(other.roughDeg)
      expect(RICOCHET_GROUND.scatterDeg).toBeGreaterThan(other.scatterDeg)
    }
  })
})
