import {
  AdditiveBlending, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh,
  Matrix4, MeshBasicMaterial, PlaneGeometry, Quaternion, Texture, Vector3,
  type Blending,
} from 'three'
import { hash01 } from '../core/hash'
import { applyFireFog } from './fireFog'
import { injectGlowGain, type GlowKind } from './glowGain'
import { injectBillboard, injectCameraSmoke } from './particleShader'
import { cameraSmokeEnabled, registerCameraSmoke, unregisterCameraSmoke, type CameraSmokeSource } from './cameraSmokeField'
import { SMOKE_WIND } from './wind'
import type { Anchors } from './anchors'

export { injectBillboard } from './particleShader'

export interface ParticleConfig {
  capacity: number
  /** `AdditiveBlending`（火球）或 `NormalBlending`（黑煙、噴濺） */
  blending: Blending
  /** 壽命，s */
  life: number
  /** 出生時的**直徑**，m。著色器把四邊形裁成內接圓，所以縮放值就是直徑 */
  sizeFrom: number
  /** 死亡時的直徑，m */
  sizeTo: number
  /** 加速度，m/s²。負值下墜、正值上浮 */
  gravity: number
  /** 指數阻尼，s⁻¹。終端速度是 `gravity / drag` */
  drag: number
  /** 淡出曲線的起始不透明度，線性淡到 0；有淡入時再乘上淡入比例。 */
  alphaFrom: number
  /** 出生後由透明平滑淡入的秒數；省略或 0 維持立即出現。 */
  fadeIn?: number
  /**
   * 壽命的隨機幅度，比例。0.25 就是 0.75×~1.25×。省略等於不抖動。
   *
   * 【為什麼要有它】同一批煙用同一個壽命的話，整批會**同時**淡到不見 ——
   * 煙帶的尾端讀起來是一條被切齊的線而不是散開。抖動壽命讓每一團各自散掉。
   */
  lifeJitter?: number
  /**
   * 逐顆的亮度抖動，比例。0.45 就是 0.55×~1.45×。省略等於整批同色。
   *
   * 【誰需要它】煙與塵 —— 見 `particleShade`。曳光、火花、水花不需要：
   * 它們是點狀的，重疊本來就少。
   */
  shadeJitter?: number
  /**
   * 高度明暗：從出生點往上多少公尺算「頂」。0 或省略 = 關。
   * `shadeJitter` 是無方向的深度線索，這一層給方向。見 `particleRiseShade`。
   */
  riseSpan?: number
  /** 底與頂的亮度落差，比例。0.5 = 底 0.5×、頂 1×。`riseSpan` 為 0 時無意義 */
  riseRange?: number
  /**
   * 顏色曲線。`t` 是年齡佔壽命的比例（0..1）。
   *
   * 【為什麼是回呼而不是兩個顏色常數】火球要走白 → 橘 → 暗紅三段，兩點
   * 線性內插到中段會變成脫色的土黃。煙與噴濺則是常數色 —— 一個回呼同時
   * 容得下這兩種需求，而且各自的曲線在各自的模組裡被測試。
   *
   * @param slot 池格索引。**要逐顆不同的顏色時用它當種子** —— 與
   *             `particleLife`、`particleShade` 同一條紀律：純函數才測得
   *             起來，重播也才可重現。多數配方用不到它。
   */
  color(t: number, out: Color, slot: number): void
  /**
   * 可選的**不透明度貼圖**。灰階圖，讀 `.g` 通道。
   *
   * 【為什麼是 alphaMap 而不是 map】那張圖是黑底白煙的灰階，當成顏色用會
   * 把煙塗成白的；它描述的是「這個像素有多少煙」，那就是 alpha。顏色仍然
   * 由 `color` 回呼給。
   *
   * 【給了它就等於關掉軟邊圓形】見 `injectBillboard` 的 `soft`。
   */
  alphaMap?: Texture | undefined
  /**
   * 順風飄（`render/wind.ts` 的 `SMOKE_WIND`）。煙與塵開；火、火花、水花不開。
   * 吹的是位置（隨空氣平移），與粒子自己的上升、擴散速度無關 —— 阻尼為 0 的池子也吹得動
   */
  wind?: boolean
  /**
   * 吃霧的比例（`render/fireFog.ts`）。**省略 = three 的霧**，煙、塵、水霧都是。
   * 火的那幾池給 `FIRE_FOG`：自己發光的東西，遠處不該跟煙一樣被霧吃掉
   */
  fog?: number
  /** 煙／蒸汽／揚塵進入鏡頭時交接給煙內遮罩；火焰、水花與碎土不啟用。 */
  cameraSmoke?: boolean
  /** 自己發光的池子：光暈開著時乘哪一類的發光增益（`render/glowGain.ts`）。省略 = 不乘 */
  glow?: GlowKind
}

