/**
 * **畫質各選項的成本**：每個選項在同一頁輪流切換，量每幀的 GPU 時間、CPU 時間與幀間隔。
 * **不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort                      # 終端機一
 * # 另一台機器上開一個帶遠端除錯埠的 Chrome，用 SSH 通道接過來：
 * #   ssh -N -L 9222:localhost:9222 -R 5190:localhost:5190 <那台機器>
 * #   （那台機器上）open -na "Google Chrome" --args --remote-debugging-port=9222 \
 * #     --user-data-dir=/tmp/gac-bench --disable-gpu-vsync --disable-frame-rate-limit
 * npx vite-node test/e2e/quality-cost.e2e.ts [縮放] [CPU 降速倍數] [基準解析度] [fx|nofx] [overview|chase]
 * ```
 *
 * 【看幀間隔，不看 GPU 時間】Mac（ANGLE Metal）的計時查詢連排隊一起算：基準量到 GPU 12.9 ms、
 * 實際一幀 5.7 ms。不限幀率時幀間隔就是一幀真正的成本；CPU 時間含等 GPU 的回壓，不是純 JS。
 *
 * - **縮放**（預設 1）：畫布的 devicePixelRatio。2 = 同一個視窗畫 4 倍像素，逐像素的成本
 *   放大 4 倍；解析度檔位「清晰」「極致」也才畫得出來（檔位夾在螢幕的 dpr）。
 * - **CPU 降速**（預設 1）：Chrome 內建的 CPU 降速，物理、AI、送繪圖指令一起變慢。
 *
 * 每個場景先套「基準」（解析度平衡、抗鋸齒、光暈、反光、自動曝光全開、動態模糊完整：
 * 動態模糊取最貴的一檔，物體與關才量得到），每個變體只改一項。一輪把基準與每個變體各量一個窗口，`REPS` 輪取中位：戰況漂移由
 * 輪流抵銷。
 *
 * 【用上帝視角的活畫面】`__still` 定格時查詢不會回來。
 * 【一定要有頭、要不限幀率】無頭走軟體算圖；限幀率時幀間隔量到的是螢幕更新率。
 * 【跑的時候不要改 src】HMR 會重載頁面，拿到空樣本。
 */
import { chromium, type BrowserContext, type Page } from 'playwright'

const URL = 'http://localhost:5190/'
const CDP = 'http://localhost:9222'
const WINDOW_MS = 2000
const SETTLE_MS = 600
const REPS = 3
const DSF = Number(process.argv[2] ?? 1)
const CPU_RATE = Number(process.argv[3] ?? 1)
/** 基準的解析度檔位（pixel ratio）。縮放 2、基準 2 = 4 倍像素下量每一項 */
const BASE_Q = Number(process.argv[4] ?? 1)
/** `nofx`：整個畫面效果關掉（`?effects=0`），只量解析度那幾項 */
const NOFX = process.argv[5] === 'nofx'

type Hooks = Record<string, (...a: unknown[]) => unknown>

/**
 * 包住 rAF：每個回呼前後各一個時間查詢（GPU）與 `performance.now`（CPU），另記兩次回呼的
 * 間隔。只認 `#scene` 那張畫布的 WebGL2 context
 */
function installTimer(): void {
  const w = window as unknown as { __bench: { t: number; gpu: number }[]; __cpu: number[]; __gap: number[] }
  w.__bench = []
  w.__cpu = []
  w.__gap = []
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
  let last = -1
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => raf((t) => {
    let q: WebGLQuery | null = null
    if (gl !== null && ext !== null) {
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i]!
        if (!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) continue
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          w.__bench.push({ t: p.t, gpu: (gl.getQueryParameter(p.q, gl.QUERY_RESULT) as number) / 1e6 })
        }
        gl.deleteQuery(p.q)
        pending.splice(i, 1)
      }
      q = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
    }
    const start = performance.now()
    if (last >= 0) w.__gap.push(start - last)
    last = start
    try { cb(t) } finally {
      w.__cpu.push(performance.now() - start)
      if (q !== null && gl !== null && ext !== null) {
        gl.endQuery(ext.TIME_ELAPSED_EXT)
        pending.push({ q, t })
      }
    }
  })
}

interface Sample { gpu: number; cpu: number; gap: number }

