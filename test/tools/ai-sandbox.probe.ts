/**
 * AI 行為沙箱：物件照擺位表放好，量 AI 自己怎麼飛。**不進測試組、不進遊戲。**
 *
 * 飛行物理、AI、反應延遲與防墜都用正式的那一套，只有擺位與對手是假的：平海面、
 * 沒有高砲、沒有地形、打不壞的目標。新舊兩份原始碼跑同一支探針，數字才能比。
 *
 * ```
 *   ground  一架對一個打不壞的地面目標：起始高度 × 距離 × 方位
 *   truck   同上，目標沿車頭方向以 6 m/s 移動；兩台前後相距 600 m
 *   circle  追一架固定偏角一直繞圈的靶機
 *   moves   追一架直飛／左右換向／俯衝／減速的靶機
 *   defend  被一架照固定規則追擊的敵機從後方各角度咬上
 *   duel    兩架 AI 單挑
 *   team    四架對四架 AI
 *   slash   從高處俯衝打一架會還手的 AI：看打完是跟著轉還是拉回高處
 *   bitten  敵機開局就在後方指著我，兩邊都是 AI：看多久甩開、掉多少高度、之後誰打誰
 *   around  敵機在側後方直飛離開：看回頭那一下掉多少高度、有沒有翻過去往下拉
 *   twin    兩架一樣好打的靶機並排直飛，看換目標的次數
 * ```
 *
 * 跑法：`npx vite-node test/tools/ai-sandbox.probe.ts <情境> <機種[:對手]> [tune|hold] [種子]`
 * 環境變數 `TUNE="stalemate.STALEMATE.laps=0.8 …"` 暫時改 `src/ai/` 的旋鈕；`FEW=1` 只跑一半擺位；
 * `SIDES="gauges.GAUGES.leave=1,0"` 讓藍、紅兩邊用不同的值對打。
 * `hold` 是另一組擺位，只拿來驗收、不拿來調參數。每一次輸出一行 JSON。
 */
import { Vector3 } from 'three'
import type { Aircraft } from '../../src/aircraft/Aircraft'
import { AiController } from '../../src/ai/AiController'
import { installRecoveryWorkerPortForTest } from '../../src/ai/recoveryWorkerClient'
import { createBattle, stepBattle as stepRaw, type Battle } from '../../src/battle/setup'
import { battleConfigFrom, uniform } from '../../src/battle/skirmish'
import type { Command, Controller } from '../../src/control/Controller'
import { clearImpacts } from '../../src/world/events'
import { createGroundTarget, type GroundTarget } from '../../src/world/groundTargets'
import { clearKills } from '../../src/world/kills'
import { NO_INTERCEPT, solveLead } from '../../src/world/lead'
import type { Combatant } from '../../src/world/World'
import { RecoveryEngineTestPort } from '../helpers/recoveryEngineTestPort'

declare const process: { argv: string[]; env: Record<string, string | undefined> }

const DT = 1 / 240
const DEG = Math.PI / 180
const [scene = 'ground', pair = 'p51d', set = 'tune', seedText = '1'] = process.argv.slice(2)
const seed = Number(seedText)
const [blueId, redId = 'bf109k4'] = pair.split(':') as [string, string?]
installRecoveryWorkerPortForTest(new RecoveryEngineTestPort())

// ── 共用 ────────────────────────────────────────────────

type Any = any // eslint-disable-line

function make(n: number, m: number, altitude: number, s = seed): Battle {
  const setup = uniform(blueId as Any, n, redId as Any, m)
  const b = createBattle(new AiController(), { ...battleConfigFrom(setup), altitude }, s)
  if (process.env['SIDES']) for (const item of process.env['SIDES'].split(' ')) splitSides(b, item)
  return b
}

/** `SIDES` 指名的那個檔案，跑之前載好 */
let sideModule: Any = null

/** 兩邊用不同的旋鈕對打：`檔名.常數.鍵=藍,紅`，同一個檔案的可以用空格隔開寫好幾個。旋鈕是全域的，輪到誰更新就先換成誰的 */
function splitSides(b: Battle, text: string): void {
  const [path, values] = text.split('=') as [string, string], [, name, key] = path.split('.') as [string, string, string]
  const knob = sideModule[name], pair = values.split(',').map(Number)
  if (typeof knob[key] !== 'number' || pair.length !== 2 || pair.some(Number.isNaN)) throw new Error(`沒有這個旋鈕：${path}`)
  const blue = b.world.combatants[0]!.team
  for (const c of b.world.combatants) {
    const ai = c.controller as Any, update = ai.update.bind(ai), mine = pair[c.team === blue ? 0 : 1]
    ai.update = (...a: Any[]) => { knob[key] = mine; update(...a) }
  }
}

/** 擺一架：位置、航向（0 = −Z，正 = 往右）、速度 m/s，機翼水平 */
function place(c: Combatant, x: number, y: number, z: number, heading: number, tas: number): void {
  const s = c.aircraft.state
  s.position.set(x, y, z)
  s.velocity.set(Math.sin(heading) * tas, 0, -Math.cos(heading) * tas)
  s.orientation.setFromAxisAngle(new Vector3(0, 1, 0), -heading)
  c.aircraft.prevPosition.copy(s.position)
  c.aircraft.prevOrientation.copy(s.orientation)
}

function clearEvents(b: Battle): void {
  const w = b.world as Any
  for (const k of ['hitEvents', 'splashEvents', 'bombEvents', 'groundKillEvents']) if (w[k]) clearImpacts(w[k])
  clearKills(b.world.killEvents)
}

const wrap = (x: number): number => Math.atan2(Math.sin(x), Math.cos(x))
const headingOf = (a: Aircraft): number => Math.atan2(a.state.velocity.x, -a.state.velocity.z)
const nose = (a: Aircraft, out: Vector3): Vector3 => out.set(0, 0, -1).applyQuaternion(a.state.orientation)
const q = (a: number[], x: number): number => {
  const s = a.filter(Number.isFinite).sort((m, n) => m - n)
  return s.length === 0 ? NaN : s[Math.min(s.length - 1, Math.floor(x * s.length))]!
}
const r1 = (x: number): number => Math.round(x * 10) / 10
const mean = (a: number[]): number => a.length === 0 ? NaN : a.reduce((s, x) => s + x, 0) / a.length
const V = [new Vector3(), new Vector3(), new Vector3(), new Vector3()] as const

