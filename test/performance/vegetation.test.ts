import { describe, it, expect } from 'vitest'
import { BufferAttribute, InstancedMesh, MeshStandardMaterial, Points } from 'three'
import { POINT_POOLS } from '../../src/render/floraShapes'
import { createVegetation } from '../../src/render/vegetation'
import {
  lodFor, poolOf, BUSH_RANGE, POINT_NEAR, FLORA_RADIUS, CAPACITY, ISLAND_CAPACITY,
  ISLAND_MAX_PER_TILE, ISLAND_RADIUS, ISLAND_TILES_PER_FRAME, LOD_HYSTERESIS, LOD_NEAR,
  MAX_PER_TILE, REBUILD_EVERY, REBUILD_MOVE, TILES_PER_FRAME, TILE_SIZE,
  LOD_HIGH, LOD_NONE, BUSH_NEAR, BUSH_STEP, BUSH_POINT, bushLevelFor,
  POOL_LUT, POOL_NAMES, LUT_KIND_STRIDE, lutRow, outerFor,
} from '../../src/render/vegetationPolicy'
import { type PoolName } from '../../src/render/floraShapes'
import { createFloraBuffer, pushFlora, FloraKind, type FloraSource } from '../../src/core/floraBuffer'
import { createIslandFlora } from '../../src/render/islandFlora'
import {
  farmHedgeFlora, farmVillageFlora, farmWoodFlora, openHedgeFlora, openWoodFlora,
} from '../../src/render/flora'
import { createArchipelago } from '../../src/world/archipelago'
import { FARM_EXTENT } from '../../src/world/farmland'
import { farmSettlementFlora } from '../../src/render/farmSettlements'

const FLAT = (): number => 0

/** `FloraKind` 有幾種。新增種類時要跟著加，否則那一種的池沒有任何一條測試碰得到 */
const KIND_COUNT = 8

/** 每一格每一種各生一筆，數量因此完全可預測 */
const EVERY_KIND: FloraSource = (x0, z0, x1, z1, heightAt, out) => {
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  for (let k = 0; k < KIND_COUNT; k++) {
    pushFlora(out, cx + k, heightAt(cx, cz), cz, 0, 1, 0.5, k as FloraKind)
  }
}

const EMPTY: FloraSource = () => {}

/** 只在原點那一格放一棟房子與一棵闊葉樹 */
const ONE: FloraSource = (x0, z0, x1, z1, heightAt, out) => {
  if (x0 > 5 || x1 <= 5 || z0 > 5 || z1 <= 5) return
  pushFlora(out, 5, heightAt(5, 5), 5, 0, 1, 0.5, FloraKind.House)
  pushFlora(out, 6, heightAt(6, 5), 5, 0, 1, 0.5, FloraKind.BroadTree)
}

type Pool = InstancedMesh | Points

function meshes(v: { object: { children: unknown[] } }): Pool[] {
  return v.object.children as Pool[]
}

/**
 * 池的檢查一律走這三支。**遠處那三個池是 `Points`，其餘八個是
 * `InstancedMesh`** —— 兩者的實例數、容量、屬性都放在不同的地方。
 */
function poolCount(p: Pool): number {
  return p instanceof InstancedMesh ? p.count : p.geometry.drawRange.count
}

/** 配置時給的容量 */
function poolCapacity(p: Pool): number {
  return p instanceof InstancedMesh
    ? p.instanceMatrix.count
    : p.geometry.getAttribute('position').count
}

/** 這一池的兩條逐實例屬性：實例池是矩陣與顏色，點池是位置與顏色 */
function poolAttrs(p: Pool): BufferAttribute[] {
  if (p instanceof InstancedMesh) {
    return [p.instanceMatrix as BufferAttribute, p.instanceColor as BufferAttribute]
  }
  return [
    p.geometry.getAttribute('position') as BufferAttribute,
    p.geometry.getAttribute('color') as BufferAttribute,
  ]
}

/** 一筆實例佔第一條屬性的幾個 float */
function poolStride(p: Pool): number {
  return p instanceof InstancedMesh ? 16 : 3
}

describe('lodFor', () => {
  it('沒有前一級時，級數隨距離單調不減', () => {
    let prev = -1
    for (let d = 0; d < 8000; d += 5) {
      const lod = lodFor(d, -1)
      expect(lod).toBeGreaterThanOrEqual(prev)
      prev = lod
    }
    expect(lodFor(0, -1)).toBe(0)
    expect(lodFor(LOD_HIGH + 1, -1)).toBe(1)
    expect(lodFor(LOD_NEAR + 1, -1)).toBe(2)
    expect(lodFor(POINT_NEAR + 1, -1)).toBe(3)
    expect(lodFor(FLORA_RADIUS + 1, -1)).toBe(LOD_NONE)
    expect(LOD_NONE).toBe(4)
  })

  /** 【遲滯】沒有它的話，鏡頭停在門檻上時整格 tile 每幀換級 */
  it('遲滯：在門檻上來回不會每次換級', () => {
    for (const [edge, lo] of [[LOD_HIGH, 0], [LOD_NEAR, 1], [POINT_NEAR, 2]] as const) {
      expect([edge, lodFor(edge + 10, lo)]).toEqual([edge, lo])
      expect([edge, lodFor(edge + 10, lo + 1)]).toEqual([edge, lo + 1])
      expect([edge, lodFor(edge + LOD_HYSTERESIS + 1, lo)]).toEqual([edge, lo + 1])
      expect([edge, lodFor(edge - LOD_HYSTERESIS - 1, lo + 1)]).toEqual([edge, lo])
    }
  })

  it('跨好幾級的跳躍一次到位', () => {
    expect(lodFor(FLORA_RADIUS * 2, 0)).toBe(LOD_NONE)
    expect(lodFor(10, LOD_NONE)).toBe(0)
  })
})

describe('bushLevelFor', () => {
  it('四級：高模、中模、八面體、點，門檻是 LOD_HIGH、BUSH_NEAR、BUSH_RANGE', () => {
    expect(BUSH_STEP).toEqual([LOD_HIGH, BUSH_NEAR, BUSH_RANGE])
    expect(bushLevelFor(0, -1)).toBe(0)
    expect(bushLevelFor(LOD_HIGH + 1, -1)).toBe(1)
    expect(bushLevelFor(BUSH_NEAR + 1, -1)).toBe(2)
    expect(bushLevelFor(BUSH_RANGE + 1, -1)).toBe(BUSH_POINT)
    expect(bushLevelFor(FLORA_RADIUS * 2, -1)).toBe(BUSH_POINT)
    let prev = -1
    for (let d = 0; d < 3000; d += 5) {
      const lv = bushLevelFor(d, -1)
      expect(lv).toBeGreaterThanOrEqual(prev)
      prev = lv
    }
  })

  it('遲滯與樹相同', () => {
    for (const [edge, lo] of [[LOD_HIGH, 0], [BUSH_NEAR, 1], [BUSH_RANGE, 2]] as const) {
      expect([edge, bushLevelFor(edge + 10, lo)]).toEqual([edge, lo])
      expect([edge, bushLevelFor(edge + 10, lo + 1)]).toEqual([edge, lo + 1])
      expect([edge, bushLevelFor(edge + LOD_HYSTERESIS + 1, lo)]).toEqual([edge, lo + 1])
      expect([edge, bushLevelFor(edge - LOD_HYSTERESIS - 1, lo + 1)]).toEqual([edge, lo])
    }
    expect(bushLevelFor(10, BUSH_POINT)).toBe(0)
  })
})

