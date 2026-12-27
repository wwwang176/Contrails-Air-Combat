import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import { weldVertices } from '../weld'

/**
 * # 車輛與地面砲的表面：每個頂點的資料與遮蔽的體積
 *
 * 表面的質感由著色器照模型座標算（`render/groundSkin.ts`），這裡給它：
 *
 * - `skinAt`：頂點在**整台靜止姿勢**的位置（m）。砲塔拆開、轉動都不變，花紋跟著零件走
 * - `skinKind`：（表面種類，體積圖的第幾格）
 * - `skinPart`、`skinSize`：在自己那個零件外框裡的位置與外框大小（m）。木板縫、箱子的邊條照它排
 * - 體積：整台佔住的空間，著色器從它讀出凹處的暗部與外露的稜邊。載入時由幾何算出來，換模型不必另外處理；
 *   另外兩個通道是登記的使用痕跡（`SkinStain`）
 */

/**
 * 表面的種類。`paint` 是烤漆的鈑件，底漆的顏色照每一種車登記（`GroundSkinSpec.paint`）。
 *
 * 後面幾種 GLB 的材質分不出來，照節點名指定（`GroundSkinSpec.nodes`）：`boards` 橫釘的木板、`planks` 直釘的木板、
 * `louver` 側面有散熱縫的引擎蓋、`cab` 鈑金駕駛室、`roller` 外圈包膠的負重輪、`sprocket` 全鋼的主動輪與惰輪
 * （輪軸都朝 x）、`scorched` 被排氣燒過的護罩、`can` 汽油桶、`ammo` 機槍的圓頂彈箱、`plate` 四邊一排螺栓的裝甲板、`bonnet` 前窄後寬的裝甲引擎蓋、`ridge` 中間一道脊與兩側蓋縫、下半截開散熱縫的引擎蓋、`lamp` 頭燈的玻璃、`spoked` 一根根肋條的輪子（大的外圈包膠）、
 * `fuelTank` 橫放的外掛油桶、`vents` 兩側斜面開進氣百葉的引擎室頂蓋、`cast` 鑄造的砲塔、`manhole` 一圈螺栓的圓蓋、`hatch` 砲塔頂的圓艙蓋、
 * `fender` 分成幾段的擋泥板（漆面與 `paint` 相同，但不當成凸塊）、
 * `cupola` 一圈觀察窗的指揮塔、`visor` 中間一道縫的觀察口、
 * `shield` 鉚釘與瞄準窗的防盾、`brake` 兩側開方孔的砲口制退器、`breech` 有砲閂的砲尾、
 * `glacis`／`nose`／`turret`／`mantlet`／`bogie` 雪曼的上車體、車首圓弧罩、砲塔、砲盾、彈簧座、
 * `deck`／`outrigger`／`tray`／`hood`／`cheek`／`sight`／`turntable`／`tube`／`fuzer`／`handwheel` 90 mm 高射砲的
 * 打孔平台、支腳、送彈槽、砲尾罩、側板、瞄準箱、迴旋盤、砲管、信管裝定機、手輪，這幾種上漆；`wood` 沒上漆的木箱、`rubberTrack` 半履帶車的橡膠履帶、`winch` 纏著鋼索的絞盤、`mesh` 散熱網、`bars` 直條的水箱罩、`grate` 平躺在引擎蓋板上的格柵、`drum` 油桶、
 * `drumShell`／`diskWheel`／`ventHood`／`socketBox`／`yoke`／`swivel` 探照燈的燈筒、六根肋的盤輪、筒頂通風罩、接線箱、托架、轉座，`searchGlass` 是它的鏡面、
 * `uniform`／`helmet`／`rifle`／`mortarTube` 步兵的軍服（連靴子、背包、手）、鋼盔（連臉）、步槍、迫擊砲管、
 * `hub` 輪圈（輪軸朝 x；不刷白，冬季也是黑的）
 */
