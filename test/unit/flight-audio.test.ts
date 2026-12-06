import { afterEach, describe, expect, it, vi } from 'vitest'
import { Vector3 } from 'three'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { createFlightAudio } from '../../src/audio/flightAudio'
import { SINGLE_FILES } from '../../src/audio/catalog'
import { createInputState } from '../../src/input/InputState'
import { P51D } from '../../src/specs/p51d'
import { JU87 } from '../../src/specs/ju87'
import { BF109K4 } from '../../src/specs/bf109k4'
import { World, teamSlot } from '../../src/world/World'
import { dryClickInterval } from '../../src/control/gunHeat'

function setup(spec = P51D) {
  const world = new World()
  const me = world.add(new Aircraft(spec), { update() {} }, 'blue', new Vector3(0, 1000, 0))
  me.aircraft.state.position.set(0, 1000, 0)
  const input = createInputState()
  const cam = new Vector3(0, 1000, 0)
  const audio = { selfLoop: vi.fn(), playPool: vi.fn(), playFile: vi.fn() }
  const playHeavyHit = vi.fn()
  const gun = { dryFiring: false, warmFiring: false, gunHeat: { heat: 0 } }
  const flight = createFlightAudio(audio, cam, input, { playHeavyHit, teamSlot, gun })
  flight.reset()
  const update = (time = 1, warn = false, dt = 1 / 60) => flight.update(world, me, time, dt, warn)
  return { world, me, input, cam, audio, flight, playHeavyHit, update, gun }
}

/**
 * 過熱時扣扳機的空響（SPEC `2026-10-08-gun-overheat-design.md`）：照齊射的分組，每一組（武器 id ×挺數）
 * 依自己射擊間隔的 2.5 倍各響各的。
 * 【保留餘數】音效每畫面幀才跑一次；每響一次就重設整個間隔的話，間隔會被進位到整數幀
 * （30 fps 下 0.1875 s 變 0.2 s），一分鐘少二十聲
 */
describe('導覽的自機音效', () => {
  it('導覽混音只保留半量引擎與風聲，回到操作時還原，陣亡後不留底聲', () => {
    const { flight, audio, world, me } = setup()
    flight.update(world, me, 0, 1 / 60, false, false)
    const normal = audio.selfLoop.mock.calls.map(c => [...c])
    audio.selfLoop.mockClear()
    flight.update(world, me, 1, 1 / 60, true, true, 0.5)
    for (const slot of ['engine', 'wind']) {
      const base = normal.find(c => c[0] === slot)!
      const mixed = audio.selfLoop.mock.calls.find(c => c[0] === slot)!
      expect(mixed[1]).toBe(base[1])
      expect(mixed[2]).toBe(base[2])
      expect(10 ** ((mixed[3] - base[3]) / 20)).toBeCloseTo(0.5, 8)
    }
    expect(audio.selfLoop.mock.calls.filter(c => c[0] === 'siren' || c[0] === 'warn').map(c => c[1])).toEqual([null, null])
    for (const gain of [0.6, 0.75, 0.9, 0.999]) {
      audio.selfLoop.mockClear()
      flight.update(world, me, 1.5, 1 / 60, false, true, gain)
      for (const slot of ['engine', 'wind']) {
        const base = normal.find(c => c[0] === slot)!
        const mixed = audio.selfLoop.mock.calls.find(c => c[0] === slot)!
        expect(mixed[1]).toBe(base[1])
        expect(10 ** ((mixed[3] - base[3]) / 20)).toBeCloseTo(gain, 8)
      }
    }
    audio.selfLoop.mockClear()
    flight.update(world, me, 2, 1 / 60, false, false)
    expect(audio.selfLoop.mock.calls.slice(0, 2)).toEqual(normal.slice(0, 2))
    me.alive = false
    audio.selfLoop.mockClear()
    flight.update(world, me, 3, 1 / 60, false, true, 0.5)
    expect(audio.selfLoop.mock.calls.map(c => c[1])).toEqual([null, null, null, null])
  })

  it('未開上帝視角也能切成鏡頭聽音，關掉貼身循環，結束後恢復', () => {
    const { flight, audio, world, me, input } = setup()
    expect(input.godView).toBe(false)
    flight.update(world, me, 1, 1 / 60, false, true)
    expect(audio.selfLoop.mock.calls.map(c => [c[0], c[1]])).toEqual([
      ['engine', null], ['wind', null], ['siren', null], ['warn', null],
    ])
    audio.selfLoop.mockClear()
    flight.update(world, me, 2, 1 / 60, false, false)
    expect(audio.selfLoop.mock.calls.find(c => c[0] === 'engine')![1]).not.toBeNull()
  })
})

