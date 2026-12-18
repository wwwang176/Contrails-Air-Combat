/**
 * **光暈的截圖與驗證**。**不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort             # 終端機一
 * npx vite-node test/e2e/hdr-bloom.e2e.ts       # 截圖寫到 .shots/hdr-bloom/
 * ```
 *
 * 同一格定格畫面用 `__hdr({ bloom })` 切換光暈開關（增益跟著切），所以開關兩張是同一格。
 *
 * - 爆炸：「海面」戰場投彈，投彈後 30／100／300／600 ms 各定格一次，光暈關／開各拍一張
 * - 受光面：勒熱夫正午雪地、正午群島，光暈開關的差異像素數（應在雜訊內）
 * - 每一頁的主控台錯誤（Shader Error 會在這裡）
 */
import { mkdirSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright'

const URL = 'http://localhost:5190/'
const SHOTS = '.shots/hdr-bloom/'

type Hooks = Record<string, (...a: unknown[]) => unknown>
const TERRAIN = { archipelago: 0, farmland: 2, rzhev: 7, sea: 8 } as const
const TOD = { dawn: 0, noon: 1, dusk: 2, night: 3, storm: 4 } as const

const hook = (page: Page, name: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([n, a]) => (window as unknown as Hooks)[n as string]!(...(a as unknown[])), [name, args] as const)

async function enter(browser: Browser, terrain: keyof typeof TERRAIN, tod: keyof typeof TOD, errors: string[]): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text().slice(0, 300))
  })
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
  await page.addInitScript(() => { localStorage.setItem('gfx.effects', '1') })
  await page.goto(URL)
  await page.click('[data-act="start"]')
  await page.click('[data-act="skirmish"]')
  await page.click('#sk-terrain button')
  await page.locator('#sk-option-list button').nth(TERRAIN[terrain]).click()
  await page.click('#sk-tod button')
  await page.locator('#sk-option-list button').nth(TOD[tod]).click()
  await page.click('#skirmish [data-act="fight"]')
  await page.waitForTimeout(6000)
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  await page.locator('button:has-text("了解")').click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(500)
  await page.addStyleTag({ content: '#hud, #hud-mask, #perf { display: none !important }' })
  return page
}

/** 同一格，光暈關、開各拍一張 */
async function pair(page: Page, name: string): Promise<void> {
  for (const bloom of [false, true]) {
    await hook(page, '__hdr', { bloom })
    await page.waitForTimeout(300)
    await page.locator('#scene').screenshot({ path: `${SHOTS}${name}-${bloom ? 'on' : 'off'}.png` })
  }
}

async function blasts(browser: Browser, tod: keyof typeof TOD): Promise<void> {
  const errors: string[] = []
  const page = await enter(browser, 'sea', tod, errors)
  await hook(page, '__gfx', { aircraft: false, tracers: false, vortex: false, propDisc: false })
  await page.keyboard.press('KeyG')
  await page.waitForTimeout(500)
  for (const [i, wait] of [30, 100, 300, 600].entries()) {
    const x = i * 400
    await hook(page, '__resume')
    await hook(page, '__hdr', { bloom: true })
    await hook(page, '__godcam', x, 50, 120, 0, -18)
    await page.waitForTimeout(1500)
    await hook(page, '__bombs', 6, 20, false, x, 0)
    await page.waitForTimeout(wait)
    await hook(page, '__still', 0, -18, 50, 12.5, x, 120)
    await pair(page, `blast-${tod}-${wait}`)
  }
  console.log(`爆炸 ${tod}：主控台錯誤 ${errors.length} 則`)
  for (const e of errors) console.log('  ', e)
  await page.close()
}

const KINDS = ['fire', 'muzzle', 'tracer', 'spark'] as const
type Peak = { pixels: number; over: number[] }

/**
 * 這一格定格畫面上，把每一類的增益各自單獨拉到線性 10 倍，超過線性 1 的像素多了幾個。
 * 某一類在畫面裡而數字是 0 = 那一類沒接上
 */
async function bumps(page: Page, kinds: readonly string[] = KINDS): Promise<Record<string, number>> {
  const over = async (): Promise<number> => {
    await page.waitForTimeout(150)
    return ((await hook(page, '__hdrPeak', [1])) as Peak).over[0]!
  }
  await hook(page, '__hdr', { bloom: true })
  const base = await over()
  const out: Record<string, number> = { base }
  for (const k of kinds) {
    await hook(page, '__glow', k, 10)
    out[k] = (await over()) - base
    await hook(page, '__hdr', { bloom: true })
  }
  return out
}

