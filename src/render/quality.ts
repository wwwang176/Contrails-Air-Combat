/**
 * 畫面品質的設定：繪圖解析度的檔位與抗鋸齒。**純資料、純函式，加上兩支存取器**
 * —— `render/scene.ts` 與 `ui/menu.ts` 都要用它，UI 那一側不該為了幾個常數把
 * 整個算繪堆疊拉進來。
 *
 * 【檔位是絕對的 pixel ratio】同一檔在任何螢幕上的負擔相同：平衡在桌機與手機都是
 * 每個 CSS 像素畫一個像素。代價是比螢幕 dpr 高的檔位沒有作用 —— 那幾檔夾回螢幕
 * 的 dpr，選單上灰掉（`qualityAvailable`）。
 *
 * 【HUD 不受影響】儀表板是另一張 2D 畫布，尺寸吃 `window.devicePixelRatio`
 * （`hud/Hud.ts`），與這裡設的 pixel ratio 無關 —— 降檔位時文字與刻度仍是原生清晰度。
 */
import type { MessageKey } from '../i18n'
import type { MotionBlur } from './motionBlur'

export interface QualityLevel {
  /** 按鈕上的字的鍵（`src/i18n`） */
  readonly labelKey: MessageKey
  /** 給 renderer 的 pixel ratio，再夾到 `pixelRatioFor` 的上限 */
  readonly pixelRatio: number
  /**
   * 鏡頭周圍多少公尺內的田色仍逐像素算，m；0 = 全部查貼圖。有地面細節的地圖
   * （`groundDetail.ts`）每一檔都查貼圖，不看這一項。
   *
   * 【為什麼前兩檔要留一圈】貼圖是 2 m 一格，貼地 100 m 以下田埂的邊緣會軟；
   * 算式在那一圈裡與貼圖上線前的畫面逐位元相同。代價只在貼地飛時付 ——
   * 平飛與投彈時那一圈是畫面很小的一塊。見 `render/fieldClipmap.ts`。
   */
  readonly fieldInner: number
  /** 河面要不要順彎的岸線、岸邊變淺、水紋與天光；沒有就是單色平面、折線的岸（`river.ts`） */
  readonly fineRiver: boolean
}

/**
 * 順序即按鈕順序。**由高到低**。
 *
 * 【標籤只寫感受，不寫數字】pixel ratio 是這裡的實作細節，玩家要選的是畫面清楚
 * 還是順，不是解析度乘數。
 */
export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { labelKey: 'settings.res.highest', pixelRatio: 2, fieldInner: 500, fineRiver: true },
  { labelKey: 'settings.res.high', pixelRatio: 1.5, fieldInner: 500, fineRiver: true },
  { labelKey: 'settings.res.medium', pixelRatio: 1, fieldInner: 0, fineRiver: true },
  { labelKey: 'settings.res.low', pixelRatio: 0.75, fieldInner: 0, fineRiver: false },
  { labelKey: 'settings.res.lowest', pixelRatio: 0.5, fieldInner: 0, fineRiver: false },
]

/** 沒有設定過時用的檔位：平衡 */
export const DEFAULT_QUALITY = 1

/**
 * pixel ratio 的上限。4K 筆電的 dpr 可以到 3，照畫的話像素數比 2 多出一倍以上。
 */
const MAX_PIXEL_RATIO = 2

/** 這台螢幕畫得到的最高 pixel ratio：螢幕的 dpr，不超過 `MAX_PIXEL_RATIO` */
function deviceCap(devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  return Math.min(dpr, MAX_PIXEL_RATIO)
}

/**
 * 檔位的田色內圈半徑。**存的是 `pixelRatio`，查表拿另一個欄位** —— 設定只記一個
 * 數字，其餘都由它查出來。對不上任何檔位（手改過的存檔）回到第一檔：
 * 寧可多算一圈，也不要讓貼地的畫面變軟而沒有人選過。
 */
export function fieldInnerFor(pixelRatio: number): number {
  const lv = QUALITY_LEVELS.find((q) => q.pixelRatio === pixelRatio)
  return (lv ?? QUALITY_LEVELS[0]!).fieldInner
}

