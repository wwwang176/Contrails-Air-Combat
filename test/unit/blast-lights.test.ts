import { describe, it, expect } from 'vitest'
import { Vector3, type PointLight } from 'three'
import {
  BLAST_LIGHT_COUNT, BLAST_LIGHT_CULL, BLAST_LIGHT_INTENSITY, BLAST_LIGHT_SECONDS_MAX,
  BLAST_LIGHT_SECONDS_MIN, blastLightFalloff, blastLightSeconds, createBlastLights,
  BLAST_LIGHT_DISTANCE, BLAST_SMOKE_REACH, MUZZLE_LIGHT_INTENSITY, MUZZLE_LIGHT_DISTANCE, MUZZLE_LIGHT_SECONDS,
  type BlastLights,
} from '../../src/render/blastLights'
import { ordnanceShakeScale } from '../../src/camera/cameraShake'

/** 【用 import.meta.glob 而不是 fs】與 `camera-shake.test.ts` 讀 main.ts 接線同一個做法 */
const MAIN_SRC = Object.values(import.meta.glob('../../src/main.ts', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>)[0]!
const SCENE_FRAME_SRC = Object.values(import.meta.glob('../../src/app/battleSceneFrame.ts', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>)[0]!

const PRESENTATION = Object.values(import.meta.glob('../../src/render/blastPresentation.ts', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>)[0]!.replace(/\r\n/g, '\n').replace(/^  /gm, '')

const CAM = new Vector3(0, 300, 0)
const lightsOf = (b: BlastLights): PointLight[] => b.object.children as PointLight[]
const lit = (b: BlastLights): PointLight[] => lightsOf(b).filter((l) => l.intensity > 0)

/**
 * 炸彈與魚雷爆炸的閃光。
 *
 * 【它在防什麼】燈數一變每個受光材質就重編著色器（幾百毫秒的卡頓），所以
 * 燈是固定幾盞、沒在用的強度 0；很多顆同時爆也只借那幾盞。
 */
describe('blastLightSeconds：閃光持續時間', () => {
  it('落在 0.1–0.3 秒，當量越大越久', () => {
    expect(blastLightSeconds(0.11)).toBeGreaterThanOrEqual(BLAST_LIGHT_SECONDS_MIN)
    expect(blastLightSeconds(0.11)).toBeLessThan(blastLightSeconds(0.5))
    expect(blastLightSeconds(0.5)).toBeLessThan(blastLightSeconds(1))
    expect(blastLightSeconds(1)).toBe(BLAST_LIGHT_SECONDS_MAX)
    expect(blastLightSeconds(3)).toBe(BLAST_LIGHT_SECONDS_MAX)
    expect(BLAST_LIGHT_SECONDS_MIN).toBeCloseTo(0.1, 9)
    expect(BLAST_LIGHT_SECONDS_MAX).toBeCloseTo(0.3, 9)
  })
})

describe('blastLightFalloff：閃光的衰減', () => {
  it('一開始最亮、到時間歸零、中間單調變暗', () => {
    expect(blastLightFalloff(0, 0.2)).toBe(1)
    expect(blastLightFalloff(0.2, 0.2)).toBe(0)
    expect(blastLightFalloff(0.5, 0.2)).toBe(0)
    const a = blastLightFalloff(0.05, 0.2)
    const b = blastLightFalloff(0.1, 0.2)
    expect(a).toBeGreaterThan(b)
    expect(b).toBeGreaterThan(0)
  })
})

describe('createBlastLights：固定幾盞的燈池', () => {
  it('直射砲按尺寸縮放照射範圍與光強，零尺度不點燈', () => {
    const b = createBlastLights()
    b.flashMuzzle(0, 0, 0, CAM, 0.85)
    expect(lit(b)[0]!.intensity).toBeCloseTo(MUZZLE_LIGHT_INTENSITY * 0.85 ** 2, 2)
    expect(lit(b)[0]!.distance).toBeCloseTo(MUZZLE_LIGHT_DISTANCE * 0.85, 4)
    b.reset()
    b.flashMuzzle(0, 0, 0, CAM, 0)
    expect(lit(b)).toHaveLength(0)
    b.dispose()
  })

  it('砲口在原位短暫照亮周圍，光源與煙同步衰減，重用後恢復炸彈範圍', () => {
    const b = createBlastLights()
    b.flashMuzzle(10, 5, 20, CAM)
    const lamp = lit(b)[0]!
    const k = lightsOf(b).indexOf(lamp)
    expect(lamp.position.toArray()).toEqual([10, 5, 20])
    expect(lamp.intensity).toBeCloseTo(MUZZLE_LIGHT_INTENSITY, 3)
    expect(lamp.distance).toBe(MUZZLE_LIGHT_DISTANCE)
    expect(b.smokeUniforms.uBlastLightPos.value[k]!.equals(lamp.position)).toBe(true)
    expect(b.smokeUniforms.uBlastLightRadius.value[k]).toBe(MUZZLE_LIGHT_DISTANCE)
    b.step(MUZZLE_LIGHT_SECONDS / 2)
    expect(lamp.intensity).toBeCloseTo(MUZZLE_LIGHT_INTENSITY / 4, 3)
    b.step(MUZZLE_LIGHT_SECONDS)
    expect(lit(b)).toHaveLength(0)
    expect(b.smokeUniforms.uBlastLightColor.value[k]!.lengthSq()).toBe(0)
    expect(b.smokeUniforms.uBlastLightRadius.value[k]).toBe(0)
    b.flash(10, 5, 20, 1, CAM)
    expect(lit(b)[0]!.distance).toBe(BLAST_LIGHT_DISTANCE)
    expect(lit(b)[0]!.intensity).toBe(BLAST_LIGHT_INTENSITY)
    expect(lightsOf(b)).toHaveLength(BLAST_LIGHT_COUNT)
    b.reset()
    b.flashMuzzle(BLAST_LIGHT_CULL + 500, 0, 0, CAM)
    expect(lit(b)).toHaveLength(0)
  })

  it('開場就是固定盞數、全部圖層都亮、強度 0', () => {
    const b = createBlastLights()
    expect(lightsOf(b)).toHaveLength(BLAST_LIGHT_COUNT)
    for (const l of lightsOf(b)) {
      expect(l.isPointLight).toBe(true)
      expect(l.intensity).toBe(0)
      expect(l.layers.isEnabled(0)).toBe(true)
      expect(l.layers.isEnabled(1)).toBe(true)
    }
  })

  it('一次爆炸點亮一盞，放在爆心附近', () => {
    const b = createBlastLights()
    b.flash(100, 0, -200, 1, CAM)
    expect(lit(b)).toHaveLength(1)
    const p = lit(b)[0]!.position
    expect(p.x).toBeCloseTo(100, 6)
    expect(p.z).toBeCloseTo(-200, 6)
    expect(p.y).toBeGreaterThanOrEqual(0)
  })

  it('時間到就熄', () => {
    const b = createBlastLights()
    b.flash(0, 0, 0, 1, CAM)
    b.step(BLAST_LIGHT_SECONDS_MAX + 0.01)
    expect(lit(b)).toHaveLength(0)
  })

  it('小當量的閃光比大當量暗', () => {
    const small = createBlastLights()
    const big = createBlastLights()
    small.flash(0, 0, 0, 0.11, CAM)
    big.flash(0, 0, 0, 1, CAM)
    expect(lit(small)[0]!.intensity).toBeLessThan(lit(big)[0]!.intensity)
  })

  /** 【小彈也要看得出亮】與鏡頭震動同一條放大曲線，60 kg 彈不是基準彈的一成 */
  it('小當量的亮度照鏡頭震動的曲線放大', () => {
    const b = createBlastLights()
    b.flash(0, 0, 0, 0.11, CAM)
    const l = lit(b)[0]!
    // 尺度存在 Float32Array 裡，比到個位數就夠分出兩條曲線
    expect(l.intensity).toBeCloseTo(BLAST_LIGHT_INTENSITY * ordnanceShakeScale(0.11), 0)
    expect(l.intensity).toBeGreaterThan(BLAST_LIGHT_INTENSITY * 0.5)
  })

  /** 【很多顆同時爆】燈不會變多；熄著的先用，全亮著就搶最早點的那一盞 */
  it('燈滿了之後，新的爆炸搶最早點的那一盞', () => {
    const b = createBlastLights()
    b.flash(0, 0, 0, 1, CAM)
    b.step(0.2)
    // 再來 BLAST_LIGHT_COUNT 顆：先填空的燈，最後一顆搶走衰減中的第一盞
    const later = Array.from({ length: BLAST_LIGHT_COUNT }, (_, i) => 50 * (i + 1))
    for (const x of later) b.flash(x, 0, 0, 1, CAM)
    expect(lit(b)).toHaveLength(BLAST_LIGHT_COUNT)
    const xs = lit(b).map((l) => Math.round(l.position.x)).sort((p, q) => p - q)
    expect(xs).toEqual(later)
  })

  /** 【高射砲不放大】火網下每秒好幾發，套小當量放大曲線的話整片一直大亮 */
  it('不放大時亮度照原始尺度', () => {
    const b = createBlastLights()
    b.flash(0, 0, 0, 0.25, CAM, false)
    expect(lit(b)[0]!.intensity).toBeCloseTo(BLAST_LIGHT_INTENSITY * 0.25, 0)
  })

  /**
   * 【只看先後不看亮暗】最新的爆炸一定有光：暗的高射砲閃光照樣搶走最早點的
   * 那盞。同一幀點滿的幾盞年齡都是 0，先後要靠點燈的次序分，不能靠年齡。
   */
  it('燈滿了之後，暗的新閃光也搶最早點的那一盞；同一幀點的也分得出先後', () => {
    const b = createBlastLights()
    const full = Array.from({ length: BLAST_LIGHT_COUNT }, (_, i) => 50 * i)
    for (const x of full) b.flash(x, 0, 0, 1, CAM)
    const extra = [50 * BLAST_LIGHT_COUNT, 50 * (BLAST_LIGHT_COUNT + 1)]
    for (const x of extra) b.flash(x, 0, 0, 0.25, CAM, false)
    const xs = lit(b).map((l) => Math.round(l.position.x)).sort((p, q) => p - q)
    expect(xs).toEqual([...full, ...extra].slice(-BLAST_LIGHT_COUNT))
  })

  it('離鏡頭太遠的爆炸不點燈', () => {
    const b = createBlastLights()
    b.flash(BLAST_LIGHT_CULL + 500, 0, 0, 1, CAM)
    expect(lit(b)).toHaveLength(0)
  })

  it('reset 全部熄掉', () => {
    const b = createBlastLights()
    b.flash(0, 0, 0, 1, CAM)
    b.reset()
    expect(lit(b)).toHaveLength(0)
  })

  it('連續砲口光不搶走近處尚未結束的炸彈閃光', () => {
    const b = createBlastLights()
    b.flash(0, 0, 0, 1, CAM)
    b.flashMuzzle(1000, 2, 0, CAM)
    b.flashMuzzle(1100, 2, 0, CAM)
    const bomb = lit(b).find(l => l.position.x === 0)!
    expect(bomb.intensity).toBe(BLAST_LIGHT_INTENSITY)
    expect(bomb.distance).toBe(BLAST_LIGHT_DISTANCE)
    expect(lit(b).some(l => l.position.x === 1100)).toBe(true)
    b.flash(10, 0, 0, 1, CAM)
    expect(lit(b).map(l => l.position.x).sort((a, c) => a - c)).toEqual([0, 10])
    b.flashMuzzle(1200, 2, 0, CAM)
    expect(lit(b).map(l => l.position.x).sort((a, c) => a - c)).toEqual([0, 10])
    b.step(BLAST_LIGHT_SECONDS_MAX + 0.01)
    b.flashMuzzle(1200, 2, 0, CAM)
    expect(lit(b)).toHaveLength(1)
    expect(lit(b)[0]!.position.x).toBe(1200)
    b.dispose()
  })

  /**
   * 【六種爆炸都打燈】炸彈、魚雷、擊墜、地面目標、艦上砲位、高射砲。
   * 高射砲傳 `false` 不放大；船火與地面火的小爆炸不打（整場會一直閃）。
   */
  it('main.ts 的六種爆炸都打燈，高射砲不放大，火焰不打', () => {
    const main = MAIN_SRC + '\n' + SCENE_FRAME_SRC
    const body = (from: string, to: string): string => {
      const source = from.startsWith('function ') ? PRESENTATION : main
      const at = source.indexOf(from)
      expect(at, from).toBeGreaterThanOrEqual(0)
      return source.slice(at, source.indexOf(to, at))
    }
    for (const fn of ['function emitKillBlasts', 'function emitGroundKills',
      'function emitBombBlasts', 'function emitTorpedoBlasts']) {
      expect(body(fn, '\n}\n'), fn).toContain('blastLights.flash(')
    }
    const flak = body('function shakeFlakBursts', '\n}\n')
    expect(flak).toContain('blastLights.flash(')
    expect(flak).toContain(', false)')
    expect(main).toContain('shipModels?.update(world.ships, blastPresentation.emitGunLostBlast,')
    expect(main).toContain('worldSeconds, blastPresentation.emitMuzzleBlast, ctx.camera.position)')
    const gunLost = body('function emitGunLostBlast', '\n}\n')
    expect(gunLost).toContain('blastLights.flash(')
    expect(body('const emitFirePuff', '\n')).not.toContain('blastLights')
  })

  /** 【煙與地面是同一盞光】煙的著色器讀的就是這一份 */
  it('煙的 uniform 跟著燈走：亮時有顏色與位置，熄了歸零', () => {
    const b = createBlastLights()
    b.flash(30, 0, -40, 1, CAM)
    const colors = b.smokeUniforms.uBlastLightColor.value
    const positions = b.smokeUniforms.uBlastLightPos.value
    const k = colors.findIndex((c) => c.lengthSq() > 0)
    expect(k).toBeGreaterThanOrEqual(0)
    expect(positions[k]!.x).toBeCloseTo(30, 6)
    expect(b.smokeUniforms.uBlastLightRadius.value[k]).toBeGreaterThan(0)
    b.step(BLAST_LIGHT_SECONDS_MAX + 0.01)
    for (const c of colors) expect(c.lengthSq()).toBe(0)
  })

  it('爆炸照煙的半徑是燈的照射半徑 × BLAST_SMOKE_REACH；砲口閃光照原半徑', () => {
    const b = createBlastLights()
    b.flash(30, 0, -40, 1, CAM)
    const k = lightsOf(b).findIndex((l) => l.intensity > 0)
    expect(b.smokeUniforms.uBlastLightRadius.value[k]).toBeCloseTo(lightsOf(b)[k]!.distance * BLAST_SMOKE_REACH, 6)
    expect(BLAST_SMOKE_REACH).toBeLessThan(1)
  })
})