export const SKIN = {
  paint: 0, roller: 1, steel: 2, track: 3, tire: 4, canvas: 5, glass: 6,
  boards: 7, planks: 8, louver: 9, wood: 10, mesh: 11, drum: 12, hub: 13, cab: 14, bars: 15, sprocket: 16, scorched: 17, grate: 18,
  rubberTrack: 19, can: 20, ammo: 21, plate: 22, winch: 23, bonnet: 24, ridge: 25, lamp: 26, spoked: 27, fuelTank: 28, vents: 29, cast: 30, manhole: 31, hatch: 32, fender: 33, cupola: 34, visor: 35, shield: 36, brake: 37, breech: 38,
  glacis: 39, nose: 40, turret: 41, mantlet: 42, bogie: 43,
  deck: 44, outrigger: 45, tray: 46, hood: 47, cheek: 48, sight: 49, turntable: 50, tube: 51, fuzer: 52, handwheel: 53,
  drumShell: 54, searchGlass: 55, diskWheel: 56, ventHood: 57, socketBox: 58, yoke: 59, swivel: 60,
  uniform: 61, helmet: 62, rifle: 63, mortarTube: 64,
} as const

/**
 * 一支著色器程式畫哪幾種。【要拆開】全部塞在一支時，顯示卡照最複雜的一段配置暫存器，連什麼花紋都沒有的
 * 鈑件也一樣貴，貼近看一台車要多花二十毫秒。每一種都要剛好出現一次
 */
export const GROUND_PROGRAMS = {
  /** 鈑金的車身 */
  body: [SKIN.paint, SKIN.boards, SKIN.planks, SKIN.louver, SKIN.ridge, SKIN.cab, SKIN.plate, SKIN.bonnet, SKIN.vents, SKIN.fender, SKIN.scorched],
  /** 戰車的裝甲與砲塔 */
  armor: [SKIN.cast, SKIN.manhole, SKIN.hatch, SKIN.cupola, SKIN.visor, SKIN.glacis, SKIN.nose, SKIN.turret, SKIN.mantlet, SKIN.bogie],
  /** 輪子與履帶 */
  drive: [SKIN.roller, SKIN.sprocket, SKIN.spoked, SKIN.track, SKIN.rubberTrack, SKIN.tire, SKIN.hub],
  /** 砲、探照燈與掛在車外上漆的東西 */
  gun: [SKIN.shield, SKIN.brake, SKIN.breech, SKIN.deck, SKIN.outrigger, SKIN.tray, SKIN.hood, SKIN.cheek, SKIN.sight, SKIN.turntable,
    SKIN.tube, SKIN.fuzer, SKIN.handwheel, SKIN.can, SKIN.ammo, SKIN.fuelTank,
    SKIN.drumShell, SKIN.diskWheel, SKIN.ventHood, SKIN.socketBox, SKIN.yoke, SKIN.swivel],
  /** 沒上漆的：鋼、帆布、木頭、玻璃、網，與步兵 */
  rest: [SKIN.steel, SKIN.canvas, SKIN.glass, SKIN.wood, SKIN.mesh, SKIN.drum, SKIN.bars, SKIN.grate, SKIN.winch, SKIN.lamp, SKIN.searchGlass,
    SKIN.uniform, SKIN.helmet, SKIN.rifle, SKIN.mortarTube],
} as const
export type GroundProgram = keyof typeof GROUND_PROGRAMS

const PROGRAM_OF = new Map<number, GroundProgram>((Object.keys(GROUND_PROGRAMS) as GroundProgram[])
  .flatMap((p) => GROUND_PROGRAMS[p].map((k) => [k, p] as const)))

/** 照著色器程式把一塊幾何切開：每支程式要畫的三角形各一份新的幾何（有索引），沒有三角形的不列。`g` 不共用頂點 */
export function splitByProgram(g: BufferGeometry): Map<GroundProgram, BufferGeometry> {
  const kind = g.getAttribute('skinKind')
  const picks = new Map<GroundProgram, number[]>()
  for (let i = 0; i < kind.count; i += 3) {
    const program = PROGRAM_OF.get(kind.getX(i))!
    let list = picks.get(program)
    if (list === undefined) picks.set(program, list = [])
    list.push(i, i + 1, i + 2)
  }
  const out = new Map<GroundProgram, BufferGeometry>()
  for (const [program, list] of picks) {
    const part = new BufferGeometry()
    for (const [name, a] of Object.entries(g.attributes)) {
      const from = a.array, size = a.itemSize
      const to = new (from.constructor as new (n: number) => typeof from)(list.length * size)
      list.forEach((i, k) => { for (let c = 0; c < size; c++) to[k * size + c] = from[i * size + c]! })
      part.setAttribute(name, new BufferAttribute(to, size, a.normalized))
    }
    out.set(program, weldVertices(part))
  }
  return out
}

