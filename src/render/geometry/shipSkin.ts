import { BufferAttribute, Vector3, type BufferGeometry, type InterleavedBufferAttribute, type Matrix4 } from 'three'
import type { ShipParts } from '../shipParts'
import { fullness } from './ground/skin'
import type { ShipCamoPattern } from './shipCamo'

/**
 * # 船的表面：每個頂點的資料、遮蔽的體積、甲板的高度
 *
 * 表面的質感由著色器照艦體座標算（`render/shipSkin.ts`），這裡給它：
 *
 * - `skinAt`：頂點在艦體座標的位置（m，砲在靜止姿勢）。砲塔拆開、轉動都不變，花紋跟著零件走
 * - `skinNormal`：艦體座標的法線。轉了角度停放的砲座，幾何自己的法線是砲的座標
 * - `skinPart`、`skinSize`：在自己那塊零件外框裡的位置與外框大小（m）
 * - `skinKind`：（種類，砲口朝哪一端、甲板物件是哪一種或防空砲上不上漆，牆腳的高度）
 * - 體積：整艘佔住的空間，著色器從它讀出凹處的暗部。載入時由幾何算出來，換模型不必另外處理
 * - 甲板高度：甲板從艦首往下斜，艙門要站在甲板上、鏽水要從甲板緣流下來
 */

/** 表面的種類。零件種類表（`ShipPartKind.name`）查不到的當成 `fitting` */
export const SHIP_SKIN = {
  hull: 0, deck: 1, house: 2, bridge: 3, tub: 4, boat: 5, funnel: 6, fitting: 7, gun: 8, aa: 9, director: 10, mast: 11,
  torpedo: 12, mouth: 13, searchlight: 14, davit: 15, rack: 16, anchor: 17, guard: 18,
  turret: 19, barbette: 20, catapult: 21,
  // 副砲與驅逐艦的主砲是同一種砲塔
  secondary: 8,
  // 航母：飛行甲板與兩舷的升降機、機庫的側牆。只有登記了 `ShipSkinSpec.flight` 的艦級畫得出來
  flight: 22, hangar: 23,
  // 登陸艦：艏門的跳板、掛在舷邊的救生筏、艏門裡的通道與黑色的開口。只有登記了 `ShipSkinSpec.landing` 的艦級畫得出來
  ramp: 24, raft: 25, hold: 26,
  winchroom: 2, stern: 7,
  // 掛在舷側的走道與砲座平台都是薄鋼圍板，與防破片的砲桶同一種畫法；無線電塔與雷達的鐵架同桅杆
  gallery: 4, sponson: 4, radio: 11, radar: 11,
} as const

const K = SHIP_SKIN
/** 表面拆成幾支著色器程式，各畫哪幾種零件。`rest` 還包括甲板上的小件 */
export const SHIP_PROGRAMS = {
  hull: [K.hull], deck: [K.deck], flight: [K.flight], hangar: [K.hangar], house: [K.house, K.bridge],
  gun: [K.gun, K.aa, K.turret],
  part: [K.tub, K.boat, K.funnel, K.director, K.mast, K.torpedo, K.mouth, K.searchlight, K.rack, K.anchor, K.barbette, K.catapult, K.ramp, K.raft, K.hold],
  rest: [K.fitting, K.davit, K.guard],
} as const
export type ShipProgram = keyof typeof SHIP_PROGRAMS

const PROGRAM_OF = new Map(Object.entries(SHIP_PROGRAMS).flatMap(([p, kinds]) => kinds.map((k) => [k as number, p as ShipProgram])))

/** 這一種零件由哪一支程式畫 */
export function shipProgramOf(kind: number): ShipProgram {
  const p = PROGRAM_OF.get(kind)
  if (p === undefined) throw new Error(`船的表面：種類 ${kind} 沒有程式畫`)
  return p
}

/** 甲板上的小件本來是什麼東西。模型上只是方塊與短柱，由表面畫出蓋板、把手、溝槽。
 * 與砲口朝向（±1）共用 `skinKind` 的同一格，所以從 2 起 */
export const SHIP_ITEM = { hatch: 2, locker: 3, capstan: 4, bollard: 5, vent: 6, canister: 7, reel: 8, winch: 9 } as const

