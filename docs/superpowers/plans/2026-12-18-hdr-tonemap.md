# 畫面真實化第一步：實作計畫

SPEC：`docs/superpowers/specs/2026-12-18-hdr-tonemap-design.md`。分支 `feat/hdr-tonemap`。

預設值（負責人看畫面前先這樣做，之後可改）：膝蓋曲線 `k = 0.8`、曝光 1、「畫面效果」
預設關、抗鋸齒等量測。

## 檔案

| 檔案 | 內容 |
|---|---|
| `src/render/hdrChunks.ts`（新） | 兩個 chunk 覆寫的純函式＋`installHdrChunks()` |
| `src/render/hdrFrame.ts`（新） | 半浮點畫面、輸出趟材質、取樣數挑選、`draw`／`present` |
| `src/render/toneCurve.ts`（新） | 膝蓋曲線的 TS 版（測試用）與 GLSL 字串，兩者共用常數 |
| `src/render/quality.ts` | `readEffects`／`saveEffects`、`EFFECTS_LEVELS`、`DEFAULT_EFFECTS = false` |
| `src/render/scene.ts` | 依設定裝 chunk、決定 context 的 `antialias`、建畫面；`SceneContext.draw` |
| `src/main.ts`、`app/hangarFrame.ts`、`app/menuBackgroundFrame.ts` | 畫到畫布的地方改走 `ctx.draw` |
| `src/app/battleWarmup.ts`、`src/render/cameraSmoke.ts` | 暖機四步；煙場景的 `compile` |
| `src/ui/menuSettings.ts`、`index.html`、`src/i18n/{zh,en}.ts` | 「畫面效果」一列；重載的 hook 改成一次送兩項 |
| `test/unit/…` | 見各步 |
| `test/e2e/hdr-cost.e2e.ts`（新） | GPU 量測與截圖 |

## 步驟

### 1. 色調曲線（`toneCurve.ts`）

- `kneeCurve(x, k)`：`x ≤ k` 回 `x`；否則 `k + (1 − k)(1 − exp(−(x − k)/(1 − k)))`。
- `KNEE_GLSL`：同一條式子的 GLSL 函式 `hdrKnee(vec3 c, float k)`，逐通道。
- 測試（先紅）：膝點以下恆等、膝點處連續且斜率 1、單調、上限趨近 1、SPEC 表裡的三個數
  （1.0 → 0.926、sRGB 1.15 解碼後 → 0.989）。

### 2. chunk 覆寫（`hdrChunks.ts`）

- `hdrColorspaceFragment()`：回傳 `gl_FragColor = sRGBTransferOETF( gl_FragColor );`。
- `hdrFogPars(chunk)`：在 `uniform vec3 fogColor;` 後面插入編碼函式與 `#define fogColor`；
  找不到宣告就丟（three 升版改了 chunk 時不能靜默失效）。
- `installHdrChunks()`：可重複呼叫，裝過就跳過。
- 測試（先紅）：插入位置在宣告之後、原文其餘不變、`fog_fragment` 原文不動（`fog.ts`、
  `heightFog.ts`、`fireFog.ts` 的比對字串仍找得到）、找不到宣告時丟、重複呼叫只裝一次
  （測試結束還原 `ShaderChunk`）。
- **靜態檢查**（SPEC 驗收 5）：田地烘圖與海面逐面表的片段著色器字串不含
  `colorspace_fragment`。

### 3. 畫面與輸出趟（`hdrFrame.ts`）

- `pickSamples(supported: readonly number[], want: number): number`：取 `≤ want` 的最大支援值，
  沒有就 0。純函式、測試。
- 建好目標（與換取樣數）之後綁一次、查 `checkFramebufferStatus`；多重取樣不完整就退到 FXAA、
  取樣 0 再查一次。取樣清單只說格式支援，不保證顏色＋深度這個組合完整。
- `createHdrFrame(renderer)`：
  - `WebGLRenderTarget`，`HalfFloatType`、`depthBuffer: true`、`samples` 依 `pickSamples`。
  - 輸出材質：`ShaderMaterial`、`toneMapped: false`、不 include `colorspace_fragment`。片段：
    讀畫面（`aa === 'fxaa'` 時走 three `FXAAShader` 的 `ApplyFXAA`，拿掉它的 `main`）→
    `sRGBTransferEOTF` 解碼 → 乘曝光 → 曲線（`knee`／`neutral`／`aces`／`agx`，後三條用
    `ShaderChunk.tonemapping_pars_fragment` 原文提供的函式）→ `sRGBTransferOETF` 編碼。曲線與
    抗鋸齒用 define 切換，換的時候 `needsUpdate`。
  - `draw(scene, camera, after?)`：設目標、清除、畫場景、`after(renderer)`（鏡頭內的煙）、
    輸出趟畫到畫布、還原目標。
  - `setSize(w, h)`：跟著畫布的繪圖緩衝尺寸。
  - `setOptions({ curve, knee, exposure, aa, samples })`：量測與比較用。
  - 熱路徑不配置：`draw` 裡不 new。
- 單元測試只測純函式（`pickSamples`、FXAA 字串拿掉 `main` 後仍有 `ApplyFXAA`、片段字串不含
  `colorspace_fragment`）。畫面在瀏覽器驗（步驟 8）。

