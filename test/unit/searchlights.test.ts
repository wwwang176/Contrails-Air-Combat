import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { Mesh, ShaderMaterial, Sprite, SpriteMaterial, Texture, Vector3 } from 'three'
import {
  aimAngles, BEAM_LENGTH, beamFade, beamRadiusAt, createSearchlights, glareStrength, SEARCHLIGHT_RANGE,
  LAMP_FACE, LAMP_PIVOT_Y, VEIL_OPACITY, type SearchTarget,
} from '../../src/render/searchlights'
import { createGroundTarget } from '../../src/world/groundTargets'
import { groundGeometry, preloadGroundModels } from '../../src/render/geometry/ground'
import { SKIN } from '../../src/render/geometry/ground/skin'
import { GUN_TURRET_KEY, type GunTurretParts } from '../../src/render/geometry/ground/turret'
import { createGroundModels, GROUND_TURRET_NAME } from '../../src/render/groundTargets'
import { GROUND_FLAK_SPEC } from '../../src/world/shipGuns'

/** 鏡頭放在遠離任何光束的地方，只有眩光的測試會挪它 */
const CAM = new Vector3(20000, 5000, 20000)

function plane(team: 'blue' | 'red', x: number, y: number, z: number, alive = true): SearchTarget {
  return { team, alive, aircraft: { state: { position: new Vector3(x, y, z) } } }
}

/** 光束此刻指向的單位向量（網格的 +Y 轉到世界） */
function beamDir(m: Mesh): Vector3 {
  return new Vector3(0, 1, 0).applyQuaternion(m.quaternion)
}

describe('aimAngles', () => {
  it('正北（−Z）是方位 0、正上是仰角 90°', () => {
    const a = { yaw: 0, pitch: 0 }
    aimAngles(0, 0, 0, 0, 0, -100, a)
    expect(a.yaw).toBeCloseTo(0, 9)
    expect(a.pitch).toBeCloseTo(0, 9)
    aimAngles(0, 0, 0, 0, 100, 0, a)
    expect(a.pitch).toBeCloseTo(Math.PI / 2, 9)
  })
})

describe('探照燈', () => {
  it('偵測距離比重砲的射程遠', () => {
    expect(SEARCHLIGHT_RANGE).toBeGreaterThan(GROUND_FLAK_SPEC.muzzleVelocity * GROUND_FLAK_SPEC.maxFuse)
  })

  it('沒有敵機在距離內就不亮；進來了才亮，而且追著它', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    s.update(0, [plane('blue', 0, 1500, -7000 + SEARCHLIGHT_RANGE + 500)], CAM)
    expect(m.visible).toBe(false)
    // 一架在 3 km 外、1,500 m 高，紅方的飛機不算
    const list = [plane('red', 100, 1500, -6000), plane('blue', 0, 1500, -4000)]
    for (let t = 0; t < 10; t += 1 / 60) s.update(t, list, CAM)
    expect(m.visible).toBe(true)
    const dir = beamDir(m)
    const want = new Vector3(0, 1500 - 2, 3000).normalize()
    expect(dir.dot(want)).toBeGreaterThan(0.999)
  })

  it('轉動有速率上限：第一幀還沒轉到位', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    const list = [plane('blue', 3000, 500, -7000)]
    s.update(0, list, CAM)
    s.update(1 / 60, list, CAM)
    const want = new Vector3(3000, 500 - 2, 0).normalize()
    expect(beamDir(m).dot(want)).toBeLessThan(0.99)
  })

  it('轉向走最短弧線：從天頂掃向低仰角的目標，中途一直在天頂與目標的大圓面上', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    // 目標在正 +X 方向：大圓面是 XY 平面，方向的 z 分量全程要是 0。
    // 分軸轉的話會先朝 −Z 倒下來再繞過去，中途 z 明顯不是 0
    const list = [plane('blue', 3000, 500, -7000)]
    s.update(0, list, CAM)
    let maxZ = 0
    for (let t = 1 / 60; t < 3; t += 1 / 60) {
      s.update(t, list, CAM)
      maxZ = Math.max(maxZ, Math.abs(beamDir(m).z))
    }
    expect(maxZ).toBeLessThan(0.01)
    const want = new Vector3(3000, 500 - 2, 0).normalize()
    expect(beamDir(m).dot(want)).toBeGreaterThan(0.999)
  })

  it('只對探照燈建光束；座被炸掉就不亮', () => {
    const targets = [
      createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0),
      createGroundTarget(1, 'truck', 'red', 50, -7000, 0),
      createGroundTarget(2, 'searchlight', 'red', 100, -7000, 0),
    ]
    const s = createSearchlights(targets, new Texture())
    const beams: Mesh[] = []
    s.object.traverse((o) => { if (o.name === 'beam') beams.push(o as Mesh) })
    expect(beams).toHaveLength(2)
    const list = [plane('blue', 0, 1500, -5000)]
    s.update(0, list, CAM)
    expect(beams.every((b) => b.visible)).toBe(true)
    targets[0]!.alive = false
    s.update(1, list, CAM)
    expect(beams[0]!.visible).toBe(false)
    expect(beams[1]!.visible).toBe(true)
  })

  it('光束沿軸淡出：燈座 1、末端 0，著色器用的是同一條式子', () => {
    expect(beamFade(0)).toBe(1)
    expect(beamFade(BEAM_LENGTH / 2)).toBeCloseTo(0.5, 6)
    expect(beamFade(BEAM_LENGTH)).toBe(0)
    const s = createSearchlights([createGroundTarget(0, 'searchlight', 'red', 0, 0, 0)], new Texture())
    const frag = ((s.object.children[0] as Mesh).material as ShaderMaterial).fragmentShader
    expect(frag).toContain('clamp( 1.0 - a / len, 0.0, 1.0 )')
    expect(((s.object.children[0] as Mesh).material as ShaderMaterial).uniforms['len']!.value).toBe(BEAM_LENGTH)
  })

  it('光束長 BEAM_LENGTH、跟著座走', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 300, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    s.update(0, [plane('blue', 300, 1500, -6000)], CAM)
    m.geometry.computeBoundingBox()
    const bb = m.geometry.boundingBox!
    expect(bb.max.y - bb.min.y).toBeCloseTo(BEAM_LENGTH, 3)
    expect(m.position.x).toBe(300)
    expect(m.position.z).toBe(-7000)
  })

  it('鎖定之後微晃：方向隨時間變，但一直在飛機的一度之內', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    const list = [plane('blue', 0, 1500, -4000)]
    for (let t = 0; t < 10; t += 1 / 60) s.update(t, list, CAM)
    const want = new Vector3(0, 1500 - 2, 3000).normalize()
    let minDot = 1
    const seen = new Set<string>()
    for (let t = 10; t < 20; t += 1 / 60) {
      s.update(t, list, CAM)
      const d = beamDir(m)
      minDot = Math.min(minDot, d.dot(want))
      seen.add(d.x.toFixed(5) + '/' + d.y.toFixed(5))
    }
    expect(minDot).toBeGreaterThan(Math.cos(1 * Math.PI / 180))
    expect(seen.size).toBeGreaterThan(50)
  })
})

