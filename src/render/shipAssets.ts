import { Box3, BufferAttribute, BufferGeometry, Color, Mesh, type Material, type MeshStandardMaterial, type Object3D } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createGltfLoader } from './geometry/gltfLoader'
import { CREASE_DEG, smoothNormals } from './geometry/smoothNormals'
import { weldVertices } from './geometry/weld'
import { SHIP_SKIN, applyShipSkin, shipProgramOf, shipSkinLayout, type ShipProgram, type ShipSkinLayout } from './geometry/shipSkin'
import { installShipSkin, shipCamoUniforms, shipSkinUniforms, type ShipSkinUniforms } from './shipSkin'
import { partTones, shipPartKind, shipParts } from './shipParts'
import { buildNumberDecal, numberBox, type ShipNumbersDef } from './shipNumbers'
import { SHIP_LIVERIES, type ShipLiveryDef } from './shipLiveries'
import { SHIP_CLASSES, type ShipClassId } from '../world/ships'
import { assetUrl } from '../core/asset'
import { SHIP_GUN_PREFIX, prepareShipGuns } from './geometry/shipGuns'

/** 每個艦級的樣板，一種迷彩一份（見 `shipCamoVariants`）；沒有迷彩的只有一份 */
const templates = new Map<ShipClassId, readonly Object3D[]>()

/** 遠處用的低模，有登記 `ShipLiveryDef.far` 的艦級才有；一種圖案一份，順序同 `templates` */
const farTemplates = new Map<ShipClassId, readonly Object3D[]>()

/** 每個艦級的號碼貼花幾何（所有號碼位置併成一份）。號碼字數一樣，所以同艦級共用 */
const numberDecals = new Map<ShipClassId, BufferGeometry>()

/**
 * 建某個艦級的號碼貼花幾何。`root` 是套過塗裝的樣板。
 *
 * 【挑不到面就丟】那個號碼整個不見而且不報錯 —— 位置寫錯（例如落在船殼外）只有
 * 這裡看得出來。
 */
export function buildShipNumberDecals(root: Object3D, def: ShipNumbersDef): BufferGeometry {
  const len = def.values[0]!.length
  if (def.values.some((v) => v.length !== len)) {
    throw new Error(`號碼的字數要一樣：${def.values.join('、')}`)
  }
  root.updateMatrixWorld(true)
  let src: Mesh | undefined
  root.traverse((o) => { if ((o as Mesh).isMesh && o.name === def.mesh) src = o as Mesh })
  if (src === undefined) throw new Error(`找不到號碼要貼的網格 ${def.mesh}`)
  let geo = src.geometry.clone().applyMatrix4(src.matrixWorld)
  if (geo.index !== null) geo = geo.toNonIndexed()
  const pieces = def.marks.map((mark) => {
    const g = buildNumberDecal(geo, mark, numberBox(def.values[0]!, mark), def.largestPartOnly)
    if (g === null) throw new Error(`${def.mesh} 在 ${mark.view} z ${mark.z} 挑不到面`)
    return g
  })
  geo.dispose()
  const out = mergeGeometries(pieces)
  for (const p of pieces) p.dispose()
  if (out === null) throw new Error(`${def.mesh} 的號碼貼花併不起來`)
  return out
}

/** 套過逐像素表面的一艘：版面與材質。低模拿正式模型的這一份，切換時花紋留在同一個位置 */
export interface ShipSkinned {
  readonly layout: ShipSkinLayout
  /** 只有漆色的底；`finishShipSurface` 換成裝了表面的 */
  readonly base: MeshStandardMaterial
  /** 每一支程式一份材質，用到才建 */
  readonly materials: Map<ShipProgram, MeshStandardMaterial>
  readonly uniforms: ShipSkinUniforms
}

/**
 * 把逐像素的表面套到剛載入的樣板上：每一塊網格烘進艦體座標、展開索引、平滑法線，寫零件的深淺與
 * 表面資料，材質換成 `ShipSkinned.base`。要在拆砲座之前呼叫，拆完再呼叫 `finishShipSurface`。
 *
 * @param from 低模傳正式模型的結果
 */