/** 量一個窗口：每幀 GPU 時間（同一幀的回呼加總）、CPU 時間、幀間隔，各取中位數 */
async function sample(page: Page): Promise<Sample> {
  await page.evaluate(() => {
    const w = window as unknown as { __bench: unknown[]; __cpu: unknown[]; __gap: unknown[] }
    w.__bench.length = 0
    w.__cpu.length = 0
    w.__gap.length = 0
  })
  await page.waitForTimeout(WINDOW_MS)
  return page.evaluate(() => {
    const w = window as unknown as { __bench: { t: number; gpu: number }[]; __cpu: number[]; __gap: number[] }
    const mid = (a: number[]): number => {
      const v = a.slice().sort((x, y) => x - y)
      return v.length === 0 ? Number.NaN : v[(v.length / 2) | 0]!
    }
    const byFrame = new Map<number, number>()
    for (const s of w.__bench) byFrame.set(s.t, (byFrame.get(s.t) ?? 0) + s.gpu)
    return { gpu: mid([...byFrame.values()]), cpu: mid(w.__cpu), gap: mid(w.__gap) }
  })
}

const hook = (page: Page, name: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([n, a]) => (window as unknown as Hooks)[n as string]!(...(a as unknown[])), [name, args] as const)

interface SceneDef {
  title: string
  terrain: number
  /** 上帝視角的鏡頭；沒給 = 追擊視角、自己的飛機交給 AI 飛 */
  pose?: [number, number, number, number, number]
}

/** 上帝視角的鏡頭：x, y（高度）, z, 偏航, 俯仰 */
const OVERVIEW: SceneDef[] = [
  { title: '群島 · 1,500 m 看地平線', terrain: 0, pose: [0, 1500, 0, 0, -15] },
  { title: '戰場第三項 · 800 m 斜看地面', terrain: 2, pose: [0, 800, 0, 0, -25] },
  { title: '戰場第三項 · 150 m 貼地', terrain: 2, pose: [0, 150, 0, 0, -8] },
]

/**
 * 追擊視角：飛機、船在畫面上是平常玩的大小（反光的成本只在模型的像素上）。只比這幾項
 */
const CHASE: SceneDef[] = [
  { title: '群島 · 追擊視角', terrain: 0 },
  { title: '戰場第三項 · 追擊視角', terrain: 2 },
]
const CHASE_ONLY = ['反光 關', '自動曝光 關', '動態模糊 物體', '動態模糊 關']
const SCENES = process.argv[6] === 'chase' ? CHASE : OVERVIEW
const REPEATS = process.argv[6] === 'chase' ? 6 : REPS

interface Variant { label: string; set: (p: Page) => Promise<unknown> }

/** 基準：見檔頭。HDR_DEFAULTS 的抗鋸齒是多重取樣 */
async function baseline(p: Page): Promise<void> {
  await hook(p, '__quality', BASE_Q)
  if (NOFX) return
  await hook(p, '__hdr', { aa: 'msaa', samples: 4, bloom: true, autoExposure: true, motionBlur: 'full' })
  await hook(p, '__env', { on: true })
}

function variants(): Variant[] {
  const list: Variant[] = [
    ...[1, 0.75, 0.5].filter((q) => q < BASE_Q).map((q) => ({
      label: `解析度 ${q}`, set: (p: Page) => hook(p, '__quality', q),
    })),
    { label: '抗鋸齒 FXAA', set: (p) => hook(p, '__hdr', { aa: 'fxaa', samples: 0 }) },
    { label: '抗鋸齒 關', set: (p) => hook(p, '__hdr', { aa: 'none', samples: 0 }) },
    { label: '光暈 關', set: (p) => hook(p, '__hdr', { bloom: false }) },
    { label: '反光 關', set: (p) => hook(p, '__env', { on: false }) },
    { label: '自動曝光 關', set: (p) => hook(p, '__hdr', { autoExposure: false }) },
    { label: '動態模糊 物體', set: (p) => hook(p, '__hdr', { motionBlur: 'objects' }) },
    { label: '動態模糊 關', set: (p) => hook(p, '__hdr', { motionBlur: 'off' }) },
  ]
  if (DSF >= 1.5 && BASE_Q !== 1.5) list.unshift({ label: '解析度 1.5', set: (p) => hook(p, '__quality', 1.5) })
  if (DSF >= 2 && BASE_Q !== 2) list.unshift({ label: '解析度 2', set: (p) => hook(p, '__quality', 2) })
  return NOFX ? list.filter((v) => v.label.startsWith('解析度')) : list
}

