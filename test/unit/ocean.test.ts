import { describe, it, expect } from 'vitest'
import { LessDepth, type DataTexture, type Mesh, type MeshStandardMaterial } from 'three'
import { createOcean, type Ocean } from '../../src/render/ocean'
import { SPARKLE_FRAGMENT } from '../../src/render/oceanShaders'
import {
  FAR_SEA_SIZE, FAR_SEA_Y, OCEAN_BASE_CELL, OCEAN_LEVELS, OCEAN_MORPH_START,
  OCEAN_RING_SEGMENTS, OCEAN_SIZE, OCEAN_SNAP, OCEAN_VERT_FADE_HI, OCEAN_VERT_FADE_LO,
} from '../../src/render/oceanGeometry'
import { gerstnerHeight, WAVES } from '../../src/core/oceanWaves'
import {
  SPARKLE_CREST_BIAS, SPARKLE_CREST_REF,
} from '../../src/render/oceanStyle'
import {
  bakeShore, createArchipelago, FIELD_CELL,
} from '../../src/world/archipelago'
import { DRAW_FLOOR } from '../../src/render/island'

/** GLSL `smoothstep`（會夾住兩端） */
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * 頂點著色器的 `vCell`：**這裡的格子多大，由離中心的距離推得**。
 * 與 `oceanVCell` 逐字相同 —— 兩層交界上同一點兩層算出同一個值，那是
 * 交界沒有高低差的原因。
 */
const vCellAt = (r: number): number =>
  Math.max(OCEAN_BASE_CELL, r * (2 / OCEAN_RING_SEGMENTS))

/** 第 i 道波在 `vCell` 這麼粗的格子上還剩多少振幅 */
const lodAt = (wavelength: number, vCell: number): number =>
  1 - smoothstep(wavelength * OCEAN_VERT_FADE_LO, wavelength * OCEAN_VERT_FADE_HI, vCell)

describe('gerstnerHeight', () => {
  it('波高落在所有波幅總和的範圍內', () => {
    const maxAmp = WAVES.reduce((s, w) => s + w.amplitude, 0)
    for (let i = 0; i < 200; i++) {
      const h = gerstnerHeight((i * 37) % 1000, (i * 53) % 1000, i * 0.1)
      expect(h).toBeLessThanOrEqual(maxAmp + 1e-6)
      expect(h).toBeGreaterThanOrEqual(-maxAmp - 1e-6)
    }
  })

  it('相同輸入回傳相同結果（純函數）', () => {
    expect(gerstnerHeight(123, 456, 7.5)).toBe(gerstnerHeight(123, 456, 7.5))
  })

  it('會隨時間變化', () => {
    expect(gerstnerHeight(100, 100, 0)).not.toBeCloseTo(gerstnerHeight(100, 100, 3.7), 6)
  })

  it('波參數非空且振幅為正', () => {
    expect(WAVES.length).toBeGreaterThan(0)
    for (const w of WAVES) expect(w.amplitude).toBeGreaterThan(0)
  })
})

