import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { BoxGeometry, MeshStandardMaterial, ShaderLib, Triangle, Vector3, type BufferGeometry } from 'three'
import { GROUND_MODELS, groundGeometry, groundLodGeometry, preloadGroundModels } from '../../src/render/geometry/ground'
import { groundSkinModels } from '../../src/render/geometry/ground/glb'
import { GLB_MATERIALS } from '../../src/render/geometry/ground/palette'
import {
  GROUND_PROGRAMS, SKIN, SKIN_CELLS, SKIN_LAYOUT_KEY, SKIN_OF_MATERIAL, SKIN_VOLUME, applySkin, groundSkinLayout, lumpStains, skinVolume, splitByProgram, type GroundSkinLayout,
} from '../../src/render/geometry/ground/skin'
import { GUN_TURRET_KEY, type GunTurretParts } from '../../src/render/geometry/ground/turret'
import { installGroundSkin } from '../../src/render/groundSkin'
import { createGroundModels } from '../../src/render/groundTargets'
import { GROUND_UNITS } from '../../src/specs/ground'
import { createGroundTarget } from '../../src/world/groundTargets'

/**
 * # 車輛與地面砲的表面
 *
 * 守的事：每個頂點記的是整台靜止姿勢的位置（砲塔拆開後花紋才跟著零件走）、讀到自己那一格體積、
 * 體積分得出裡外，著色器真的接上去（three 改了片段名時不會報錯，只會沒有質感）。
 */

beforeAll(async () => {
  await preloadGroundModels((url) => {
    const b = readFileSync(`public${url}`)
    return Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
  })
})

const layoutOf = (g: BufferGeometry): GroundSkinLayout => g.userData[SKIN_LAYOUT_KEY] as GroundSkinLayout

describe('頂點資料', () => {
  it('拆開的砲塔記的仍是整台的位置：頂點加回轉軸就是 skinAt', () => {
    for (const u of GROUND_UNITS) {
      if (GROUND_MODELS[u.id].skin === undefined) continue
      const g = groundGeometry(u)
      const t = g.userData[GUN_TURRET_KEY] as GunTurretParts | undefined
      const parts: [BufferGeometry, Vector3][] = [[g, new Vector3()]]
      if (t !== undefined) parts.push([t.traverse, t.traversePivot], [t.elevate, t.traversePivot.clone().add(t.elevatePivot)])
      let worst = 0
      for (const [part, pivot] of parts) {
        const p = part.getAttribute('position'), s = part.getAttribute('skinAt')
        for (let i = 0; i < p.count; i++) {
          worst = Math.max(worst, Math.abs(p.getX(i) + pivot.x - s.getX(i)),
            Math.abs(p.getY(i) + pivot.y - s.getY(i)), Math.abs(p.getZ(i) + pivot.z - s.getZ(i)))
        }
      }
      expect(worst, u.id).toBeLessThan(1e-4)
    }
  })

  it('每一種材質都有表面種類；每一支 GLB 一格，低模用正式模型那一格', () => {
    for (const name of Object.keys(GLB_MATERIALS)) expect(SKIN_OF_MATERIAL[name], name).toBeDefined()
    const cells = groundSkinModels().map(({ layout }) => layout.cell)
    expect(new Set(cells).size).toBe(cells.length)
    expect(cells.length).toBeLessThanOrEqual(SKIN_CELLS)
    for (const u of GROUND_UNITS) {
      if (GROUND_MODELS[u.id].skin === undefined) continue
      const g = groundGeometry(u), low = groundLodGeometry(u)
      expect(g.getAttribute('skinKind').getY(0)).toBe(layoutOf(g).cell)
      if (low !== null) expect(layoutOf(low)).toBe(layoutOf(g))
    }
    expect(() => groundSkinLayout(new Vector3(), new Vector3(1, 1, 1), SKIN_CELLS, true, { paint: 0, stains: [] })).toThrow(/排不下/)
  })
})

