import { beforeAll, describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  Box3, Matrix4, Vector3, type BufferAttribute, type BufferGeometry, type Mesh, type Object3D,
} from 'three'
import {
  PARKED_PROP_KEY, type ParkedProp,
} from '../../src/render/geometry/ground/parked'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import {
  GROUND_MODELS, groundGeometry, groundModelUrls, groundVariants, preloadGroundModels,
} from '../../src/render/geometry/ground'
import { GROUND_UNITS, TRAIN_CONSIST, PARKED_TAIL_DOWN, type GroundUnit } from '../../src/specs/ground'
import { GLB_MATERIALS } from '../../src/render/geometry/ground/glb'
import { restGeometry } from '../../src/render/geometry/ground/turret'
import { loadGlbTemplatesForNode } from '../fixtures/glb'
import { createGroundTarget } from '../../src/world/groundTargets'
import { createGroundModels } from '../../src/render/groundTargets'

/**
 * 地面單位的外形與命中盒護欄。
 *
 * 守的事**都不會報錯，只會靜靜地錯**：
 *
 * - 底面沒有貼在 y = 0 —— 擺到地形上就整批浮空或陷地。
 * - 尺寸與真車差太多 —— 一個零件的座標打錯，車在地圖上就比它該有的小一截。
 * - 左右不對稱 —— 掃射時剪影歪一邊，而在空中看起來只像「這台車怪怪的」。
 * - 命中盒沒蓋住幾何 —— 子彈穿過看得見的車身而沒有任何提示；空盒則是一團
 *   看不見的東西在吃子彈。
 *
 * 【GLB 在 node 裡怎麼載】`preloadGroundModels` 預設走 `fetch('/models/…')`，
 * 那是瀏覽器的路。這裡傳自己的 fetcher 直接讀 `public/` 底下的檔 —— 與
 * `test/fixtures/glb.ts` 載機種同一招。
 */

const PUBLIC = 'public'
async function readPublic(url: string): Promise<ArrayBuffer> {
  const buf = readFileSync(`${PUBLIC}${url}`)
  // Buffer 的 ArrayBuffer 可能比它自己長（node 共用底層記憶體池），要切出這一段
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

const built = new Map<GroundUnit, BufferGeometry>()

beforeAll(async () => {
  // 停放的 B-17 從機種的 GLB 樣板烘，樣板要先進來
  await loadGlbTemplatesForNode()
  await preloadGroundModels(readPublic)
  for (const u of GROUND_UNITS) built.set(u, groundGeometry(u))
})

function geometryOf(u: GroundUnit): BufferGeometry {
  const g = built.get(u)
  if (g === undefined) throw new Error(`沒有 ${u.id}`)
  return g
}

/**
 * 整台的包圍盒。拆開的槳葉（停放的 P-51）擺回停放姿態、拆開的砲塔擺回靜止姿勢一起算 ——
 * 它們也是看得見的外形
 */
function boundsOf(u: GroundUnit): Box3 {
  const b = new Box3()
  const g = restGeometry(geometryOf(u))
  const pos = g.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    b.expandByPoint(new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)))
  }
  const prop = geometryOf(u).userData[PARKED_PROP_KEY] as ParkedProp | undefined
  if (prop !== undefined) {
    const placed = prop.geometry.clone()
      .applyMatrix4(new Matrix4().makeRotationX(PARKED_TAIL_DOWN))
      .translate(prop.hub.x, prop.hub.y, prop.hub.z)
    placed.computeBoundingBox()
    b.union(placed.boundingBox!)
    placed.dispose()
  }
  return b
}

/** `o` 是不是 `anc` 本身或它的後代 */
function under(o: Object3D, anc: Object3D | undefined): boolean {
  for (let p: Object3D | null = o; p !== null; p = p.parent) if (p === anc) return true
  return false
}

