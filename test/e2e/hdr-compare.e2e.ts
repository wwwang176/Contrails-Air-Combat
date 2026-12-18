/**
 * **色調曲線的四格對照**：多個時段與地形，各拍「關／膝蓋曲線／Neutral／ACES」，在瀏覽器裡
 * 拼成一張 2×2 對照圖。ACES 用曝光 0.95。**不由 vitest 執行**（副檔名 `.e2e.ts`）。
 *
 * ```
 * npx vite --port 5190 --strictPort               # 終端機一
 * npx vite-node test/e2e/hdr-compare.e2e.ts       # 對照圖寫到 .shots/hdr-compare/
 * ```
 *
 * 每個場景開、關各一頁（畫面效果只在建 renderer 時讀）。開的那一頁定格之後輪流換曲線，
 * 三條曲線拍的是同一格畫面。
 *
 * 爆炸場景：上帝視角擺好鏡頭再投彈，等 `wait` 毫秒後定格。關與開是兩頁，定格的時刻差
 * 幾幀，火球的形狀不會完全一樣；三條曲線之間是同一格。
 *
 * 鏡頭一律朝北（−Z），`__godcam` 與 `__still` 的偏航在這個方向上一致。
 */
import { writeFileSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright'

const URL = 'http://localhost:5190/'
const SHOTS = '.shots/hdr-compare/'

type Hooks = Record<string, (...a: unknown[]) => unknown>

/** 遭遇戰「戰場」選單的順序 */
const TERRAIN = { archipelago: 0, farmland: 2, rzhev: 7, sea: 8 } as const
/** 遭遇戰「時段」選單的順序 */
const TOD = { dawn: 0, noon: 1, dusk: 2, night: 3, storm: 4 } as const

/** [偏航, 俯仰, 高度, 名稱] */
type Pose = [number, number, number, string]

interface Scene {
  name: string
  terrain: keyof typeof TERRAIN
  tod: keyof typeof TOD
  poses: Pose[]
  /** 有爆炸：投彈後等幾毫秒定格（每個值一組） */
  blastWaits?: number[]
}

const SCENES: Scene[] = [
  { name: 'dawn', terrain: 'archipelago', tod: 'dawn', poses: [[141, -3, 800, 'sun'], [0, -10, 1500, 'away']] },
  { name: 'dusk', terrain: 'archipelago', tod: 'dusk', poses: [[227, -3, 800, 'sun'], [0, -10, 1500, 'away']] },
  { name: 'storm', terrain: 'archipelago', tod: 'storm', poses: [[0, -10, 1500, 'horizon']] },
  { name: 'farmland', terrain: 'farmland', tod: 'noon', poses: [[0, -35, 500, 'ground'], [0, -8, 1200, 'horizon']] },
  { name: 'rzhev', terrain: 'rzhev', tod: 'noon', poses: [[0, -35, 500, 'ground'], [0, -8, 1200, 'horizon']] },
  { name: 'night', terrain: 'farmland', tod: 'night', poses: [[0, -10, 1200, 'horizon']] },
  { name: 'blast-noon', terrain: 'sea', tod: 'noon', poses: [], blastWaits: [150, 500] },
  { name: 'blast-night', terrain: 'sea', tod: 'night', poses: [], blastWaits: [150, 500] },
]

const CURVES: { tag: string; label: string; opts: Record<string, unknown> }[] = [
  { tag: 'knee', label: '開・膝蓋曲線', opts: { curve: 'knee', exposure: 1 } },
  { tag: 'neutral', label: '開・Neutral', opts: { curve: 'neutral', exposure: 1 } },
  { tag: 'aces', label: '開・ACES（曝光 0.95）', opts: { curve: 'aces', exposure: 0.95 } },
]

const hook = (page: Page, name: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([n, a]) => (window as unknown as Hooks)[n as string]!(...(a as unknown[])), [name, args] as const)

async function enter(browser: Browser, scene: Scene, effects: boolean): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.log('   console:', m.text().slice(0, 200)) })
  page.on('pageerror', (e) => console.log('   pageerror:', String(e).slice(0, 200)))
  await page.addInitScript((on: boolean) => { localStorage.setItem('gfx.effects', on ? '1' : '0') }, effects)
  await page.goto(URL)
  await page.click('[data-act="start"]')
  await page.click('[data-act="skirmish"]')
  await page.click('#sk-terrain button')
  await page.locator('#sk-option-list button').nth(TERRAIN[scene.terrain]).click()
  await page.click('#sk-tod button')
  await page.locator('#sk-option-list button').nth(TOD[scene.tod]).click()
  const picked = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#sk-terrain button, #sk-tod button'), (b) => b.getAttribute('aria-label')).join(' ／ '))
  console.log(`  ${scene.name} effects=${effects}：${picked}`)
  await page.click('#skirmish [data-act="fight"]')
  await page.waitForTimeout(6000)
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  await page.locator('button:has-text("了解")').click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(500)
  await page.addStyleTag({ content: '#hud, #hud-mask, #perf { display: none !important }' })
  return page
}

