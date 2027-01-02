import {
  BatchedMesh, Frustum, Matrix4, Mesh, Vector3, type BufferGeometry, type MeshStandardMaterial, type Sphere,
} from 'three'

/** 一塊地的一級。同一塊的幾級由細到粗排，誤差只增不減 */
export interface TerrainLevel {
  readonly geometry: BufferGeometry
  /** 與第 0 級最多差多少，m */
  readonly error: number
  /** 三角形的邊長，m */
  readonly span: number
}

/**
 * 誤差最多佔距離的幾分之幾：視角 60°、畫面高 1080 時約 1.5 個像素。
 * 視角拉近時照放大的倍率縮緊
 */
const MAX_ERROR = 0.0016
/** 上面那個比例對應的投影倍率：1 / tan(30°) */
const REFERENCE_ZOOM = 1.732
/**
 * 三角形邊長最多是距離的幾分之幾。樹冠的明暗逐頂點算、跟著看的方向變（`fieldClipmap.ts` 的
 * `vCanopyKB`），近處的大三角形會把它內插壞 —— 平地的誤差是 0，擋不住這件事
 */
const MAX_SPAN = 0.33

/** 離 `distance` 公尺遠、投影倍率 `zoom` 時畫第幾級：合格的裡面最粗的 */
export function terrainLevel(levels: readonly TerrainLevel[], distance: number, zoom: number): number {
  const error = MAX_ERROR * distance * Math.min(1, REFERENCE_ZOOM / zoom)
  let k = 0
  while (k + 1 < levels.length && levels[k + 1]!.error <= error && levels[k + 1]!.span <= MAX_SPAN * distance) k++
  return k
}

/**
 * three 每次畫都比對 `colorTexture` 有沒有變，可是 `BatchedMesh` 上的欄位叫 `_colorsTexture`。
 * 少了這個別名，沒有逐件上色的批次永遠被當成「有變」，每一幀每一批都重算一次著色器的鍵
 */
Object.defineProperty(BatchedMesh.prototype, 'colorTexture', {
  configurable: true, get(this: { _colorsTexture: unknown }) { return this._colorsTexture },
})

const prepared = new WeakSet<MeshStandardMaterial>()

/** 固定地形的頂點已在共同座標中；保留原著色器，只略過恆為單位矩陣的批次變換。 */
function prepareMaterial(material: MeshStandardMaterial): void {
  if (prepared.has(material)) return
  prepared.add(material)
  const compile = material.onBeforeCompile
  // 【每次重問原本的鍵】材質自己的鍵可能跟著設定變
  const key = material.customProgramCacheKey.bind(material)
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer)
    shader.vertexShader = '#undef USE_BATCHING\n' + shader.vertexShader
  }
  material.customProgramCacheKey = () => key() + ':static-terrain'
  material.needsUpdate = true
}

/**
 * 接管區塊幾何，但不持有材質生命週期；空集合與單一區塊不另建合批資源。
 *
 * 一塊給一個幾何，或給由細到粗的幾級（至少兩塊時才換級；單一區塊恆畫最細的）
 */
export function createTerrainBatch(
  blocks: readonly (BufferGeometry | readonly TerrainLevel[])[], material: MeshStandardMaterial,
) {
  let mesh: Mesh | null = null
  let batch: BatchedMesh | null = null
  const tiles = blocks.map((b): readonly TerrainLevel[] =>
    'isBufferGeometry' in b ? [{ geometry: b, error: 0, span: 0 }] : b)
  if (tiles.length === 1) {
    mesh = new Mesh(tiles[0]![0]!.geometry, material)
    for (const level of tiles[0]!.slice(1)) level.geometry.dispose()
  } else if (tiles.length > 1) {
    prepareMaterial(material)
    const all = tiles.flat().map(l => l.geometry)
    batch = new BatchedMesh(tiles.length,
      all.reduce((sum, g) => sum + g.getAttribute('position').count, 0),
      all.reduce((sum, g) => sum + (g.index?.count ?? 0), 0), material)
    batch.name = 'terrain.batch'
    batch.sortObjects = false
    batch.perObjectFrustumCulled = false
    const add = (g: BufferGeometry): number => {
      const id = batch!.addGeometry(g)
      g.dispose()
      return id
    }
    const bounds: Sphere[] = []
    // 最細的一級排在緩衝的最前面，之後才是粗的
    const ids = tiles.map(levels => {
      const g = levels[0]!.geometry
      if (g.boundingSphere === null) g.computeBoundingSphere()
      bounds.push(g.boundingSphere!.clone())
      const id = add(g)
      batch!.addInstance(id)
      return [id]
    })
    tiles.forEach((levels, i) => { for (const l of levels.slice(1)) ids[i]!.push(add(l.geometry)) })
    batch.computeBoundingSphere()
    const levelled = tiles.some(levels => levels.length > 1)
    const drawn = new Uint8Array(tiles.length)
    const frustum = new Frustum(), projection = new Matrix4(), eye = new Vector3()
    const prepare = batch.onBeforeRender
    batch.onBeforeRender = function(renderer, scene, camera, geometry, mat, group) {
      // 每次繪製使用當下鏡頭；區塊不移動，可直接測試原包圍球而不讀取實例矩陣。
      if (this.frustumCulled) {
        projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld)
        frustum.setFromProjectionMatrix(projection, camera.coordinateSystem)
      }
      if (levelled) eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(projection.copy(this.matrixWorld).invert())
      const zoom = camera.projectionMatrix.elements[5]!
      for (let i = 0; i < bounds.length; i++) {
        const sphere = bounds[i]!
        const visible = !this.frustumCulled || frustum.intersectsSphere(sphere)
        if (levelled && visible) {
          const k = terrainLevel(tiles[i]!, Math.max(0, eye.distanceTo(sphere.center) - sphere.radius), zoom)
          if (k !== drawn[i]) {
            drawn[i] = k
            this.setGeometryIdAt(i, ids[i]![k]!)
            // 【先關再開】three 只在可見與否有變時重排要畫的範圍，換幾何不會通知它
            this.setVisibleAt(i, false)
          }
        }
        this.setVisibleAt(i, visible)
      }
      prepare.call(this, renderer, scene, camera, geometry, mat, group)
    }
    mesh = batch
  }
  return {
    mesh,
    /** 農地建立後換用 clipmap 材質時，保留其貼圖、uniform 與所有距離漸變。 */
    setMaterial(next: MeshStandardMaterial): void {
      if (batch !== null) prepareMaterial(next)
      if (mesh !== null) mesh.material = next
    },
    dispose(): void {
      if (batch !== null) batch.dispose()
      else mesh?.geometry.dispose()
    },
  }
}