/** 航母才有的東西。z、x 都是艦體座標，m */
export interface ShipFlightSpec {
  /** 飛行甲板的高度。甲板材質裡頂面到這麼高的是飛行甲板，其餘是船殼上的甲板 */
  readonly y: number
  /** 左舷、右舷的甲板緣：寬度從 z0…z1 由窄變寬、z2…z3 收回來，窄與寬的 |x| */
  readonly port: readonly [z0: number, z1: number, z2: number, z3: number, narrow: number, wide: number]
  readonly starboard: readonly [z0: number, z1: number, z2: number, z3: number, narrow: number, wide: number]
  /** 甲板中間的升降機：中心 z、x，半長（z 向）、半寬 */
  readonly lifts: readonly (readonly [z: number, x: number, halfZ: number, halfX: number])[]
  /** 三條虛線標線：左舷、中線、右舷的 x，中線的前後端 z（讓開兩端的號碼） */
  readonly stripes: readonly [port: number, centre: number, starboard: number, z0: number, z1: number]
  /** 攔阻索從 z0 排到 z1，每隔 step 一條；之前 5 道攔阻網，從 net 起 */
  readonly wires: readonly [z0: number, z1: number, step: number, net: number]
  /** 彈射器的滑軌：|x|，前後端的 z */
  readonly catapults: readonly [x: number, z0: number, z1: number]
  /** 機庫側牆的開口：前後端的 z，哪一舷（右 +1），捲門拉起多少（0 關著、1 全開） */
  readonly doors: readonly (readonly [z0: number, z1: number, side: 1 | -1, open: number])[]
  /** 開口的下緣與上緣 */
  readonly doorY: readonly [number, number]
}

/** 登陸艦才有的東西。z、y 都是艦體座標，m */
export interface ShipLandingSpec {
  /** 迷彩的三種漆（sRGB，由淺到深）與圖案；每一艘輪流用一種 */
  readonly colors: readonly [number, number, number]
  readonly camo: readonly ShipCamoPattern[]
  /** 圖案的 u = 0 與 1：艦尾與艦首的 z */
  readonly ends: readonly [stern: number, bow: number]
  /** 甲板材質裡低於這個高度的是跳板，不是甲板 */
  readonly deckFloor: number
  /** 艦首兩舷的護舷條：高度、前後端 z */
  readonly strake: readonly [y: number, z0: number, z1: number]
  /** 車輛甲板的繫留座：前後端 z */
  readonly sockets: readonly [z0: number, z1: number]
}

/** 一個艦級的表面登記。座標是艦體座標，m；兩舷對稱的只寫右舷 */
export interface ShipSkinSpec {
  /** 立面與水平面的漆（sRGB） */
  readonly paint: number
  readonly deck: number
  /** 分界線以上的立面換一種漆（雙色塗裝）：漆與線的高度 */
  readonly high?: { readonly paint: number; readonly above: number }
  /** 主甲板鋪木板。**省略 = 鋼甲板** */
  readonly wood?: boolean
  /** 舷側的兩排舷窗：高度。**省略 = 沒有** */
  readonly scuttles?: readonly [number, number]
  /** 艦尾水上機甲板的軌道：前後端的 z。**省略 = 沒有** */
  readonly rails?: readonly [number, number]
  /** 砲塔朝艦尾的：重心的 z 大於它 */
  readonly aftGuns: number
  /** 掛在甲板室側壁的救生筏：中心的 z、y，那面牆的 |x| */
  readonly rafts: readonly (readonly [z: number, y: number, x: number])[]
  /** 錨鏈在甲板上的一段：起點 x、z，終點 x、z */
  readonly chain: readonly [number, number, number, number]
  /** 艦橋的一排圓窗：中心高、半徑、間距，零件至少多高才開窗 */
  readonly ports: readonly [y: number, r: number, step: number, tall: number]
  /** 錨在船殼上的位置 z、y：鏽水從這裡往下流 */
  readonly anchor: readonly [z: number, y: number]
  /** 甲板上的小件：是什麼、零件重心的 x、z */
  readonly items: readonly (readonly [what: keyof typeof SHIP_ITEM, x: number, z: number])[]
  /** 航母的飛行甲板與機庫。**省略 = 不是航母** */
  readonly flight?: ShipFlightSpec
  /** 登陸艦的迷彩、艏門、跳板與車輛甲板。**省略 = 不是登陸艦** */
  readonly landing?: ShipLandingSpec
  /** 遮蔽體積的格子邊長與上緣，m。**省略 = 0.3 與 19** */
  readonly grid?: { readonly step: number; readonly top: number }
}

