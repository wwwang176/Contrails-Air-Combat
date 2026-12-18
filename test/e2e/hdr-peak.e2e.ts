/**
 * **半浮點畫面的亮度分布**：讀 `__hdrPeak()`，印出線性亮度超過 1、1.5、2.05、4 的像素數與
 * 最亮值。光暈的門檻與上限照這份數字定。**不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort             # 終端機一
 * npx vite-node test/e2e/hdr-peak.e2e.ts
 * ```
 *
 * 四組：
 * - 定格：受光面最亮能到多少（雪地、海面朝太陽的碎光、德 M4 的冬晨）——門檻的下界
 * - 爆炸：「海面」戰場投彈後定格，6 顆與 48 顆各量。加法疊出來的亮度隨張數暴增，上限照這個定
 * - 空戰：一場遭遇戰照常打，**每一幀**都取（短於 0.25 秒的槍焰、曳光彈抓得到），曳光彈與
 *   粒子分開量
 * - 雷雨：只留受光面，逐幀取 30 秒，看閃電照亮的表面會不會過門檻
 *
 * 逐幀讀回很慢，畫面用 960×540。
 */
import { chromium, type Browser, type Page } from 'playwright'

const URL = 'http://localhost:5190/'
const THRESHOLDS = [1, 1.5, 2.05, 4]

type Hooks = Record<string, (...a: unknown[]) => unknown>
interface Peak { pixels: number; over: number[]; maxLuminance: number; maxChannel: number; frames?: number }

const TERRAIN = { archipelago: 0, farmland: 2, rzhev: 7, sea: 8 } as const
const TOD = { dawn: 0, noon: 1, dusk: 2, night: 3, storm: 4 } as const

type Setup = { terrain: keyof typeof TERRAIN; tod: keyof typeof TOD } | { campaign: string; mission: string }

const hook = (page: Page, name: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([n, a]) => (window as unknown as Hooks)[n as string]!(...(a as unknown[])), [name, args] as const)

async function enter(browser: Browser, setup: Setup): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => console.log('   pageerror:', String(e).slice(0, 200)))
  await page.addInitScript(() => { localStorage.setItem('gfx.effects', '1') })
  await page.goto(URL)
  await page.click('[data-act="start"]')
  if ('terrain' in setup) {
    await page.click('[data-act="skirmish"]')
    await page.click('#sk-terrain button')
    await page.locator('#sk-option-list button').nth(TERRAIN[setup.terrain]).click()
    await page.click('#sk-tod button')
    await page.locator('#sk-option-list button').nth(TOD[setup.tod]).click()
    await page.click('#skirmish [data-act="fight"]')
  } else {
    await page.click('[data-act="mission"]')
    await page.click(`.campaign-card[data-campaign="${setup.campaign}"]`)
    await page.click(`[data-mission="${setup.mission}"]`)
    await page.click('#brief-go')
  }
  await page.waitForTimeout(6000)
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  await page.locator('button:has-text("了解")').click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(500)
  return page
}

function line(name: string, p: Peak): string {
  const pct = p.over.map((n, k) => `>${THRESHOLDS[k]} ${((n / p.pixels) * 100).toFixed(3)}%`).join('　')
  const frames = p.frames === undefined ? '' : `　（${p.frames} 幀）`
  return `${name.padEnd(24)} 最亮 ${p.maxLuminance.toFixed(2)}（通道 ${p.maxChannel.toFixed(2)}）　${pct}${frames}`
}

const peak = (page: Page): Promise<Peak> => hook(page, '__hdrPeak', THRESHOLDS) as Promise<Peak>

/** 每一幀都讀，`ms` 毫秒內各欄取最大 */
function frames(page: Page, ms: number): Promise<Peak> {
  return page.evaluate(([duration, thresholds]) => new Promise<Peak>((done) => {
    const read = (window as unknown as Hooks)['__hdrPeak']!
    const best: Peak = { pixels: 1, over: (thresholds as number[]).map(() => 0), maxLuminance: 0, maxChannel: 0, frames: 0 }
    const end = performance.now() + (duration as number)
    const tick = (): void => {
      const p = read(thresholds) as Peak
      best.pixels = p.pixels
      best.frames!++
      best.maxLuminance = Math.max(best.maxLuminance, p.maxLuminance)
      best.maxChannel = Math.max(best.maxChannel, p.maxChannel)
      p.over.forEach((n, i) => { best.over[i] = Math.max(best.over[i]!, n) })
      if (performance.now() < end) requestAnimationFrame(tick)
      else done(best)
    }
    requestAnimationFrame(tick)
  }), [ms, THRESHOLDS] as const)
}

