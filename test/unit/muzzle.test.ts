import { describe, it, expect } from 'vitest'
import {
  CustomBlending, InstancedMesh, Matrix4, OneFactor, OneMinusSrcAlphaFactor, Quaternion, ShaderLib, Vector3,
} from 'three'
import { createMuzzles } from '../../src/render/muzzle'
import { MUZZLE_LENGTH, createFlareSeeds, createMuzzleMaterial } from '../../src/render/muzzleFlare'
import { World, FLASH_SECONDS, type Combatant } from '../../src/world/World'
import { Aircraft } from '../../src/aircraft/Aircraft'
import { P51D } from '../../src/specs/p51d'
import { mountDirection } from '../../src/weapons/types'
import type { Command, Controller } from '../../src/control/Controller'

class Idle implements Controller {
  update(_a: Aircraft, _dt: number, out: Command): void {
    out.aimWorld.set(0, 0, -1)
    out.throttle = 0.7
    out.firing = false
  }
}

/** 造一架在原點、機首朝 −Z 的 P-51D。 */
function oneAircraft(): { w: World; c: Combatant } {
  const w = new World()
  const a = new Aircraft(P51D, 4000, 200)
  a.state.position.set(0, 4000, 0)
  a.prevPosition.copy(a.state.position)
  const c = w.add(a, new Idle(), 'blue', a.state.position.clone(), 4000, 200)
  return { w, c }
}

/** 第 i 把槍的火光位置，機體座標：從槍口沿射向退回 `flashBack` */
function flashAt(i: number): Vector3 {
  const m = P51D.battery.mounts[i]!
  return m.position.clone().addScaledVector(mountDirection(P51D.battery, i, new Vector3()), -(m.flashBack ?? 0))
}

/** 讀出第 i 個實例的位置／旋轉／縮放。 */
function instance(mesh: InstancedMesh, i: number) {
  const m = new Matrix4()
  mesh.getMatrixAt(i, m)
  const position = new Vector3()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  m.decompose(position, quaternion, scale)
  return { position, quaternion, scale }
}

describe('槍焰的材質', () => {
  it('蓋在畫面上而不是加上去：顏色先乘透明度，排在推亮之後', () => {
    const m = createMuzzleMaterial()
    const shader = { uniforms: {}, vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader }
    m.onBeforeCompile(shader as never, undefined as never)
    expect(m.blending).toBe(CustomBlending)
    expect([m.blendSrc, m.blendDst]).toEqual([OneFactor, OneMinusSrcAlphaFactor])
    const fs = shader.fragmentShader
    expect(fs.indexOf('gl_FragColor.rgb *= gl_FragColor.a')).toBeGreaterThan(fs.indexOf('uGlowMuzzle - 1.0'))
    m.dispose()
  })

  it('火焰的片段都接進了內建著色器', () => {
    const m = createMuzzleMaterial()
    const shader = { uniforms: {}, vertexShader: ShaderLib.basic.vertexShader, fragmentShader: ShaderLib.basic.fragmentShader }
    m.onBeforeCompile(shader as never, undefined as never)
    // 取代字串對不上時不會報錯，只會畫出兩塊白色方片
    expect(shader.vertexShader).toContain('attribute vec3 flare')
    expect(shader.vertexShader).toContain('vFlareLevel =')
    expect(shader.vertexShader).not.toContain('#include <project_vertex>')
    expect(shader.fragmentShader).toContain('uniform sampler2D uFlareHeat')
    expect(shader.fragmentShader).toContain('texture2D( uFlareHeat')
    m.dispose()
  })
})

describe('每一發的編號', () => {
  it('同一發的幾幀不換，再擊發才換；亮度相同也算新的一發', () => {
    const seedOf = createFlareSeeds(2)
    const first = seedOf(0, 1)
    expect(seedOf(0, 0.6)).toBe(first)
    expect(seedOf(0, 0.2)).toBe(first)
    const second = seedOf(0, 1)
    expect(second).not.toBe(first)
    expect(seedOf(0, 1)).not.toBe(second)
  })

  it('兩把槍同時擊發，形狀不同', () => {
    const seedOf = createFlareSeeds(2)
    expect(seedOf(0, 1)).not.toBe(seedOf(1, 1))
  })
})

describe('createMuzzles', () => {
  it('整池只有一個 InstancedMesh —— 1 個 draw call', () => {
    const m = createMuzzles(4)
    expect(m.object).toBeInstanceOf(InstancedMesh)
    let objects = 0
    m.object.traverse(() => objects++)
    expect(objects).toBe(1)
    m.dispose()
  })

  it('容量是「架數 × MAX_MOUNTS」，建立時就配足', () => {
    const m = createMuzzles(4)
    // 【看緩衝而不是 count】`count` 是「這一幀畫幾個」，沒人開火時是 0
    expect(m.object.instanceMatrix.count).toBe(4 * 8)
    m.dispose()
  })

  it('建立時全部收成 0，第一幀不會在原點出現一叢', () => {
    const m = createMuzzles(2)
    for (let i = 0; i < m.object.instanceMatrix.count; i++) {
      expect(instance(m.object, i).scale.x).toBe(0)
    }
    m.dispose()
  })
})