describe('poolOf', () => {
  /**
   * 【逐一比對四個映射，不是只驗前綴】只驗 name.startsWith('broad') 的話，
   * 「兩級都回 broadNear」與「近遠對調」都會綠 —— 而那兩個正是最可能
   * 寫出來的錯。
   *
   * 這一條是「換級不換樹種」在引擎這一側的守門員；幾何那一側由
   * flora-shapes.test.ts 的同名兩條守。
   */
  it('換級不換樹種，八個映射逐一對得上', () => {
    expect(poolOf(FloraKind.BroadTree, 0, 0)).toBe('broadHigh')
    expect(poolOf(FloraKind.BroadTree, 1, 0)).toBe('broadNear')
    expect(poolOf(FloraKind.BroadTree, 2, 0)).toBe('broadMid')
    expect(poolOf(FloraKind.BroadTree, 3, 0)).toBe('broadPoint')
    expect(poolOf(FloraKind.ConeTree, 0, 0)).toBe('coneHigh')
    expect(poolOf(FloraKind.ConeTree, 1, 0)).toBe('coneNear')
    expect(poolOf(FloraKind.ConeTree, 2, 0)).toBe('coneMid')
    expect(poolOf(FloraKind.ConeTree, 3, 0)).toBe('conePoint')
  })

  it('圈外那一級什麼都不畫', () => {
    for (const k of [FloraKind.BroadTree, FloraKind.ConeTree, FloraKind.Bush, FloraKind.House]) {
      for (let bush = -1; bush <= BUSH_POINT; bush++) {
        expect([k, bush, poolOf(k, LOD_NONE, bush)]).toEqual([k, bush, null])
      }
    }
  })

  /** 【灌木的級數與樹的級數無關】圈內每一格都有灌木，由距離選四級之一 */
  it('灌木由自己的級數選池，建築三種各自成池', () => {
    for (const lod of [0, 1, 2, 3]) {
      expect(poolOf(FloraKind.Bush, lod, 0)).toBe('bushHigh')
      expect(poolOf(FloraKind.Bush, lod, 1)).toBe('bushNear')
      expect(poolOf(FloraKind.Bush, lod, 2)).toBe('bushMid')
      expect(poolOf(FloraKind.Bush, lod, 3)).toBe('bushPoint')
    }
    expect(poolOf(FloraKind.House, 1, 0)).toBe('house')
    expect(poolOf(FloraKind.Barn, 1, 0)).toBe('barn')
    expect(poolOf(FloraKind.Church, 1, 0)).toBe('church')
    expect(poolOf(FloraKind.SlateHouse, 1, 0)).toBe('houseSlate')
    expect(poolOf(FloraKind.TarBarn, 1, 0)).toBe('barnTar')
  })

  /**
   * 【查表與 `poolOf` 逐格一致，而且每一格各佔一個位置】索引公式算錯（兩個
   * 級數組合落到同一格、或越界到下一種 kind）不會報錯，只會查到別的池。
   */
  it('POOL_LUT 的每一格都等於 poolOf，索引不重疊', () => {
    const seen = new Set<number>()
    for (let kind = 0; kind < 256; kind++) {
      for (let lod = -1; lod <= LOD_NONE; lod++) {
        for (let bush = -1; bush <= BUSH_POINT; bush++) {
          const at = kind * LUT_KIND_STRIDE + lutRow(lod, bush)
          expect(seen.has(at)).toBe(false)
          seen.add(at)
          const name = poolOf(kind, lod, bush)
          const want = name === null ? -1 : POOL_NAMES.indexOf(name)
          if (POOL_LUT[at] !== want) expect([kind, lod, bush, POOL_LUT[at]]).toEqual([kind, lod, bush, want])
        }
      }
    }
    expect(Math.max(...seen)).toBeLessThan(POOL_LUT.length)
  })
})

/** 池的名字，與 `object.children` 同序。標髒那一條用它報名字 */
const POOLS: readonly PoolName[] = [
  'broadHigh', 'coneHigh', 'broadNear', 'coneNear', 'broadMid', 'coneMid',
  'broadPoint', 'conePoint', 'bushHigh', 'bushNear', 'bushMid', 'bushPoint',
  'house', 'barn', 'church', 'houseSlate', 'barnTar',
]

/**
 * 大到不可能截斷的容量。掃描與變異驗證用。
 *
 * 逐池取兩張圖正式容量的最大值再乘 2。正式容量由下面那條斷言保證在峰值的
 * 1.35 倍以上，所以哨兵至少是峰值的 2.7 倍；峰值真的長到哨兵之上時，掃描
 * 那兩條的 overflow 斷言會紅，不會靜靜截斷。
 *
 * 【為什麼不是一個很大的常數】每一格實例是 152 byte，11 池各 40 萬就是
 * 670 MB，而掃描與「壓到峰值之下必溢位」每一組都要建一次引擎。全套並行時
 * worker 會在這裡把記憶體用光，症狀是 `Array buffer allocation failed` 或
 * 整個 worker 消失。
 */
const SENTINEL = Object.fromEntries(
  POOLS.map((n) => [n, 2 * Math.max(CAPACITY[n], ISLAND_CAPACITY[n])]),
) as Record<PoolName, number>

/** 兩張圖各自掃到的最大值，給容量那兩條用 */
let SCANNED: Record<string, number> = {}
let ISLAND_SCANNED: Record<string, number> = {}

/**
 * 農地的兩組散佈器：田一路到底（洛伊納）、田圍著村（程序生成的內陸地圖，
 * `terrain.ts` 的 `open`）
 */
const FARM_SOURCE_SETS: readonly (readonly [string, FloraSource[]])[] = [
  ['田一路到底', [farmHedgeFlora, farmWoodFlora, farmVillageFlora]],
  ['田圍著村', [openHedgeFlora, openWoodFlora, farmSettlementFlora(FARM_EXTENT / 2 + FLORA_RADIUS + 1000)]],
]
/** 每一池的峰值出自哪一組 */
const PEAK_SET: Record<string, string> = {}