export function applyShipSurface(root: Object3D, def: ShipLiveryDef, from?: ShipSkinned): ShipSkinned {
  const spec = def.skin
  root.updateMatrixWorld(true)
  const meshes: { mesh: Mesh; geo: BufferGeometry; kind: 'body' | 'deck' | 'accent'; material: MeshStandardMaterial }[] = []
  root.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const material = mesh.material as MeshStandardMaterial
    const kind = def.kinds[material.name]
    if (kind === undefined) throw new Error(`${mesh.name} 的材質 ${material.name} 沒有登記角色`)
    const geo = mesh.geometry.index === null ? mesh.geometry.clone() : mesh.geometry.toNonIndexed()
    meshes.push({ mesh, geo: geo.applyMatrix4(mesh.matrixWorld), kind, material })
  })
  const layout = from?.layout
    ?? shipSkinLayout(meshes.map((m) => m.geo), meshes.filter((m) => m.kind === 'deck').map((m) => m.geo), spec)
  const uniforms = from?.uniforms ?? shipSkinUniforms(layout)
  const base = from?.base ?? baseMaterial(meshes[0]!.material)
  for (const { mesh, geo, kind } of meshes) {
    const parts = shipParts(geo)
    // 低模的網格名多一段 _LOW，讀正式模型的表
    const kinds = def.parts[mesh.name.replace('_LOW_', '_')]
    const smooth = smoothNormals(geo, CREASE_DEG)
    for (const name of Object.keys(smooth.attributes)) if (name !== 'position' && name !== 'normal') smooth.deleteAttribute(name)
    const n = smooth.getAttribute('position').count
    smooth.setAttribute('color', new BufferAttribute(
      kinds === undefined ? new Float32Array(n * 3).fill(1) : partTones(geo, kinds, mesh.name, parts), 3))
    applyShipSkin(smooth, parts, (p) => {
      if (kind === 'deck') {
        const top = parts.origin[p * 3 + 1]! + parts.extent[p * 3 + 1]!
        if (top < (spec.landing?.deckFloor ?? -Infinity)) return SHIP_SKIN.ramp
        return spec.flight !== undefined && top > spec.flight.y - 0.2 ? SHIP_SKIN.flight : SHIP_SKIN.deck
      }
      if (kinds === undefined) return SHIP_SKIN.hull
      const name = shipPartKind(kinds, parts, p)!.name
      return name in SHIP_SKIN ? SHIP_SKIN[name as keyof typeof SHIP_SKIN] : SHIP_SKIN.fitting
    }, layout, AA_NODE.test(mesh.name) ? { turn: mesh.matrixWorld.clone().invert(), barrel: mesh.name.endsWith('_barrel') } : undefined)
    smooth.applyMatrix4(mesh.matrixWorld.clone().invert())
    geo.dispose()
    mesh.geometry.dispose()
    mesh.geometry = smooth
    mesh.material = base
  }
  return from ?? { layout, base, materials: new Map(), uniforms }
}

/** 40 mm 與 20 mm 自成節點的命名：`<艦級>_mount_autocannon_…`、`<艦級>_mount_mg_…`，砲管那一半加 `_barrel` */
const AA_NODE = /_mount_(autocannon|mg)_/

/** 一艘船的 GLB 材質只差名字，表面的顏色由著色器決定，所以共用一份 */
function baseMaterial(src: MeshStandardMaterial): MeshStandardMaterial {
  const m = src.clone()
  m.color = new Color(0xffffff)
  m.map = null
  m.vertexColors = true
  m.flatShading = false
  return m
}

/**
 * 套表面的最後一步：會轉的砲原地換材質，其他的照著色器程式併成一支程式一塊網格，掛在根節點底下。
 * 要在拆砲座、建號碼貼花之後呼叫 —— 之後 GLB 原本的網格名就不在了。
 */
