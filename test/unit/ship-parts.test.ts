import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Box3, BufferGeometry, Float32BufferAttribute, type Group, type Mesh } from 'three'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import { partTones, shipPartKind, shipParts, type ShipPartKind } from '../../src/render/shipParts'
import { applyShipSurface } from '../../src/render/shipAssets'
import { SHIP_LIVERIES, liveryVariant } from '../../src/render/shipLiveries'
import { SHIP_CLASSES, type ShipClassId } from '../../src/world/ships'

/** # 船的零件種類與深淺 */

describe('零件的深淺', () => {
  /** 三個不相連的零件：一大塊（兩個三角形共邊）、兩個小的 */
  function parts(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute([
      // 大塊：兩個三角形，共用 (1,0,0)–(0,1,0) 那條邊
      0, 0, 0, 1, 0, 0, 0, 1, 0,
      1, 0, 0, 1, 1, 0, 0, 1, 0,
      // 小塊一
      10, 0, 0, 11, 0, 0, 10, 1, 0,
      // 小塊二
      -10, 3, 5, -9, 3, 5, -10, 4, 5,
    ], 3))
    return g
  }

  /** 依重心分種類：大塊在原點附近、小塊一在 +X、小塊二在 −X */
  const KINDS: readonly ShipPartKind[] = [
    { name: 'big', tone: 1.3, boxes: [{ x: [0, 2], y: [0, 2], z: [-1, 1] }] },
    { name: 'far', tone: 0.6, boxes: [{ x: [5, 20] }] },
  ]

  /** 色階是畫面上的倍率；頂點色在線性空間相乘，所以寫進去的是 tone^2.2 */
  it('同一塊零件的頂點同一個倍率，照重心落在哪一種的框裡', () => {
    const t = partTones(parts(), KINDS, 'test')
    expect(t.length).toBe(12 * 3)
    for (let i = 0; i < 6 * 3; i++) expect(t[i]).toBeCloseTo(Math.pow(1.3, 2.2), 5)
    // 兩個小塊都在 |x| 5…20：x 用的是絕對值，兩舷同一種
    for (let i = 6 * 3; i < 12 * 3; i++) expect(t[i]).toBeCloseTo(Math.pow(0.6, 2.2), 5)
  })

  /** 【認尺寸】同一個位置附近的長砲管與方砲座，靠外框的長寬高分開 */
  it('框可以用零件外框的長寬高認', () => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute([
      // 長條：沿 z 4 m
      0, 0, 0, 0.3, 0, 0, 0, 0.3, 4,
      // 方塊：1 × 1 × 1
      0, 0, 10, 1, 0, 10, 0, 1, 11,
    ], 3))
    const kinds: readonly ShipPartKind[] = [
      { name: 'barrel', tone: 0.6, boxes: [{ dz: [3, 5] }] },
      { name: 'mount', tone: 1.2, boxes: [{ dx: [0.5, 1.5], dy: [0.5, 1.5], dz: [0.5, 1.5] }] },
    ]
    const t = partTones(g, kinds, 'test')
    expect(t[0]).toBeCloseTo(Math.pow(0.6, 2.2), 5)
    expect(t[3 * 3]).toBeCloseTo(Math.pow(1.2, 2.2), 5)
  })

  /** 【認不出來就丟】漏了一種的話那一塊會靜靜地維持原色，看起來像是忘了塗 */
  it('有零件落不進任何一種時丟錯', () => {
    expect(() => partTones(parts(), KINDS.slice(0, 1), 'test')).toThrow()
  })
})

describe('同一艦級的幾種圖案', () => {
  /** 【相鄰不同】灘頭的 LST 兩三艘一組並排，編號相鄰的兩艘同一種圖案的話看起來是複製的 */
  it('編號相鄰的兩艘選到不同的圖案；只有一種時都是 0', () => {
    for (let i = 0; i < 20; i++) {
      const v = liveryVariant(i, 3)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(3)
      expect(liveryVariant(i + 1, 3)).not.toBe(v)
      expect(liveryVariant(i, 1)).toBe(0)
    }
  })

})

async function loadShip(id: ShipClassId): Promise<Group> {
  const buf = readFileSync(`public${SHIP_CLASSES[id].url}`)
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const scene = await new Promise<Group>((res, rej) => {
    createGltfLoader().parse(bytes, '', (g) => res(g.scene), rej)
  })
  scene.updateMatrixWorld(true)
  return scene
}

/**
 * 每一艘有塗裝的船，與它每一種零件該有幾塊。
 *
 * 【依種類分深淺】各艦級 GLB 的零件逐一數得出來，GLB 換了要跟著對。
 * 每一塊都要認得出種類，而且每一種的塊數要對 —— 框畫錯的話某一塊會跑到隔壁那一種，
 * 只看「都有認到」抓不到。
 */