/**
 * 射擊品質。開火頻率隨偏角變（正中 80%、3° 邊緣 20%），只看扳機秒數分不出是機會多
 * 還是瞄得準，所以拆成：機會幾秒、平均偏幾度、扣扳機的比例、打中幾發。
 */
class ShotMeter {
  chance = 0; fired = 0; angle = 0; hits = 0; center = 0
  step(c: Combatant): void {
    const ai = c.controller as Any
    // `World.step` 每一步開頭都歸零，所以這裡讀到的就是這一步的命中
    this.hits += c.hitsDealt
    if (c.command.firing) this.fired += DT
    if (ai.target === null && ai.surface.groundStrafe.phase !== 'approach') return
    const e = ai.aim.error / DEG
    if (!(e < 2.999)) return
    this.chance += DT; this.angle += e * DT
    if (e < 1) this.center += DT
  }
  out(per = 1): object {
    return {
      chance: r1(this.chance / per), angle: Math.round(100 * this.angle / this.chance) / 100, center: r1(this.center / per),
      duty: Math.round(100 * this.fired / this.chance), hits: Math.round(this.hits / per),
    }
  }
}

/** 照固定規則飛的靶機／追擊機 */
function scripted(fly: (self: Aircraft, t: number, out: Command) => void): Controller {
  let t = 0
  return {
    update(self: Aircraft, dt: number, out: Command): void {
      t += dt
      out.throttle = 1; out.brake = 0; out.firing = false; out.bombing = false
      fly(self, t, out)
    },
  } as Controller
}

/** 水平方向偏 `turn`、朝高度 `y0` 修正的瞄準方向 */
function steerTo(self: Aircraft, turn: number, y0: number, out: Command): void {
  const v = V[3].copy(self.state.velocity).setY(0).normalize()
  const p = Math.max(-0.25, Math.min(0.25, (y0 - self.state.position.y) / 300 - self.state.velocity.y / 60))
  const c = Math.cos(turn), s = Math.sin(turn)
  out.aimWorld.set((v.x * c - v.z * s) * Math.cos(p), Math.sin(p), (v.x * s + v.z * c) * Math.cos(p))
}

// ── 回頭掉高度 ───────────────────────────────────────────

/** 一次回頭：機頭離目標 70° 以外起，25° 以內止 */
interface Around { y: number; low: number; nose: number; gap: number; time: number; from: number }
const arounds: { drop: number; nose: number; gap: number; from: number; time: number }[] = []
const turning = new WeakMap<Combatant, Around>()
const ticks = new WeakMap<Battle, number>()

/** 推一步，順便替每一架 AI 記回頭的那一段。防禦中的不算：那是在躲，不是在接近 */
function stepBattle(b: Battle, dt: number): void {
  stepRaw(b, dt)
  const n = (ticks.get(b) ?? 0) + 1
  ticks.set(b, n)
  if (n % 24 !== 0) return
  for (const c of b.world.combatants) {
    if (!(c.controller instanceof AiController)) continue
    const target = (c.controller as Any).target as Aircraft | null
    if (!c.alive || target === null || c.controller.intent === 'defend') { turning.delete(c); continue }
    const p = c.aircraft.state.position, f = nose(c.aircraft, V[1])
    const off = f.angleTo(V[0].copy(target.state.position).sub(p))
    const e = turning.get(c)
    if (e === undefined) {
      if (off > 70 * DEG) turning.set(c, { y: p.y, low: p.y, nose: 0, gap: target.state.position.y - p.y, time: 0, from: Math.asin(f.y) / DEG })
      continue
    }
    e.low = Math.min(e.low, p.y); e.nose = Math.min(e.nose, Math.asin(f.y) / DEG); e.time += 0.1
    if (off < 25 * DEG) arounds.push({ drop: e.y - e.low, nose: e.nose, gap: e.gap, from: e.from, time: e.time })
    if (off < 25 * DEG || e.time > 20) turning.delete(c)
  }
}

/**
 * 只看目標不在下方、而且開始時機頭沒有低過 30° 的：那些掉下去的高度沒有換到東西。
 * 開始時就在俯衝的是打完一輪正要改出，另外記一格。
 */
function aroundOut(): object {
  const level = arounds.filter((x) => x.gap > -150), r = level.filter((x) => x.from > -30), n = Math.max(1, r.length)
  return {
    回頭: r.length, 秒: r1(mean(r.map((x) => x.time))), 俯衝後: r1(100 * (level.length - r.length) / Math.max(1, level.length)), 掉平均: r1(mean(r.map((x) => x.drop))), 掉p90: Math.round(q(r.map((x) => x.drop), 0.9)),
    掉200: r1(100 * r.filter((x) => x.drop > 200).length / n), 栽45: r1(100 * r.filter((x) => x.nose < -45).length / n),
  }
}

// ── 對地 ────────────────────────────────────────────────

