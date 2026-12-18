/**
 * **畫面效果的 GPU 成本**：每一幀的 GPU 時間用 `EXT_disjoint_timer_query_webgl2` 量。
 * **不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort             # 終端機一
 * npx vite-node test/e2e/hdr-cost.e2e.ts        # 終端機二
 * ```
 *
 * 三組數字：
 *
 * - **同頁換抗鋸齒**：畫面效果開著，`__hdr` 輪流切 4× 多重取樣、2× 多重取樣、FXAA、不做，
 *   一輪四種、三輪取中位。同一頁、同一個鏡頭，戰況漂移由輪流抵銷。
 * - **開與關**：設定只在建 renderer 時讀，只能兩頁。兩頁輪流拉到前景量（背景分頁的
 *   rAF 停住，不互相搶 GPU），三輪取中位。
 *   關的那一頁的畫布多重取樣 resolve 發生在合成階段，不在量到的時間裡；開的那一頁
 *   resolve 是自己的一次 blit，算在裡面。
 * - **同頁換光暈**：4× 多重取樣下 `__hdr({ bloom })` 輪流關、開，三輪取中位。
 *
 * 【用上帝視角的活畫面】`__still` 定格時查詢不會回來；鏡頭用 `__godcam` 釘住。
 * 【解析度照負責人的設定】2560 寬（視窗 1707 × DPR 1.5）、畫質「清晰」（pixel ratio 1.5）。
 * 【一定要有頭】無頭走軟體算圖，量到的不是 GPU。
 * 【跑的時候不要改 src】HMR 會重載頁面，拿到空樣本。
 */
import { chromium, type Browser, type Page } from 'playwright'

const URL = 'http://localhost:5190/'
const WINDOW_MS = 3000
const REPS = 3

type Hooks = Record<string, (...a: unknown[]) => unknown>

/**
 * 包住 rAF：每個回呼前後各一個時間查詢，結果依幀的時間戳加總。只認 `#scene` 那張畫布的
 * WebGL2 context
 */
function installTimer(): void {
  const w = window as unknown as {
    __gpu: { t: number; ms: number }[]
  }
  w.__gpu = []
  let gl: WebGL2RenderingContext | null = null
  let ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null
  const get = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, attrs?: unknown) {
    const c = (get as unknown as (t: string, a?: unknown) => unknown).call(this, type, attrs)
    if (type === 'webgl2' && this.id === 'scene' && c !== null && gl === null) {
      gl = c as WebGL2RenderingContext
      ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as typeof ext
    }
    return c
  } as typeof get
  const pending: { q: WebGLQuery; t: number }[] = []
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => raf((t) => {
    let q: WebGLQuery | null = null
    if (gl !== null && ext !== null) {
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i]!
        if (!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) continue
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          w.__gpu.push({ t: p.t, ms: (gl.getQueryParameter(p.q, gl.QUERY_RESULT) as number) / 1e6 })
        }
        gl.deleteQuery(p.q)
        pending.splice(i, 1)
      }
      q = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
    }
    try { cb(t) } finally {
      if (q !== null && gl !== null && ext !== null) {
        gl.endQuery(ext.TIME_ELAPSED_EXT)
        pending.push({ q, t })
      }
    }
  })
}

/** 量一個窗口，回傳每幀 GPU 時間的中位數 */
async function sample(page: Page): Promise<number> {
  await page.evaluate(() => { (window as unknown as { __gpu: unknown[] }).__gpu.length = 0 })
  await page.waitForTimeout(WINDOW_MS)
  return page.evaluate(() => {
    const byFrame = new Map<number, number>()
    for (const s of (window as unknown as { __gpu: { t: number; ms: number }[] }).__gpu) {
      byFrame.set(s.t, (byFrame.get(s.t) ?? 0) + s.ms)
    }
    const v = [...byFrame.values()].sort((a, b) => a - b)
    return v.length === 0 ? Number.NaN : v[(v.length / 2) | 0]!
  })
}

