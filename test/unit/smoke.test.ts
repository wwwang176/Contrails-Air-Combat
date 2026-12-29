import { describe, it, expect } from 'vitest'
import { Color, InstancedMesh, Matrix4, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import {
  createSmoke, smokeColor,
  DEBRIS_SMOKE_COUNT, SMOKE_ALPHA, SMOKE_DRAG,
  emitKillSmoke, KILL_SMOKE_COUNT, KILL_SMOKE_SIZE,
  SMOKE_GRAVITY, SMOKE_LIFE, SMOKE_LIFE_JITTER, SMOKE_LIFE_MAX, SMOKE_RISE, SMOKE_SIZE_FROM,
  SMOKE_SIZE_TO,
} from '../../src/render/smoke'
import { particleLife } from '../../src/render/particles'
import { FIREBALL_SIZE_TO } from '../../src/render/fireball'
import { DEBRIS_COUNT } from '../../src/render/debris'
import { createKills, pushKill } from '../../src/world/kills'

function decompose(mesh: InstancedMesh, i: number) {
  const m = new Matrix4()
  mesh.getMatrixAt(i, m)
  const position = new Vector3()
  const scale = new Vector3()
  m.decompose(position, new Quaternion(), scale)
  return { position, scale }
}

describe('smokeColor', () => {
  it('全程是深灰 —— 黑煙不變色，變的是 alpha', () => {
    // 【在 sRGB 空間讀回】0x1a1a1a 是 sRGB 的寫法，而 Color 內部存線性值。
    // 讀 c.r 會讀到 0.0103，那個數字看不出「這是不是 0x1a1a1a」。
    const c = new Color()
    const v = { r: 0, g: 0, b: 0 }
    for (let i = 0; i <= 10; i++) {
      smokeColor(i / 10, c)
      c.getRGB(v, SRGBColorSpace)
      expect(v.r).toBeLessThan(0.2)
      expect(v.r).toBeCloseTo(v.g, 6)
      expect(v.g).toBeCloseTo(v.b, 6)
    }
  })

  it('確實比深藍海面暗 —— 「黑煙」必須是黑的', () => {
    // 【為什麼要有這條】用 setRGB 寫線性值的話，輸出是約 0x5c 的中灰，
    // 比海面（0x1d3f5c）還亮 —— 在試驗場上看起來是白霧不是黑煙。這條把
    // 那個方向釘死：煙的亮度必須低於海面。
    const c = new Color()
    smokeColor(0, c)
    const sea = new Color(0x1d3f5c)
    expect(c.r + c.g + c.b).toBeLessThan(sea.r + sea.g + sea.b)
  })
})

describe('黑煙的參數（M8 spec §6）', () => {
  it('上浮寫成加速度，終端速度是 SMOKE_RISE', () => {
    // 【為什麼】積分器只有 gravity 這一個欄位（particles.ts），而終端速度是
    // gravity / drag。要 3 m/s 就得餵 3 × 1.5 = 4.5 m/s²。
    expect(SMOKE_GRAVITY).toBeCloseTo(SMOKE_RISE * SMOKE_DRAG, 9)
    expect(SMOKE_GRAVITY).toBeGreaterThan(0)
  })

  it('會膨脹不會縮小', () => {
    expect(SMOKE_SIZE_TO).toBeGreaterThan(SMOKE_SIZE_FROM)
  })

  it('半透明 —— 不透明的煙會把後面的空戰整個蓋掉', () => {
    expect(SMOKE_ALPHA).toBeGreaterThan(0)
    expect(SMOKE_ALPHA).toBeLessThan(1)
  })

  it('只有少數零件冒煙，不是全部', () => {
    // 【為什麼不寫死數字】這條要守的是「是少數」，不是「恰好是 8」——
    // 數量本來就會依人工驗收調整（4 → 8 已經調過一次）。全部都冒的話
    // 發射器會從 20×8 變成 20×36，穩態從 1,950 團爆到 5,700，而且畫面上
    // 會糊成一片，讀不出「零件在散開」（M8 spec §6.1）。
    expect(DEBRIS_SMOKE_COUNT).toBeGreaterThan(0)
    expect(DEBRIS_SMOKE_COUNT).toBeLessThan(DEBRIS_COUNT / 2)
  })
})

describe('emitKillSmoke —— 火球褪去之後看得見的那團黑', () => {
  it('一筆擊墜生 KILL_SMOKE_COUNT 團', () => {
    const s = createSmoke(64)
    const e = createKills(4)
    pushKill(e, 0, 1000, 0, 0, 0, 0, 0)
    emitKillSmoke(s, e)
    s.step(0.01)
    expect(s.live).toBe(KILL_SMOKE_COUNT)
    s.dispose()
  })

  it('煙球蓋得住火球 —— 不然接不起來', () => {
    // 【為什麼這條是門檻】火球最大 8 m。煙球若比它小，火褪去時黑煙還縮在
    // 中間，讀起來是「火消失了，旁邊有點煙」而不是「火燒成了黑煙」。
    expect(SMOKE_SIZE_FROM * KILL_SMOKE_SIZE).toBeGreaterThan(FIREBALL_SIZE_TO * 0.5)
    expect(SMOKE_SIZE_TO * KILL_SMOKE_SIZE).toBeGreaterThan(FIREBALL_SIZE_TO * 2)
  })

  it('比一般的煙團大得多', () => {
    expect(KILL_SMOKE_SIZE).toBeGreaterThan(2)
  })

  it('活得比火球久 —— 火熄了煙還在', () => {
    const s = createSmoke(64)
    const e = createKills(4)
    pushKill(e, 0, 1000, 0, 0, 0, 0, 0)
    emitKillSmoke(s, e)
    // 火球壽命 0.5 s；煙球在那之後必須還活著
    s.step(0.6)
    expect(s.live).toBe(KILL_SMOKE_COUNT)
    s.dispose()
  })
})

describe('煙池', () => {
  it('發射一次生一團', () => {
    const s = createSmoke(32)
    s.emit(1, 2, 3, 0, 0, 0)
    s.step(0.01)
    expect(s.live).toBe(1)
    expect(decompose(s.object, 0).position.x).toBeCloseTo(1, 4)
    s.dispose()
  })

  it('往上飄且愈飄愈大', () => {
    const s = createSmoke(32)
    s.emit(0, 0, 0, 0, 0, 0)
    s.step(0.5)
    const a = decompose(s.object, 0)
    const y0 = a.position.y
    const s0 = a.scale.x
    s.step(0.5)
    const b = decompose(s.object, 0)
    expect(b.position.y).toBeGreaterThan(y0)
    expect(b.scale.x).toBeGreaterThan(s0)
    s.dispose()
  })

  it('壽命結束就死光', () => {
    const s = createSmoke(32)
    s.emit(0, 0, 0, 0, 0, 0)
    // 【為什麼是 MAX 而不是 SMOKE_LIFE】每一團的壽命各自抖動，最長的一團
    // 活到 1.25 × SMOKE_LIFE
    s.step(SMOKE_LIFE_MAX + 0.01)
    expect(s.live).toBe(0)
    s.dispose()
  })

  it('壽命隨機 —— 同一批煙不會同時消失', () => {
    // 【為什麼這是門檻】整批同時淡到不見的話，煙帶的尾端讀起來是一條被
    // 切齊的線，而這一項就是要把那條線打散。
    const s = createSmoke(64)
    for (let i = 0; i < 32; i++) s.emit(i, 0, 0, 0, 0, 0)
    // 走到基準壽命：短命的已經走了，長命的還在
    s.step(SMOKE_LIFE)
    expect(s.live).toBeGreaterThan(0)
    expect(s.live).toBeLessThan(32)
    s.dispose()
  })

  it('抖動幅度就是 0.75×~1.25×，而且是純函數', () => {
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < 2000; i++) {
      const v = particleLife(SMOKE_LIFE, SMOKE_LIFE_JITTER, i)
      expect(v).toBe(particleLife(SMOKE_LIFE, SMOKE_LIFE_JITTER, i))
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
    expect(min).toBeGreaterThanOrEqual(SMOKE_LIFE * 0.75 - 1e-9)
    expect(max).toBeLessThanOrEqual(SMOKE_LIFE_MAX + 1e-9)
    // 真的用到了整個範圍，不是擠在中間
    expect(min).toBeLessThan(SMOKE_LIFE * 0.8)
    expect(max).toBeGreaterThan(SMOKE_LIFE * 1.2)
  })

  it('連續十秒不產生 NaN', () => {
    const s = createSmoke(32)
    s.emit(0, 0, 0, 0, 0, 0)
    for (let i = 0; i < 600; i++) s.step(1 / 60)
    const d = decompose(s.object, 0)
    expect(Number.isFinite(d.position.length())).toBe(true)
    expect(Number.isFinite(d.scale.length())).toBe(true)
    s.dispose()
  })
})