function groundScene(moving: boolean): object {
  const alts = set === 'tune' ? [60, 150, 300, 600, 1200] : [90, 220, 450, 900]
  const dists = set === 'tune' ? [1500, 3000, 6000] : [2200, 4500]
  const bearings = set === 'tune' ? [0, 90, 180] : [45, 135]
  const SECS = 100
  const passes: Any[] = [], shots = new ShotMeter()
  let crash = 0, total = 0, fire = 0, minAgl = Infinity, safeT = 0, first0 = 0, firstN = 0, hardT = 0, sinceFire: number[] = []
  let layout = 0
  for (const alt of alts) for (const dist of dists) for (const brg of bearings) {
    if (few && layout++ % 3 !== 0) continue
    const b = make(1, 1, 1000)
    const c = b.world.combatants[0]!, enemy = b.world.combatants[1]!
    enemy.alive = false
    place(c, 0, alt, 0, 0, 150)
    const a = brg * DEG
    const tx = Math.sin(a) * dist, tz = -Math.cos(a) * dist
    const targets: GroundTarget[] = [createGroundTarget(0, moving ? 'truck' : 'parkedP51', 'red', tx, tz, moving ? a + 1 : 0)]
    if (moving) targets.push(createGroundTarget(1, 'truck', 'red', tx + 600, tz, a + 1))
    ;(b.world as Any).groundTargets.length = 0
    ;(b.world as Any).groundTargets.push(...targets)
    for (const t of targets) t.hp = 1e9
    const ai = c.controller as AiController
    ai.groundTargets = targets
    let crashed = false
    b.world.crashPolicy = (x: Combatant) => {
      const hit = x.aircraft.state.position.y <= 0
      if (hit) crashed = true
      return hit
    }
    let cur: Any = null, phase = '', firedAny = false
    let gRef = NaN, gDir = 0
    for (let s = 0; s < SECS * 240 && !crashed; s++) {
      if (moving) for (const t of targets) {
        t.speed = 6
        const f = V[0].set(0, 0, -1).applyQuaternion(t.orientation)
        t.position.addScaledVector(f, 6 * DT)
      }
      stepBattle(b, DT); clearEvents(b)
      shots.step(c)
      for (const t of targets) t.hp = 1e9
      c.hp = c.aircraft.spec.hp
      const A = ai as Any, g = A.surface.groundStrafe, p = c.aircraft.state.position, v = c.aircraft.state.velocity
      total += DT
      minAgl = Math.min(minAgl, p.y)
      const t = g.target as GroundTarget | null
      const range = t === null ? NaN : Math.hypot(t.position.x - p.x, t.position.z - p.z)
      if (g.phase !== phase) {
        if (cur !== null) { cur.dur = s * DT - cur.t0; cur.done = true; passes.push(cur) }
        cur = { ph: g.phase, t0: s * DT, fire: 0, takes: 0, zig: 0, hard: false, last: NaN, steep: 0, r0: range, alt, dist, brg, capT: 0, trTake: NaN }
        phase = g.phase; gRef = NaN; gDir = 0
      }
      const over = A.output.controlOverride as string
      const hard = over === '防墜拉起'
      if (hard && !cur.hard) { cur.takes++; if (cur.takes === 1) cur.trTake = range }
      cur.hard = hard
      if (hard) hardT += DT
      if (over.startsWith('防墜')) { safeT += DT; cur.capT += DT }
      const G = Math.asin(v.y / v.length()) / DEG
      if (range < 1300 && cur.ph === 'approach') {
        if (Number.isNaN(gRef)) { gRef = G; gDir = 0 }
        if (gDir >= 0 && G > gRef) { gRef = G; gDir = gDir || 1 } else if (gDir <= 0 && G < gRef) { gRef = G; gDir = gDir || -1 }
        else if (Math.abs(G - gRef) > 4) { gDir = -gDir || Math.sign(G - gRef); gRef = G; cur.zig++ }
      }
      if (c.command.firing) {
        fire += DT; cur.fire += DT; cur.last = range; cur.steep = Math.min(cur.steep, G)
        if (!firedAny) { firedAny = true; sinceFire.push(s * DT) }
      }
    }
    if (crashed) crash++
    firstN++
    const f = passes.filter((e) => e.alt === alt && e.dist === dist && e.brg === brg && e.ph === 'approach')[0]
    if (f !== undefined && f.fire < 0.1) first0++
  }
  const A = passes.filter((e) => e.ph === 'approach'), E = passes.filter((e) => e.ph === 'egress')
  const n = (f: (e: Any) => boolean): number => A.filter(f).length
  return {
    cases: firstN, crash, minAgl: r1(minAgl), passes: A.length, dry: n((e) => e.fire < 0.1), firstDry: first0,
    rescued: passes.filter((e, i) => e.ph === 'approach' && e.capT + (passes[i + 1]?.capT ?? 0) > 0.15).length,
    taken: n((e) => e.takes >= 1), taken2: n((e) => e.takes >= 2), zig3: n((e) => e.zig >= 3),
    ...shots.out(), fireTotal: r1(fire), firePass: r1(q(A.map((e) => e.fire), 0.5)), firePerMin: r1(fire / total * 60),
    override: r1(safeT / total * 100), hard: r1(hardT / total * 100), firstFireAt: r1(q(sinceFire, 0.5)), neverFired: firstN - sinceFire.length,
    steep: r1(q(A.filter((e) => e.fire > 0).map((e) => e.steep), 0.5)), lastFireRange: Math.round(q(A.map((e) => e.last), 0.5)),
    approachSec: r1(q(A.map((e) => e.dur), 0.5)), egressSec: r1(q(E.map((e) => e.dur), 0.5)), egressN: E.length,
    egressShort: E.filter((e) => e.dur < 2).length,
  }
}

// ── 空戰：追靶機 ─────────────────────────────────────────

/** 每 0.1 s 記一次的繞圈統計 */
class CircleMeter {
  ha: number; hb: number
  /** 沒有中斷的同向繞圈，度 */ run = 0
  /** 同上，但高度拉開 150 m 或距離拉開 1,200 m 就重算：看起來像不像同一個圈 */ stuck = 0
  best = 0; bestStuck = 0; time = 0; near = 0
  private gap = 0; private gapS = 0; private y0 = 0
  constructor(readonly a: Aircraft, readonly b: Aircraft) { this.ha = headingOf(a); this.hb = headingOf(b); this.y0 = a.state.position.y - b.state.position.y }
  sample(): void {
    const ha = headingOf(this.a), hb = headingOf(this.b)
    const ra = wrap(ha - this.ha) * 10, rb = wrap(hb - this.hb) * 10
    this.ha = ha; this.hb = hb
    const range = this.a.state.position.distanceTo(this.b.state.position)
    if (range < 3000) this.near += 0.1
    const dy = this.a.state.position.y - this.b.state.position.y
    if (range < 1800 && ra * rb > 0 && Math.abs(ra) > 3 * DEG && Math.abs(rb) > 3 * DEG) {
      this.time += 0.1; this.gap = 0; this.gapS = 0
      this.run += Math.abs(ra) * 0.1 / DEG
      if (range > 1200 || Math.abs(dy - this.y0) > 150) { this.stuck = 0; this.y0 = dy } else this.stuck += Math.abs(ra) * 0.1 / DEG
    } else {
      this.gap += 0.1; this.gapS += 0.1
      if (this.gap > 1.5) this.run = 0
      if (this.gapS > 1.5) { this.stuck = 0; this.y0 = dy }
    }
    this.best = Math.max(this.best, this.run); this.bestStuck = Math.max(this.bestStuck, this.stuck)
  }
}

