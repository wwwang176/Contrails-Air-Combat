import { describe, it, expect } from 'vitest'
import {
  InstancedMesh, Matrix4, NormalBlending, Quaternion, ShaderLib, Vector3,
} from 'three'
import {
  createParticles, injectBillboard, particleAlpha, particleRiseShade, particleShade,
  particleSize, type ParticleConfig,
} from '../../src/render/particles'

function instance(mesh: InstancedMesh, i: number) {
  const m = new Matrix4()
  mesh.getMatrixAt(i, m)
  const position = new Vector3()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  m.decompose(position, quaternion, scale)
  return { position, quaternion, scale }
}

const CFG: ParticleConfig = {
  capacity: 8,
  blending: NormalBlending,
  life: 1,
  sizeFrom: 2,
  sizeTo: 6,
  gravity: 0,
  drag: 0,
  alphaFrom: 0.5,
  color: (_t, out) => { out.setRGB(0.1, 0.1, 0.1) },
}

describe('particleSize / particleAlpha', () => {
  it('可選的淡入從透明開始，接回原有淡出，生命結束歸零', () => {
    expect(particleAlpha(0, 40, 0.2, 3)).toBe(0)
    expect(particleAlpha(0.01, 40, 0.2, 3)).toBeLessThan(0.00001)
    expect(particleAlpha(1.5, 40, 0.2, 3)).toBeCloseTo(particleAlpha(1.5, 40, 0.2) * 0.5)
    expect(particleAlpha(3, 40, 0.2, 3)).toBe(particleAlpha(3, 40, 0.2))
    expect(particleAlpha(20, 40, 0.2, 3)).toBeCloseTo(0.1)
    expect(particleAlpha(39.99, 40, 0.2, 3)).toBeLessThan(0.0001)
    expect(particleAlpha(40, 40, 0.2, 3)).toBe(0)
  })
  it('壽命之外都是 0', () => {
    expect(particleSize(-0.1, 1, 2, 6)).toBe(0)
    expect(particleSize(1, 1, 2, 6)).toBe(0)
    expect(particleAlpha(-0.1, 1, 0.5)).toBe(0)
    expect(particleAlpha(1, 1, 0.5)).toBe(0)
  })

  it('尺寸由 from 線性長到 to', () => {
    expect(particleSize(0, 1, 2, 6)).toBeCloseTo(2, 9)
    expect(particleSize(0.5, 1, 2, 6)).toBeCloseTo(4, 9)
  })

  it('alpha 由 alphaFrom 線性淡到 0', () => {
    expect(particleAlpha(0, 1, 0.5)).toBeCloseTo(0.5, 9)
    expect(particleAlpha(0.5, 1, 0.5)).toBeCloseTo(0.25, 9)
  })
})

describe('injectBillboard —— 著色器注入（M8 spec §4.3）', () => {
  it('對 three 真正的 basic 著色器有作用', () => {
    // 【為什麼要對照 ShaderLib 而不是自己編一段假的】String.replace 找不到
    // 目標時**不報錯，只是什麼都不做** —— three 改版重新命名 chunk 的話，
    // 廣告板會靜靜地退化成一面固定朝向的方片，而且沒有任何東西會失敗。
    // 這條測試是唯一擋得住那件事的東西。
    const shader = {
      vertexShader: ShaderLib.basic.vertexShader,
      fragmentShader: ShaderLib.basic.fragmentShader,
    }
    const beforeV = shader.vertexShader
    const beforeF = shader.fragmentShader
    injectBillboard(shader)
    expect(shader.vertexShader).not.toBe(beforeV)
    expect(shader.fragmentShader).not.toBe(beforeF)
    expect(shader.vertexShader).toContain('attribute float aAlpha')
    expect(shader.vertexShader).toContain('instanceMatrix')
    expect(shader.fragmentShader).toContain('vAlpha')
  })

  it('注入之後不再留下原本的 project_vertex include', () => {
    const shader = {
      vertexShader: ShaderLib.basic.vertexShader,
      fragmentShader: ShaderLib.basic.fragmentShader,
    }
    injectBillboard(shader)
    expect(shader.vertexShader).not.toContain('#include <project_vertex>')
  })
})