export interface Particles {
  object: InstancedMesh
  /** 目前還活著幾顆。測試與 telemetry 用 */
  readonly live: number
  /**
   * 發射一顆。熱路徑：不配置。
   *
   * @param sizeScale 這一顆的尺寸倍率。同一個池子要出兩種大小時用它 ——
   *                  例如 0.4 m 的碎片冒的煙不該跟整架殘骸冒的一樣大
   * @param anchor    吸附在哪一個錨點上（見 `anchors.ts`）。**給了它，
   *                  `x/y/z` 與 `vx/vy/vz` 就是那個錨點的區域座標**，每一幀
   *                  由它當下的變換組回世界。省略（或 −1）即自由飛。
   * @param lifeScale 單顆壽命倍率；不影響同池其他粒子，也不改變移動速度。
   */
  emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number, sizeScale?: number, anchor?: number, lifeScale?: number,
  ): void
  /**
   * 積分一幀並寫入實例矩陣。**在渲染幀率呼叫，不在物理步。**
   *
   * @param anchors 有吸附的粒子時必須給。省略時那些粒子當場收掉 ——
   *                掛在一個查不到的錨點上，位置無從得知
   */
  step(dt: number, anchors?: Anchors): void
  /**
   * 全部歸零。**換一場戰鬥時呼叫** —— 上一場的煙不該飄在新的一場裡。
   *
   * 【為什麼不是 dispose 再建一個】那會重新配置 GPU 緩衝、還要把新的
   * `object` 重新加進場景 —— 一條只在換場時才走、因此永遠測不夠的路徑。
   */
  reset(): void
  dispose(): void
}

/**
 * 這一格這一次的壽命，s。
 *
 * 【為什麼用格子索引當種子而不是 `Math.random`】與這個專案其他所有隨機
 * 一樣：純函數才測得起來，而且重播可重現（見 `core/hash.ts` 的 `hash01`）。
 * 同一格重用後會拿到同一個倍率；相鄰的格子拿到的是雜湊值、彼此無關，
 * 同一批發射出去的煙壽命各異，
 * 那正是要的效果。
 */
export function particleLife(life: number, jitter: number, slot: number): number {
  if (jitter <= 0) return life
  return life * (1 + (hash01(slot) * 2 - 1) * jitter)
}

/** 年齡 → 直徑。線性膨脹；壽命之外是 0。 */
export function particleSize(age: number, life: number, from: number, to: number): number {
  if (age < 0 || age >= life) return 0
  return from + (to - from) * (age / life)
}

/**
 * 這一格的**亮度倍率**，`[1 − jitter, 1]`。
 *
 * 【只往暗走】煙不會比它的基色更亮，只會被自己遮住而變暗 —— 於是基色就是
 * 「最亮的那一顆」，整團的深淺由它一個值決定。以 1 為中心的話，這一層與
 * 高度那一層相乘之後最亮會到基色的兩倍，整團被拉成灰的。
 *
 * 【一批煙同色就是一塊平剪影】前後兩顆長得完全相同，眼睛拿不到深度線索。
 *
 * 【由格子索引決定】與 `particleLife` 同一條紀律：純函數才測得起來，重播
 * 也才可重現。
 */