/** 檔位的河面。對不上任何檔位時同 `fieldInnerFor`，回到第一檔 */
export function fineRiverFor(pixelRatio: number): boolean {
  return (QUALITY_LEVELS.find((q) => q.pixelRatio === pixelRatio) ?? QUALITY_LEVELS[0]!).fineRiver
}

/**
 * 檔位換算成要給 renderer 的 pixel ratio：檔位本身，夾到這台螢幕的上限。
 *
 * 【不超取樣】畫得比螢幕 dpr 細只會更慢。壞掉的輸入（NaN、無限大、0、負數）
 * 一律回到預設 —— 0 像素的畫布是黑畫面，而且不會報錯。
 */
export function pixelRatioFor(pixelRatio: number, devicePixelRatio: number): number {
  const q = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : DEFAULT_QUALITY
  return Math.min(q, deviceCap(devicePixelRatio))
}

/**
 * 這一檔在這台螢幕上有沒有作用：夾過上限之後，是否仍比下一檔畫得細。
 * 沒作用的那幾檔與下一檔畫出來一模一樣，選單把它們灰掉。最低一檔恆有作用。
 */
export function qualityAvailable(pixelRatio: number, devicePixelRatio: number): boolean {
  const i = QUALITY_LEVELS.findIndex((q) => q.pixelRatio === pixelRatio)
  const lower = QUALITY_LEVELS[i + 1]
  return i < 0 || lower === undefined || lower.pixelRatio < deviceCap(devicePixelRatio)
}

/**
 * 抗鋸齒：多重取樣（細的東西移動時穩定，貴）、FXAA（畫完再抹邊緣，幾乎不花錢，
 * 但比像素細的東西會閃）、關。
 *
 * 【有畫面效果時三種都即時切換】多重取樣做在半浮點畫面上、FXAA 做在輸出趟裡
 * （`hdrFrame.ts`）。沒有畫面效果時多重取樣是建立 WebGL context 的參數，換它要重新
 * 載入（`antialiasNeedsReload`）；那時也沒有輸出趟可以做 FXAA，FXAA 等於關
 */
export type Antialias = 'msaa' | 'fxaa' | 'none'

export const ANTIALIAS_LEVELS: readonly { labelKey: MessageKey; value: Antialias }[] = [
  { labelKey: 'settings.aa.msaa', value: 'msaa' },
  { labelKey: 'settings.aa.fxaa', value: 'fxaa' },
  { labelKey: 'common.off', value: 'none' },
]

/** 沒有設定過時的抗鋸齒 */
export const DEFAULT_ANTIALIAS: Antialias = 'msaa'

/** 這一次實際畫出來的抗鋸齒。`effects`：有畫面效果 */
export function effectiveAntialias(aa: Antialias, effects: boolean): Antialias {
  return !effects && aa === 'fxaa' ? 'none' : aa
}

/** 從 `from` 換到 `to` 要不要重新載入：只有沒有畫面效果、多重取樣開關有變的時候 */
export function antialiasNeedsReload(from: Antialias, to: Antialias, effects: boolean): boolean {
  return !effects && (from === 'msaa') !== (to === 'msaa')
}

/** 存的是檔位的 pixel ratio。舊版的 `gfx.quality` 存相對比例，意義不同，不讀 */
const QUALITY_KEY = 'gfx.pixelRatio'
const ANTIALIAS_KEY = 'gfx.antialias'

/**
 * 存取設定。**讀寫都包 try** —— 無痕視窗與封鎖站台資料的設定會讓
 * `localStorage` 直接拋，那時只是不記得選擇，不該讓遊戲開不起來。
 *
 * 【為什麼集中在這裡】`scene.ts` 建 renderer 時要讀抗鋸齒、`main.ts` 開場要
 * 讀檔位、選單改了要寫 —— 三個地方各寫一份 try/catch 就會有人漏掉。
 */
export function readQuality(): number {
  try {
    const v = localStorage.getItem(QUALITY_KEY)
    // 【只認五個檔位】`Number('')` 是 0，用數字比對的話被清空的值會被當成某個數
    const hit = QUALITY_LEVELS.find((q) => String(q.pixelRatio) === v)
    return hit === undefined ? DEFAULT_QUALITY : hit.pixelRatio
  } catch {
    return DEFAULT_QUALITY
  }
}

