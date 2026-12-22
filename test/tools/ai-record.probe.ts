/**
 * AI 展示區的錄影機：把一個開局飛一遍，逐格姿態與判斷寫成 JSON。**不進測試組、不進遊戲。**
 *
 * 主線與分支兩份原始碼跑同一支，`/tools/ai-lab.html` 左右並排重播。只有一份才有的
 * 欄位（量表）用可選讀取，讀不到就記 0。
 *
 * 跑法：`npx vite-node test/tools/ai-record.probe.ts <情境> <機種:對手> <擺位 0…2> <輸出檔>`
 */
import { writeFileSync } from 'node:fs'
import { Vector3 } from 'three'
import type { Aircraft } from '../../src/aircraft/Aircraft'
import { AiController } from '../../src/ai/AiController'
import { installRecoveryWorkerPortForTest } from '../../src/ai/recoveryWorkerClient'
import { createBattle, stepBattle, type Battle } from '../../src/battle/setup'
import { battleConfigFrom, uniform } from '../../src/battle/skirmish'
import type { Command, Controller } from '../../src/control/Controller'
import { clearImpacts } from '../../src/world/events'
import { createGroundTarget, type GroundTarget } from '../../src/world/groundTargets'
import { clearKills } from '../../src/world/kills'
import { NO_INTERCEPT, solveLead } from '../../src/world/lead'
import type { Combatant } from '../../src/world/World'
import { RecoveryEngineTestPort } from '../helpers/recoveryEngineTestPort'

declare const process: { argv: string[] }
type Any = any // eslint-disable-line

const DT = 1 / 240, DEG = Math.PI / 180
/** 每幾個物理步記一格：15 Hz */
const EVERY = 16
const [scene = 'circle', pair = 'p51d:bf109k4', layoutText = '0', file = 'out.json'] = process.argv.slice(2)
const layout = Number(layoutText)
const [blueId, redId] = pair.split(':') as [string, string]
installRecoveryWorkerPortForTest(new RecoveryEngineTestPort())

function make(n: number, m: number, altitude: number): Battle {
  const setup = uniform(blueId as Any, n, redId as Any, m)
  return createBattle(new AiController(), { ...battleConfigFrom(setup), altitude }, 11 + layout)
}
function place(c: Combatant, x: number, y: number, z: number, heading: number, tas: number): void {
  const s = c.aircraft.state
  s.position.set(x, y, z)
  s.velocity.set(Math.sin(heading) * tas, 0, -Math.cos(heading) * tas)
  s.orientation.setFromAxisAngle(new Vector3(0, 1, 0), -heading)
  c.aircraft.prevPosition.copy(s.position); c.aircraft.prevOrientation.copy(s.orientation)
}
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
const dir = new Vector3()
function steerTo(self: Aircraft, turn: number, y0: number, out: Command): void {
  const v = dir.copy(self.state.velocity).setY(0).normalize()
  const p = Math.max(-0.25, Math.min(0.25, (y0 - self.state.position.y) / 300 - self.state.velocity.y / 60))
  const c = Math.cos(turn), s = Math.sin(turn)
  out.aimWorld.set((v.x * c - v.z * s) * Math.cos(p), Math.sin(p), (v.x * s + v.z * c) * Math.cos(p))
}
function pursuer(prey: Aircraft): Controller {
  const los = new Vector3(), rel = new Vector3(), lead = new Vector3(), n = new Vector3()
  return scripted((self, _t, out) => {
    los.copy(prey.state.position).sub(self.state.position)
    rel.copy(prey.state.velocity).sub(self.state.velocity)
    const range = los.length()
    if (solveLead(los, rel, self.spec.battery.sight.muzzleVelocity, lead) === NO_INTERCEPT) lead.copy(los).normalize()
    out.aimWorld.copy(lead)
    out.throttle = range < 250 ? 0.4 : 1
    out.firing = range < 700 && n.set(0, 0, -1).applyQuaternion(self.state.orientation).angleTo(lead) < 2.5 * DEG
  })
}

let battle: Battle, seconds = 90
/** 打不死的座位：靶機與單項情境的雙方，免得一方提早退場就看不到後面 */
let immortal = true
const targets: GroundTarget[] = []
let moving = false

