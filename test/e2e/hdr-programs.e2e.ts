/**
 * **畫面效果的著色器檢查**：開、關各進一場內陸遭遇戰，用 `__bombs` 在鏡頭旁炸出煙，
 * 上帝視角穿過去。比對進到戰鬥畫面那一刻與穿過煙之後的 `renderer.info.programs.length`，以及主控台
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
  const info = (): Promise<{ programs: number; names: string[] }> =>
    page.evaluate(() => (window as unknown as Hooks)['__renderInfo']!() as { programs: number; names: string[] })
  await page.waitForTimeout(6000)
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  // 教學卡會把遊戲停住
  await page.locator('button:has-text("了解")').click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(500)
  // 基準在開場跑完之後取：海面、地形、植被、尾流的 program 在戰鬥頭幾幀才編（兩種模式都是），
  // 這裡守的是投彈才出現的爆炸、火、火花、光暈材質有沒有被暖機帶到
  const start = await info()
  const before = start.programs
  await page.keyboard.press('KeyG')
  await page.waitForTimeout(500)
  const tag = effects ? 'on' : 'off'
  const godcam = (x: number, y: number, z: number, pitch: number): Promise<unknown> =>
    page.evaluate(([a, b, c, p]) => (window as unknown as Hooks)['__godcam']!(a, b, c, 0, p), [x, y, z, pitch])
  // 爆炸的煙只維持幾秒：鏡頭先擺好再投彈。原點的海面上，地面高度是 0
  // 一、遠看：南方 150 m、高 40 m，朝北（−Z）看彈著區
  await godcam(0, 40, 150, -12)
  await page.waitForTimeout(600)
  const bombs = await page.evaluate(() => (window as unknown as Hooks)['__bombs']!(16, 15, false, 0, 0))
  console.log('  __bombs', JSON.stringify(bombs))
  await page.waitForTimeout(500)
  await page.locator('#scene').screenshot({ path: `${SHOTS}smoke-${tag}-far.png` })
  // 二、鏡頭進煙裡：投第二輪、鏡頭放在彈著中心
  await godcam(0, 8, 0, 0)
  await page.waitForTimeout(300)
  await page.evaluate(() => (window as unknown as Hooks)['__bombs']!(16, 10, false, 0, 0))
  await page.waitForTimeout(500)
  await page.locator('#scene').screenshot({ path: `${SHOTS}smoke-${tag}-inside.png` })
  const end = await info()
  const after = end.programs
  const added = end.names.slice(start.names.length)
  const hdr = await page.evaluate(() => (window as unknown as Hooks)['__hdr']!())
  const shaderErrors = errors.filter((e) => e.includes('Shader Error') || e.includes('THREE.WebGLProgram'))
  const ok = after === before && shaderErrors.length === 0
  console.log(`effects=${effects}  programs 暖機後 ${before} → 穿煙後 ${after}  Shader Error ${shaderErrors.length}`
    + `  ${ok ? '通過' : '失敗'}  __hdr=${JSON.stringify(hdr)}`)
  if (added.length > 0) console.log('  後來才編的：', added.join(', '))
  for (const e of errors) console.log('  ', e.slice(0, 300))
  if (!ok) process.exitCode = 1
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
