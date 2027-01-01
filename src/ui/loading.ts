/**
 * 載入畫面：開場預載模型、進關卡建場景時蓋住整個畫面，一條進度條加上目前這一步。
 *
 * 【為什麼 HTML 裡一開始就蓋著】模型還在預載時選單就點得到，那時按出擊會在
 * 找不到模型樣板的地方丟例外。蓋著的東西不需要 JS 就在，預載完才收。
 *
 * 【為什麼每一步都要等一次繪製】建一場戰鬥是同步的一大段。不先讓瀏覽器把這一步
 * 的文字與進度畫出去，畫面會停在上一個狀態直到整段跑完 —— 進度條一格都看不到。
 */
import { t, type MessageKey } from '../i18n'

/** 進度（0…1）→ 百分比字樣。夾在 0–100，壞掉的輸入回 0% */
export function loadingPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return '0%'
  const f = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction
  return `${Math.round(f * 100)}%`
}

/**
 * 已載完的檔數 → 進度（0…1）。總數 0 算已完成 —— 沒東西要載就是載完了，
 * 不是 NaN。
 */
export function fileFraction(done: number, total: number): number {
  if (!(total > 0)) return 1
  return done <= 0 ? 0 : done >= total ? 1 : done / total
}

/**
 * 開頭在 0%、結尾在 100% 各停多久，秒。
 *
 * 【為什麼要停】模型有快取或場景很小時，整段載入不到一幀 —— 畫面一閃而過，
 * 看不出是載入，像是跳了一下。頭尾各停一下，進度條才讀得出來。
 */
export const LOADING_HOLD_SECONDS = 0.1

/** 條滑到新位置花多久，秒 */
const GLIDE_SECONDS = 0.25

/** 等速滑動中的位置：滑了 `elapsed`、全程 `duration` */
export function glideAt(from: number, to: number, elapsed: number, duration: number): number {
  return duration <= 0 || elapsed >= duration ? to : from + (to - from) * Math.max(0, elapsed) / duration
}

export interface LoadingScreen {
  /**
   * 蓋上畫面，進度歸零。`barOnly` 只放中間那一條、不蓋底色：後面的畫面還在，玩家才不會
   * 以為整個遊戲要重新載入。底下的按鈕一樣點不到
   */
  show(barOnly?: boolean): void
  /** 畫出目前的狀態，再停 `LOADING_HOLD_SECONDS` */
  hold(): Promise<void>
  /**
   * 換成這一步並推進度，**等瀏覽器畫出去才回來**。給 `ahead` 時條照預估的秒數慢慢滑向
   * `ahead.to`，這一步是一整段同步工作時條也不會停住；百分比仍是 `fraction`。
   */
  step(label: MessageKey, fraction: number, ahead?: { readonly to: number; readonly seconds: number }): Promise<void>
  /**
   * 只改字與進度，不等繪製。給下載中的回呼用：檔案一支支到，瀏覽器本來就
   * 在畫，下一幀自然會帶出去
   */
  set(label: MessageKey, fraction: number): void
  /** 推到 100%、停 `LOADING_HOLD_SECONDS`，再收起 */
  finish(label: MessageKey): Promise<void>
  hide(): void
}

/**
 * 等瀏覽器真的畫過一次。**兩個 rAF**：第一個回呼在這一幀繪製之前執行，第二個
 * 才保證剛改的 DOM 已經畫出去。
 */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

function wait(seconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000))
}

/** 接上 `index.html` 裡的 `#loading`。元素找不到就丟 —— 那是 HTML 與這裡對不上 */
export function createLoadingScreen(doc: Document = document): LoadingScreen {
  const pick = (id: string): HTMLElement => {
    const el = doc.getElementById(id)
    if (el === null) throw new Error(`載入畫面少了 #${id}`)
    return el
  }
  const root = pick('loading')
  const stepEl = pick('loading-step')
  const fill = pick('loading-fill')
  const pct = pick('loading-pct')

  const still = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches === true
  let from = 0, to = 0, since = 0, lasts = 0
  let sliding: Animation | null = null
  /**
   * 【起點照牆鐘自己算，不用 CSS 過渡】縮放的動畫不經過主執行緒，同步工作卡住時條照樣在滑；
   * CSS 過渡中途改目標時，起點是主執行緒卡住之前的位置，條會往回跳一下。
   */
  const glide = (target: number, seconds: number): void => {
    const now = performance.now()
    // 同一個目標而且來得及滑完就不動它；`finish` 要更快滑完時才重來
    if (target === to && seconds > 0 && since + lasts - now <= seconds * 1000) return
    from = glideAt(from, to, now - since, lasts)
    // 條只往前：預估滑得比實際快時停在原地等
    to = seconds > 0 ? Math.max(from, target) : target
    since = now
    lasts = still ? 0 : seconds * 1000
    sliding?.cancel()
    fill.style.transform = `scaleX(${to})`
    sliding = lasts > 0
      ? fill.animate([{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }], lasts) : null
  }

  const set = (label: MessageKey, fraction: number, seconds = GLIDE_SECONDS): void => {
    stepEl.textContent = t(label)
    glide(Math.min(1, Math.max(0, fraction || 0)), seconds)
    pct.textContent = loadingPercent(fraction)
  }

  return {
    show(barOnly = false) {
      root.classList.toggle('bar-only', barOnly)
      // 【0% 停著的那 0.1 秒也要有字】狀態列空著的話看起來像還沒畫好
      set('loading.preparing', 0, 0)
      root.hidden = false
    },
    async hold() {
      await nextPaint()
      await wait(LOADING_HOLD_SECONDS)
    },
    async step(label, fraction, ahead) {
      set(label, fraction)
      if (ahead !== undefined) glide(ahead.to, ahead.seconds)
      await nextPaint()
    },
    set: (label, fraction) => set(label, fraction),
    async finish(label) {
      // 【最後一段要比停留短】不然條還沒長滿畫面就收了
      set(label, 1, LOADING_HOLD_SECONDS * 0.8)
      await nextPaint()
      await wait(LOADING_HOLD_SECONDS)
      root.hidden = true
    },
    hide() {
      root.hidden = true
    },
  }
}