describe('createParticles', () => {
  it('單顆延長壽命不影響同池其他粒子，格子重用後恢復預設壽命', () => {
    const p = createParticles({ ...CFG, capacity: 2 })
    p.emit(0, 0, 0, 0, 0, 0)
    p.emit(0, 0, 0, 0, 0, 0, 1, -1, 3)
    p.step(1.1)
    expect(p.live).toBe(1)
    expect(instance(p.object, 0).scale.lengthSq()).toBe(0)
    expect(instance(p.object, 1).scale.lengthSq()).toBeGreaterThan(0)
    p.step(1.8)
    expect(p.live).toBe(1)
    p.step(0.2)
    expect(p.live).toBe(0)
    p.emit(0, 0, 0, 0, 0, 0)
    p.emit(0, 0, 0, 0, 0, 0)
    p.step(1.1)
    expect(p.live).toBe(0)
    p.dispose()
  })

  it('整池只有一個 InstancedMesh —— 1 個 draw call', () => {
    const p = createParticles(CFG)
    expect(p.object).toBeInstanceOf(InstancedMesh)
    let objects = 0
    p.object.traverse(() => objects++)
    expect(objects).toBe(1)
    expect(p.object.count).toBe(8)
    p.dispose()
  })

  it('建立時全部是死的、縮放為 0', () => {
    const p = createParticles(CFG)
    expect(p.live).toBe(0)
    for (let i = 0; i < 8; i++) expect(instance(p.object, i).scale.x).toBe(0)
    p.dispose()
  })

  it('幾何有 aAlpha 這個逐實例屬性', () => {
    const p = createParticles(CFG)
    const a = p.object.geometry.getAttribute('aAlpha')
    expect(a).toBeDefined()
    expect(a.count).toBe(8)
    p.dispose()
  })

  it('發射一顆就活一顆，位置與初速照傳入值', () => {
    const p = createParticles(CFG)
    p.emit(10, 20, 30, 1, 0, 0)
    p.step(0.5)
    expect(p.live).toBe(1)
    const inst = instance(p.object, 0)
    expect(inst.position.x).toBeCloseTo(10.5, 5)
    expect(inst.position.y).toBeCloseTo(20, 5)
    expect(inst.scale.x).toBeCloseTo(4, 5)
    p.dispose()
  })

  it('恆為單位旋轉、XYZ 同縮放 —— 著色器靠第 0 欄的長度取尺寸', () => {
    // 【為什麼】廣告板是在視圖空間攤平的，實例矩陣只帶位置與尺寸。寫旋轉
    // 或非等向縮放進去，著色器取到的 length(instanceMatrix[0].xyz) 就不再
    // 是直徑。
    const p = createParticles(CFG)
    p.emit(0, 0, 0, 0, 0, 0)
    p.step(0.3)
    const inst = instance(p.object, 0)
    expect(inst.quaternion.angleTo(new Quaternion())).toBeCloseTo(0, 9)
    expect(inst.scale.x).toBeCloseTo(inst.scale.y, 9)
    expect(inst.scale.y).toBeCloseTo(inst.scale.z, 9)
    p.dispose()
  })

  it('重力與阻尼：終端速度收斂到離散不動點', () => {
    // 【為什麼不是 gravity / drag】那是**連續**解。積分器實際跑的是
    //     v ← v·e^(−k·dt) + g·dt
    // 其不動點是 g·dt / (1 − e^(−k·dt))。dt = 0.01、k = 4 時是 5.1006 m/s，
    // 比連續解 5 高 2%。這不是誤差而是離散化本身，所以斷言要對著它。
    const dt = 0.01
    const g = -20
    const k = 4
    const p = createParticles({ ...CFG, life: 100, capacity: 1, gravity: g, drag: k })
    p.emit(0, 0, 0, 0, 0, 0)
    for (let i = 0; i < 2000; i++) p.step(dt)
    const before = instance(p.object, 0).position.y
    p.step(dt)
    const after = instance(p.object, 0).position.y
    const discrete = (g * dt) / (1 - Math.exp(-k * dt))
    // 精度 5 而不是 6：位置存在 Float32Array 裡，2000 步之後的殘差約 3.5e−6
    expect(before - after).toBeCloseTo(-discrete * dt, 5)
    p.dispose()
  })

  it('60 fps 下離散不動點與連續解幾乎一致 —— 所以由終端速度反推阻尼是對的', () => {
    // 【為什麼這條重要】`WRECK_DRAG` 與 `SMOKE_GRAVITY` 都是用連續公式
    // （v_term = g / k）反推出來的。上一條說明離散不動點會偏高，這條說明
    // 在真正會用到的 dt 上那個偏差小到不必理會。
    //
    // 【門檻為什麼是 0.5% 而不是實測值】實測是 0.102%（80 m/s 的設計值
    // 實際跑出 80.08 m/s）。門檻貼著實測值就等於「這個數字不准變」，那不是
    // 這條測試要守的東西；它要守的是「反推公式夠準」。80 與 80.4 m/s 在
    // 畫面上分辨不出來，所以 0.5% 是一個與測量無關、由視覺意義決定的界線。
    const dt = 1 / 60
    const g = -9.80665
    const k = 9.80665 / 80
    const discrete = (g * dt) / (1 - Math.exp(-k * dt))
    const continuous = g / k
    expect(Math.abs(discrete / continuous - 1)).toBeLessThan(0.005)
  })

  it('壽命結束縮成 0，而且格子可以重用', () => {
    const p = createParticles(CFG)
    p.emit(0, 0, 0, 0, 0, 0)
    p.step(CFG.life + 0.01)
    expect(instance(p.object, 0).scale.x).toBe(0)
    expect(p.live).toBe(0)
    p.emit(5, 5, 5, 0, 0, 0)
    p.step(0.1)
    expect(p.live).toBe(1)
    p.dispose()
  })

  it('同幀連續發射超過容量，不會重複增加存活數', () => {
    const p = createParticles({ ...CFG, capacity: 2 })
    for (let k = 0; k < 5; k++) p.emit(k, 0, 0, 0, 0, 0)
    p.step(0.1)
    expect(p.live).toBe(2)
    p.dispose()
  })

  it('游標前方仍有長命煙時，優先使用其他已死亡的格子', () => {
    const p = createParticles({ ...CFG, capacity: 3 })
    p.emit(10, 0, 0, 0, 0, 0, 1, -1, 3)
    p.emit(20, 0, 0, 0, 0, 0)
    p.emit(30, 0, 0, 0, 0, 0, 1, -1, 3)
    p.step(1.1)
    expect(p.live).toBe(2)
    p.emit(40, 0, 0, 0, 0, 0)
    expect(p.live).toBe(3)
    p.step(0)
    expect([0, 1, 2].map(i => instance(p.object, i).position.x)).toEqual([10, 40, 30])
    expect(p.object.geometry.getAttribute('aAlpha').getX(0)).toBeCloseTo(0.5 * (1 - 1.1 / 3))
    p.dispose()
  })

  it('全滿時保留較老但濃的長命煙，淘汰已淡出的短命煙', () => {
    const p = createParticles({ ...CFG, capacity: 3 })
    p.emit(10, 0, 0, 0, 0, 0, 1, -1, 10)
    p.step(1)
    p.emit(20, 0, 0, 0, 0, 0)
    p.emit(30, 0, 0, 0, 0, 0, 1, -1, 10)
    p.step(0.8)
    p.emit(40, 0, 0, 0, 0, 0)
    p.step(0)
    expect(p.live).toBe(3)
    expect([0, 1, 2].map(i => instance(p.object, i).position.x)).toEqual([10, 40, 30])
    p.dispose()
  })

  it('混合壽命與滿池替換後，重開仍從空池重新發射', () => {
    const p = createParticles({ ...CFG, capacity: 2, cameraSmoke: true })
    p.emit(10, 0, 0, 0, 0, 0, 1, -1, 3)
    p.emit(20, 0, 0, 0, 0, 0)
    p.step(0.5)
    p.object.geometry.getAttribute('aCameraSmoke').setX(1, 1)
    p.emit(30, 0, 0, 0, 0, 0)
    expect(p.object.geometry.getAttribute('aCameraSmoke').getX(1)).toBe(0)
    p.reset()
    expect(p.live).toBe(0)
    p.emit(40, 0, 0, 0, 0, 0)
    p.step(0)
    expect(p.live).toBe(1)
    expect(instance(p.object, 0).position.x).toBe(40)
    expect(instance(p.object, 1).scale.lengthSq()).toBe(0)
    p.step(1.1)
    expect(p.live).toBe(0)
    p.dispose()
  })

  it('連續五秒不產生 NaN', () => {
    const p = createParticles({ ...CFG, gravity: -9.81, drag: 1.5 })
    p.emit(0, 0, 0, 3, 4, 5)
    for (let i = 0; i < 300; i++) p.step(1 / 60)
    const inst = instance(p.object, 0)
    expect(Number.isFinite(inst.position.length())).toBe(true)
    expect(Number.isFinite(inst.scale.length())).toBe(true)
    p.dispose()
  })

  it('顏色曲線每幀被呼叫，t 是年齡佔壽命的比例', () => {
    const seen: number[] = []
    const p = createParticles({
      ...CFG, capacity: 1,
      color: (t, out) => { seen.push(t); out.setRGB(1, 1, 1) },
    })
    p.emit(0, 0, 0, 0, 0, 0)
    p.step(0.25)
    p.step(0.25)
    expect(seen[0]).toBeCloseTo(0.25, 6)
    expect(seen[1]).toBeCloseTo(0.5, 6)
    p.dispose()
  })
})

