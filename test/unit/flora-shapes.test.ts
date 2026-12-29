import { describe, it, expect } from 'vitest'
import {
  Box3, BufferAttribute, BufferGeometry, Color, Mesh, Vector3, type Material, type Object3D, type WebGLRenderer,
} from 'three'
import {
  BUILDING_DEPTH, BUILDING_ROOF, BUILDING_WALL, BUILDING_WIDTH, buildingGeometry, CROWN_SPAN,
  createFloraGeometries, disposeFloraGeometries, pointColorOf, POINT_POOLS, POINT_SIZE,
  POINT_Y, ROOF, WALL, type ModelPool,
} from '../../src/render/floraShapes'
import { BROAD_CROWN_R, BUSH_R, CONE_CROWN_R, TREE_HEIGHT } from '../../src/specs/flora'
import { HEDGE_BUSH_SPACING } from '../../src/render/flora'
import { createImpostors, framesOf } from '../../src/render/floraImpostor'
import { LeafPart, SEASON_CLIMATE, treeGeometry, VARIANTS, type Climate, type TreePool } from '../../src/render/floraTrees'
import { FLORA_COLORS, SEASONS } from '../../src/render/season'

const geo = createFloraGeometries()
const names = Object.keys(geo) as ModelPool[]
const BUILDINGS = ['house', 'houseSlate', 'barn', 'barnTar', 'church'] as const
const TREES: readonly TreePool[] = ['broad', 'cone', 'bush']
const CLIMATES: readonly Climate[] = ['summer', 'autumn', 'heath', 'steppe', 'snow', 'tropic']
/** 樹頂的上限與樹冠半徑的上限，m */
const LIMIT: Record<TreePool, readonly [number, number]> = {
  broad: [TREE_HEIGHT, BROAD_CROWN_R], cone: [TREE_HEIGHT, CONE_CROWN_R], bush: [CROWN_SPAN.bush.h, BUSH_R],
}
const attr = (g: BufferGeometry, k: string, form: number): BufferAttribute =>
  g.getAttribute(form === 0 ? k : `${k}${form}`) as BufferAttribute

/** 三角形數。池幾何有索引，`buildingGeometry` 沒有 */
function tris(g: BufferGeometry): number {
  const idx = g.getIndex()
  return (idx !== null ? idx.count : g.getAttribute('position').count) / 3
}

function bounds(g: BufferGeometry): Box3 {
  return new Box3().setFromBufferAttribute(
    g.getAttribute('position') as never,
  )
}

/** 幾何裡出現過的顏色，十六進位字串 */
function colours(g: BufferGeometry): Set<string> {
  const a = g.getAttribute('color')
  const out = new Set<string>()
  for (let i = 0; i < a.count; i++) {
    out.add([a.getX(i), a.getY(i), a.getZ(i)].map((v) => v.toFixed(4)).join(','))
  }
  return out
}

