/**
 * AI 展示區的錄影資料：讀檔、取樣，以及從姿態算出來的累計數字。
 * 錄影由 `test/tools/ai-record.probe.ts` 產生，兩份原始碼各錄一次。
 */
import { Quaternion, Vector3 } from 'three'

/** 每架每格的姿態欄位數、判斷欄位數（與錄影機同一個順序） */
export const POSE = 8, MIND = 8

export interface Recording {
  scene: string
  hz: number
  seconds: number
  words: string[]
  pose: number[][]
  mind: number[][]
  ground: number[][]
  planes: { id: string; team: 'blue' | 'red' }[]
}

/** 色帶上的一種狀態 */
export type Kind = 'attack' | 'move' | 'away' | 'defend' | 'cover' | 'rescue' | 'idle' | 'gone'

export interface Moment {
  kind: Kind
  text: string
  firing: boolean
  target: number
}

const INTENT: Record<string, string> = {
  defend: '防禦', extend: '拉開', approach: '接近目標', engage: '交戰', merge: '對頭', rally: '集合',
}
const RAD = Math.PI / 180

export const frames = (r: Recording): number => r.pose[0]!.length / POSE
export const alive = (r: Recording, plane: number, f: number): boolean => (r.pose[plane]![f * POSE + 7]! & 1) !== 0
export const firing = (r: Recording, plane: number, f: number): boolean => (r.pose[plane]![f * POSE + 7]! & 2) !== 0

export function positionAt(r: Recording, plane: number, f: number, out: Vector3): Vector3 {
  const p = r.pose[plane]!, i = f * POSE
  return out.set(p[i]! / 10, p[i + 1]! / 10, p[i + 2]! / 10)
}
export function rotationAt(r: Recording, plane: number, f: number, out: Quaternion): Quaternion {
  const p = r.pose[plane]!, i = f * POSE
  return out.set(p[i + 3]!, p[i + 4]!, p[i + 5]!, p[i + 6]!).normalize()
}

/** 這一架此刻在做什麼 */
export function momentAt(r: Recording, plane: number, f: number): Moment {
  const m = r.mind[plane]!
  if (!alive(r, plane, f)) return { kind: 'gone', text: '已被擊落', firing: false, target: -1 }
  if (m.length === 0) return { kind: 'idle', text: '照腳本飛', firing: firing(r, plane, f), target: -1 }
  const i = f * MIND
  const intent = r.words[m[i]!]!, phase = r.words[m[i + 1]!]!, over = r.words[m[i + 2]!]!, target = m[i + 3]!
  const shot = firing(r, plane, f), land = r.ground.length > 0
  const at = (kind: Kind, text: string): Moment => ({ kind, text, firing: shot, target })
  if (over.startsWith('防墜')) return at('rescue', '防墜系統接手拉起')
  if (land) return shot ? at('attack', '對準目標開火') : at('idle', phase === '對地離場' ? '離場' : '進場')
  if (target < 0) return at('idle', '沒有目標')
  if (intent === 'defend') return at('defend', phase !== 'off' && phase !== '' ? `防禦：${phase}` : '防禦')
  if (phase === '掩護隊友') return at('cover', phase)
  if (phase !== 'off' && phase !== '') return at('move', `換打法：${phase}`)
  if (intent === 'extend') return at('away', '拉開')
  return at('attack', INTENT[intent] ?? intent)
}

/** 到第 `f` 格為止的累計；每一項都逐格存，拖時間軸時直接查 */
export interface Tally {
  /** 沒有中斷的同向繞圈，圈 */ laps: Float32Array
  /** 到目前為止最長的一次 */ lapsBest: Float32Array
  /** 偏差 3° 內的秒數 */ chance: Float32Array
  hits: Float32Array
  /** 被咬在後面的秒數 */ tailed: Float32Array
  /** 對手對我開火的秒數 */ shotAt: Float32Array
  /** 換目標次數 */ switches: Float32Array
  /** 防墜接手次數 */ rescues: Float32Array
  lowest: Float32Array
  /** 比目標高 200 m 以上的秒數 */ above: Float32Array
  /** 回頭找目標時掉的高度，m。目標本來就低、或開始時已經在俯衝的不算 */ sunk: Float32Array
}

const A = new Vector3(), B = new Vector3(), C = new Vector3(), N = new Vector3(), Q = new Quaternion()
const wrap = (x: number): number => Math.atan2(Math.sin(x), Math.cos(x))