export function saveQuality(pixelRatio: number): void {
  try {
    localStorage.setItem(QUALITY_KEY, String(pixelRatio))
  } catch { /* 存不了就算了，見上面 */ }
}

/**
 * 【'1'／'0' 是只有開關兩種時存的】開是多重取樣。不認得的值當成沒設定過
 */
export function readAntialias(): Antialias {
  try {
    const v = localStorage.getItem(ANTIALIAS_KEY)
    if (v === '1') return 'msaa'
    if (v === '0') return 'none'
    return ANTIALIAS_LEVELS.find((lv) => lv.value === v)?.value ?? DEFAULT_ANTIALIAS
  } catch {
    return DEFAULT_ANTIALIAS
  }
}

export function saveAntialias(aa: Antialias): void {
  try {
    localStorage.setItem(ANTIALIAS_KEY, aa)
  } catch { /* 同上 */ }
}

/**
 * 畫面效果（場景畫進半浮點畫面、再套色調曲線輸出，`render/hdrFrame.ts`）要不要開。
 * 裝置畫得了就一律開，玩家只能關底下的細項（`PostFx`）。
 *
 * 【網址帶 `?effects=0` 才關】只給開發對照用（探針比開關兩種畫面）。不讀舊的
 * `gfx.effects` 存檔：那個鍵在改抗鋸齒時會一起存成 0，照讀的話那些玩家永遠開不了，
 * 設定頁上也沒有開關可以救
 */
export function effectsRequested(search: string): boolean {
  return new URLSearchParams(search).get('effects') !== '0'
}

/** 開與關兩個選項（光暈、反光各一列） */
export const POST_FX_LEVELS: readonly { labelKey: MessageKey; value: boolean }[] = [
  { labelKey: 'common.on', value: true },
  { labelKey: 'common.off', value: false },
]

/**
 * 動態模糊的三檔，順序即按鈕順序（`motionBlur.ts`）：完整（鏡頭的位移與轉向、會動的
 * 東西都糊）、物體（只有會動的東西糊）、關
 */
export const MOTION_BLUR_LEVELS: readonly { labelKey: MessageKey; value: MotionBlur }[] = [
  { labelKey: 'settings.motionBlur.full', value: 'full' },
  { labelKey: 'settings.motionBlur.objects', value: 'objects' },
  { labelKey: 'common.off', value: 'off' },
]

/** 立體煙火的檔次；`off` 是平面的（`solidEffects.ts`），爆炸與煙照樣看得到，所以設定頁上寫「最低」不寫「關」 */
export type SolidSmoke = 'high' | 'medium' | 'low' | 'off'

export const SOLID_SMOKE_LEVELS: readonly { labelKey: MessageKey; value: SolidSmoke }[] = [
  { labelKey: 'settings.solidSmoke.high', value: 'high' },
  { labelKey: 'settings.solidSmoke.medium', value: 'medium' },
  { labelKey: 'settings.solidSmoke.low', value: 'low' },
  { labelKey: 'settings.solidSmoke.off', value: 'off' },
]

/**
 * 畫面效果的細項：光暈（`bloom.ts`）、環境反光（`environment.ts`）、動態模糊
 * （`motionBlur.ts`）。都能在遊戲中直接切換，不必重新載入；裝置畫不了畫面效果時都沒有作用
 */
export interface PostFx {
  bloom: boolean
  reflection: boolean
  motionBlur: MotionBlur
  /** 爆炸、火與煙用立體的，畫多細；關掉是平面的 */
  solidSmoke: SolidSmoke
}

/** 立體煙要的運算量手機扛不住，一律用平面的 */
export function solidSmokeAvailable(): boolean {
  return typeof matchMedia !== 'function' || !matchMedia('(pointer: coarse)').matches
}

export const DEFAULT_POST_FX: Readonly<PostFx> = { bloom: true, reflection: true, motionBlur: 'objects', solidSmoke: 'medium' }

const ON_OFF_KEYS: Readonly<Record<'bloom' | 'reflection', string>> = { bloom: 'gfx.bloom', reflection: 'gfx.reflection' }
const MOTION_BLUR_KEY = 'gfx.motionBlur'
const SOLID_SMOKE_KEY = 'gfx.solidSmoke'