/** 有沒有搶到射擊位置：600 m 內、在他後方 60° 內、機頭偏差 8° 內 */
function inPosition(a: Aircraft, b: Aircraft): boolean {
  const d = V[0].copy(b.state.position).sub(a.state.position)
  const range = d.length()
  if (range > 600) return false
  d.divideScalar(range)
  return nose(a, V[1]).angleTo(d) < 8 * DEG && nose(b, V[2]).angleTo(d) < 60 * DEG
}

function chase(kind: 'circle' | 'moves'): object {
  const alts = set === 'tune' ? [1500, 4000] : [2500, 5000]
  const variants = kind === 'circle' ? (set === 'tune' ? [15, 30, 60] : [22, 45]) : [0, 1, 2, 3]
  const ranges = set === 'tune' ? [600, 1200] : [450, 900]
  const SECS = 120
  const rows: Any[] = [], shots = new ShotMeter()
  let layout = 0
  for (const alt of alts) for (const v of variants) for (const range of ranges) {
    if (few && layout++ % 2 !== 0) continue
    const b = make(1, 1, alt)
    const c = b.world.combatants[0]!, t = b.world.combatants[1]!
    place(c, 0, alt, 0, 0, 170); place(t, 0, alt, -range, 0, 165)
    t.controller = kind === 'circle'
      ? scripted((self, _t, out) => steerTo(self, v * DEG, alt, out))
      : scripted((self, time, out) => {
        if (v === 0) steerTo(self, 0, alt, out)
        else if (v === 1) steerTo(self, (Math.floor(time / 6) % 2 === 0 ? 1 : -1) * 40 * DEG, alt, out)
        else if (v === 2) steerTo(self, 0, time % 40 < 15 ? alt - 900 : alt, out)
        else { steerTo(self, 0, alt, out); out.throttle = time % 30 < 12 ? 0 : 1 }
      })
    const m = new CircleMeter(c.aircraft, t.aircraft)
    let fire = 0, pos = 0, far = 0, crashed = false, steps = 0
    const ai = c.controller as Any
    const labels = new Set<string>()
    for (let s = 0; s < SECS * 240; s++) {
      stepBattle(b, DT); clearEvents(b)
      t.hp = t.aircraft.spec.hp; c.hp = c.aircraft.spec.hp
      if (!c.alive || !t.alive) { crashed = true; break }
      steps++
      shots.step(c)
      if (c.command.firing) fire += DT
      if (s % 24 === 0) {
        m.sample()
        if (inPosition(c.aircraft, t.aircraft)) pos += 0.1
        if (c.aircraft.state.position.distanceTo(t.aircraft.state.position) > 3000) far += 0.1
        if (ai.offensive.phase !== 'off') labels.add(ai.offensive.phase)
      }
    }
    rows.push({ laps: m.best / 360, stuck: m.bestStuck / 360, circ: m.time, near: m.near, fire, pos, far, crashed, changes: ai.offensive.changes, labels: [...labels] })
  }
  return {
    cases: rows.length, crash: rows.filter((r) => r.crashed).length,
    laps: r1(q(rows.map((r) => r.laps), 0.5)), lapsMax: r1(Math.max(...rows.map((r) => r.laps))),
    stuck: r1(q(rows.map((r) => r.stuck), 0.5)), stuckMax: r1(Math.max(...rows.map((r) => r.stuck))),
    over2: rows.filter((r) => r.stuck > 2).length,
    ...shots.out(rows.length), circPct: r1(100 * mean(rows.map((r) => r.circ / 120))), fire: r1(mean(rows.map((r) => r.fire))),
    pos: r1(mean(rows.map((r) => r.pos))), far: r1(mean(rows.map((r) => r.far))), changes: r1(mean(rows.map((r) => r.changes))),
    moves: [...new Set(rows.flatMap((r) => r.labels))].join('/'),
  }
}

// ── 防禦：固定規則的追擊機 ───────────────────────────────

/** 純預瞄追擊：瞄預瞄點，偏差 2.5° 內、700 m 內就開火。不看 AI 程式，兩版逐位元相同 */
function pursuer(prey: Aircraft): Controller {
  const los = new Vector3(), rel = new Vector3(), lead = new Vector3(), n = new Vector3()
  return scripted((self, _t, out) => {
    los.copy(prey.state.position).sub(self.state.position)
    rel.copy(prey.state.velocity).sub(self.state.velocity)
    const range = los.length()
    const ti = solveLead(los, rel, self.spec.battery.sight.muzzleVelocity, lead)
    if (ti === NO_INTERCEPT) lead.copy(los).normalize()
    out.aimWorld.copy(lead)
    out.throttle = range < 250 ? 0.4 : 1
    out.firing = range < 700 && nose(self, n).angleTo(lead) < 2.5 * DEG
  })
}

