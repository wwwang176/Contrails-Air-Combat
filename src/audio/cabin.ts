import type { Category } from './catalog'
import { createCabinFilter, type CabinFilter, type CabinSound } from './cabinFilter'

/**
 * # 坐在座艙裡聽到的聲音
 *
 * 聲音分五組，各自過一道座艙隔音（`cabinFilter.ts`）。`direct` 不過：機身傳來的聲音、耳機裡的聲音
 * 與命中回饋，座艙裡外一樣。
 *
 * 【要靠耳朵提防的還聽得到】外面的聲音壓最多，但高頻最多少 22 dB（18 加整體 4），敵機靠近、
 * 子彈掠過仍然分辨得出來。
 *
 * 【爆炸與砲擊另外一組】低沉的巨響隔著機身照樣傳進來。跟其他外面的聲音壓得一樣多的話，
 * 三百公尺外的砲彈爆炸會被引擎聲蓋掉。
 */
export const CABIN: Readonly<Record<CabinGroup, CabinSound>> = {
  outside: { cornerHz: 500, floorDb: -18, bassDb: 0, gainDb: -4 },
  boom: { cornerHz: 1000, floorDb: -9, bassDb: 3, gainDb: 0 },
  engine: { cornerHz: 800, floorDb: -12, bassDb: 3, gainDb: 0 },
  wind: { cornerHz: 700, floorDb: -12, bassDb: 0, gainDb: -3 },
  guns: { cornerHz: 1000, floorDb: -9, bassDb: 3, gainDb: 0 },
}

export type CabinGroup = 'outside' | 'boom' | 'engine' | 'wind' | 'guns'
export type CabinRoute = CabinGroup | 'direct'

/** 進出座艙的漸變，s */
const CABIN_FADE = 0.2

/** 每一類聲音走哪一組。介面音效走自己的 context，不經過這裡 */
export const CABIN_ROUTE: Readonly<Record<Category, CabinRoute>> = {
  engineSelf: 'engine',
  // 警笛裝在自己的起落架上，跟引擎一樣隔著機身聽
  sirenSelf: 'engine',
  wind: 'wind',
  fireSelf: 'guns',

  engine: 'outside', fire: 'outside', turret: 'outside', siren: 'outside', vehicle: 'outside',
  splash: 'outside',
  flyby: 'outside', whistle: 'outside', impact: 'outside', waterHit: 'outside', thunder: 'outside',

  explosion: 'boom', blast: 'boom', cannon: 'boom', flakBurst: 'boom',

  hitSelf: 'direct', damage: 'direct', rattle: 'direct', reload: 'direct',
  radio: 'direct', warn: 'direct', ui: 'direct',
  // 【命中回饋不隔】它是告訴玩家打中了的訊號，壓下去會被引擎聲蓋掉
  hitDealt: 'direct', hitOwn: 'direct',
}

export interface Cabin {
  /** 這一組聲音要接到哪裡 */
  readonly input: Readonly<Record<CabinRoute, AudioNode>>
  /** 坐進去或離開。每一幀都可以叫，沒變就不動作 */
  setInside(inside: boolean): void
}

export function createCabin(ctx: BaseAudioContext, output: AudioNode): Cabin {
  const filters: CabinFilter[] = []
  const bus = (g: CabinGroup): AudioNode => {
    const f = createCabinFilter(ctx, CABIN[g])
    f.output.connect(output)
    filters.push(f)
    return f.input
  }
  const input = { outside: bus('outside'), boom: bus('boom'), engine: bus('engine'), wind: bus('wind'), guns: bus('guns'), direct: output }
  let now = false
  return {
    input,
    setInside(inside) {
      if (inside === now) return
      now = inside
      for (const f of filters) f.set(inside ? 1 : 0, CABIN_FADE)
    },
  }
}
