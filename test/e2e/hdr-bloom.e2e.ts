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
  try {
    await blasts(browser, 'noon')
    await blasts(browser, 'night')
    await lit(browser)
  } finally {
    await browser.close()
  }
}

void main()