describe('過熱的空響', () => {
  const jams = (audio: { playPool: ReturnType<typeof vi.fn> }, pool?: string) =>
    audio.playPool.mock.calls.filter((c) => String(c[0]).startsWith('gun-jam-') && (pool === undefined || c[0] === pool)).length

  it('按著的期間依間隔響，幀率不影響累積次數；放開就停', () => {
    for (const fps of [30, 50, 144]) {
      const { audio, update, gun } = setup()
      const interval = dryClickInterval(800)
      gun.dryFiring = true
      for (let i = 0; i < fps * 60; i++) update(1 + i / fps, false, 1 / fps)
      const expected = Math.floor(60 / interval)
      expect(jams(audio, 'gun-jam-m2-50calx6'), `${fps} fps`).toBeGreaterThanOrEqual(expected)
      expect(jams(audio, 'gun-jam-m2-50calx6'), `${fps} fps`).toBeLessThanOrEqual(expected + 1)
      expect(jams(audio), '六挺 M2 只有一組').toBe(jams(audio, 'gun-jam-m2-50calx6'))
      gun.dryFiring = false
      audio.playPool.mockClear()
      for (let i = 0; i < fps; i++) update(20 + i / fps, false, 1 / fps)
      expect(jams(audio)).toBe(0)
    }
  })

  /** 【兩種武器各走各的】K-4 的 MK 108（650 發/分）與 MG 131（900 發/分）是兩組、兩條節奏 */
  it('混裝的機種每一組依自己的射速響', () => {
    const { audio, update, gun } = setup(BF109K4)
    gun.dryFiring = true
    for (let i = 0; i < 60 * 60; i++) update(1 + i / 60, false, 1 / 60)
    for (const [pool, rpm] of [['gun-jam-mk108x1', 650], ['gun-jam-mg131x2', 900]] as const) {
      const expected = Math.floor(60 / dryClickInterval(rpm))
      expect(jams(audio, pool), pool).toBeGreaterThanOrEqual(expected)
      expect(jams(audio, pool), pool).toBeLessThanOrEqual(expected + 1)
    }
  })

  it('一按下就響第一聲；音量類別是自己的機械聲、不定位', () => {
    const { audio, update, gun } = setup()
    gun.dryFiring = true
    update(1, false, 1 / 60)
    const call = audio.playPool.mock.calls.find((c) => String(c[0]).startsWith('gun-jam-'))
    expect(call).toBeDefined()
    expect(call![1]).toBe('reload')
    expect(call![5]).toBe(false)
  })

  /** 【放開要歸零倒數】不歸零的話再按下去要等上一次剩下的倒數才響 */
  it('響過、放開一幀、再按一幀就立刻響', () => {
    const { audio, update, gun } = setup()
    gun.dryFiring = true
    update(1, false, 1 / 60)
    gun.dryFiring = false
    update(1 + 1 / 60, false, 1 / 60)
    gun.dryFiring = true
    audio.playPool.mockClear()
    update(1 + 2 / 60, false, 1 / 60)
    expect(jams(audio)).toBe(1)
  })

  /** 【重設也要歸零倒數】換場、接手時呼叫；殘留的倒數會讓新的一場第一下晚響 */
  it('reset 清掉殘留的倒數', () => {
    const { audio, update, gun, flight } = setup()
    gun.dryFiring = true
    update(1, false, 1 / 60)
    flight.reset()
    audio.playPool.mockClear()
    update(1 + 1 / 60, false, 1 / 60)
    expect(jams(audio)).toBe(1)
  })

  /**
   * 【快過熱不走這裡】那時每打一發配一聲，由齊射那一條路播（`battleAudioCues`）；這裡只管過熱的空響。
   * 兩邊都播的話黃色時會多出一條不同步的節奏
   */
  it('快過熱時這裡不響，只有過熱才響空響', () => {
    const { audio, update, gun } = setup()
    gun.warmFiring = true
    gun.gunHeat.heat = 0.9
    for (let i = 0; i < 60; i++) update(1 + i / 60, false, 1 / 60)
    expect(jams(audio)).toBe(0)
  })

  it('上帝視角不響', () => {
    const { audio, update, gun, input } = setup()
    input.godView = true
    gun.dryFiring = true
    for (let i = 0; i < 60; i++) update(1 + i / 60, false, 1 / 60)
    expect(jams(audio)).toBe(0)
  })
})

