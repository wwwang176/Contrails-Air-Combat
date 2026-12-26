import { Box3, BufferAttribute, BufferGeometry, Color, Material, Mesh, Object3D, Vector3 } from 'three'
import { GUN_TURRET_KEY, type GroundTurretNodes, type GunTurretParts } from './turret'
import {
  GRIME_LAYOUT_KEY, GROUND_DUST_WEIGHT, applyGroundGrimeUv, groundGrimeLayout, type GroundGrimeLayout,
} from './grime'
import { SKIN, SKIN_LAYOUT_KEY, SKIN_OF_MATERIAL, applySkin, groundSkinLayout, type GroundSkinLayout, type GroundSkinSpec } from './skin'
import { CREASE_DEG, smoothNormals } from '../smoothNormals'
import { createGltfLoader } from '../gltfLoader'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLB_MATERIALS, HUE, PLANT_MATERIALS, WINTER_PAINT } from './palette'
import { WINTER_COLOR_KEY } from './livery'
export { GLB_MATERIALS, PLANT_MATERIALS } from './palette'
import { assetUrl } from '../../../core/asset'

const C = /* @__PURE__ */ new Color()

export async function parseGroundGlb(
  buf: ArrayBuffer, turret?: GroundTurretNodes, cell = 0, skin?: GroundSkinLayout | GroundSkinSpec,
): Promise<BufferGeometry> {
  const scene = await new Promise<Object3D>((res, rej) => {
    createGltfLoader().parse(buf, '', (gltf) => res(gltf.scene), rej)
  })
  return bakeGroundScene(scene, turret, cell, skin)
}

/**
 * 轉軸節點的世界位置。**只能有平移**：拆塊時頂點只減掉轉軸的位置，節點帶旋轉或縮放的話
 * 拆開的那一塊會躺在錯的方向上，而且放回靜止姿勢時才對得上 —— 轉起來才歪。
 */
function pivotOf(scene: Object3D, name: string): { node: Object3D; at: Vector3 } {
  const node = scene.getObjectByName(name)
  if (node === undefined) throw new Error(`GLB 裡沒有砲塔轉軸節點 ${name}`)
  const e = node.matrixWorld.elements
  const linear = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]
  const unit = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  if (linear.some((v, i) => Math.abs(v! - unit[i]!) > 1e-6)) {
    throw new Error(`砲塔轉軸節點 ${name} 帶旋轉或縮放 —— 轉軸只能有平移`)
  }
  return { node, at: new Vector3(e[12], e[13], e[14]) }
}

/** `o` 是不是 `anc` 本身或它的後代 */
function under(o: Object3D, anc: Object3D): boolean {
  for (let p: Object3D | null = o; p !== null; p = p.parent) if (p === anc) return true
  return false
}

/**
 * 把場景裡的網格烘成一顆帶頂點色、不共用頂點的幾何。
 *
 * 給 `turret` 時照祖先分三塊：Elevate 底下的是上下抬那一塊、其餘 Traverse 底下的是水平轉那一塊、
 * 剩下的固定。回傳固定那一塊，另外兩塊各自減掉轉軸的位置，掛在 `userData[GUN_TURRET_KEY]`。
 *
 * @param cell 髒污圖集（`grime.ts`）或體積圖（`skin.ts`）的第幾格
 * @param skin 省略 = 蓋髒污圖集，版面掛在 `userData[GRIME_LAYOUT_KEY]`。自己的表面登記，或別支 GLB 的版面
 *   （低模用正式模型的）= 用 `groundSkin.ts` 的表面，版面掛在 `userData[SKIN_LAYOUT_KEY]`
 */
