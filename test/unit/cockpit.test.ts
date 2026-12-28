import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import { DEG } from '../../src/core/math'
import { PilotHead } from '../../src/camera/pilotHead'
import { needleAngle } from '../../src/render/cockpit/config'
import { COCKPITS } from '../../src/render/cockpit/planes'
import { DIALS, dialMask } from '../../src/render/cockpit/dials'
import { turretMuzzle, turretPivot } from '../../src/weapons/turret'
import { creases, luminous } from '../../src/render/cockpit/pitGeometry'
import { ALL_SPECS } from '../../src/battle/skirmish'
import { SEATED_LOOK, slewLook } from '../../src/input/actions'
import { SEATED_LEAN_LIMIT, SEATED_PITCH_LIMIT, SEATED_YAW_LIMIT, seatAngles } from '../../src/input/aim'
import { readCockpitFov, readHeadTilt, saveCockpitFov, saveHeadTilt } from '../../src/input/cockpitPreferences'
import { createInputState } from '../../src/input/InputState'

const forward = (q: Quaternion): Vector3 => new Vector3(0, 0, -1).applyQuaternion(q)
const right = (q: Quaternion): Vector3 => new Vector3(1, 0, 0).applyQuaternion(q)

describe('座艙裡的頭', () => {
  it('朝瞄準點看：前方、機尾、機腹下、頭頂都一樣', () => {
    for (const a of [[-0.5, 0.2, -1], [-0.1, -5, 1], [0, 9, -0.9], [0.1, 0, 1]]) {
      const out = new Quaternion(), base = new Quaternion(), aim = new Vector3(a[0], a[1], a[2]).normalize()
      new PilotHead().update(new Quaternion(), aim, null, 1, 0, out, base)
      expect(forward(out).distanceTo(aim)).toBeLessThan(1e-6)
    }
  })

  it('瞄準點繞一整圈（機尾、頭頂到機腹）：視線一路跟著，不會甩到另一側', () => {
    for (const axis of [new Vector3(0, 1, 0), new Vector3(1, 0, 0), new Vector3(1, 1, 0).normalize()]) {
      const head = new PilotHead(), out = new Quaternion(), base = new Quaternion()
      const aim = new Vector3(0.02, 0.02, -1).normalize(), body = new Quaternion()
      head.update(body, aim, null, 1, 0, out, base)
      const last = out.clone()
      for (let i = 0; i < 240; i++) {
        aim.applyAxisAngle(axis, 1.5 * DEG)
        head.update(body, aim, null, 1, 1 / 60, out, base)
        expect(forward(out).angleTo(aim) / DEG).toBeLessThan(0.5)
        // 瞄準點每幀走 1.5 度，加上轉正
        expect(out.angleTo(last) / DEG).toBeLessThan(3.5)
        last.copy(out)
      }
    }
  })

  it('傾斜 0：機身側傾時畫面的左右軸仍是水平的；1：跟著機身', () => {
    const body = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 50 * DEG)
    const aim = new Vector3(0.3, 0.1, -1).normalize(), out = new Quaternion(), base = new Quaternion()
    new PilotHead().update(body, aim, null, 0, 0, out, base)
    expect(right(out).y).toBeCloseTo(0, 5)
    new PilotHead().update(body, aim, null, 1, 0, out, base)
    expect(Math.abs(right(out).y)).toBeGreaterThan(0.5)
  })

  it('傾斜 0：飛機每秒滾 200 度時地平線仍是平的', () => {
    const head = new PilotHead(), body = new Quaternion(), out = new Quaternion(), base = new Quaternion()
    const aim = new Vector3(0, 0.1, -1).normalize(), axis = new Vector3(0, 0, 1)
    head.update(body, aim, null, 0, 0, out, base)
    for (let i = 1; i <= 90; i++) {
      body.setFromAxisAngle(axis, i / 60 * 200 * DEG)
      head.update(body, aim, null, 0, 1 / 60, out, base)
      expect(Math.abs(right(out).y)).toBeLessThan(0.02)
    }
  })

  it('瞄準點在頭頂附近、飛機滾轉：畫面在座艙裡不會突然自轉；視線回到前方後轉正', () => {
    const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
    const aim = new Vector3(0.1, 1, -0.15).normalize(), roll = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 2 * DEG)
    const seat = (): Quaternion => body.clone().invert().multiply(out)
    head.update(body, aim, null, 1, 0, out, base)
    let last = seat(), spin = 0
    // 每秒滾 120 度，滾半秒
    for (let i = 0; i < 30; i++) {
      body.multiply(roll)
      head.update(body, aim, null, 1, 1 / 60, out, base)
      const d = last.invert().multiply(seat())
      spin = Math.max(spin, 2 * Math.atan2(Math.abs(d.z), Math.abs(d.w)) / DEG * 60)
      last = seat()
    }
    expect(spin).toBeLessThan(90)
    for (let i = 0; i < 90; i++) head.update(body, forward(body), null, 1, 1 / 60, out, base)
    expect(Math.abs(right(seat()).y)).toBeLessThan(0.01)
  })

  const look = (right: number, up: number, carried = false) => ({ right, up, carried })

  it('右鍵轉頭只轉畫面，不動滑鼠用的那一份姿態；放開後回到瞄準點', () => {
    const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
    const aim = new Vector3(0, 0, -1)
    head.update(body, aim, null, 1, 0, out, base)
    head.update(body, aim, look(0.8, 0), 1, 1 / 60, out, base)
    expect(forward(base).distanceTo(aim)).toBeLessThan(1e-6)
    expect(forward(out).x).toBeCloseTo(Math.sin(0.8))
    for (let i = 0; i < 120; i++) head.update(body, aim, null, 1, 1 / 60, out, base)
    expect(out.angleTo(base)).toBeLessThan(1e-6)
  })

  it('右鍵一直拖：不會跳，左右、低頭停在極限；低頭也繞不過去，往回拖馬上動', () => {
    const drags = [[1, 0], [-1, 0], [0, -1], [0.8, -0.6], [-0.8, -0.6]] as const
    for (const [x, y] of drags) {
      const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
      const aim = new Vector3(0, 0, -1), at = { yaw: 0, pitch: 0 }
      head.update(body, aim, null, 1, 0, out, base)
      const last = out.clone()
      for (let i = 0; i < 200; i++) {
        head.update(body, aim, look(x * 0.03, y * 0.03), 1, 1 / 60, out, base)
        expect(out.angleTo(last) / DEG).toBeLessThan(6)
        seatAngles(forward(out), body, at)
        expect(Math.abs(at.yaw)).toBeLessThan(SEATED_YAW_LIMIT + 1e-6)
        expect(Math.abs(at.pitch)).toBeLessThan(SEATED_PITCH_LIMIT + 1e-6)
        if (x !== 0) expect(at.yaw * -x).toBeGreaterThanOrEqual(-1e-6)
        last.copy(out)
      }
      if (y === 0) expect(Math.abs(at.yaw)).toBeCloseTo(SEATED_YAW_LIMIT, 4)
      if (x === 0) expect(Math.abs(at.pitch)).toBeCloseTo(SEATED_PITCH_LIMIT, 4)
      head.update(body, aim, look(-x * 0.03, -y * 0.03), 1, 1 / 60, out, base)
      expect(forward(out).angleTo(forward(last)) / DEG).toBeGreaterThan(0.5)
    }
  })

  it('一直抬頭：越過頭頂看到上下顛倒的機尾，停在極限；放開後從頭頂原路回來', () => {
    const up = (q: Quaternion) => new Vector3(0, 1, 0).applyQuaternion(q)
    // 一般拖、歪一點拖、一格就甩過頭頂
    for (const [x, y, n] of [[0, 0.03, 200], [0.003, 0.03, 200], [0, 1, 6]] as const) {
      const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
      const aim = new Vector3(0, 0, -1)
      head.update(body, aim, null, 1, 0, out, base)
      const last = out.clone()
      for (let i = 0; i < n; i++) {
        head.update(body, aim, look(x, y), 1, 1 / 60, out, base)
        expect(out.angleTo(last)).toBeLessThan(Math.hypot(x, y) * 1.5)
        last.copy(out)
      }
      expect(forward(out).z).toBeGreaterThan(0.4)
      expect(up(out).y).toBeLessThan(-0.5)
      if (x === 0) expect(Math.asin(forward(out).y)).toBeCloseTo(Math.PI - SEATED_LEAN_LIMIT, 2)
      let highest = 0
      for (let i = 0; i < 90; i++) {
        head.update(body, aim, null, 1, 1 / 60, out, base)
        highest = Math.max(highest, forward(out).y)
      }
      expect(highest).toBeGreaterThan(0.9)
      expect(out.angleTo(base) / DEG).toBeLessThan(1)
    }
  })

  it('傾斜 0 與一半：右鍵可以轉一整圈，飛機滾轉也不會被推；抬頭停在 80 度', () => {
    for (const tilt of [0, 0.5]) {
      const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
      const aim = new Vector3(0, 0, -1), roll = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 2 * DEG)
      head.update(body, aim, null, tilt, 0, out, base)
      let turned = 0, last = forward(out)
      for (let i = 0; i < 240; i++) {
        head.update(tilt === 0 ? body.multiply(roll) : body, aim, look(1.5 * DEG, 0), tilt, 1 / 60, out, base)
        turned += forward(out).angleTo(last) / DEG
        last = forward(out)
        expect(Math.abs(last.y)).toBeLessThan(1e-3)
      }
      expect(turned).toBeCloseTo(360, 0)
      const still = forward(out)
      for (let i = 0; i < 60; i++) head.update(body.multiply(roll), aim, look(0, 0), tilt, 1 / 60, out, base)
      expect(forward(out).distanceTo(still)).toBeLessThan(1e-4)
      if (tilt !== 0) continue
      for (let i = 0; i < 200; i++) head.update(body, aim, look(0, 1.5 * DEG), tilt, 1 / 60, out, base)
      expect(Math.asin(forward(out).y) / DEG).toBeCloseTo(80, 1)
    }
  })

  it('飛機邊滾邊拉時放開右鍵：一秒內回到瞄準點', () => {
    const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
    const aim = new Vector3(0.3, 0.3, -1).normalize()
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 2 * DEG)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4 * DEG))
    head.update(body, aim, null, 1, 0, out, base)
    for (let i = 0; i < 60; i++) head.update(body.multiply(turn), aim, look(0.02, 0), 1, 1 / 60, out, base)
    for (let i = 0; i < 60; i++) head.update(body.multiply(turn), aim, null, 1, 1 / 60, out, base)
    expect(forward(out).angleTo(forward(base)) / DEG).toBeLessThan(1)
  })

  it('右鍵轉頭時飛機滾轉：滑鼠瞄準時視線固定在世界裡，搖桿時跟著座艙', () => {
    for (const carried of [false, true]) {
      const head = new PilotHead(), out = new Quaternion(), base = new Quaternion(), body = new Quaternion()
      head.update(body, forward(body), null, 1, 0, out, base)
      head.update(body, forward(body), look(0.6, 0.5, carried), 1, 1 / 60, out, base)
      const world = forward(out), roll = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 2 * DEG)
      for (let i = 0; i < 30; i++) {
        body.multiply(roll)
        head.update(body, forward(body), look(0, 0, carried), 1, 1 / 60, out, base)
      }
      const want = carried ? world.clone().applyQuaternion(body) : world
      expect(forward(out).distanceTo(want)).toBeLessThan(1e-4)
    }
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

  it('座艙裡轉頭比機外慢，只累積位移', () => {
    const outside = createInputState(), seated = createInputState()
    seated.seated = true
    slewLook(outside, 0.1, 0.1)
    slewLook(seated, 0.1, 0.1)
    expect(seated.seatLookRight).toBeCloseTo(-outside.lookYaw * SEATED_LOOK, 12)
    expect(seated.seatLookUp).toBeCloseTo(outside.lookPitch * SEATED_LOOK, 12)
    expect([seated.lookYaw, seated.lookPitch]).toEqual([0, 0])
    expect(SEATED_LOOK).toBeLessThan(1)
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
