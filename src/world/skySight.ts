import { Vector3 } from 'three'
import { COVER_SIZE, COVER_Y } from './cloudField'

/**
 * # 天上的遮蔽：雲擋住視線、太陽刺眼，以及隊友之間的目擊會報
 *
 * AI、機槍手與防空砲用它判斷看不看得到一架飛機。`World.sky` 是 null 時（沒有接雲的場次）一律看得到。
 */

/** 一朵雲：雲底中心與半徑，m。順序與畫面上的那一批相同，雲形照序號輪 */
export interface SightCloud {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly radius: number
  readonly lifted?: boolean
}

/**
 * 每一種雲形當成一個橢球：中心 xyz、長軸、高、短軸的半徑、長軸轉向，倍雲的半徑。由
 * `render/cloudVolumeData.ts` 的雲形量出來，比畫面上的雲小一圈，只有濃的地方算數。
 * 【雲形改了要重量】不會報錯，只是躲在雲裡卻被看到
 */
const SHAPES: readonly (readonly [number, number, number, number, number, number, number])[] = [
  [-0.002, 0.172, -0.043, 0.722, 0.165, 0.479, -0.305], [0.010, 0.262, 0.021, 0.608, 0.304, 0.532, 1.175],
  [0.030, 0.199, 0.013, 0.897, 0.241, 0.433, 1.347], [0.113, 0.260, -0.102, 0.512, 0.265, 0.342, 1.265],
  [0.027, 0.303, -0.023, 0.542, 0.247, 0.462, -0.695], [-0.045, 0.233, -0.071, 0.619, 0.186, 0.332, 0.258],
]
/** 視線在雲裡累計走過多少才算看不到：倍雲的半徑，而且至少幾公尺。貼得很近的兩架在雲裡仍互相看得到 */
const THICK = 0.3, LEAST = 60
/** 滿天那一層濃的部分，從雲底算起，倍 `COVER_SIZE` */
const COVER_FROM = 0.06, COVER_TO = 0.32
/** 一格多大，m */
const CELL = 500

/** 太陽刺眼：離太陽幾度以內完全看不到、幾度以外沒有影響 */
export const GLARE_FULL = 5 * Math.PI / 180, GLARE_NONE = 20 * Math.PI / 180
/** 這麼近的飛機太陽蓋不住，m */
export const GLARE_NEAR = 300
/** 往太陽看多遠有沒有雲，m */
const SHADE = 6000

/** 會報講完要多久、多久沒人再看到就作廢、多遠以內聽得到（s、s、m） */
export const RADIO = { delay: 1.5, expire: 5, range: 5000 } as const

/** 會報裡的一筆：時間、位置、速度、誰看到的 */
const SLOT = 8

export interface SkyLayout {
  readonly clouds: readonly SightCloud[]
  /** 滿天一層積層雲；這時一朵一朵的不算 */
  readonly cover: boolean
  /** 指向太陽的單位向量；null = 夜間或暴風雨，沒有刺眼的太陽 */
  readonly sun: Vector3 | null
}

export class SkySight {
  /** 這一步的時間，s。`World.step` 寫 */
  time = 0
  private readonly cells = new Map<number, number[]>()
  private readonly stamp: Uint32Array
  private pass = 0
  private readonly low: number
  private readonly high: number
  /** 每一架兩筆：正在講的、已經講出去的 */
  private talk = new Float64Array(0)