describe('建築的幾何', () => {
  it('三角形數與共用後的頂點數', () => {
    const want = { house: [18, 14], houseSlate: [18, 14], barn: [18, 14], barnTar: [18, 14], church: [34, 27] }
    for (const n of BUILDINGS) expect([n, tris(geo[n]), geo[n].getAttribute('position').count]).toEqual([n, ...want[n]])
  })

  it('底面都在 y = 0', () => {
    for (const n of BUILDINGS) expect([n, bounds(geo[n]).min.y]).toEqual([n, 0])
  })

  it('教堂的尖塔比任何一棟房子都高', () => {
    expect(bounds(geo.church).max.y).toBeGreaterThan(bounds(geo.house).max.y * 2)
    expect(bounds(geo.church).max.y).toBeGreaterThan(bounds(geo.barn).max.y * 2)
  })

  /**
   * 【建築只有一種形狀】房子、穀倉、倉庫的大小與樓高由實例各軸縮放決定；四個池
   * 只差顏色。形狀分家的話，佈置那一側算的牆外框（`BUILDING_WIDTH` 等）就對不上
   * 畫出來的東西 —— 建築會互相穿插而護欄抓不到
   */
  it('四種建築是同一個形狀，尺寸就是 BUILDING_* 那幾個常數', () => {
    const pos = Array.from(geo.house.getAttribute('position').array)
    for (const n of ['houseSlate', 'barn', 'barnTar'] as const) {
      expect([n, Array.from(geo[n].getAttribute('position').array)]).toEqual([n, pos])
    }
    const b = bounds(geo.house)
    // 牆的外框：屋頂四邊各出簷半公尺，所以外接盒比牆各大 1 m
    expect(b.max.x - b.min.x).toBeCloseTo(BUILDING_WIDTH + 1, 6)
    expect(b.max.z - b.min.z).toBeCloseTo(BUILDING_DEPTH + 1, 6)
    expect(b.max.y).toBeCloseTo(BUILDING_WALL + BUILDING_ROOF, 6)
  })

  it('房子的牆與屋頂是兩個顏色，教堂三個', () => {
    for (const n of ['house', 'houseSlate', 'barn', 'barnTar'] as const) {
      expect([n, colours(geo[n]).size]).toEqual([n, 2])
    }
    // 本堂牆、屋頂、尖頂
    expect(colours(geo.church).size).toBe(3)
  })

  /**
   * 【同一種牆的兩種屋頂只差屋頂】灰泥牆配新瓦或石板、磚木牆配老瓦或油毛氈。
   * 牆跟著變的話，一個鎮裡會有一成多的房子是灰牆。
   */
  it('同一種牆的兩種屋頂只有屋頂的顏色不同', () => {
    for (const [a, b] of [['house', 'houseSlate'], ['barn', 'barnTar']] as const) {
      const ca = geo[a].getAttribute('color')
      const cb = geo[b].getAttribute('color')
      expect(Array.from(geo[a].getAttribute('position').array)).toEqual(Array.from(geo[b].getAttribute('position').array))
      let differ = 0
      for (let i = 0; i < ca.count; i++) {
        if (ca.getX(i) !== cb.getX(i) || ca.getY(i) !== cb.getY(i) || ca.getZ(i) !== cb.getZ(i)) differ++
      }
      // 人字屋頂共用之後是 6 個頂點（屋簷四角、屋脊兩端）；牆的頂點一個都不能不同
      expect([a, differ]).toEqual([a, 6])
    }
  })

  /**
   * 【屋頂是風化的老瓦】新瓦的鮮磚紅（0xa8503a，紅是綠的 2.1 倍），從空中看整個
   * 鎮是一片亮紅。**比的是 sRGB** —— 頂點色存的是線性值，直接相除會把比例放大
   * 兩倍多。
   */
  it('黏土瓦的屋頂不是鮮紅：sRGB 下紅不過綠的 1.85 倍', () => {
    const col = geo.house.getAttribute('color')
    const c = new Color()
    let ratio = 0
    for (let i = 0; i < col.count; i++) {
      const hex = c.setRGB(col.getX(i), col.getY(i), col.getZ(i)).getHex()
      const r = (hex >> 16) & 0xff
      const g = (hex >> 8) & 0xff
      if (r > g * 1.2) ratio = r / g
    }
    expect(ratio).toBeGreaterThan(1.2)
    expect(ratio).toBeLessThan(1.85)
  })

  /**
   * 【每一面都要朝外】建築的材質是 `FrontSide`。形狀對軸上某一點是星形的，所以
   * `面法線 · (面心 − 該點) > 0` 就是朝外。包圍盒中心不行 —— 教堂是本堂加高塔，中心會落在塔身外面
   */
  it('每一個面的法線都朝外', () => {
    const v = [new Vector3(), new Vector3(), new Vector3()] as const
    const n = new Vector3()
    for (const name of BUILDINGS) {
      const pos = geo[name].getAttribute('position')
      const idx = geo[name].getIndex()!
      const inward: number[] = []
      for (let f = 0; f < idx.count; f += 3) {
        v.forEach((p, k) => p.fromBufferAttribute(pos, idx.getX(f + k)))
        const mid = v[0].clone().add(v[1]).add(v[2]).divideScalar(3)
        mid.y -= 2.5
        n.crossVectors(v[2].sub(v[1]), v[0].sub(v[1]))
        if (n.dot(mid) <= 0) inward.push(f / 3)
      }
      expect([name, inward]).toEqual([name, []])
    }
  })

  /** 【建築的樣板不共用頂點】`buildDepot` 收的零件要非索引 */
  it('buildingGeometry 沒有索引', () => {
    const g = buildingGeometry(WALL, ROOF)
    expect(g.getIndex()).toBeNull()
    expect(g.getAttribute('position').count).toBe(18 * 3)
    g.dispose()
  })
})

