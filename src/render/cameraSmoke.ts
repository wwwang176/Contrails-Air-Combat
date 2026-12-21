import {
  Matrix3, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector3,
  type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three'
import { cameraSmokeEnabled, cameraSmokeResponse } from './cameraSmokeField'
import { createCameraSmokeMask } from './cameraSmokeMask'
import { createCameraSmokeProjection } from './cameraSmokeProjection'

/** 遮罩最濃處低於這個值就不畫 */
const SMOKE_THRESHOLD = 0.00001

/** 掛進主場景時的 `renderOrder`：大於場上所有物件 */
const ATTACHED_RENDER_ORDER = 2000

/** 空間煙霧與鏡頭內霧分開合成；原煙片與遮罩共用逐顆交接程度。 */
export function createCameraSmoke(texture: Texture) {
  const mask = createCameraSmokeMask(texture)
  const projected = createCameraSmokeProjection()
  const previous = new Vector3(), eye = new Vector3()
  let initialized = false, time = 0
  const uniforms = {
    smokeMap: { value: texture },
    eye: { value: new Vector3() }, viewRotation: { value: new Matrix3() },
    aspect: { value: 1 }, tanHalfFov: { value: 1 }, time: { value: 0 },
    near: { value: 0.1 }, volumeColor: { value: mask.volumeColor }, volumeDensity: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, depthTest: true,
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, -1.0, 1.0); }
    `,
    fragmentShader: `
      #include <common>
      uniform sampler2D smokeMap;
      uniform vec3 eye;
      uniform mat3 viewRotation;
      uniform float aspect;
      uniform float tanHalfFov;
      uniform float time;
      uniform float near;
      uniform vec3 volumeColor;
      uniform float volumeDensity;
      varying vec2 vUv;
      vec2 smokeUv(vec2 p) { return 0.2 + 0.6 * abs(fract(p * 0.5) * 2.0 - 1.0); }
      void main() {
        vec2 screen = vUv * 2.0 - 1.0;
        vec3 ray = viewRotation * normalize(vec3(screen.x * aspect * tanHalfFov, screen.y * tanHalfFov, -1.0));
        // 素材細節固定在世界空間；平移、轉向與穿煙速度自然影響流動。
        vec3 p = (eye + ray * min(near, 20.0)) / 24.0;
        p += vec3(time * 0.025, time * 0.013, time * 0.018);
        float grain = texture2D(smokeMap, smokeUv(p.xz)).g * 0.6
                    + texture2D(smokeMap, smokeUv(p.xy * 1.37 + 0.31)).g * 0.4;
        float alpha = 1.0 - exp(-volumeDensity * (0.95 + grain * 0.1));
        gl_FragColor = vec4(volumeColor / max(volumeDensity, 0.00001) * (0.97 + grain * 0.06), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const geometry = new PlaneGeometry(2, 2)
  const scene = new Scene()
  scene.name = 'cameraSmoke'
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const volume = new Mesh(geometry, material)
  volume.name = 'cameraSmoke.volume'
  volume.frustumCulled = false
  volume.renderOrder = 1
  volume.visible = false
  scene.add(projected.object, volume)
  /** 畫面效果開著時掛進的主場景（`attach`）；null 表示自己畫第二趟 */
  let host: Scene | null = null
  return {
    stats: mask.stats,
    /**
     * 畫面效果開著時把兩個物件掛進主場景，與場景同一次 `render()` 畫完。
     *
     * 【不能第二趟疊上去】半浮點畫面多重取樣時，three 每畫完一趟就 resolve 並 invalidate
     * 多重取樣的顏色附件，第二趟底下的場景是未定義的。
     *
     * 【排在最後】`renderOrder` 大於場上所有物件（最大的是天空、雲深度、探照燈光幕的 1000），
     * 與第二趟疊上去的順序相同。兩支著色器直接寫 `gl_Position`，用哪一台相機畫都一樣。
     *
     * 【沒煙時自己藏】遮罩最濃處低於門檻時，投影煙沒有格子、體積煙濃度也低於門檻，
     * `update` 會把兩個都設成看不見，與第二趟的門檻同義。
     */
    attach(world: Scene): void {
      host = world
      projected.object.renderOrder = ATTACHED_RENDER_ORDER
      volume.renderOrder = ATTACHED_RENDER_ORDER + 1
      world.add(projected.object, volume)
    },
    /** 暖機：編譯兩支煙的著色器。掛進主場景時由主場景的編譯涵蓋 */
    compile(renderer: WebGLRenderer): Promise<unknown> {
      return host === null ? renderer.compileAsync(scene, camera) : Promise.resolve()
    },
    update(world: Scene, view: PerspectiveCamera, frameSeconds: number, worldSeconds: number): void {
      view.updateWorldMatrix(true, false)
      view.getWorldPosition(eye)
      cameraSmokeEnabled.value = 1
      const distance = initialized ? previous.distanceTo(eye) : 0
      const speed = distance / Math.max(frameSeconds, 0.0001)
      const blend = !initialized || distance > 100 ? 1 : cameraSmokeResponse(frameSeconds, speed)
      mask.update(world, view, blend)
      projected.update(mask, view.near, view.far)
      uniforms.volumeDensity.value = mask.volumeDensity
      volume.visible = mask.volumeDensity > 0.00001
      previous.copy(eye); initialized = true
      uniforms.eye.value.copy(eye)
      uniforms.viewRotation.value.setFromMatrix4(view.matrixWorld)
      uniforms.aspect.value = view.aspect
      uniforms.tanHalfFov.value = Math.tan(view.fov * Math.PI / 360) / view.zoom
      uniforms.near.value = view.near
      time += worldSeconds; uniforms.time.value = time
    },
    /** 第二趟疊在畫布上。掛進主場景時不做事 */
    render(renderer: WebGLRenderer): void {
      if (host !== null || mask.stats.maxDensity < SMOKE_THRESHOLD) return
      const autoClear = renderer.autoClear, autoReset = renderer.info.autoReset
      renderer.autoClear = false; renderer.info.autoReset = false
      try {
        // 混合投影格合成一個 Mesh；體積霧放在其後，整個遮罩最多兩次 draw。
        renderer.render(scene, camera)
      } finally {
        renderer.autoClear = autoClear; renderer.info.autoReset = autoReset
      }
    },
    reset(): void {
      cameraSmokeEnabled.value = 0
      mask.reset(); projected.reset(); volume.visible = false; initialized = false; time = 0
    },
    dispose(): void { mask.dispose(); projected.dispose(); geometry.dispose(); material.dispose() },
  }
}
