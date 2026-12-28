import { describe, expect, it, vi } from 'vitest'
import {
  AmbientLight, BoxGeometry, Group, InstancedInterleavedBuffer, InstancedMesh, InterleavedBufferAttribute, Matrix4, Mesh, MeshBasicMaterial, Scene, Vector3,
  type Camera, type Object3D, type WebGLRenderer,
} from 'three'
import { drawEachOnce, onePerMaterial } from '../../src/render/drawEachOnce'

const box = new BoxGeometry()

/** 假的渲染器：記下每一次畫的時候哪些東西在鏡頭的圖層上、看不看得見 */
function fixture() {
  const scene = new Scene()
  const shots: { seen: Object3D[]; camera: Camera; count: number }[] = []
  const renderer = {
    getRenderTarget: () => null, setRenderTarget: () => {},
    render(s: Scene, camera: Camera) {
      const seen: Object3D[] = []
      s.traverseVisible((o) => { if (o !== s && o.layers.test(camera.layers) && !(o instanceof Group)) seen.push(o) })
      const drawn = seen.find((o) => o instanceof InstancedMesh)
      shots.push({ seen, camera: camera.clone(), count: drawn === undefined ? 0 : (drawn as InstancedMesh).count })
    },
  } as unknown as WebGLRenderer
  return { scene, shots, renderer }
}

describe('載入時每一種東西各畫一次', () => {
  it('同一份材質只挑一個；實例化的另外算', () => {
    const m = new MeshBasicMaterial()
    const scene = new Scene().add(new Mesh(box, m), new Mesh(box, m), new InstancedMesh(box, m, 2))
    expect(onePerMaterial(scene)).toHaveLength(2)
  })

  it('圖層全關的不畫；材質關著的畫的時候打開、畫完關回去', async () => {
    const { scene, renderer } = fixture()
    const source = new Mesh(box, new MeshBasicMaterial())
    source.layers.disableAll()
    const blur = new Mesh(box, new MeshBasicMaterial({ visible: false }))
    scene.add(source, blur)
    expect(onePerMaterial(scene)).toEqual([blur])
    let on = false
    renderer.render = () => { on = blur.material.visible }
    await drawEachOnce(renderer, scene, null)
    expect([on, blur.material.visible]).toEqual([true, false])
  })

  it('一次一個、連燈一起，隱藏的與數量是 0 的也畫，而且在鏡頭正前方', async () => {
    const { scene, shots, renderer } = fixture()
    const light = new AmbientLight()
    const hidden = new Group()
    hidden.visible = false
    const far = new Mesh(box, new MeshBasicMaterial())
    far.position.set(0, 0, 5000)
    hidden.add(far)
    const pool = new InstancedMesh(box, new MeshBasicMaterial(), 4)
    pool.count = 0
    scene.add(light, hidden, pool)
    await drawEachOnce(renderer, scene, null)
    expect(shots.map((s) => s.seen)).toEqual([[light, far], [light, pool]])
    expect(shots[1]!.count).toBe(1)
    const at = new Vector3(0, 0, 5000).project(shots[0]!.camera)
    expect(Math.hypot(at.x, at.y)).toBeLessThan(1e-3)
    expect(Math.abs(at.z)).toBeLessThan(1)
  })

  it('矩陣與別的欄位交錯放的池：只動第 0 格的矩陣，畫完還原', async () => {
    const { scene, renderer } = fixture()
    const pool = new InstancedMesh(box, new MeshBasicMaterial(), 2)
    const data = new InstancedInterleavedBuffer(Float32Array.from({ length: 40 }, (_, i) => i), 20)
    pool.instanceMatrix = new InterleavedBufferAttribute(data, 16, 2) as never
    scene.add(pool)
    let during: number[] = []
    renderer.render = () => { during = Array.from(data.array.slice(0, 20)) }
    await drawEachOnce(renderer, scene, null)
    expect(during).toEqual([0, 1, ...new Matrix4().elements, 18, 19])
    expect(Array.from(data.array)).toEqual(Array.from({ length: 40 }, (_, i) => i))
  })

  it('結束後全部還原；有一種畫不成只略過，不擋進場', async () => {
    const { scene, renderer } = fixture()
    const hook = scene.onBeforeRender = () => {}
    const light = new AmbientLight()
    const mesh = new Mesh(box, new MeshBasicMaterial())
    mesh.visible = false
    const pool = new InstancedMesh(box, new MeshBasicMaterial(), 2)
    pool.setMatrixAt(0, new Matrix4().makeTranslation(1, 2, 3))
    pool.count = 0
    scene.add(light, mesh, pool)
    const check = (): void => {
      expect([mesh.visible, pool.count, light.layers.mask, mesh.layers.mask, mesh.frustumCulled]).toEqual([false, 0, 1, 1, true])
      expect(Array.from(pool.instanceMatrix.array.slice(12, 15))).toEqual([1, 2, 3])
      expect(scene.onBeforeRender).toBe(hook)
    }
    await drawEachOnce(renderer, scene, null)
    check()
    renderer.render = () => { throw new Error('x') }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await drawEachOnce(renderer, scene, null)
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
    check()
  })
})
