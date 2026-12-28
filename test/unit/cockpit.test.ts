import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import { DEG } from '../../src/core/math'
import { HEAD_DOWN, HEAD_UP, HEAD_YAW, PilotHead } from '../../src/camera/pilotHead'
import { needleAngle } from '../../src/render/cockpit/config'
import { COCKPITS } from '../../src/render/cockpit/planes'
import { DIALS, dialMask } from '../../src/render/cockpit/dials'
import { turretMuzzle, turretPivot } from '../../src/weapons/turret'
import { creases, luminous } from '../../src/render/cockpit/pitGeometry'
import { ALL_SPECS } from '../../src/battle/skirmish'
import { SEATED_LOOK, slewLook } from '../../src/input/actions'
import { readCockpitFov, readHeadTilt, saveCockpitFov, saveHeadTilt } from '../../src/input/cockpitPreferences'
import { createInputState } from '../../src/input/InputState'

const forward = (q: Quaternion): Vector3 => new Vector3(0, 0, -1).applyQuaternion(q)
const right = (q: Quaternion): Vector3 => new Vector3(1, 0, 0).applyQuaternion(q)

describe('座艙裡的頭', () => {
  it('朝瞄準點看；超出脖子轉得到的範圍就停在極限', () => {
    const head = new PilotHead(), out = new Quaternion(), base = new Quaternion()
    const aim = new Vector3(-0.5, 0.2, -1).normalize()
    head.update(new Quaternion(), aim, 0, 0, 1, 0, out, base)
    expect(forward(out).distanceTo(aim)).toBeLessThan(1e-6)
    head.update(new Quaternion(), new Vector3(-0.1, -5, 1).normalize(), 0, 0, 1, 0, out, base)
    expect(head.yaw).toBeCloseTo(HEAD_YAW)
    expect(head.pitch).toBeCloseTo(HEAD_DOWN)
    head.update(new Quaternion(), new Vector3(0, 9, -0.9).normalize(), 0, 0, 1, 0, out, base)
    expect(head.pitch).toBeCloseTo(HEAD_UP)
  })

  it('傾斜 0：機身側傾時畫面的左右軸仍是水平的；1：跟著機身', () => {
    const body = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 50 * DEG)
    const aim = new Vector3(0.3, 0.1, -1).normalize(), out = new Quaternion(), base = new Quaternion()
    new PilotHead().update(body, aim, 0, 0, 0, 0, out, base)
    expect(right(out).y).toBeCloseTo(0, 5)
    new PilotHead().update(body, aim, 0, 0, 1, 0, out, base)
    expect(Math.abs(right(out).y)).toBeGreaterThan(0.5)
  })

  it('傾斜 0：飛機每秒滾 200 度時地平線仍是平的', () => {
    const head = new PilotHead(), body = new Quaternion(), out = new Quaternion(), base = new Quaternion()
    const aim = new Vector3(0, 0.1, -1).normalize(), axis = new Vector3(0, 0, 1)
    head.update(body, aim, 0, 0, 0, 0, out, base)
    for (let i = 1; i <= 90; i++) {
      body.setFromAxisAngle(axis, i / 60 * 200 * DEG)
      head.update(body, aim, 0, 0, 0, 1 / 60, out, base)
      expect(Math.abs(right(out).y)).toBeLessThan(0.02)
    }
  })

  it('右鍵轉頭只轉畫面，不動滑鼠用的那一份姿態', () => {
    const head = new PilotHead(), out = new Quaternion(), base = new Quaternion()
    const aim = new Vector3(0, 0, -1)
    head.update(new Quaternion(), aim, 0.8, 0, 1, 0, out, base)
    expect(forward(base).distanceTo(aim)).toBeLessThan(1e-6)
    expect(forward(out).x).toBeCloseTo(-Math.sin(0.8))
  })

  it('視野與傾斜的設定：存了讀得回來；壞值、空字串、超出範圍當成沒設定', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) },
    })
    expect([readCockpitFov(), readHeadTilt()]).toEqual([75, 1])
    saveCockpitFov(60); saveHeadTilt(0)
    expect([readCockpitFov(), readHeadTilt()]).toEqual([60, 0])
    for (const bad of ['', 'abc', '20', '200']) {
      for (const k of store.keys()) store.set(k, bad)
      expect([readCockpitFov(), readHeadTilt()], bad).toEqual([75, 1])
    }
    vi.unstubAllGlobals()
  })

  it('座艙裡轉頭比機外慢', () => {
    const outside = createInputState(), seated = createInputState()
    seated.head = { pitch: 0, viewRoll: 0 }
    slewLook(outside, 0.1, 0.1)
    slewLook(seated, 0.1, 0.1)
    expect(seated.lookYaw).toBeCloseTo(outside.lookYaw * SEATED_LOOK, 12)
    expect(seated.lookPitch).toBeCloseTo(outside.lookPitch * SEATED_LOOK, 12)
    expect(SEATED_LOOK).toBeLessThan(1)
  })

  it('畫面轉了 90 度時，往右拖換成上下轉頭', () => {
    const s = createInputState()
    s.head = { pitch: 0, viewRoll: Math.PI / 2 }
    slewLook(s, 100, 0)
    expect(Math.abs(s.lookYaw)).toBeLessThan(1e-9)
    expect(Math.abs(s.lookPitch)).toBeGreaterThan(0.01)
  })
})