export function tally(r: Recording, plane: number): Tally {
  const n = frames(r), dt = 1 / r.hz, make = (): Float32Array => new Float32Array(n)
  const t: Tally = {
    laps: make(), lapsBest: make(), chance: make(), hits: make(), tailed: make(), shotAt: make(),
    switches: make(), rescues: make(), lowest: make(), above: make(), sunk: make(),
  }
  const m = r.mind[plane]!
  let floor = NaN
  let run = 0, gap = 0, y0 = 0, foe = -1, held = -1, taken = 0, lowest = Infinity
  const heading = (k: number, f: number): number => {
    positionAt(r, k, f, A); positionAt(r, k, Math.max(0, f - 1), B); A.sub(B)
    return Math.atan2(A.x, -A.z)
  }
  for (let f = 0; f < n; f++) {
    const p = f - 1, last = (a: Float32Array): number => p < 0 ? 0 : a[p]!
    const living = alive(r, plane, f), i = f * MIND
    const target = m.length > 0 ? m[i + 3]! : -1
    positionAt(r, plane, f, C)
    const y = C.y
    if (living) lowest = Math.min(lowest, y)

    if (target !== foe) { run = 0; gap = 0; y0 = target >= 0 ? y - positionAt(r, target, f, A).y : 0; foe = target }
    let switched = 0
    if (living && target >= 0 && target !== held) {
      if (held >= 0 && alive(r, held, f)) switched = 1
      held = target
    }
    if (living && target >= 0 && f > 2 && alive(r, target, f)) {
      const mine = wrap(heading(plane, f) - heading(plane, f - 1)), his = wrap(heading(target, f) - heading(target, f - 1))
      positionAt(r, target, f, A); positionAt(r, plane, f, C)
      const range = A.distanceTo(C), dy = C.y - A.y
      if (mine * his > 0 && Math.abs(mine) > 3 * RAD * dt && Math.abs(his) > 3 * RAD * dt && range < 1200 && Math.abs(dy - y0) < 150) {
        run += Math.abs(mine) / (2 * Math.PI); gap = 0
      } else {
        gap += dt
        if (gap > 1.5 || range >= 1200 || Math.abs(dy - y0) >= 150) { run = 0; y0 = dy }
      }
    }

    let tailed = false, shotAt = false
    for (let k = 0; k < r.planes.length; k++) {
      if (r.planes[k]!.team === r.planes[plane]!.team || !alive(r, k, f) || !living) continue
      positionAt(r, k, f, A); positionAt(r, plane, f, C)
      const range = A.sub(C).length()
      if (range > 1200 || range < 1) continue
      A.divideScalar(range)
      const back = N.set(0, 0, -1).applyQuaternion(rotationAt(r, plane, f, Q)).dot(A) < -0.5
      const facing = N.set(0, 0, -1).applyQuaternion(rotationAt(r, k, f, Q)).dot(A)
      if (back && facing < -Math.cos(45 * RAD)) tailed = true
      if (firing(r, k, f) && facing < -Math.cos(8 * RAD)) shotAt = true
    }

    let sunk = 0
    if (living && target >= 0 && alive(r, target, f) && r.words[m[i]!] !== 'defend') {
      positionAt(r, target, f, A).sub(C)
      const under = A.y
      const facing = N.set(0, 0, -1).applyQuaternion(rotationAt(r, plane, f, Q))
      const off = facing.angleTo(A)
      if (off < 25 * RAD) floor = NaN
      else if (Number.isNaN(floor)) { if (off > 70 * RAD) floor = under > -150 && facing.y > -0.5 ? y : -Infinity }
      else if (y < floor) { sunk = floor - y; floor = y }
    } else floor = NaN

    const rescue = m.length > 0 && living && r.words[m[i + 2]!]!.startsWith('防墜')
    taken = rescue ? taken + 1 : 0
    // 離場中偏角停在上一趟的最後一次，不算
    const aiming = r.ground.length > 0
      ? m.length > 0 && r.words[m[i + 1]!] !== '對地離場'
      : target >= 0 && alive(r, target, f)
    const chance = m.length > 0 && living && m[i + 6]! < 30 && aiming

    t.laps[f] = run
    t.lapsBest[f] = Math.max(last(t.lapsBest), run)
    t.chance[f] = last(t.chance) + (chance ? dt : 0)
    t.hits[f] = m.length > 0 ? m[i + 7]! : 0
    t.tailed[f] = last(t.tailed) + (tailed ? dt : 0)
    t.shotAt[f] = last(t.shotAt) + (shotAt ? dt : 0)
    t.switches[f] = last(t.switches) + switched
    // 不到 0.2 秒的擦邊不算一次
    t.rescues[f] = last(t.rescues) + (taken === 3 ? 1 : 0)
    t.lowest[f] = lowest
    t.sunk[f] = last(t.sunk) + sunk
    t.above[f] = last(t.above) + (living && r.planes.length === 2 && y - positionAt(r, 1 - plane, f, A).y > 200 ? dt : 0)
  }
  return t
}
