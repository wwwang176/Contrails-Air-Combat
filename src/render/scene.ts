import {
  Color,
  PerspectiveCamera,
  PCFSoftShadowMap,
  Scene,
  WebGLRenderer,
  type Camera,
  type FogExp2,
  type Mesh,
  type Object3D,
} from 'three'
import { installHdrChunks } from './hdrChunks'
import { createHdrFrame, hdrSupported, type HdrFrame, type SceneOverlay } from './hdrFrame'
import { syncGlowGains } from './glowGain'
import { CLOUD_LDR_UNIFORM } from './clouds'
import { createEnvironment, enableReflection } from './environment'
import { applyLightPalette, createLights, type Lights } from './lighting'
import { applySkyPalette, createSky } from './sky'
import { createFog } from './fog'
import { setOceanRenderer } from './ocean'
import { installLightSkip } from './lightSkip'
import { DEFAULT_QUALITY, pixelRatioFor, readAntialias, readPostFx } from './quality'
import { DAY_PALETTES, paletteSkyColorAt, type DayPalette, type TimeOfDay } from './timeOfDay'

/** 近平面，m。**沒有動過** —— 深度精度幾乎全由它決定。 */
export const CAMERA_NEAR = 1

/**
 * 遠平面，m。
 *
 * 【它只有一個約束】必須大於遠海的**半對角線**（`FAR_SEA_SIZE / 2 × √2`
 * = 4,243 km），否則遠海的四個角會被裁掉，而被裁掉的邊緣就是一條硬邊。
 * **`ocean.ts` 的 `FAR_SEA_SIZE` 一改，這個值要跟著改。**
 *
 * 【深度精度的代價幾乎是零】解析度是 `Δz ≈ z²·(f−n)/(n·f·2^bits)`，而
 * `f ≫ n` 時 `(f−n)/(n·f) → 1/n`。**近平面沒有動**，所以近場精度不變。
 * 這次只把那個因子從 0.99999875 變成 0.9999998。
 *
 * 【但那個計算假設 24-bit 深度緩衝，而 WebGL 只保證 16 bit】24-bit 下
 * 100 m 處是 0.6 mm、12,000 m 處是 8.58 m；16-bit 下是 0.15 m 與 2.2 km。
 * **位元數才是主導，遠平面不是** —— `f ≫ n` 之後精度幾乎只由近平面決定。
 * 實際位元數由 `battlefield-visuals.e2e.ts` 讀
 * `gl.getParameter(gl.DEPTH_BITS)` 記錄。
 *
 * 【遠海與細浪面只相距 3 m】高空俯視時兩者的深度分不出前後 —— 既有的限制，
 * 處置見 `ocean.ts` 的 `farMesh.renderOrder`。那個 `renderOrder` 只固定
 * 平手的倒向，不會增加深度精度。
 */
export const CAMERA_FAR = 5_000_000

/**
 * 垂直視角，度。
 *
 * 【為什麼是具名常數而不是建構子裡的 65】任何「這個東西在 N 公里外佔螢幕
 * 多少」的推導都要用到它 —— 撤離圓環的半徑就是這樣定的（任務框架 spec
 * §6.4）。留在建構子裡的話那些推導會各自抄一份 65，而抄本不會跟著改。
 */
export const CAMERA_FOV_DEG = 65