describe('探照燈的眩光', () => {
  it('鏡頭在光柱裡才有：軸上全亮、柱壁外是 0、超過光束長度是 0', () => {
    expect(glareStrength(2000, 0)).toBe(1)
    const r = beamRadiusAt(2000)
    expect(r).toBeGreaterThan(1.5)
    expect(r).toBeLessThan(24)
    expect(glareStrength(2000, r * 0.5)).toBeGreaterThan(0.9)
    expect(glareStrength(2000, r)).toBe(0)
    expect(glareStrength(2000, 100)).toBe(0)
    expect(glareStrength(BEAM_LENGTH + 1, 0)).toBe(0)
    expect(glareStrength(-10, 0)).toBe(0)
  })

  it('鏡頭站進光柱時燈座上的十字亮起、大小隨距離放大；站到柱外就熄', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    const sprites: Sprite[] = []
    s.object.traverse((o) => { if ((o as Sprite).isSprite) sprites.push(o as Sprite) })
    expect(sprites).toHaveLength(1)
    const glare = sprites[0]!
    const list = [plane('blue', 0, 1500, -10000)]
    for (let t = 0; t < 10; t += 1 / 60) s.update(t, list, CAM)
    // 沿此刻的光束軸走 2,000 m 就是柱心
    const axis = beamDir(m)
    const onAxis = m.position.clone().addScaledVector(axis, 2000)
    s.update(10.02, list, onAxis)
    expect(glare.visible).toBe(true)
    expect((glare.material as SpriteMaterial).opacity).toBeGreaterThan(0.9)
    expect(glare.scale.x).toBeCloseTo(2000 * 0.08, 1)
    // 離軸 50 m：光柱在那裡只有十公尺寬，熄
    const side = new Vector3(1, 0, 0).cross(axis).normalize()
    const offAxis = onAxis.clone().addScaledVector(side, 50)
    s.update(10.04, list, offAxis)
    expect(glare.visible).toBe(false)
  })

  it('鏡頭在光柱裡整個畫面泛白：白紗的強度跟著 glareStrength，柱外就不畫', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, -7000, 0)
    const s = createSearchlights([base], new Texture())
    const m = s.object.children[0] as Mesh
    const veil = s.object.getObjectByName('veil') as Mesh
    expect(veil).toBeDefined()
    // 【不做視錐剔除】頂點直接落在裁剪空間，包圍盒對 three 沒有意義；
    // 被剔掉的話效果無聲消失
    expect(veil.frustumCulled).toBe(false)
    const list = [plane('blue', 0, 1500, -10000)]
    for (let t = 0; t < 10; t += 1 / 60) s.update(t, list, CAM)
    expect(veil.visible).toBe(false)
    const axis = beamDir(m)
    const onAxis = m.position.clone().addScaledVector(axis, 2000)
    s.update(10.02, list, onAxis)
    expect(veil.visible).toBe(true)
    const u = (veil.material as ShaderMaterial).uniforms['strength']!.value as number
    expect(u).toBeGreaterThan(VEIL_OPACITY * 0.9)
    expect(u).toBeLessThanOrEqual(VEIL_OPACITY)
    const side = new Vector3(1, 0, 0).cross(axis).normalize()
    s.update(10.04, list, onAxis.clone().addScaledVector(side, 50))
    expect(veil.visible).toBe(false)
  })
})

