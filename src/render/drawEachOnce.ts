import {
  Box3, Matrix4, PerspectiveCamera, Sphere, Vector3,
  type BufferGeometry, type InstancedBufferGeometry, type InterleavedBufferAttribute, type InstancedMesh, type Light, type Material, type Mesh,
  type Object3D, type Scene, type WebGLRenderer, type WebGLRenderTarget,
} from 'three'

/** 只給這裡用的圖層：一次只有一個物件與場上的燈在上面 */
const LAYER = 30
/** 小畫面的邊長，px。要的是每種東西真的畫出像素，不是畫質 */
const SIZE = 64
/** 連續畫多久就讓瀏覽器更新一次畫面，ms */
const SLICE_MS = 40

const IDENTITY = /* @__PURE__ */ new Matrix4()
const FROM = /* @__PURE__ */ new Vector3(0.5, 0.65, 0.6).normalize()
const SPHERE = /* @__PURE__ */ new Sphere()
const BOX = /* @__PURE__ */ new Box3()

type Drawable = Mesh & { isPoints?: true; isLine?: true; isSprite?: true; isInstancedMesh?: true; isBatchedMesh?: true }

/** 物件用到的材質，陣列攤平 */
function materialsOf(o: Drawable): Material[] {
  return Array.isArray(o.material) ? o.material : [o.material]
}

/**
 * 每種材質挑一個物件。同一份材質在實例化與一般網格上是兩支程式，分開算；
 * 沒看得見的（遠近換級、數量是 0 的池）一樣挑進來。圖層全關的不挑：那是併批之後只留來算位置的網格。
 */
export function onePerMaterial(scene: Object3D): Object3D[] {
  const seen = new Set<string>()
  const out: Object3D[] = []
  scene.traverse((o) => {
    const d = o as Drawable
    if (!(d.isMesh || d.isPoints || d.isLine || d.isSprite) || d.geometry === undefined || o.layers.mask === 0) return
    const kind = `${d.isInstancedMesh ? `i${(o as InstancedMesh).instanceColor === null ? '' : 'c'}` : ''}${d.isBatchedMesh ? 'b' : ''}`
    let fresh = false
    for (const m of materialsOf(d)) {
      const key = `${m.uuid}:${kind}`
      if (!seen.has(key)) { seen.add(key); fresh = true }
    }
    if (fresh) out.push(o)
  })
  return out
}

/** 鏡頭擺到看得到整個物件的地方。實例化的看第 0 格（畫的時候放在原點） */
function aim(camera: PerspectiveCamera, o: Drawable): void {
  const g = o.geometry
  if (o.isBatchedMesh) SPHERE.copy((o as unknown as { boundingSphere: Sphere | null }).boundingSphere ?? new Sphere(undefined, 1))
  else if (g.boundingSphere !== null) SPHERE.copy(g.boundingSphere)
  // 不寫回幾何：有的池刻意不設包圍球
  else if (g.getAttribute('position') !== undefined) BOX.setFromBufferAttribute(g.getAttribute('position') as never).getBoundingSphere(SPHERE)
  SPHERE.applyMatrix4(o.matrixWorld)
  const r = Number.isFinite(SPHERE.radius) && SPHERE.radius > 0 ? SPHERE.radius : 1
  if (!Number.isFinite(SPHERE.center.lengthSq())) SPHERE.center.setFromMatrixPosition(o.matrixWorld)
  camera.near = r * 0.01
  camera.far = r * 10
  camera.updateProjectionMatrix()
  camera.position.copy(SPHERE.center).addScaledVector(FROM, r * 2)
  camera.lookAt(SPHERE.center)
  camera.updateMatrixWorld(true)
}

/**
 * 每一種東西各對著鏡頭畫一次，畫在一張小畫面上。
 *
 * 【為什麼要】有的顯示卡驅動要到一支程式**第一次真的畫出像素**才做完最後的準備。只編譯、或畫在
 * 鏡頭外面都不算，轉頭第一次看到那艘船的那一格就會卡住。
 *
 * 【要排在完整畫過一次之後】實例的矩陣只改第 0 格、只傳那一格；整份還沒傳過的話，其餘的會漏傳。
 *
 * 【畫的時候場景是被動過的】看得見、數量、圖層都暫時改掉，結束才還原；中間讓出去的時候不可以有人畫場景。
 *
 * @param target 場景平常畫進去的畫面，小畫面照它的格式開一張：格式不同會編成另一支程式。null = 畫布
 * @param onProgress 畫了幾成（0…1）；每隔一小段時間呼叫一次並讓瀏覽器更新畫面
 */