describe('particleShade：逐顆的明暗', () => {
  it('只往暗走 —— 基色就是最亮的那一顆', () => {
    for (let i = 0; i < 256; i++) {
      const s = particleShade(i, 0.5)
      expect(s).toBeGreaterThanOrEqual(0.5)
      expect(s).toBeLessThanOrEqual(1)
    }
  })

  it('抖動為 0 時整批同色', () => {
    for (let i = 0; i < 16; i++) expect(particleShade(i, 0)).toBe(1)
  })

  it('同一格恆得同一個值、相鄰的格子不同 —— 重疊處才分得出前後', () => {
    expect(particleShade(7, 0.5)).toBe(particleShade(7, 0.5))
    expect(particleShade(7, 0.5)).not.toBe(particleShade(8, 0.5))
  })
})

describe('particleRiseShade：上亮下暗', () => {
  it('底是 1 − range、頂是 1', () => {
    expect(particleRiseShade(0, 20, 0.5)).toBeCloseTo(0.5, 9)
    expect(particleRiseShade(20, 20, 0.5)).toBeCloseTo(1, 9)
  })

  it('span 為 0 時關閉', () => {
    expect(particleRiseShade(5, 0, 0.5)).toBe(1)
  })

  it('掉到出生點以下仍然算底，升過 span 不再更亮', () => {
    expect(particleRiseShade(-100, 20, 0.5)).toBeCloseTo(0.5, 9)
    expect(particleRiseShade(1000, 20, 0.5)).toBeCloseTo(1, 9)
  })

  it('中間單調上升', () => {
    let prev = 0
    for (let dy = 0; dy <= 20; dy += 1) {
      const s = particleRiseShade(dy, 20, 0.5)
      expect(s).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = s
    }
  })
})

