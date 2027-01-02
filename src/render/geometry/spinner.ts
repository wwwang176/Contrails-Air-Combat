import {
  BufferAttribute, type BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial,
  RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType,
} from 'three'

/**
 * # 跟著螺旋槳轉的整流罩，與上面的白色螺旋
 *
 * 貼圖是攤平的整流罩：橫向是繞軸的角度（整圈接得起來），縱向是由尖端到後緣的位置。
 *
 * 【轉快了換用帶拖影的圖】每幀只畫一格，照真實轉速轉的話螺旋看起來會停住或倒轉。同一條白帶
 * 前緣維持清楚，後面沿轉動的反方向拖出漸淡的尾巴；分成好幾級，轉得越快尾巴越長。
 */
export interface SpinnerPaint {
  /** GLB 裡整流罩的節點名 */
  readonly node: string
  /** 尖端與後緣的 z，機體座標 */
  readonly tip: number
  readonly back: number
  /** 底色與螺旋的顏色，sRGB */
  readonly base: number
  readonly stripe: number
  /** 尖端多長一段整圈是白的，m（沿軸） */
  readonly cap: number
  /** 螺旋每繞一圈往後走多少，m（沿軸） */
  readonly pitch: number
  /** 白帶的寬，m（沿軸） */
  readonly width: number
  /** 螺旋到尖端後面多遠為止，m（沿軸） */
  readonly end: number
}

const W = 256
const H = 128
/**
 * 每一級的拖影，第 0 級是停著看的那一張。
 *
 * - `tail`：尾巴多長淡到剩三分之一，倍整圈
 * - `head`：白帶本身剩多亮；轉得越快，同一份白攤在越長的尾巴上
 */
export const SPINNER_TRAIL: readonly { readonly tail: number; readonly head: number }[] = [
  { tail: 0, head: 1 },
  { tail: 0.08, head: 0.95 },
  { tail: 0.12, head: 0.9 },
  { tail: 0.17, head: 0.86 },
  { tail: 0.22, head: 0.82 },
  { tail: 0.3, head: 0.78 },
]

/** 這一點白色的比例，0～1。角度由 +X 往 +Y 量；從機首正前方看，螺旋往後走時順時針轉 */
export function spiralAt(p: SpinnerPaint, turn: number, along: number): number {
  const soft = 0.006
  const edge = (d: number): number => Math.min(1, Math.max(0, 0.5 - d / soft))
  let white = edge(along - p.cap)
  const half = p.width / 2
  const first = (turn - Math.floor(turn)) * p.pitch
  for (let at = first; at <= p.end + p.pitch; at += p.pitch) {
    if (at > p.end) break
    white = Math.max(white, edge(Math.abs(along - at) - half))
  }
  return white
}

/** 前緣淡入的長度，倍尾巴 */
const LEAD = 0.2

/** 每一橫列的尾巴長短不一，拖出來才是一絲一絲的；相鄰幾列之間平滑地變 */
function strand(j: number): number {
  const wave = Math.sin(j * 0.9) * 0.5 + Math.sin(j * 0.37 + 1.3) * 0.3 + Math.sin(j * 1.7 + 0.6) * 0.2
  return 1 + 0.16 * wave
}

/**
 * 一級拖影的貼圖。轉動方向是角度增加的那一邊，所以尾巴在角度較小的那一邊：每一點往前看，
 * 取「走過去的白帶留到現在還剩多亮」的最大值。整圈頭尾相接
 */