const SHIPS: readonly (readonly [ShipClassId, Readonly<Record<string, number>>])[] = [
  // 細件 26 是上層結構與砲械兩張表合計
  ['fletcher', {
    bridge: 3, house: 11, tub: 8, boat: 2, funnel: 3, fitting: 26,
    gun: 16, torpedo: 5, aa: 19, rack: 20, anchor: 8, guard: 8, mast: 2, director: 5,
    searchlight: 4, davit: 8, mouth: 2,
  }],
  // 砲桶 12（艏樓 20 mm 2、翼台 40 mm 2、舯部 20 mm 8）、小艇 4、煙囪 2、
  // 砲座 4（三座主砲、吊車座）、艦橋 5（艦橋兩層、翼台、艦尾射控塔、後塔）、
  // 甲板室 12；
  // 主砲 12（三座砲塔各三根砲管）、副砲 16（八座 5 吋的砲身與砲管）、
  // 機砲 26（40 mm 兩座各一架兩管、20 mm 十座各一身一管）、桅 5（前桅三件、主桅兩件）、
  // 射控 1、彈射器 2、吊車 3
  ['wichita', {
    house: 53, tub: 20, bridge: 11, funnel: 4, barbette: 5, boat: 4, turret: 18, aa: 66, catapult: 5, fitting: 45,
    director: 9, mast: 13, crane: 23, mouth: 2, secondary: 40,
  }],
  ['essex', {
    bridge: 9, funnel: 1, tub: 7, barbette: 10, director: 18, mouth: 2, mast: 7, radar: 12, radio: 100,
    gallery: 23, sponson: 18, hangar: 19, boat: 11, fitting: 31, anchor: 6, gun: 44, aa: 342,
  }],
  // 船殼 4（船殼、兩扇艏門、防浪牆）、艏錨 8、砲桶 14（八座與兩根柱，加艉甲板兩舷 40 mm 的桶與柱）、
  // 艦橋 2（艦橋、指揮塔）、甲板室 3（前後甲板室、艙口）、桅 15（主桅三件、兩座指揮桶塔各六件）、小艇 2、
  // 細件 56（欄杆 3、立柱 24、蘑菇通風口 12、通風管 3、艇架 8、絞盤 2、繫纜樁 4）、
  // 絞盤間 4、艉 22（護欄 2、斜撐 10、舵與舵桿 4、艉錨 6）、固定的 40 mm 4；
  // 砲 24（四座 40 mm 各三件、四座 20 mm 各三件）、救生筏 8、黑色的開口 4（艏門通道、甲板室、艦橋、指揮塔）
  ['lst', {
    hull: 4, anchor: 8, tub: 14, bridge: 2, house: 3, mast: 15, boat: 2, fitting: 56, winchroom: 4, stern: 22, gun: 4, aa: 24,
    raft: 8, hold: 4,
  }],
]

describe.each(SHIPS)('%s 套塗裝', (id, want) => {
  it('頂點不動：包圍盒與 GLB 相同', async () => {
    const scene = await loadShip(id)
    const before = new Box3().setFromObject(scene)
    applyShipSurface(scene, SHIP_LIVERIES[id]!)
    const after = new Box3().setFromObject(scene)
    for (const k of ['min', 'max'] as const) {
      before[k].toArray().forEach((v, i) => expect(after[k].toArray()[i]).toBeCloseTo(v, 3))
    }
  })

  it('每一塊零件都認得出種類，塊數與 GLB 相符', async () => {
    const def = SHIP_LIVERIES[id]!
    const scene = await loadShip(id)
    applyShipSurface(scene, def)
    const got: Record<string, number> = {}
    scene.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const c = mesh.geometry.getAttribute('color')
      const pos = mesh.geometry.getAttribute('position')
      expect(c.count).toBe(pos.count)
      const kinds = def.parts[mesh.name]
      if (kinds === undefined) {
        // 船殼與甲板維持原色
        for (let i = 0; i < c.count; i++) expect(c.getX(i), mesh.name).toBe(1)
        return
      }
      // 種類的框量的是艦體座標
      const parts = shipParts(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld))
      const found = Array.from({ length: parts.count }, (_, p) => shipPartKind(kinds, parts, p))
      found.forEach((k, p) => {
        expect(k, `${mesh.name} 第 ${p} 塊`).not.toBeNull()
        got[k!.name] = (got[k!.name] ?? 0) + 1
      })
      // 頂點色就是那一塊的種類的色階（換成線性）
      for (let i = 0; i < pos.count; i++) {
        expect(c.getX(i)).toBeCloseTo(Math.pow(found[parts.of[Math.floor(i / 3)]!]!.tone, 2.2), 6)
      }
      // 色階的幅度是 ±40%
      for (const k of kinds) {
        expect(k.tone, k.name).toBeGreaterThanOrEqual(0.6)
        expect(k.tone, k.name).toBeLessThanOrEqual(1.4)
      }
    })
    expect(got).toEqual(want)
  })
})
