import {
  AdditiveBlending, BufferGeometry, CustomBlending, DynamicDrawUsage, Float32BufferAttribute, InstancedMesh, Matrix4, MaxEquation,
  MeshBasicMaterial, OneFactor, Quaternion, Vector2, Vector3,
} from 'three'
import { PROJECTILE_CAPACITY, type Projectiles } from '../world/Projectiles'
import { GLOW_GAIN, injectGlowGain } from './glowGain'

/**
 * 曳光彈的視覺長度，m。
 *
 * 240 Hz 下 .50 一步走 3.7 m，所以 14 m 大約是四個物理步的距離——短到
 * 讀得出「一條一條」，長到高速掠過時不會變成點狀閃爍。
 */
export const TRACER_LENGTH = 14

/**
 * 曳光彈頭端的半徑，m。
 *
 * 【為什麼需要一個世界單位的半徑】`LineBasicMaterial` 的 `linewidth` 在所有
 * WebGL 實作上都被忽略（ANGLE 與 OpenGL core profile 把線寬鎖在 1 個裝置
 * 像素）：長度有正確的透視縮短，粗細卻永遠是 1 px —— 3 km 外和 30 m 外
 * 一樣粗。世界單位的幾何讓透視自然成立。
 *
 * 【0.12 m 怎麼來的】1920 px 寬、65° 視野下每像素約 5.9e-4 rad。在 M2 的
 * 實戰有效射程 400 m 上，1 px 對應 0.24 m —— 取直徑 0.24 m（半徑 0.12 m），
 * 400 m 處剛好一個像素寬（與舊的線寬一致），100 m 處四個像素，1,600 m 外
 * 淡出到次像素。也就是說：**在該看得清楚的距離上維持舊的可讀性，只把
 * 「近的該更粗、遠的該更細」補回來。**
 */
export const TRACER_RADIUS = 0.12

/**
 * 一發的形狀：頭是一個三角面，三條稜往後收成一點，共四個三角形。沿 +Z、長 1、以原點為中心，
 * +Z 端是頭；長度由每個實例的 Z 縮放給，粗細不跟著被拉長。
 *
 * 【一定要封閉】材質只畫正面，少了頭端那一面，從前方看會看穿到裡面，是一個破洞。
 */