describe('座艙裡的活動機槍', () => {
  it('旋轉點就是模型的槍座，槍口就在模型的管口', () => {
    const glb = readFileSync('models-src/mg15.glb')
    const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12))) as {
      nodes: { name: string; mesh: number; translation: number[] }[]
      meshes: { primitives: { attributes: { POSITION: number } }[] }[]
      accessors: { min: number[] }[]
    }
    const gun = json.nodes.find((n) => n.name === 'MG15')!
    const front = Math.min(...json.meshes[gun.mesh]!.primitives.map((p) => json.accessors[p.attributes.POSITION]!.min[2]!))
    const armed = ALL_SPECS.filter((s) => COCKPITS[s.id]?.gun !== undefined)
    expect(armed.map((s) => s.id).sort()).toEqual(['he111', 'ju87'])
    for (const spec of armed) {
      const t = spec.turrets.find((x) => x.id === COCKPITS[spec.id]!.gun)!
      const mount = new Vector3(...json.nodes.find((n) => n.name === `Mount_${spec.id}`)!.translation)
      const pivot = turretPivot(t, new Vector3())
      expect(pivot.distanceTo(mount), spec.id).toBeLessThan(1e-4)
      const aim = new Vector3(0.3, 0.2, t.axis.z).normalize()
      expect(turretMuzzle(t, aim, new Vector3()).distanceTo(pivot), spec.id).toBeCloseTo(-front, 4)
    }
  })
})

describe('座艙儀表', () => {
  it('夜光：薄片記號發光，同一份材質裡實心的把手不發光', () => {
    const box = (x: number, thick: number): number[] => {
      const g = new BoxGeometry(0.03, 0.03, thick).toNonIndexed().translate(x, 0, 0)
      return [...g.getAttribute('position').array]
    }
    const lit = luminous([...box(0, 0.001), ...box(0.1, 0.03)])
    expect(lit).toEqual([...Array(12).fill(true), ...Array(12).fill(false)])
  })

  it('每台座艙都有錶盤；遮罩圈裡亮、圈外暗', () => {
    expect(Object.keys(DIALS).sort()).toEqual(Object.keys(COCKPITS).sort())
    const { data } = dialMask([[1024, 512, 100]]).image as { data: Uint8Array }
    expect([data[128 * 512 + 256], data[128 * 512 + 300]]).toEqual([255, 0])
  })

  it('對照表中間線性、兩端停住；轉圈的取餘數', () => {
    const n = { src: 'ias_kt', table: [[0, 0], [100, 90], [200, 270]] } as const
    expect([-5, 50, 150, 900].map((v) => needleAngle(n, v))).toEqual([0, 45, 180, 270])
    expect(needleAngle({ src: 'alt_ft', per: 1000 }, 3250)).toBeCloseTo(90)
  })
})

describe('座艙的檔案', () => {
  /** GLB 裡的節點名 */
  function nodes(path: string): string[] {
    const b = readFileSync(path)
    const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: { name: string }[] }
    return json.nodes.map((n) => n.name)
  }
  for (const [id, cfg] of Object.entries(COCKPITS)) {
    it(`${id}：登記的機種存在，模型、貼圖與每一根指針都在`, () => {
      expect(ALL_SPECS.some((s) => s.id === id)).toBe(true)
      expect(existsSync(`public/textures/cockpit/${id}.png`)).toBe(true)
      expect(existsSync(`public/textures/cockpit/${id}_horizon.png`)).toBe(true)
      const names = nodes(`models-src/${id}_cockpit.glb`)
      for (const n of [...Object.keys(cfg.needles), 'Bank_Ball']) expect(names, n).toContain(n)
      for (const n of Object.values(cfg.needles)) {
        if (!('table' in n)) continue
        for (let i = 1; i < n.table.length; i++) expect(n.table[i]![0]).toBeGreaterThan(n.table[i - 1]![0])
      }
    })
  }
})

describe('掉漆的稜邊', () => {
  it('外凸的直角算，內凹的與同一平面的不算', () => {
    // 兩片共用 (0,0,0)–(0,1,0) 這條邊；第二片往下折是外凸，往上折是內凹
    const fold = (z: number): number[] => [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, z === 0 ? -1 : 0, 0, z]
    expect(creases(fold(-1))[1]).toBe(1)
    expect(creases(fold(1))[1]).toBe(0)
    expect(creases(fold(0))[1]).toBe(0)
  })
})