export function particleShade(slot: number, jitter: number): number {
  if (jitter <= 0) return 1
  return 1 - hash01(slot * 0x6a09e667) * jitter
}

/**
 * 爬升了 `dy` 公尺的那一顆該乘多少亮度。底 `1 − range`、頂 `1`，同樣**只
 * 變暗**（見 `particleShade`）。方向性的那一層：頂部受天光、底部自遮蔽。
 *
 * 【夾在 [0,1]】煙可能被吹到出生點以下，那時仍然算「底」；升過 `span`
 * 之後不再更亮。
 */
export function particleRiseShade(dy: number, span: number, range: number): number {
  if (span <= 0) return 1
  const k = dy <= 0 ? 0 : dy >= span ? 1 : dy / span
  return 1 - range * (1 - k)
}

/** 年齡 → 不透明度。可選的平滑淡入乘上既有線性淡出；壽命之外是 0。 */
export function particleAlpha(age: number, life: number, alphaFrom: number, fadeIn = 0): number {
  if (age < 0 || age >= life) return 0
  const alpha = alphaFrom * (1 - age / life)
  if (fadeIn <= 0 || age >= fadeIn) return alpha
  const t = age / fadeIn
  return alpha * t * t * (3 - 2 * t)
}

/** 粒子池一段幾格，見 `busy` */
const BLOCK = 64

/** 模組私有的暫存。熱路徑：不配置。 */
const M = new Matrix4()
const POS = new Vector3()
const ROT = new Quaternion()
const TINT = new Color()
const ZERO = new Vector3(0, 0, 0)
/** 錨點的變換。熱路徑：每幀每顆吸附的粒子一次 */
const ANCHOR_POS = new Vector3()
const ANCHOR_QUAT = new Quaternion()

/**
 * 廣告板粒子池 —— **單一** `InstancedMesh`，循環尋找空位。
 *
 * 火球、黑煙、噴濺各是它的一個實例。三者的幾何完全相同（一個面向相機的
 * 四邊形）、積分器完全相同、淡出曲線完全相同 —— 差別只有數值與混合模式。
 * 寫成三個長得幾乎一樣的檔案正是這個專案一再點名的**「只有一份會被修好」**
 * 的危險（M8 spec §4.1）。
 *
 * 【與 M7 三個特效各自成檔的差別】那三個的**幾何本身**不同（十字／拉長的
 * 圓柱／收緊的圓柱），運動也不同 —— 共用會是硬湊。
 *
 * 【已知限制：實例之間不排序】`InstancedMesh` 無法逐實例排序，所以互相
 * 重疊的煙團會依繪製順序而非深度混合。因為每一團的顏色幾乎相同、而且
 * `depthWrite` 關著（彼此不遮擋），這個誤差在畫面上看不出來。煙與**飛機**
 * 之間仍然正確：`depthTest` 開著。
 */
