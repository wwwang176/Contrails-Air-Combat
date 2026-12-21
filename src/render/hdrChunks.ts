import { ShaderChunk } from 'three'

/**
 * # 畫面效果的 chunk 覆寫
 *
 * 畫面效果開著時，場景畫進半浮點畫面（`hdrFrame.ts`），畫面裡存的是 **sRGB 編碼值**，
 * 與畫到畫布時每個片段寫出的值相同。three 0.180 畫進一般渲染目標時輸出色彩空間固定是
 * 線性（`WebGLPrograms.js` 的 `outputColorSpace`），所以要改兩個 chunk：
 *
 * - `colorspace_fragment`：固定做 sRGB 編碼。畫布路徑的 `linearToOutputTexel` 就是同一支
 *   函式乘一個單位矩陣，寫出的值相同。霧、接在 `dithering_fragment` 後面的補丁、混色都
 *   照舊在 sRGB 值上做。
 * - `fog_pars_fragment`：three 在 CPU 端依目標換算 `fogColor`，畫布拿到 sRGB、渲染目標拿到
 *   線性（`UniformsUtils.getUnlitUniformColorSpace`）。在著色器裡編碼一次，與畫布路徑的值
 *   相同；少了這一步，遠景的霧整片變暗。
 *
 * 【只在畫面效果開著時裝】關的時候畫布路徑不經過這裡，與裝之前逐位元相同。
 *
 * 【一定要在第一次編譯前裝】three 的程式快取不看 chunk 的內容，裝之前編好的程式不會重編。
 *
 * 【畫進內部目標的著色器不能 include `colorspace_fragment`】覆寫對所有程式都生效：田地
 * 烘圖、海面逐面表這類存資料的目標，被編碼成 sRGB 就錯了。
 */

/** 開著時的 `colorspace_fragment` */
export const HDR_COLORSPACE_FRAGMENT = /* glsl */ `
gl_FragColor = sRGBTransferOETF( gl_FragColor );
`

const FOG_DECL = 'uniform vec3 fogColor;'

/** 接在霧色宣告後面：編碼函式讀原本的 uniform，之後的 `fogColor` 都換成它的回傳值 */
const FOG_ENCODE = /* glsl */ `
	vec3 hdrFogColor() { return sRGBTransferOETF( vec4( fogColor, 1.0 ) ).rgb; }
	#define fogColor hdrFogColor()
`

/**
 * 在 `fog_pars_fragment` 的霧色宣告之後插入編碼。`fog_fragment` 的原文不動，比對字串的
 * 補丁（`fog.ts`、`heightFog.ts`、`fireFog.ts`）照樣套得上。找不到宣告就丟 —— three 升版
 * 改了 chunk 時，靜默失效的症狀是遠景變暗，沒有東西會紅
 */
export function hdrFogPars(chunk: string): string {
  const at = chunk.indexOf(FOG_DECL)
  if (at < 0) throw new Error('hdrChunks：找不到 fogColor 的宣告')
  const end = at + FOG_DECL.length
  return chunk.slice(0, end) + FOG_ENCODE + chunk.slice(end)
}

/** 改寫 three 的 chunk。可以重複呼叫 */
export function installHdrChunks(): void {
  if (ShaderChunk.colorspace_fragment === HDR_COLORSPACE_FRAGMENT) return
  ShaderChunk.colorspace_fragment = HDR_COLORSPACE_FRAGMENT
  ShaderChunk.fog_pars_fragment = hdrFogPars(ShaderChunk.fog_pars_fragment)
}