describe('injectBillboard：貼圖那一條分支', () => {
  const make = (): { vertexShader: string; fragmentShader: string } => ({
    vertexShader: ShaderLib.basic.vertexShader,
    fragmentShader: ShaderLib.basic.fragmentShader,
  })

  it('逐顆的貼圖旋轉真的注入了', () => {
    const s = make()
    injectBillboard(s, false)
    expect(s.vertexShader).toContain('attribute float aSpin')
    expect(s.vertexShader).toContain('vSpunUv')
  })

  it('soft 關掉時不再自己裁圓 —— 兩層淡出會把煙縮成一個小核', () => {
    const s = make()
    injectBillboard(s, false)
    expect(s.fragmentShader).not.toContain('smoothstep(0.5, 0.25')
  })

  it('soft 開著時仍然裁圓，而且不覆寫 alphaMap 的取樣', () => {
    const s = make()
    injectBillboard(s, true)
    expect(s.fragmentShader).toContain('smoothstep(0.5, 0.25')
    expect(s.fragmentShader).toContain('#include <alphamap_fragment>')
  })

  it('貼圖分支換掉了 three 自己的 alphaMap 取樣', () => {
    const s = make()
    injectBillboard(s, false)
    expect(s.fragmentShader).not.toContain('#include <alphamap_fragment>')
    expect(s.fragmentShader).toContain('texture2D( alphaMap, vSpunUv )')
  })
})

/**
 * 【為什麼要盯上傳範圍】`needsUpdate = true` 而 `updateRanges` 是空的時候，
 * three 走的是**整條緩衝**那個分支 —— 池子開多大就傳多大，與活著幾顆無關。
 * 蒸汽池容量 2048、常態活著約 1,000 顆，實測那一下每幀 6.25 ms。
 *
 * 症狀是「幀率低」，不是任何錯誤 —— 所以要有這一條盯著。
 */