function defendScene(): object {
  const alt = set === 'tune' ? [1500, 3500] : [2500]
  const bearings = set === 'tune' ? [-150, -165, 180, 165, 150] : [-140, -172, 172, 140]
  const ranges = set === 'tune' ? [500, 900] : [700]
  const busy = [false, true]
  const SECS = 60
  let ends = 0, endsTail = 0, away = 0, toward = 0, flips = 0, crash = 0, tailT = 0, dmg = 0, cases = 0, defT = 0, underFire = 0, total = 0
  const lag: number[] = [], lens: number[] = [], fireLag: number[] = []
  let noReact = 0
  let layout = 0
  for (const y of alt) for (const brg of bearings) for (const range of ranges) for (const bz of busy) {
    if (few && layout++ % 3 !== 0) continue
    const b = make(1, 2, y)
    const [c, a, d] = b.world.combatants as [Combatant, Combatant, Combatant]
    place(c, 0, y, 0, 0, 155)
    const br = brg * DEG
    // 追擊機在 `brg` 方位（0 = 正前方，正 = 右），機頭對著 c
    place(a, Math.sin(br) * range, y, -Math.cos(br) * range, wrap(br + Math.PI), 175)
    a.controller = pursuer(c.aircraft)
    if (bz) { place(d, 0, y, -900, 0, 150); d.controller = scripted((self, _t, out) => steerTo(self, 0, y, out)) } else d.alive = false
    const ai = c.controller as Any
    cases++
    let inDef = false, t0 = 0, last = -99, reacted = -1, clean = true, firstShot = -1, entryHeading = 0, side = 0, checked = true
    for (let s = 0; s < SECS * 240; s++) {
      stepBattle(b, DT); clearEvents(b)
      const now = s * DT
      dmg += c.aircraft.spec.hp - c.hp
      c.hp = c.aircraft.spec.hp; a.hp = a.aircraft.spec.hp; if (bz) d.hp = d.aircraft.spec.hp
      if (!c.alive) { crash++; break }
      if (!a.alive) break
      total += DT
      if (a.command.firing) { underFire += DT; if (firstShot < 0) firstShot = now }
      if (s % 24 !== 0) continue
      const rel = V[0].copy(a.aircraft.state.position).sub(c.aircraft.state.position)
      const dist = rel.length(); rel.divideScalar(dist)
      const back = V[1].copy(c.aircraft.state.velocity).normalize().dot(rel) < -0.5
      const onTail = back && dist < 1200 && nose(a.aircraft, V[2]).dot(rel) < -Math.cos(45 * DEG)
      if (onTail) tailT += 0.1
      const def = ai.intent === 'defend'
      if (def) defT += 0.1
      if (def && !inDef) {
        if (reacted < 0) { reacted = now; lag.push(now) }
        if (now - last < 1.5) flips++
        t0 = now; clean = onTail; entryHeading = headingOf(c.aircraft)
        side = Math.sign(c.aircraft.state.velocity.x * rel.z - c.aircraft.state.velocity.z * rel.x)
        // 正後方 ±12° 沒有對錯邊
        const off = Math.abs(wrap(Math.atan2(rel.x, -rel.z) - entryHeading)) / DEG
        checked = !(clean && off < 168)
      }
      if (def && !checked && now - t0 >= 2) {
        checked = true
        const turned = wrap(headingOf(c.aircraft) - entryHeading)
        if (Math.abs(turned) > 10 * DEG) { if (Math.sign(turned) === side) toward++; else away++ }
      }
      if (!def && inDef) { lens.push(now - t0); ends++; if (onTail) endsTail++; last = now }
      inDef = def
    }
    if (reacted < 0) noReact++
    if (firstShot >= 0 && reacted >= 0) fireLag.push(reacted - firstShot)
  }
  return {
    cases, crash, noReact, ends, endsTailPct: r1(100 * endsTail / Math.max(1, ends)), len: r1(q(lens, 0.5)),
    reenter: flips, away, toward, lag: r1(q(lag, 0.5) * 10) / 10, lagMax: r1(Math.max(...lag)), afterFire: r1(q(fireLag, 0.5) * 10) / 10, afterFireMax: r1(Math.max(...fireLag) * 10) / 10,
    tailPct: r1(100 * tailT / total), firePct: r1(100 * underFire / total), dmg: Math.round(dmg / cases), defPct: r1(100 * defT / total),
  }
}

// ── AI 對 AI ─────────────────────────────────────────────