const QUIET = { aircraft: false, particles: false, tracers: false, blastSparks: false, vortex: false, propDisc: false }

async function stills(browser: Browser): Promise<void> {
  // [偏航, 俯仰, 高度, 名稱]。偏航朝 (dx, dz) 是 atan2(−dx, −dz)
  const sets: [Setup, [number, number, number, string][]][] = [
    [{ terrain: 'archipelago', tod: 'noon' }, [[0, -10, 1500, '正午 遠眺'], [138, -53, 300, '正午 海面朝太陽']]],
    [{ terrain: 'archipelago', tod: 'dusk' }, [[227, -3, 800, '黃昏 對著太陽'], [227, -6, 300, '黃昏 海面朝太陽']]],
    [{ terrain: 'rzhev', tod: 'noon' }, [[0, -35, 500, '勒熱夫正午 雪地']]],
    [{ campaign: 'germany', mission: 'germany-m4' }, [[251, -20, 500, '德M4冬晨 朝太陽'], [71, -30, 500, '德M4冬晨 背太陽']]],
    [{ terrain: 'archipelago', tod: 'night' }, [[0, -10, 1200, '夜間 遠眺']]],
  ]
  for (const [setup, poses] of sets) {
    const page = await enter(browser, setup)
    await hook(page, '__gfx', QUIET)
    for (const [yaw, pitch, alt, name] of poses) {
      await hook(page, '__still', yaw, pitch, alt, 12.5)
      await page.waitForTimeout(500)
      console.log(line(name, await peak(page)))
    }
    await page.close()
  }
}

async function blasts(browser: Browser): Promise<void> {
  const runs: [keyof typeof TOD, number, number[]][] = [
    ['noon', 6, [30, 100, 200, 400]],
    ['noon', 48, [30, 100, 200, 400]],
    ['night', 6, [30, 100, 200, 400]],
  ]
  for (const [tod, n, waits] of runs) {
    const page = await enter(browser, { terrain: 'sea', tod })
    await hook(page, '__gfx', { aircraft: false, tracers: false, vortex: false, propDisc: false })
    await page.keyboard.press('KeyG')
    await page.waitForTimeout(500)
    for (const [i, wait] of waits.entries()) {
      // 「海面」戰場整片是水；每組挪 400 m 避開前一組的煙
      const x = i * 400
      // 前一組的 `__still` 把模擬停住了
      await hook(page, '__resume')
      await hook(page, '__godcam', x, 50, 120, 0, -18)
      await page.waitForTimeout(1500)
      await hook(page, '__bombs', n, 20, false, x, 0)
      await page.waitForTimeout(wait)
      await hook(page, '__still', 0, -18, 50, 12.5, x, 120)
      await page.waitForTimeout(300)
      console.log(line(`爆炸 ${tod} ${n} 顆 ${wait} ms`, await peak(page)))
    }
    await page.close()
  }
}

/** 照常打：玩家交給 AI 飛（I 鍵）。同一場依序量全部、只留曳光彈與槍焰、只留粒子 */
async function live(browser: Browser): Promise<void> {
  for (const tod of ['noon', 'night'] as const) {
    const page = await enter(browser, { terrain: 'archipelago', tod })
    await page.keyboard.press('KeyI')
    await page.waitForTimeout(3000)
    console.log(line(`空戰 ${tod} 全部`, await frames(page, 15000)))
    await hook(page, '__gfx', { particles: false, blastSparks: false, tracers: true })
    console.log(line(`空戰 ${tod} 只留曳光槍焰`, await frames(page, 15000)))
    await hook(page, '__gfx', { particles: true, blastSparks: true, tracers: false })
    console.log(line(`空戰 ${tod} 只留粒子`, await frames(page, 15000)))
    await page.close()
  }
}

/** 雷雨：只留受光面與天空，逐幀 30 秒 */
async function storm(browser: Browser): Promise<void> {
  const page = await enter(browser, { terrain: 'archipelago', tod: 'storm' })
  await page.keyboard.press('KeyI')
  await hook(page, '__gfx', QUIET)
  console.log(line('雷雨 受光面', await frames(page, 30000)))
  await page.close()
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
    await storm(browser)
  } finally {
    await browser.close()
  }
}

void main()