/** 小件的重心離登記的位置最多這麼遠、外框最長這麼長，才算是它（m） */
const ITEM_REACH = 0.2
const ITEM_SPAN = 3

/** 升降機、機庫開口最多幾個（著色器的陣列大小） */
export const SHIP_LIFTS = 2
export const SHIP_DOORS = 10
/** 救生筏最多幾個（著色器的陣列大小） */
export const SHIP_RAFTS = 4
/** 甲板高度沿船長取幾點 */
export const SHIP_DECK_SAMPLES = 32

export interface ShipSkinLayout {
  readonly spec: ShipSkinSpec
  readonly origin: readonly [number, number, number]
  readonly size: readonly [number, number, number]
  readonly step: number
  /** 每一格兩個通道：近處（約 0.3 m）與附近（約 0.9 m）有多滿，0…255 */
  readonly volume: Uint8Array
  /** 甲板高度從 `zMin` 到 `zMax` 均勻取樣，m */
  readonly deck: Float32Array
  /** 甲板的半寬，取樣同 `deck`：甲板緣的排水帶、欄杆座沿著它走，m */
  readonly half: Float32Array
  readonly zMin: number
  readonly zMax: number
}

/** 體積的格子邊長、四周留白、上緣（以上只有桅杆，桅杆不必有暗部），m。大船用 `ShipSkinSpec.grid` 換粗一點的格子 */
const STEP = 0.3
const MARGIN = 1.2
const TOP = 19
/** 水線以下這麼深就不算 */
const BOTTOM = -1.2

/**
 * 量一艘船的版面。`all` 是每一塊網格、`deck` 是甲板那幾塊；座標都已經是艦體座標，沒有索引
 */
export function shipSkinLayout(
  all: readonly BufferGeometry[], deck: readonly BufferGeometry[], spec: ShipSkinSpec,
): ShipSkinLayout {
  let zMin = Infinity, zMax = -Infinity, half = 0
  for (const g of all) {
    const p = g.getAttribute('position')
    for (let i = 0; i < p.count; i++) {
      zMin = Math.min(zMin, p.getZ(i)); zMax = Math.max(zMax, p.getZ(i)); half = Math.max(half, Math.abs(p.getX(i)))
    }
  }
  const { step, top } = spec.grid ?? { step: STEP, top: TOP }
  const origin = [-half - MARGIN, BOTTOM, zMin - MARGIN] as const
  const size = [
    Math.ceil(2 * (half + MARGIN) / step), Math.ceil((top - BOTTOM) / step), Math.ceil((zMax - zMin + 2 * MARGIN) / step),
  ] as const
  const [near, wide] = fullness(all.map((g) => g.getAttribute('position').array), origin, size, step, [0.3, 0.6], -Infinity)
  const volume = new Uint8Array(near.length * 2)
  for (let i = 0; i < near.length; i++) {
    volume[i * 2] = Math.round(near[i]! * 255)
    volume[i * 2 + 1] = Math.round(wide[i]! * 255)
  }
  const heights = deckProfile(deck, zMin, zMax, spec.landing?.deckFloor ?? -Infinity)
  return { spec, origin, size, step, volume, deck: heights, half: deckHalf(deck, heights, zMin, zMax), zMin, zMax }
}

