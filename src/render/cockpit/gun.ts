import { Group, Matrix4, Mesh, Vector3, type BufferGeometry, type MeshStandardMaterial, type Object3D } from 'three'
import { assemblePit, pitKindOf, type Piece } from './pitGeometry'
import { PIT_ORDER } from './glass'

/**
 * # 座艙裡看得到的活動機槍
 *
 * 模型裡 `MG15` 的原點是球座的球心、槍管朝 −Z、上方 +Y；`Mount_<代號>` 是固定的槍座，機體座標。
 * 材質名 `GUN_Faces` 開頭的貼貼圖，其餘是單色。
 */
export interface PitGun {
  /** 掛在座艙的根底下 */
  readonly parts: readonly Object3D[]
  /** 照砲塔的指向轉，機體座標單位向量 */
  aim(dir: Vector3): void
}

/** 槍與槍座常被手碰、又裝在外面：痕跡比一般內裝重 */
const TOUCH = 0.6

export function createPitGun(
  scene: Object3D, id: string, plain: MeshStandardMaterial, faced: MeshStandardMaterial,
  keep: (g: BufferGeometry) => BufferGeometry,
): PitGun {
  scene.updateMatrixWorld(true)
  const mount = scene.getObjectByName(`Mount_${id}`), source = scene.getObjectByName('MG15')
  if (mount === undefined || source === undefined) throw new Error(`座艙 ${id} 沒有活動機槍的節點`)
  /** 節點的幾何併成兩塊，座標相對節點的原點 */
  const build = (node: Object3D): Group => {
    const inverse = node.matrixWorld.clone().invert()
    const lists: Record<'plain' | 'faces', Piece[]> = { plain: [], faces: [] }
    node.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const m = mesh.material as MeshStandardMaterial
      const local = inverse.clone().multiply(mesh.matrixWorld)
      lists[m.name.startsWith('GUN_Faces') ? 'faces' : 'plain'].push({
        geo: mesh.geometry, local, rest: new Matrix4().makeTranslation(mount.position).multiply(local),
        color: m.color, kind: pitKindOf(m.name), roughness: m.roughness, metalness: m.metalness, touch: TOUCH,
      })
    })
    const group = new Group()
    group.position.copy(mount.position)
    for (const [list, material] of [[lists.plain, plain], [lists.faces, faced]] as const) {
      if (list.length === 0) continue
      const m = new Mesh(keep(assemblePit(list)), material)
      m.castShadow = m.receiveShadow = true
      m.renderOrder = PIT_ORDER.interior
      group.add(m)
    }
    return group
  }
  const gun = build(source)
  const pose = new Matrix4(), origin = new Vector3(), up = new Vector3(0, 1, 0)
  return {
    parts: [gun, build(mount)],
    aim(dir) { gun.quaternion.setFromRotationMatrix(pose.lookAt(origin, dir, up)) },
  }
}