describe('探照燈分攤目標', () => {
  it('第一架進來全部照它；第二架進來就有燈換過去，各照一架，而且不會每幀互換', () => {
    const bases = [
      createGroundTarget(0, 'searchlight', 'red', -500, -7000, 0),
      createGroundTarget(1, 'searchlight', 'red', 500, -7000, 0),
    ]
    const s = createSearchlights(bases, new Texture())
    const beams: Mesh[] = []
    s.object.traverse((o) => { if (o.name === 'beam') beams.push(o as Mesh) })
    const a = plane('blue', 0, 1500, -4000)
    const b = plane('blue', 0, 1500, -7000 + SEARCHLIGHT_RANGE + 2000)
    const list = [a, b]
    for (let t = 0; t < 5; t += 1 / 60) s.update(t, list, CAM)
    // 兩座都追 a：方向都朝 a
    const toA = (m: Mesh) => beamDir(m).dot(new Vector3(0, 1500, -4000).sub(m.position).normalize())
    expect(toA(beams[0]!)).toBeGreaterThan(0.999)
    expect(toA(beams[1]!)).toBeGreaterThan(0.999)
    // b 進到距離內：兩座各照一架
    b.aircraft.state.position.set(0, 1500, -3000)
    for (let t = 5; t < 15; t += 1 / 60) s.update(t, list, CAM)
    const toB = (m: Mesh) => beamDir(m).dot(new Vector3(0, 1500, -3000).sub(m.position).normalize())
    const onA = beams.filter((m) => toA(m) > 0.999).length
    const onB = beams.filter((m) => toB(m) > 0.999).length
    expect(onA).toBe(1)
    expect(onB).toBe(1)
    // 之後六十幀不再互換：方向每一幀都留在自己那一架附近（兩架從燈座看只差
    // 六度，門檻要比那個緊）
    for (let t = 15; t < 16; t += 1 / 60) {
      s.update(t, list, CAM)
      expect(beams.filter((m) => toA(m) > 0.999).length).toBe(1)
      expect(beams.filter((m) => toB(m) > 0.999).length).toBe(1)
    }
  })
})

describe('燈筒跟著光束', () => {
  beforeAll(async () => {
    await preloadGroundModels((url) => {
      const b = readFileSync(`public${url}`)
      return Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
    })
  })

  /** 對不上的話光束會從燈筒旁邊射出來，不會報錯 */
  it('光束的起點就是模型的轉軸與鏡面', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, 0, 0)
    const t = groundGeometry(base.unit).userData[GUN_TURRET_KEY] as GunTurretParts
    expect(t.traversePivot.y + t.elevatePivot.y).toBeCloseTo(LAMP_PIVOT_Y, 3)
    expect(Math.hypot(t.traversePivot.x + t.elevatePivot.x, t.traversePivot.z + t.elevatePivot.z)).toBeLessThan(1e-3)
    const kind = t.elevate.getAttribute('skinKind'), p = t.elevate.getAttribute('position')
    let front = Infinity
    for (let i = 0; i < p.count; i++) if (kind.getX(i) === SKIN.searchGlass) front = Math.min(front, p.getZ(i))
    expect(-front).toBeCloseTo(LAMP_FACE, 2)
  })

  it('燈座轉了方向，燈筒仍指著光束；開燈時鏡面換成發亮的材質，關燈換回來', () => {
    const base = createGroundTarget(0, 'searchlight', 'red', 0, 0, 1.1)
    const list = [base]
    const lights = createSearchlights(list, new Texture())
    const models = createGroundModels(list)
    const planes = [plane('blue', 1500, 900, 1200)]
    for (let t = 0; t < 8; t += 1 / 60) {
      lights.update(t, planes, CAM)
      models.update(list, CAM, 1 / 60, null, lights)
    }
    const trav = models.object.getObjectByName(GROUND_TURRET_NAME)!
    const elev = trav.children[0] as Mesh
    models.object.updateMatrixWorld(true)
    const facing = new Vector3(0, 0, -1).transformDirection(elev.matrixWorld)
    expect(facing.dot(lights.beamDir(0)!)).toBeGreaterThan(0.9999)
    const lit = elev.material
    expect(lights.beamOn(0)).toBe(true)
    planes[0]!.aircraft.state.position.set(1e6, 900, 0)
    lights.update(8.1, planes, CAM)
    models.update(list, CAM, 1 / 60, null, lights)
    expect(lights.beamOn(0)).toBe(false)
    expect(elev.material).not.toBe(lit)
    expect(elev.material).toBe((trav as Mesh).material)
    models.dispose()
    lights.dispose()
  })
})