### 4. 設定與場景（`quality.ts`、`scene.ts`）

- `readEffects()`／`saveEffects()`：鍵 `gfx.effects`，讀寫包 try，預設 `false`。
- `createScene(canvas, timeOfDay, { effects })`：`effects` 由呼叫端給、預設 false。**只有遊戲
  本體（`main.ts`）傳 `readEffects()`**；工具頁也用 `createScene`，它們直接畫到畫布，讀到全域
  設定的話 chunk 會裝上卻沒有輸出趟（霧色被編兩次、畫布沒有抗鋸齒）。
  - 生效與否 = `effects && hdrSupported()`。`hdrSupported()` 在另一張離屏畫布上建
    WebGL2 context，查 `EXT_color_buffer_float`，查完 `WEBGL_lose_context` 釋放 —— 遊戲的
    context 建立時就要知道 `antialias` 給什麼，查不能等它建好。
  - 生效：context `antialias: false`、`installHdrChunks()`、建 `hdrFrame`；`resize` 一併
    `setSize`。不生效：與現在完全相同。
  - `SceneContext.draw(scene, camera, after?)`：關的時候就是 `renderer.render(scene, camera)`
    接著 `after?.(renderer)`，與現在的呼叫逐字相同。
  - `SceneContext.effects: boolean`（實際生效的）。
- 測試：`readEffects` 的預設、壞值、`localStorage` 拋例外。

### 5. 畫到畫布的五個地方改走 `ctx.draw`

- `main.ts:1825`、`:2378`：關的時候照舊 `renderer.render` 再 `cameraSmoke.render`；開的時候
  開場就 `cameraSmoke.attach(ctx.scene)`（兩個物件掛進主場景、`renderOrder` 排最後），
  `cameraSmoke.render` 變成不做事，只呼叫 `ctx.draw(ctx.scene, ctx.camera)`（見 SPEC「鏡頭內的煙」）。
- `main.ts:2388`、`app/hangarFrame.ts:15`、`app/menuBackgroundFrame.ts:73`：`ctx.draw(scene, camera)`。

### 6. 暖機（`battleWarmup.ts`、`cameraSmoke.ts`）

- `cameraSmoke.compile(renderer)`：暫時打開體積煙、`compileAsync` 自己的場景、還原。**兩條路
  都呼叫。**
- `warmBattleGraphics` 拿 `ctx.hdr`（可能是 null）：有的話先 `setRenderTarget(target)` 再
  `compileAsync` 與強制繪製；接著編煙；最後 `ctx.draw` 一次（輸出趟上畫布）再對畫布
  `readPixels`。
- 測試：沿用既有暖機測試（若有）；煙的 `compile` 用假 renderer 驗「體積煙打開、編完還原」。

### 7. 設定頁

- `index.html` 加一列（在抗鋸齒下面），`settings.effects`：中文「畫面效果」、英文
  「Visual effects」。選項沿用 `common.on`／`common.off`。
- `menu.ts` 組裝新欄位的元素傳給 `createMenuSettings`；`test/e2e/menu-pages.fixture.ts` 的 hook
  一併改名。
- `menuSettings`：草稿／已生效兩份；`applySettings` 兩項任一有變就先問重載；`commitReload`
  最後呼叫 `hooks.onReload(aa, effects)`（取代 `onAntialias`）。`main.ts` 存兩項再重載。
- 裝置不支援時這一列「開」按不下去（`disabled`）。
- 測試：改既有 `menu-settings.test.ts` 的 `onAntialias` 為 `onReload`；新增「只改畫面效果也要
  先問」「取消重載時兩項都回到已生效的值」，以及「只改畫面效果確認」「兩項一起改確認」各斷言
  `onReload` 的**兩個參數**。

### 8. 量測與截圖（`test/e2e/hdr-cost.e2e.ts`）

- 量測出口：`main.ts` 的 `__hdr(options)` 轉給 `hdrFrame.setOptions`（開的時候才有）。
- 照 SPEC「量測」：上帝視角釘鏡頭、等植被、GPU timer query、同頁輪流切 A4／A2／B／C；跨頁
  交錯比「關」與「開」。
- 截圖：七個時段 × 三個鏡頭，開與關；Neutral、ACES 拍正午與黃昏；A 與 B 的遠處敵機特寫。
- 量完把數字補回 SPEC，選定「抗鋸齒 開」對應 A 或 B。

### 9. 驗收（SPEC 驗收 1–7）

- `pixel-identical.e2e.ts`：main 兩次量漂移、分支「關」一次。只擷取 `#scene` —— `#hud-mask`
  畫著暫停前的標記，`__still` 不重畫它，整頁截圖會把場次差異混進來。
- 開與關的靜態場景逐像素比、`blast-sheet` 逐格表並排。爆炸工具頁接受 `?effects=1`：
  `createScene` 帶 `effects: true`、逐格擷取改走 `ctx.draw`，逐格表才真的經過半浮點畫面與曲線。
- 開、關各一場戰鬥穿過煙：主控台沒有 shader error、`programs.length` 暖機後不增加。
- `npx tsc --noEmit` 對照動工前的基準。
- 相關單元測試；合併前整套。

## 不在這份計畫

光暈、燈點、反射、速度模糊；混色改線性；工具頁。