describe('上傳範圍只涵蓋這一輪動過的格子', () => {
  /**
   * `updateRanges` 涵蓋幾格（換算回實例數）。
   *
   * 【一定要先確認範圍存在】空陣列 `reduce` 回 0，而 0 小於任何上界 ——
   * 少了這一行，「根本沒記範圍」與「範圍很小」在斷言上長得一模一樣，
   * 護欄會在功能沒做的情況下變綠。
   */
  function coveredInstances(p: ReturnType<typeof createParticles>): number {
    const m = p.object.instanceMatrix
    expect(m.updateRanges.length).toBeGreaterThan(0)
    return m.updateRanges.reduce((a, r) => a + r.count, 0) / 16
  }

  it('大池子裡只有幾顆活著時，不整條重傳', () => {
    const p = createParticles({ ...CFG, capacity: 512 })
    p.object.instanceMatrix.clearUpdateRanges()
    for (let k = 0; k < 4; k++) p.emit(k, 0, 0, 0, 0, 0)
    p.step(0.1)
    expect(p.live).toBe(4)
    expect(coveredInstances(p)).toBeLessThanOrEqual(16)
  })

  it('環形緩衝繞回頭時，兩段各自涵蓋，不會退回整條', () => {
    const p = createParticles({ ...CFG, capacity: 512 })
    // 先把游標推到尾端附近，再發射跨過接縫的一批
    for (let k = 0; k < 508; k++) p.emit(0, 0, 0, 0, 0, 0)
    p.step(2)                       // 壽命 1 s —— 整批死透，游標留在 508
    p.object.instanceMatrix.clearUpdateRanges()
    for (let k = 0; k < 8; k++) p.emit(k, 0, 0, 0, 0, 0)
    p.step(0.1)
    expect(p.live).toBe(8)
    expect(coveredInstances(p)).toBeLessThanOrEqual(32)
  })

  it('全池都活著時照樣傳得到最後一格', () => {
    const p = createParticles({ ...CFG, capacity: 64 })
    for (let k = 0; k < 64; k++) p.emit(k, 0, 0, 0, 0, 0)
    p.object.instanceMatrix.clearUpdateRanges()
    p.step(0.1)
    const m = p.object.instanceMatrix
    const covers = (i: number) => m.updateRanges.some(
      (r) => i * 16 >= r.start && i * 16 < r.start + r.count)
    expect(covers(0)).toBe(true)
    expect(covers(63)).toBe(true)
  })

  /**
   * 【`needsUpdate` 讀不回來】three 的 `BufferAttribute` 只給 setter，讀到的是
   * `undefined`。要驗「有沒有標記重傳」只能看 `version` 有沒有往上跳。
   */
  it('reset 之後要整條重傳 —— 殘留的範圍會讓歸零只傳一半', () => {
    const p = createParticles({ ...CFG, capacity: 64 })
    for (let k = 0; k < 4; k++) p.emit(k, 0, 0, 0, 0, 0)
    p.step(0.1)
    const before = p.object.instanceMatrix.version
    p.reset()
    expect(p.object.instanceMatrix.updateRanges).toHaveLength(0)
    expect(p.object.instanceMatrix.version).toBeGreaterThan(before)
  })
})

describe('整段空的跳過', () => {
  /** 【分散在好幾段】漏掉一段的話，那裡的粒子會停在半空中不動、也永遠不消失 */
  it('散在各段的粒子每一顆都推進、到壽命都收掉，格子重用之後照樣走', () => {
    const p = createParticles({ ...CFG, capacity: 300, lifeJitter: 0.5 })
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 300; i++) p.emit(i, 0, 0, 0, 1, 0)
      p.step(0.1)
      expect(p.live).toBe(300)
      for (let i = 0; i < 300; i++) expect(instance(p.object, i).position.y).toBeCloseTo(0.1, 5)
      for (let k = 0; k < 30; k++) p.step(0.1)
      expect(p.live).toBe(0)
      for (let i = 0; i < 300; i++) expect(instance(p.object, i).scale.x).toBe(0)
    }
    // 蓋掉還活著的格子之後重置，也要能再用
    for (let i = 0; i < 400; i++) p.emit(0, 0, 0, 0, 1, 0)
    p.reset()
    p.emit(0, 0, 0, 0, 1, 0)
    p.step(0.1)
    expect(p.live).toBe(1)
  })
})