/** 甲板的半寬。舷側突出的砲座平台比甲板高，不算 */
function deckHalf(deck: readonly BufferGeometry[], heights: Float32Array, zMin: number, zMax: number): Float32Array {
  const out = new Float32Array(SHIP_DECK_SAMPLES)
  for (const g of deck) {
    const p = g.getAttribute('position')
    for (let t = 0; t < p.count; t++) {
      const a = t, b = t % 3 === 2 ? t - 2 : t + 1
      const z0 = p.getZ(a), z1 = p.getZ(b)
      if (z0 === z1) continue
      for (let i = 0; i < out.length; i++) {
        const s = (zMin + (zMax - zMin) * i / (out.length - 1) - z0) / (z1 - z0)
        if (s < 0 || s > 1 || p.getY(a) + (p.getY(b) - p.getY(a)) * s > heights[i]! + 0.4) continue
        out[i] = Math.max(out[i]!, Math.abs(p.getX(a) + (p.getX(b) - p.getX(a)) * s))
      }
    }
  }
  return out
}

/** 甲板中線的高度：每一個取樣的 z 從甲板的三角形內插，沒有甲板的地方沿用旁邊的 */
function deckProfile(deck: readonly BufferGeometry[], zMin: number, zMax: number, floor: number): Float32Array {
  const out = new Float32Array(SHIP_DECK_SAMPLES).fill(NaN)
  for (const g of deck) {
    const p = g.getAttribute('position')
    for (let t = 0; t + 2 < p.count; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = t + k, b = t + (k + 1) % 3
        const z0 = p.getZ(a), z1 = p.getZ(b)
        for (let i = 0; i < out.length; i++) {
          const z = zMin + (zMax - zMin) * i / (out.length - 1)
          if ((z - z0) * (z - z1) > 0 || z0 === z1) continue
          const y = p.getY(a) + (p.getY(b) - p.getY(a)) * (z - z0) / (z1 - z0)
          // 舷側突出的砲座平台也是甲板材質，取低的那一片；`floor` 以下的是跳板
          if (y >= floor && !(out[i]! <= y)) out[i] = y
        }
      }
    }
  }
  const known = [...out].filter((v) => !Number.isNaN(v))
  if (known.length === 0) throw new Error('船的表面：沒有甲板的網格，量不到甲板高度')
  for (let i = 1; i < out.length; i++) if (Number.isNaN(out[i]!)) out[i] = out[i - 1]!
  for (let i = out.length - 2; i >= 0; i--) if (Number.isNaN(out[i]!)) out[i] = out[i + 1]!
  return out
}

/** 甲板在 z 處的高度 */
export function deckHeight(L: ShipSkinLayout, z: number): number {
  const at = Math.min(1, Math.max(0, (z - L.zMin) / (L.zMax - L.zMin))) * (L.deck.length - 1)
  const i = Math.min(L.deck.length - 2, Math.floor(at))
  return L.deck[i]! + (L.deck[i + 1]! - L.deck[i]!) * (at - i)
}

/** 第 p 塊零件登記成哪一種小件（`SHIP_ITEM`）；沒登記回 0 */
export function shipItemOf(parts: ShipParts, p: number, L: ShipSkinLayout): number {
  const x = Math.abs(parts.centroid[p * 3]!), z = parts.centroid[p * 3 + 2]!
  for (let a = 0; a < 3; a++) if (parts.extent[p * 3 + a]! > ITEM_SPAN) return 0
  const hit = L.spec.items.find((i) => Math.hypot(i[1] - x, i[2] - z) < ITEM_REACH)
  return hit === undefined ? 0 : SHIP_ITEM[hit[0]]
}

/** 自成節點的防空砲：`turn` 是艦體座標到節點座標，`barrel` 是會俯仰的那一半（砲管、砲尾、彈鼓） */
export interface ShipGunNode { readonly turn: Matrix4; readonly barrel: boolean }

/** 固定的防空砲沒有節點可分：站得高的（護盾、砲架、座位）與鋪開的底盤上漆，其他是砲管與砲尾 */
export function fixedGunPainted(x: number, y: number, z: number): boolean {
  return y > 0.48 || (x > 1.5 && z > 1.5)
}