function tracerGeometry(radius: number): BufferGeometry {
  const corner = [0, 1, 2].map((i) => {
    const a = Math.PI / 2 + i * Math.PI * 2 / 3
    return [radius * Math.cos(a), radius * Math.sin(a), 0.5]
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([...corner, [0, 0, -0.5]].flat(), 3))
  geometry.setIndex([0, 1, 2, 1, 0, 3, 2, 1, 3, 0, 2, 3])
  return geometry
}

/**
 * 畫面上的最小寬度，px（繪圖緩衝的像素）。
 *
 * 【為什麼要有】1,600 m 外只剩四分之一像素，抗鋸齒把它淡成幾乎看不見；遠方的
 * 火線是戰場資訊。細於它就把截面放粗到它、不透明度同比例調淡，總亮度不變。
 *
 * 【換算成半徑要除以 1.5】截面是三角形，投影寬度在半徑的 1.5～√3 倍之間轉；
 * 取窄面也有 1 px
 */
export const TRACER_MIN_WIDTH_PX = 1
const TRACER_MIN_RADIUS_PX = TRACER_MIN_WIDTH_PX / 1.5

/**
 * 光暈開著時曳光彈推亮多少，依畫面上的粗細調（所有曳光共用同一組 uniform）。
 *
 * - `nearPx`／`nearMin`：頭端半徑超過 `nearPx` 像素時，推亮的部分照比例縮小，最少留
 *   `nearMin`。近處的曳光彈有十幾個像素寬，每個像素都推亮的話光暈粗成一條光柱
 * - `farKeep`：遠處細於最小寬度時放粗、調淡（`TRACER_MIN_WIDTH_PX`）；光暈開著時調淡
 *   改成 `淡化倍率 ^ farKeep`。照原比例調淡的話每個像素都跌到光暈門檻下，遠方火線沒有光暈
 *
 * 光暈關著時改用另一支材質（`tracerMaterial`），兩項都不作用
 */
export const TRACER_GLOW = {
  nearPx: { value: 1.5 },
  nearMin: { value: 0.5 },
  farKeep: { value: 0.5 },
}

/**
 * 頂點調整：以實例中心的深度算頭端半徑有幾個像素，不夠就把截面（本地 xy）放粗。
 * 半徑與最小像素寬都乘上 `widthScale` —— 細一號的曳光（步兵）在遠處也細一號
 */
function minWidthVertex(widthScale: number): string {
  return /* glsl */ `
  vec4 tracerCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float tracerRadiusPx = ${(TRACER_RADIUS * widthScale).toFixed(4)} * projectionMatrix[1][1] * uHalfHeight
    / max(-tracerCenter.z, 1e-3);
  float tracerGrow = max(1.0, ${(TRACER_MIN_RADIUS_PX * widthScale).toFixed(4)} / tracerRadiusPx);
  transformed.xy *= tracerGrow;
  vTracerDim = 1.0 / tracerGrow;
  vTracerGlow = clamp(uTracerNearPx / tracerRadiusPx, uTracerNearMin, 1.0);
`
}

/** 推亮的那一行（`glowGainFragment`）裡要乘上粗細係數的那一段 */
const GAIN_TERM = '( uGlowTracer - 1.0 )'

/**
 * 曳光彈的材質。不吃霧：曳光彈是自己發光的，霧會把它往霧色混，夜裡的霧是深藍色，遠方的
 * 火線因此融進夜色。
 *
 * - `glow` 為 false（光暈關著）：加法混合，疊在暗的背景上更亮；放粗幾倍就淡幾倍
 * - `glow` 為 true（光暈開著）：推亮、混合取各通道最大值。加法的話疊幾發亮度就加幾倍，
 *   彈幕從斜後方看幾乎疊在同一條視線上，光暈隨重疊發數變成一大團；取最大值後光暈只看
 *   單發的亮度。最大值混合不吃混合係數，透明度要先乘進顏色
 */
function tracerMaterial(widthScale: number, halfHeight: { value: number }, glow: boolean): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color: 0xffe28a, transparent: true, opacity: 0.9, depthWrite: false, fog: false,
    blending: glow ? CustomBlending : AdditiveBlending,
  })
  if (glow) {
    material.blendEquation = MaxEquation
    material.blendEquationAlpha = MaxEquation
    material.blendSrc = OneFactor
    material.blendDst = OneFactor
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uHalfHeight'] = halfHeight
    shader.uniforms['uTracerNearPx'] = TRACER_GLOW.nearPx
    shader.uniforms['uTracerNearMin'] = TRACER_GLOW.nearMin
    shader.uniforms['uTracerFarKeep'] = TRACER_GLOW.farKeep
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n  uniform float uHalfHeight;\n'
        + '  uniform float uTracerNearPx;\n  uniform float uTracerNearMin;\n'
        + '  varying float vTracerDim;\n  varying float vTracerGlow;')
      .replace('#include <project_vertex>', `${minWidthVertex(widthScale)}\n#include <project_vertex>`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n  uniform float uTracerFarKeep;\n'
        + '  varying float vTracerDim;\n  varying float vTracerGlow;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n'
        + (glow ? '  diffuseColor.a *= pow( vTracerDim, uTracerFarKeep );' : '  diffuseColor.a *= vTracerDim;'))
    if (!glow) return
    // 推亮接在最後；透明度乘進顏色要排在推亮之後，否則調淡的遠方曳光彈推亮的漸進讀到的是
    // 調淡後的亮度，遠方火線沒有光暈
    injectGlowGain(shader, 'tracer')
    if (!shader.fragmentShader.includes(GAIN_TERM)) throw new Error('tracers：推亮那一行的寫法變了')
    const src = shader.fragmentShader.replace(GAIN_TERM, `${GAIN_TERM} * vTracerGlow`)
    const end = src.lastIndexOf('}')
    shader.fragmentShader = `${src.slice(0, end)}  gl_FragColor.rgb *= gl_FragColor.a;\n${src.slice(end)}`
  }
  // 【倍率與模式要進快取鍵】共用一支程式的話，後建的那一份會拿到先建的著色器
  material.customProgramCacheKey = () => `tracer-${widthScale}-${glow ? 'glow' : 'add'}`
  return material
}

/**
 * 曳光讀的那幾格。`Projectiles` 滿足它；地面戰的戲（`render/groundBattle.ts`）用自己的
 * 一小池，世界看不到
 */
export type TracerSource = Pick<
  Projectiles, 'capacity' | 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'age' | 'owner'
>


/** 每次畫之前讀繪圖緩衝的尺寸。模組私有、重用（熱路徑零配置） */
const BUFFER_SIZE = new Vector2()

export interface Tracers {
  object: InstancedMesh
  update(p: TracerSource): void
  dispose(): void
}

const UNIT_Z = new Vector3(0, 0, 1)
/** 熱路徑的暫存。模組私有、每幀重用（熱路徑零配置） */
const M = new Matrix4()
const POS = new Vector3()
const DIR = new Vector3()
const SCALE = new Vector3()
const ROT = new Quaternion()
const ZERO = new Vector3(0, 0, 0)

