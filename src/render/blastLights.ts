import { Color, Group, PointLight, Vector3 } from 'three'
import { ordnanceShakeScale } from '../camera/cameraShake'

type V3 = Vector3

/**
 * # 爆炸的閃光
 *
 * 炸彈、魚雷、擊墜、地面目標、艦上砲位與高射砲。固定 `BLAST_LIGHT_COUNT` 盞
 * 點光源；一次爆炸借一盞，亮一下就熄。**燈照地面、海、船與飛機，同一份位置
 * 與強度也餵給煙的著色器**（`smokeLighting.ts`）—— 煙與地面被同一盞光照亮。
 *
 * 【為什麼燈數固定】`MeshStandardMaterial` 的著色器依光源數編譯：場景裡多一盞
 * 燈，每一個受光材質都重編一次，幾百毫秒的卡頓會落在爆炸那一刻。燈開場就
 * 掛著、沒在用的強度 0。
 *
 * 【很多顆同時爆】燈不會變多。新的爆炸先用熄著的燈，全亮著就搶**最早點的**
 * 那一盞，不比亮暗 —— 最新的爆炸一定有光。一串連投的炸彈於是是一道沿落彈線
 * 往前滾的閃光。
 */

export const BLAST_LIGHT_COUNT = 2
/** 最小當量的閃光秒數 */
export const BLAST_LIGHT_SECONDS_MIN = 0.1
/** 基準彈（尺度 1）以上的閃光秒數 */
export const BLAST_LIGHT_SECONDS_MAX = 0.3
/** 火光的顏色。**起始值，由試飛裁定。** */
export const BLAST_LIGHT_COLOR = 0xffa24a
/**
 * 基準彈的峰值強度，燭光。three 的點光源是 1/d² 衰減：爆心上方 30 m 的地面
 * 照度約 I / 900。**起始值，由試飛裁定。**
 */
export const BLAST_LIGHT_INTENSITY = 3e4
/** 基準彈的照射半徑，m。超過就完全不照（three 的截止距離）。**起始值。** */
export const BLAST_LIGHT_DISTANCE = 400
/**
 * 爆炸照在煙上的半徑是燈的照射半徑乘這個數。地面與飛機照原半徑；砲口閃光照煙也照原半徑
 */
export const BLAST_SMOKE_REACH = 0.67
/**
 * 離鏡頭超過這個距離的爆炸不點燈，m。遠處的一顆小炸彈不該搶走近處正在亮的
 * 那一盞，而那麼遠的閃光在畫面上也照不到什麼。
 */
export const BLAST_LIGHT_CULL = 4000
/** 燈放在爆心上方多高，m —— 貼著地面放的話只照得到腳下那一小圈 */
export const BLAST_LIGHT_LIFT = 10

/** 砲口近距離閃光，與爆炸共用固定燈池，亮度與範圍獨立調整。 */
export const MUZZLE_LIGHT_INTENSITY = 5000
export const MUZZLE_LIGHT_DISTANCE = 14
export const MUZZLE_LIGHT_SECONDS = 0.12

/**
 * 當量尺度 → 閃光的尺度（亮度與照射半徑都乘它）。**與鏡頭震動同一條曲線**
 * （`ordnanceShakeScale`）：基準彈以上原樣，以下大幅放大 —— 線性的話 60 kg
 * 彈只有基準彈一成的亮度，畫面上看不出來。兩者一起調，一顆炸彈的「晃」與
 * 「亮」才對得上。
 */
export function blastLightScale(scale: number): number {
  return ordnanceShakeScale(scale)
}

/** 閃光秒數：0.1 秒起，當量越大越久，基準彈以上 0.3 秒。 */
export function blastLightSeconds(scale: number): number {
  if (scale >= 1) return BLAST_LIGHT_SECONDS_MAX
  const s = scale > 0 ? scale : 0
  return BLAST_LIGHT_SECONDS_MIN + (BLAST_LIGHT_SECONDS_MAX - BLAST_LIGHT_SECONDS_MIN) * s
}

/** 亮度比例：爆炸那一刻 1，剩餘時間比例的平方，到時間歸零。 */
export function blastLightFalloff(age: number, seconds: number): number {
  if (age <= 0) return 1
  if (!(seconds > 0) || age >= seconds) return 0
  const left = 1 - age / seconds
  return left * left
}

/** 煙的著色器讀的那一份。**三個陣列的長度恆為 `BLAST_LIGHT_COUNT`** */
export interface BlastLightUniforms {
  readonly uBlastLightPos: { readonly value: V3[] }
  /** 燈色 × 亮度比例 × 閃光尺度。熄著的是零向量 */
  readonly uBlastLightColor: { readonly value: V3[] }
  readonly uBlastLightRadius: { readonly value: number[] }
}

export function createBlastLightUniforms(): BlastLightUniforms {
  const vecs = (): V3[] => Array.from({ length: BLAST_LIGHT_COUNT }, () => new Vector3())
  return {
    uBlastLightPos: { value: vecs() },
    uBlastLightColor: { value: vecs() },
    uBlastLightRadius: { value: new Array<number>(BLAST_LIGHT_COUNT).fill(0) },
  }
}