afterEach(() => vi.restoreAllMocks())

describe('自機與附近彈藥的音效生命週期', () => {
  it('座艙的循環依機種與警告狀態播放，上帝視角全部關閉', () => {
    const { me, input, audio, update } = setup(JU87)
    me.aircraft.diag.aero.tas = me.aircraft.spec.limits.vne
    me.aircraft.diag.air.sigma = 1
    me.aircraft.state.orientation.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 4)
    update()
    expect(audio.selfLoop.mock.calls.map(c => c[0])).toEqual(['engine', 'wind', 'siren', 'warn'])
    expect(audio.selfLoop.mock.calls.every(c => c[1] !== null)).toBe(true)
    input.godView = true
    audio.selfLoop.mockClear()
    update(2, true)
    expect(audio.selfLoop.mock.calls.map(c => c[1])).toEqual([null, null, null, null])
  })

  it('裝填完成與進出投彈視角各響一次，重設不誤播上一架的事件', () => {
    const { me, input, audio, flight, update } = setup()
    me.bombBay.reloading = true
    update()
    me.bombBay.reloading = false
    input.viewMode = 'bomb'
    update(2)
    expect(audio.playFile.mock.calls.map(c => c[0])).toEqual([SINGLE_FILES.reloadDone, SINGLE_FILES.bayToggle])
    update(3)
    expect(audio.playFile).toHaveBeenCalledTimes(2)
    input.viewMode = 'third'
    update(4)
    expect(audio.playFile).toHaveBeenCalledTimes(3)
    me.bombBay.reloading = true
    update(5)
    me.bombBay.reloading = false
    input.viewMode = 'bomb'
    flight.reset()
    update(0)
    expect(audio.playFile).toHaveBeenCalledTimes(3)
  })

  /**
   * 【一次按 B 只響一聲】一按就排一整艙連投（`stepBombBay`），每投一枚都響的話十枚會變成
   * 一串咔咔聲。開始一輪的那一幀是「艙裡少了、上一幀沒有在排隊」
   */
  describe('投彈的釋放聲', () => {
    const releases = (audio: { playPool: ReturnType<typeof vi.fn> }) =>
      audio.playPool.mock.calls.filter((c) => c[0] === 'release')

    /** 一輪連投：每一幀投一枚，直到艙空 */
    function salvo(me: { bombBay: { load: number; queue: number } }, update: (t: number) => void, t0: number) {
      let t = t0
      while (me.bombBay.load > 0) {
        me.bombBay.load--
        me.bombBay.queue = me.bombBay.load
        update(t += 0.1)
      }
      return t
    }

    it('一整艙連投只響一聲，補滿後下一輪再響一聲；機械聲、不定位', () => {
      const { me, audio, update } = setup()
      me.bombBay.capacity = me.bombBay.load = 10
      update(1)
      const t = salvo(me, update, 1)
      expect(releases(audio)).toEqual([['release', 'reload', 0, 0, 0, false]])
      me.bombBay.load = 10
      update(t + 1)
      salvo(me, update, t + 1)
      expect(releases(audio)).toHaveLength(2)
    })

    it('只掛一枚的也響', () => {
      const { me, audio, update } = setup()
      me.bombBay.capacity = me.bombBay.load = 1
      update(1)
      me.bombBay.load = 0
      update(2)
      expect(releases(audio)).toHaveLength(1)
    })

    it('連投暫停後接著投不再響', () => {
      const { me, audio, update } = setup()
      me.bombBay.capacity = me.bombBay.load = 4
      update(1)
      me.bombBay.load = 3; me.bombBay.queue = 3
      update(2)
      update(3)
      me.bombBay.load = 2; me.bombBay.queue = 2
      update(4)
      expect(releases(audio)).toHaveLength(1)
    })

    it('上帝視角不響；回到座艙、補滿、重設都不誤播', () => {
      const { me, input, audio, flight, update } = setup()
      me.bombBay.capacity = me.bombBay.load = 2
      update(1)
      input.godView = true
      me.bombBay.load = 1
      update(2)
      input.godView = false
      update(3)
      me.bombBay.load = 2
      update(4)
      flight.reset()
      me.bombBay.load = 1
      update(5)
      expect(releases(audio)).toHaveLength(0)
    })
  })

  it('附近下降的炸彈每槽只呼嘯一次，槽重用與換場可再播放', () => {
    const { world, me, audio, flight, update } = setup()
    const b = world.bombs
    b.active[0] = 1; b.owner[0] = me.index
    b.x[0] = 0; b.y[0] = 1100; b.z[0] = 0; b.vy[0] = -100; b.age[0] = 2
    b.active[1] = 1; b.x[1] = 1000; b.y[1] = 1000; b.vy[1] = -100
    update()
    b.age[0] = 3
    update(2)
    expect(audio.playFile.mock.calls.map(c => c[0])).toEqual([SINGLE_FILES.whistle])
    b.age[0] = 0.1
    update(3)
    expect(audio.playFile).toHaveBeenCalledTimes(2)
    flight.reset()
    update(0)
    expect(audio.playFile).toHaveBeenCalledTimes(3)
  })

  it('擦過量鏡頭位置，上帝視角包含友軍子彈且仍受播放間隔限制', () => {
    const { world, input, cam, audio, flight, update } = setup()
    const p = world.projectiles
    p.owner[0] = 3; p.team[0] = teamSlot('blue')
    p.x[0] = 1008; p.y[0] = 1000; p.z[0] = 0; p.vx[0] = 800
    cam.x = 1000
    update()
    expect(audio.playPool).not.toHaveBeenCalled()
    input.godView = true
    update(2)
    update(2.01)
    expect(audio.playPool.mock.calls).toEqual([['flyby', 'flyby', 1008, 1000, 0, true]])
    update(2.13)
    expect(audio.playPool).toHaveBeenCalledTimes(2)
    flight.reset()
    update(0)
    expect(audio.playPool).toHaveBeenCalledTimes(3)
  })

  it('重擊比較相鄰座艙幀的血量，離開座艙與重設後不誤報', () => {
    const { me, input, flight, playHeavyHit, update } = setup()
    update()
    me.hp -= me.aircraft.spec.hp * 0.2
    update(2)
    expect(playHeavyHit.mock.calls).toEqual([[1]])
    input.godView = true
    update(3)
    me.hp -= me.aircraft.spec.hp * 0.2
    input.godView = false
    update(4)
    expect(playHeavyHit).toHaveBeenCalledTimes(1)
    flight.reset()
    me.hp -= me.aircraft.spec.hp * 0.2
    update(0)
    expect(playHeavyHit).toHaveBeenCalledTimes(1)
  })

  it('超速晃動按計時播放，恢復正常速度後下一次超速重新起算', () => {
    const { me, audio, update } = setup()
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    me.aircraft.diag.air.sigma = 1
    me.aircraft.diag.aero.tas = me.aircraft.spec.limits.vne
    update()
    update(1.001, false, 0.001)
    expect(audio.playPool.mock.calls.map(c => c[0])).toEqual(['rattle'])
    expect(random).toHaveBeenCalledTimes(1)
    me.aircraft.diag.aero.tas = 100
    update(2)
    me.aircraft.diag.aero.tas = me.aircraft.spec.limits.vne
    update(3)
    expect(audio.playPool.mock.calls.map(c => c[0])).toEqual(['rattle', 'rattle'])
    expect(random).toHaveBeenCalledTimes(2)
  })
})