/** GLB 材質名 → 表面種類。表裡沒有的當烤漆 */
export const SKIN_OF_MATERIAL: Readonly<Record<string, number>> = {
  LP_ArmorGreen: SKIN.paint,
  LP_TruckGreen: SKIN.paint,
  LP_GunGrey: SKIN.paint,
  LP_Steel: SKIN.steel,
  LP_Track: SKIN.track,
  LP_Tire: SKIN.tire,
  LP_Canvas: SKIN.canvas,
  LP_Glass: SKIN.glass,
}

/** 一格體積的大小（x、y、z 各幾個格子）；整張圖橫、直各排幾格 */
export const SKIN_VOLUME = { x: 48, y: 24, z: 64, columns: 4, rows: 4 } as const
export const SKIN_CELLS = SKIN_VOLUME.columns * SKIN_VOLUME.rows
/** 模型四周留的空白，m。要大於著色器往外探的距離 */
const MARGIN = 0.5

/** 版面掛在幾何 `userData` 的這個鍵。低模與它的正式模型是同一份 */
export const SKIN_LAYOUT_KEY = 'skinLayout'

/**
 * 使用痕跡的一塊：從 `from` 到 `to` 的線段周圍 `radius` 以內，越靠近線段越重。座標是整台靜止姿勢的模型座標，m。
 * 兩種都給的地方是油污：黑而且有光澤
 */
export interface SkinStain {
  readonly from: readonly [number, number, number]
  readonly to: readonly [number, number, number]
  readonly radius: number
  /** 燻黑與油污，0…1：砲口、砲閂 */
  readonly grime?: number
  /** 磨損，0…1：踩踏的平台與腳架、手摸的把手與裝填的地方 */
  readonly wear?: number
}

/** 一種車輛或砲的表面登記 */
export interface GroundSkinSpec {
  /** 底漆的顏色（sRGB）：預設塗裝的漆，也是冬季白漆磨掉之後露出來的那一層 */
  readonly paint: number
  readonly stains: readonly SkinStain[]
  /** 節點名的開頭 → 表面種類，排前面的優先；沒列到的照材質名（`SKIN_OF_MATERIAL`）。高低模共用 */
  readonly nodes?: readonly (readonly [prefix: string, kind: number])[]
  /** 整台用得多舊，0…2：稜邊掉漆、刮痕、鏽水、泥巴都跟著變多，超過 1 的部分是漏油與褪色（白漆底下的不算）。省略 = 0，只有 `stains` 那幾處有磨損 */
  readonly used?: number
  /** 沒刷白漆的時候 `used` 再加多少。省略 = 0 */
  readonly grubby?: number
  /** 車身兩側的白星（`plate`、`cab`、`cast` 那幾個零件上）：中心的 y、z 與半徑；`hood` 是引擎蓋上那一顆的 z（大三成），省略 = 沒有。m */
  readonly star?: {
    readonly y: number; readonly z: number; readonly r: number; readonly hood?: number
    /** 顏色（sRGB）。省略 = 灰白 */
    readonly color?: number
    /** 畫成黑底白邊的十字，不是星星 */
    readonly cross?: boolean
    /** 引擎蓋那一顆外面加一圈，保險桿中間多一顆小的 */
    readonly ringed?: boolean
  }
  /** 引擎蓋兩側的車號：上面一行 USA、下面七位數。中心的 y、z 與字高，m */
  readonly serial?: { readonly y: number; readonly z: number; readonly height: number; readonly number: number }
  /** 輪圈的半徑，m：輪胎側面與 `hub` 零件在這以內畫成輪圈，以外是橡膠。省略 = 不畫 */
  readonly rim?: number
  /** 輪圈漆成車身的顏色。省略 = 深灰的鋼圈 */
  readonly rimPainted?: boolean
  /** 駕駛室兩側的車門（`planks`、`cab` 那幾個零件上），m：前後緣的 z、上下緣的 y、窗戶下緣的 y */
  readonly door?: {
    readonly z: readonly [number, number]; readonly y: readonly [number, number]; readonly sill: number
    /** 窗戶下緣以上，前緣每高一公尺往後斜多少公尺（跟著擋風玻璃的柱子）。省略 = 直的 */
    readonly rake?: number
    /** 窗玻璃的前後緣 z（前緣取下角）、上下緣 y：外圍畫一圈膠條。省略 = 不畫 */
    readonly pane?: { readonly z: readonly [number, number]; readonly y: readonly [number, number] }
  }
}