export interface BlastLights {
  readonly object: Group
  readonly smokeUniforms: BlastLightUniforms
  /**
   * 一次爆炸。`scale` 是爆炸相似律的線性尺度（`blastScaleOf` 或各爆炸的震動
   * 尺度），`cam` 是相機位置。**不配置。**
   *
   * @param amplify 小當量要不要照 `blastLightScale` 放大。高砲傳 false ——
   *   火網下每秒好幾發，放大的話整片一直大亮
   */
  flash(x: number, y: number, z: number, scale: number, cam: V3, amplify?: boolean): void
  /** 小範圍砲口閃光，位置就在管口，不套爆心的高度補償。 */
  flashMuzzle(x: number, y: number, z: number, cam: V3, scale?: number): void
  /** 推進畫面時間。每一渲染幀一次 */
  step(dt: number): void
  /** 全部熄掉。換一場戰鬥時呼叫 */
  reset(): void
  dispose(): void
}

export function createBlastLights(): BlastLights {
  const object = new Group()
  const lights: PointLight[] = []
  for (let k = 0; k < BLAST_LIGHT_COUNT; k++) {
    const l = new PointLight(BLAST_LIGHT_COLOR, 0, BLAST_LIGHT_DISTANCE, 2)
    // 【燈在每一個圖層都亮】three 只收 `light.layers.test(camera.layers)` 的燈，
    // 而低解析度煙那一趟只開第 1 層 —— 燈只在第 0 層的話兩趟的燈數不同，每個
    // 受光材質每幀重算 shader program
    l.layers.enableAll()
    object.add(l)
    lights.push(l)
  }
  const smokeUniforms = createBlastLightUniforms()
  const base = new Color(BLAST_LIGHT_COLOR)
  const age = new Float32Array(BLAST_LIGHT_COUNT)
  const seconds = new Float32Array(BLAST_LIGHT_COUNT)
  const size = new Float32Array(BLAST_LIGHT_COUNT)
  const radius = new Float32Array(BLAST_LIGHT_COUNT)
  /** 砲口光只能借空位或替換另一盞砲口光，不搶尚未結束的爆炸。 */
  const muzzle = new Uint8Array(BLAST_LIGHT_COUNT)
  /** 每一盞是第幾次點的，越小越早 */
  const born = new Float64Array(BLAST_LIGHT_COUNT)
  let serial = 0

  function apply(k: number): void {
    const l = lights[k]!
    const f = size[k]! > 0 ? blastLightFalloff(age[k]!, seconds[k]!) : 0
    if (f <= 0) size[k] = 0
    const s = size[k]!
    l.intensity = BLAST_LIGHT_INTENSITY * s * f
    l.distance = s > 0 ? radius[k]! : 0
    smokeUniforms.uBlastLightPos.value[k]!.copy(l.position)
    smokeUniforms.uBlastLightColor.value[k]!.set(base.r, base.g, base.b).multiplyScalar(s * f)
    smokeUniforms.uBlastLightRadius.value[k] = l.distance * (muzzle[k] === 1 ? 1 : BLAST_SMOKE_REACH)
  }

  function ignite(x: number, y: number, z: number, s: number, distance: number,
    duration: number, cam: V3, lift: number, isMuzzle = false): void {
    if (s <= 0) return
    const dx = x - cam.x
    const dy = y - cam.y
    const dz = z - cam.z
    if (dx * dx + dy * dy + dz * dz > BLAST_LIGHT_CULL * BLAST_LIGHT_CULL) return
    // 熄著先用；再替換砲口光；同類才取最早點的。爆炸的既有先後規則不變。
    let k = -1
    for (let i = 0; i < BLAST_LIGHT_COUNT; i++) {
      if (size[i]! <= 0) { k = i; break }
      if (isMuzzle && muzzle[i] === 0) continue
      if (k < 0 || muzzle[i]! > muzzle[k]!
        || (muzzle[i] === muzzle[k] && born[i]! < born[k]!)) k = i
    }
    if (k < 0) return
    born[k] = ++serial
    muzzle[k] = isMuzzle ? 1 : 0
    lights[k]!.position.set(x, y + lift, z)
    age[k] = 0
    seconds[k] = duration
    size[k] = s
    radius[k] = distance
    apply(k)
  }

  return {
    object,
    smokeUniforms,
    flash(x, y, z, scale, cam, amplify = true) {
      const s = amplify ? blastLightScale(scale) : scale > 0 ? scale : 0
      ignite(x, y, z, s, BLAST_LIGHT_DISTANCE * s, blastLightSeconds(scale), cam, BLAST_LIGHT_LIFT)
    },
    flashMuzzle(x, y, z, cam, scale = 1) {
      if (!(scale > 0)) return
      ignite(x, y, z, MUZZLE_LIGHT_INTENSITY * scale * scale / BLAST_LIGHT_INTENSITY,
        MUZZLE_LIGHT_DISTANCE * scale, MUZZLE_LIGHT_SECONDS, cam, 0, true)
    },
    step(dt) {
      for (let k = 0; k < BLAST_LIGHT_COUNT; k++) {
        if (size[k]! <= 0) continue
        age[k] = age[k]! + dt
        apply(k)
      }
    },
    reset() {
      for (let k = 0; k < BLAST_LIGHT_COUNT; k++) {
        age[k] = 0
        size[k] = 0
        apply(k)
      }
    },
    dispose() {
      for (const l of lights) l.dispose()
    },
  }
}