export async function drawEachOnce(
  renderer: WebGLRenderer, scene: Scene, target: WebGLRenderTarget | null,
  onProgress: (fraction: number) => void = () => {},
): Promise<void> {
  for (const fraction of drawing(renderer, scene, target)) {
    onProgress(fraction)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/** `drawEachOnce` 一口氣畫完的版本：呼叫端不能讓出去的時候用 */
export function drawEachOnceNow(renderer: WebGLRenderer, scene: Scene, target: WebGLRenderTarget | null): void {
  for (const _ of drawing(renderer, scene, target)) { /* 不停 */ }
}

/** 每畫一小段時間停一次，交出畫了幾成 */
function* drawing(renderer: WebGLRenderer, scene: Scene, target: WebGLRenderTarget | null): Generator<number> {
  const list = onePerMaterial(scene)
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  camera.layers.set(LAYER)
  const small = target === null ? null : target.clone()
  if (small !== null) {
    small.setSize(SIZE, SIZE)
    const xr = (target as { isXRRenderTarget?: boolean }).isXRRenderTarget
    if (xr !== undefined) (small as { isXRRenderTarget?: boolean }).isXRRenderTarget = xr
  }
  const undo: (() => void)[] = []
  const lit: Object3D[] = []
  scene.traverseVisible((o) => { if ((o as Light).isLight) lit.push(o) })
  for (const o of lit) {
    const { mask } = o.layers
    o.layers.enable(LAYER)
    undo.push(() => { o.layers.mask = mask })
  }
  for (const o of list) {
    for (let p: Object3D | null = o; p !== null; p = p.parent) {
      const q = p
      if (!q.visible) { q.visible = true; undo.push(() => { q.visible = false }) }
    }
  }
  // 地形照鏡頭剔除的那一步會改掉數量與看不看得見
  const { onBeforeRender } = scene
  scene.onBeforeRender = () => {}
  undo.push(() => { scene.onBeforeRender = onBeforeRender })
  const previous = renderer.getRenderTarget()
  try {
    scene.updateMatrixWorld(true)
    let last = performance.now()
    for (let i = 0; i < list.length; i++) {
      const o = list[i] as Drawable
      renderer.setRenderTarget(small)
      // 只是預先畫：有一種畫不成就略過，不能因此進不了場
      try { drawOne(renderer, scene, camera, o) } catch (e) { console.warn('drawEachOnce', o.name, e) }
      if (performance.now() - last > SLICE_MS) {
        renderer.setRenderTarget(previous)
        yield (i + 1) / list.length
        last = performance.now()
      }
    }
  } finally {
    for (const f of undo) f()
    renderer.setRenderTarget(previous)
    small?.dispose()
  }
}

function drawOne(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, o: Drawable): void {
  const { mask } = o.layers
  const { frustumCulled } = o
  const geometry = o.geometry as BufferGeometry & Partial<InstancedBufferGeometry>
  const { start, count: range } = geometry.drawRange
  const copies = geometry.instanceCount
  const inst = o.isInstancedMesh ? o as unknown as InstancedMesh : null
  const count = inst?.count ?? 0
  // 粒子池的矩陣與別的欄位交錯放在同一塊緩衝裡，第 0 格從 `offset` 開始
  const matrices = inst?.instanceMatrix as unknown as (InterleavedBufferAttribute & { isInterleavedBufferAttribute?: true }) | undefined
  const interleaved = matrices?.isInterleavedBufferAttribute === true
  const buffer = interleaved ? matrices!.data : inst?.instanceMatrix
  const at = interleaved ? matrices!.offset : 0
  const slot = buffer?.array.slice(at, at + 16)
  const writeSlot = (from: ArrayLike<number>): void => {
    buffer!.array.set(from, at)
    buffer!.addUpdateRange(at, 16)
    buffer!.needsUpdate = true
  }
  // 螺旋槳殘影這種是關掉材質，不是關掉物件
  const off = materialsOf(o).filter((m) => !m.visible)
  for (const m of off) m.visible = true
  o.layers.set(LAYER)
  o.frustumCulled = false
  if (range === 0) geometry.setDrawRange(0, Infinity)
  if (copies === 0) geometry.instanceCount = 1
  if (inst !== null) {
    inst.count = 1
    writeSlot(IDENTITY.elements)
  }
  try {
    aim(camera, o)
    renderer.render(scene, camera)
  } finally {
    for (const m of off) m.visible = false
    o.layers.mask = mask
    o.frustumCulled = frustumCulled
    if (range === 0) geometry.setDrawRange(start, range)
    if (copies === 0) geometry.instanceCount = copies
    if (inst !== null) {
      inst.count = count
      writeSlot(slot!)
    }
  }
}