/**
 * 這台的網格，一個節點一筆、頂點已烘進遊戲座標，**砲管節點已排除**；有砲塔的再排除上下抬
 * 那一組（SPEC `2026-10-08-gun-traverse-design.md` §6：比照砲管，不要求命中盒蓋住）。
 * 水平轉那一組帶 `pivot`（水平旋轉軸的世界座標），給轉一圈的那一條用。
 * 程序化的火車只有一顆合併後的幾何，當一個節點。
 */
async function meshesOf(u: GroundUnit): Promise<{ node: string; pos: BufferAttribute; pivot?: Vector3 }[]> {
  const { model } = GROUND_MODELS[u.id]
  if (!('glb' in model)) {
    return [{ node: u.id, pos: geometryOf(u).getAttribute('position') as BufferAttribute }]
  }
  const { glb, barrelNodes, turret } = model
  const scene = await new Promise<Object3D>((res, rej) => {
    readPublic(glb).then((buf) => createGltfLoader().parse(buf, '', (g) => res(g.scene), rej), rej)
  })
  scene.updateMatrixWorld(true)
  const trav = turret === undefined ? undefined : scene.getObjectByName(turret.traverse)
  const elev = turret === undefined ? undefined : scene.getObjectByName(turret.elevate)
  const out: { node: string; pos: BufferAttribute; pivot?: Vector3 }[] = []
  scene.traverse((o: Object3D) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    if (barrelNodes.some((p) => mesh.name.startsWith(p))) return
    if (under(mesh, elev)) return
    const g = mesh.geometry.clone()
    g.applyMatrix4(mesh.matrixWorld)
    const pos = g.getAttribute('position') as BufferAttribute
    out.push(under(mesh, trav)
      ? { node: mesh.name, pos, pivot: new Vector3().setFromMatrixPosition(trav!.matrixWorld) }
      : { node: mesh.name, pos })
  })
  return out
}

/**
 * GLB 每一個節點（一個封閉零件，**含砲管**）的有號體積，m³。負的就是面朝內 ——
 * 材質是單面的，朝內的面會被剔掉，從外面看缺了那一面、看到另一側的內面。
 */
async function partVolumes(glb: string): Promise<{ node: string; vol: number }[]> {
  const scene = await new Promise<Object3D>((res, rej) => {
    readPublic(glb).then((buf) => createGltfLoader().parse(buf, '', (g) => res(g.scene), rej), rej)
  })
  scene.updateMatrixWorld(true)
  const out: { node: string; vol: number }[] = []
  scene.traverse((o: Object3D) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const g = mesh.geometry.clone()
    g.applyMatrix4(mesh.matrixWorld)
    const pos = g.getAttribute('position')
    const idx = g.getIndex()
    const n = idx !== null ? idx.count : pos.count
    const at = (i: number): Vector3 => {
      const k = idx !== null ? idx.getX(i) : i
      return new Vector3(pos.getX(k), pos.getY(k), pos.getZ(k))
    }
    let vol = 0
    for (let i = 0; i < n; i += 3) vol += at(i).dot(at(i + 1).cross(at(i + 2))) / 6
    out.push({ node: mesh.name, vol })
  })
  return out
}

/** 點在盒內（含邊界、容差 1 cm）。 */
function inside(x: number, y: number, z: number, u: GroundUnit): boolean {
  for (const b of u.hull) {
    if (Math.abs(x - b.center.x) <= b.half.x + 0.01
      && Math.abs(y - b.center.y) <= b.half.y + 0.01
      && Math.abs(z - b.center.z) <= b.half.z + 0.01) return true
  }
  return false
}

const size = new Vector3()