describe('立體樹', () => {
  /** 【三個造型共用索引】頂點數或部位對不上的話，某一個造型的葉片會接到樹幹上 */
  it('每種氣候：三個造型頂點數相同、每個頂點的部位相同', () => {
    for (const c of CLIMATES) {
      for (const pool of TREES) {
        const g = treeGeometry(pool, c, 0, 0xffffff)
        const n = g.getAttribute('position').count
        for (let s = 0; s < VARIANTS; s++) {
          for (const k of ['position', 'normal', 'aLeaf']) expect([c, pool, k, s, attr(g, k, s).count]).toEqual([c, pool, k, s, n])
          let differ = 0
          for (let i = 0; i < n; i++) if (attr(g, 'aLeaf', s).getZ(i) !== attr(g, 'aLeaf', 0).getZ(i)) differ++
          expect([c, pool, s, differ]).toEqual([c, pool, s, 0])
        }
      }
    }
  })

  it('每種氣候：座標與法線都是有限值，底部著地，高度與樹冠不超過上限', () => {
    for (const c of CLIMATES) {
      for (const pool of TREES) {
        const g = treeGeometry(pool, c, 0, 0xffffff)
        // 熱帶的針葉池放的是棕櫚與雨樹，寬度照闊葉
        const [top] = LIMIT[pool]
        const r = LIMIT[c === 'tropic' && pool === 'cone' ? 'broad' : pool][1]
        for (let s = 0; s < VARIANTS; s++) {
          const p = attr(g, 'position', s)
          const nor = attr(g, 'normal', s)
          let lo = Infinity
          let hi = -Infinity
          let wide = 0
          for (let i = 0; i < p.count; i++) {
            lo = Math.min(lo, p.getY(i))
            hi = Math.max(hi, p.getY(i))
            wide = Math.max(wide, Math.hypot(p.getX(i), p.getZ(i)))
          }
          const at = `${c} ${pool} ${s} 底${lo.toFixed(2)} 頂${hi.toFixed(2)} 寬${wide.toFixed(2)}`
          expect(Array.from(p.array).every(Number.isFinite), at).toBe(true)
          expect(Array.from(nor.array).every(Number.isFinite), at).toBe(true)
          expect(lo, at).toBeLessThan(0.5)
          // 貼地的葉片可以埋進土裡一點
          expect(lo, at).toBeGreaterThan(-1.5)
          expect(hi, at).toBeLessThanOrEqual(top * 1.12)
          expect(hi, at).toBeGreaterThan(top * 0.3)
          expect(wide, at).toBeLessThanOrEqual(r * 1.25)
        }
      }
    }
  })

  /** 【盒子要包三個造型】只包第一個的話，比它高的造型在畫面邊緣整格被剔掉 */
  it('剔除的盒子包得住每一個造型', () => {
    for (const c of CLIMATES) {
      for (const pool of TREES) {
        const g = treeGeometry(pool, c, 0, 0xffffff)
        const slack = g.boundingBox!.clone().expandByScalar(1e-3)
        for (let s = 0; s < VARIANTS; s++) {
          expect([c, pool, s, slack.containsBox(new Box3().setFromBufferAttribute(attr(g, 'position', s)))]).toEqual([c, pool, s, true])
        }
      }
    }
  })

  it('樹幹是樹幹色、其餘是這一季的樹冠色', () => {
    const hex = (g: BufferGeometry, i: number): number => {
      const c = g.getAttribute('color')
      return new Color(c.getX(i), c.getY(i), c.getZ(i)).getHex()
    }
    for (const s of SEASONS) {
      const g = createFloraGeometries(s)
      for (const [n, crown] of [['broadHigh', FLORA_COLORS[s].broadLeaf], ['coneHigh', FLORA_COLORS[s].conifer], ['bushHigh', FLORA_COLORS[s].bushLeaf]] as const) {
        const leaf = g[n].getAttribute('aLeaf')
        const bad: number[] = []
        for (let i = 0; i < leaf.count; i++) if (hex(g[n], i) !== (leaf.getZ(i) === LeafPart.trunk ? 0x4a3b2a : crown)) bad.push(i)
        expect([s, n, bad]).toEqual([s, n, []])
      }
      disposeFloraGeometries(g)
    }
  })

  it('灌木比它的間距寬：相鄰兩叢交疊才成一條連續的樹籬', () => {
    const b = bounds(geo.bushHigh)
    expect(b.max.x - b.min.x).toBeGreaterThan(HEDGE_BUSH_SPACING)
  })
})