export function bakeGroundScene(
  scene: Object3D, turret?: GroundTurretNodes, cell = 0, skin?: GroundSkinLayout | GroundSkinSpec,
): BufferGeometry {
  scene.updateMatrixWorld(true)
  const trav = turret === undefined ? null : pivotOf(scene, turret.traverse)
  const elev = turret === undefined ? null : pivotOf(scene, turret.elevate)
  if (trav !== null && elev !== null && !under(elev.node, trav.node)) {
    throw new Error(`砲塔的 Elevate 節點 ${turret!.elevate} 不在 Traverse 節點 ${turret!.traverse} 底下`)
  }

  const baked: { g: BufferGeometry; mesh: Mesh; kind: number }[] = []
  const seen = new Set<string>()
  const bounds = new Box3()
  const spec = skin === undefined || !('cell' in skin) ? skin : skin.spec
  const nodes = spec?.nodes ?? []
  scene.traverse((o: Object3D) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const name = (mesh.material as Material).name
    const kind = nodes.find(([prefix]) => mesh.name.startsWith(prefix))?.[1] ?? SKIN_OF_MATERIAL[name] ?? SKIN.paint
    // 材質是鋼、實際漆成車身顏色的零件：格柵，與登記成烤漆的
    const bodied = SKIN_OF_MATERIAL[name] === SKIN.paint || kind === SKIN.grate || kind === SKIN.paint
    const known = GLB_MATERIALS[name] ?? PLANT_MATERIALS[name]
    const hex = known !== undefined && spec !== undefined && bodied ? spec.paint : known
    if (hex === undefined) throw new Error(`GLB 材質 ${name} 沒有對應的遊戲顏色`)
    seen.add(name)

    // 烘進世界座標、展開索引（不共用頂點 → flat shading 的稜線是硬的），
    // 只留位置與顏色：法線由合併後統一算。
    const g = mesh.geometry.toNonIndexed()
    g.applyMatrix4(mesh.matrixWorld)
    for (const attr of Object.keys(g.attributes)) {
      if (attr !== 'position') g.deleteAttribute(attr)
    }
    const n = g.getAttribute('position').count
    g.setAttribute('color', new BufferAttribute(solid(hex, n), 3))
    // 冬季那一份與預設同一個頂點順序，合併之後搬進 `userData`（`WINTER_COLOR_KEY`）
    g.setAttribute(WINTER_ATTR, new BufferAttribute(solid(spec !== undefined && bodied ? HUE.winterWhite : WINTER_PAINT[name] ?? hex, n), 3))
    if (skin === undefined) {
      g.setAttribute('dustWeight', new BufferAttribute(new Float32Array(n).fill(GROUND_DUST_WEIGHT[name] ?? 1), 1))
    }
    g.computeBoundingBox()
    bounds.union(g.boundingBox!)
    baked.push({ g, mesh, kind })
  })
  if (baked.length === 0) throw new Error('GLB 裡沒有任何網格')

  const drives = baked.some(({ kind }) => kind === SKIN.track || kind === SKIN.tire)
  const layout = skin === undefined || 'cell' in skin ? skin : groundSkinLayout(bounds.min, bounds.max, cell, drives, skin)
  if (skin !== undefined && !('cell' in skin)) {
    for (const [prefix] of nodes) {
      if (!baked.some(({ mesh }) => mesh.name.startsWith(prefix))) throw new Error(`表面登記的節點 ${prefix} 在 GLB 裡找不到`)
    }
  }
  const grime = layout === undefined ? groundGrimeLayout(bounds.min, bounds.max, cell) : null
  const fixed: BufferGeometry[] = []
  const traversing: BufferGeometry[] = []
  const elevating: BufferGeometry[] = []
  for (const { g, mesh, kind } of baked) {
    // 【在拆砲塔之前】記的是整台的模型座標，拆開的兩塊轉起來花紋跟著走
    if (layout !== undefined) applySkin(g, kind, layout)
    else applyGroundGrimeUv(g, grime!)
    if (elev !== null && under(mesh, elev.node)) {
      g.translate(-elev.at.x, -elev.at.y, -elev.at.z)
      elevating.push(g)
    } else if (trav !== null && under(mesh, trav.node)) {
      g.translate(-trav.at.x, -trav.at.y, -trav.at.z)
      traversing.push(g)
    } else {
      fixed.push(g)
    }
  }

  const geo = mergeParts(fixed, 'fixed', layout !== undefined)
  geo.userData['materials'] = [...seen]
  if (layout !== undefined) geo.userData[SKIN_LAYOUT_KEY] = layout
  else geo.userData[GRIME_LAYOUT_KEY] = grime
  if (trav !== null && elev !== null) {
    const parts: GunTurretParts = {
      traverse: mergeParts(traversing, 'traverse', layout !== undefined),
      elevate: mergeParts(elevating, 'elevate', layout !== undefined),
      traversePivot: trav.at,
      elevatePivot: elev.at.clone().sub(trav.at),
    }
    geo.userData[GUN_TURRET_KEY] = parts
  }
  return geo
}