function fights(n: number): object {
  const alts = set === 'tune' ? [1500, 3500, 5500] : [2500, 4500]
  const seeds = n === 1 ? [seed] : [seed, seed + 1]
  const SECS = 150
  let circ = 0, near = 0, dead = 0, crash = 0, dmg = 0, dealt = 0, taken = 0, fire = 0, pos = 0, defs = 0, defEndTail = 0, short = 0
  let swW = 0, swL = 0, backW = 0, tW = 0, tL = 0, idle = 0, idleNear = 0, wNear = 0, planes = 0, dropShot = 0
  let coverAsk = 0, coverGo = 0, coverFire = 0, flip5 = 0, decisions = 0
  const shots = new ShotMeter()
  const laps: number[] = [], stuck: number[] = [], ends: string[] = [], firstTurn: number[] = []
  const moves: Record<string, number> = {}, intents: Record<string, number> = {}
  for (const alt of alts) for (const sd of seeds) {
    const b = make(n, n, alt, sd)
    const cs = b.world.combatants
    if (n === 1) {
      place(cs[0]!, 0, alt, 1500, 0, 160); place(cs[1]!, 250, alt, -1500, Math.PI, 160)
    }
    let crashedHere = 0
    const base = b.world.crashPolicy
    b.world.crashPolicy = (x: Combatant) => { const h = base(x); if (h && x.hp > 0) crashedHere++; return h }
    const st = cs.map((c) => ({
      t: null as Aircraft | null, m: null as CircleMeter | null, hist: [] as { t: Aircraft; end: number }[], def: false, d0: 0,
      hp: c.hp, intent: '', changed: [] as { from: string; at: number }[], cover: null as null | { at: number; foe: Aircraft; go: boolean; fired: boolean }, coverWait: 0,
      h0: headingOf(c.aircraft), turned: false,
    }))
    planes += cs.length
    for (let s = 0; s < SECS * 240; s++) {
      stepBattle(b, DT); clearEvents(b)
      const now = s * DT
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i]!
        if (c.hp < st[i]!.hp) { const d = st[i]!.hp - Math.max(0, c.hp); dmg += d; if (c.team === cs[0]!.team) taken += d; else dealt += d }
        st[i]!.hp = c.hp
        if (c.alive && c.command.firing) fire += DT
        // 目標已經墜毀的話控制器停在最後一次的偏角，不算射擊機會
        const prey = (c.controller as Any).target
        if (c.alive && cs.some((x) => x.alive && x.aircraft === prey)) shots.step(c)
      }
      if (s % 24 !== 0) continue
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i]!, k = st[i]!, ai = c.controller as Any
        if (!c.alive) continue
        const t = ai.target as Aircraft | null
        const wing = ai.stationReference !== null
        if (!k.turned && Math.abs(wrap(headingOf(c.aircraft) - k.h0)) > 25 * DEG) { k.turned = true; firstTurn.push(now) }
        let nearest = Infinity
        for (const e of cs) if (e.alive && e.team !== c.team) nearest = Math.min(nearest, e.aircraft.state.position.distanceTo(c.aircraft.state.position))
        if (wing) { tW += 0.1; if (nearest < 2000) { wNear += 0.1; if (t === null) idleNear += 0.1 } if (t === null) idle += 0.1 } else tL += 0.1
        if (t !== k.t) {
          const alive = k.t !== null && cs.some((x) => x.aircraft === k.t && x.alive)
          if (k.t !== null && alive) {
            if (t !== null || wing) { if (wing) swW++; else swL++ }
            k.hist.push({ t: k.t, end: now })
            if (inPosition(c.aircraft, k.t)) dropShot++
          }
          if (t !== null && wing && k.hist.some((h) => h.t === t && now - h.end < 5)) backW++
          if (k.m !== null) { laps.push(k.m.best / 360); stuck.push(k.m.bestStuck / 360); circ += k.m.time; near += k.m.near }
          k.m = t === null ? null : new CircleMeter(c.aircraft, t); k.t = t
        }
        k.m?.sample()
        if (t !== null && inPosition(c.aircraft, t)) pos += 0.1
        // 防禦結束時敵人還在不在尾後
        const def = ai.intent === 'defend' && t !== null
        if (def && !k.def) { defs++; k.d0 = now }
        if (!def && k.def) {
          if (now - k.d0 < 1) short++
          if (cs.some((e) => {
            if (!e.alive || e.team === c.team) return false
            const rel = V[0].copy(e.aircraft.state.position).sub(c.aircraft.state.position), dist = rel.length(); rel.divideScalar(dist)
            return dist < 1200 && V[1].copy(c.aircraft.state.velocity).normalize().dot(rel) < -0.5 && nose(e.aircraft, V[2]).dot(rel) < -Math.cos(45 * DEG)
          })) defEndTail++
        }
        k.def = def
        // 改變主意：5 秒內跳回剛離開的那個決定
        const label = t === null ? '沒目標' : ai.intent as string
        intents[label] = (intents[label] ?? 0) + 0.1
        const phase = ai.offensive.phase as string
        if (phase !== 'off') moves[phase] = (moves[phase] ?? 0) + 0.1
        const big = def ? 'defend' : t === null ? 'none' : ai.intent === 'extend' ? 'extend' : 'attack'
        if (big !== k.intent) {
          decisions++
          if (k.changed.some((x) => x.from === big && now - x.at < 5)) flip5++
          k.changed.push({ from: k.intent, at: now }); if (k.changed.length > 6) k.changed.shift()
          k.intent = big
        }
        // 掩護：同隊有人被咬尾
        k.coverWait -= 0.1
        if (n > 1 && k.cover === null && k.coverWait <= 0) {
          const foe = cs.find((e) => e.alive && e.team !== c.team && inTail(e.aircraft, c.aircraft))
          if (foe !== undefined) { k.cover = { at: now, foe: foe.aircraft, go: false, fired: false }; coverAsk++ }
        }
        if (k.cover !== null) {
          for (const m of cs) if (m !== c && m.alive && m.team === c.team && (m.controller as Any).target === k.cover.foe) {
            k.cover.go = true
            if (m.command.firing) k.cover.fired = true
          }
          if (now - k.cover.at > 6) { if (k.cover.go) coverGo++; if (k.cover.fired) coverFire++; k.cover = null; k.coverWait = 4 }
        }
      }
    }
    for (const k of st) if (k.m !== null) { laps.push(k.m.best / 360); stuck.push(k.m.bestStuck / 360); circ += k.m.time; near += k.m.near }
    dead += cs.filter((c) => !c.alive).length; crash += crashedHere
    ends.push(cs.map((c) => `${c.aircraft.state.position.x.toFixed(0)},${c.aircraft.state.position.z.toFixed(0)}`).join(';'))
  }
  const min = (x: number): number => x / 60
  return {
    planes, dead, crash, dmg: Math.round(dmg), dealt: Math.round(dealt), taken: Math.round(taken), ...shots.out(), fire: r1(fire), pos: r1(pos),
    circPct: r1(100 * circ / near), lapsMax: r1(Math.max(...laps)), stuckMax: r1(Math.max(...stuck)), stuck2: stuck.filter((x) => x > 2).length, stuck1: stuck.filter((x) => x > 1).length,
    defs, defEndTailPct: r1(100 * defEndTail / Math.max(1, defs)), defShortPct: r1(100 * short / Math.max(1, defs)),
    flip5Pct: r1(100 * flip5 / Math.max(1, decisions)), changesPerMin: r1(decisions / min(planes / (alts.length * seeds.length) * SECS * alts.length * seeds.length)),
    wingSwitch: r1(swW / min(tW)), wingBackPct: r1(100 * backW / Math.max(1, swW)), leadSwitch: r1(swL / min(tL)), idleNearPct: r1(100 * idleNear / Math.max(0.1, wNear)), dropShot,
    cover: `${coverAsk}/${coverGo}/${coverFire}`,
    distinct: new Set(ends).size + '/' + ends.length, firstTurnSpread: r1(q(firstTurn, 0.9) - q(firstTurn, 0.1)),
    moves: Object.fromEntries(Object.entries(moves).map(([k, v]) => [k, Math.round(v)])), intents: Object.fromEntries(Object.entries(intents).map(([k, v]) => [k, Math.round(v)])),
  }
}