if (scene === 'circle') {
  const [turn, alt, range] = [[30, 1500, 600], [15, 4000, 600], [60, 4000, 1200]][layout] as [number, number, number]
  battle = make(1, 1, alt)
  const [c, t] = battle.world.combatants as [Combatant, Combatant]
  place(c, 0, alt, 0, 0, 170); place(t, 0, alt, -range, 0, 165)
  t.controller = scripted((self, _t, out) => steerTo(self, turn * DEG, alt, out))
} else if (scene === 'defend') {
  const [brg, alt, range] = [[165, 1500, 500], [-150, 3500, 900], [180, 3500, 500]][layout] as [number, number, number]
  seconds = 60
  battle = make(1, 1, alt)
  const [c, a] = battle.world.combatants as [Combatant, Combatant]
  place(c, 0, alt, 0, 0, 155)
  place(a, Math.sin(brg * DEG) * range, alt, -Math.cos(brg * DEG) * range, (brg + 180) * DEG, 175)
  a.controller = pursuer(c.aircraft)
} else if (scene === 'slash') {
  const [alt, up, brg, dist] = [[4500, 1300, 0, 2500], [2500, 1300, 120, 2500], [4500, 700, 0, 2500]][layout] as [number, number, number, number]
  battle = make(1, 1, alt)
  const [c, t] = battle.world.combatants as [Combatant, Combatant]
  place(c, 0, alt + up, 0, 0, 165)
  place(t, Math.sin(brg * DEG) * dist, alt, -Math.cos(brg * DEG) * dist, brg * DEG, 150)
} else if (scene === 'ground' || scene === 'truck') {
  const [alt, dist, brg] = [[300, 3000, 0], [150, 3000, 90], [900, 6000, 0]][layout] as [number, number, number]
  battle = make(1, 1, 1000)
  const [c, e] = battle.world.combatants as [Combatant, Combatant]
  e.alive = false
  place(c, 0, alt, 0, 0, 150)
  moving = scene === 'truck'
  const a = brg * DEG, tx = Math.sin(a) * dist, tz = -Math.cos(a) * dist
  targets.push(createGroundTarget(0, moving ? 'truck' : 'parkedP51', 'red', tx, tz, moving ? a + 1 : 0))
  if (moving) targets.push(createGroundTarget(1, 'truck', 'red', tx + 600, tz, a + 1))
  ;(battle.world as Any).groundTargets.length = 0
  ;(battle.world as Any).groundTargets.push(...targets)
  ;(c.controller as AiController).groundTargets = targets
  battle.world.crashPolicy = (x: Combatant) => x.aircraft.state.position.y <= 0
} else {
  const n = scene === 'team' ? 4 : 1, alt = [3500, 1500, 5500][layout]!
  seconds = 120; immortal = false
  battle = make(n, n, alt)
  if (n === 1) {
    const [a, b] = battle.world.combatants as [Combatant, Combatant]
    place(a, 0, alt, 1500, 0, 160); place(b, 250, alt, -1500, Math.PI, 160)
  }
}

const cs = battle.world.combatants.filter((c) => c.alive)
const words: string[] = [], word = (s: string): number => {
  const i = words.indexOf(s)
  return i >= 0 ? i : words.push(s) - 1
}
const all = battle.world.combatants
const fired = all.map(() => 0)
/** 累計命中；`World.step` 每一步開頭都把 `hitsDealt` 歸零 */
const hits = all.map(() => 0)
/** 每架每格：x y z（分米）、四元數 ×1000、旗標（1 活著、2 開火） */
const pose: number[][] = cs.map(() => [])
/** 每架每格：意圖、動作、接手原因（字典索引）、目標座位、僵持、危險 ×100、偏角 ×10、命中 */
const mind: number[][] = cs.map(() => [])
const ground: number[][] = targets.map(() => [])

for (let s = 0; s <= seconds * 240; s++) {
  if (s > 0) {
    if (moving) for (const t of targets) { t.speed = 6; t.position.addScaledVector(dir.set(0, 0, -1).applyQuaternion(t.orientation), 6 * DT) }
    stepBattle(battle, DT)
    const w = battle.world as Any
    for (const k of ['hitEvents', 'splashEvents', 'bombEvents', 'groundKillEvents']) if (w[k]) clearImpacts(w[k])
    clearKills(battle.world.killEvents)
    for (const t of targets) t.hp = 1e9
    for (const c of cs) { if (immortal) c.hp = c.aircraft.spec.hp; if (c.command.firing) fired[c.index] = 1; hits[c.index]! += c.hitsDealt }
  }
  if (s % EVERY !== 0) continue
  cs.forEach((c, i) => {
    const p = c.aircraft.state.position, o = c.aircraft.state.orientation, ai = c.controller as Any
    pose[i]!.push(Math.round(p.x * 10), Math.round(p.y * 10), Math.round(p.z * 10),
      Math.round(o.x * 1000), Math.round(o.y * 1000), Math.round(o.z * 1000), Math.round(o.w * 1000),
      (c.alive ? 1 : 0) | (fired[c.index] ? 2 : 0))
    fired[c.index] = 0
    if (!(ai instanceof AiController)) return
    const x = ai as Any, target = x.target === null ? -1 : cs.findIndex((k) => k.aircraft === x.target)
    mind[i]!.push(word(x.intent), word(x.hudPhase ?? ''), word(x.hudOverride ?? ''), target,
      Math.round(100 * (x.stalemate?.level ?? 0)), Math.round(100 * (x.danger?.level ?? 0)),
      Math.round(x.aim.error / DEG * 10), hits[c.index]!)
  })
  targets.forEach((t, i) => ground[i]!.push(Math.round(t.position.x * 10), Math.round(t.position.z * 10)))
}

writeFileSync(file, JSON.stringify({
  scene, pair, layout, hz: 240 / EVERY, seconds, words, pose, mind, ground,
  planes: cs.map((c) => ({ id: c.aircraft.spec.id, team: c.team })),
}))