/** 每塊零件在節點座標的外框：最小角三格、尺寸三格 */
function partBoxes(pos: BufferAttribute | InterleavedBufferAttribute, parts: ShipParts, turn: Matrix4): Float32Array {
  const lo = new Float32Array(parts.count * 3).fill(Infinity), hi = new Float32Array(parts.count * 3).fill(-Infinity)
  const v = new Vector3(), out = new Float32Array(parts.count * 6)
  for (let i = 0; i < pos.count; i++) {
    const p = parts.of[Math.floor(i / 3)]!
    v.fromBufferAttribute(pos, i).applyMatrix4(turn)
    for (let a = 0; a < 3; a++) {
      lo[p * 3 + a] = Math.min(lo[p * 3 + a]!, v.getComponent(a))
      hi[p * 3 + a] = Math.max(hi[p * 3 + a]!, v.getComponent(a))
    }
  }
  for (let p = 0; p < parts.count; p++) for (let a = 0; a < 3; a++) {
    out[p * 6 + a] = lo[p * 3 + a]!
    out[p * 6 + 3 + a] = hi[p * 3 + a]! - lo[p * 3 + a]!
  }
  return out
}

/**
 * 寫頂點資料。`geo` 在艦體座標、沒有索引，`parts` 是它拆出來的零件，`kindOf` 回第 p 塊的種類。
 * 有 `gun` 時零件座標改寫成節點自己的（砲管沿 z），砲朝哪邊停都對得上。要在拆砲座之前呼叫
 */
export function applyShipSkin(
  geo: BufferGeometry, parts: ShipParts, kindOf: (p: number) => number, L: ShipSkinLayout, gun?: ShipGunNode,
): void {
  const pos = geo.getAttribute('position')
  const n = pos.count
  const part = new Float32Array(n * 3), size = new Float32Array(n * 3), kind = new Float32Array(n * 3)
  // 防空砲的零件不比對小件：座位、瞄具的大小與位置會撞上砲座附近的捲筒與通風筒
  const items = Array.from({ length: parts.count }, (_, p) => kindOf(p) === SHIP_SKIN.aa ? 0 : shipItemOf(parts, p, L))
  const boxes = gun === undefined ? undefined : partBoxes(pos, parts, gun.turn), at = new Vector3()
  for (let i = 0; i < n; i++) {
    const p = parts.of[Math.floor(i / 3)]!
    const base = parts.origin[p * 3 + 1]!, z = parts.centroid[p * 3 + 2]!
    for (let a = 0; a < 3; a++) {
      part[i * 3 + a] = pos.getComponent(i, a) - parts.origin[p * 3 + a]!
      size[i * 3 + a] = parts.extent[p * 3 + a]!
    }
    if (boxes !== undefined) {
      at.fromBufferAttribute(pos, i).applyMatrix4(gun!.turn)
      for (let a = 0; a < 3; a++) {
        part[i * 3 + a] = at.getComponent(a) - boxes[p * 6 + a]!
        size[i * 3 + a] = boxes[p * 6 + 3 + a]!
      }
    }
    const item = items[p]!
    // 登陸艦整個在甲板以下的零件（護欄、舵、艏錨）自己的底才是腳
    const below = L.spec.landing !== undefined && base + parts.extent[p * 3 + 1]! < deckHeight(L, z)
    const own = kindOf(p)
    // 煙囪中途的探照燈平台不是煙囪
    const platform = own === SHIP_SKIN.funnel && parts.extent[p * 3 + 1]! <= 3
    kind[i * 3] = item > 0 || platform ? SHIP_SKIN.fitting : own
    // 防空砲這一格是上漆（1）或黑鋼（-1），其他是小件的種類或砲朝哪一頭
    kind[i * 3 + 1] = item > 0 ? item
      : own === SHIP_SKIN.aa ? ((gun === undefined ? fixedGunPainted(size[i * 3]!, size[i * 3 + 1]!, size[i * 3 + 2]!) : !gun.barrel) ? 1 : -1)
        : z > L.spec.aftGuns ? 1 : -1
    // 坐在主甲板上的，牆腳是甲板；架高的是零件自己的底
    kind[i * 3 + 2] = below || base > deckHeight(L, z) + 1.2 ? base : -100
  }
  geo.setAttribute('skinAt', pos.clone())
  geo.setAttribute('skinNormal', geo.getAttribute('normal').clone())
  geo.setAttribute('skinPart', new BufferAttribute(part, 3))
  geo.setAttribute('skinSize', new BufferAttribute(size, 3))
  geo.setAttribute('skinKind', new BufferAttribute(kind, 3))
}