describe('照片板子', () => {
  it('框從任何方位、仰角看都包得住整棵樹', () => {
    for (const pool of TREES) {
      const g = treeGeometry(pool, SEASON_CLIMATE.summer, 0, 0xffffff)
      framesOf(g).forEach((f, s) => {
        const p = attr(g, 'position', s)
        let far = 0
        let wide = 0
        for (let i = 0; i < p.count; i++) {
          far = Math.max(far, Math.hypot(p.getX(i), p.getY(i) - f.x, p.getZ(i)))
          wide = Math.max(wide, Math.hypot(p.getX(i), p.getZ(i)))
        }
        expect(far).toBeLessThan(f.y)
        expect(wide).toBeLessThanOrEqual(f.y * f.z + 1e-4)
      })
    }
  })

  /**
   * 【拍完丟掉暫用的幾何時，屬性要先拆掉】屬性是池幾何正在用的那幾條；three 丟幾何時連它們的
   * GPU 緩衝一起刪，近處的樹會整批消失而不報錯
   */
  it('拍照用完的幾何不帶著池的屬性一起丟；只拍一次', () => {
    const left: number[] = []
    const seen = new Set<BufferGeometry>()
    let draws = 0
    const renderer = {
      autoClear: true, getRenderTarget: () => null, setRenderTarget: () => {}, getClearAlpha: () => 1,
      getClearColor: (c: Color) => c, setClearColor: () => {}, clear: () => {}, initRenderTarget: () => {},
      domElement: { addEventListener: () => {}, removeEventListener: () => {} },
      render: (scene: Object3D) => {
        draws++
        scene.traverse((o) => {
          const m = o as Mesh<BufferGeometry, Material>
          if (!m.isMesh || !m.visible || seen.has(m.geometry) || m.geometry.getAttribute('aLeaf') === undefined) return
          const g = m.geometry
          seen.add(g)
          g.addEventListener('dispose', () => left.push(Object.keys(g.attributes).length))
        })
      },
    } as unknown as WebGLRenderer
    const shots = createImpostors({ broad: geo.broadHigh, cone: geo.coneHigh, bush: geo.bushHigh }, false)
    shots.shoot(renderer)
    expect(left).toEqual([0, 0, 0])
    const once = draws
    shots.shoot(renderer)
    expect(draws).toBe(once)
    shots.dispose()
  })
})

describe('點', () => {
  it('面積等於樹冠外框的側影、高度在樹冠中心、顏色是樹冠色', () => {
    const c = FLORA_COLORS.summer
    const want = {
      broadPoint: [BROAD_CROWN_R * CROWN_SPAN.broad.h, CROWN_SPAN.broad, c.broadLeaf],
      conePoint: [CONE_CROWN_R * CROWN_SPAN.cone.h, CROWN_SPAN.cone, c.conifer],
      bushPoint: [BUSH_R * CROWN_SPAN.bush.h, CROWN_SPAN.bush, c.bushLeaf],
    } as const
    for (const n of Object.keys(want) as (keyof typeof want)[]) {
      const [area, span, colour] = want[n]
      expect(POINT_SIZE[n] ** 2).toBeCloseTo(area, 6)
      expect(POINT_Y[n]).toBeCloseTo(span.y0 + span.h / 2, 6)
      expect(pointColorOf(n, 'summer')).toBe(colour)
    }
    expect(POINT_POOLS.slice().sort()).toEqual(Object.keys(want).sort())
  })
})

describe('幾何的收尾', () => {
  it('每個幾何都有法線與包圍球', () => {
    for (const n of names) {
      expect(geo[n].getAttribute('normal')).toBeDefined()
      expect(geo[n].boundingSphere).not.toBeNull()
    }
  })

  it('disposeFloraGeometries 把每一個都釋放掉', () => {
    const g = createFloraGeometries()
    const seen: string[] = []
    for (const n of Object.keys(g) as ModelPool[]) {
      g[n].addEventListener('dispose', () => seen.push(n))
    }
    disposeFloraGeometries(g)
    expect(seen.sort()).toEqual(names.slice().sort())
  })
})