/** 增益讀回：光暈關全是 1，開回到預設 */
async function readback(page: Page): Promise<void> {
  await hook(page, '__hdr', { bloom: false })
  const off = await hook(page, '__glow')
  await hook(page, '__hdr', { bloom: true })
  const on = await hook(page, '__glow')
  const allOne = Object.values(off as Record<string, number>).every((v) => v === 1)
  console.log(`增益讀回  光暈關 ${JSON.stringify(off)} ${allOne ? '通過' : '失敗'}  光暈開 ${JSON.stringify(on)}`)
  if (!allOne) process.exitCode = 1
}

/** 爆炸定格（火、火星）與空戰定格（槍焰、曳光彈，或 `only === 'spark'` 時只找命中的火花），逐類拉高增益 */
async function perKind(browser: Browser, only: string | undefined): Promise<void> {
  const errors: string[] = []
  let page: Page
  if (only !== 'spark') {
    page = await enter(browser, 'sea', 'noon', errors)
    await readback(page)
    await hook(page, '__gfx', { aircraft: false, tracers: false, vortex: false, propDisc: false })
    await page.keyboard.press('KeyG')
    await page.waitForTimeout(500)
    await hook(page, '__godcam', 0, 50, 120, 0, -18)
    await page.waitForTimeout(1500)
    await hook(page, '__bombs', 6, 20, false, 0, 0)
    await page.waitForTimeout(60)
    await hook(page, '__still', 0, -18, 50, 12.5, 0, 120)
    console.log('逐類  海面爆炸 60 ms', JSON.stringify(await bumps(page)))
    // 火星：`__bombs` 的 `full` 走完整的落地表現才噴；往外飛，幾百毫秒才離開火球
    for (const [i, wait] of [150, 300, 600].entries()) {
      const x = 400 + i * 400
      await hook(page, '__resume')
      await hook(page, '__godcam', x, 50, 120, 0, -18)
      await page.waitForTimeout(1500)
      await hook(page, '__bombs', 1, 0, false, x, 0, true)
      await page.waitForTimeout(wait)
      await hook(page, '__still', 0, -18, 50, 12.5, x, 120)
      console.log(`逐類  完整落地表現 ${wait} ms`, JSON.stringify(await bumps(page)))
      await page.locator('#scene').screenshot({ path: `${SHOTS}perkind-spark-${wait}.png` })
    }
    await page.close()
  }

  // 空戰：玩家交給 AI 飛，每 300 ms 原地定格一次，要找的類別各自抓到一次為止。
  // `spark` 參數只找命中的火花（`sparks.ts`），要等很久
  page = await enter(browser, 'archipelago', 'noon', errors)
  await page.keyboard.press('KeyI')
  await page.waitForTimeout(3000)
  const seen = new Set<string>()
  const want = only === 'spark' ? ['spark'] : ['muzzle', 'tracer']
  for (let i = 0; i < 400 && seen.size < want.length; i++) {
    await hook(page, '__freeze')
    const b = await bumps(page, want)
    for (const k of want) {
      if ((b[k] ?? 0) > 0 && !seen.has(k)) {
        seen.add(k)
        console.log(`逐類  空戰 ${k}（第 ${i} 次定格）`, JSON.stringify(b))
        await page.locator('#scene').screenshot({ path: `${SHOTS}perkind-air-${k}.png` })
      }
    }
    await hook(page, '__resume')
    await page.waitForTimeout(300)
  }
  if (seen.size < want.length) console.log(`逐類  空戰：400 次定格只抓到 ${[...seen].join('、') || '無'}`)
  console.log(`逐類：主控台錯誤 ${errors.length} 則`)
  for (const e of errors) console.log('  ', e)
  await page.close()
}

/** 受光面：光暈開關各拍一張，差異另外逐像素比 */
async function lit(browser: Browser): Promise<void> {
  const sets: [keyof typeof TERRAIN, [number, number, number, string][]][] = [
    ['rzhev', [[0, -35, 500, 'snow']]],
    ['archipelago', [[0, -10, 1500, 'noon-horizon']]],
  ]
  for (const [terrain, poses] of sets) {
    const errors: string[] = []
    const page = await enter(browser, terrain, 'noon', errors)
    await hook(page, '__gfx', { aircraft: false, particles: false, tracers: false, blastSparks: false, vortex: false, propDisc: false })
    for (const [yaw, pitch, alt, name] of poses) {
      await hook(page, '__still', yaw, pitch, alt, 12.5)
      await page.waitForTimeout(500)
      await pair(page, name)
    }
    console.log(`受光面 ${terrain}：主控台錯誤 ${errors.length} 則`)
    for (const e of errors) console.log('  ', e)
    await page.close()
  }
}

async function main(): Promise<void> {
  mkdirSync(SHOTS, { recursive: true })
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  const only = process.argv[2]
  try {
    if (only === undefined || only === 'kinds' || only === 'spark') await perKind(browser, only)
    if (only === 'kinds' || only === 'spark') return
    await blasts(browser, 'noon')
    await blasts(browser, 'night')
    await lit(browser)
  } finally {
    await browser.close()
  }
}

void main()
