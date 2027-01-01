import {
  Color, InstancedMesh, Mesh, OrthographicCamera, PlaneGeometry, Scene,
  type Material, type WebGLRenderer, type WebGLRenderTarget,
} from 'three'

/** 同一份材質編成不同程式的幾種畫法 */
export type Variant = 'plain' | 'instanced' | 'instancedColor'

/** 每種畫法一個蓋滿畫面的方塊 */
export function variantMeshes(material: Material, variants: readonly Variant[]): Mesh[] {
  return variants.map((v) => {
    const geometry = new PlaneGeometry(2, 2)
    const mesh = v === 'plain' ? new Mesh(geometry, material) : new InstancedMesh(geometry, material, 1)
    if (v === 'instancedColor') (mesh as InstancedMesh).setColorAt(0, new Color(1, 1, 1))
    mesh.position.z = -0.5
    mesh.frustumCulled = false
    return mesh
  })
}

/**
 * 把材質的每種畫法各畫一次到 `target`。拿一份材質蓋掉全場去畫的那幾趟（`overrideMaterial`），要等到
 * 第一次遇到某種物件才會編那一支程式，那一幀會卡一、兩百毫秒；`drawEachOnce` 走的是物件自己的
 * 材質，碰不到它們。在載入畫面後面呼叫。`target` 的內容會被蓋掉
 */
export function drawVariants(
  renderer: WebGLRenderer, material: Material, target: WebGLRenderTarget, variants: readonly Variant[],
): void {
  const scene = new Scene(), meshes = variantMeshes(material, variants), before = renderer.getRenderTarget()
  scene.add(...meshes)
  renderer.setRenderTarget(target)
  renderer.render(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1))
  renderer.setRenderTarget(before)
  for (const m of meshes) {
    m.geometry.dispose()
    if (m instanceof InstancedMesh) m.dispose()
  }
}
