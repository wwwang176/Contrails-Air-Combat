/** 刻度對照：讀數 → 角度（度，順時針）。讀數由小到大 */
export type DialTable = readonly (readonly [value: number, degrees: number])[]

/**
 * 指針讀什麼。`map`（進氣壓力）與 `rpm`（轉速）飛行模型沒有，照油門推估（`CockpitConfig.engine`）
 */
export type NeedleSource =
  | 'alt_ft' | 'alt_m' | 'ias_kt' | 'ias_kmh' | 'climb_ms' | 'climb_kfpm'
  | 'map' | 'rpm' | 'turn_dps' | 'heading'

/** `per`：讀數每多少轉一整圈；`table`：照對照表，超出兩端就停在兩端 */
export type Needle =
  | { readonly src: NeedleSource; readonly per: number }
  | { readonly src: NeedleSource; readonly table: DialTable }

/** 反射瞄準具的分劃。單位 mil；角度從右邊起逆時針，度。畫在無限遠，跟著機身軸走 */
export interface Reticle {
  /** 線性 RGB */
  readonly color: readonly [number, number, number]
  /** 線的粗細 */
  readonly width: number
  /** 中心圓點的半徑，0 = 沒有 */
  readonly dot: number
  /** 實線圓的半徑 */
  readonly rings: readonly number[]
  /** 實線圓每 45 度斷開的半寬 */
  readonly gap?: number
  /** 虛線圓：半徑、段數、起始角 */
  readonly dashed?: readonly (readonly [number, number, number])[]
  /** 由中心往外的直線：角度、起、迄 */
  readonly spokes?: readonly (readonly [number, number, number])[]
  /** 沿著某個方向等距的短橫線：角度、間距、條數、半長 */
  readonly ticks?: readonly (readonly [number, number, number, number])[]
  /** 六個菱形：內圈半徑、長、半寬 */
  readonly diamonds?: readonly [number, number, number]
}

/** 一台的座艙。模型在 `models-src/<id>_cockpit.glb`，貼圖在 `public/textures/cockpit/` */
export interface CockpitConfig {
  /** 飛行員的眼睛，機體座標，m */
  readonly eye: readonly [number, number, number]
  /** 主翼從這裡才開始畫，m：主翼是一整片穿過機身的，機身裡那一段會橫在座艙地板上 */
  readonly clipX: number
  /** `false`：內裝自己有整套窗框，外觀模型的窗框不畫 */
  readonly ownFrames?: boolean
  /** 外觀的窗柱或窗下緣有一部分是機身蒙皮、又跟內裝的窗框錯開幾公分：中間那條縫要補玻璃 */
  readonly skinPosts?: boolean
  /** 外觀模型的座艙坑壁沒有獨立材質時給：這個範圍（兩個對角，機體座標，m）裡朝內的面不畫 */
  readonly pitBox?: readonly [readonly [number, number, number], readonly [number, number, number]]
  /** 正前方的風擋是防彈玻璃：中彈不穿，碎成一團白。省略 = 會穿 */
  readonly armored?: boolean
  /** 進氣壓力與轉速在油門 0 與 1 時的讀數 */
  readonly engine: { readonly map: readonly [number, number]; readonly rpm: readonly [number, number] }
  /** 操縱柱往前推到底、往後拉到底的角度，度。省略 = 16 */
  readonly stick?: readonly [push: number, pull: number]
  /** 踏板踩到底轉多少，rad；負的是踏板吊在軸下面。省略 = 0.42 */
  readonly pedals?: number
  readonly needles: Readonly<Record<string, Needle>>
  /** 側滑儀的球左右最多移動多少，m */
  readonly ball: number
  /** 座艙裡看得到的活動機槍：砲塔的 id。槍座在 `mg15.glb` 的 `Mount_<代號>` */
  readonly gun?: string
  /** 有陀螺航向的帶子 */
  readonly compass?: boolean
  /** 反射瞄準具。省略 = 沒有（轟炸機的駕駛） */
  readonly sight?: Reticle
}

/** 查對照表，兩端夾住、中間線性 */
export function dialAngle(table: DialTable, value: number): number {
  for (let i = 1; i < table.length; i++) {
    const [a, p] = table[i - 1]!, [b, q] = table[i]!
    if (value <= b) return p + (q - p) * Math.max(0, value - a) / (b - a)
  }
  return table[table.length - 1]![1]
}

/** 一根指針的角度，度，順時針 */
export function needleAngle(n: Needle, value: number): number {
  return 'per' in n ? (value % n.per) / n.per * 360 : dialAngle(n.table, value)
}