describe('碎光的浪峰偏置', () => {
  /** 著色器裡那一行：`p *= 1 + bias × clamp(h / ref, −1, 1)` */
  const factor = (h: number): number =>
    1 + SPARKLE_CREST_BIAS * Math.max(-1, Math.min(1, h / SPARKLE_CREST_REF))

  /**
   * 【機率不得為負】`bias > 1` 時浪谷的因子會變負數。著色器裡有 `max(…, 0)`
   * 擋著，但那是保險不是設計 —— 真的踩到的話浪谷會變成一片死區，而 `roll < p`
   * 在 p = 0 時**恆為 false**（見 `sparkleLight` 的註解），症狀是整條浪谷完全
   * 沒有白點，離「偏置調過頭」這個成因很遠。
   */
  it('偏置在 [0, 1]，浪谷的機率不會歸零或變負', () => {
    expect(SPARKLE_CREST_BIAS).toBeGreaterThanOrEqual(0)
    expect(SPARKLE_CREST_BIAS).toBeLessThan(1)
    expect(factor(-Infinity)).toBeGreaterThan(0)
  })

  /**
   * 【總量必須守恆】高度的均值是 0，而偏置對高度是**奇函數**，所以整片海的
   * 白點總數不變 —— 只是從浪谷搬到浪峰。這一條防的是有人把 `clamp` 換成
   * 非對稱的整形函數（例如 `smoothstep(0, ref, h)`），那會連帶平移
   * `SPARKLE_DENSITY` 的觀感，而那個副作用很難歸因。
   */
  it('對高度是奇函數 —— 白點總數不變，只是搬家', () => {
    for (const h of [0.1, 0.5, 1.2, 2.0, 5.0, 50]) {
      expect(factor(h) + factor(-h)).toBeCloseTo(2, 12)
    }
    expect(factor(0)).toBe(1)
  })

  /**
   * 【過渡半寬要跟著浪走】`SPARKLE_CREST_REF` 由 `WAVES` 的波幅推導（高度
   * RMS 的一半），浪一改大半寬跟著改大，偏置的**相對強度**才不會漂。寫死的
   * 話加大浪會讓 clamp 整片飽和到只剩全峰／全谷兩個值。
   *
   * 【它該落在 (0, RMS) 之間】太大偏置只是個很淺的漸層（實測白點平均高度只
   * 搬 0.09 m）；太小就退化成純粹的正負號，浪身上會出現一條硬邊。RMS 的一半
   * 讓典型高度剛好跨過飽和點，量到搬 0.24 m —— 接近這個機制的上限 0.30 m。
   */
  it('過渡半寬是 WAVES 高度 RMS 的一半', () => {
    const rms = Math.sqrt(WAVES.reduce((s, w) => s + (w.amplitude * w.amplitude) / 2, 0))
    expect(SPARKLE_CREST_REF).toBeCloseTo(rms / 2, 12)
    expect(SPARKLE_CREST_REF).toBeGreaterThan(0)
    expect(SPARKLE_CREST_REF).toBeLessThan(rms)
  })
})

describe('低多邊形的格子', () => {
  /**
   * 【比的是關係不是數字】海的邊長是山的 0.75 倍。山變了海要
   * 跟著變 —— 寫死 30 的話，改 `FIELD_CELL` 之後這條關係會靜靜地失效。
   */
  it('格子邊長是山的 0.75 倍', () => {
    expect(OCEAN_BASE_CELL).toBeCloseTo(FIELD_CELL * 0.75, 9)
  })

  /**
   * 【Nyquist】格子畫得出來的最短波長是格距的兩倍。低於它的波在幾何上只會
   * 變成混疊 —— 而且 `OCEAN_VERT_FADE_HI = 0.5` 正好會把它整個淡掉，於是
   * 那道波**完全不存在**卻還在 uniform 裡佔一個位置、在片段裡照跑一次 sin。
   */
  it('每一道波都在 Nyquist 之上', () => {
    for (const w of WAVES) {
      expect(w.wavelength).toBeGreaterThan(2 * OCEAN_BASE_CELL)
    }
  })

  /**
   * 【浪必須在近海的覆蓋範圍內就淡光】淡出是徑向連續的（`vCell = 距離/128`），
   * 所以每一道波有一個消失半徑 `OCEAN_VERT_FADE_HI × λ × 128`。若那個半徑
   * 超出近海的外緣，浪就會被**遠海硬切掉** —— 畫面上是一條環形的斷崖。
   *
   * 最長那道（380 m）的消失半徑是 24,320 m。`OCEAN_VERT_FADE_HI` 調到 0.6 時
   * 是 29,184 m、這條還是綠的；調到 0.65 才紅。所以它守的主要是「有人加一道
   * 很長的波」—— 加一道 λ = 1000 m 的波（消失半徑 64,000 m）就會紅。
   */
  it('每一道波都在近海的外緣之前淡光', () => {
    const outer = (OCEAN_RING_SEGMENTS / 2) * OCEAN_BASE_CELL * 2 ** (OCEAN_LEVELS - 1)
    for (const w of WAVES) {
      const reach = OCEAN_VERT_FADE_HI * w.wavelength * (OCEAN_RING_SEGMENTS / 2)
      expect(reach).toBeLessThan(outer)
    }
  })

  /**
   * 【最近那一層的浪不得被自己的格子淡掉】`vCell` 在 L0 的內圈就是
   * `OCEAN_BASE_CELL`，所以每一道波在相機腳下至少要留得住一半的振幅。
   * 留不住的話那道波只在遠處存在 —— 而遠處的格子更粗，等於它哪裡都不存在。
   */
  it('每一道波在相機腳下至少留得住一半振幅', () => {
    for (const w of WAVES) {
      expect(lodAt(w.wavelength, vCellAt(0))).toBeGreaterThan(0.5)
    }
  })

  /**
   * 【島的裁切界綁著浪幅】`island.ts` 低於 `DRAW_FLOOR` 的格子整格不畫 ——
   * 那是為了避免海床與海面 z-fighting。浪谷比它更深的話，波谷會**露出沒有
   * 畫的海床**，島的四周破洞。
   *
   * 調高振幅是這一輪最可能的下一步（截圖看起來太平的話），所以這一條要在。
   */
  it('浪谷不會深過島的裁切界', () => {
    const maxAmp = WAVES.reduce((s, w) => s + w.amplitude, 0)
    expect(-maxAmp).toBeGreaterThan(DRAW_FLOOR)
  })
})