describe('體積', () => {
  const V = SKIN_VOLUME
  const box = new BoxGeometry(2, 1, 4).translate(0, 1.5, 0).toNonIndexed()
  const L = groundSkinLayout(new Vector3(-1, 0, -2), new Vector3(1, 2, 2), 0, true, { paint: 0, stains: [
    { from: [0, 1.5, -2], to: [0, 1.5, -1], radius: 0.6, grime: 1 }, { from: [0, 2, 1.5], to: [0, 2, 1.5], radius: 0.5, wear: 0.8 },
  ] })
  applySkin(box, SKIN.paint, L)
  const data = skinVolume([box], L)
  const at = (x: number, y: number, z: number, ch: 0 | 1 | 2 | 3): number => {
    const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - L.origin[a]!) / L.step)) as [number, number, number]
    return data[((k * V.y + j) * V.x + i) * 4 + ch]! / 255
  }

  it('空殼的裡面是滿的、外面是空的', () => {
    expect(at(0, 1.5, 0, 0)).toBe(1)
    expect(at(0, 2.35, 0, 0)).toBe(0)
  })

  it('使用痕跡落在登記的地方：線段旁邊最重，範圍外沒有，兩種各走各的通道', () => {
    expect(at(0, 1.5, -1.5, 2)).toBeGreaterThan(0.8)
    expect(at(0, 1.5, -1.5, 3)).toBe(0)
    expect(at(0, 1.5, 0, 2)).toBe(0)
    expect(at(0, 2, 1.5, 3)).toBeGreaterThan(0.5)
    expect(at(0, 2, 1.5, 2)).toBe(0)
  })

  /** 換模型之後位置沒跟著改的話，痕跡會落在空氣裡，不會報錯 */
  it('登記的每一塊痕跡都碰得到模型', () => {
    for (const { layout, parts } of groundSkinModels()) {
      for (const s of layout.spec.stains) {
        const from = new Vector3(...s.from), to = new Vector3(...s.to), tri = new Triangle(), p = new Vector3(), q = new Vector3()
        let best = Infinity
        for (const g of parts) {
          const k = g.getAttribute('skinAt')
          for (let i = 0; i < k.count; i += 3) {
            tri.setFromAttributeAndIndices(k, i, i + 1, i + 2)
            for (let u = 0; u <= 1; u += 0.25) {
              p.lerpVectors(from, to, u)
              best = Math.min(best, tri.closestPointToPoint(p, q).distanceTo(p))
            }
          }
        }
        expect(best, JSON.stringify(s)).toBeLessThan(s.radius * 0.6)
      }
    }
  })

  it('小凸塊的下緣各積一道髒：用得舊的才有，大塊的車身、靠近地面的不算', () => {
    const at = (w: number, h: number, d: number, y: number): BufferGeometry => {
      const g = new BoxGeometry(w, h, d).toNonIndexed().translate(0, y, 0)
      applySkin(g, SKIN.paint, L)
      return g
    }
    const lump = at(0.5, 0.3, 0.2, 1.5)
    const all = [at(2, 1, 4, 1.5), at(0.5, 0.3, 0.2, 0.3), lump]
    const found = lumpStains(all, { ...L.spec, used: 1 })
    expect(found).toHaveLength(1)
    expect(found[0]!.from[1]).toBeCloseTo(1.35)
    expect(Math.abs(found[0]!.to[0] - found[0]!.from[0])).toBeCloseTo(0.5)
    expect(lumpStains(all, L.spec)).toEqual([])
  })

  it('稜邊比平面空、離地近的地方比上方滿', () => {
    expect(at(1.03, 2.03, 0, 0)).toBeLessThan(at(0, 2.03, 0, 0) - 0.1)
    expect(at(1.3, 0.2, 0, 1)).toBeGreaterThan(at(1.3, 2.2, 0, 1) + 0.1)
  })
})

describe('材質', () => {
  it('著色器的每一段都接上了', () => {
    const m = new MeshStandardMaterial()
    installGroundSkin(m)
    const shader = { ...ShaderLib.standard, uniforms: {} as Record<string, unknown> }
    m.onBeforeCompile(shader as never, undefined as never)
    expect(shader.vertexShader).toContain('vSkinAt = skinAt;')
    for (const s of ['uniform highp sampler3D uSkinVolume;', 'skinAo = ', 'vSkinTurn * skinSlope', 'indirectSpecular *= skinAo', 'skinThrough * max']) {
      expect(shader.fragmentShader, s).toContain(s)
    }
    expect(shader.uniforms['uSkinVolume']).toBeDefined()
    expect(m.customProgramCacheKey()).toContain('groundSkin')
    m.dispose()
  })

  /** 換回存活材質時換錯的話，合批那一池對不上，車輛整批消失 */
  it('登記了 skin 的砲用新表面，更新之後不變；火車、油桶堆不用', () => {
    const targets = (['flakLight', 'flakHeavy', 'fuelDump', 'locomotive'] as const)
      .map((id, i) => createGroundTarget(i, id, 'red', i * 20, 0, 0))
    const models = createGroundModels(targets)
    const parts = models.object.children.slice(0, 4) as unknown as { material: MeshStandardMaterial }[]
    const vehicle = parts[0]!.material
    expect(vehicle.customProgramCacheKey()).toContain('groundSkin')
    for (const p of parts.slice(2)) expect(p.material.customProgramCacheKey()).not.toContain('groundSkin')
    const expected = [vehicle, vehicle, parts[2]!.material, parts[3]!.material]
    models.update(targets, new Vector3(), 0)
    expect(parts.map((p) => p.material)).toEqual(expected)
    models.dispose()
  })
})

describe('照著色器程式拆開', () => {
  /** 漏掉的種類會整塊不見，重複的會畫兩次 */
  it('每一種表面剛好歸一支程式', () => {
    expect(Object.values(GROUND_PROGRAMS).flat().sort((a, b) => a - b)).toEqual(Object.values(SKIN).sort((a, b) => a - b))
  })

  it('拆開之後三角形一個不少，每一塊只有自己那幾種', () => {
    const g = groundGeometry(GROUND_UNITS.find((u) => u.id === 'usTruck')!)
    const parts = splitByProgram(g)
    expect(parts.size).toBeGreaterThan(2)
    let total = 0
    for (const [program, part] of parts) {
      const kind = part.getAttribute('skinKind')
      total += part.index!.count
      for (let i = 0; i < kind.count; i++) expect(GROUND_PROGRAMS[program]).toContain(kind.getX(i))
      expect(Object.keys(part.attributes).sort()).toEqual(Object.keys(g.attributes).sort())
    }
    expect(total).toBe(g.getAttribute('position').count)
  })
})
