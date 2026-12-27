import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Vector3, type Mesh, type Object3D } from 'three'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import { SHIP_ITEM, SHIP_PROGRAMS, SHIP_SKIN, deckHeight, fixedGunPainted } from '../../src/render/geometry/shipSkin'
import { SHIP_LIVERIES } from '../../src/render/shipLiveries'
import { applyShipSurface, finishShipSurface, shipCamoVariants, type ShipSkinned } from '../../src/render/shipAssets'
import { SHIP_GUN_PREFIX, prepareShipGuns } from '../../src/render/geometry/shipGuns'
import { CAMO_HEIGHT, CAMO_SIDE, CAMO_WIDTH, CAMO_Z, camoField } from '../../src/render/geometry/shipCamo'
import { SHIP_CLASSES, createShip, type ShipClassId } from '../../src/world/ships'

async function load(url: string): Promise<Object3D> {
  const b = readFileSync(`models-src${url.replace('/models', '')}`)
  return (await createGltfLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '')).scene
}

const def = SHIP_LIVERIES.fletcher!
let high: Object3D, low: Object3D, skinned: ShipSkinned
beforeAll(async () => {
  high = await load(SHIP_CLASSES.fletcher.url)
  low = await load(def.far!.url)
  skinned = applyShipSurface(high, def)
  applyShipSurface(low, def, skinned)
  finishShipSurface(low, skinned)
})

function kinds(root: Object3D): Set<number> {
  const out = new Set<number>()
  root.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const k = mesh.geometry.getAttribute('skinKind')
    for (let i = 0; i < k.count; i++) out.add(k.getX(i))
  })
  return out
}

describe('Fletcher 的逐像素表面', () => {
  it('低模的砲、煙囪、艦橋認得出來，材質與正式模型同一份', () => {
    const k = kinds(low)
    for (const want of ['hull', 'deck', 'house', 'bridge', 'funnel', 'gun', 'torpedo', 'mast'] as const) expect(k, want).toContain(SHIP_SKIN[want])
    low.traverse((o) => {
      const mesh = o as Mesh
      if (mesh.isMesh) expect([...skinned.materials.values()]).toContain(mesh.material)
    })
  })

  it('甲板高度從艦首往後降，舷側突出的砲座不影響', () => {
    expect(deckHeight(skinned.layout, -57)).toBeGreaterThan(5.5)
    expect(deckHeight(skinned.layout, 15)).toBeLessThan(3.2)
    expect(deckHeight(skinned.layout, 50)).toBeCloseTo(2.6, 0)
  })

  it('甲板半寬：兩頭收窄，不把高出甲板的砲座平台算進去', () => {
    const { half, deck, zMin, zMax } = skinned.layout
    const at = (z: number): number => half[Math.round((z - zMin) / (zMax - zMin) * (deck.length - 1))]!
    expect(at(-50)).toBeLessThan(at(-20))
    expect(at(-20)).toBeLessThan(at(0) + 0.5)
    expect(Math.max(...half)).toBeLessThan(6.1)
    expect(Math.min(...half.slice(1, -1))).toBeGreaterThan(0.3)
  })

  it('體積：船殼裡面是滿的，船外的空中是空的', () => {
    const { volume, origin, size, step } = skinned.layout
    const at = (x: number, y: number, z: number): number => {
      const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - origin[a]!) / step)) as [number, number, number]
      return volume[((k * size[1] + j) * size[0] + i) * 2]!
    }
    expect(at(0, 1, 0)).toBe(255)
    expect(at(6.5, 12, 0)).toBe(0)
  })
})

describe('有逐像素表面的艦級', () => {
  const SKINNED = (Object.keys(SHIP_LIVERIES) as ShipClassId[]).filter((id) => SHIP_LIVERIES[id]!.skin !== undefined)
  const roots = new Map<ShipClassId, Object3D>()
  beforeAll(async () => {
    for (const id of SKINNED) {
      const root = await load(SHIP_CLASSES[id].url)
      roots.set(id, root)
      const from = applyShipSurface(root, SHIP_LIVERIES[id]!)
      const far = SHIP_LIVERIES[id]!.far
      if (far !== undefined) applyShipSurface(await load(far.url), SHIP_LIVERIES[id]!, from)
    }
  })

  it('每一種表面都有零件用到', () => {
    const all = new Set([...roots.values()].flatMap((r) => [...kinds(r)]))
    expect([...all].sort((a, b) => a - b)).toEqual([...new Set(Object.values(SHIP_SKIN))].sort((a, b) => a - b))
  })

  it.each(SKINNED)('%s 登記的甲板小件每一件都對得到零件，沒登記的零件不會被認成小件', (id) => {
    const def = SHIP_LIVERIES[id]!
    const seen = new Set<string>()
    const span = (v: number): string => v.toFixed(2)
    roots.get(id)!.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const g = mesh.geometry, k = g.getAttribute('skinKind'), at = g.getAttribute('skinAt'), part = g.getAttribute('skinPart')
      for (let i = 0; i < k.count; i++) {
        if (k.getY(i) < 1.5) continue
        expect(k.getX(i)).toBe(SHIP_SKIN.fitting)
        // 外框的原點加上半個外框：同一塊零件的每個頂點算出來都一樣
        const s = g.getAttribute('skinSize')
        const x = Math.abs(at.getX(i) - part.getX(i) + s.getX(i) / 2), z = at.getZ(i) - part.getZ(i) + s.getZ(i) / 2
        const hit = def.skin!.items.find((e) => SHIP_ITEM[e[0]] === k.getY(i) && Math.hypot(e[1] - x, e[2] - z) < 0.25)
        expect(hit, `${span(x)}, ${span(z)}`).toBeDefined()
        seen.add(hit!.join())
      }
    })
    expect([...seen].sort()).toEqual(def.skin!.items.map((e) => e.join()).sort())
  })
})