describe('地面單位', () => {
  it('同種模型共用幾何，釋放高低模各一次但保留 GLB 快取', () => {
    const targets = (['usFlakHeavy', 'mortar', 'mortar', 'parkedB17', 'parkedB17'] as const)
      .map((id, i) => createGroundTarget(i, id, 'red', 0, 0, 0))
    const models = createGroundModels(targets)
    const meshes = models.object.children as Mesh[]
    const tank = meshes[0]!.geometry
    const mortar = meshes[1]!.geometry
    const high = meshes[3]!.geometry
    expect(meshes[2]!.geometry).toBe(mortar)
    expect(meshes[4]!.geometry).toBe(high)
    expect(tank).toBe(groundGeometry(targets[0]!.unit))
    models.update(targets, new Vector3(100_000, 0, 0))
    const low = meshes[3]!.geometry
    expect(low).not.toBe(high)
    expect(meshes[4]!.geometry).toBe(low)
    expect(models.lodState()).toEqual({ withLod: 2, far: 2 })
    const spies = [tank, mortar, high, low].map((g) => vi.spyOn(g, 'dispose'))
    try {
      models.dispose()
      expect(spies[0]).not.toHaveBeenCalled()
      for (const spy of spies.slice(1)) expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it('有多種擺法的單位，同一關的相鄰幾台輪流用不同擺法、繞完一輪再重複', () => {
    const targets = [0, 1, 2, 3, 4].map((i) => createGroundTarget(i, 'fuelDump', 'red', i * 60, 0, 0))
    const models = createGroundModels(targets)
    const geos = (models.object.children as Mesh[]).map((m) => m.geometry)
    expect(new Set(geos.slice(0, 4)).size).toBe(4)
    expect(geos[4]).toBe(geos[0])
    models.dispose()
  })

  for (const u of GROUND_UNITS) {
    const n = groundVariants(u)
    if (n === 1) continue
    it(`${u.id} 的每一種擺法都撐滿同一個命中盒、不伸出去`, () => {
      const h = u.hull[0]!
      for (let v = 0; v < n; v++) {
        const g = groundGeometry(u, v)
        g.computeBoundingBox()
        const b = g.boundingBox!
        for (const [lo, hi, c, half] of [
          [b.min.x, b.max.x, h.center.x, h.half.x],
          [b.min.y, b.max.y, h.center.y, h.half.y],
          [b.min.z, b.max.z, h.center.z, h.half.z],
        ] as const) {
          expect(Math.abs(lo - (c - half)), `擺法 ${v}`).toBeLessThan(0.01)
          expect(Math.abs(hi - (c + half)), `擺法 ${v}`).toBeLessThan(0.01)
        }
        g.dispose()
      }
    })
  }

  it('登記表沒有重複的 id', () => {
    const ids = GROUND_UNITS.map((u) => u.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('列車的每一節都在登記表裡', () => {
    const ids = new Set(GROUND_UNITS.map((u) => u.id))
    for (const id of TRAIN_CONSIST) expect(ids.has(id)).toBe(true)
  })

  it('GLB 用到的材質名全在對照表裡，對照表也沒有沒人用的名字', () => {
    const used = new Set<string>()
    for (const u of GROUND_UNITS) {
      if (!('glb' in GROUND_MODELS[u.id].model)) continue
      for (const m of geometryOf(u).userData['materials'] as string[]) used.add(m)
    }
    for (const name of Object.keys(GLB_MATERIALS)) expect(used.has(name)).toBe(true)
  })

  for (const u of GROUND_UNITS) {
    describe(u.id, () => {
      const { model } = GROUND_MODELS[u.id]
      if (['infantry', 'mortar', 'locomotive', 'tender', 'boxcar', 'flatcar', 'fuelDump', 'bombDump', 'searchlight'].includes(u.id)) {
        it('實測命中盒與程序化模型的精確邊界一致', () => {
          const bounds = boundsOf(u)
          expect(u.hull).toHaveLength(1)
          expect(u.hull[0]!.center.toArray()).toEqual(bounds.getCenter(new Vector3()).toArray())
          expect(u.hull[0]!.half.toArray()).toEqual(bounds.getSize(new Vector3()).multiplyScalar(0.5).toArray())
        })
      }
      if ('glb' in model) {
        const glb = model.glb
        it('每一個零件的面都朝外（有號體積為正）', async () => {
          const parts = await partVolumes(glb)
          expect(parts.length).toBeGreaterThan(0)
          for (const p of parts) expect(p.vol, p.node).toBeGreaterThan(0)
        })
      }

      it('底面貼在 y = 0', () => {
        // 5 cm 的容差：輪胎與履帶的圓周分段會讓最低點略高於理論值。
        expect(boundsOf(u).min.y).toBeGreaterThan(-0.01)
        expect(boundsOf(u).min.y).toBeLessThan(0.05)
      })

      it('尺寸與登記表的 real* 相差不到 5%', () => {
        boundsOf(u).getSize(size)
        expect(Math.abs(size.z - u.realLength) / u.realLength).toBeLessThan(0.05)
        expect(Math.abs(size.x - u.realWidth) / u.realWidth).toBeLessThan(0.05)
        expect(Math.abs(size.y - u.realHeight) / u.realHeight).toBeLessThan(0.05)
      })

      it('有頂點色 —— 少了它整台會被塗成單一顏色', () => {
        expect(geometryOf(u).getAttribute('color')).toBeDefined()
      })

      it('沒有共用頂點 —— 共用了就變成平滑著色', () => {
        expect(geometryOf(u).index).toBeNull()
      })

      it('命中盒沒有浮空、沒有伸出幾何的包圍盒', () => {
        const b = boundsOf(u)
        expect(u.hull.length).toBeGreaterThan(0)
        for (const h of u.hull) {
          expect(h.center.y - h.half.y).toBeGreaterThan(-0.01)
          expect(h.center.x - h.half.x).toBeGreaterThan(b.min.x - 0.05)
          expect(h.center.x + h.half.x).toBeLessThan(b.max.x + 0.05)
          expect(h.center.y + h.half.y).toBeLessThan(b.max.y + 0.05)
          expect(h.center.z - h.half.z).toBeGreaterThan(b.min.z - 0.05)
          expect(h.center.z + h.half.z).toBeLessThan(b.max.z + 0.05)
        }
      })

      /** 【砲塔轉到哪裡都打得到】水平轉那一組在任何方位都要在命中盒裡，不然轉到側面就有一截打不中 */
      it('會水平轉的零件（上下抬那一組以外）在射界裡轉都在命中盒裡（沒有射界的轉一圈）', async () => {
        const reg = GROUND_MODELS[u.id].model
        const lim = 'glb' in reg && reg.turret?.yawLimit !== undefined ? reg.turret.yawLimit * 180 / Math.PI : 180
        // 每 15° 一格，射界的兩個邊也量
        const degs: number[] = []
        for (let d = -lim; d < lim; d += 15) degs.push(d)
        degs.push(lim)
        const missed: string[] = []
        for (const { node, pos, pivot } of await meshesOf(u)) {
          if (pivot === undefined) continue
          for (const deg of degs) {
            const c = Math.cos(deg * Math.PI / 180)
            const s = Math.sin(deg * Math.PI / 180)
            let out = false
            for (let i = 0; i < pos.count && !out; i++) {
              const x = pos.getX(i) - pivot.x
              const z = pos.getZ(i) - pivot.z
              out = !inside(pivot.x + x * c + z * s, pos.getY(i), pivot.z - x * s + z * c, u)
            }
            if (out) { missed.push(`${node}@${deg}°`); break }
          }
        }
        expect(missed).toEqual([])
      })

      it('命中盒蓋住砲管以外的全部頂點 —— 座標系換錯（(x, z, −y) 少個負號）會整批漏', async () => {
        // GLB 那幾台要回到原始場景逐物件看，因為合併後的幾何分不出哪些頂點是砲管
        const missed: string[] = []
        for (const { node, pos } of await meshesOf(u)) {
          for (let i = 0; i < pos.count; i++) {
            if (!inside(pos.getX(i), pos.getY(i), pos.getZ(i), u)) { missed.push(node); break }
          }
        }
        expect(missed).toEqual([])
      })
    })
  }
})

/** 【載入進度】每一支 GLB 回報一次，已經載過的也算 —— 次數要等於開場算的總數 */
describe('preloadGroundModels 的逐檔回報', () => {
  it('回報次數等於 groundModelUrls 的支數', async () => {
    let n = 0
    await preloadGroundModels(readPublic, () => { n++ })
    expect(n).toBe(groundModelUrls().length)
    expect(n).toBeGreaterThan(0)
  })
})
