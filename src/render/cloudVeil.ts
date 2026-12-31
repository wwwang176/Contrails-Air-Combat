import type { Texture } from 'three'

/**
 * 煙被前面的雲遮掉多少。
 *
 * 雲每個像素只記得一個平均距離與不透明度，而且比煙早畫。【煙一定要自己乘這個】少了它，薄雲後面的煙
 * 會整根疊在雲前面，伸進濃雲的煙會被深度切出一道硬邊
 */
export const cloudVeil = {
  uCloudFar: { value: null as Texture | null },
  /** 沒有立體雲的時候是 0：那張圖還留著上一次的雲 */
  uCloudOn: { value: 0 },
}

/** 雲的平均距離前後多遠之內慢慢遮掉，m */
const SOFT = 70

/**
 * `cloudVeilAt(uv, d)`：沿視線 `d` 公尺處的煙還看得到幾成。`d` 會改成深度該用的距離：剛沒入濃雲的那一段
 * 拉到雲的前面，由這裡淡掉而不是被深度切掉。0.85 是雲開始寫深度的濃度（`solidClouds.ts`）：到那裡要剛好全遮，不然會留一道淡淡的切痕
 */
export const CLOUD_VEIL_GLSL = /* glsl */ `
  uniform sampler2D uCloudFar; uniform float uCloudOn;
  float cloudVeilAt(vec2 uv, inout float d) {
    if (uCloudOn < 0.5) return 1.0;
    vec4 cloud = texture2D(uCloudFar, uv);
    if (cloud.a < 0.004) return 1.0;
    float at = cloud.r / cloud.a, shown = 1.0 - min(cloud.a / 0.85, 1.0) * smoothstep(${(-SOFT).toFixed(1)}, ${SOFT.toFixed(1)}, d - at);
    if (d < at + ${(SOFT * 1.5).toFixed(1)}) d = min(d, max(at - 1.0, 0.3));
    return shown;
  }`