  constructor(private readonly layout: SkyLayout) {
    let low = Infinity, high = -Infinity
    if (!layout.cover) for (let i = 0; i < layout.clouds.length; i++) {
      const c = layout.clouds[i]!, s = shapeOf(c, i), r = Math.max(s[3], s[5]) * c.radius, x = c.x + s[0] * c.radius, z = c.z + s[2] * c.radius
      low = Math.min(low, c.y + (s[1] - s[4]) * c.radius); high = Math.max(high, c.y + (s[1] + s[4]) * c.radius)
      for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++) for (let b = Math.floor((z - r) / CELL); b <= Math.floor((z + r) / CELL); b++) {
        const key = keyOf(a, b), list = this.cells.get(key)
        if (list === undefined) this.cells.set(key, [i]); else list.push(i)
      }
    }
    this.low = low; this.high = high
    this.stamp = new Uint32Array(layout.clouds.length)
  }

  /** 兩點之間隔著濃雲。兩個方向答案相同。不配置 */
  hides(a: Vector3, b: Vector3): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, length = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (length < LEAST) return false
    const cover = this.layout.cover
    const low = cover ? COVER_Y + COVER_FROM * COVER_SIZE : this.low, high = cover ? COVER_Y + COVER_TO * COVER_SIZE : this.high
    // 只看落在雲的高度裡的那一段
    let from = 0, to = 1
    if (Math.abs(dy) < 1e-6) { if (a.y < low || a.y > high) return false } else {
      const p = (low - a.y) / dy, q = (high - a.y) / dy
      from = Math.max(0, Math.min(p, q)); to = Math.min(1, Math.max(p, q))
      if (from >= to) return false
    }
    if (cover) return (to - from) * length >= LEAST

    this.pass++
    let thick = 0, metres = 0
    // 沿線一格一格走
    let u = Math.floor((a.x + dx * from) / CELL), v = Math.floor((a.z + dz * from) / CELL)
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1, wx = dx === 0 ? Infinity : CELL / Math.abs(dx), wz = dz === 0 ? Infinity : CELL / Math.abs(dz)
    let nx = dx === 0 ? Infinity : ((u + (dx > 0 ? 1 : 0)) * CELL - a.x) / dx, nz = dz === 0 ? Infinity : ((v + (dz > 0 ? 1 : 0)) * CELL - a.z) / dz
    for (;;) {
      const list = this.cells.get(keyOf(u, v))
      if (list !== undefined) for (let k = 0; k < list.length; k++) {
        const i = list[k]!
        if (this.stamp[i] === this.pass) continue
        this.stamp[i] = this.pass
        const c = this.layout.clouds[i]!, m = through(c, shapeOf(c, i), a, dx, dy, dz) * length
        metres += m; thick += m / c.radius
        if (thick >= THICK && metres >= LEAST) return true
      }
      if (Math.min(nx, nz) >= to) return false
      if (nx < nz) { u += sx; nx += wx } else { v += sz; nz += wz }
    }
  }

  /** `eye` 看 `target` 時太陽多刺眼，0（沒影響）..1（完全看不到）。站在雲的陰影裡就不刺眼。不配置 */
  glare(eye: Vector3, target: Vector3): number {
    const sun = this.layout.sun
    if (sun === null) return 0
    TO.copy(target).sub(eye)
    const range = TO.length()
    if (range < GLARE_NEAR) return 0
    const off = Math.acos(Math.max(-1, Math.min(1, TO.dot(sun) / range)))
    if (off >= GLARE_NONE || this.hides(eye, TO.copy(sun).multiplyScalar(SHADE).add(eye))) return 0
    return Math.min(1, (GLARE_NONE - off) / (GLARE_NONE - GLARE_FULL))
  }

  /** 重開一場：時間從頭算，上一場的會報不能留 */
  forget(): void { this.time = 0; this.talk.fill(-Infinity) }

  /** 第 `by` 架親眼看到第 `index` 架在哪、往哪飛 */
  report(index: number, by: number, position: Vector3, velocity: Vector3): void {
    const at = index * 2 * SLOT
    if (this.talk.length < at + 2 * SLOT) {
      const grown = new Float64Array(Math.max(at + 2 * SLOT, this.talk.length * 2)).fill(-Infinity)
      grown.set(this.talk)
      this.talk = grown
    }
    const k = this.talk, now = this.time
    if (k[at]! <= now && now - k[at]! < RADIO.delay) return
    if (k[at]! <= now) k.copyWithin(at + SLOT, at, at + SLOT)
    k[at] = now; k[at + 1] = position.x; k[at + 2] = position.y; k[at + 3] = position.z
    k[at + 4] = velocity.x; k[at + 5] = velocity.y; k[at + 6] = velocity.z; k[at + 7] = by
  }

  /**
   * 無線電裡第 `index` 架最近一次在哪，寫進 `position`、`velocity`；回傳那是幾秒時看到的，沒有就 −Infinity。
   * `near` 說得出會報的那一架離聽的人多遠，m
   */
  heard(index: number, near: (by: number) => number, position: Vector3, velocity: Vector3): number {
    const k = this.talk, base = index * 2 * SLOT, now = this.time
    if (k.length < base + 2 * SLOT) return -Infinity
    for (let at = base; at <= base + SLOT; at += SLOT) {
      const t = k[at]!, age = now - t
      if (!(age >= RADIO.delay)) continue
      if (age > 2 * RADIO.delay + RADIO.expire || near(k[at + 7]!) > RADIO.range) return -Infinity
      position.set(k[at + 1]!, k[at + 2]!, k[at + 3]!); velocity.set(k[at + 4]!, k[at + 5]!, k[at + 6]!)
      return t
    }
    return -Infinity
  }
}

const TO = new Vector3()
const FLAT = SHAPES.length / 2

function shapeOf(c: SightCloud, index: number): (typeof SHAPES)[number] { return SHAPES[index % FLAT + (c.lifted === true ? FLAT : 0)]! }
function keyOf(u: number, v: number): number { return (u + 4096) * 8192 + v + 4096 }

/** 線段有幾成落在這朵雲裡 */
function through(c: SightCloud, s: (typeof SHAPES)[number], a: Vector3, dx: number, dy: number, dz: number): number {
  const r = c.radius, cos = Math.cos(s[6]), sin = Math.sin(s[6]), l = 1 / (s[3] * r), h = 1 / (s[4] * r), w = 1 / (s[5] * r)
  const px = a.x - c.x - s[0] * r, py = a.y - c.y - s[1] * r, pz = a.z - c.z - s[2] * r
  const ox = (px * cos + pz * sin) * l, oy = py * h, oz = (pz * cos - px * sin) * w
  const vx = (dx * cos + dz * sin) * l, vy = dy * h, vz = (dz * cos - dx * sin) * w
  const q = vx * vx + vy * vy + vz * vz, b = ox * vx + oy * vy + oz * vz, d = b * b - q * (ox * ox + oy * oy + oz * oz - 1)
  if (d <= 0) return 0
  const root = Math.sqrt(d)
  return Math.max(0, Math.min(1, (root - b) / q) - Math.max(0, (-root - b) / q))
}