/**
 * 沒存過檔次時照其餘各項所屬的預設：存著「極致」各項的玩家要拿到高，不然設定頁會變成自訂。
 * 對不上任何預設用預設值
 */
function solidSmokeLike(fx: PostFx): SolidSmoke {
  const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1
  const pixelRatio = readQuality(), antialias = readAntialias()
  for (const p of GRAPHICS_PRESETS) {
    const solidSmoke = p.graphics.fx.solidSmoke
    if (sameGraphics({ pixelRatio, antialias, fx: { ...fx, solidSmoke } }, presetGraphics(p.name, dpr, true), dpr, true)) return solidSmoke
  }
  return DEFAULT_POST_FX.solidSmoke
}

export function readPostFx(): PostFx {
  const out = { ...DEFAULT_POST_FX }
  for (const k of Object.keys(ON_OFF_KEYS) as (keyof typeof ON_OFF_KEYS)[]) {
    try {
      const v = localStorage.getItem(ON_OFF_KEYS[k])
      if (v === '1' || v === '0') out[k] = v === '1'
    } catch { /* 同上 */ }
  }
  try {
    const v = localStorage.getItem(MOTION_BLUR_KEY)
    out.motionBlur = MOTION_BLUR_LEVELS.find((lv) => lv.value === v)?.value ?? DEFAULT_POST_FX.motionBlur
  } catch { /* 同上 */ }
  try {
    // 【'1'／'0' 是只有開關兩種時存的】1 是開著但沒選檔次
    const v = localStorage.getItem(SOLID_SMOKE_KEY)
    const like = solidSmokeLike(out)
    out.solidSmoke = v === '0' ? 'off' : SOLID_SMOKE_LEVELS.find((lv) => lv.value === v)?.value
      ?? (v === '1' && like === 'off' ? DEFAULT_POST_FX.solidSmoke : like)
  } catch { /* 同上 */ }
  return out
}

export function savePostFx(fx: PostFx): void {
  try {
    for (const k of Object.keys(ON_OFF_KEYS) as (keyof typeof ON_OFF_KEYS)[]) {
      localStorage.setItem(ON_OFF_KEYS[k], fx[k] ? '1' : '0')
    }
    localStorage.setItem(MOTION_BLUR_KEY, fx.motionBlur)
    localStorage.setItem(SOLID_SMOKE_KEY, fx.solidSmoke)
  } catch { /* 同上 */ }
}

/** 設定頁上畫面那幾列的值 */
export interface Graphics {
  pixelRatio: number
  antialias: Antialias
  fx: PostFx
}

export type PresetName = 'ultra' | 'sharp' | 'balanced' | 'smooth' | 'fast'

/**
 * 畫質預設，順序即按鈕順序，由高到低。**不另外存** —— 哪一個預設由各項的值認出來
 * （`presetOf`），對不上就是自訂。
 *
 * 【GPU 成本隨像素數走】每 1600×900 個像素一幀（Apple M4）：畫面本身約 0.9 ms、光暈
 * 1.9 ms、多重取樣比 FXAA 多 1.4 ms，FXAA 約 0.1 ms；反光與自動曝光量不出來。動態模糊
 * 完整約 1 ms（空戰時鏡頭一直在轉，平常就是最壞情況）、物體約 0.5 ms。所以清晰以上
 * 動態模糊完整、平衡以下只留物體，流暢以下換 FXAA，極速再關光暈、動態模糊與立體煙，反光每一檔都開。
 * 立體煙清晰以上用高、平衡用中、流暢用低。
 *
 * 【平衡＝沒設定過的各項】新玩家看到的是「平衡」，不是「自訂」
 */