/** 高處俯衝：一開始高 700…1,300 m。雙方都打不死，看整段怎麼飛 */
function slashScene(bitten = false): object {
  const alts = set === 'tune' ? [2500, 4500] : set === 'fresh' ? [3000, 5200] : [3500], ups = set === 'tune' ? [700, 1300] : set === 'fresh' ? [850] : [1000]
  if (bitten) { alts.splice(0, 9, ...(set === 'tune' ? [1500, 4000] : set === 'fresh' ? [2200, 5000] : [3000])); ups.splice(0, 9, 0) }
  const starts = set === 'tune' ? [[0, 2500], [120, 2500]] : set === 'fresh' ? [[30, 2200], [-90, 2600], [150, 2800], [-20, 3200]] : [[60, 2000], [180, 3000]]
  // 被咬的那一組：他從後方這個方位、這個距離指著我
  if (bitten) starts.splice(0, 9, ...(set === 'tune' ? [[180, 450], [150, 650], [-160, 850]] : set === 'fresh' ? [[170, 550], [-145, 700], [-175, 950]] : [[-150, 500], [165, 750]]))
  const SECS = bitten ? 60 : 120
  let drop = 0, free = 0
  let total = 0, above = 0, follow = 0, tailed = 0, speed = 0, passes = 0, crash = 0
  // 寬鬆的被咬（1,200 m 內、他在後半球大致指著我）、接近與拉開來回切幾次、還在上方卻往下拉開掉的高度、收場的高度差
  let loose = 0, flips = 0, gave = 0, end = 0, runs = 0, shotAt = 0, foeLoose = 0
  const shots = new ShotMeter(), foe = new ShotMeter(), moves: Record<string, number> = {}
  for (const y of alts) for (const up of ups) for (const [brg, dist] of starts as [number, number][]) {
    const b = make(1, 1, y), [c, t] = b.world.combatants as [Combatant, Combatant]
    const a = brg * DEG
    if (bitten) { place(c, 0, y, 0, 0, 150); place(t, Math.sin(a) * dist, y, -Math.cos(a) * dist, wrap(a + Math.PI), 165) }
    else { place(c, 0, y + up, 0, 0, 165); place(t, Math.sin(a) * dist, y, -Math.cos(a) * dist, a, 150) }
    let lowest = y, shaken = SECS, calm = 0
    const ai = c.controller as Any
    let wide = true, h = headingOf(c.aircraft), run = 0, last = '', out = false, was = y + up
    for (let s = 0; s < SECS * 240; s++) {
      stepBattle(b, DT); clearEvents(b)
      t.hp = t.aircraft.spec.hp; c.hp = c.aircraft.spec.hp
      if (!c.alive || !t.alive) { crash++; break }
      shots.step(c); foe.step(t)
      if (s % 24 !== 0) continue
      const p = c.aircraft.state.position, q0 = t.aircraft.state.position, range = p.distanceTo(q0)
      total += 0.1; speed += c.aircraft.state.velocity.length() * 0.1
      if (p.y - q0.y > 200) above += 0.1
      const off = nose(c.aircraft, V[1]).angleTo(V[0].copy(q0).sub(p))
      if (range < 900 && off < 10 * DEG) { if (wide) passes++; wide = false } else if (off > 45 * DEG || range > 1400) wide = true
      // 跟著轉：近距離、同一個方向連續轉超過 90 度之後的時間
      const n = headingOf(c.aircraft), d = wrap(n - h); h = n
      run = Math.abs(d) > 0.3 * DEG * 1 && Math.sign(d) === Math.sign(run || d) ? run + d : 0
      if (range < 1500 && Math.abs(run) > 90 * DEG) follow += 0.1
      if (inPosition(t.aircraft, c.aircraft)) tailed += 0.1
      V[0].copy(q0).sub(p).divideScalar(range)
      const back = nose(c.aircraft, V[1]).dot(V[0]), facing = nose(t.aircraft, V[2]).dot(V[0])
      if (range < 1200 && back < -0.5 && facing < -Math.cos(45 * DEG)) { loose += 0.1; calm = 0 } else calm += 0.1
      if (calm > 3 && shaken === SECS) shaken = s * DT - 3
      if (s < 30 * 240) lowest = Math.min(lowest, p.y)
      if (range < 1200 && facing > 0.5 && back > Math.cos(45 * DEG)) foeLoose += 0.1
      if (t.command.firing && facing < -Math.cos(8 * DEG)) shotAt += 0.1
      if ((ai.intent === 'extend') !== out) { out = !out; flips++ }
      if (out && p.y > q0.y) gave += Math.max(0, was - p.y)
      was = p.y
      const ph = ai.hudPhase as string
      if (ph !== last && ph !== 'off') moves[ph] = (moves[ph] ?? 0) + 1
      last = ph
    }
    drop += y + up - lowest; free += shaken
    runs++; end += c.aircraft.state.position.y - t.aircraft.state.position.y
  }
  return {
    drop: Math.round(drop / runs), shaken: r1(free / runs), loosePct: r1(100 * loose / total), shotAt: r1(shotAt), foeLoosePct: r1(100 * foeLoose / total), foeChance: (foe.out() as Any).chance, foeHits: (foe.out() as Any).hits, flips: r1(60 * flips / total), gave: Math.round(gave / runs), end: Math.round(end / runs),
    crash, abovePct: r1(100 * above / total), followPct: r1(100 * follow / total), tailedPct: r1(100 * tailed / total),
    kmh: Math.round(speed / total * 3.6), passes, ...shots.out(), moves,
  }
}

