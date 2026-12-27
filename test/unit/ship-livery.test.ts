import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  Box3, BufferGeometry, Color, Float32BufferAttribute, Texture,
  type Group, type Material, type Mesh, type MeshStandardMaterial, type Object3D,
} from 'three'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import {
  SHIP_LIVERY_HEIGHT, SHIP_LIVERY_WIDTH, applyShipLiveryUv, partTones, shipLiveryRects,
  shipPartKind, shipParts,
  type ShipLiveryLayout, type ShipPartKind, type ShipRect, type ShipStrip,
} from '../../src/render/shipLivery'
import { applyShipLivery, liveryVariantOf } from '../../src/render/ships'
import { SHIP_LIVERIES, liveryVariant } from '../../src/render/shipLiveries'
import { SHIP_CLASSES, type ShipClassId } from '../../src/world/ships'

/**
 * # 船的塗裝 UV
 *
 * 守的是「每一個面投到對的那一條、方向對」。畫得好不好看由截圖裁定。
 */

/** 一艘 100 m 長、艦首在 −Z 的假船 */
const L: ShipLiveryLayout = {
  url: '', scale: 10, zMin: -50, zMax: 50, yMin: -2, yMax: 10, halfBeam: 5,
}

/** 單一個三角形（逆時針為正面）的幾何 */
function tri(a: number[], b: number[], c: number[]): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute([...a, ...b, ...c], 3))
  return g
}

/** 三個頂點的像素座標 */
function px(g: BufferGeometry): number[][] {
  const uv = g.getAttribute('uv')
  return [0, 1, 2].map((i) => [uv.getX(i) * SHIP_LIVERY_WIDTH, uv.getY(i) * SHIP_LIVERY_HEIGHT])
}

function inside(p: number[], strip: ShipStrip, layout = L): boolean {
  const r = shipLiveryRects(layout)[strip]
  return p[0]! >= r.x - 1e-6 && p[0]! <= r.x + r.w + 1e-6
    && p[1]! >= r.y - 1e-6 && p[1]! <= r.y + r.h + 1e-6
}

// 右舷立面（法線 +X）：z 由 10 到 −10、y 由 0 到 4
const STBD = tri([5, 0, 10], [5, 0, -10], [5, 4, 0])
// 左舷立面（法線 −X）
const PORT = tri([-5, 0, -10], [-5, 0, 10], [-5, 4, 0])
// 朝上的面（法線 +Y）
const UP = tri([0, 6, 0], [1, 6, 1], [1, 6, -1])