const file = (scene: string, pose: string, tag: string): string => `${SHOTS}${scene}-${pose}-${tag}.png`

async function shootScene(browser: Browser, scene: Scene, effects: boolean): Promise<void> {
  const page = await enter(browser, scene, effects)
  const tags = effects ? CURVES : [{ tag: 'off', label: '', opts: {} }]
  const shootCurves = async (pose: string): Promise<void> => {
    for (const c of tags) {
      if (effects) await hook(page, '__hdr', c.opts)
      await page.waitForTimeout(400)
      await page.locator('#scene').screenshot({ path: file(scene.name, pose, c.tag) })
    }
  }
  if (scene.blastWaits === undefined) {
    await hook(page, '__gfx', { aircraft: false, particles: false, tracers: false, vortex: false, propDisc: false })
    for (const [yaw, pitch, alt, pose] of scene.poses) {
      await hook(page, '__still', yaw, pitch, alt, 12.5)
      await shootCurves(pose)
    }
  } else {
    await hook(page, '__gfx', { aircraft: false, tracers: false, vortex: false, propDisc: false })
    await page.keyboard.press('KeyG')
    await page.waitForTimeout(500)
    for (const [i, wait] of scene.blastWaits.entries()) {
      // 每組挪 400 m 避開前一組的煙；挪太遠鏡頭會落到島上
      const x = i * 400
      // 「海面」戰場整片是水（沒有樹林與島擋、地面高度是 0），鏡頭在南方 120 m、高 50 m
      // 前一組的 `__still` 把模擬停住了
      await hook(page, '__resume')
      await hook(page, '__godcam', x, 50, 120, 0, -18)
      await page.waitForTimeout(1500)
      await hook(page, '__bombs', 6, 20, false, x, 0)
      await page.waitForTimeout(wait)
      await hook(page, '__still', 0, -18, 50, 12.5, x, 120)
      await shootCurves(`t${wait}`)
    }
  }
  await page.close()
}

/** 2×2 對照圖：左上關、右上膝蓋、左下 Neutral、右下 ACES */
async function grid(browser: Browser, scene: string, pose: string): Promise<void> {
  const page = await browser.newPage()
  const { readFileSync } = await import('node:fs')
  const cells = [{ tag: 'off', label: '關（現在）' }, ...CURVES].map((c) => ({
    label: c.label,
    src: `data:image/png;base64,${readFileSync(file(scene, pose, c.tag)).toString('base64')}`,
  }))
  const url = await page.evaluate(async (list) => {
    const imgs = await Promise.all(list.map(async (c) => { const i = new Image(); i.src = c.src; await i.decode(); return i }))
    const w = imgs[0]!.width / 2
    const h = imgs[0]!.height / 2
    const cv = document.createElement('canvas')
    cv.width = w * 2
    cv.height = h * 2
    const g = cv.getContext('2d')!
    g.font = '26px "Microsoft JhengHei", sans-serif'
    imgs.forEach((img, k) => {
      const x = (k % 2) * w
      const y = Math.floor(k / 2) * h
      g.drawImage(img, x, y, w, h)
      const tw = g.measureText(list[k]!.label).width
      g.fillStyle = '#000'
      g.fillRect(x, y, tw + 24, 40)
      g.fillStyle = '#fff'
      g.fillText(list[k]!.label, x + 12, y + 29)
    })
    return cv.toDataURL('image/png')
  }, cells)
  writeFileSync(`${SHOTS}compare-${scene}-${pose}.png`, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
  await page.close()
}

async function main(): Promise<void> {
  const { mkdirSync } = await import('node:fs')
  mkdirSync(SHOTS, { recursive: true })
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  try {
    for (const scene of SCENES) {
      await shootScene(browser, scene, false)
      await shootScene(browser, scene, true)
      const poses = scene.blastWaits === undefined ? scene.poses.map((p) => p[3]) : scene.blastWaits.map((w) => `t${w}`)
      for (const pose of poses) await grid(browser, scene.name, pose)
    }
  } finally {
    await browser.close()
  }
}

void main()