/** 合併前暫放冬季頂點色的屬性名。合併完就移走，不上傳 GPU */
const WINTER_ATTR = 'winterColor'

/** n 個頂點同一個顏色 */
function solid(hex: number, n: number): Float32Array {
  C.setHex(hex)
  const col = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    col[i * 3] = C.r
    col[i * 3 + 1] = C.g
    col[i * 3 + 2] = C.b
  }
  return col
}

/**
 * 合併一組、算法線與包圍球。空的一組是登記錯了（某一塊底下沒有任何網格）。
 *
 * 【冬季頂點色不留在屬性裡】three 會把幾何的每一個屬性都上傳 GPU，著色器用不用都一樣。
 * 搬進 `userData[WINTER_COLOR_KEY]`，換塗裝時才拿出來（`liveryGeometry`）
 */
function mergeParts(parts: BufferGeometry[], what: 'fixed' | 'traverse' | 'elevate', smooth: boolean): BufferGeometry {
  if (parts.length === 0) throw new Error(`地面單位的 GLB：${what} 那一塊沒有任何網格`)
  const flat = mergeGeometries(parts)
  if (flat === null) throw new Error('地面單位的 GLB 合併失敗 —— 屬性不一致')
  for (const p of parts) p.dispose()
  // 砲管、輪子、鑄造的砲塔照光時是曲面；焊接的折角維持硬邊
  const geo = smooth ? smoothNormals(flat, CREASE_DEG) : flat
  if (smooth) flat.dispose()
  else geo.computeVertexNormals()
  geo.userData[WINTER_COLOR_KEY] = geo.getAttribute(WINTER_ATTR).array
  geo.deleteAttribute(WINTER_ATTR)
  geo.computeBoundingSphere()
  return geo
}

const cache = new Map<string, BufferGeometry>()

/** 預設的取檔方式。node 測試自己讀檔、傳自己的 fetcher。 */
async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(assetUrl(url))
  if (!res.ok) throw new Error(`載入 ${url} 失敗：HTTP ${res.status}`)
  return res.arrayBuffer()
}

/** 一支要預載的 GLB：路徑與它的砲塔節點（沒有砲塔就省略） */
export interface GroundGlbSource {
  readonly url: string
  readonly turret?: GroundTurretNodes
  /**
   * 用 `groundSkin.ts` 的表面，內容是它的登記。與 `skinOf` 都省略 = 蓋髒污圖集
   */
  readonly skin?: GroundSkinSpec
  /**
   * 低模填正式模型的路徑（要在同一次預載裡、排在前面），表面讀它的版面：不另外佔體積圖的格子，切換時
   * 花紋與暗部也留在同一個位置
   */
  readonly skinOf?: string
}

/**
 * 開場 await 一次。重複呼叫是 no-op。
 *
 * 【同一支 GLB 的砲塔登記要一致】快取以路徑為鍵，拆不拆只做一次。兩個單位共用同一支
 * （`flakLight` 與 `atGun`）卻登記了不同的節點，後面那一個拿到的是前面那一個的拆法 —— 丟錯。
 *
 * @param onLoaded 每一支好了呼叫一次（已經載過的也算），次數是 `sources` 依路徑去重後的數量
 */
