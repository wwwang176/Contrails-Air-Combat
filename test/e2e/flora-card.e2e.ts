/**
 * **遠處那三個點池，用畫出來的像素驗。**
 *
 * ```
 * node node_modules/vite/bin/vite.js --port 5190                       # 終端機一
 * node node_modules/vite-node/vite-node.mjs test/e2e/flora-card.e2e.ts # 終端機二
 * ```
 *
 * 【為什麼一定要渲染】點的大小是 `gl_PointSize` 照畫面高算的，算錯時照樣編得過 ——
 * `glsl-compile.e2e.ts` 只編譯不執行。
 *
 * 【為什麼不用 headless】無頭 chromium 走 SwiftShader 的軟體實作。這一條量
 * 的是像素數與亮度，軟體實作其實夠用，但與其他 e2e 維持同一個口徑。
 */
import { chromium } from 'playwright'

const URL = 'http://localhost:5190/'
interface Shot {
  pixels: number
  width: number
  height: number
  r: number
  g: number
  b: number
}

function ok(name: string, pass: boolean, detail: string): boolean {
  console.log(`  ${pass ? '通過' : '失敗'}  ${name.padEnd(30)} ${detail}`)
  return pass
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ headless: false })
  let allPass = true
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(URL)
    // 【用 addScriptTag 不用 page.evaluate 裡的 import()】vite-node 會把
    // evaluate 裡的動態 import 改寫成 SSR 版本，在瀏覽器裡不存在
    await page.addScriptTag({ type: 'module', url: '/test/e2e/fixtures/card-probe.ts' })
    await page.waitForFunction(() => '__cardShot' in window)

    const shot = async (
      az: number, pitch: number, dist: number, dpr: number = 1,
    ): Promise<Shot> =>
      page.evaluate(
        (q: readonly number[]) =>
          (window as unknown as
            Record<string, (a: number, b: number, c: number, d: number) => Shot>)
            ['__cardShot']!(q[0]!, q[1]!, q[2]!, q[3]!),
        [az, pitch, dist, dpr],
      )

    // ── 大小 ──────────────────────────────────────────
    // 點貼的是同一株樹的照片：高度乘距離，兩級必須一樣
    const card = await shot(30, 0, 2500)
    for (const d of [4000, 6000]) {
      const s = await shot(30, 0, d)
      const want = (card.height * 2500) / d
      allPass = ok(`${d} m 的點與照片板子一樣高`, Math.abs(s.height - want) <= 2,
        `${s.height} 對 ${want.toFixed(1)} px`) && allPass
    }

    // ── DPR ───────────────────────────────────────────
    // 點的大小照正在畫的那張圖的像素高算；拿 CSS 高的話，DPR = 2 的螢幕上點只有一半大
    const one = await shot(30, 0, 4000, 1)
    const two = await shot(30, 0, 4000, 2)
    console.log(`    DPR 1 ${one.width} px　DPR 2 ${two.width} px`)
    allPass = ok('DPR 2 的點是 DPR 1 的兩倍大', Math.abs(two.width - one.width * 2) <= 2,
      `${two.width} 對 ${one.width * 2}`) && allPass

    // ── 俯視 ──────────────────────────────────────────
    const level = await shot(45, 0, 5000)
    const down = await shot(45, -85, 5000)
    console.log(`    平視 ${level.pixels} 個像素　俯角 −85° ${down.pixels} 個像素`)
    allPass = ok('俯視時點沒有消失', down.pixels > level.pixels * 0.7,
      `${down.pixels} 對 ${level.pixels}`) && allPass

    // ── 跨門檻的亮度 ──────────────────────────────────
    // 【POINT_NEAR = 3000，但 LOD 是按格心算的】格心離樹最遠 177 m，所以
    // 3,100 m 那一發其實還是照片 —— 兩邊都取照片的話這一條是空操作
    //
    // 【每個方位都要接得上】fixture 用正午的燈，太陽在 (−0.4, 0.8, 0.45)：眼睛在方位
    // 139° 是迎著太陽看、−41° 是背著、49° 是側光
    const lum = (s: Shot): number => 0.2126 * s.r + 0.7152 * s.g + 0.0722 * s.b
    const views: readonly [string, number, number][] = [
      ['迎光', 139, -10], ['側光', 49, -10], ['背光', -41, -10], ['斜側光', 30, -10], ['俯視', 139, -60],
    ]
    for (const [name, az, pitch] of views) {
      const mid = await shot(az, pitch, 2500)
      const pt = await shot(az, pitch, 3600)
      const lm = lum(mid)
      const lp = lum(pt)
      console.log(`    ${name.padEnd(4)} 照片 ${lm.toFixed(1)}　點 ${lp.toFixed(1)}`)
      allPass = ok(`${name}過門檻時亮度接得上`, Math.abs(lp - lm) < lm * 0.08,
        `差 ${(((lp - lm) / lm) * 100).toFixed(1)}%`) && allPass
    }

    console.log(`\n  console 錯誤 ${errors.length} 則`)
    for (const e of errors) console.log('    ' + e)
    if (errors.length > 0) allPass = false
  } finally {
    await browser.close()
  }
  console.log(allPass ? '\n  全部通過\n' : '\n  有項目失敗\n')
  // 【不用 process】專案不引 @types/node
  if (!allPass) throw new Error('點池沒有通過')
}

main().catch((e: unknown) => { console.error(e); throw e })