export function finishShipSurface(root: Object3D, skinned: ShipSkinned): void {
  root.updateMatrixWorld(true)
  const inverse = root.matrixWorld.clone().invert()
  const pieces = new Map<ShipProgram, BufferGeometry[]>()
  const spent: Mesh[] = []
  const material = (program: ShipProgram): MeshStandardMaterial => {
    let m = skinned.materials.get(program)
    if (m === undefined) {
      m = skinned.base.clone()
      installShipSkin(m, skinned.uniforms, program)
      skinned.materials.set(program, m)
    }
    return m
  }
  root.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh || mesh.material !== skinned.base) return
    const kind = mesh.geometry.getAttribute('skinKind')
    const triangles = new Map<ShipProgram, number[]>()
    for (let i = 0; i < kind.count; i += 3) {
      const p = shipProgramOf(kind.getX(i))
      let list = triangles.get(p)
      if (list === undefined) triangles.set(p, list = [])
      list.push(i)
    }
    if (mesh.name.startsWith(SHIP_GUN_PREFIX)) {
      if (triangles.size !== 1 || !triangles.has('gun')) throw new Error(`${mesh.name} 有不是砲的零件：${[...triangles.keys()].join('、')}`)
      mesh.material = material('gun')
      const loose = mesh.geometry
      mesh.geometry = weldVertices(loose)
      loose.dispose()
      return
    }
    const place = inverse.clone().multiply(mesh.matrixWorld)
    for (const [p, list] of triangles) {
      const geo = new BufferGeometry()
      for (const [name, a] of Object.entries(mesh.geometry.attributes)) {
        const out = new Float32Array(list.length * 3 * a.itemSize)
        list.forEach((first, t) => {
          for (let v = 0; v < 3; v++) for (let c = 0; c < a.itemSize; c++) out[(t * 3 + v) * a.itemSize + c] = a.getComponent(first + v, c)
        })
        geo.setAttribute(name, new BufferAttribute(out, a.itemSize))
      }
      let same = pieces.get(p)
      if (same === undefined) pieces.set(p, same = [])
      same.push(geo.applyMatrix4(place))
    }
    spent.push(mesh)
  })
  for (const mesh of spent) {
    mesh.removeFromParent()
    mesh.geometry.dispose()
  }
  for (const [p, list] of pieces) {
    const merged = mergeGeometries(list)
    if (merged === null) throw new Error(`船的表面 ${p} 併不起來`)
    // 不會動的這幾塊已經在艦體座標裡，表面要的位置與法線就是幾何自己的：指到同一份，顯示卡只存一次
    merged.deleteAttribute('skinAt')
    merged.deleteAttribute('skinNormal')
    const geo = weldVertices(merged)
    geo.setAttribute('skinAt', geo.getAttribute('position'))
    geo.setAttribute('skinNormal', geo.getAttribute('normal'))
    const mesh = new Mesh(geo, material(p))
    mesh.name = `shipSkin.${p}`
    root.add(mesh)
  }
}

/**
 * 同一份樣板的每一種迷彩（沒有迷彩的只有自己）。幾何共用，只換材質；
 * 砲不隨圖案變，才能跨船併成一批。
 */
export function shipCamoVariants(roots: readonly Object3D[], def: ShipLiveryDef, skinned: ShipSkinned): Object3D[][] {
  const count = def.skin.landing?.camo.length ?? 1
  const out = [[...roots]]
  for (let k = 1; k < count; k++) {
    const swap = new Map<Material, Material>()
    for (const [program, base] of skinned.materials) {
      if (program === 'gun') continue
      const m = skinned.base.clone()
      installShipSkin(m, { ...skinned.uniforms, ...shipCamoUniforms(k) }, program)
      swap.set(base, m)
    }
    out.push(roots.map((root) => {
      const copy = root.clone(true)
      copy.traverse((o) => {
        const mesh = o as Mesh
        if (mesh.isMesh) mesh.material = swap.get(mesh.material as Material) ?? mesh.material
      })
      return copy
    }))
  }
  return out
}

/** 把塗裝套到一份自己載的 GLB 上。給不走 `preloadShipModels` 的地方（機庫）用；沒有塗裝的艦級什麼都不做 */
export async function dressShipModel(id: string, root: Object3D): Promise<void> {
  const livery = SHIP_LIVERIES[id as ShipClassId]
  if (livery !== undefined) finishShipSurface(root, applyShipSurface(root, livery))
}

/**
 * 每個艦級的模型最高點，m（艦體座標，水線為 0）。**HUD 的標記高度用它。**
 *
 * 【為什麼不能用碰撞盒推】`world/ships.ts` 的船體盒止於主甲板、砲位盒只包
 * 到砲塔 —— 桅杆與測距儀不在任何一個盒裡。兩者差了兩三倍：
 *
 * ```
 *              碰撞盒   模型
 *   Fletcher    12.7    27.0
 *   Wichita     13.7    38.2
 *   Essex       23.1    45.2
 * ```
 *
 * 標記畫在 13.7 m 的話，貼近看時它插在艦橋中間。**「物體的最高點」只有
 * 模型答得出來**，所以這一格住在算繪層。
 */
