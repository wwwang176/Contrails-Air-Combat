/**
 * **畫面效果的對照截圖**：同一組定格鏡頭，畫面效果關、開各拍一輪。
 * **不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort             # 終端機一
 * npx vite-node test/e2e/hdr-look.e2e.ts        # 截圖寫到 .shots/hdr/
 * ```
 *
 * 開與關是兩個分頁（設定只在建 renderer 時讀），各自進遭遇戰、定格、關掉不可重現的
 * 東西（飛機、粒子、曳光彈）。植被留著：要看的就是整個畫面。
 *
 * 每一頁也印出主控台錯誤（著色器編不過會在這裡）與 `__hdr()` 的實際設定。
 *
 * 爆炸逐格表（`/tools/blast.html` 的 `__blastProbe.sheet`，固定 dt 推進）也是關、開各一張：
 * 膝蓋曲線只動超過 0.8 的亮度，爆炸的火球是畫面上最亮的地方。
 */
import { writeFileSync } from 'node:fs'
import { chromium, type Browser } from 'playwright'

const URL = 'http://localhost:5190/'
const SHOTS = '.shots/hdr/'

/** 時段（遭遇戰設定頁 `sk-tod` 的按鈕順序） */
const TIMES = ['noon']

/** [偏航, 俯仰, 高度, 名稱] */
const POSES: [number, number, number, string][] = [
  [0, -10, 1500, 'horizon'],
  [180, -10, 1500, 'sun'],
  [90, -45, 600, 'ground'],
]

type Hooks = Record<string, (...a: unknown[]) => unknown>

async function shootSet(browser: Browser, effects: boolean, curves: string[]): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`) })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript((on: boolean) => { localStorage.setItem('gfx.effects', on ? '1' : '0') }, effects)
  await page.goto(URL)
  await page.click('[data-act="start"]')
  await page.click('[data-act="skirmish"]')
  await page.click('#skirmish [data-act="fight"]')
  await page.waitForTimeout(6000)
  await page.keyboard.press('Space')            // 跳過開場運鏡（它的黑邊會蓋住畫面）
  await page.waitForTimeout(1000)
  await page.addStyleTag({ content: '#hud, #hud-mask { display: none !important }' })
  await page.keyboard.press('F3')
  const hdr = await page.evaluate(() => (window as unknown as Hooks)['__hdr']!())
  console.log(`effects=${effects}`, JSON.stringify(hdr))
  await page.evaluate(() => (window as unknown as Hooks)['__gfx']!({
    aircraft: false, particles: false, tracers: false, vortex: false, propDisc: false,
  }))
  const tag = effects ? 'on' : 'off'
  for (const curve of effects ? curves : ['-']) {
    if (effects) await page.evaluate((c) => (window as unknown as Hooks)['__hdr']!({ curve: c }), curve)
    for (const [yaw, pitch, alt, name] of POSES) {
      await page.evaluate(([y, p, a]) => (window as unknown as Hooks)['__still']!(y, p, a, 12.5), [yaw, pitch, alt])
      await page.waitForTimeout(400)
      const suffix = effects ? `-${curve}` : ''
      await page.locator('#scene').screenshot({ path: `${SHOTS}${name}-${tag}${suffix}.png` })
    }
  }
  for (const e of errors) console.log('  ', e.slice(0, 400))
  await page.close()
}

/**
 * [種類, 地形按鈕序號, 當量, 檔名]。按鈕順序見 `tools/blast.ts` 的 `terrainTabs`：
 * 0 海面、1 群島、2 內陸、3 洛伊納、4 波爾塔瓦。陸上拍波爾塔瓦：內陸的鏡頭會落在樹裡
 */
const BLASTS: [string, number, number, string][] = [
  ['land', 4, 1, 'blast-land'],
  ['land', 4, 4, 'blast-land-4x'],
  ['water', 0, 4, 'blast-water-4x'],
]

interface BlastProbe {
  setYield(y: number): void
  setTextured(v: boolean): void
  setGlow(v: boolean): void
  sheet(k: string, style: string, frames: number, dt: number, cols: number, w: number, h: number): string
}

async function blastSheets(browser: Browser, effects: boolean): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${URL}tools/blast.html?effects=${effects ? 1 : 0}`)
  await page.waitForTimeout(4000)
  for (const [kind, terrain, yieldX, file] of BLASTS) {
    await page.click(`#terrain button >> nth=${terrain}`)
    await page.waitForTimeout(3500)
    const url = await page.evaluate(([k, y]) => {
      const p = (window as unknown as Record<string, BlastProbe>)['__blastProbe']!
      p.setTextured(true)
      p.setGlow(true)
      p.setYield(y as number)
      return p.sheet(k as string, 'chunks', 16, 0.1, 4, 400, 225)
    }, [kind, yieldX])
    const bin = atob(url.slice(url.indexOf(',') + 1))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    writeFileSync(`${SHOTS}${file}-${effects ? 'on' : 'off'}.png`, bytes)
    await page.waitForTimeout(400)
  }
  console.log(`blast effects=${effects}  console 錯誤 ${errors.length} 則`)
  for (const e of errors) console.log('  ', e.slice(0, 300))
  await page.close()
}

async function main(): Promise<void> {
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  try {
    void TIMES
    await shootSet(browser, false, [])
    await shootSet(browser, true, ['knee', 'neutral', 'aces'])
    await blastSheets(browser, false)
    await blastSheets(browser, true)
  } finally {
    await browser.close()
  }
}

void main()
