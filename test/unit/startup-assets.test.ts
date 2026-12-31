import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadingScreen } from '../../src/ui/loading'
import { STARTUP_SHARE, preloadStartupAssets } from '../../src/app/startupAssets'

const loaders = vi.hoisted(() => ({
  aircraft: vi.fn(), ships: vi.fn(), ground: vi.fn(), balloon: vi.fn(),
}))
vi.mock('../../src/render/geometry/buildAircraft', () => ({
  AIRCRAFT_MODEL_COUNT: 2, preloadAircraftModels: loaders.aircraft,
}))
vi.mock('../../src/render/geometry/glb', () => ({ GLB_TEMPLATE_PARTS: 5 }))
vi.mock('../../src/render/shipAssets', () => ({ SHIP_LOAD_PARTS: 4, preloadShipModels: loaders.ships }))
vi.mock('../../src/render/geometry/ground', () => ({
  groundModelUrls: () => ['ground.glb'], preloadGroundModels: loaders.ground,
}))
vi.mock('../../src/render/balloons', () => ({
  BALLOON_MODEL_COUNT: 1, preloadBalloonModel: loaders.balloon,
}))

beforeEach(() => Object.values(loaders).forEach((loader) => loader.mockReset()))

function fixture() {
  const calls: string[] = []
  const loading: LoadingScreen = {
    show: vi.fn(), hide: vi.fn(),
    hold: vi.fn(async () => { calls.push('hold') }),
    step: vi.fn(async (label) => { calls.push(label) }),
    set: vi.fn(),
    finish: vi.fn(async () => { calls.push('finish') }),
  }
  loaders.aircraft.mockImplementation(async (_done: undefined, part: () => void) => {
    calls.push('aircraft'); for (let i = 0; i < 2 * 5; i++) part()
  })
  loaders.ships.mockImplementation(async (ids: string[], _done: undefined, part: () => void) => {
    calls.push('ships'); for (let i = 0; i < ids.length * 4; i++) part()
  })
  loaders.ground.mockImplementation(async (_ids: undefined, done: () => void) => {
    calls.push('ground'); done()
  })
  loaders.balloon.mockImplementation(async (done: () => void) => {
    calls.push('balloon'); done()
  })
  const view = vi.fn(async () => { calls.push('view') })
  return { calls, loading, view }
}

describe('啟動模型預載', () => {
  it('依序載入所有模型，進度包含氣球與四種艦船，完成後才收畫面', async () => {
    const { calls, loading, view } = fixture()
    await preloadStartupAssets(loading, view)
    expect(calls).toEqual([
      'hold', 'loading.aircraft', 'aircraft', 'loading.ships', 'ships',
      'loading.ground', 'ground', 'balloon', 'loading.view', 'view', 'finish',
    ])
    expect(loaders.ships).toHaveBeenCalledWith(['essex', 'wichita', 'fletcher', 'lst'], undefined, expect.any(Function))
    expect(loaders.ground).toHaveBeenCalledWith(undefined, expect.any(Function))
    // 每一類從前面幾類的佔比加起來的地方開始
    const { aircraft, ships, ground, view: last } = STARTUP_SHARE
    expect(aircraft + ships + ground + last).toBeCloseTo(1, 9)
    const starts = vi.mocked(loading.step).mock.calls.map((c) => c[1])
    ;[0, aircraft, aircraft + ships, aircraft + ships + ground].forEach((v, i) => expect(starts[i]).toBeCloseTo(v, 9))
    expect(loading.finish).toHaveBeenCalledWith('loading.done')
  })

  it('進度只進不退，模型載完時剛好留下準備畫面那一段', async () => {
    const { loading, view } = fixture()
    await preloadStartupAssets(loading, view)
    const sets = vi.mocked(loading.set).mock.calls
    for (let i = 1; i < sets.length; i++) expect(sets[i]![1]).toBeGreaterThanOrEqual(sets[i - 1]![1])
    expect(sets.at(-1)![1]).toBeCloseTo(1 - STARTUP_SHARE.view, 9)
  })

  it('飛機尚未載完時不開始船艦，也不提前收畫面', async () => {
    const { loading, view } = fixture()
    let finish!: () => void
    const started = new Promise<void>((resolve) => {
      loaders.aircraft.mockImplementation(() => { resolve(); return new Promise<void>((r) => { finish = r }) })
    })
    const pending = preloadStartupAssets(loading, view)
    await started
    expect(loaders.ships).not.toHaveBeenCalled()
    expect(loading.finish).not.toHaveBeenCalled()
    finish()
    await pending
    expect(loading.finish).toHaveBeenCalledOnce()
  })

  it('選單背景還沒備好時不收畫面', async () => {
    const { loading } = fixture()
    let finish!: () => void
    const started = new Promise<void>((resolve) => {
      void preloadStartupAssets(loading, () => { resolve(); return new Promise<void>((r) => { finish = r }) })
    })
    await started
    expect(loading.finish).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(loading.finish).toHaveBeenCalledOnce())
  })

  it('模型載入失敗時傳回錯誤並保持遮罩，不讓選單使用缺失樣板', async () => {
    const { loading, view } = fixture()
    const error = new Error('模型載入失敗')
    loaders.ground.mockRejectedValue(error)
    await expect(preloadStartupAssets(loading, view)).rejects.toBe(error)
    expect(loaders.balloon).not.toHaveBeenCalled()
    expect(loading.finish).not.toHaveBeenCalled()
    expect(loading.hide).not.toHaveBeenCalled()
  })
})