describe('照著色器程式併網格', () => {
  const triangles = (root: Object3D): number => {
    let n = 0
    root.traverse((o) => { if ((o as Mesh).isMesh) n += ((o as Mesh).geometry.index ?? (o as Mesh).geometry.getAttribute('position')).count / 3 })
    return n
  }

  it.each(Object.keys(SHIP_LIVERIES) as ShipClassId[])('%s：每一塊只有自己那支程式畫的零件，三角形不增不減，會轉的砲留在原地', async (id) => {
    const root = await load(SHIP_CLASSES[id].url)
    const from = applyShipSurface(root, SHIP_LIVERIES[id]!)
    prepareShipGuns(root, id)
    const before = triangles(root)
    finishShipSurface(root, from)
    expect(triangles(root)).toBe(before)
    let guns = 0, fixed = 0
    root.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const program = [...from.materials].find(([, m]) => m === mesh.material)?.[0]
      expect(program, mesh.name).toBeDefined()
      for (const k of kinds(mesh.clone(false))) expect(SHIP_PROGRAMS[program!], mesh.name).toContain(k)
      if (mesh.name.startsWith(SHIP_GUN_PREFIX)) guns++
      else fixed++
    })
    expect(guns).toBeGreaterThan(0)
    // 繪製次數：一支程式一塊
    expect(fixed).toBeLessThanOrEqual(from.materials.size)
  })
})

describe('Essex 的逐像素表面', () => {
  const part = (root: Object3D, name: string): Mesh => root.getObjectByName(name) as Mesh
  let essex: Object3D, skin: ShipSkinned
  beforeAll(async () => {
    essex = await load(SHIP_CLASSES.essex.url)
    skin = applyShipSurface(essex, SHIP_LIVERIES.essex!)
  })

  it('飛行甲板與舷側升降機是飛行甲板，機庫底下船殼上的甲板不是', () => {
    for (const name of ['ESSEX_Deck', 'ESSEX_Elevator']) expect([...kinds(part(essex, name))], name).toEqual([SHIP_SKIN.flight])
    expect(kinds(essex)).toContain(SHIP_SKIN.deck)
    expect(deckHeight(skin.layout, 0)).toBeLessThan(10)
  })

  it('轉了角度停放的砲座，表面讀到的是艦體座標的法線', () => {
    const mesh = part(essex, 'ESSEX_mount_flak_s1')
    essex.updateMatrixWorld(true)
    const own = mesh.geometry.getAttribute('normal'), ship = mesh.geometry.getAttribute('skinNormal')
    let turned = 0
    for (let i = 0; i < own.count; i++) {
      const n = new Vector3().fromBufferAttribute(own, i), want = n.clone().transformDirection(mesh.matrixWorld)
      expect(want.distanceTo(new Vector3().fromBufferAttribute(ship, i))).toBeLessThan(1e-3)
      if (want.distanceTo(n) > 0.5) turned++
    }
    expect(turned).toBeGreaterThan(0)
  })

  it('登記的升降機與彈射器都在飛行甲板的範圍裡', () => {
    const f = SHIP_LIVERIES.essex!.skin!.flight!
    for (const [z, x, hz, hx] of f.lifts) {
      expect(Math.abs(z) + hz).toBeLessThan(128)
      expect(Math.abs(x) + hx).toBeLessThan(f.starboard[4])
    }
    expect(f.catapults[1]).toBeGreaterThan(skin.layout.zMin)
  })
})

