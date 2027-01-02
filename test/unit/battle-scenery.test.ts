import { afterEach, describe, expect, it, vi } from 'vitest'
import { FogExp2, Group, Scene, Texture } from 'three'
import type { World } from '../../src/world/World'
import type { MissionTheater } from '../../src/battle/missions/types'
import { createBattleScenery, type BattleSceneryBuilders } from '../../src/render/battleScenery'
import { BATTLE_FOG, battleFogTint, clearBattleFog } from '../../src/render/heightFog'
import { createGroundTarget } from '../../src/world/groundTargets'
import { createGroundMotion } from '../../src/world/groundMotion'

const theater: MissionTheater = {
  shooters: [], period: 10, range: 1000,
  haze: { x: 100, z: -200, radius: 1500 }, fogColor: 0x345678,
}
const empty = (): Pick<World, 'ships' | 'groundTargets' | 'balloons'> =>
  ({ ships: [], groundTargets: [], balloons: [] })

function fixture() {
  const scene = new Scene()
  scene.fog = new FogExp2(0xabcdef, 0.001)
  const built: { kind: string, object: Group, dispose: ReturnType<typeof vi.fn> }[] = []
  function model(kind: string) {
    const object = new Group()
    const dispose = vi.fn(() => { expect(object.parent).toBeNull() })
    built.push({ kind, object, dispose })
    return { object, dispose, update: vi.fn() }
  }
  const assets = {
    glareTexture: new Texture(), smokeTexture: new Texture(),
    burn: vi.fn(), impact: vi.fn(), fired: vi.fn(), landed: vi.fn(), bulletLanded: vi.fn(), gunFired: vi.fn(), shelled: vi.fn(),
  }
  const foam = new Texture()
  const builders = {
    createShipModels: vi.fn(() => model('ships')),
    createShipWakes: vi.fn(() => ({ ...model('wakes'), bindOcean: vi.fn(), step: vi.fn() })),
    shipFoamTexture: vi.fn(() => foam),
    createGroundModels: vi.fn(() => ({ ...model('ground'), muzzle: vi.fn(() => true), lodState: () => ({ withLod: 0, far: 0 }), resetTurrets: vi.fn() })),
    createSearchlights: vi.fn(() => ({ ...model('searchlights'), beamDir: () => null, beamOn: () => false })),
    createGroundBattle: vi.fn<BattleSceneryBuilders['createGroundBattle']>(() => {
      const m = model('theater')
      return {
        objects: [m.object], dispose: m.dispose, update: m.update, reset: vi.fn(), aimTarget: () => -1, aimAt: vi.fn(), scriptShot: vi.fn(),
        shots: 0, hitShots: 0, arcShots: 0, arcLanded: 0, arcLastLanding: { x: 0, y: 0, z: 0 },
      }
    }),
    createBalloonModels: vi.fn(() => model('balloons')),
  } satisfies BattleSceneryBuilders
  const world = {
    ships: [{}] as World['ships'], groundTargets: [createGroundTarget(0, 'truck', 'red', 0, 0, 0)], balloons: [{}] as World['balloons'],
  }
  const scenery = createBattleScenery(scene, assets, builders)
  return { scene, scenery, world, built, assets, builders, foam }
}

afterEach(clearBattleFog)