describe('槍焰的位置與朝向', () => {
  it('計時器為 0 時縮成 0 —— 畫不出東西，不必另外剔除', () => {
    const { w, c } = oneAircraft()
    const m = createMuzzles(1)
    const pos = [new Vector3(0, 4000, 0)]
    const quat = [new Quaternion()]
    m.update(w.combatants, pos, quat)
    for (let i = 0; i < c.muzzleFlash.length; i++) {
      expect(instance(m.object, i).scale.x).toBe(0)
    }
    m.dispose()
  })

  it('擊發後亮起，位置在槍口往後退到機翼表面的地方，不是機體原點', () => {
    const { w, c } = oneAircraft()
    c.muzzleFlash[0] = FLASH_SECONDS
    const m = createMuzzles(1)
    const pos = [new Vector3(0, 4000, 0)]
    const quat = [new Quaternion()]
    m.update(w.combatants, pos, quat)

    const mount = flashAt(0)
    const inst = instance(m.object, 0)
    expect(P51D.battery.mounts[0]!.flashBack).toBeGreaterThan(0)
    expect(mount.z).toBeGreaterThan(P51D.battery.mounts[0]!.position.z)
    expect(inst.scale.x).toBeGreaterThan(0)
    expect(inst.position.x).toBeCloseTo(mount.x, 4)
    expect(inst.position.y).toBeCloseTo(4000 + mount.y, 3)
    expect(inst.position.z).toBeCloseTo(mount.z, 4)
    m.dispose()
  })

  it('位置用的是傳進來的內插姿態，不是 Aircraft 的物理姿態', () => {
    // 【這是槍焰走計時器的全部理由】渲染層畫的是內插後的位置；用物理
    // 位置的話槍焰會相對機身抖動一個子步的位移（200 m/s 下 0.83 m）。
    const { w, c } = oneAircraft()
    c.muzzleFlash[0] = FLASH_SECONDS
    const m = createMuzzles(1)
    const pos = [new Vector3(1000, 500, -2000)]
    const quat = [new Quaternion()]
    m.update(w.combatants, pos, quat)

    const mount = flashAt(0)
    const inst = instance(m.object, 0)
    expect(inst.position.x).toBeCloseTo(1000 + mount.x, 4)
    expect(inst.position.y).toBeCloseTo(500 + mount.y, 4)
    expect(inst.position.z).toBeCloseTo(-2000 + mount.z, 4)
    m.dispose()
  })

  it('姿態旋轉時槍口跟著轉', () => {
    const { w, c } = oneAircraft()
    c.muzzleFlash[0] = FLASH_SECONDS
    const m = createMuzzles(1)
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)
    m.update(w.combatants, [new Vector3()], [q])

    const mount = flashAt(0)
    const inst = instance(m.object, 0)
    // 繞 Y 轉 180°：x 與 z 都反號
    expect(inst.position.x).toBeCloseTo(-mount.x, 4)
    expect(inst.position.z).toBeCloseTo(-mount.z, 4)
    m.dispose()
  })

  it('亮度隨計時器遞減 —— 不是開關', () => {
    const { w, c } = oneAircraft()
    const m = createMuzzles(1)
    const pos = [new Vector3()]
    const quat = [new Quaternion()]

    c.muzzleFlash[0] = FLASH_SECONDS
    m.update(w.combatants, pos, quat)
    const full = instance(m.object, 0).scale.x

    c.muzzleFlash[0] = FLASH_SECONDS * 0.25
    m.update(w.combatants, pos, quat)
    const dim = instance(m.object, 0).scale.x

    expect(dim).toBeGreaterThan(0)
    expect(dim).toBeLessThan(full)
    m.dispose()
  })

  it('退場的飛機不畫槍焰', () => {
    const { w, c } = oneAircraft()
    c.muzzleFlash[0] = FLASH_SECONDS
    c.alive = false
    const m = createMuzzles(1)
    m.update(w.combatants, [new Vector3()], [new Quaternion()])
    expect(instance(m.object, 0).scale.x).toBe(0)
    m.dispose()
  })

  it('架數少於容量時，多出來的實例維持 0', () => {
    const { w } = oneAircraft()
    const m = createMuzzles(4)
    m.update(w.combatants, [new Vector3()], [new Quaternion()])
    for (let i = 8; i < m.object.instanceMatrix.count; i++) {
      expect(instance(m.object, i).scale.x).toBe(0)
    }
    m.dispose()
  })

  it('幾何是一片火舌加一片火球，火舌從槍口沿 +Z 伸出', () => {
    const m = createMuzzles(1)
    const pos = m.object.geometry.getAttribute('position')
    const flare = m.object.geometry.getAttribute('flare')
    let tongue = 0, ball = 0, near = Infinity, far = -Infinity
    for (let i = 0; i < pos.count; i++) {
      if (flare.getZ(i) > 0.5) { ball++; continue }
      tongue++
      near = Math.min(near, pos.getZ(i))
      far = Math.max(far, pos.getZ(i))
    }
    expect([tongue, ball]).toEqual([4, 4])
    // 根部退進槍管一點點，中間才不會露出一條縫
    expect(near).toBeLessThanOrEqual(0)
    expect(near).toBeGreaterThan(-0.15)
    expect(far).toBeCloseTo(MUZZLE_LENGTH, 5)
    m.dispose()
  })
})