export function createParticles(cfg: ParticleConfig): Particles {
  const { capacity, life } = cfg
  const px = new Float32Array(capacity)
  const py = new Float32Array(capacity)
  const pz = new Float32Array(capacity)
  const vx = new Float32Array(capacity)
  const vy = new Float32Array(capacity)
  const vz = new Float32Array(capacity)
  const jitter = cfg.lifeJitter ?? 0
  const shadeJitter = cfg.shadeJitter ?? 0
  const riseSpan = cfg.riseSpan ?? 0
  const riseRange = cfg.riseRange ?? 0.7
  const windy = cfg.wind === true
  /**
   * 【起始年齡設無限大】等於「一出生就是死的」，不必另外一個 alive 陣列。
   *
   * 【為什麼是 Infinity 而不是 `life`】每一格的壽命現在各不相同，死亡的
   * 判準是 `age >= lifeOf[i]`。填一個具體的值就得保證它大於任何可能的
   * `lifeOf` —— 而 float32 的來回轉換可以讓一個和存成比它自己還小的值
   * （`splash.ts` 就踩過這個坑）。Infinity 沒有這個問題。
   */
  const age = new Float32Array(capacity).fill(Infinity)
  /** 這一格這一次的壽命。抖動關掉時每一格都是 `cfg.life`。 */
  const lifeOf = new Float32Array(capacity).fill(life)
  const sizeMul = new Float32Array(capacity).fill(1)
  /** 出生時的高度。高度明暗量的是「從這裡爬了多高」，不是絕對高度 */
  const birthY = new Float32Array(capacity)
  /**
   * 這一格的矩陣是不是已經被歸零了。
   *
   * 【為什麼需要它】沒有它時 `step` 每幀對每一個死格子都寫一次零矩陣 ——
   * 容量 6,144 而存活只有幾百時，九成的工作是把 0 重複寫成 0。歸零只需要
   * 在「活 → 死」那一幀做一次。有了它，每幀的寫入量跟著**存活數**走而不是
   * 容量，加大池子才不用付代價。
   */
  const zeroed = new Uint8Array(capacity).fill(1)
  /**
   * 每 `BLOCK` 格裡還沒歸零的有幾格。`step` 逐段走，整段都歸零的跳過 —— 池子照最忙的
   * 時候開，平常九成以上是空的，逐格看一遍的成本跟著容量走。
   *
   * 【`zeroed` 改哪裡，這裡就要跟著改】少減一次只是白看一段；少加一次那一段的粒子會停在
   * 半空中不動
   */
  const busy = new Uint16Array(Math.ceil(capacity / BLOCK))
  /**
   * 這一格吸附在哪一個錨點上，−1 = 自由飛（見 `anchors.ts`）。
   *
   * 吸附時 `px/py/pz` 與 `vx/vy/vz` 存的是**錨點的區域座標**。
   */
  const anchor = new Int32Array(capacity).fill(-1)
  let next = 0
  let live = 0

  /**
   * 這一輪 `step` 真的寫過哪幾格。**上傳範圍靠它算出來。**
   *
   * 【為什麼非有不可】`needsUpdate = true` 而 `updateRanges` 是空的時候，
   * three 走的是整條緩衝那個分支 —— 容量開多大就傳多大，與活著幾顆無關。
   * 蒸汽池容量 2048、常態活著約一半，整條傳實測每幀 6.25 ms，而且**不報錯**，
   * 症狀只是幀率低。
   *
   * 【為什麼記兩段】環形緩衝繞過接縫時活著的那一批是「尾巴一段 ＋ 頭上一段」，
   * 只記 min…max 的話涵蓋範圍會是整條，等於沒改。超過兩段就退回一整段涵蓋
   * —— 那是超集合，正確但省得少。
   *
   * 【在池的生命週期裡宣告，不在 step 裡】`mark` 每池只建一次；放進 `step`
   * 等於每幀每池配置一個閉包。
   */
  let runFirst = -1
  let runLast = -1
  let runFirstEnd = -1
  let runSecond = -1
  let runBreaks = 0

  /** 記下第 `i` 格被寫過。**呼叫端必須依索引遞增呼叫** —— 分段靠這個前提 */
  function mark(i: number): void {
    if (runFirst < 0) runFirst = i
    else if (i > runLast + 1) {
      runBreaks++
      if (runBreaks === 1) {
        runFirstEnd = runLast
        runSecond = i
      }
    }
    runLast = i
  }

  /** 把 `lo…hi`（含）這一段登記進三條屬性，各自換算成自己的元素數 */
  function addRange(lo: number, hi: number): void {
    const n = hi - lo + 1
    object.instanceMatrix.addUpdateRange(lo * 16, n * 16)
    if (object.instanceColor) object.instanceColor.addUpdateRange(lo * 3, n * 3)
    alphas.addUpdateRange(lo, n)
  }

  // 四邊形的頂點落在 [-0.5, 0.5]，所以縮放值就是直徑（見著色器的 rEdge）
  const geometry = new PlaneGeometry(1, 1)
  const alphas = new InstancedBufferAttribute(new Float32Array(capacity), 1)
  alphas.setUsage(DynamicDrawUsage)
  geometry.setAttribute('aAlpha', alphas)
  /**
   * 每一格的貼圖旋轉角，rad。
   *
   * 【為什麼建構時填好就不再動】它只跟格子有關，與這一顆是誰、活多久都無關
   * ——環形緩衝繞一圈後同一格再拿到同一個角度，而那是 `capacity` 顆之後的
   * 事。填一次就不必在 `emit` 的熱路徑上動它。
   */
  const spins = new InstancedBufferAttribute(new Float32Array(capacity), 1)
  for (let i = 0; i < capacity; i++) {
    (spins.array as Float32Array)[i] = hash01(i * 0x2545f491) * Math.PI * 2
  }
  geometry.setAttribute('aSpin', spins)
  const cameraHandoff = cfg.cameraSmoke
    ? new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage) : null
  if (cameraHandoff) geometry.setAttribute('aCameraSmoke', cameraHandoff)

  const material = new MeshBasicMaterial({
    color: 0xffffff, transparent: true, depthWrite: false, blending: cfg.blending,
    alphaMap: cfg.alphaMap ?? null,
  })
  const soft = cfg.alphaMap === undefined
  const fog = cfg.fog
  const glow = cfg.glow
  const additive = cfg.blending === AdditiveBlending
  material.onBeforeCompile = (s): void => {
    injectBillboard(s, soft)
    if (cfg.cameraSmoke) {
      injectCameraSmoke(s)
      s.uniforms.uCameraSmokeEnabled = cameraSmokeEnabled
    }
    if (fog !== undefined) applyFireFog(s, fog, additive)
    if (glow !== undefined) injectGlowGain(s, glow)
  }
  // 【火的池子要有自己的 program key】預設的 key 是 onBeforeCompile 的原始碼，
  // 火與煙的字串一模一樣 —— 共用的話後建的拿到前一個的程式，煙變成只吃一半霧
  material.customProgramCacheKey = () => `particles-fog:${fog}:${additive ? 'add' : 'norm'}:${soft ? 'soft' : 'map'}:cameraSmoke-v2:${!!cfg.cameraSmoke}:glow:${glow ?? '-'}`

  const object = new InstancedMesh(geometry, material, capacity)
  object.instanceMatrix.setUsage(DynamicDrawUsage)
  // 包圍球是建立時算的（全部在原點）——開著視錐剔除，相機一離開原點附近
  // 整批粒子會一起消失。與曳光彈、火花同一個坑。
  object.frustumCulled = false
  const cameraSource: CameraSmokeSource | null = cfg.cameraSmoke
    ? { object, alpha: alphas, handoff: cameraHandoff!, slots: new Uint32Array(capacity), count: 0 } : null
  if (cameraSource) registerCameraSmoke(cameraSource)

  M.compose(ZERO, ROT.identity(), ZERO)
  for (let i = 0; i < capacity; i++) {
    object.setMatrixAt(i, M)
    object.setColorAt(i, TINT.setRGB(0, 0, 0))
  }
  object.instanceMatrix.needsUpdate = true
  if (object.instanceColor) object.instanceColor.needsUpdate = true

  /** 優先重用死格；全滿才淘汰淡出比例最高的一顆，同濃度依循環順序選。 */
  function chooseSlot(): number {
    let faintest = next, highestAgeRatio = -1
    let i = next
    // 找到空位就停，不配置暫存陣列，也不排序整池。
    for (let checked = 0; checked < capacity; checked++) {
      if (age[i]! >= lifeOf[i]!) return i
      // 混用長短壽命時，最早出生不代表最淡；以各自的壽命比例比較。
      const ratio = age[i]! / lifeOf[i]!
      if (ratio > highestAgeRatio) { highestAgeRatio = ratio; faintest = i }
      i = i + 1 >= capacity ? 0 : i + 1
    }
    return faintest
  }

  return {
    object,
    get live() { return live },

    emit(x, y, z, evx, evy, evz, sizeScale = 1, attach = -1, lifeScale = 1): void {
      const i = chooseSlot()
      // 槽位重用時不能繼承上一顆煙的交接程度。
      if (cameraHandoff && cameraHandoff.getX(i) !== 0) {
        cameraHandoff.setX(i, 0)
        cameraHandoff.needsUpdate = true
      }
      next = i + 1 >= capacity ? 0 : i + 1
      // 【先用舊壽命判生死，再寫新的】反過來的話，覆蓋一格活著的粒子時
      // 有機會被新壽命誤判成死的而重複計數
      if (age[i]! >= lifeOf[i]!) live++
      lifeOf[i] = particleLife(life, jitter, i) * lifeScale
      if (zeroed[i] === 1) {
        zeroed[i] = 0
        busy[(i / BLOCK) | 0]!++
      }
      px[i] = x
      py[i] = y
      pz[i] = z
      birthY[i] = y
      vx[i] = evx
      vy[i] = evy
      vz[i] = evz
      sizeMul[i] = sizeScale
      // 【每一次發射都要寫】環形緩衝繞回同一格時不寫的話，新的自由粒子會
      // 繼承上一顆的錨點，然後跟著一個毫不相干的物件跑
      anchor[i] = attach
      age[i] = 0
    },

    step(dt: number, anchors?: Anchors): void {
      const damp = Math.exp(-cfg.drag * dt)
      const a = alphas.array as Float32Array
      const mat = object.instanceMatrix.array as Float32Array, tint = object.instanceColor!.array as Float32Array
      live = 0
      if (cameraSource) cameraSource.count = 0
      runFirst = -1
      runLast = -1
      runFirstEnd = -1
      runSecond = -1
      runBreaks = 0
      for (let i = 0; i < capacity; i++) {
        if (i % BLOCK === 0 && busy[i / BLOCK] === 0) {
          i += BLOCK - 1
          continue
        }
        let old = age[i]!
        const lf = lifeOf[i]!
        const at = anchor[i]!
        // 【錨點不在了就當場收掉】不收的話粒子會掛在最後那個變換上燒完
        // 剩下的壽命 —— 畫面上是空中一團無主的火。
        // 【查得到的錨點在這裡就寫進 ANCHOR_*】下面組世界座標時直接用
        const held = at >= 0 && old < lf
          && anchors !== undefined && anchors.frame(at, ANCHOR_POS, ANCHOR_QUAT)
        if (at >= 0 && !held) {
          old = Infinity
          age[i] = Infinity
        }
        if (old >= lf) {
          // 【已經歸零的死格子直接跳過】把 0 重複寫成 0 會佔掉這個迴圈
          // 九成的工作量
          if (zeroed[i] === 1) continue
          M.compose(ZERO, ROT.identity(), ZERO)
          object.setMatrixAt(i, M)
          object.setColorAt(i, TINT.setRGB(0, 0, 0))
          a[i] = 0
          zeroed[i] = 1
          busy[(i / BLOCK) | 0]!--
          mark(i)
          continue
        }
        const na = old + dt
        age[i] = na
        if (na >= lf) {
          M.compose(ZERO, ROT.identity(), ZERO)
          object.setMatrixAt(i, M)
          object.setColorAt(i, TINT.setRGB(0, 0, 0))
          a[i] = 0
          zeroed[i] = 1
          busy[(i / BLOCK) | 0]!--
          mark(i)
          continue
        }
        live++
        if (cameraSource) cameraSource.slots[cameraSource.count++] = i
        mark(i)

        const nvx = vx[i]! * damp
        const nvy = vy[i]! * damp + cfg.gravity * dt
        const nvz = vz[i]! * damp
        vx[i] = nvx
        vy[i] = nvy
        vz[i] = nvz
        // 【吸附的不吹】那時座標是錨點的區域座標，加世界的風方向不對
        const nx = px[i]! + (nvx + (windy && at < 0 ? SMOKE_WIND.x : 0)) * dt
        const ny = py[i]! + nvy * dt
        const nz = pz[i]! + (nvz + (windy && at < 0 ? SMOKE_WIND.z : 0)) * dt
        px[i] = nx
        py[i] = ny
        pz[i] = nz

        const s = particleSize(na, lf, cfg.sizeFrom, cfg.sizeTo) * sizeMul[i]!
        POS.set(nx, ny, nz)
        // 【吸附的粒子在這裡才組回世界座標】上面那一段積分走的是錨點的
        // 區域座標，所以噴出的方向會跟著錨點轉
        if (held) POS.applyQuaternion(ANCHOR_QUAT).add(ANCHOR_POS)
        // 【不寫旋轉】朝向由著色器在視圖空間決定；寫進矩陣會讓著色器取到的
        // length(instanceMatrix[0].xyz) 不再是直徑。
        // 建構時已經寫成「縮放 0、最後一格 1」，所以只有這六格會變
        const o = i * 16
        mat[o] = s; mat[o + 5] = s; mat[o + 10] = s
        mat[o + 12] = POS.x; mat[o + 13] = POS.y; mat[o + 14] = POS.z

        // 【顏色與 alpha 走各自的壽命比例】長命的那幾團淡得慢，那才是
        // 「壽命不同」在畫面上的意思
        cfg.color(na / lf, TINT, i)
        // 兩層明暗：隨機（重疊處分前後）× 高度（上亮下暗）
        let shade = shadeJitter > 0 ? particleShade(i, shadeJitter) : 1
        if (riseSpan > 0) shade *= particleRiseShade(ny - birthY[i]!, riseSpan, riseRange)
        if (shade !== 1) TINT.multiplyScalar(shade)
        tint[i * 3] = TINT.r; tint[i * 3 + 1] = TINT.g; tint[i * 3 + 2] = TINT.b
        a[i] = particleAlpha(na, lf, cfg.alphaFrom, cfg.fadeIn)
      }
      // 【沒有任何格子被動到就不必上傳】整池全死時省下一次完整的
      // buffer 上傳
      if (runFirst < 0) return
      // 【範圍要在標記重傳之前登記】`needsUpdate` 的 setter 只是把 version 加一，
      // 真正決定傳多少的是上傳當下 `updateRanges` 裡有什麼
      if (runBreaks === 1) {
        addRange(runFirst, runFirstEnd)
        addRange(runSecond, runLast)
      } else {
        // 零段就是一整段；兩段以上退回整段涵蓋 —— 超集合，正確但省得少
        addRange(runFirst, runLast)
      }
      object.instanceMatrix.needsUpdate = true
      alphas.needsUpdate = true
      if (object.instanceColor) object.instanceColor.needsUpdate = true
    },

    reset(): void {
      if (cameraSource) cameraSource.count = 0
      if (cameraHandoff) {
        (cameraHandoff.array as Float32Array).fill(0)
        cameraHandoff.needsUpdate = true
      }
      age.fill(Infinity)
      live = 0
      next = 0
      busy.fill(0)
      const a = alphas.array as Float32Array
      M.compose(ZERO, ROT.identity(), ZERO)
      for (let i = 0; i < capacity; i++) {
        // 【已經歸零的跳過】與 step 同一個理由：把 0 重複寫成 0 是白工
        if (zeroed[i] === 1) continue
        object.setMatrixAt(i, M)
        object.setColorAt(i, TINT.setRGB(0, 0, 0))
        a[i] = 0
        zeroed[i] = 1
      }
      // 【一定要清掉殘留的範圍】`updateRanges` 非空時 three 只傳那幾段，
      // 於是「整池歸零」會變成只歸零上一輪動過的那一段，其餘留在畫面上。
      // 清空之後 three 走整條緩衝那個分支，那正是歸零要的
      object.instanceMatrix.clearUpdateRanges()
      object.instanceColor?.clearUpdateRanges()
      alphas.clearUpdateRanges()
      object.instanceMatrix.needsUpdate = true
      if (object.instanceColor) object.instanceColor.needsUpdate = true
      alphas.needsUpdate = true
    },

    dispose(): void {
      if (cameraSource) unregisterCameraSmoke(cameraSource)
      geometry.dispose()
      material.dispose()
      object.dispose()
    },
  }
}