function paintLevel(p: SpinnerPaint, tail: number, head: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(W * H * 4)
  const length = p.back - p.tip
  const row = new Float32Array(W)
  const fade = new Float32Array(W)
  const byte = (c: number, shift: number): number => (c >> shift) & 255
  for (let j = 0; j < H; j++) {
    const along = ((j + 0.5) / H) * length
    for (let i = 0; i < W; i++) row[i] = spiralAt(p, (i + 0.5) / W, along)
    const reach = tail * W * strand(j)
    for (let k = 0; k < W; k++) fade[k] = k === 0 ? 1 : reach > 0 ? Math.exp(-k / reach) * (1 - k / W) : 0
    for (let i = 0; i < W; i++) {
      let t = 0
      for (let k = 0; k < W && fade[k]! > 0.01; k++) t = Math.max(t, row[(i + k) % W]! * fade[k]!)
      // 前緣也有一小段淡入，白帶的末端才不是一刀切斷
      for (let k = 1; k < reach * LEAD * 3; k++) t = Math.max(t, row[(i - k + W) % W]! * Math.exp(-((k / (reach * LEAD)) ** 2)))
      // 尖端整圈都是白的，轉起來還是白的
      t = along < p.cap ? Math.max(t * head, row[i]!) : t * head
      const at = (j * W + i) * 4
      for (let c = 0; c < 3; c++) {
        const shift = 16 - c * 8
        // 直接混 sRGB 值：在線性空間混的話尾巴看起來一直是亮的，分不出哪裡是白帶
        data[at + c] = Math.round(byte(p.base, shift) + (byte(p.stripe, shift) - byte(p.base, shift)) * t)
      }
      data[at + 3] = 255
    }
  }
  return data
}

/** 每一級一份材質，同機種共用。反光登記由呼叫端做 */
export function createSpinnerMaterials(p: SpinnerPaint): MeshStandardMaterial[] {
  return SPINNER_TRAIL.map(({ tail, head }) => {
    const map = new DataTexture(paintLevel(p, tail, head), W, H, RGBAFormat, UnsignedByteType)
    map.colorSpace = SRGBColorSpace
    map.wrapS = RepeatWrapping
    map.minFilter = LinearMipmapLinearFilter
    map.magFilter = LinearFilter
    map.generateMipmaps = true
    map.anisotropy = 4
    map.needsUpdate = true
    const m = new MeshStandardMaterial({ color: 0xffffff, map, flatShading: true, roughness: 0.75 })
    m.addEventListener('dispose', () => map.dispose())
    return m
  })
}

/**
 * 攤平的 UV。`geo` 要先展開索引，原點在轉軸上。
 *
 * 跨過接縫的三角形把小的那一邊加一整圈，不然整張圖會倒著擠進那一片；軸心上的頂點沒有角度，
 * 取同一片另外兩點的中間。
 */
export function applySpinnerUv(geo: BufferGeometry, p: SpinnerPaint, hubZ: number): void {
  const pos = geo.getAttribute('position')
  const uv = new Float32Array(pos.count * 2)
  const turn = [0, 0, 0], axis = [false, false, false]
  for (let i = 0; i + 2 < pos.count; i += 3) {
    let hi = -Infinity
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k), y = pos.getY(i + k)
      axis[k] = x * x + y * y < 1e-6
      turn[k] = (Math.atan2(y, x) / (Math.PI * 2) + 1) % 1
      if (!axis[k]) hi = Math.max(hi, turn[k]!)
    }
    let sum = 0, n = 0
    for (let k = 0; k < 3; k++) {
      if (axis[k]) continue
      if (hi - turn[k]! > 0.5) turn[k] = turn[k]! + 1
      sum += turn[k]!
      n++
    }
    for (let k = 0; k < 3; k++) {
      uv[(i + k) * 2] = axis[k] ? (n > 0 ? sum / n : 0) : turn[k]!
      uv[(i + k) * 2 + 1] = (pos.getZ(i + k) + hubZ - p.tip) / (p.back - p.tip)
    }
  }
  geo.setAttribute('uv', new BufferAttribute(uv, 2))
}

/** 帶拖影時的轉速，rad/s：剛推油門、全油門 */
const SPIN_LOW = 24
const SPIN_FULL = 63

/**
 * 整流罩帶拖影時轉多快，rad/s。全油門一秒約 10 圈。
 *
 * 【不能再快太多】螺旋只有一條，60 fps 下一幀已經跨 60 度；接近半圈時看起來會亂跳或倒轉。
 * 低油門那一端要比槳葉清楚時的轉速（`main.ts` 的 `propRotation`）快，推油門才不會反而變慢。
 */
export function spinnerRate(throttle: number): number {
  return SPIN_LOW + (SPIN_FULL - SPIN_LOW) * throttle
}

/** 這個油門該用第幾級。停著是 0，轉起來照油門往上 */
export function spinnerLevel(blurred: boolean, throttle: number): number {
  if (!blurred) return 0
  const top = SPINNER_TRAIL.length - 1
  return Math.min(top, Math.max(1, Math.round(1 + throttle * (top - 1))))
}