export interface SceneContext {
  renderer: WebGLRenderer
  scene: Scene
  camera: PerspectiveCamera
  /** 天空球。展示頁與 `__gfx` 的消融都要摸得到它。 */
  sky: Mesh
  lights: Lights
  /**
   * 換時段。**天空、霧、三盞燈一次到齊。**
   *
   * 【海不在這裡面】`Ocean` 是呼叫端自己建的（有的關卡沒有海），所以海那一半
   * 走 `Ocean.setPalette`。兩邊都要換的話用 `timeOfDay.ts` 的
   * `applyTimeOfDay`，那一支不會漏。
   */
  setPalette(p: DayPalette): void
  resize(): void
  /**
   * 換繪圖解析度的檔位（`render/quality.ts` 的 `pixelRatio`）。
   *
   * 【只動 3D 那張畫布】HUD 是另一張 2D 畫布，尺寸吃 `devicePixelRatio`，
   * 所以降檔位時儀表與文字仍然是原生清晰度。
   */
  setQuality(pixelRatio: number): void
  /**
   * 畫一幀到畫布。畫面效果關著時就是 `renderer.render(scene, camera)`；開著時畫進半浮點
   * 畫面再跑輸出趟。**畫到畫布一律走這裡** —— 直接呼叫 `renderer.render` 的那一處在開著時
   * 會跳過色調曲線，而且霧色是編碼過的值、整張畫面偏亮。
   *
   * `overlay` 疊在世界上面再畫一趟（座艙），不糊動態模糊
   */
  draw(scene: Object3D, camera: Camera, overlay?: SceneOverlay | null): void
  /** 畫面效果的畫面；關著（或裝置不支援）時是 null */
  readonly hdr: HdrFrame | null
}

export interface SceneOptions {
  /**
   * 畫面效果（`render/hdrFrame.ts`）。預設關。
   *
   * 【由呼叫端給，不在這裡讀設定】工具頁也建場景，而它們直接呼叫 `renderer.render` 畫到
   * 畫布；開著的話 chunk 會裝上卻沒有輸出趟，霧色被編碼兩次。只有遊戲本體傳
   * `effectsRequested(location.search)`。
   */
  effects?: boolean
}

/** 給 `setPalette` 用的暫存。模組私有，禁止跨模組共用。 */
const FOG_SCRATCH = /* @__PURE__ */ new Color()

/**
 * @param timeOfDay 開局的時段。**預設正午** —— 那一組與時段功能上線前逐位元
 *   相同，所以沒有指定時段的關卡與所有既有基準線都不受影響。
 */