export const GRAPHICS_PRESETS: readonly { name: PresetName; labelKey: MessageKey; graphics: Readonly<Graphics> }[] = [
  {
    name: 'ultra', labelKey: 'settings.quality.ultra',
    graphics: { pixelRatio: 2, antialias: 'msaa', fx: { ...DEFAULT_POST_FX, motionBlur: 'full', solidSmoke: 'high' } },
  },
  {
    name: 'sharp', labelKey: 'settings.quality.sharp',
    graphics: { pixelRatio: 1.5, antialias: 'msaa', fx: { ...DEFAULT_POST_FX, motionBlur: 'full', solidSmoke: 'high' } },
  },
  { name: 'balanced', labelKey: 'settings.quality.balanced', graphics: { pixelRatio: 1, antialias: 'msaa', fx: DEFAULT_POST_FX } },
  {
    name: 'smooth', labelKey: 'settings.quality.smooth',
    graphics: { pixelRatio: 0.75, antialias: 'fxaa', fx: { ...DEFAULT_POST_FX, solidSmoke: 'low' } },
  },
  {
    name: 'fast', labelKey: 'settings.quality.fast',
    graphics: { pixelRatio: 0.5, antialias: 'fxaa', fx: { ...DEFAULT_POST_FX, bloom: false, motionBlur: 'off', solidSmoke: 'off' } },
  },
]

/** 這台螢幕實際畫出來的解析度檔位：不高於 `pixelRatio`、又有作用的最高一檔 */
function effectiveRatio(pixelRatio: number, devicePixelRatio: number): number {
  for (const q of QUALITY_LEVELS) {
    if (q.pixelRatio <= pixelRatio && qualityAvailable(q.pixelRatio, devicePixelRatio)) return q.pixelRatio
  }
  return QUALITY_LEVELS[QUALITY_LEVELS.length - 1]!.pixelRatio
}

/** 兩組設定在這台螢幕上畫出來一樣嗎。畫不了畫面效果（`fxMatters` false）時不比細項 */
function sameGraphics(a: Graphics, b: Graphics, devicePixelRatio: number, fxMatters: boolean): boolean {
  if (effectiveRatio(a.pixelRatio, devicePixelRatio) !== effectiveRatio(b.pixelRatio, devicePixelRatio)) return false
  if (effectiveAntialias(a.antialias, fxMatters) !== effectiveAntialias(b.antialias, fxMatters)) return false
  if (!fxMatters) return true
  return a.fx.bloom === b.fx.bloom && a.fx.reflection === b.fx.reflection && a.fx.motionBlur === b.fx.motionBlur
    && a.fx.solidSmoke === b.fx.solidSmoke
}

/**
 * 套上一個預設的各項（新物件）。解析度夾到這台螢幕畫得到的最高檔；沒有畫面效果時
 * FXAA 換成關（那時 FXAA 那一格按不下去）
 */
export function presetGraphics(name: PresetName, devicePixelRatio: number, effectsAvailable: boolean): Graphics {
  const g = GRAPHICS_PRESETS.find((p) => p.name === name)!.graphics
  return {
    pixelRatio: effectiveRatio(g.pixelRatio, devicePixelRatio),
    antialias: effectiveAntialias(g.antialias, effectsAvailable),
    fx: { ...g.fx },
  }
}

/**
 * 這個預設按不按得下去：在這台螢幕上與下一個預設畫出來一模一樣的不行（灰掉高的那個，
 * 與解析度那一列同一個規則）。`effectsAvailable`：裝置畫得了畫面效果
 */
export function presetAvailable(name: PresetName, devicePixelRatio: number, effectsAvailable: boolean): boolean {
  const i = GRAPHICS_PRESETS.findIndex((p) => p.name === name)
  const lower = GRAPHICS_PRESETS[i + 1]
  return lower === undefined || !sameGraphics(
    presetGraphics(name, devicePixelRatio, effectsAvailable), presetGraphics(lower.name, devicePixelRatio, effectsAvailable),
    devicePixelRatio, effectsAvailable,
  )
}

/** 這組設定是哪一個預設；都對不上是 `'custom'` */
export function presetOf(g: Graphics, devicePixelRatio: number, effectsAvailable: boolean): PresetName | 'custom' {
  for (const p of GRAPHICS_PRESETS) {
    if (!presetAvailable(p.name, devicePixelRatio, effectsAvailable)) continue
    if (sameGraphics(g, presetGraphics(p.name, devicePixelRatio, effectsAvailable), devicePixelRatio, effectsAvailable)) {
      return p.name
    }
  }
  return 'custom'
}