/** 回頭：敵機在 `brg` 方位、直飛。從開始到機頭對準 25° 以內為止 */
function aroundScene(): object {
  const alts = set === 'tune' ? [2000, 4500] : [3200], speeds = set === 'tune' ? [120, 165] : [140, 180]
  const brgs = set === 'tune' ? [120, 150, 178, -178, -135] : [100, 165, -170], gaps = [0, -350, 300]
  const pitches = set === 'tune' ? [0, -8, 12] : [-4, 6]
  const rows: { lost: number; end: number; nose: number; inv: number; t: number; v: number; gap: number; done: boolean }[] = []
  for (const y of alts) for (const v of speeds) for (const g of brgs) for (const gap of gaps) for (const p of pitches) {
    if (few && (rows.length + 1) % 3 !== 0) { rows.length++; continue }
    const b = make(1, 1, y), [c, t] = b.world.combatants as [Combatant, Combatant]
    const a = g * DEG
    place(c, 0, y, 0, 0, v)
    c.aircraft.state.velocity.set(0, Math.sin(p * DEG) * v, -Math.cos(p * DEG) * v)
    c.aircraft.state.orientation.setFromAxisAngle(new Vector3(1, 0, 0), p * DEG)
    c.aircraft.prevOrientation.copy(c.aircraft.state.orientation)
    place(t, Math.sin(a) * 900, y + gap, -Math.cos(a) * 900, a, 140)
    t.controller = scripted((self, _t, out) => steerTo(self, 0, y + gap, out))
    let low = y, nd = 0, inv = 0, time = 25, done = false
    for (let s = 0; s < 25 * 240; s++) {
      stepBattle(b, DT); clearEvents(b)
      t.hp = t.aircraft.spec.hp; c.hp = c.aircraft.spec.hp
      if (!c.alive) break
      const o = c.aircraft.state.orientation, n = nose(c.aircraft, V[1])
      low = Math.min(low, c.aircraft.state.position.y); nd = Math.min(nd, Math.asin(n.y) / DEG)
      if (1 - 2 * (o.x * o.x + o.z * o.z) < -0.17) inv += DT
      if (n.angleTo(V[0].copy(t.aircraft.state.position).sub(c.aircraft.state.position)) < 25 * DEG) { time = s * DT; done = true; break }
    }
    rows.push({ lost: y - low, end: c.aircraft.state.position.y - y, nose: nd, inv, t: time, v: c.aircraft.state.velocity.length() / v, gap, done })
  }
  const all = rows.filter(Boolean), out: Any = { n: all.length, undone: all.filter((r) => !r.done).length }
  for (const gap of gaps) {
    const r = all.filter((x) => x.gap === gap)
    out[`差${gap}`] = { 掉: Math.round(q(r.map((x) => x.lost), 0.5)), 掉p90: Math.round(q(r.map((x) => x.lost), 0.9)), 終: Math.round(q(r.map((x) => x.end), 0.5)), 低頭: Math.round(q(r.map((x) => x.nose), 0.5)), 倒秒: r1(mean(r.map((x) => x.inv))), 翻: r.filter((x) => x.nose < -45).length, 秒: r1(q(r.map((x) => x.t), 0.5)), 速比: r1(100 * q(r.map((x) => x.v), 0.5)) }
  }
  return out
}

function inTail(e: Aircraft, c: Aircraft): boolean {
  const rel = V[0].copy(e.state.position).sub(c.state.position), dist = rel.length()
  if (dist > 900 || dist < 1) return false
  rel.divideScalar(dist)
  return V[1].copy(c.state.velocity).normalize().dot(rel) < -0.5 && nose(e, V[2]).dot(rel) < -Math.cos(15 * DEG)
}

/** 兩架靶機並排直飛、離我一樣遠：換目標的次數就是猶豫的次數 */
function twinScene(): object {
  const rows: Any[] = []
  for (const gap of set === 'tune' ? [150, 400, 800] : [250, 600]) for (const wing of [false, true]) {
    const b = make(2, 2, 3000)
    const [l, w, x, y] = b.world.combatants as [Combatant, Combatant, Combatant, Combatant]
    place(l, 0, 3000, 0, 0, 160); place(w, 200, 3000, 250, 0, 160)
    place(x, -gap / 2, 3000, -1200, 0, 150); place(y, gap / 2, 3000, -1200, 0, 150)
    for (const t of [x, y]) t.controller = scripted((self, time, out) => steerTo(self, Math.sin(time * 0.7 + (t === x ? 0 : 1.6)) * 0.35, 3000, out))
    const who = wing ? w : l
    let prev: Aircraft | null = null, sw = 0, back = 0, hist: { t: Aircraft; at: number }[] = [], none = 0, n = 0, fire = 0
    for (let s = 0; s < 90 * 240; s++) {
      stepBattle(b, DT); clearEvents(b)
      for (const c of b.world.combatants) c.hp = c.aircraft.spec.hp
      if (who.command.firing) fire += DT
      if (s % 24 !== 0) continue
      const t = (who.controller as Any).target as Aircraft | null
      n++; if (t === null) none++
      if (t !== prev) {
        if (prev !== null) { sw++; hist.push({ t: prev, at: s * DT }) }
        if (t !== null && hist.some((h) => h.t === t && s * DT - h.at < 5)) back++
        prev = t
      }
    }
    rows.push({ gap, wing, sw, back, none: Math.round(100 * none / n), fire: r1(fire) })
  }
  return {
    leadSwitch: rows.filter((r) => !r.wing).map((r) => r.sw).join('/'), wingSwitch: rows.filter((r) => r.wing).map((r) => r.sw).join('/'),
    wingBack: rows.filter((r) => r.wing).map((r) => r.back).join('/'), wingIdle: rows.filter((r) => r.wing).map((r) => r.none).join('/'), fire: rows.map((r) => r.fire).join('/'),
  }
}

const run: Record<string, () => object> = {
  ground: () => groundScene(false), truck: () => groundScene(true), circle: () => chase('circle'), moves: () => chase('moves'),
  defend: defendScene, duel: () => fights(1), team: () => fights(4), twin: twinScene, slash: () => slashScene(), bitten: () => slashScene(true), around: aroundScene,
}
const few = process.env['FEW'] === '1'
if (process.env['SIDES']) sideModule = await import(`../../src/ai/${process.env['SIDES'].split('.')[0]!}.ts`)
for (const item of (process.env['TUNE'] ?? '').split(' ').filter(Boolean)) {
  const [path, value] = item.split('=') as [string, string]
  const [file, name, key] = path.split('.') as [string, string, string]
  const mod = await import(`../../src/ai/${file}.ts`) as Any
  if (typeof mod[name]?.[key] !== 'number') throw new Error(`沒有這個旋鈕：${path}`)
  mod[name][key] = Number(value)
}
const started = Date.now()
const out = run[scene]!()
console.log(JSON.stringify({ scene, pair, set, seed, ...out, 回: aroundOut(), ms: Date.now() - started }))
