/**
 * **半浮點畫面的亮度分布**：各場景定格後讀 `__hdrPeak()`，印出線性亮度超過 1、1.5、2.05、4
 * 的像素數與最亮值；再讓一場遭遇戰照常打 20 秒，每 0.25 秒取一次，記錄過程中的最大值。
 * 光暈的門檻與上限照這份數字定。**不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort             # 終端機一
 * npx vite-node test/e2e/hdr-peak.e2e.ts
 * ```
 */
import { chromium, type Browser, type Page } from 'playwright'

const URL = 'http://localhost:5190/'
const THRESHOLDS = [1, 1.5, 2.05, 4]

type Hooks = Record<string, (...a: unknown[]) => unknown>
interface Peak { pixels: number; over: number[]; maxLuminance: number; maxChannel: number }

const TERRAIN = { archipelago: 0, farmland: 2, rzhev: 7, sea: 8 } as const
const TOD = { dawn: 0, noon: 1, dusk: 2, night: 3, storm: 4 } as const

const hook = (page: Page, name: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([n, a]) => (window as unknown as Hooks)[n as string]!(...(a as unknown[])), [name, args] as const)

async function enter(browser: Browser, terrain: keyof typeof TERRAIN, tod: keyof typeof TOD): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => console.log('   pageerror:', String(e).slice(0, 200)))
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
  return page
}

function line(name: string, p: Peak): string {
  const pct = p.over.map((n, k) => `>${THRESHOLDS[k]} ${((n / p.pixels) * 100).toFixed(3)}%（${n}）`).join('　')
  return `${name.padEnd(22)} 最亮 ${p.maxLuminance.toFixed(2)}（通道 ${p.maxChannel.toFixed(2)}）　${pct}`
}

const peak = (page: Page): Promise<Peak> => hook(page, '__hdrPeak', THRESHOLDS) as Promise<Peak>

async function stills(browser: Browser): Promise<void> {
  const sets: [keyof typeof TERRAIN, keyof typeof TOD, [number, number, number, string][]][] = [
    ['archipelago', 'noon', [[0, -10, 1500, '正午 遠眺'], [138, 20, 1500, '正午 對著太陽']]],
    ['archipelago', 'dusk', [[227, -3, 800, '黃昏 對著太陽']]],
    ['archipelago', 'dawn', [[141, -3, 800, '清晨 對著太陽']]],
    ['rzhev', 'noon', [[0, -35, 500, '勒熱夫 雪地']]],
    ['archipelago', 'night', [[0, -10, 1200, '夜間 遠眺']]],
  ]
  for (const [terrain, tod, poses] of sets) {
    const page = await enter(browser, terrain, tod)
    await hook(page, '__gfx', { aircraft: false, particles: false, tracers: false, vortex: false, propDisc: false })
    for (const [yaw, pitch, alt, name] of poses) {
      await hook(page, '__still', yaw, pitch, alt, 12.5)
      await page.waitForTimeout(500)
      console.log(line(name, await peak(page)))
    }
    await page.close()
  }
}

async function blasts(browser: Browser): Promise<void> {
  for (const tod of ['noon', 'night'] as const) {
    const page = await enter(browser, 'sea', tod)
    await hook(page, '__gfx', { aircraft: false, tracers: false, vortex: false, propDisc: false })
    await page.keyboard.press('KeyG')
    await page.waitForTimeout(500)
    for (const [i, wait] of [50, 150, 300, 600, 1200].entries()) {
      // 每組挪 400 m 避開前一組的煙；挪太遠鏡頭會落到島上
      const x = i * 400
      // 前一組的 `__still` 把模擬停住了
      await hook(page, '__resume')
      await hook(page, '__godcam', x, 50, 120, 0, -18)
      await page.waitForTimeout(1500)
      await hook(page, '__bombs', 6, 20, false, x, 0)
      await page.waitForTimeout(wait)
      await hook(page, '__still', 0, -18, 50, 12.5, x, 120)
      await page.waitForTimeout(300)
      console.log(line(`爆炸 ${tod} ${wait} ms`, await peak(page)))
    }
    await page.close()
  }
}

/** 照常打：玩家交給 AI 飛（I 鍵），每 0.25 秒取一次 */
async function live(browser: Browser): Promise<void> {
  for (const tod of ['noon', 'night'] as const) {
    const page = await enter(browser, 'archipelago', tod)
    await page.keyboard.press('KeyI')
    const best: Peak = { pixels: 1, over: THRESHOLDS.map(() => 0), maxLuminance: 0, maxChannel: 0 }
    let frames = 0
    for (let k = 0; k < 80; k++) {
      await page.waitForTimeout(250)
      const p = await peak(page)
      frames++
      best.pixels = p.pixels
      best.maxLuminance = Math.max(best.maxLuminance, p.maxLuminance)
      best.maxChannel = Math.max(best.maxChannel, p.maxChannel)
      p.over.forEach((n, i) => { best.over[i] = Math.max(best.over[i]!, n) })
    }
    console.log(line(`空戰 ${tod}（${frames} 格取最大）`, best))
    await page.close()
  }
}

async function main(): Promise<void> {
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  try {
    await stills(browser)
    await blasts(browser)
    await live(browser)
  } finally {
    await browser.close()
  }
}

void main()