describe('LST 的逐像素表面', () => {
  const def = SHIP_LIVERIES.lst!
  let lst: Object3D, far: Object3D, skin: ShipSkinned
  beforeAll(async () => {
    lst = await load(SHIP_CLASSES.lst.url)
    far = await load(def.far!.url)
    skin = applyShipSurface(lst, def)
    applyShipSurface(far, def, skin)
  })

  it('跳板不算甲板：艦首的甲板高度不被它拉低', () => {
    for (const z of [-50, -46, -44]) expect(deckHeight(skin.layout, z), `${z}`).toBeGreaterThan(8)
    expect(kinds(lst.getObjectByName('LST_Deck_merged')!)).toEqual(new Set([SHIP_SKIN.deck, SHIP_SKIN.ramp]))
  })

  it('每一種迷彩一份：船身與甲板的材質不同，砲的材質與幾何共用，低模與正式模型同一種', () => {
    prepareShipGuns(lst, 'lst')
    finishShipSurface(lst, skin)
    finishShipSurface(far, skin)
    const v = shipCamoVariants([lst, far], def, skin)
    expect(v.length).toBe(3)
    const mesh = (root: Object3D, name: string): Mesh => root.getObjectByName(name) as Mesh
    const bodies = v.map((r) => mesh(r[0]!, 'shipSkin.hull'))
    expect(new Set(bodies.map((m) => m.material)).size).toBe(3)
    expect(new Set(bodies.map((m) => m.geometry)).size).toBe(1)
    expect(new Set(v.map((r) => mesh(r[0]!, SHIP_GUN_PREFIX + 'autocannon_c1').material)).size).toBe(1)
    v.forEach((r, k) => expect(mesh(r[1]!, 'shipSkin.hull').material).toBe(bodies[k]!.material))
  })

  it('迷彩的距離場：色塊裡是負的、邊界上是零、後面的疊在前面上', () => {
    const field = camoField([{
      side: 0, deck: 2, top: [], starboard: [],
      port: [[2, [[0, -3], [0.5, -3], [0.5, 18], [0, 18]]], [0, [[0, -3], [0.2, -3], [0.2, 18], [0, 18]]]],
    }], [50, -50])
    const at = (layer: number, z: number, a: number, c: number): number => {
      const i = Math.floor((z - CAMO_Z[0]) / (CAMO_Z[1] - CAMO_Z[0]) * CAMO_WIDTH)
      const j = Math.floor((a - CAMO_SIDE[0]) / (CAMO_SIDE[1] - CAMO_SIDE[0]) * CAMO_HEIGHT)
      return field[((layer * CAMO_HEIGHT + j) * CAMO_WIDTH + i) * 2 + c]!
    }
    for (const c of [0, 1]) {
      expect(at(0, 15, 5, c)).toBe(0) // 深色塊
      expect(at(0, 40, 5, c)).toBe(255) // 淺色疊回去
      expect(at(0, -20, 5, c)).toBe(255) // 底色
      expect(Math.abs(at(0, 0, 5, c) - 127.5)).toBeLessThan(25)
      expect(at(2, 0, 5, c)).toBe(0) // 甲板的底是深色
    }
  })
})

describe('遠處換低模', () => {
  it('遠的畫低模、近的畫正式模型，門檻附近不來回換；沒給鏡頭就畫正式模型', async () => {
    vi.resetModules()
    vi.doMock('../../src/render/shipAssets', () => ({
      shipTemplates: () => [high], shipNumberDecal: () => undefined, shipFarTemplate: () => ({ root: low, distance: 1500 }),
    }))
    const { createShipModels } = await import('../../src/render/ships')
    const ship = createShip(0, SHIP_CLASSES.fletcher, 'red', 0, 0, 0, 0)
    const models = createShipModels([ship])
    const [g, far] = models.object.children as [Object3D, Object3D]
    const shown = (d: number | undefined): string => {
      models.update([ship], () => {}, 0, undefined, d === undefined ? undefined : new Vector3(d, 0, 0))
      expect(g.visible).toBe(!far.visible)
      return far.visible ? 'low' : 'high'
    }
    expect([300, 1550, 1600, 1450, 1400, undefined].map(shown)).toEqual(['high', 'high', 'low', 'low', 'high', 'high'])
    models.dispose()
    vi.doUnmock('../../src/render/shipAssets')
  })
})

describe('防空砲的漆與黑鋼', () => {
  it('砲座整件上漆、砲管那一半整件黑鋼，砲管在自己的座標裡沿 z 躺平', async () => {
    const root = await load(SHIP_CLASSES.lst.url)
    applyShipSurface(root, SHIP_LIVERIES.lst!)
    let bodies = 0, barrels = 0
    root.traverse((o) => {
      if (!/_mount_(autocannon|mg)_/.test(o.name)) return
      const { skinKind, skinSize } = (o as Mesh).geometry.attributes
      const steel = o.name.endsWith('_barrel')
      let longest = 0, thick = 0
      for (let i = 0; i < skinKind!.count; i++) {
        expect(skinKind!.getY(i), o.name).toBe(steel ? -1 : 1)
        if (skinSize!.getZ(i) > longest) { longest = skinSize!.getZ(i); thick = skinSize!.getY(i) }
      }
      if (steel) { barrels++; expect(thick / longest, o.name).toBeLessThan(0.2) } else bodies++
    })
    expect([bodies, barrels]).toEqual([8, 8])
  })

  it('固定的砲：護盾、底盤上漆，砲管、彈鼓黑鋼', () => {
    expect(fixedGunPainted(0.03, 1.1, 0.34)).toBe(true)
    expect(fixedGunPainted(2.25, 0.19, 2.25)).toBe(true)
    expect(fixedGunPainted(0.16, 0.42, 2.14)).toBe(false)
    expect(fixedGunPainted(0.31, 0.3, 0.24)).toBe(false)
  })
})