/** 一支 GLB 的體積：第幾格、格子原點的模型座標、格子邊長（m） */
export interface GroundSkinLayout {
  readonly cell: number
  readonly origin: readonly [number, number, number]
  readonly step: number
  /** 泥巴濺多高，m。有履帶或輪子的才會濺高 */
  readonly mud: number
  readonly spec: GroundSkinSpec
}

export function groundSkinLayout(
  min: Vector3, max: Vector3, cell: number, drives: boolean, spec: GroundSkinSpec,
): GroundSkinLayout {
  if (cell < 0 || cell >= SKIN_CELLS) throw new Error(`車輛的體積圖只有 ${SKIN_CELLS} 格，第 ${cell} 格排不下`)
  const V = SKIN_VOLUME
  const step = Math.max(
    (max.x - min.x + 2 * MARGIN) / V.x, (max.y - min.y + 2 * MARGIN) / V.y, (max.z - min.z + 2 * MARGIN) / V.z)
  return {
    cell, step, spec, mud: drives ? 1 : 0.3,
    origin: [(min.x + max.x - V.x * step) / 2, min.y - MARGIN, (min.z + max.z - V.z * step) / 2],
  }
}

/** 寫頂點資料。`geo` 是一個零件，要在拆砲塔之前呼叫 */
export function applySkin(geo: BufferGeometry, kind: number, L: GroundSkinLayout): void {
  const n = geo.getAttribute('position').count
  geo.setAttribute('skinAt', geo.getAttribute('position').clone())
  const k = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    k[i * 2] = kind
    k[i * 2 + 1] = L.cell
  }
  geo.setAttribute('skinKind', new BufferAttribute(k, 2))
  geo.computeBoundingBox()
  const { min, max } = geo.boundingBox!
  const p = geo.getAttribute('position')
  const part = new Float32Array(n * 3), size = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    part.set([p.getX(i) - min.x, p.getY(i) - min.y, p.getZ(i) - min.z], i * 3)
    size.set([max.x - min.x, max.y - min.y, max.z - min.z], i * 3)
  }
  geo.setAttribute('skinPart', new BufferAttribute(part, 3))
  geo.setAttribute('skinSize', new BufferAttribute(size, 3))
}

/**
 * 沿一個軸的移動平均，半徑 `r` 格，寫進 `out`；超出範圍的當作最邊上那一格。
 * 一層一層順著記憶體走：一艘船幾百萬格，跳著讀會慢好幾倍
 */
function blur(src: Float32Array, out: Float32Array, n: readonly number[], axis: number, r: number): void {
  const stride = axis === 0 ? 1 : axis === 1 ? n[0]! : n[0]! * n[1]!
  const len = n[axis]!, block = stride * len
  const w = 1 / (2 * r + 1)
  // 同一層的每一條線各一個總和
  const sum = new Float64Array(stride)
  for (let start = 0; start < src.length; start += block) {
    sum.fill(0)
    for (let k = -r; k <= r; k++) {
      const from = start + Math.min(len - 1, Math.max(0, k)) * stride
      for (let s = 0; s < stride; s++) sum[s]! += src[from + s]!
    }
    for (let k = 0; k < len; k++) {
      const to = start + k * stride
      const add = start + Math.min(len - 1, k + r + 1) * stride, drop = start + Math.max(0, k - r) * stride
      for (let s = 0; s < stride; s++) {
        const v = sum[s]!
        out[to + s] = v * w
        sum[s] = v + (src[add + s]! - src[drop + s]!)
      }
    }
  }
}

/** 凸塊：最長的一邊、最薄的一邊（m）與離地多高才算 */
const LUMP = { long: 1.25, thin: 0.05, above: 0.5 }
/** 一台最多幾塊凸塊；多的不畫 */
export const SKIN_LUMPS = 32
/** 會被當成凸塊的種類。著色器在凸塊自己的下緣畫髒的也是這幾種（`render/groundSkin.ts`） */
const LUMP_KINDS: ReadonlySet<number> = new Set([SKIN.paint, SKIN.cast, SKIN.manhole, SKIN.visor])