export function createScene(
  canvas: HTMLCanvasElement,
  timeOfDay: TimeOfDay = 'noon',
  options: SceneOptions = {},
): SceneContext {
  // 【沒亮的點光源不算】改的是 three 的 chunk，必須在第一次編譯之前
  installLightSkip()
  // 【畫面效果只能在這裡決定】chunk 要在第一次編譯前改寫；開著時抗鋸齒改由半浮點畫面
  // 自己做，畫布本身不帶
  const effects = (options.effects ?? false) && hdrSupported()
  if (effects) installHdrChunks()
  // 【沒有畫面效果時多重取樣只能在這裡決定】它是建立 context 的參數，事後換不了 ——
  // 設定改了之後要重新載入才生效，見 `render/quality.ts` 的 `antialiasNeedsReload`
  const aa = readAntialias()
  const renderer = new WebGLRenderer({ canvas, antialias: !effects && aa === 'msaa' })
  const fx = readPostFx()
  const hdr = effects
    ? createHdrFrame(renderer, { aa, bloom: fx.bloom, motionBlur: fx.motionBlur })
    : null
  // 增益是模組層級的共用 uniform：沒開畫面效果時也寫一次 1
  syncGlowGains(hdr !== null && hdr.options.bloom)
  CLOUD_LDR_UNIFORM.value = hdr === null ? 1 : 0
  // 環境反射只在畫面效果開著時有：關著時材質沒有環境圖
  const environment = effects ? createEnvironment(renderer) : null
  enableReflection(fx.reflection)
  // 【要排在建地形之前】海面的逐面量表需要一個 renderer 才畫得出來，而
  // 沒登記時近海會退回逐片段自己算（畫面相同，只是比較慢）
  setOceanRenderer(renderer)
  let quality = DEFAULT_QUALITY
  // 【世界沒有影子】只有座艙那一趟自己開（`cockpit/pit.ts`）。種類先定好：它是每個材質的程式
  // 參數，中途改會讓全部重編
  renderer.shadowMap.enabled = false
  renderer.shadowMap.type = PCFSoftShadowMap

  const scene = new Scene()
  const sky = createSky()
  scene.add(sky)
  // 【霧掛在 scene 上，逐材質生效】three 的 `material.fog` 預設為 true，
  // 所以飛機、參照物、殘骸、曳光彈、粒子都吃霧。天空球是 `ShaderMaterial`
  // （`fog` 預設 false）不吃 —— 正確，天空本來就是無限遠。海面也吃
  // （`ocean.ts`），遠海往天空色化。HUD 是另一張 2D canvas，與這裡無關。
  scene.fog = createFog()

  // 【燈的定義在 `lighting.ts`】遠處的植被走 gl.POINTS，亮度是烘進頂點色的，
  // 而那個係數要拿真正的光照去校 —— 兩處各配一組燈的話係數會是錯的
  const lights = createLights()
  // 【燈在每一個圖層都亮】three 只收 `light.layers.test(camera.layers)` 的燈。
  // 低解析度煙那一趟只開第 1 層，燈若只在第 0 層，兩趟的燈數就不同 ——
  // `lights.state.version` 每幀變，每個吃光照的材質每幀重算一次 shader program
  for (const l of lights.all) {
    l.layers.enableAll()
    scene.add(l)
  }

  const camera = new PerspectiveCamera(CAMERA_FOV_DEG, 1, CAMERA_NEAR, CAMERA_FAR)

  const resize = () => {
    const w = window.innerWidth
    const h = window.innerHeight
    // 【每次都重算 pixel ratio】視窗拖到另一個 dpr 的螢幕時也會觸發 resize；
    // 檔位的上限是螢幕的 dpr，沿用舊的值會在新螢幕上畫錯像素數
    renderer.setPixelRatio(pixelRatioFor(quality, window.devicePixelRatio))
    // 第三個參數是 updateStyle。關掉的話 three 只設 canvas.width/height（＝
    // 緩衝區像素數），不設 CSS 尺寸——canvas 於是拿緩衝區像素數當 CSS 像素
    // 去排版。dpr=2 的螢幕上版面就變成視窗的兩倍大，只看得到左上四分之一，
    // 畫面中心跑到右下角。dpr=1 完全正常，所以很容易漏掉。
    renderer.setSize(w, h)
    // 半浮點畫面跟著繪圖緩衝的像素數（含 pixel ratio）
    hdr?.setSize(canvas.width, canvas.height)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)

  /**
   * 【霧色跟著天空走】它就是**地平線上**的天空色（見 `fog.ts` 的
   * `FOG_COLOR`）。少了這一行，換到黃昏時遠處的飛機仍然往中午的淺藍化開。
   */
  const setPalette = (p: DayPalette): void => {
    applySkyPalette(sky, p)
    applyLightPalette(lights, p)
    const fog = scene.fog as FogExp2
    paletteSkyColorAt(0, p, FOG_SCRATCH)
    fog.color.copy(FOG_SCRATCH)
    fog.density = p.fogDensity
    environment?.update(p)
  }

  // 【一律走同一條路徑】正午那一組的每個欄位都直接引用模組層的常數，所以
  // 這一行對 `'noon'` 是恆等 —— 「建立時設一次」與「事後換」因此不會分家
  setPalette(DAY_PALETTES[timeOfDay])

  /**
   * 【走 resize】pixel ratio 在那裡套用，而真正換緩衝區尺寸的是它裡面的
   * `setSize` —— 只設比例的話，檔位換了畫面卻還是舊的像素數。
   */
  const setQuality = (pixelRatio: number): void => {
    quality = pixelRatio
    resize()
  }

  const draw = hdr === null
    ? (s: Object3D, c: Camera, overlay: SceneOverlay | null = null): void => { renderer.render(s, c); overlay?.(null, null) }
    : (s: Object3D, c: Camera, overlay: SceneOverlay | null = null): void => { hdr.draw(s, c, overlay) }

  return { renderer, scene, camera, sky, lights, setPalette, resize, setQuality, draw, hdr }
}