const modelTops = new Map<ShipClassId, number>()
const BOX = /* @__PURE__ */ new Box3()

/**
 * 這個艦級的模型最高點，m。**`preloadShipModels` 之後才有值。**
 *
 * 【載不到就丟】回一個猜的數字會讓標記靜靜地跑到錯的高度，而那正是這一
 * 整輪在修的東西 —— 與 `createShipModels` 少了 GLB 就丟是同一條。
 */
export function shipModelTop(id: ShipClassId): number {
  const y = modelTops.get(id)
  if (y === undefined) {
    throw new Error(`艦級 ${id} 的 GLB 還沒載入 —— 少了 preloadShipModels()`)
  }
  return y
}

/**
 * 先把要用到的艦級載進來。**開場 await 一次**，之後 `createShipModels`
 * 是同步的 —— 與 `preloadAircraftModels` 同一個做法。
 *
 * 【為什麼要指定要哪幾艘】`japan-m3` 只用 Wichita 與 Fletcher。無條件載
 * 三艘等於為了一關沒出現的航母多下載一份 GLB。
 *
 * @param onLoaded 每一個艦級好了呼叫一次（已經載過的也算），次數是 `ids` 去重後的
 *   數量（載入進度用）
 * @param onPart 每一個階段好了呼叫一次，每個艦級 `SHIP_LOAD_PARTS` 次
 */
export async function preloadShipModels(
  ids: readonly ShipClassId[], onLoaded: () => void = () => {}, onPart: () => void = () => {},
): Promise<void> {
  // 【讓瀏覽器有機會畫】一艘的處理是幾百毫秒的同步工作，中間不讓的話進度條整段不動
  const part = async (): Promise<void> => {
    onPart()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const loader = createGltfLoader()
  await Promise.all([...new Set(ids)].map(async (id) => {
    if (templates.has(id)) for (let i = 0; i < SHIP_LOAD_PARTS; i++) onPart()
    else {
      const livery = SHIP_LIVERIES[id]
      const [gltf, far] = await Promise.all([
        loader.loadAsync(assetUrl(SHIP_CLASSES[id].url)),
        livery?.far === undefined ? null : loader.loadAsync(assetUrl(livery.far.url)),
      ])
      await part()
      const skinned = livery === undefined ? null : applyShipSurface(gltf.scene, livery)
      await part()
      if (far !== null) applyShipSurface(far.scene, livery!, skinned!)
      await part()
      prepareShipGuns(gltf.scene, id)
      // 【量一次就好】包圍盒與船在哪無關，而 `setFromObject` 要走遍整棵樹
      gltf.scene.updateMatrixWorld(true)
      modelTops.set(id, BOX.setFromObject(gltf.scene).max.y)
      if (livery?.numbers !== undefined) {
        numberDecals.set(id, buildShipNumberDecals(gltf.scene, livery.numbers))
      }
      if (skinned === null) {
        templates.set(id, [gltf.scene])
        await part()
      } else {
        finishShipSurface(gltf.scene, skinned)
        await part()
        if (far !== null) finishShipSurface(far.scene, skinned)
        const variants = shipCamoVariants(far === null ? [gltf.scene] : [gltf.scene, far.scene], livery!, skinned)
        if (far !== null) farTemplates.set(id, variants.map((v) => v[1]!))
        templates.set(id, variants.map((v) => v[0]!))
      }
    }
    onLoaded()
  }))
}

/** `preloadShipModels` 的 `onPart` 一個艦級呼叫幾次：下載、正式模型的表面、低模的表面、收尾 */
export const SHIP_LOAD_PARTS = 4

/** 只借用快取；場景實例不得釋放共用模板與貼花幾何。 */
export function shipTemplates(id: ShipClassId): readonly Object3D[] | undefined {
  return templates.get(id)
}

/** 第 `variant` 種圖案的低模與開始換的距離；沒有登記回 undefined。與 `shipTemplates` 一樣是共用的模板 */
export function shipFarTemplate(id: ShipClassId, variant: number): { root: Object3D; distance: number } | undefined {
  const root = farTemplates.get(id)?.[variant], far = SHIP_LIVERIES[id]?.far
  return root === undefined || far === undefined ? undefined : { root, distance: far.distance }
}

export function shipNumberDecal(id: ShipClassId): BufferGeometry | undefined {
  return numberDecals.get(id)
}