describe('植被引擎', () => {
  it('十七個池，一池一個物件；遠處那三個是點', () => {
    const v = createVegetation([EMPTY], FLAT)
    expect(v.object.children.length).toBe(POOLS.length)
    const kinds = meshes(v).map((m, i) => [POOLS[i], m instanceof Points])
    expect(kinds).toEqual(POOLS.map((n) => [n, POINT_POOLS.includes(n)]))
    v.dispose()
  })

  /**
   * 【點必須是另一顆材質】把 `onBeforeCompile` 掛在共用材質上，近樹、樹冠、
   * 灌木、建築會**全部**變成點 —— 而幾何、池對應、
   * 容量、GLSL 編譯測試仍然可以全綠。
   *
   * 【而且不能開 flatShading】那會讓 fragment shader 由螢幕導數自己算面法線，
   * 幾何裡設的 (0, 1, 0) 完全被忽略，亮度就會隨鏡頭方位變。
   */
  /**
   * 【一個樹種一顆點材質】點乘的是那一類樹的視角係數（`viewShade.ts`），查的是表的
   * 哪一列由材質的 uniform 決定；三個池共用一顆的話針葉與灌木會用闊葉那一列
   */
  it('點池各走自己的點材質，實例池共用另一顆', () => {
    const v = createVegetation([EMPTY], FLAT)
    const ms = meshes(v)
    const mats = new Map<PoolName, MeshStandardMaterial>()
    for (let i = 0; i < ms.length; i++) {
      mats.set(POOLS[i]!, ms[i]!.material as MeshStandardMaterial)
    }
    const points = POINT_POOLS.map((n) => mats.get(n)!)
    expect(new Set(points).size).toBe(POINT_POOLS.length)
    for (const p of points) expect(p.type).toBe('PointsMaterial')
    for (const n of POOLS) {
      if (POINT_POOLS.includes(n)) continue
      // 【掛錯材質會讓近樹全部變成點】而幾何、池對應、容量、GLSL 編譯
      // 那幾條測試仍然可以全綠
      expect([n, points.includes(mats.get(n)!)]).toEqual([n, false])
      expect([n, mats.get(n)!.flatShading]).toEqual([n, true])
    }
    v.dispose()
  })

  /**
   * 【為什麼關剔除】`Frustum.intersectsObject` 對 `InstancedMesh` 走
   * `object.boundingSphere`，而那顆球**只在是 null 時算一次就快取**。池每次
   * 重建實例全換，球就過期了 —— 症狀是某些朝向下整批樹消失。而池是跟著
   * 鏡頭的 4 km 圓環，那顆球恆與視錐相交，剔除本來就一次也不會生效。
   */
  it('每個池都關了視錐剔除', () => {
    const v = createVegetation([EMPTY], FLAT)
    for (const m of meshes(v)) expect(m.frustumCulled).toBe(false)
    v.dispose()
  })

  /** 【沒開 vertexColors 的話 USE_COLOR 不定義】樹幹會跟樹冠同色 */
  it('材質開了 vertexColors', () => {
    const v = createVegetation([EMPTY], FLAT)
    for (const m of meshes(v)) {
      expect((m.material as MeshStandardMaterial).vertexColors).toBe(true)
    }
    v.dispose()
  })

  it('每幀最多生 TILES_PER_FRAME 格', () => {
    let calls = 0
    const counted: FloraSource = (...a) => { calls++; EVERY_KIND(...a) }
    const v = createVegetation([counted], FLAT)
    v.update(0, 0)
    expect(calls).toBe(TILES_PER_FRAME)
    v.update(0, 0)
    expect(calls).toBe(TILES_PER_FRAME * 2)
    v.dispose()
  })

  it('settle 一次排乾，之後 update 不再生任何 tile', () => {
    let calls = 0
    const counted: FloraSource = (...a) => { calls++; EVERY_KIND(...a) }
    const v = createVegetation([counted], FLAT)
    v.settle()
    const after = calls
    // 圈內的格數約 π R² / T²
    expect(after).toBeGreaterThan(150)
    v.update(0, 0)
    expect(calls).toBe(after)
    v.dispose()
  })

  /**
   * 【快取要真的命中】圈心一動，圈的邊緣本來就會換進換出幾格；重點是**已經
   * 在圈內的那兩百格不重生**。整批重生的話這裡會是 200 以上。
   */
  it('鏡頭移動小於一格時，只有圈緣的幾格要補', () => {
    let calls = 0
    const counted: FloraSource = (...a) => { calls++; EVERY_KIND(...a) }
    const v = createVegetation([counted], FLAT)
    v.settle()
    const after = calls
    v.update(TILE_SIZE * 0.4, 0)
    v.settle()
    v.update(0, TILE_SIZE * 0.4)
    v.settle()
    console.log(JSON.stringify({ 一開始: after, 兩次小移動之後多生: calls - after }))
    // 【判準跟著圈的周長走】6 km 圈的周長是 3 km 圈的兩倍
    expect(calls - after).toBeLessThan(v.stats.tiles * 0.05)
    v.dispose()
  })

  it('移動一整格會補上新的一欄，而且舊的被釋放', () => {
    let calls = 0
    const counted: FloraSource = (...a) => { calls++; EVERY_KIND(...a) }
    const v = createVegetation([counted], FLAT)
    v.settle()
    const before = calls
    const live = v.stats.tiles
    v.update(TILE_SIZE * 3, 0)
    v.settle()
    expect(calls).toBeGreaterThan(before)
    // 圈的大小不變 —— 補進來幾格就要放掉幾格
    expect(Math.abs(v.stats.tiles - live)).toBeLessThan(20)
    v.dispose()
  })

  /**
   * 【只測純函式不夠】`lodFor` 對而引擎永遠塞 L0 的話，上面那兩條照樣綠。
   * 這一條看的是池裡的數量真的隨鏡頭搬家。
   */
  it('引擎真的用了 LOD：池的數量隨鏡頭遷移', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    const near = { ...v.counts }
    // 把鏡頭推遠：原本近處那一圈變成中距離、再變成遠距離
    v.update(FLORA_RADIUS * 0.8, 0)
    v.settle()
    const far = { ...v.counts }
    console.log(JSON.stringify({ near, far }))
    expect(near.broadHigh).toBeGreaterThan(0)
    expect(near.broadNear).toBeGreaterThan(0)
    expect(near.bushHigh).toBeGreaterThan(0)
    expect(near.bushNear).toBeGreaterThan(0)
    expect(near.bushMid).toBeGreaterThan(0)
    expect(near.broadPoint).toBeGreaterThan(near.broadNear)
    // 每一格都生八筆，所以四級的總數守恆
    const sum = (c: Record<PoolName, number>): number =>
      c.broadHigh + c.coneHigh + c.broadNear + c.coneNear + c.broadMid + c.coneMid
      + c.broadPoint + c.conePoint
    expect(sum(far)).toBeGreaterThan(sum(near) * 0.95)
    expect(sum(far)).toBeLessThan(sum(near) * 1.05)
    v.dispose()
  })

  /**
   * 【`BUSH_RANGE` 是八面體那一級的外緣，不是視距】圈內每一格都有灌木：
   * 300 m 內高模、600 m 內中模、1.2 km 內八面體，再外面是點。
   */
  it('灌木四級各落在自己的距離帶，畫得到的格一叢不漏', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    const disk = (r: number): number => (Math.PI * r * r) / (TILE_SIZE * TILE_SIZE)
    const c = v.counts
    // 一格 250 m，300 m 內只有十來格 —— 寬鬆的上下界只擋「整級是空的」與「整級跑錯帶」
    expect(c.bushHigh).toBeGreaterThan(disk(LOD_HIGH) * 0.4)
    expect(c.bushHigh).toBeLessThan(disk(LOD_HIGH) * 2.5)
    expect(c.bushHigh + c.bushNear).toBeGreaterThan(disk(BUSH_NEAR) * 0.6)
    expect(c.bushHigh + c.bushNear).toBeLessThan(disk(BUSH_NEAR) * 1.6)
    expect(c.bushHigh + c.bushNear + c.bushMid).toBeGreaterThan(disk(BUSH_RANGE) * 0.6)
    expect(c.bushHigh + c.bushNear + c.bushMid).toBeLessThan(disk(BUSH_RANGE) * 1.6)
    // 【畫得到的格一叢都不能漏】每格一叢，所以四級加起來就是沒出外圈的格數。
    // 分母不是 `stats.tiles`：外圈是抖開的，`outer` 到 `FLORA_RADIUS` 之間的
    // 格子仍然在快取裡但整格不畫 —— 見 `OUTER_JITTER`
    const drawn = v.debugTiles().filter((t) => t.lod < LOD_NONE).length
    expect(c.bushHigh + c.bushNear + c.bushMid + c.bushPoint).toBe(drawn)
    expect(drawn).toBeLessThan(v.stats.tiles)
    v.dispose()
  })

  /**
   * 【灌木跟著鏡頭換級】只看開場那一次的話，「級數變了沒標髒」抓不到 ——
   * 開場每一池本來就都是髒的。
   */
  it('鏡頭移動之後灌木四級的總數守恆，畫得到的格仍然一叢不漏', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    const before = { ...v.counts }
    v.update(700, 0)
    v.settle()
    const after = { ...v.counts }
    const total = (c: Record<PoolName, number>): number => c.bushHigh + c.bushNear + c.bushMid + c.bushPoint
    expect(total(after)).toBeGreaterThan(total(before) * 0.9)
    expect(total(after)).toBeLessThan(total(before) * 1.1)
    const drawn = v.debugTiles().filter((t) => t.lod < LOD_NONE).length
    expect(total(after)).toBe(drawn)
    v.dispose()
  })

  /**
   * 【建築不分級】一座 18 tri、圈內實測最多 18 座，分級沒有意義。
   * 樹則會隨距離換級 —— 這一條同時證明兩件事。
   */
  it('建築不分級，而樹會；出了圈兩者都不畫', () => {
    const v = createVegetation([ONE], FLAT)
    // 【四級各換一次】100 m 高模、600 m 中模、1,500 m 樹冠、4,000 m 點、7,000 m 出圈
    for (const [dist, house, pool] of [
      [100, 1, 'broadHigh'], [600, 1, 'broadNear'], [1500, 1, 'broadMid'],
      [4000, 1, 'broadPoint'], [7000, 0, null],
    ] as const) {
      v.update(dist, 0)
      v.settle()
      expect([dist, v.counts.house]).toEqual([dist, house])
      const got = (['broadHigh', 'broadNear', 'broadMid', 'broadPoint'] as const)
        .filter((n) => v.counts[n] > 0)
      expect([dist, got]).toEqual([dist, pool === null ? [] : [pool]])
      expect([dist, v.counts[pool ?? 'broadHigh']]).toEqual([dist, pool === null ? 0 : 1])
    }
    v.dispose()
  })

  /**
   * 【只有一格跨外圈】灌木與建築的級數不看外圈，但出了外圈整格都不畫。級數沒變、
   * 只是那一格出圈或回圈時，它們的池也要重寫 —— 否則留在原地或回來了卻不畫。
   *
   * 【一公尺一公尺地走、每一步都 settle】一次跨好幾十公尺的話，別的格也在同一步
   * 跨過外圈、把同一批池標髒，缺陷就被蓋掉了。
   */
  it('一格出入外圈時，那一格的灌木與建築跟著消失、出現', () => {
    const i = 22
    const j = 0
    const cx = (i + 0.5) * TILE_SIZE
    const cz = (j + 0.5) * TILE_SIZE
    const outer = outerFor(i, j)
    const one: FloraSource = (x0, z0, x1, z1, heightAt, out) => {
      if (x0 > cx || x1 <= cx || z0 > cz || z1 <= cz) return
      pushFlora(out, cx, heightAt(cx, cz), cz, 0, 1, 0.5, FloraKind.Bush)
      pushFlora(out, cx + 3, heightAt(cx, cz), cz, 0, 1, 0.5, FloraKind.House)
    }
    const v = createVegetation([one], FLAT)
    let lod = -1
    const seen: string[] = []
    // 【步點錯開門檻 0.37 m】引擎存的外圈半徑是 Float32，正好踩在門檻上的那一步
    // 兩邊的捨入不同，判出來的級數會差一級
    for (let d = outer - LOD_HYSTERESIS - 20.37; d <= outer + LOD_HYSTERESIS + 20; d += 1) {
      v.update(cx - d, cz)
      v.settle()
      lod = lodFor(d, lod, outer)
      const want = lod < LOD_NONE ? 1 : 0
      const got = [v.counts.bushPoint, v.counts.house]
      if (got[0] !== want || got[1] !== want) seen.push(`${d}: ${got.join(',')} ≠ ${want}`)
    }
    for (let d = outer + LOD_HYSTERESIS + 20.37; d >= outer - LOD_HYSTERESIS - 20; d -= 1) {
      v.update(cx - d, cz)
      v.settle()
      lod = lodFor(d, lod, outer)
      const want = lod < LOD_NONE ? 1 : 0
      const got = [v.counts.bushPoint, v.counts.house]
      if (got[0] !== want || got[1] !== want) seen.push(`${d}: ${got.join(',')} ≠ ${want}`)
    }
    expect(seen).toEqual([])
    v.dispose()
  })

  /**
   * 【面寬與樓高進矩陣】所有建築共用一個形狀，大小、樓高全靠逐實例的兩個倍率。
   * 漏乘的話每一棟一樣大，而且沒有錯誤訊息。面寬沿模型的 x 軸、樓高沿 y 軸，
   * 進深只吃 `scale`。
   */
  it('面寬、樓高倍率各自拉長模型的 x、y 軸', () => {
    const rot = 0.5
    const one: FloraSource = (x0, z0, x1, z1, heightAt, out) => {
      if (x0 > 5 || x1 <= 5 || z0 > 5 || z1 <= 5) return
      pushFlora(out, 5, heightAt(5, 5), 5, rot, 1.2, 0.5, FloraKind.Barn, 1.5, 2)
    }
    const v = createVegetation([one], FLAT)
    v.settle()
    const barn = meshes(v)[POOLS.indexOf('barn')] as InstancedMesh
    expect(barn.count).toBe(1)
    const e = (barn.instanceMatrix.array as Float32Array).slice(0, 16)
    const len = (i: number): number => Math.hypot(e[i]!, e[i + 1]!, e[i + 2]!)
    expect(len(0)).toBeCloseTo(1.2 * 1.5, 2)
    expect(len(4)).toBeCloseTo(1.2 * 2, 2)
    expect(len(8)).toBeCloseTo(1.2, 2)
    expect(e[0]! / len(0)).toBeCloseTo(Math.cos(rot), 3)
    expect(e[2]! / len(0)).toBeCloseTo(-Math.sin(rot), 3)
    v.dispose()
  })

  /**
   * 【冷啟動不得空白】6 km 圈有 1,812 格。在「這一幀有生新格」時禁止重建
   * 的話，開場與傳送之後植被要等整圈補完才會出現，60 fps 下是好幾秒的
   * 空白。
   *
   * 【一定要不呼叫 settle】`settle` 會一次排乾再強制重建，把這個缺陷整個
   * 藏起來 —— 而其他測試幾乎都呼叫它。
   */
  it('冷啟動：整圈還沒補完就已經在畫', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    let first = -1
    for (let k = 0; k < 40; k++) {
      v.update(0, 0)
      if (first < 0 && v.counts.bushHigh > 0) first = k + 1
    }
    console.log(JSON.stringify({ 第幾幀開始有東西: first, 那時的格數: v.stats.tiles }))
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(REBUILD_EVERY * 3)
    // 【而且那時整圈還沒補完】不然這一條只是在測 settle
    const full = (Math.PI * FLORA_RADIUS * FLORA_RADIUS) / (TILE_SIZE * TILE_SIZE)
    expect(v.stats.tiles).toBeLessThan(full * 0.6)
    v.dispose()
  })

  /** 【不得靜默截斷】池滿了要回報，不是安靜地少畫一半 */
  it('池滿了會回報溢位', () => {
    // EVERY_KIND 每一格都生一棟房子，遠超過實戰的容量（實測圈內最多 18 棟）
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    expect(v.stats.tiles).toBeGreaterThan(150)
    expect(v.stats.overflow).toBeGreaterThan(0)
    expect(v.counts.house).toBeLessThan(v.stats.tiles)
    v.dispose()
  })

  /** 【tile 集合沒變但鏡頭跨過門檻】池一樣要重建，不然級數是舊的 */
  /**
   * 【走 update 而不是 settle】池只在「這一幀沒有新格要生」時重建，所以
   * 級數變了但格沒變的那一幀也必須重建 —— 不然級數會停在舊的。
   */
  it('只靠 update（不 settle）也會把級數的變化畫出來', () => {
    const v = createVegetation([ONE], FLAT)
    v.settle()
    expect([v.counts.broadHigh, v.counts.broadNear, v.counts.broadMid]).toEqual([1, 0, 0])
    // 【級數看的是格心不是那棵樹】樹在 (5, 5)，它那一格的格心在 (125, 125)。
    // 鏡頭放 1,200 時格心距離 1,082 m，過了 LOD_NEAR + 遲滯。
    // 每幀四格，補完新的一圈再重建要一百幀有餘
    for (let k = 0; k < 400; k++) v.update(1200, 0)
    expect([v.counts.broadHigh, v.counts.broadNear, v.counts.broadMid]).toEqual([0, 0, 1])
    v.dispose()
  })

  /**
   * 【重建要節流】級數是逐 tile 決定的，而兩條 LOD 環上約有 90 格 —— 鏡頭
   * 每移動 250 m 那些格就各換級一次，換算下來幾乎每一幀都有一格換級。
   * 「有變就重建」等於每幀重寫一萬八千筆實例再上傳 1.4 MB，而實測那正是
   * 1% low 由 55 ms 掉到 95 ms 的原因。
   */
  it('連續移動時重建有節流，不是每幀一次', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    const before = v.stats.rebuilds
    const N = 120
    for (let k = 0; k < N; k++) v.update(k * 3, 0)
    const times = v.stats.rebuilds - before
    console.log(JSON.stringify({ 幀數: N, 移動: N * 3 + ' m', 重建次數: times }))
    expect(times).toBeGreaterThan(0)
    // 【閘是距離不是幀數】移動 360 m、每 REBUILD_MOVE 公尺一次
    expect(times).toBeLessThanOrEqual(Math.ceil((N * 3) / REBUILD_MOVE) + 1)
    expect(times).toBeLessThanOrEqual(Math.ceil(N / REBUILD_EVERY))
    v.dispose()
  })

  /**
   * 【重建分幀】一次寫完全部實例是德 M3 每 1.3 s 一次 20–50 ms 的 JS 尖峰。
   * 分幀期間池子掛著的必須仍是上一份完整的內容 —— 寫到一半就掛上去的話，
   * 那幾幀會有整片樹消失，而 counts 仍然對得起來。
   */
  it('重建分幀：完成前掛著的是上一份，而且真的跨了好幾幀', () => {
    const v = createVegetation([EVERY_KIND], FLAT, { rebuildBudget: 500 })
    v.settle()
    const ms = meshes(v)
    const attrs0 = ms.map((m) => poolAttrs(m)[0]!)
    const counts0 = ms.map((m) => poolCount(m))
    const before = v.stats.rebuilds
    const X = REBUILD_MOVE + 300
    let frames = 0
    while (v.stats.rebuilds === before && frames < 400) {
      for (let i = 0; i < ms.length; i++) {
        expect([POOLS[i], poolAttrs(ms[i]!)[0] === attrs0[i]]).toEqual([POOLS[i], true])
        expect([POOLS[i], poolCount(ms[i]!)]).toEqual([POOLS[i], counts0[i]])
      }
      v.update(X, 0)
      frames++
    }
    console.log(JSON.stringify({ 預算: 500, 由移動到換上新的一份: frames }))
    expect(v.stats.rebuilds).toBe(before + 1)
    // 一幀做完的話 frames 恰好是 REBUILD_EVERY
    expect(frames).toBeGreaterThan(REBUILD_EVERY + 3)
    v.dispose()
  })

  /** 【分幀不得弄錯內容】同「飛過一段之後」那一條，但每幀只准寫 500 筆 */
  it('重建分幀：飛過一段之後內容與強制重建一致，屬性只在兩份之間輪換', () => {
    const v = createVegetation([EVERY_KIND], FLAT, { rebuildBudget: 500 })
    v.settle()
    const ms = meshes(v)
    const seen = ms.map(() => new Set<object>())
    for (let k = 1; k <= 600; k++) {
      v.update((k / 600) * 3000, 0)
      for (let i = 0; i < ms.length; i++) seen[i]!.add(poolAttrs(ms[i]!)[0]!.array)
    }
    v.settle()
    const snap = ms.map((m) => ({
      count: poolCount(m),
      buf: (poolAttrs(m)[0]!.array as Float32Array).slice(0, poolCount(m) * poolStride(m)),
    }))
    v.settle(true)
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i]!
      const now = (poolAttrs(m)[0]!.array as Float32Array).slice(0, poolCount(m) * poolStride(m))
      expect([POOLS[i], poolCount(m)]).toEqual([POOLS[i], snap[i]!.count])
      expect([POOLS[i], [...now]]).toEqual([POOLS[i], [...snap[i]!.buf]])
      expect([POOLS[i], seen[i]!.size]).toEqual([POOLS[i], 2])
    }
    v.dispose()
  }, 120000)

  it('傳送：移動超過半徑會把還沒生的丟掉重排', () => {
    let calls = 0
    const counted: FloraSource = (...a) => { calls++; EVERY_KIND(...a) }
    const v = createVegetation([counted], FLAT)
    v.update(0, 0)
    const before = calls
    v.update(FLORA_RADIUS * 4, FLORA_RADIUS * 4)
    v.settle()
    expect(calls).toBeGreaterThan(before)
    // 【圈的大小必須對得上 FLORA_RADIUS】π R² / T² = 1,810。
    // `TILE_CACHE` 忘了跟著放大的話會卡在快取大小，這一條就紅
    const want = (Math.PI * FLORA_RADIUS * FLORA_RADIUS) / (TILE_SIZE * TILE_SIZE)
    expect(v.stats.tiles).toBeGreaterThan(want * 0.98)
    expect(v.stats.tiles).toBeLessThan(want * 1.02)
    v.dispose()
  })

  it('重建之後兩個屬性都標了 needsUpdate', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    for (const m of meshes(v)) {
      if (poolCount(m) === 0) continue
      // 【比 version 不是比 needsUpdate】`needsUpdate` 在 three 只有 setter
      // 沒有 getter，讀出來恆是 undefined。它做的事是把 version 加一。
      // 實例池的屬性是 interleaved 的，version 在底下那條緩衝上
      for (const a of poolAttrs(m)) {
        const data = (a as unknown as { data?: { version: number } }).data
        expect(data?.version ?? a.version).toBeGreaterThan(0)
      }
    }
    v.dispose()
  })

  /**
   * 【只比 instanceMatrix.array 不夠】每幀新建 Array、Set、字串 tile key、
   * 暫存 Matrix4 都會讓那一條綠。這裡逐一比對所有預配結構的身分。
   */
  it('暖機後 update 不再配置', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    // 【先把緩衝池的峰值跑出來】懶配的池會長到「同時非空的格數」的高水位，
    // 而那個數字在移動時會上下 —— 沒跑過峰值就 snapshot 的話，量到的是
    // 「還在爬」而不是「在漏」
    for (let i = 0; i < 60; i++) { v.update(i * 3, i * 2); v.settle() }
    const ms = meshes(v)
    const bufs = v.stats.buffers.slice()
    // 【實例屬性是輪流換的，所以比的是「只有那兩份」】比身分相等會在偶數次
    // 交換之後偶然通過 —— 每一幀新配一份的話這裡會長到幾百
    const seenMat = ms.map(() => new Set<object>())
    const seenCol = ms.map(() => new Set<object>())
    for (let i = 0; i < 600; i++) {
      v.update(i * 3, i * 2)
      for (let k = 0; k < ms.length; k++) {
        const a = poolAttrs(ms[k]!)
        seenMat[k]!.add(a[0]!.array)
        seenCol[k]!.add(a[1]!.array)
      }
    }
    for (let k = 0; k < ms.length; k++) {
      expect([POOLS[k], seenMat[k]!.size]).toEqual([POOLS[k], 2])
      expect([POOLS[k], seenCol[k]!.size]).toEqual([POOLS[k], 2])
    }
    // 【tile 的緩衝只重用不增長】它是懶配的：一格生出 0 株就把緩衝還回池裡。
    // 圈是圓的，移動時同時非空的格數會小幅上下 —— 所以先跑過峰值再比，
    // 而且身分也要比：長度一樣但整批換掉的話，代表配了新的又丟了舊的
    expect(v.stats.buffers.length).toBe(bufs.length)
    expect(v.stats.buffers.slice(0, bufs.length)).toEqual(bufs)
    // 【tile 的鍵必須是數值】字串鍵每幀都在配置
    expect(v.stats.keyType).toBe('number')
    v.dispose()
  })

  /**
   * 【逐池標髒的正確性】重建只碰標了髒的池 —— 沒標到的池連寫都不寫，
   * 掛著的還是上一份屬性。所以標漏了的症狀是**畫面上留著舊的那一份**。
   *
   * 【標準答案是「同一份引擎強制全部重建」，不是「就地重生一份」】級數有
   * 遲滯，所以逐格的級數是路徑相依的 —— 在終點直接長出來的那一份與飛過去的
   * 那一份本來就不一樣（實測 broadNear 44 對 36），拿它當標準答案會冤枉人。
   *
   * 這一條對「relevel 不標灌木」會紅。
   */
  it('飛過一段之後，每一個池的內容都已經是最新的', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.settle()
    for (let k = 1; k <= 600; k++) v.update((k / 600) * 3000, 0)
    v.settle()
    const ms = meshes(v)
    const snap = ms.map((m) => ({
      count: poolCount(m),
      buf: (poolAttrs(m)[0]!.array as Float32Array)
        .slice(0, poolCount(m) * poolStride(m)),
    }))
    // 【強制全部重建】標漏了的池，這一下之後內容會變
    v.settle(true)
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i]!
      const s0 = snap[i]!
      const now = (poolAttrs(m)[0]!.array as Float32Array)
        .slice(0, poolCount(m) * poolStride(m))
      expect([POOLS[i], poolCount(m)]).toEqual([POOLS[i], s0.count])
      expect([POOLS[i], [...now]]).toEqual([POOLS[i], [...s0.buf]])
    }
    v.dispose()
  }, 120000)

  it('空的來源不會產生任何實例，也不會崩', () => {
    const v = createVegetation([EMPTY], FLAT)
    v.settle()
    for (const m of meshes(v)) expect(poolCount(m)).toBe(0)
    expect(v.stats.dropped).toBe(0)
    v.dispose()
  })


  /**
   * 【為什麼要抖】`FLORA_RADIUS` 是一個精確的圓，掃過地面時整排樹一起出現
   * —— 試飛回報的「突然長出來」有一半是它。逐格把有效半徑往內抖，那一環就
   * 變成一條毛毛的帶。
   *
   * 【只往內不往外】往外會越過 tile 快取的維持半徑，那一格根本沒生成，
   * 症狀是圈緣閃爍。
   */
  it('外圈是一條帶不是一個圓', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.update(0, 0)
    v.settle(true)
    let drawnMax = 0
    let blankMin = Infinity
    for (const t of v.debugTiles()) {
      const cx = t.i * TILE_SIZE + TILE_SIZE / 2
      const cz = t.j * TILE_SIZE + TILE_SIZE / 2
      const d = Math.hypot(cx, cz)
      if (t.lod < LOD_NONE) drawnMax = Math.max(drawnMax, d)
      else blankMin = Math.min(blankMin, d)
    }
    console.log(JSON.stringify({
      最遠還在畫: drawnMax.toFixed(0), 最近已經不畫: blankMin.toFixed(0),
      帶寬: (drawnMax - blankMin).toFixed(0),
    }))
    // 沒有抖動的話這兩個數字會相鄰（差不到一格），帶寬是負的或接近 0
    expect(drawnMax - blankMin).toBeGreaterThan(FLORA_RADIUS * 0.1)
    // 而且不得抖到圈外
    expect(drawnMax).toBeLessThanOrEqual(FLORA_RADIUS)
  })


  /**
   * 【為什麼要懶配】群島 6 km 圈有 1,815 格，而只有 485 格真的長東西 ——
   * 其餘全是海。全部預配的話八成的記憶體是空水格佔的位子，而半徑推遠時
   * 那個浪費是平方成長的。
   */
  it('空格不佔緩衝', () => {
    const { field, islands } = createArchipelago()
    const v = createVegetation(
      [createIslandFlora(field, islands)], (x, z) => field.sample(x, z),
      {
        capacity: SENTINEL, maxPerTile: ISLAND_MAX_PER_TILE,
        radius: ISLAND_RADIUS, tilesPerFrame: ISLAND_TILES_PER_FRAME,
      },
    )
    v.update(0, 0)
    v.settle(true)
    console.log(JSON.stringify({
      格數: v.stats.tiles, 配出去的緩衝: v.stats.buffers.length,
    }))
    expect(v.stats.tiles).toBeGreaterThan(1000)
    expect(v.stats.buffers.length).toBeGreaterThan(0)
    expect(v.stats.buffers.length).toBeLessThan(v.stats.tiles * 0.5)
    v.dispose()
  })

  /**
   * 【空格一定要繼續佔槽位】不佔的話每一幀都會重生一次那一格 —— 而群島的
   * 圈裡九成是空格。
   */
  it('空格不會每幀重生', () => {
    const v = createVegetation([ONE], FLAT)
    v.update(0, 0)
    v.settle(true)
    const first = v.stats.generated
    expect(first).toBeGreaterThan(1000)
    for (let k = 0; k < 10; k++) v.update(0, 0)
    expect(v.stats.generated).toBe(first)
    v.dispose()
  })


  /**
   * 【為什麼量掃描次數而不是時間】時間在 CI 上不穩，而「看了幾個候選格」是
   * 決定性的 —— 直接數。
   *
   * `fill` 每生一格就重掃一次整個包圍方陣挑最近的空格的話：6 km 是
   * 49² × 16 = 3.8 萬次，12 km、每幀 61 格會變成 57 萬次。
   */
  it('補格的候選掃描是每幀一趟，不是每格一趟', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.update(0, 0)
    const cold = v.stats.scanned
    // 【穩態才是成本所在】冷啟動第一幀圈是空的，前幾個候選就都能用；
    // 補滿之後要走過整條環才找得到缺口
    v.settle(true)
    const before = v.stats.scanned
    v.update(TILE_SIZE * 2, 0)
    const warm = v.stats.scanned - before
    console.log(JSON.stringify({ 格數: v.stats.tiles, 冷啟動一幀: cold, 穩態一幀: warm }))
    expect(v.stats.tiles).toBeGreaterThan(1000)
    // 一趟的上限是環的長度；每格一趟的話是它的 TILES_PER_FRAME 倍
    expect(cold).toBeLessThan(3000)
    expect(warm).toBeLessThan(3000)
    v.dispose()
  })

  /** 【換掉挑格的順序不得換掉挑出來的集合】圈仍然由 `inRange` 決定 */
  it('補出來的格子全部在半徑之內', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    v.update(0, 0)
    v.settle(true)
    let worst = 0
    for (const t of v.debugTiles()) {
      const cx = t.i * TILE_SIZE + TILE_SIZE / 2
      const cz = t.j * TILE_SIZE + TILE_SIZE / 2
      worst = Math.max(worst, Math.hypot(cx, cz))
    }
    expect(worst).toBeLessThanOrEqual(FLORA_RADIUS)
    // 【不得漏格】圈內的格數與面積對得起來
    const expected = (Math.PI * FLORA_RADIUS * FLORA_RADIUS) / (TILE_SIZE * TILE_SIZE)
    expect(v.stats.tiles).toBeGreaterThan(expected * 0.95)
    v.dispose()
  })

  it('dispose 之後幾何與材質（一池一顆）都被釋放，各只釋放一次', () => {
    const v = createVegetation([EVERY_KIND], FLAT)
    let geos = 0
    const mats = new Map<MeshStandardMaterial, number>()
    for (const m of meshes(v)) {
      m.geometry.addEventListener('dispose', () => geos++)
      const mat = m.material as MeshStandardMaterial
      // 【每顆材質只掛一次監聽】共用的那顆掛八次的話一次 dispose 會數到八
      if (!mats.has(mat)) {
        mats.set(mat, 0)
        mat.addEventListener('dispose', () => mats.set(mat, mats.get(mat)! + 1))
      }
    }
    expect(mats.size).toBe(POOLS.length)
    v.dispose()
    expect(geos).toBe(POOLS.length)
    expect([...mats.values()]).toEqual(POOLS.map(() => 1))
  })

  /**
   * 【容量掃描】每個位置都要先 `settle()` —— 不 settle 的話量到的是殘缺的
   * 池，最大值被嚴重低估，而定出來的容量在實飛時會截掉整片植被。
   *
   * 路線刻意穿過整張圖，涵蓋樹林最密的地方。
   */
  it('沿一條穿過全圖的航線掃描，池與 tile 都不溢位', () => {
    // 【兩組都掃】程序生成的地圖田圍著村（open 那一組，樹林多、樹籬少），洛伊納
    // 一路是田（原本那一組，樹籬密）。預設容量兩者都要裝得下，每一池取大的
    const max: Record<string, number> = {}
    for (const [set, sources] of FARM_SOURCE_SETS) {
      // 【哨兵容量】正式容量會截斷 counts，拿它去掃是循環量測
      const v = createVegetation(sources, FLAT, { capacity: SENTINEL })
      const N = 40
      for (let k = 0; k < N; k++) {
        const t = k / (N - 1)
        v.update(-13000 + t * 26000, -11000 + t * 22000)
        v.settle()
        for (const [name, n] of Object.entries(v.counts)) {
          if (n > (max[name] ?? -1)) {
            max[name] = n
            PEAK_SET[name] = set
          }
        }
        expect(v.stats.dropped).toBe(0)
        expect(v.stats.overflow).toBe(0)
      }
      v.dispose()
    }
    console.log(JSON.stringify({ 各池的最大同時實例數: max, 峰值出自: PEAK_SET }))
    SCANNED = max
    // 【掃描本身不得是空操作】
    expect(max['broadPoint']!).toBeGreaterThan(2000)
    expect(max['bushPoint']!).toBeGreaterThan(2000)
    expect(max['bushNear']!).toBeGreaterThan(500)
    expect(max['house']!).toBeGreaterThan(5)
  }, 240000)

  /**
   * 【×1.35 那條規則要有東西守著】掃描印出最大值、人再乘 1.35 寫進
   * `CAPACITY` —— 中間沒有斷言的話，寫錯一位數也不會有人知道。
   *
   * 這一條把每一池的容量壓到實測最大之下，跑同一條航線，要求它**必須**溢位。
   * 溢位不了就表示那一池的容量與實際需求根本沒有關係。
   */
  /**
   * 【群島也要掃】池是兩張圖共用的，而島上的針葉林比農地密一個量級。
   * 只掃農地的話，容量對群島是不夠的 —— 而那個症狀是實飛時整片島禿掉。
   *
   * 【鏡頭放在島心，不走直線】群島大部分是水。一條穿越全圖的直線量到的近級
   * 峰值是 220，而逐島島心量到的是 7,574 —— 三十四倍。近級的最壞情況只在
   * 島上發生，抽樣抽不到島就等於沒掃。
   */
  it('每一座島的島心都掃一次，池與 tile 都不溢位', () => {
    const { field, islands } = createArchipelago()
    const v = createVegetation(
      [createIslandFlora(field, islands)], (x, z) => field.sample(x, z),
      {
        capacity: SENTINEL, maxPerTile: ISLAND_MAX_PER_TILE,
        radius: ISLAND_RADIUS, tilesPerFrame: ISLAND_TILES_PER_FRAME,
      },
    )
    const max: Record<string, number> = {}
    for (const isl of islands) {
      v.update(isl.cx, isl.cz)
      v.settle()
      for (const [name, n] of Object.entries(v.counts)) {
        max[name] = Math.max(max[name] ?? 0, n)
      }
      expect(v.stats.dropped).toBe(0)
      expect(v.stats.overflow).toBe(0)
    }
    console.log(JSON.stringify({ 群島各池的最大同時實例數: max }))
    ISLAND_SCANNED = max
    expect(max['conePoint']!).toBeGreaterThan(10000)
    // 【近級不得是零星幾棵】島心正下方是最密的地方
    expect(max['coneNear']!).toBeGreaterThan(3000)
    v.dispose()
  }, 300000)

  /**
   * 【正面斷言容量夠】只有「哨兵掃峰值」加「壓到峰值以下必溢位」的話，
   * 把正式容量寫成 1 仍然全綠 —— 前者不看正式容量，後者要的正是溢位。
   */
  it('正式容量逐池都在實測峰值的 1.35 倍以上（兩張圖各自比）', () => {
    expect(Object.keys(SCANNED).length).toBe(POOLS.length)
    expect(Object.keys(ISLAND_SCANNED).length).toBe(POOLS.length)
    for (const [label, peaks, opts] of [
      ['農地', SCANNED, {}],
      ['群島', ISLAND_SCANNED, { capacity: ISLAND_CAPACITY }],
    ] as const) {
      const v = createVegetation([EMPTY], FLAT, opts)
      const ms = meshes(v)
      for (let i = 0; i < ms.length; i++) {
        const name = POOLS[i]!
        const want = Math.ceil(peaks[name]! * 1.35)
        expect([label, name, poolCapacity(ms[i]!) >= want]).toEqual([label, name, true])
      }
      v.dispose()
    }
  })

  it('每一池的容量都真的頂著需求：壓到實測最大之下必定溢位', () => {
    expect(Object.keys(SCANNED).length).toBe(POOLS.length)
    // 【每一組跑一次，峰值出自這一組的池全部壓】池與池互不影響（一池滿了只丟它自己的株），
    // 逐池的溢位數分得出是誰溢位；其他池維持哨兵
    for (const [set, sources] of FARM_SOURCE_SETS) {
      const pressed = Object.entries(SCANNED).filter(([name, peak]) =>
        // 【農地用不到的池不壓】石板瓦房與油毛氈穀倉只有真實村鎮撒（洛伊納，
        // 那裡的容量由 `leuna-features.test.ts` 守著），隨機的村不撒
        PEAK_SET[name] === set && !(peak === 0 && (name === 'houseSlate' || name === 'barnTar')))
      if (pressed.length === 0) continue
      const capacity = { ...SENTINEL }
      for (const [name, peak] of pressed) capacity[name as PoolName] = Math.max(0, peak - 1)
      const v = createVegetation(sources, FLAT, { capacity })
      const over = new Array<number>(POOL_NAMES.length).fill(0)
      const N = 40
      for (let k = 0; k < N; k++) {
        const t = k / (N - 1)
        v.update(-13000 + t * 26000, -11000 + t * 22000)
        v.settle()
        for (let p = 0; p < POOL_NAMES.length; p++) over[p]! += v.stats.overflowPools[p]!
      }
      for (const [name] of pressed) {
        expect([name, over[POOL_NAMES.indexOf(name as PoolName)]! > 0]).toEqual([name, true])
      }
      v.dispose()
    }
  }, 600000)

  /** 【兩組都量】田圍著村那一組的空地上是整片的樹林，一格可能比樹籬密 */
  it('單一 tile 的容量夠裝最密的樹林', () => {
    const buf = createFloraBuffer(4096)
    const worst: Record<string, number> = {}
    for (const [set, sources] of FARM_SOURCE_SETS) {
      worst[set] = 0
      for (let z = -6000; z < 6000; z += TILE_SIZE) {
        for (let x = -6000; x < 6000; x += TILE_SIZE) {
          buf.count = 0
          buf.dropped = 0
          for (const s of sources) s(x, z, x + TILE_SIZE, z + TILE_SIZE, FLAT, buf)
          expect(buf.dropped).toBe(0)
          worst[set] = Math.max(worst[set]!, buf.count)
        }
      }
      expect(worst[set]!, set).toBeGreaterThan(100)
      expect(worst[set]!, set).toBeLessThanOrEqual(MAX_PER_TILE)
    }
    console.log(JSON.stringify({ 單格最多: worst }))
  }, 240000)
})