describe('戰場佈景的所有權', () => {
  it('局部低霧獨立於交戰與高度霧，預熱後暫停不飄動，換場會釋放而保留共用貼圖', () => {
    const { scene, scenery, assets, builders } = fixture()
    scenery.rebuild(empty(), undefined, undefined, {
      places: [{ x: 100, z: -200 }], tint: 0xc3cdd2,
      every: 0.45, spread: 55, sizeFrom: 18, sizeTo: 145,
      alpha: 0.22, liftMin: 5, liftMax: 14,
    })
    const fog = scenery.ambientFog!
    const object = fog.object!
    expect(object.parent).toBe(scene)
    expect(scenery.battleFogOn).toBe(false)
    expect(builders.createGroundBattle).not.toHaveBeenCalled()
    fog.update(0, () => 60)
    const matrices = Float32Array.from(object.instanceMatrix.array)
    expect(Array.from(matrices).some((v, i) => i % 16 === 13 && v > 60)).toBe(true)
    fog.update(0, () => 60)
    expect(object.instanceMatrix.array).toEqual(matrices)
    const disposed = vi.fn()
    const textureDisposed = vi.fn()
    object.geometry.addEventListener('dispose', disposed)
    assets.smokeTexture.addEventListener('dispose', textureDisposed)
    scenery.rebuild(empty(), undefined)
    expect(scenery.ambientFog).toBeNull()
    expect(object.parent).toBeNull()
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(textureDisposed).not.toHaveBeenCalled()
  })
  it('只有移動車隊也有揚塵，換成地面交戰時釋放獨立粒子池而不重複發射', () => {
    const { scene, scenery, world, assets } = fixture()
    const motion = createGroundMotion([{ x: 0, z: 0 }, { x: 0, z: -1000 }],
      { speed: 10, turnRadius: 25, turnRate: 0.4 }, 0, 0)
    world.groundTargets = [createGroundTarget(0, 'usTruck', 'red', 0, 0, 0, motion)]
    scenery.rebuild(world, undefined)
    expect(scenery.groundBattle).toBeNull()
    const dust = scenery.vehicleDust!
    expect(dust).not.toBeNull()
    expect(dust.object.parent).toBe(scene)
    const disposed = vi.fn()
    const textureDisposed = vi.fn()
    dust.object.geometry.addEventListener('dispose', disposed)
    assets.smokeTexture.addEventListener('dispose', textureDisposed)
    scenery.rebuild(world, theater)
    expect(scenery.vehicleDust).toBeNull()
    expect(scenery.groundBattle).not.toBeNull()
    expect(dust.object.parent).toBeNull()
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(textureDisposed).not.toHaveBeenCalled()
    scenery.releaseGroundBattle()
    scenery.clearModels()
  })
  it('空場不建立模型；有單位時保持順序，直接傳遞同一批單位、貼圖與回呼', () => {
    const { scene, scenery, world, built, assets, builders, foam } = fixture()
    scenery.rebuild(empty(), theater)
    expect(built).toHaveLength(0)
    expect(scenery.battleFogOn).toBe(false)
    expect(builders.shipFoamTexture).not.toHaveBeenCalled()

    // 地面塗裝原樣交給地面模型（漏傳的症狀是雪地上一台沙黃的戰車，不報錯）
    scenery.rebuild(world, theater, 'winter')
    expect(built.map(x => x.kind)).toEqual(['ships', 'wakes', 'ground', 'searchlights', 'theater', 'balloons'])
    expect(scene.children).toEqual(built.map(x => x.object))
    expect(builders.createShipModels).toHaveBeenCalledWith(world.ships)
    expect(builders.createShipWakes).toHaveBeenCalledWith(world.ships, foam)
    expect(builders.createGroundModels).toHaveBeenCalledWith(world.groundTargets, 'winter', assets.gunFired)
    expect(builders.createSearchlights).toHaveBeenCalledWith(world.groundTargets, assets.glareTexture)
    expect(builders.createBalloonModels).toHaveBeenCalledWith(world.balloons)
    expect(builders.createGroundBattle).toHaveBeenCalledWith(
      theater, assets.burn, assets.smokeTexture, assets.impact, assets.fired, assets.landed,
      { muzzle: scenery.groundModels!.muzzle, fire: assets.gunFired }, assets.bulletLanded, assets.shelled,
    )
    expect(scenery.battleFogOn).toBe(true)
    expect(BATTLE_FOG.a.w).toBeGreaterThan(0)
    const tint = battleFogTint(scene.fog!.color, theater.fogColor)
    expect(BATTLE_FOG.b).toEqual({ x: tint.r, y: tint.g, z: tint.b, w: 0 })
    scenery.releaseGroundBattle()
    scenery.clearModels()
  })

  it('換場先移出舊物件再各釋放一次，清成空場後沒有殘留；共用貼圖仍存活', () => {
    const { scene, scenery, world, built, assets, foam } = fixture()
    const sharedDisposed = vi.fn()
    for (const t of [assets.glareTexture, assets.smokeTexture, foam]) t.addEventListener('dispose', sharedDisposed)
    scenery.rebuild(world, theater)
    const old = [...built]
    scenery.rebuild(world, undefined)
    for (const r of old) expect(r.dispose).toHaveBeenCalledTimes(1)
    expect(scenery.groundBattle).toBeNull()
    expect(scenery.battleFogOn).toBe(false)
    expect(BATTLE_FOG.a.w).toBe(0)
    expect(scene.children.every(o => !old.some(r => r.object === o))).toBe(true)

    scenery.rebuild(empty(), undefined)
    scenery.releaseGroundBattle()
    scenery.clearModels()
    expect(scene.children).toHaveLength(0)
    for (const r of built) expect(r.dispose).toHaveBeenCalledTimes(1)
    for (const key of ['shipModels', 'shipWakes', 'groundModels', 'searchlights', 'balloonModels', 'groundBattle'] as const) {
      expect(scenery[key]).toBeNull()
    }
    expect(sharedDisposed).not.toHaveBeenCalled()
  })

  it('地面戰效果和模型可依離場流程分開清理，重複清理不重複釋放', () => {
    const { scene, scenery, world, built } = fixture()
    scenery.rebuild(world, theater)
    scenery.releaseGroundBattle()
    scenery.releaseGroundBattle()
    expect(scene.children).toHaveLength(5)
    expect(scenery.battleFogOn).toBe(false)
    expect(built.find(r => r.kind === 'theater')!.dispose).toHaveBeenCalledTimes(1)
    scenery.clearModels()
    scenery.clearModels()
    expect(scene.children).toHaveLength(0)
    for (const r of built) expect(r.dispose).toHaveBeenCalledTimes(1)
  })
})
