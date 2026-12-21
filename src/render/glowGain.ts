/**
 * # 發光增益
 *
 * 畫面效果與光暈都開著時，自己發光的效果（火、槍焰、曳光彈、火花）調亮，亮的部分推過光暈
 * 的門檻。其餘情況每一類都是 1。
 *
 * 【所有材質共用同一個 uniform 物件】`syncGlowGains` 改一次，所有接上的材質一起變；
 * 材質各自 new 一份的話，改了沒有作用而且不會報錯。
 *
 * 【乘數寫成 1 + (g − 1) × t】g 為 1 時乘數恰好是 1.0，關的時候輸出逐位元不變。
 * `mix(1, g, t)` 展開成 (1 − t) + g·t，g 為 1 時不保證剛好是 1.0。
 *
 * 【只推亮的部分】t 由該像素本身最亮的通道決定（`GLOW_RAMP_LO`～`GLOW_RAMP_HI`，編碼值），
 * 暗紅的餘燼、煙幾乎不變。
 *
 * 片段接在 `colorspace_fragment` 之後，乘的是 sRGB 編碼值：編碼值乘 g，線性約乘 g^2.4。
 * 所以 `GLOW_DEFAULTS` 用線性表示，寫進 uniform 時開 2.4 次方根。
 */

/**
 * `sea` 不走 `injectGlowGain`：海面在掠射角映著天空，整個像素推亮的話整片海一起亮。
 * 海面的著色器只把碎光那一項乘上它（見 `oceanShaders.ts`）
 */
export type GlowKind = 'fire' | 'muzzle' | 'tracer' | 'spark' | 'flare' | 'sea'

export const GLOW_GAIN: Record<GlowKind, { value: number }> = {
  fire: { value: 1 },
  muzzle: { value: 1 },
  tracer: { value: 1 },
  spark: { value: 1 },
  flare: { value: 1 },
  sea: { value: 1 },
}

/**
 * 線性增益。火要整顆過曝、光暈很強；曳光彈只要一點小光暈。海面碎光只推最亮的幾片
 * （碎光正午最亮約 `SPARKLE_STRENGTH`（0.6），門檻是 2）；它走小光暈（`bloom.ts` 的
 * `BLOOM_TIGHT_WEIGHTS`），這裡只管亮度，外擴多遠由那組權重決定
 */
export const GLOW_DEFAULTS: Record<GlowKind, number> = {
  fire: 16,
  muzzle: 5,
  tracer: 8,
  spark: 5,
  flare: 20,
  sea: 6,
}

/** 編碼值。最亮的通道在這個範圍內由 0 漸進到 1 */
export const GLOW_RAMP_LO = 0.6
export const GLOW_RAMP_HI = 1.0

/** 每一類在著色器裡的 uniform 名 */
export const GLOW_UNIFORM: Record<GlowKind, string> = {
  fire: 'uGlowFire',
  muzzle: 'uGlowMuzzle',
  tracer: 'uGlowTracer',
  spark: 'uGlowSpark',
  flare: 'uGlowFlare',
  sea: 'uGlowSea',
}

/** 接在片段著色器 `main` 最後的乘數。uniform 的宣告由呼叫端放 */
export function glowGainFragment(uniform: string): string {
  return /* glsl */ `
  gl_FragColor.rgb *= 1.0 + ( ${uniform} - 1.0 ) * smoothstep( ${GLOW_RAMP_LO.toFixed(3)}, ${GLOW_RAMP_HI.toFixed(3)},
    max( gl_FragColor.r, max( gl_FragColor.g, gl_FragColor.b ) ) );
`
}

/**
 * 把 `kind` 的增益接進片段著色器：`void main` 前宣告 uniform，**最後一個 `}`** 之前乘。
 * 接在最後，排在霧、火球塊的明暗倍率等所有補丁之後 —— 漸進要看最終的像素亮度。
 * 找不到 `void main` 就丟。
 */
export function injectGlowGain(
  shader: { uniforms: Record<string, unknown>; fragmentShader: string }, kind: GlowKind,
): void {
  const name = GLOW_UNIFORM[kind]
  const src = shader.fragmentShader
  const main = src.search(/void\s+main\s*\(/)
  const end = src.lastIndexOf('}')
  if (main < 0 || end < main) throw new Error('glowGain：片段著色器裡找不到 main')
  shader.fragmentShader = `${src.slice(0, main)}uniform float ${name};\n${src.slice(main, end)}`
    + `${glowGainFragment(name)}${src.slice(end)}`
  shader.uniforms[name] = GLOW_GAIN[kind]
}

/**
 * 假光暈（`blastParticles.ts` 的 `createFireGlow`：疊在火上的加法圓片）。沒有真光暈時靠它
 * 讓火看起來在發光；光暈開著時不畫，改由火本身過曝、光暈暈開
 */
const FAKE_GLOW = new Set<{ visible: boolean }>()
let glowOn = false

/** 登記一支假光暈的材質，立刻套上目前的開關 */
export function registerFakeGlow(material: { visible: boolean }): void {
  FAKE_GLOW.add(material)
  material.visible = !glowOn
}

/** `on`：畫面效果與光暈都開著。同時切換假光暈 */
export function syncGlowGains(on: boolean): void {
  glowOn = on
  for (const k of Object.keys(GLOW_GAIN) as GlowKind[]) {
    GLOW_GAIN[k].value = on ? GLOW_DEFAULTS[k] ** (1 / 2.4) : 1
  }
  for (const m of FAKE_GLOW) m.visible = !on
}
