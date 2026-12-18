/**
 * **畫面效果的著色器檢查**：開、關各進一場內陸遭遇戰，用 `__bombs` 在鏡頭旁炸出煙，
 * 上帝視角穿過去。記錄暖機之後與穿過煙之後的 `renderer.info.programs.length`，以及主控台
 * 有沒有 `Shader Error`。穿煙時拍一張，看鏡頭內的煙（掛進主場景那一路）有沒有畫出來。
 * **不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort                 # 終端機一
 * npx vite-node test/e2e/hdr-programs.e2e.ts        # 截圖寫到 .shots/hdr/
 * ```
 */
import { chromium, type Browser } from 'playwright'

const URL = 'http://localhost:5190/'
const SHOTS = '.shots/hdr/'

type Hooks = Record<string, (...a: unknown[]) => unknown>

async function run(browser: Browser, effects: boolean): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  const errors: string[] = []
  page.on('console', (m) => { if (m.text().includes('Shader Error') || m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript((on: boolean) => { localStorage.setItem('gfx.effects', on ? '1' : '0') }, effects)
  await page.goto(URL)
  await page.click('[data-act="start"]')
  await page.click('[data-act="skirmish"]')
  await page.click('#sk-terrain button')
  // 群島：彈著在海面上，地面高度是 0，鏡頭降得進煙裡
  await page.locator('#sk-option-list button').nth(0).click()
  await page.click('#skirmish [data-act="fight"]')
  await page.waitForTimeout(6000)
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  // 教學卡會把遊戲停住
  await page.locator('button:has-text("了解")').click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(500)
  const info =(): Promise<{ programs: number }> =>
    page.evaluate(() => (window as unknown as Hooks)['__renderInfo']!() as { programs: number })
  const before = (await info()).programs
  await page.keyboard.press('KeyG')
  await page.waitForTimeout(500)
  const bombs = await page.evaluate(() => (window as unknown as Hooks)['__bombs']!(12, 25, true, 0, 0)) as {
    at: { x: number; z: number }
  }
  console.log('  __bombs', JSON.stringify(bombs))
  await page.waitForTimeout(1500)
  const tag = effects ? 'on' : 'off'
  let shot = 0
  // [高度, 俯仰]：先在上方俯瞰彈著區，再降進煙裡
  for (const [y, pitch] of [[120, -70], [40, -45], [12, -10], [5, 0]] as const) {
    await page.evaluate(([x, yy, z, p]) => (window as unknown as Hooks)['__godcam']!(x, yy, z, 0, p),
      [bombs.at.x, y, bombs.at.z, pitch])
    await page.waitForTimeout(700)
    await page.locator('#scene').screenshot({ path: `${SHOTS}smoke-${tag}-${shot++}.png` })
  }
  const after = (await info()).programs
  const hdr = await page.evaluate(() => (window as unknown as Hooks)['__hdr']!())
  console.log(`effects=${effects}  programs 暖機後 ${before} → 穿煙後 ${after}  __hdr=${JSON.stringify(hdr)}`)
  for (const e of errors) console.log('  ', e.slice(0, 300))
  await page.close()
}

async function main(): Promise<void> {
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  try {
    await run(browser, false)
    await run(browser, true)
  } finally {
    await browser.close()
  }
}

main().catch((e: unknown) => { console.error(e); throw e })
