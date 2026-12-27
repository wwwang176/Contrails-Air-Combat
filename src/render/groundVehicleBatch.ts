import {
  BatchedMesh, Group, Matrix4, type BufferGeometry, type Material, type Object3D,
} from 'three'
import { splitByProgram, type GroundProgram } from './geometry/ground/skin'
import { vehiclePrograms } from './groundVehicleMaterial'

/** 保留幾何資料與關節階層供瞄準、砲口與診斷使用，本身不提交繪製。 */
export type GroundModelPart = Object3D & {
  geometry: BufferGeometry
  material: Material | Material[]
}

export function createGroundVehicleBatch(root: Group) {
  const sources: { part: GroundModelPart; materials: readonly Material[]; low: BufferGeometry | null }[] = []
  type Pose = { node: Object3D; parent: Pose | undefined; matrix: Matrix4 }
  const poses = new Map<Object3D, Pose>()
  function poseOf(node: Object3D): Pose {
    let pose = poses.get(node)
    if (pose !== undefined) return pose
    if (node.parent === null) throw new Error('地面合批零件必須掛在模型根節點下')
    const parent = node.parent === root ? undefined : poseOf(node.parent)
    pose = { node, parent, matrix: new Matrix4() }
    poses.set(node, pose)
    return pose
  }
  const pools: {
    batch: BatchedMesh
    material: Material
    /** 這一池的每一份幾何（含低模）在 `BatchedMesh` 裡的編號；沒有這支程式的零件就不在裡面 */
    ids: ReadonlyMap<BufferGeometry, number>
    bindings: { part: GroundModelPart; id: number; pose: Pose; uploaded: Matrix4; drawn: BufferGeometry }[]
  }[] = []
  return {
    /**
     * @param wreck 被摧毀時換上的材質；不會被摧毀的（佈景）給 null
     * @param lit 開著燈時換上的材質（探照燈的燈筒）；沒有的省略
     * @param low 遠處換上的低模，先收進池子裡；之後把 `part.geometry` 換成它就會畫它。頂點格式要相同
     */
    part(geometry: BufferGeometry, material: Material, wreck: Material | null, low: BufferGeometry | null = null, lit: Material | null = null): GroundModelPart {
      const part = Object.assign(new Group(), { geometry, material })
      sources.push({ part, materials: [material, wreck, lit].filter((m) => m !== null), low })
      return part
    },
    /** 所有關節掛好後呼叫一次；同材質、同頂點格式共用一池，幾何依參照去重。車輛的表面再照著色器程式拆成幾池。 */
    build(): void {
      const cuts = new Map<BufferGeometry, Map<GroundProgram, BufferGeometry>>()
      const cut = (g: BufferGeometry): Map<GroundProgram, BufferGeometry> => {
        let c = cuts.get(g)
        if (c === undefined) cuts.set(g, c = splitByProgram(g))
        return c
      }
      const groups = new Map<Material, Map<string, GroundModelPart[]>>()
      const lows = new Map<GroundModelPart, BufferGeometry>()
      for (const { part, materials, low } of sources) {
        if (low !== null) lows.set(part, low)
        const signature = JSON.stringify([
          !!part.geometry.index,
          Object.entries(part.geometry.attributes).sort(([a], [b]) => a.localeCompare(b))
            .map(([name, a]) => [name, a.itemSize, a.normalized, a.array.constructor.name]),
        ])
        for (const material of materials) {
          let formats = groups.get(material)
          if (formats === undefined) groups.set(material, formats = new Map())
          let parts = formats.get(signature)
          if (parts === undefined) formats.set(signature, parts = [])
          parts.push(part)
        }
      }
      for (const [material, formats] of groups) for (const parts of formats.values()) {
        const whole = [...new Set(parts.flatMap(p => [p.geometry, lows.get(p) ?? p.geometry]))]
        const variant = vehiclePrograms(material)
        if (variant === undefined) pool(material, material, parts, new Map(whole.map(g => [g, g])))
        else for (const program of new Set(whole.flatMap(g => [...cut(g).keys()]))) {
          const drawn = new Map(whole.filter(g => cut(g).has(program)).map(g => [g, cut(g).get(program)!]))
          pool(material, variant(program), parts.filter(p => drawn.has(p.geometry) || drawn.has(lows.get(p) ?? p.geometry)), drawn)
        }
      }
      for (const c of cuts.values()) for (const g of c.values()) g.dispose()

      /** 建一池。`material` 是部位身上的材質（決定現在畫不畫），`paint` 是實際拿來畫的；`drawn` 是部位的幾何 → 這一池要畫的那一塊 */
      function pool(material: Material, paint: Material, parts: readonly GroundModelPart[], drawn: ReadonlyMap<BufferGeometry, BufferGeometry>): void {
        const geometries = [...drawn.values()]
        const batch = new BatchedMesh(parts.length,
          geometries.reduce((n, g) => n + g.getAttribute('position').count, 0),
          geometries.reduce((n, g) => n + (g.index?.count ?? 0), 0), paint)
        batch.name = 'groundModels.vehicleBatch'
        batch.userData['source'] = material
        // 車輛可跨地圖移動，不能沿用建場時的整批包圍球；每個零件仍由 Three 逐一剔除。
        batch.frustumCulled = false
        batch.sortObjects = false
        const ids = new Map([...drawn].map(([g, piece]) => [g, batch.addGeometry(piece)]))
        const first = ids.values().next().value!
        const bindings = parts.map(part => ({
          part, id: batch.addInstance(ids.get(part.geometry) ?? first), pose: poseOf(part), uploaded: new Matrix4(), drawn: part.geometry,
        }))
        const prepare = batch.onBeforeRender
        batch.onBeforeRender = function(renderer, scene, camera, geometry, mat, group) {
          // 診斷工具可在暫停時改圖層；繪製前才讀，避免重新顯示原網格或漏掉隱藏指令。
          for (const b of bindings) {
            let visible = b.part.material === material && ids.has(b.part.geometry) && b.part.layers.test(camera.layers)
            for (let p: Pose | undefined = b.pose; visible && p !== undefined; p = p.parent) {
              visible = p.node.visible
            }
            this.setVisibleAt(b.id, visible)
          }
          prepare.call(this, renderer, scene, camera, geometry, mat, group)
        }
        pools.push({ batch, material, ids, bindings })
        root.add(batch)
      }
    },
    /** 只上傳改變且目前使用中的姿態；復活或切換材質時會補上另一池的矩陣。換了幾何（高低模）的跟著換。 */
    update(): void {
      for (const p of poses.values()) {
        if (p.node.matrixAutoUpdate) p.node.updateMatrix()
        if (p.parent === undefined) p.matrix.copy(p.node.matrix)
        else p.matrix.multiplyMatrices(p.parent.matrix, p.node.matrix)
      }
      for (const { batch, material, ids, bindings } of pools) {
        let active = false
        for (const b of bindings) {
          const id = ids.get(b.part.geometry)
          const visible = b.part.material === material && id !== undefined
          active ||= visible
          batch.setVisibleAt(b.id, visible)
          if (b.drawn !== b.part.geometry) {
            if (id !== undefined) batch.setGeometryIdAt(b.id, id)
            b.drawn = b.part.geometry
          }
          if (visible && !b.uploaded.equals(b.pose.matrix)) {
            batch.setMatrixAt(b.id, b.pose.matrix)
            b.uploaded.copy(b.pose.matrix)
          }
        }
        batch.visible = active
      }
    },
    dispose(): void {
      for (const { batch } of pools) {
        batch.removeFromParent()
        batch.dispose()
      }
      // 原幾何、塗裝與材質由 groundTargets 或 GLB 快取持有，這裡只釋放合批副本。
      pools.length = 0
      poses.clear()
      sources.length = 0
    },
  }
}
