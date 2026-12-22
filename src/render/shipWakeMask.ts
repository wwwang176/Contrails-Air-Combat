import {
  Color, Mesh, OrthographicCamera, RedFormat, Scene, Vector3, WebGLRenderTarget,
  type Texture, type Vector2, type WebGLRenderer,
} from 'three'
import { WAKE_COLOR } from './wake'

export function shipWakeUniforms() {
  return {
    uTrailColor: { value: new Color(WAKE_COLOR) },
    uShipTrail: { value: null as Texture | null },
    uShipDetail: { value: null as Texture | null },
    // xy 是世界中心 (x,z)，z 是覆蓋寬度的倒數。0 表示不取樣。
    uTrailArea: { value: new Vector3() },
    uDetailArea: { value: new Vector3() },
  }
}

export interface ShipWakeSurface {
  renderer: WebGLRenderer
  center: Vector2
  uniforms: ReturnType<typeof shipWakeUniforms>
}

const SIZE = 2048
const DETAIL = 2048
const DETAIL_CELL = 0.75

/** 只畫白沫濃度。航跡網格與材質仍由 createWakes 持有，俯視正交投影不受頂點高度影響。 */
export function createShipWakeMask(stern: Mesh, bow: Mesh, sides?: Mesh) {
  const scene = new Scene()
  const sources = [stern, bow]
  for (const source of sources) {
    const mesh = new Mesh(source.geometry, source.material)
    mesh.frustumCulled = false
    scene.add(mesh)
  }
  if (sides) {
    sides.frustumCulled = false
    scene.add(sides)
    sources.push(sides)
  }
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200)
  camera.rotation.x = -Math.PI / 2
  const clear = new Color()
  const target = (n: number) => new WebGLRenderTarget(n, n, { format: RedFormat, depthBuffer: false })
  const fleet = target(SIZE)
  let detail: WebGLRenderTarget | undefined
  let bound: ShipWakeSurface | undefined

  function release() {
    if (!bound) return
    const u = bound.uniforms
    if (u.uShipTrail.value === fleet.texture) {
      u.uShipTrail.value = u.uShipDetail.value = null
      u.uTrailArea.value.z = u.uDetailArea.value.z = 0
    }
    bound = undefined
  }

  function draw(r: WebGLRenderer, rt: WebGLRenderTarget, area: Vector3,
    x: number, z: number, cell: number) {
    // 世界格點吸附：平移時一個像素始終覆蓋同一塊水面。
    const span = rt.width * cell
    area.set(Math.round(x / cell) * cell, Math.round(z / cell) * cell, 1 / span)
    camera.position.set(area.x, 100, area.y)
    camera.zoom = 2 / span
    camera.updateProjectionMatrix()
    r.setRenderTarget(rt)
    r.clear(true, false, false)
    r.render(scene, camera)
  }

  return {
    release,
    update(surface: ShipWakeSurface) {
      if (bound !== surface) release()
      bound = surface
      const { renderer: r, center, uniforms: u } = surface
      // 範圍包括轉彎前留下的舊航跡。忽略已經收回原點的閒置槽。
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
      for (const { geometry: g } of sources) {
        const pos = g.getAttribute('position')
        const alpha = g.getAttribute('aAlpha')
        for (let i = 0; i < pos.count; i++) {
          if (alpha.getX(i) <= 0) continue
          const x = pos.getX(i), z = pos.getZ(i)
          x0 = Math.min(x0, x)
          x1 = Math.max(x1, x)
          z0 = Math.min(z0, z)
          z1 = Math.max(z1, z)
        }
      }
      if (x0 === Infinity) { release(); return }
      const cell = Math.max(0.5, 2 ** Math.ceil(Math.log2(Math.max(x1 - x0, z1 - z0) / (SIZE - 8))))
      const prev = r.getRenderTarget()
      const alpha = r.getClearAlpha()
      r.getClearColor(clear)
      const auto = r.autoClear
      try {
        r.autoClear = false
        r.setClearColor(0, 0)
        draw(r, fleet, u.uTrailArea.value, (x0 + x1) / 2, (z0 + z1) / 2, cell)
        u.uShipTrail.value = fleet.texture
        u.uDetailArea.value.z = 0
        // 分散的編隊共用全圖，鏡頭附近另補固定精度的小圖。
        const half = DETAIL * DETAIL_CELL / 2
        if (cell > DETAIL_CELL && center.x + half >= x0 && center.x - half <= x1
          && center.y + half >= z0 && center.y - half <= z1) {
          detail ??= target(DETAIL)
          draw(r, detail, u.uDetailArea.value, center.x, center.y, DETAIL_CELL)
          u.uShipDetail.value = detail.texture
        }
      } finally {
        r.setRenderTarget(prev)
        r.setClearColor(clear, alpha)
        r.autoClear = auto
      }
    },
    dispose() {
      release()
      fleet.dispose()
      detail?.dispose()
      scene.clear()
    },
  }
}