/**
 * 貼在車身上的小凸塊（艙門、護蓋、鉤座、工具箱）下緣積的髒：每一塊沿著最低的那一邊一條。
 * 只有整台用得舊的（`used` ≥ 1）才有。零件由頂點的 `skinPart`、`skinSize` 認出來，幾何併過也可以
 */
export function lumpStains(parts: readonly BufferGeometry[], spec: GroundSkinSpec): SkinStain[] {
  if ((spec.used ?? 0) < 1) return []
  const lumps = new Map<string, { floor: number; size: Vector3; low: Vector3[] }>()
  for (const g of parts) {
    const at = g.getAttribute('skinAt'), part = g.getAttribute('skinPart'), kind = g.getAttribute('skinKind')
    const box = g.getAttribute('skinSize')
    for (let i = 0; i < at.count; i++) {
      if (!LUMP_KINDS.has(kind.getX(i))) continue
      const size = new Vector3().fromBufferAttribute(box, i)
      const floor = at.getY(i) - part.getY(i)
      if (Math.max(size.x, size.y, size.z) > LUMP.long || Math.min(size.x, size.y, size.z) < LUMP.thin || floor < LUMP.above) continue
      const key = [at.getX(i) - part.getX(i), floor, at.getZ(i) - part.getZ(i), size.x, size.y, size.z].map((v) => v.toFixed(2)).join()
      let lump = lumps.get(key)
      if (lump === undefined) lumps.set(key, lump = { floor, size, low: [] })
      if (part.getY(i) < 0.03 + 0.1 * size.y) lump.low.push(new Vector3().fromBufferAttribute(at, i))
    }
  }
  return [...lumps.values()].map(({ low }) => {
    const span = (a: 'x' | 'z'): number => Math.max(...low.map((p) => p[a])) - Math.min(...low.map((p) => p[a]))
    const axis = span('x') > span('z') ? 'x' : 'z'
    low.sort((a, b) => a[axis] - b[axis])
    const from = low[0]!, to = low[low.length - 1]!
    return { from: from.toArray(), to: to.toArray(), radius: 0.3, grime: 0.35 }
  })
}

/**
 * 一堆三角形佔住的空間有多滿（0…1），照 `radii`（m）平均成近、遠兩份：近的一次、遠的兩次。
 * 模型是空殼，外面淹不到的格子算實心；`floor`（第幾層格子）以下也算實心。伸出格子的部分不算
 *
 * @param soups 每一塊的頂點，xyz 連排；三個頂點一個三角形、不共用頂點
 */
export function fullness(
  soups: readonly ArrayLike<number>[], origin: readonly [number, number, number], n: readonly [number, number, number],
  step: number, radii: readonly [number, number], floor: number,
): [near: Float32Array, wide: Float32Array] {
  const total = n[0] * n[1] * n[2]
  const [ox, oy, oz] = origin
  // 0 = 還不知道、1 = 模型的表面、2 = 外面
  const grid = new Uint8Array(total)
  for (const p of soups) {
    for (let t = 0; t + 8 < p.length; t += 9) {
      const ax = p[t]!, ay = p[t + 1]!, az = p[t + 2]!
      const ux = p[t + 3]! - ax, uy = p[t + 4]! - ay, uz = p[t + 5]! - az
      const vx = p[t + 6]! - ax, vy = p[t + 7]! - ay, vz = p[t + 8]! - az
      const long = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz))
      const steps = Math.max(1, Math.ceil(long / (step * 0.5)))
      for (let i = 0; i <= steps; i++) {
        for (let j = 0; i + j <= steps; j++) {
          const a = i / steps, b = j / steps
          const x = Math.floor((ax + ux * a + vx * b - ox) / step)
          const y = Math.floor((ay + uy * a + vy * b - oy) / step)
          const z = Math.floor((az + uz * a + vz * b - oz) / step)
          if (x >= 0 && y >= 0 && z >= 0 && x < n[0] && y < n[1] && z < n[2]) grid[(z * n[1] + y) * n[0] + x] = 1
        }
      }
    }
  }
  // 從上面的角落往內淹：一次填滿 x 向的一段，再看上下前後四排
  const row = n[0], layer = n[0] * n[1]
  const stack: number[] = []
  const seed = (i: number): void => {
    if (grid[i] !== 0) return
    grid[i] = 2
    stack.push(i)
  }
  seed((n[1] - 1) * row)
  while (stack.length > 0) {
    const i = stack.pop()!
    const first = i - i % row, z = Math.floor(i / layer), y = (first - z * layer) / row
    let a = i, b = i
    while (a > first && grid[a - 1] === 0) grid[--a] = 2
    while (b < first + row - 1 && grid[b + 1] === 0) grid[++b] = 2
    for (let c = a; c <= b; c++) {
      if (y > 0) seed(c - row)
      if (y < n[1] - 1) seed(c + row)
      if (z > 0) seed(c - layer)
      if (z < n[2] - 1) seed(c + layer)
    }
  }
  const full = new Float32Array(total)
  for (let i = 0; i < total; i += row) {
    const outside = Math.min(1, Math.max(0, floor - (i / row) % n[1]))
    for (let c = i; c < i + row; c++) full[c] = grid[c] === 2 ? outside : 1
  }
  const smooth = (meters: number, times: number): Float32Array => {
    const r = Math.max(1, Math.round(meters / step))
    let from: Float32Array = full, to: Float32Array = new Float32Array(total), spare: Float32Array | undefined
    for (let k = 0; k < times * 3; k++) {
      blur(from, to, n, k % 3, r)
      // `full` 兩份都要讀，不能拿來寫
      const next = from === full ? spare ??= new Float32Array(total) : from
      from = to
      to = next
    }
    return from
  }
  return [smooth(radii[0], 1), smooth(radii[1], 2)]
}