describe('海面的明暗', () => {
  /**
   * 【天空反射兩邊都要有】「近深遠淺」是它給的，不是大氣透視
   * （`SEA_AERIAL_STRENGTH` 是 0）。遠海少了它就會變成一片死藍的板子，
   * 與天空硬碰硬 —— 而那是 5 km 之外整個畫面。
   */
  it('天空反射與大氣透視都保留', () => {
    const src = SPARKLE_FRAGMENT
    expect(src).toContain('uReflectF0')
    expect(src).toContain('uHorizonColor')
    expect(src).toContain('uShadeGain')
  })
})

describe('遠海', () => {
  it('遠大於細浪面', () => {
    expect(FAR_SEA_SIZE).toBeGreaterThan(OCEAN_SIZE * 20)
  })

  /**
   * 【這一條是「不會穿插」的充要條件】遠海只要有任何一點高於細浪面的波谷，
   * 兩個面就會在浪存在的那一區交錯。而它會跟著 `WAVES` 一起變 —— 有人加一道
   * 大浪、把振幅和推過 `−FAR_SEA_Y`，這條就紅。那正是它存在的理由。
   */
  it('恆在所有波谷之下', () => {
    const maxAmp = WAVES.reduce((s, w) => s + w.amplitude, 0)
    expect(FAR_SEA_Y).toBeLessThan(-maxAmp)
  })

  it('update 讓遠海精確落在中心', () => {
    const o = createOcean(null)
    // 【刻意選一個小數的中心】兩者都該精確落在它上面。這一條在 clipmap 上線
    // 之前守的是「遠海不像細浪面那樣被對齊到格點」；對齊拿掉之後它守的是
    // 「跟隨沒有被誰加回某種量化」
    const cx = 1234.5
    const cz = -6789.25
    o.update(3, cx, cz)
    expect(o.farMesh.position.x).toBe(cx)
    expect(o.farMesh.position.z).toBe(cz)
    expect(o.farMesh.position.y).toBe(FAR_SEA_Y)
    o.dispose()
  })

  /**
   * 【中心吸附到格點，而且四層共用它】頂點在波場裡連續滑動的話，每一幀每個
   * 面的三個角都落在波的不同相位上 —— 面的形狀逐幀改變，整片海會蠕動。
   * 格子 2.5 m 時那個誤差遠小於一個像素；60 m 時它就是外觀。
   *
   * 【四層必須共用同一個中心】各自對到自己的格子的話中心就會分家，環與環的
   * 交界跟著錯開，那是裂縫。`OCEAN_SNAP` 被每一層的格距整除，所以一次吸附
   * 就夠。
   */
  it('四層共用同一個中心，而且中心吸附到格點', () => {
    const o = createOcean(null)
    const cx = 1234.5
    const cz = -6789.25
    o.update(3, cx, cz)
    expect(o.mesh.children.length).toBe(OCEAN_LEVELS)
    // 【用 Math.abs 包起來】-0 % n 是 -0，而 Object.is(-0, 0) 是 false
    expect(Math.abs(o.mesh.position.x % OCEAN_SNAP)).toBe(0)
    expect(Math.abs(o.mesh.position.z % OCEAN_SNAP)).toBe(0)
    expect(o.mesh.position.y).toBe(0)
    // 【偏離不得超過半格】超過就代表吸附取的是 floor 而不是 round
    expect(Math.abs(o.mesh.position.x - cx)).toBeLessThanOrEqual(OCEAN_SNAP / 2)
    expect(Math.abs(o.mesh.position.z - cz)).toBeLessThanOrEqual(OCEAN_SNAP / 2)
    // 【中心設在群組上】各層自己不該再有偏移
    for (const level of o.mesh.children) {
      expect(level.position.lengthSq()).toBe(0)
    }
    o.dispose()
  })

  /**
   * 【每一層都要落在自己的格點上】`OCEAN_SNAP` 被每一層的格距整除是這件事
   * 成立的前提。整除關係一旦被改掉（例如有人動了 `OCEAN_LEVELS` 卻沒動吸附
   * 間距），外圈的頂點會在自己的格子之間滑 —— 而那只在遠處看得出來。
   */
  it('吸附間距被每一層的格距整除', () => {
    for (let i = 0; i < OCEAN_LEVELS; i++) {
      expect(OCEAN_SNAP % (OCEAN_BASE_CELL * 2 ** i)).toBe(0)
    }
  })

  /**
   * 【相位與網格必須是同一個吸附後的值】`origin` 是波相位用的原點（著色器的
   * `uOrigin`），`mesh.position` 決定頂點在哪。**只吸附其中一份**的話浪會
   * 相對網格滑動 —— 症狀與完全不吸附一樣（整片海蠕動），而只看
   * `mesh.position` 的測試抓不到。
   *
   * 【為什麼 `origin` 要出現在介面上】它本來是模組私有的閉包變數，而
   * `onBeforeCompile` 在 headless 測試裡不會被呼叫，從材質上讀不到 uniform。
   * 把它公開是為了讓這一條守得住 —— 這是它唯一的用途。
   */
  it('波的相位與網格吃同一個吸附後的中心', () => {
    const o = createOcean(null)
    for (const [cx, cz] of [[0, 0], [1234.5, -6789.25], [-70000.1, 33333.3]]) {
      o.update(1.5, cx!, cz!)
      expect(o.origin.x).toBe(o.mesh.position.x)
      expect(o.origin.y).toBe(o.mesh.position.z)
    }
    o.dispose()
  })

  it('層與層的尺寸恆等式成立', () => {
    expect(OCEAN_RING_SEGMENTS % 4).toBe(0)
    for (let i = 1; i < OCEAN_LEVELS; i++) {
      const cellIn = OCEAN_BASE_CELL * 2 ** (i - 1)
      const cellOut = OCEAN_BASE_CELL * 2 ** i
      const innerReach = (OCEAN_RING_SEGMENTS / 2) * cellIn
      const holeReach = (OCEAN_RING_SEGMENTS / 4) * cellOut
      expect(holeReach).toBeCloseTo(innerReach, 9)
    }
    // 最外層的覆蓋半徑就是 OCEAN_SIZE 的一半
    const outer = (OCEAN_RING_SEGMENTS / 2) * OCEAN_BASE_CELL * 2 ** (OCEAN_LEVELS - 1)
    expect(outer * 2).toBeCloseTo(OCEAN_SIZE, 9)
  })

  /**
   * 【遠海必須最後畫】先畫的話，被細浪面蓋掉的區域無法靠 early-Z 省掉，而
   * 遠海是全螢幕的、著色器又昂貴 —— 等於整片海跑了兩次。實測（逐層消融，
   * 同一輪內背對背）：先畫時關掉遠海省 16.6% 的 p50，最後畫時省 0.6%。
   *
   * 【為什麼沒有 `renderOrder` 不行】three 的不透明排序是
   * `renderOrder → material.id → z`（`painterSortStable`）——`material.id`
   * 排在 `z` 前面，所以順序會變成「誰先 new 材質」的巧合。
   *
   * 【最後畫的代價由下一條守著】`LessEqualDepth` 讓後畫的在**平手時勝出**，
   * 所以深度必須分得開 —— 見下。
   */
  it('遠海排在細浪面之後畫 —— early-Z 才省得掉', () => {
    const o = createOcean(null)
    expect(o.farMesh.renderOrder).toBeGreaterThan(o.mesh.renderOrder)
    o.dispose()
  })

  /**
   * 【這一條是「遠海不會蓋掉浪」的充要條件】遠海排在細浪面之後畫，所以
   * `LessEqualDepth`（three 的預設）會讓它在**平手時勝出**。而深度量化
   * `Δz ≈ z²/2²⁴`（近平面 1 m）在浪還存在的距離上已經是公尺級 —— 最長那道
   * 波撐到 `0.5 × λ × 64`，本檔的波是 12,160 m，那裡的量化階是 8.8 m，
   * 遠比兩者相距的 5 m 大。平手因此**一定會發生**。
   *
   * 【為什麼不是把遠海壓深】要壓到量化階的三倍之下得下到 −26 m 以下，而近海
   * 外緣（30.7 km）的量化階是 56 m —— 壓到那裡的話落差自己會變成一條看得見
   * 的線。
   *
   * 【`LessDepth` 是完備的】遠海恆在近海之下，而且在 clipmap 的覆蓋範圍內
   * 恆在近海之後（同一條視線上更遠），所以真實深度恆為 `far >= near`；
   * 量化是單調的，量化後仍然 `far >= near`。**平手是唯一的失效模式**，
   * 拒絕相等就補完了 —— 與距離、波長、振幅全都無關。
   *
   * 有人把它改回 `LessEqualDepth`（或不小心用了預設），這一條就紅。
   */
  it('遠海用 LessDepth —— 深度平手時近海勝出', () => {
    const o = createOcean(null)
    const m = o.farMesh.material as unknown as { depthFunc: number }
    expect(m.depthFunc).toBe(LessDepth)
    o.dispose()
  })

  it('dispose 釋放遠海的幾何與材質', () => {
    const o = createOcean(null)
    let disposed = 0
    o.farMesh.geometry.addEventListener('dispose', () => { disposed++ })
    // 【`as unknown as`】`Mesh.material` 的型別是 `Material | Material[]`，
    // 直接斷言成一個帶 addEventListener 的物件兩個方向都不可賦值（TS2352）。
    // 專案既有的正確寫法在 test/unit/terrain.test.ts。
    ;(o.farMesh.material as unknown as {
      addEventListener(t: string, f: () => void): void
    }).addEventListener('dispose', () => { disposed++ })
    o.dispose()
    expect(disposed).toBe(2)
  })
})