/**
 * 曳光彈 —— **單一** `InstancedMesh`，逐幀更新每個實例的變換矩陣。
 *
 * 【為什麼不是一發一個物件】4,000 發就是 4,000 次 draw call。那不是
 * 「慢一點」，那是掉到個位數 FPS。整池共用一份幾何與一份實例矩陣緩衝、
 * 一次上傳，空槽位縮放到 0——畫不出東西，也不必另外剔除。
 *
 * 每幀每發寫 16 個 float，滿載 4,000 發是 16,000 個三角形，draw call 是 1。
 */
export function createTracers(capacity: number = PROJECTILE_CAPACITY, widthScale = 1): Tracers {
  const geometry = tracerGeometry(TRACER_RADIUS * widthScale)

  const halfHeight = { value: 540 }
  const material = tracerMaterial(widthScale, halfHeight, false)
  const glowMaterial = tracerMaterial(widthScale, halfHeight, true)

  const object = new InstancedMesh(geometry, material, capacity)
  object.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(BUFFER_SIZE)
    halfHeight.value = BUFFER_SIZE.y / 2
  }
  object.instanceMatrix.setUsage(DynamicDrawUsage)
  // 包圍球是建立時算的（全部在原點），開著視錐剔除的話相機一離開原點附近，
  // 整批曳光彈會一起消失。
  object.frustumCulled = false

  // 建立時全部收成 0，避免第一幀在原點出現一叢
  M.compose(ZERO, ROT.identity(), ZERO)
  for (let i = 0; i < capacity; i++) object.setMatrixAt(i, M)
  object.instanceMatrix.needsUpdate = true
  // 一發都還沒射就不必畫。InstancedMesh 建立時 count 等於容量，不明寫的話
  // 頂點著色器一開場就跑滿四千個實例
  object.count = 0

  /**
   * 上一幀這一格在 GPU 上是不是有東西。
   *
   * 【它在擋什麼】死格的矩陣本來就是零，每幀再寫一次零是白工。只有「上一幀
   * 有、這一幀沒有」那一刻才要寫。
   */
  const wasLive = new Uint8Array(capacity)

  return {
    object,

    update(p: TracerSource): void {
      object.material = GLOW_GAIN.tracer.value > 1 ? glowMaterial : material
      const n = Math.min(capacity, p.capacity)
      let touched = false
      let lo = capacity
      let up = -1
      let hiLive = -1
      for (let i = 0; i < n; i++) {
        const x = p.x[i]!
        const y = p.y[i]!
        const z = p.z[i]!

        const vx = p.vx[i]!
        const vy = p.vy[i]!
        const vz = p.vz[i]!
        const speed = p.owner[i] === -1 ? 0 : Math.sqrt(vx * vx + vy * vy + vz * vz)
        // 【尾巴不可以長過它實際飛過的距離】固定 14 m 的話，剛出膛的第一發
        // 就是一整條 14 m——尾端會落在槍口後方，也就是穿進自己的機身、一路
        // 拖到機尾外面去。實測看起來像機尾在噴火。
        //
        // 走過的距離是 speed × age，所以長度取 min(14, speed × age)：出膛
        // 瞬間為 0，飛了 14 m 之後才長到全長，之後維持不變。
        const length = speed > 1e-6 ? Math.min(TRACER_LENGTH, speed * p.age[i]!) : 0

        if (length <= 0) {
          // 空槽位與剛出膛的那一格：縮放到 0，畫不出東西
          if (wasLive[i] === 0) continue
          POS.set(x, y, z)
          M.compose(POS, ROT.identity(), ZERO)
          object.setMatrixAt(i, M)
          wasLive[i] = 0
          touched = true
          if (i < lo) lo = i
          if (i > up) up = i
          continue
        }

        // 由尾指向頭的單位向量 = 速度方向
        DIR.set(vx / speed, vy / speed, vz / speed)
        ROT.setFromUnitVectors(UNIT_Z, DIR)
        // 幾何以原點為中心，所以實例要擺在頭尾的中點
        const half = length * 0.5
        POS.set(x - DIR.x * half, y - DIR.y * half, z - DIR.z * half)
        SCALE.set(1, 1, length)
        M.compose(POS, ROT, SCALE)
        object.setMatrixAt(i, M)
        wasLive[i] = 1
        hiLive = i
        touched = true
        if (i < lo) lo = i
        if (i > up) up = i
      }
      // 【尾巴上的死格連歸零都不必】它們在 count 之外，頂點著色器不會碰到
      object.count = hiLive + 1
      if (touched) {
        // 單位是型別化陣列的元素，不是 byte。矩陣的 stride 是 16
        object.instanceMatrix.addUpdateRange(lo * 16, (up - lo + 1) * 16)
        object.instanceMatrix.needsUpdate = true
      }
    },

    dispose(): void {
      geometry.dispose()
      material.dispose()
      glowMaterial.dispose()
      object.dispose()
    },
  }
}