async function open(
  browser: Browser, effects: boolean, terrain: number, pose: readonly number[],
): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1707, height: 960 }, deviceScaleFactor: 1.5 })
  page.on('pageerror', (e) => console.log('  pageerror', String(e).slice(0, 300)))
  await page.addInitScript((on: boolean) => {
    localStorage.setItem('gfx.effects', on ? '1' : '0')
    localStorage.setItem('gfx.pixelRatio', '1.5')
  }, effects)
  await page.addInitScript(installTimer)
  await page.goto(URL)
  await page.click('[data-act="start"]')
  await page.click('[data-act="skirmish"]')
  // 戰場那一格是摘要按鈕，點開挑選框再挑
  await page.click('#sk-terrain button')
  const pick = page.locator('#sk-option-list button').nth(terrain)
  const name = (await pick.textContent())?.trim()
  await pick.click()
  await page.click('#skirmish [data-act="fight"]')
  await page.waitForTimeout(8000)
  await page.keyboard.press('Space')            // 跳過開場運鏡
  await page.waitForTimeout(1000)
  await page.keyboard.press('KeyG')
  await page.waitForTimeout(500)
  await page.evaluate((p) => (window as unknown as Hooks)['__godcam']!(...p), pose)
  await page.waitForTimeout(3000)
  const hdr = await page.evaluate(() => (window as unknown as Hooks)['__hdr']!())
  console.log(`  開頁 effects=${effects} 戰場=${name}`, JSON.stringify(hdr))
  return page
}

const mid = (a: number[]): number => a.slice().sort((x, y) => x - y)[(a.length / 2) | 0]!
const fmt = (a: number[]): string => `${mid(a).toFixed(2)} ms（${a.map((v) => v.toFixed(2)).join(' / ')}）`

const AA_MODES: [string, Record<string, unknown>][] = [
  ['MSAA 4×', { aa: 'msaa', samples: 4 }],
  ['MSAA 2×', { aa: 'msaa', samples: 2 }],
  ['FXAA', { aa: 'fxaa', samples: 0 }],
  ['不做', { aa: 'none', samples: 0 }],
]

async function measure(browser: Browser, terrain: number, pose: readonly number[], title: string): Promise<void> {
  console.log(`\n──── ${title} ────`)
  const off = await open(browser, false, terrain, pose)
  const on = await open(browser, true, terrain, pose)

  const offMs: number[] = []
  const onMs: number[] = []
  for (let r = 0; r < REPS; r++) {
    await off.bringToFront(); await off.waitForTimeout(800); offMs.push(await sample(off))
    await on.bringToFront(); await on.waitForTimeout(800); onMs.push(await sample(on))
  }
  console.log(`  關         ${fmt(offMs)}`)
  console.log(`  開 4×      ${fmt(onMs)}`)

  await on.bringToFront()
  const aa = new Map<string, number[]>()
  for (let r = 0; r < REPS; r++) {
    for (const [label, opts] of AA_MODES) {
      const got = await on.evaluate((o) => (window as unknown as Hooks)['__hdr']!(o), opts)
      await on.waitForTimeout(500)
      if (r === 0) console.log(`  ${label} 實際`, JSON.stringify(got))
      if (!aa.has(label)) aa.set(label, [])
      aa.get(label)!.push(await sample(on))
    }
  }
  for (const [label] of AA_MODES) console.log(`  開 ${label.padEnd(8)} ${fmt(aa.get(label)!)}`)

  await on.evaluate(() => (window as unknown as Hooks)['__hdr']!({ aa: 'msaa', samples: 4 }))
  const bloom: Record<'關' | '開', number[]> = { 關: [], 開: [] }
  for (let r = 0; r < REPS; r++) {
    for (const b of [false, true]) {
      await on.evaluate((v) => (window as unknown as Hooks)['__hdr']!({ bloom: v }), b)
      await on.waitForTimeout(500)
      bloom[b ? '開' : '關'].push(await sample(on))
    }
  }
  console.log(`  4× 光暈關  ${fmt(bloom['關'])}`)
  console.log(`  4× 光暈開  ${fmt(bloom['開'])}`)
  await off.close()
  await on.close()
}

async function main(): Promise<void> {
  const browser = await chromium.launch({
    headless: false,
    args: [
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-gpu-vsync', '--disable-frame-rate-limit',
    ],
  })
  try {
    await measure(browser, 0, [0, 1500, 0, 0, -15], '戰場第一項 · 1,500 m 看地平線')
    await measure(browser, 2, [0, 800, 0, 0, -25], '戰場第三項 · 800 m 斜看地面')
  } finally {
    await browser.close()
  }
}

main().catch((e: unknown) => { console.error(e); throw e })