/**
 * 一台的四個通道（0…255）：近處（約 0.15 m）與附近（約 0.5 m）有多滿、燻黑與油污、磨損。
 * 模型是空殼，外面淹不到的格子算實心；地面（y < 0）也算實心，車底與輪子旁邊才會暗。
 *
 * @param parts 這一台的每一塊幾何，讀 `skinAt`（靜止姿勢）；三個頂點一個三角形、不共用頂點
 */
export function skinVolume(parts: readonly BufferGeometry[], L: GroundSkinLayout): Uint8Array {
  const n = [SKIN_VOLUME.x, SKIN_VOLUME.y, SKIN_VOLUME.z] as const
  const total = n[0] * n[1] * n[2]
  const [ox, oy, oz] = L.origin
  const [near, wide] = fullness(parts.map((g) => g.getAttribute('skinAt').array), L.origin, n, L.step, [0.1, 0.25], -oy / L.step)
  const out = new Uint8Array(total * 4)
  for (let i = 0; i < total; i++) {
    out[i * 4] = Math.round(near[i]! * 255)
    out[i * 4 + 1] = Math.round(wide[i]! * 255)
  }
  for (const s of [...L.spec.stains, ...lumpStains(parts, L.spec)]) {
    const d = [s.to[0] - s.from[0], s.to[1] - s.from[1], s.to[2] - s.from[2]] as const
    const long = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
    // 半徑以外碰不到，只看線段外框裡的格子
    const reach = (a: 0 | 1 | 2): [first: number, last: number] => [
      Math.max(0, Math.floor((Math.min(s.from[a], s.to[a]) - s.radius - L.origin[a]) / L.step - 0.5)),
      Math.min(n[a] - 1, Math.ceil((Math.max(s.from[a], s.to[a]) + s.radius - L.origin[a]) / L.step - 0.5)),
    ]
    const [i0, i1] = reach(0), [j0, j1] = reach(1), [k0, k1] = reach(2)
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = ox + (i + 0.5) * L.step - s.from[0]
      const y = oy + (j + 0.5) * L.step - s.from[1]
      const z = oz + (k + 0.5) * L.step - s.from[2]
      const t = long === 0 ? 0 : Math.min(1, Math.max(0, (x * d[0] + y * d[1] + z * d[2]) / long))
      const near01 = 1 - Math.hypot(x - d[0] * t, y - d[1] * t, z - d[2] * t) / s.radius
      if (near01 <= 0) continue
      const amount = near01 * near01 * (3 - 2 * near01) * 255
      const at = ((k * n[1] + j) * n[0] + i) * 4
      out[at + 2] = Math.max(out[at + 2]!, Math.round(amount * (s.grime ?? 0)))
      out[at + 3] = Math.max(out[at + 3]!, Math.round(amount * (s.wear ?? 0)))
    }
  }
  return out
}