/**
 * 靠岸的浪花。
 *
 * ── 【為什麼這一組要真的呼叫 `onBeforeCompile`】──────────────────
 *
 * 其餘的海面測試比對的是匯出的 GLSL 常數字串。那擋不住這一輪最像的失效：
 * 著色器裡宣告了 `uniform sampler2D uShoreMap` 卻**沒有人把貼圖綁上去** ——
 * 那樣照樣編譯得過、照樣取樣（取到 0 號紋理單元的預設值），而每一條字串
 * 斷言都是綠的。
 *
 * 所以這裡把 `onBeforeCompile` 自己叫一次，看的是「真的會送上 GPU 的那一份」。
 */
describe('靠岸的浪花', () => {
  interface FakeShader {
    uniforms: Record<string, { value: unknown }>
    vertexShader: string
    fragmentShader: string
  }
  /** three 在 headless 下不會編譯著色器，所以手動走一次注入 */
  const compile = (m: MeshStandardMaterial): FakeShader => {
    const shader: FakeShader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <begin_vertex>\n',
      fragmentShader:
        '#include <common>\n#include <color_fragment>\n#include <opaque_fragment>\n',
    }
    ;(m.onBeforeCompile as (s: FakeShader, r: unknown) => void)(shader, null)
    return shader
  }
  const near = (o: Ocean): MeshStandardMaterial =>
    (o.mesh.children[0] as Mesh).material as MeshStandardMaterial
  const far = (o: Ocean): MeshStandardMaterial => o.farMesh.material as MeshStandardMaterial

  const arch = createArchipelago()
  const shore = bakeShore(arch.field)

  it('近海與遠海都取樣同一張膨脹圖', () => {
    const o = createOcean(shore)
    for (const m of [near(o), far(o)]) {
      const sh = compile(m)
      expect(sh.fragmentShader).toContain('uShoreMap')
      const tex = sh.uniforms['uShoreMap']!.value as DataTexture
      // 【非驗不可】少了這一步，宣告了 sampler 卻沒綁貼圖也會全綠
      expect(tex.image.width).toBe(shore.size)
      expect(tex.image.data).toBe(shore.data)
    }
    // 兩個材質共用同一個 uniform 物件 —— 兩份會漂，症狀是接縫兩側的浪花不同
    expect(compile(near(o)).uniforms['uShoreMap']).toBe(
      compile(far(o)).uniforms['uShoreMap'])
    o.dispose()
  })

  /**
   * 【尺是 size × cell】GL 第 col 個 texel 的中心在 (col + 0.5) / size，而
   * 高度場的 col = x / cell + (size − 1) / 2 —— 代進去化簡成
   * x / (size × cell) + 0.5。用 (size − 1) × cell 會整張差半個 texel（20 m），
   * 而那不會讓任何畫面明顯不對，只會讓浪花整體偏一格。
   */
  it('uv 的尺是 size × cell', () => {
    const o = createOcean(shore)
    expect(compile(near(o)).uniforms['uShoreExtent']!.value)
      .toBe(shore.size * shore.cell)
    expect(compile(near(o)).fragmentShader).toContain('/ uShoreExtent + 0.5')
    o.dispose()
  })

  /** 沒有陸地就沒有浪花：掛一張 1×1 的零貼圖，取樣恆為 0 */
  it('純海面：離岸圖是 1×1 的 0', () => {
    const o = createOcean(null)
    const sh = compile(near(o))
    const { image } = sh.uniforms['uShoreMap']!.value as DataTexture
    expect(image.width).toBe(1)
    expect(Array.from(image.data as Uint8Array)).toEqual([0])
    o.dispose()
  })
})