export async function preloadGroundGlbs(
  sources: readonly GroundGlbSource[],
  fetcher: (url: string) => Promise<ArrayBuffer> = fetchBuffer,
  onLoaded: () => void = () => {},
): Promise<void> {
  const byUrl = new Map<string, GroundTurretNodes | undefined>()
  for (const s of sources) {
    // 【這一次的登記要互相一致，也要和快取裡已經拆好的一致】已經載過的不會重拆
    const seen = byUrl.has(s.url) ? byUrl.get(s.url) : bakedTurret.has(s.url) ? bakedTurret.get(s.url) : s.turret
    if (seen?.traverse !== s.turret?.traverse || seen?.elevate !== s.turret?.elevate) {
      throw new Error(`${s.url} 被登記了兩種不同的砲塔節點`)
    }
    byUrl.set(s.url, s.turret)
  }
  // 【格號在等待之前發】照登記順序，每一支第一次出現時領下一格；平行載入時先完成的不會搶格
  const skinOf = new Map<string, string>()
  const own = new Map<string, GroundSkinSpec>()
  for (const s of sources) {
    if (s.skinOf !== undefined) skinOf.set(s.url, s.skinOf)
    if (s.skin !== undefined) own.set(s.url, s.skin)
  }
  for (const url of byUrl.keys()) {
    const cells = own.has(url) ? skinCells : grimeCells
    if (!skinOf.has(url) && !cells.has(url)) cells.set(url, cells.size)
  }
  const loading = new Map<string, Promise<void>>()
  for (const [url, turret] of byUrl) {
    const from = skinOf.get(url)
    if (from !== undefined && !loading.has(from)) throw new Error(`${url} 要用 ${from} 的表面版面，但它沒有排在前面`)
    loading.set(url, (async () => {
      if (!cache.has(url)) {
        const buf = await fetcher(url)
        if (from !== undefined) {
          await loading.get(from)
          cache.set(url, await parseGroundGlb(buf, turret, 0, groundGlb(from).userData[SKIN_LAYOUT_KEY] as GroundSkinLayout))
        } else if (own.has(url)) cache.set(url, await parseGroundGlb(buf, turret, skinCells.get(url)!, own.get(url)!))
        else cache.set(url, await parseGroundGlb(buf, turret, grimeCells.get(url)!))
        bakedTurret.set(url, turret)
      }
      onLoaded()
    })())
  }
  await Promise.all(loading.values())
}

/** 每一支 GLB 在髒污圖集裡的格號 */
const grimeCells = new Map<string, number>()
/** 每一支 GLB 在體積圖裡的格號（`skin.ts`） */
const skinCells = new Map<string, number>()

/** 已載入、蓋髒污圖集的每一支 GLB 的版面（`grime.ts`） */
export function groundGrimeLayouts(): GroundGrimeLayout[] {
  return [...cache.values()].flatMap((g) => (g.userData[GRIME_LAYOUT_KEY] as GroundGrimeLayout | undefined) ?? [])
}

/** 用 `groundSkin.ts` 表面的 GLB 的版面與每一塊幾何，一格一份：低模用的是正式模型那一份，不另外列 */
export function groundSkinModels(): { layout: GroundSkinLayout; parts: BufferGeometry[] }[] {
  const out = new Map<GroundSkinLayout, BufferGeometry[]>()
  for (const g of cache.values()) {
    const layout = g.userData[SKIN_LAYOUT_KEY] as GroundSkinLayout | undefined
    if (layout === undefined) continue
    const t = g.userData[GUN_TURRET_KEY] as GunTurretParts | undefined
    if (!out.has(layout)) out.set(layout, t === undefined ? [g] : [g, t.traverse, t.elevate])
  }
  return [...out].map(([layout, parts]) => ({ layout, parts }))
}

/** 快取裡每一支是照哪一份砲塔登記拆的（沒有砲塔是 undefined） */
const bakedTurret = new Map<string, GroundTurretNodes | undefined>()

/**
 * 已載入的幾何。**同一份共用**，不 clone —— 幾何是唯讀的，幾台同款各自
 * 一顆 Mesh 指著同一份就好。
 */
export function groundGlb(url: string): BufferGeometry {
  const g = cache.get(url)
  if (g === undefined) throw new Error(`${url} 還沒載入 —— 少了 preloadGroundGlbs()`)
  return g
}