describe('船的塗裝 UV', () => {
  it('左舷立面 → 左舷條，右舷立面 → 右舷條', () => {
    const p = PORT.clone(); applyShipLiveryUv(p, 'body', L)
    const s = STBD.clone(); applyShipLiveryUv(s, 'body', L)
    for (const q of px(p)) expect(inside(q, 'port')).toBe(true)
    for (const q of px(s)) expect(inside(q, 'starboard')).toBe(true)
  })

  /** 【站在那一側看過去】畫圖的照看到的畫：左舷看艦首在左、右舷看艦首在右，上面在上 */
  it('左舷條艦首在左、右舷條艦首在右，兩條都是上面在上', () => {
    const p = PORT.clone(); applyShipLiveryUv(p, 'body', L)
    const [pBow, pAft, pTop] = px(p) as [number[], number[], number[]]
    expect(pBow[0]).toBeLessThan(pAft[0]!)
    expect(pTop[1]).toBeLessThan(pBow[1]!)
    const s = STBD.clone(); applyShipLiveryUv(s, 'body', L)
    const [sAft, sBow, sTop] = px(s) as [number[], number[], number[]]
    expect(sBow[0]).toBeGreaterThan(sAft[0]!)
    expect(sTop[1]).toBeLessThan(sBow[1]!)
  })

  /** 【頂面有鋼板與髒污】朝上的面俯視投影到頂面區，方向與甲板條相同：艦首在左、右舷在上 */
  it('朝上的船身面 → 頂面區，艦首在左、右舷在上', () => {
    const g = UP.clone(); applyShipLiveryUv(g, 'body', L)
    const [c, stbdAft, stbdBow] = px(g) as [number[], number[], number[]]
    for (const q of [c, stbdAft, stbdBow]) expect(inside(q, 'top')).toBe(true)
    expect(stbdBow[0]).toBeLessThan(stbdAft[0]!)
    expect(stbdBow[1]).toBeLessThan(c[1]!)
    // 比例與側條相同：1 m 是 scale px
    expect(stbdAft[0]! - stbdBow[0]!).toBeCloseTo(2 * L.scale, 6)
  })

  /** 【比頂面區大就縮】放不下的話會伸到頂面區外、讀到別的漆 */
  it('比頂面區大的零件等比縮小，整塊都在頂面區內', () => {
    const big = new BufferGeometry()
    big.setAttribute('position', new Float32BufferAttribute([
      -5, 6, -150, -5, 6, 150, 5, 6, 150,
      -5, 6, -150, 5, 6, 150, 5, 6, -150,
    ], 3))
    applyShipLiveryUv(big, 'body', L)
    const uv = big.getAttribute('uv')
    const r = shipLiveryRects(L).top
    let u0 = Infinity, u1 = -Infinity
    for (let i = 0; i < uv.count; i++) {
      const x = uv.getX(i) * SHIP_LIVERY_WIDTH, y = uv.getY(i) * SHIP_LIVERY_HEIGHT
      expect(inside([x, y], 'top')).toBe(true)
      u0 = Math.min(u0, x); u1 = Math.max(u1, x)
    }
    // 300 m 在 10 px/m 是 3000 px，縮到頂面區的寬
    expect(u1 - u0).toBeCloseTo(r.w, 3)
  })

  /** 【每塊零件錯開】並排的兩塊頂面讀到頂面區的不同地方，看起來才不會一模一樣 */
  it('兩塊不相連的頂面擺在頂面區的不同位置', () => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute([
      0, 6, 0, 1, 6, 1, 1, 6, -1,
      0, 6, 20, 1, 6, 21, 1, 6, 19,
    ], 3))
    applyShipLiveryUv(g, 'body', L)
    const uv = g.getAttribute('uv')
    // 兩塊的形狀相同、只差 z 20 m；擺法照零件錯開：UV 既不重疊，也不是 20 m 的平移
    const du = (uv.getX(3) - uv.getX(0)) * SHIP_LIVERY_WIDTH
    const dv = (uv.getY(3) - uv.getY(0)) * SHIP_LIVERY_HEIGHT
    expect(Math.hypot(du, dv)).toBeGreaterThan(5)
    expect(Math.abs(du - 20 * L.scale) + Math.abs(dv)).toBeGreaterThan(5)
  })

  /** 【取大的空位】船短的時候右側空出一整欄，比甲板條下方的橫帶大 */
  it('船短時頂面區在右側直欄，船長時在下方橫帶', () => {
    const long = shipLiveryRects(L)
    expect(long.top.y).toBeGreaterThan(long.deck.y + long.deck.h)
    const short = shipLiveryRects({ ...L, zMin: -30, zMax: 30 })
    expect(short.top.x).toBeGreaterThan(short.deck.x + short.deck.w)
  })

  /** 【俯視不是鏡像】地圖上往西開的船，右舷朝北。左舷在上的話是從船底往上看 */
  it('甲板面 → 甲板條，艦首在左、右舷在上', () => {
    // 艦首左舷、艦首右舷、艦尾中線
    const g = tri([-4, 6, -40], [4, 6, -40], [0, 6, 40])
    applyShipLiveryUv(g, 'deck', L)
    const [bowPort, bowStbd, aft] = px(g) as [number[], number[], number[]]
    for (const q of [bowPort, bowStbd, aft]) expect(inside(q, 'deck')).toBe(true)
    expect(bowPort[0]).toBeLessThan(aft[0]!)
    expect(bowStbd[1]).toBeLessThan(bowPort[1]!)
  })

  /** 【前後壁不算朝上】法線 (0, 0, 1) 的水平分量在 z；只比 nx 的話它會被漆成甲板藍 */
  it('朝前後的立面不進頂面區', () => {
    const g = tri([1, 0, 20], [3, 0, 20], [2, 3, 20])
    applyShipLiveryUv(g, 'body', L)
    for (const q of px(g)) expect(inside(q, 'top')).toBe(false)
  })

  /**
   * 【mipmap 不滲色】縮小時一個像素會跨出條外；條與條之間要有畫圖腳本延色的空間。
   * 16 px 撐到第 3 級 mip（8 px 一格）仍只讀到同一條的漆
   */
  it('各區之間、各區與圖邊至少隔 16 px', () => {
    const MIN = 16
    const r = shipLiveryRects(L)
    expect(r.starboard.y - (r.port.y + r.port.h)).toBeGreaterThanOrEqual(MIN)
    expect(r.deck.y - (r.starboard.y + r.starboard.h)).toBeGreaterThanOrEqual(MIN)
    const apart = r.top.y - (r.deck.y + r.deck.h) >= MIN || r.top.x - (r.deck.x + r.deck.w) >= MIN
    expect(apart).toBe(true)
    for (const k of ['port', 'starboard', 'deck', 'top'] as const) {
      expect(r[k].x).toBeGreaterThanOrEqual(MIN)
      expect(r[k].y).toBeGreaterThanOrEqual(MIN)
      expect(SHIP_LIVERY_WIDTH - (r[k].x + r[k].w)).toBeGreaterThanOrEqual(MIN)
      expect(SHIP_LIVERY_HEIGHT - (r[k].y + r[k].h)).toBeGreaterThanOrEqual(MIN)
    }
  })

  /** 【朝前後的面照重心分】法線沒有左右分量；一個面的三個頂點要進同一條，否則會被撕開 */
  it('朝前後的面照重心的 x 分左右舷', () => {
    // 法線 −Z（朝艦首）的一面，重心在右舷
    const g = tri([1, 0, -20], [3, 0, -20], [2, 3, -20])
    applyShipLiveryUv(g, 'body', L)
    for (const q of px(g)) expect(inside(q, 'starboard')).toBe(true)
    const h = tri([-3, 0, -20], [-1, 0, -20], [-2, 3, -20])
    applyShipLiveryUv(h, 'body', L)
    for (const q of px(h)) expect(inside(q, 'port')).toBe(true)
  })

  /** 【放不下就丟】超出的部分會讀到隔壁那一條的漆，而且不報錯 */
  it('三條放不進貼圖時丟錯', () => {
    expect(() => shipLiveryRects({ ...L, scale: 30 })).toThrow()
    expect(() => shipLiveryRects({ ...L, yMax: 200 })).toThrow()
  })

  it('有索引的幾何丟錯：相鄰面可能歸到不同條', () => {
    const g = UP.clone()
    g.setIndex([0, 1, 2])
    expect(() => applyShipLiveryUv(g, 'body', L)).toThrow()
  })
})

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

  it('LST 有三種圖案', () => {
    expect(SHIP_LIVERIES.lst!.variants?.length).toBe(2)
  })

  /** 【只換貼圖】幾何與沒吃貼圖的材質共用；原本那一份不能被改到 */
  it('換圖案的樣板只換吃貼圖的材質', async () => {
    const def = SHIP_LIVERIES.lst!
    const base = await loadShip('lst')
    const a = new Texture()
    const b = new Texture()
    applyShipLivery(base, def, a)
    const v = liveryVariantOf(base, a, b)
    const meshes = (root: Object3D) => {
      const out: Mesh[] = []
      root.traverse((o) => { if ((o as Mesh).isMesh) out.push(o as Mesh) })
      return out
    }
    const [bs, vs] = [meshes(base), meshes(v)]
    expect(vs.length).toBe(bs.length)
    let textured = 0
    for (let i = 0; i < bs.length; i++) {
      const bm = bs[i]!.material as MeshStandardMaterial
      const vm = vs[i]!.material as MeshStandardMaterial
      expect(vs[i]!.geometry).toBe(bs[i]!.geometry)
      if (bm.map === a) {
        textured++
        expect(vm.map).toBe(b)
        expect(vm).not.toBe(bm)
      } else {
        expect(vm).toBe(bm)
      }
    }
    expect(textured).toBeGreaterThan(0)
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

/** 像素點落在哪一區；都不在回 null */
function stripOf(x: number, y: number, rects: Record<ShipStrip, ShipRect>): ShipStrip | null {
  for (const k of ['port', 'starboard', 'deck', 'top'] as const) {
    const r = rects[k]
    if (x >= r.x - 1e-3 && x <= r.x + r.w + 1e-3 && y >= r.y - 1e-3 && y <= r.y + r.h + 1e-3) return k
  }
  return null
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
  /**
   * 走真的 `applyShipLivery`：UV 是從套完的網格讀回來的，區是照像素位置自己判的，
   * 朝向是自己算法線 —— 不借用分類函式回報的任何東西
   */
  it('船殼緩折有連續法線，LST 同一網格的其他零件保持平面', async () => {
    const scene = await loadShip(id)
    const def = SHIP_LIVERIES[id]!
    applyShipLivery(scene, def, new Texture())
    let curved = 0
    scene.traverse(o => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const mat = mesh.material as MeshStandardMaterial
      if (def.kinds[mat.name] !== 'body') return
      if (id !== 'lst' && !mesh.parent?.name.endsWith('_Hull')) return
      expect(mat.flatShading).toBe(false)
      const g = mesh.geometry
      const n = g.getAttribute('normal')
      const parts = id === 'lst' ? shipParts(g) : null
      for (let i = 0; i < n.count; i += 3) {
        const delta = Math.hypot(n.getX(i) - n.getX(i + 1), n.getY(i) - n.getY(i + 1),
          n.getZ(i) - n.getZ(i + 1))
        if (parts && parts.extent[parts.of[i / 3]! * 3 + 2]! < 90) expect(delta).toBe(0)
        else if (delta > 0.001) curved++
      }
    })
    expect(curved).toBeGreaterThan(0)
  })

  it('每一個船身／甲板面整面落在一區，而且那一區與它的朝向相符', async () => {
    const def = SHIP_LIVERIES[id]!
    const scene = await loadShip(id)
    applyShipLivery(scene, def, new Texture())
    const rects = shipLiveryRects(def.layout)
    // 朝上的判定是 35.5°（1 : 1.4）；兩邊各留 0.5° 給浮點
    const UP = 36 * Math.PI / 180
    const SIDE = 35 * Math.PI / 180
    const counts: Record<string, number> = {}
    scene.traverse((o: Object3D) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const kind = def.kinds[(mesh.material as Material).name]
      if (kind !== 'body' && kind !== 'deck') return
      const pos = mesh.geometry.getAttribute('position')
      const uv = mesh.geometry.getAttribute('uv')
      expect(uv, mesh.name).toBeDefined()
      expect(uv.count).toBe(pos.count)
      for (let i = 0; i + 2 < pos.count; i += 3) {
        const s = [0, 1, 2].map((k) => stripOf(
          uv.getX(i + k) * SHIP_LIVERY_WIDTH, uv.getY(i + k) * SHIP_LIVERY_HEIGHT, rects))
        expect(s[0], `${mesh.name} 第 ${i / 3} 面`).not.toBeNull()
        expect(s[1]).toBe(s[0])
        expect(s[2]).toBe(s[0])
        const strip = s[0]!
        counts[strip] = (counts[strip] ?? 0) + 1
        const ux = pos.getX(i + 1) - pos.getX(i), uy = pos.getY(i + 1) - pos.getY(i), uz = pos.getZ(i + 1) - pos.getZ(i)
        const vx = pos.getX(i + 2) - pos.getX(i), vy = pos.getY(i + 2) - pos.getY(i), vz = pos.getZ(i + 2) - pos.getZ(i)
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
        const tilt = Math.acos(ny / Math.hypot(nx, ny, nz))
        if (kind === 'deck') expect(strip).toBe('deck')
        else if (strip === 'top') expect(tilt, `${mesh.name} 第 ${i / 3} 面`).toBeLessThanOrEqual(UP)
        else {
          expect(tilt, `${mesh.name} 第 ${i / 3} 面`).toBeGreaterThanOrEqual(SIDE)
          // 明顯朝左右的面進自己那一舷
          const side = nx / Math.hypot(nx, ny, nz)
          if (side > 0.5) expect(strip).toBe('starboard')
          if (side < -0.5) expect(strip).toBe('port')
        }
      }
    })
    for (const s of ['port', 'starboard', 'deck', 'top']) expect(counts[s], s).toBeGreaterThan(0)
  })

  it('船身與甲板吃貼圖、顏色歸白；細部換成塗裝的顏色、吃髒污圖；頂點不動', async () => {
    const def = SHIP_LIVERIES[id]!
    const scene = await loadShip(id)
    const before = new Box3().setFromObject(scene)
    const tex = new Texture()
    const grime = new Texture()
    applyShipLivery(scene, def, tex, grime)
    const after = new Box3().setFromObject(scene)
    expect(after.min.toArray()).toEqual(before.min.toArray())
    expect(after.max.toArray()).toEqual(before.max.toArray())
    const want = new Color(def.accentColor).getHex()
    const seen = new Set<string>()
    let totalUpFaces = 0
    scene.traverse((o: Object3D) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const m = mesh.material as MeshStandardMaterial
      const kind = def.kinds[m.name]
      if (kind === undefined) return
      seen.add(kind)
      if (kind === 'accent') {
        expect(m.color.getHex()).toBe(want)
        // 【細件照船身的投影讀髒污圖】少了 UV 的話整個細件讀同一個像素
        expect(m.map).toBe(grime)
        const baked = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
        const pos = baked.getAttribute('position')
        const uv = mesh.geometry.getAttribute('uv')
        expect(uv?.count).toBe(pos.count)
        // 細件朝上的面讀頂面區（有髒污），不是甲板條（不蓋髒污）
        const top = shipLiveryRects(def.layout).top
        let ups = 0
        for (let i = 0; i + 2 < pos.count; i += 3) {
          const ux = pos.getX(i + 1) - pos.getX(i), uy = pos.getY(i + 1) - pos.getY(i), uz = pos.getZ(i + 1) - pos.getZ(i)
          const vx = pos.getX(i + 2) - pos.getX(i), vy = pos.getY(i + 2) - pos.getY(i), vz = pos.getZ(i + 2) - pos.getZ(i)
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
          if (ny < 1.5 * Math.hypot(nx, nz)) continue
          ups++
          for (let k = 0; k < 3; k++) {
            const x = uv.getX(i + k) * SHIP_LIVERY_WIDTH, y = uv.getY(i + k) * SHIP_LIVERY_HEIGHT
            expect(x >= top.x - 1e-3 && x <= top.x + top.w + 1e-3 && y >= top.y - 1e-3 && y <= top.y + top.h + 1e-3,
              `${mesh.name} 第 ${i / 3} 面`).toBe(true)
          }
        }
        totalUpFaces += ups
        baked.dispose()
      } else {
        expect(m.map).toBe(tex)
        expect(m.color.getHex()).toBe(0xffffff)
      }
    })
    // Individual split gun meshes may have no upward-facing triangles.
    expect(totalUpFaces).toBeGreaterThan(0)
    expect([...seen].sort()).toEqual(['accent', 'body', 'deck'])
  })

  it('每一塊零件都認得出種類，塊數與 GLB 相符', async () => {
    const def = SHIP_LIVERIES[id]!
    const scene = await loadShip(id)
    applyShipLivery(scene, def, new Texture())
    const got: Record<string, number> = {}
    scene.traverse((o: Object3D) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const m = mesh.material as MeshStandardMaterial
      const kind = def.kinds[m.name]
      if (kind !== 'accent' && kind !== 'body') return
      expect(m.vertexColors, mesh.name).toBe(true)
      const c = mesh.geometry.getAttribute('color')
      const pos = mesh.geometry.getAttribute('position')
      expect(c.count).toBe(pos.count)
      const kinds = def.parts[mesh.name]
      if (kinds === undefined) {
        // 船殼維持原色
        for (let i = 0; i < c.count; i++) expect(c.getX(i), mesh.name).toBe(1)
        return
      }
      const parts = shipParts(mesh.geometry)
      const kindOf = (p: number) => shipPartKind(kinds, parts, p)
      for (let p = 0; p < parts.count; p++) {
        const k = kindOf(p)
        expect(k, `${mesh.name} 第 ${p} 塊`).not.toBeNull()
        got[k!.name] = (got[k!.name] ?? 0) + 1
      }
      // 頂點色就是那一塊的種類的色階（換成線性）
      for (let i = 0; i < pos.count; i++) {
        expect(c.getX(i)).toBeCloseTo(Math.pow(kindOf(parts.of[Math.floor(i / 3)]!)!.tone, 2.2), 6)
      }
      // 【±40%】負責人指定的幅度
      for (const k of kinds) {
        expect(k.tone, k.name).toBeGreaterThanOrEqual(0.6)
        expect(k.tone, k.name).toBeLessThanOrEqual(1.4)
      }
    })
    expect(got).toEqual(want)
  })
})