/**
 * 每一層是獨立的一塊網格，交界沒有縫合。外緣那一段過渡帶把細層拉成外一層的
 * 樣子，走到交界時兩層完全重合 —— 見 `OCEAN_MORPH_START`。
 */
describe('層與層之間的過渡帶', () => {
  /** 著色器 `oceanMorph` 在 TS 裡的對應。d 是離相機的 Chebyshev 距離 */
  const morphAt = (cell: number, d: number): number => {
    const half = cell * (OCEAN_RING_SEGMENTS / 2)
    return smoothstep(OCEAN_MORPH_START * half, half - 0.5 * OCEAN_SNAP, d)
  }

  /**
   * 【走到外緣一定拉滿】吸附中心離相機最多半個 OCEAN_SNAP，所以外緣離相機至少
   * `半寬 − SNAP/2`。那裡沒拉滿的話交界就有高低差 —— 而且只在某些相機位置出現。
   */
  it('不論吸附中心在哪，走到每一層的外緣時都已經完全是外一層', () => {
    for (let i = 0; i < OCEAN_LEVELS - 1; i++) {
      const cell = OCEAN_BASE_CELL * 2 ** i
      const half = cell * (OCEAN_RING_SEGMENTS / 2)
      for (const off of [-0.5, -0.25, 0, 0.25, 0.5]) {
        expect(morphAt(cell, half + off * OCEAN_SNAP)).toBe(1)
      }
    }
  })

  /**
   * 【內緣一定沒動】內一層走到這裡時已經拉成這一層的網格；這一層的內緣若也開始
   * 往外一層拉，兩邊就又對不上了。內緣離相機最多 `半寬/2 + SNAP/2`。
   */
  it('每一層的內緣完全沒有過渡', () => {
    for (let i = 1; i < OCEAN_LEVELS; i++) {
      const cell = OCEAN_BASE_CELL * 2 ** i
      const half = cell * (OCEAN_RING_SEGMENTS / 2)
      expect(morphAt(cell, half / 2 + 0.5 * OCEAN_SNAP)).toBe(0)
    }
  })

  /** 近海材質注入後的頂點著色器（three 在 headless 下不編譯，手動走一次注入） */
  const nearVertex = (): string => {
    const m = (createOcean(null).mesh.children[0] as Mesh).material as MeshStandardMaterial
    const sh = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <begin_vertex>\n',
      fragmentShader: '#include <common>\n#include <color_fragment>\n#include <opaque_fragment>\n',
    }
    ;(m.onBeforeCompile as (s: typeof sh, r: unknown) => void)(sh, null)
    return sh.vertexShader
  }

  it('頂點的過渡用 oceanMorph，以這一層的格距去量', () => {
    const vs = nearVertex()
    // 【著色器與上面的 morphAt 同一式】上面兩條算的是 TS 的鏡像，這一條釘住
    // 著色器本身 —— 終點少了半個吸附距離的話，那兩條照樣綠
    expect(vs).toContain(
      'smoothstep(uMorphStart * ringHalf, ringHalf - 0.5 * uSnap, max(d.x, d.y))')
    expect(vs).toContain('float morph = oceanMorph(oceanCell, rawXZ);')
  })

  /** 【法線要跟高度一起過渡】只拉高度的話，交界兩側的明暗差一截，看起來就是一條接縫 */
  it('法線由過渡之後的坡度算，遠海與近海都不是一面一面的', () => {
    const vs = nearVertex()
    const blend = vs.indexOf('wave = mix(wave, coarse, morph);')
    expect(blend).toBeGreaterThan(0)
    expect(vs.indexOf('vNormal = normalMatrix * vec3(-wave.y, 1.0, -wave.z);')).toBeGreaterThan(blend)
    const o = createOcean(null)
    for (const m of [o.mesh.children[0] as Mesh, o.farMesh]) {
      expect((m.material as MeshStandardMaterial).flatShading).toBe(false)
    }
    o.dispose()
  })

  /**
   * 【兩軸都是奇數的頂點落在粗格的對角線上】clipmapLevelGeometry 的索引是
   * a,c,b 與 b,c,d，對角線是 b(i+1, j) 到 c(i, j+1)，也就是 (+c, −c) 與
   * (−c, +c)。寫成另一條對角線的話拉滿時細網格不在粗網格的面上，**看起來像
   * 沒有修**，而沒有任何數字會壞。
   */
  it('對角線與幾何的切法一致', () => {
    expect(nearVertex()).toContain('vec2(oceanCell, -oceanCell)')
  })
})