async function open(context: BrowserContext, scene: SceneDef): Promise<Page> {
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: DSF, mobile: false })
  if (CPU_RATE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE })
  page.setDefaultTimeout(120000)
  page.on('pageerror', (e) => console.log('  pageerror', String(e).slice(0, 300)))
  await page.addInitScript(installTimer)
  await page.goto(NOFX ? `${URL}?effects=0` : URL, { timeout: 180000 })
  await page.click('[data-act="start"]')
  await page.click('[data-act="skirmish"]')
  await page.click('#sk-terrain button')
  const pick = page.locator('#sk-option-list button').nth(scene.terrain)
  const name = (await pick.textContent())?.trim()
  await pick.click()
  await page.click('#skirmish [data-act="fight"]')
  await page.waitForTimeout(8000 * CPU_RATE)
  await page.keyboard.press('Space')
  await page.waitForTimeout(1000)
  await page.locator('button:has-text("了解")').click({ timeout: 3000 }).catch(() => {})
  if (scene.pose !== undefined) {
    await page.keyboard.press('KeyG')
    await page.waitForTimeout(500)
    await hook(page, '__godcam', ...scene.pose)
  } else {
    await page.keyboard.press('KeyI')
  }
  await page.waitForTimeout(3000)
  // 不截圖：截圖會把裝置尺寸的覆寫重設回 1 倍
  const ratio = await hook(page, '__quality', BASE_Q)
  console.log(`  實際 pixel ratio ${String(ratio)}、devicePixelRatio ${String(await page.evaluate(() => devicePixelRatio))}`)
  console.log(`  戰場=${name} 縮放=${DSF} CPU 降速=${CPU_RATE}× 基準解析度=${BASE_Q}${NOFX ? ' 畫面效果關' : ''}`)
  return page
}

const mid = (a: number[]): number => a.slice().sort((x, y) => x - y)[(a.length / 2) | 0]!

async function measure(context: BrowserContext, scene: SceneDef): Promise<void> {
  console.log(`\n──── ${scene.title} ────`)
  const page = await open(context, scene)
  const vs = scene.pose === undefined ? variants().filter((v) => CHASE_ONLY.includes(v.label)) : variants()
  const rows = new Map<string, Sample[]>([['基準', []], ...vs.map((v) => [v.label, []] as [string, Sample[]])])
  for (let r = 0; r < REPEATS; r++) {
    await baseline(page)
    await page.waitForTimeout(SETTLE_MS)
    rows.get('基準')!.push(await sample(page))
    for (const v of vs) {
      await baseline(page)
      await v.set(page)
      await page.waitForTimeout(SETTLE_MS)
      rows.get(v.label)!.push(await sample(page))
    }
  }
  const base = rows.get('基準')!
  const bGpu = mid(base.map((s) => s.gpu))
  const bCpu = mid(base.map((s) => s.cpu))
  const bGap = mid(base.map((s) => s.gap))
  console.log(`  ${'項目'.padEnd(14)} GPU ms   差     CPU ms  幀間隔 ms`)
  for (const [label, ss] of rows) {
    const g = mid(ss.map((s) => s.gpu))
    const c = mid(ss.map((s) => s.cpu))
    const gap = mid(ss.map((s) => s.gap))
    const d = label === '基準' ? '' : `${g - bGpu >= 0 ? '+' : ''}${(g - bGpu).toFixed(2)}`
    console.log(`  ${label.padEnd(14)} ${g.toFixed(2).padStart(6)} ${d.padStart(6)}  ${c.toFixed(2).padStart(6)}  ${gap.toFixed(2).padStart(6)}`
      + (label === '基準' ? `（${(1000 / bGap).toFixed(0)} fps，CPU ${bCpu.toFixed(2)}）` : ''))
  }
  await page.close()
}

async function main(): Promise<void> {
  const browser = await chromium.connectOverCDP(CDP)
  const context = browser.contexts()[0]!
  try {
    for (const s of SCENES) await measure(context, s)
  } finally {
    await browser.close()
  }
}

main().catch((e: unknown) => { console.error(e); throw e })
