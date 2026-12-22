/**
 * AI 前後對照展示區：同一個開局，左邊是主線、右邊是分支，同步重播。開發工具，不屬於遊戲。
 *
 * 【只重播，不在瀏覽器裡模擬】兩邊要跑兩份不同的原始碼，同一頁載不進來。錄影由
 * `test/tools/ai-record.probe.ts` 產生，放在 `tools/ai-lab-data/{before,after}/`
 * （不進版控）；檔名是 `<情境>-<機種>-<開局>.json`。
 *
 * 進入方式：`npm run dev` 之後開 /tools/ai-lab.html。
 */
import {
  AdditiveBlending, BoxGeometry, BufferGeometry, CanvasTexture, Color, DirectionalLight, Fog, GridHelper,
  HemisphereLight, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera,
  PlaneGeometry, Quaternion, Scene, SRGBColorSpace, Sprite, SpriteMaterial, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { buildAircraft, preloadAircraftModels, type AircraftModel } from '../render/geometry/buildAircraft'
import { ALL_SPECS } from '../specs/catalog'
import {
  alive, firing, frames, momentAt, positionAt, rotationAt, tally, type Kind, type Recording, type Tally,
} from './aiLabRun'

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

interface SceneInfo { label: string; watch: string; /** 機種，或「我方_對手」 */ types: readonly string[] }
const FIVE = ['p51d', 'bf109k4', 'ki84', 'f6f5', 'fw190'] as const
const SCENES: Record<string, SceneInfo> = {
  circle: { label: '追一直繞圈的敵機', watch: '看藍機會不會一直跟著紅機繞同一個圈。', types: FIVE },
  duel: { label: '一對一', watch: '看交會之後怎麼回頭：是側著轉過去，還是翻過來往下栽、把高度倒光。', types: FIVE },
  slash: {
    label: '高處俯衝', watch: '看打完一輪之後是拉回高處，還是留下來跟著轉。打法由兩架的性能比出來：同一架 P-51 對不同對手飛得不一樣。',
    types: ['p51d_a6m5', 'p51d_ki84', 'p51d_bf109k4', 'bf109k4_a6m5', 'f6f5_a6m5', 'a6m5_p51d'],
  },
  defend: { label: '被咬尾', watch: '紅機照固定規則追著打。看藍機會不會還沒甩掉就停止閃躲。', types: FIVE },
  ground: { label: '掃射地面', watch: '看俯衝時機頭會不會上下點，以及是自己拉起還是被防墜系統硬拉。', types: FIVE },
  truck: { label: '掃射行進車輛', watch: '看俯衝時機頭會不會上下點，以及是自己拉起還是被防墜系統硬拉。', types: FIVE },
  team: { label: '四對四', watch: '選一架僚機，看他會不會一直換目標、敵機就在旁邊卻不打。', types: ['p51d', 'ki84', 'fw190'] },
}
const KINDS: Record<Kind, [string, string]> = {
  attack: ['#4f9fd8', '攻擊'], move: ['#5fc48a', '換打法'], away: ['#8d83c9', '拉開'], defend: ['#e0705a', '防禦'],
  cover: ['#57c9c4', '掩護隊友'], rescue: ['#ffd23f', '防墜接手'], idle: ['#4a5b6b', '沒有目標／離場'], gone: ['#1d2832', '被擊落'],
}
/** 軌跡留多長，秒 */
const TRAIL = 22

const state = { scene: 'circle', type: 'ki84', layout: 0, camera: 'far', seat: 0, rate: 1 }
let time = 0, playing = true, wanted = 0

const canvas = $<HTMLCanvasElement>('scene')
const renderer = new WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
renderer.outputColorSpace = SRGBColorSpace
renderer.setScissorTest(true)

const orbitCamera = new PerspectiveCamera(45, 1, 1, 60000)
orbitCamera.position.set(0.55, 0.6, 0.85)
const orbit = new OrbitControls(orbitCamera, canvas)
orbit.enablePan = false
orbit.minDistance = 0.4; orbit.maxDistance = 4

function ringTexture(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64
  const g = c.getContext('2d')!
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.strokeRect(6, 6, 52, 52)
  return new CanvasTexture(c)
}
const RING = ringTexture()

interface Plane { model: AircraftModel; trail: Line2; tracer: Line }
class Side {
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(45, 1, 1, 60000)
  readonly mark = new Sprite(new SpriteMaterial({ map: RING, color: 0xffd23f, depthTest: false, sizeAttenuation: false }))
  readonly center = new Vector3()
  planes: Plane[] = []
  targets: Mesh[] = []
  run: Recording | null = null
  tally: Tally | null = null
  spread = 600
  trailFrame = -1

  constructor() {
    this.scene.background = new Color(0x9db7c9)
    this.scene.fog = new Fog(0x9db7c9, 6000, 26000)
    this.scene.add(new HemisphereLight(0xe4f0ff, 0x6a6758, 2.2))
    const sun = new DirectionalLight(0xffefd6, 2.6); sun.position.set(1, 2, 1); this.scene.add(sun)
    const ground = new Mesh(new PlaneGeometry(120000, 120000), new MeshLambertMaterial({ color: 0x66764f }))
    ground.rotation.x = -Math.PI / 2; this.scene.add(ground)
    const grid = new GridHelper(60000, 240, 0x7f8f66, 0x7f8f66); grid.position.y = 1; this.scene.add(grid)
    this.mark.scale.setScalar(0.045); this.scene.add(this.mark)
  }

  load(run: Recording): void {
    for (const p of this.planes) {
      this.scene.remove(p.model.group, p.trail, p.tracer); p.model.dispose()
      p.trail.geometry.dispose(); p.trail.material.dispose(); p.tracer.geometry.dispose()
    }
    for (const t of this.targets) this.scene.remove(t)
    this.run = run; this.trailFrame = -1; this.spread = 600
    this.planes = run.planes.map(({ id, team }) => {
      const model = buildAircraft(ALL_SPECS.find((s) => s.id === id)!)
      const color = team === 'blue' ? 0x1f7fd6 : 0xd8452e
      const points = TRAIL * run.hz + 1
      const trail = new Line2(
        new LineGeometry().setPositions(new Float32Array(points * 3)),
        new LineMaterial({ color, linewidth: 2.5, transparent: true, opacity: 0.8 }),
      )
      trail.frustumCulled = false
      const tracer = new Line(
        new BufferGeometry().setFromPoints([new Vector3(0, 0, -6), new Vector3(0, 0, -500)]),
        new LineBasicMaterial({ color: 0xffd86b, transparent: true, opacity: 0.9, blending: AdditiveBlending }),
      )
      tracer.frustumCulled = false
      this.scene.add(model.group, trail, tracer)
      return { model, trail, tracer }
    })
    this.targets = run.ground.map(() => {
      const box = new Mesh(new BoxGeometry(10, 5, 10), new MeshBasicMaterial({ color: 0xd8452e }))
      this.scene.add(box); return box
    })
    this.retally()
  }

  retally(): void { if (this.run !== null) this.tally = tally(this.run, state.seat) }
}
const sides = [new Side(), new Side()] as const

// ── 控制列 ───────────────────────────────────────────────

function choices(host: string, items: readonly [string, string][], current: () => string, pick: (v: string) => void): () => void {
  const box = $(host), title = box.querySelector('b')
  const draw = (): void => {
    box.replaceChildren(...(title === null ? [] : [title]), ...items.map(([value, label]) => {
      const b = document.createElement('button')
      b.textContent = label; b.classList.toggle('on', value === current())
      b.setAttribute('aria-pressed', String(value === current()))
      b.onclick = () => { pick(value); draw() }
      return b
    }))
  }
  draw()
  return draw
}
const nameOf = (type: string): string => type.split('_').map((id) => (ALL_SPECS.find((s) => s.id === id)?.name ?? id).replace(/ [A-Z][a-z]+$/, '')).join(' 對 ')

function drawTypes(): void {
  choices('types', SCENES[state.scene]!.types.map((t) => [t, nameOf(t)]), () => state.type, (v) => { state.type = v; void open() })
}
function drawSeats(run: Recording): void {
  const mates = run.planes.map((p, i) => [p, i] as const).filter(([p]) => p.team === 'blue')
  $('seats').hidden = mates.length < 2
  $('seats').style.display = mates.length < 2 ? 'none' : ''
  choices('seats', mates.map(([, i], k) => [String(i), k === 0 ? '長機' : `僚機 ${k}`]), () => String(state.seat), (v) => {
    state.seat = Number(v); for (const s of sides) s.retally(); drawStrips()
  })
}
choices('scenes', Object.entries(SCENES).map(([k, s]) => [k, s.label]), () => state.scene, (v) => {
  state.scene = v
  if (!SCENES[v]!.types.includes(state.type)) state.type = SCENES[v]!.types[0]!
  drawTypes(); void open()
})
choices('layouts', [['0', '1'], ['1', '2'], ['2', '3']], () => String(state.layout), (v) => { state.layout = Number(v); void open() })
choices('cameras', [['far', '全覽'], ['top', '正上方'], ['chase', '機尾']], () => state.camera, (v) => { state.camera = v })
choices('rates', [['0.5', '0.5×'], ['1', '1×'], ['2', '2×'], ['4', '4×']], () => String(state.rate), (v) => { state.rate = Number(v) })
drawTypes()
$('legend').innerHTML = Object.values(KINDS).map(([c, n]) => `<span><i style="background:${c}"></i>${n}</span>`).join('')
  + '<span><i style="background:#fff"></i>開火</span>'
$('pause').onclick = () => { if (time >= length()) time = 0; playing = !playing }
$('again').onclick = () => { time = 0; playing = true }
$<HTMLInputElement>('seek').oninput = (e) => { time = Number((e.target as HTMLInputElement).value); playing = false }

const length = (): number => sides[0].run?.seconds ?? 90

async function open(): Promise<void> {
  const ticket = ++wanted
  $('msg').textContent = '載入中…'
  $('watch').textContent = SCENES[state.scene]!.watch
  try {
    const runs = await Promise.all(['before', 'after'].map(async (side) => {
      const r = await fetch(`/tools/ai-lab-data/${side}/${state.scene}-${state.type}-${state.layout}.json`)
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error('沒有這一段錄影')
      return await r.json() as Recording
    }))
    if (ticket !== wanted) return
    // 座位與錄影一起換：先換座位的話，中間那幾格會去讀舊錄影裡沒有的飛機
    if (runs[0]!.scene !== sides[0].run?.scene) state.seat = runs[0]!.scene === 'team' ? 1 : 0
    drawSeats(runs[0]!)
    sides.forEach((s, i) => s.load(runs[i]!))
    time = 0; playing = true
    $<HTMLInputElement>('seek').max = String(length())
    $('msg').textContent = ''
    drawStrips()
  } catch (e) {
    if (ticket === wanted) $('msg').textContent = `${(e as Error).message}\n先用 test/tools/ai-record.probe.ts 錄好放進 tools/ai-lab-data/`
  }
}

/** 整段的色帶：每一刻在做什麼，上緣白色是開火 */
function drawStrips(): void {
  sides.forEach((s, i) => {
    const c = $<HTMLCanvasElement>(`strip${i}`), r = s.run
    if (r === null) return
    c.width = Math.max(1, Math.round(c.clientWidth * devicePixelRatio)); c.height = Math.round(18 * devicePixelRatio)
    const g = c.getContext('2d')!, n = frames(r)
    for (let x = 0; x < c.width; x++) {
      const from = Math.floor(x / c.width * n), to = Math.max(from + 1, Math.floor((x + 1) / c.width * n))
      let shot = false, rescue = false
      for (let f = from; f < to && f < n; f++) { const m = momentAt(r, state.seat, f); shot ||= m.firing; rescue ||= m.kind === 'rescue' }
      g.fillStyle = KINDS[rescue ? 'rescue' : momentAt(r, state.seat, from).kind][0]; g.fillRect(x, 0, 1, c.height)
      if (shot) { g.fillStyle = '#fff'; g.fillRect(x, 0, 1, c.height * 0.3) }
    }
  })
}
for (const i of [0, 1]) {
  $(`strip${i}`).onclick = (e) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    time = (e.clientX - box.left) / box.width * length()
  }
}
addEventListener('resize', drawStrips)

// ── 每格 ─────────────────────────────────────────────────

const P = new Vector3(), P2 = new Vector3(), R = new Quaternion(), R2 = new Quaternion(), O = new Vector3()

function numbers(t: Tally, f: number): [string, string, boolean][] {
  const s = (a: Float32Array): string => `${a[f]!.toFixed(1)} 秒`, n = (a: Float32Array): string => String(Math.round(a[f]!))
  const hits: [string, string, boolean] = ['打中', `${n(t.hits)} 發`, false]
  const chance: [string, string, boolean] = ['瞄準偏差 3° 內', s(t.chance), false]
  if (state.scene === 'ground' || state.scene === 'truck') {
    return [['防墜系統接手', `${n(t.rescues)} 次`, t.rescues[f]! > 0], ['最低高度', `${n(t.lowest)} m`, false], chance, hits]
  }
  if (state.scene === 'slash') return [['在他上方 200 m 以上', s(t.above), false], ['被咬在後面', s(t.tailed), false], chance, hits]
  if (state.scene === 'defend') return [['被咬在後面', s(t.tailed), false], ['被瞄著開火', s(t.shotAt), false]]
  if (state.scene === 'duel') return [['回頭時掉的高度', `${n(t.sunk)} m`, false], ['被咬在後面', s(t.tailed), false], chance, hits]
  if (state.scene === 'team') return [['換目標', `${n(t.switches)} 次`, false], ['被咬在後面', s(t.tailed), false], chance, hits]
  return [['正在繞同一個圈', `${t.laps[f]!.toFixed(1)} 圈`, t.laps[f]! > 2], ['最長一次', `${t.lapsBest[f]!.toFixed(1)} 圈`, t.lapsBest[f]! > 2], chance, hits]
}

function updateSide(s: Side, i: number, width: number, height: number, dt: number): void {
  const r = s.run
  if (r === null) return
  const n = frames(r), at = Math.min(n - 1, time * r.hz), f = Math.floor(at), g = Math.min(n - 1, f + 1), mix = at - f
  const now = momentAt(r, state.seat, f)

  // 鏡頭的中心與遠近：看的那一架、他的目標與紅機
  const watched: Vector3[] = []
  s.planes.forEach((p, k) => {
    const o = p.model.group
    o.position.copy(positionAt(r, k, f, P)).lerp(positionAt(r, k, g, P2), mix)
    o.quaternion.copy(rotationAt(r, k, f, R)).slerp(rotationAt(r, k, g, R2), mix)
    o.visible = alive(r, k, f)
    p.model.setPropSpin(time * 45, true)
    p.trail.visible = state.camera !== 'chase'
    p.tracer.visible = o.visible && firing(r, k, f)
    p.tracer.position.copy(o.position); p.tracer.quaternion.copy(o.quaternion)
    p.trail.material.resolution.set(width, height)
    if (o.visible && (r.planes.length <= 2 || k === state.seat || k === now.target || o.position.distanceTo(s.planes[state.seat]!.model.group.position) < 1800)) watched.push(o.position)
  })
  s.targets.forEach((t, k) => {
    const q = r.ground[k]!
    t.position.set(q[f * 2]! / 10, 2.5, q[f * 2 + 1]! / 10)
    if (k === 0) watched.push(t.position)
  })
  if (s.trailFrame !== f) {
    s.trailFrame = f
    s.planes.forEach((p, k) => {
      const data = p.trail.geometry.getAttribute('instanceStart') as unknown as { data: { array: Float32Array; needsUpdate: boolean } }
      const a = data.data.array, segments = a.length / 6
      for (let j = 0; j < segments; j++) {
        positionAt(r, k, Math.max(0, f - segments + j), P).toArray(a, j * 6)
        positionAt(r, k, Math.max(0, f - segments + j + 1), P).toArray(a, j * 6 + 3)
      }
      data.data.needsUpdate = true
    })
  }

  const me = s.planes[state.seat]!.model.group
  s.mark.visible = now.target >= 0 || s.targets.length > 0
  if (now.target >= 0) s.mark.position.copy(s.planes[now.target]!.model.group.position)
  else if (s.targets.length > 0) s.mark.position.copy(s.targets[0]!.position)

  s.camera.aspect = width / height
  if (state.camera === 'chase') {
    s.camera.position.set(0, 5, 24).applyQuaternion(me.quaternion).add(me.position)
    s.camera.position.y = Math.max(3, s.camera.position.y)
    s.camera.up.set(0, 1, 0).applyQuaternion(me.quaternion)
    s.camera.lookAt(O.set(0, 1, -300).applyQuaternion(me.quaternion).add(me.position))
  } else {
    O.set(0, 0, 0)
    for (const w of watched) O.add(w)
    if (watched.length > 0) O.divideScalar(watched.length); else O.copy(me.position)
    let spread = 250
    for (const w of watched) spread = Math.max(spread, w.distanceTo(O))
    // 遠近慢慢跟、中心直接跟：中心落後的話高速機會被甩出畫面
    s.spread += (spread - s.spread) * Math.min(1, dt * 1.5)
    s.center.copy(O)
    const zoom = orbitCamera.position.length()
    if (state.camera === 'top') O.set(0, 1, 0.001).setLength(zoom)
    else O.copy(orbitCamera.position)
    s.camera.up.set(0, 1, 0)
    s.camera.position.copy(s.center).addScaledVector(O, s.spread * 3 / Math.min(1, s.camera.aspect))
    s.camera.position.y = Math.max(10, s.camera.position.y)
    s.camera.lookAt(s.center)
  }
  s.camera.updateProjectionMatrix()
  // 全覽時飛機放大到看得見，機尾視角用實際大小
  for (const p of s.planes) {
    const far = state.camera === 'chase' ? 1 : Math.max(1, p.model.group.position.distanceTo(s.camera.position) / 280)
    p.model.group.scale.setScalar(far)
  }

  const box = $(`side${i}`)
  const doing = box.querySelector<HTMLElement>('.doing')!
  if (doing.textContent !== now.text) doing.textContent = now.text
  doing.style.color = now.kind === 'idle' || now.kind === 'gone' ? '#a9bccd' : KINDS[now.kind][0]
  box.querySelector('table')!.innerHTML = numbers(s.tally!, f)
    .map(([a, b, warn]) => `<tr${warn ? ' class="warn"' : ''}><td>${a}</td><td>${b}</td></tr>`).join('')
}

let before = performance.now()
function draw(now: number): void {
  requestAnimationFrame(draw)
  const dt = Math.min(0.1, (now - before) / 1000); before = now
  if (playing) time = Math.min(length(), time + dt * state.rate)
  if (time >= length()) playing = false
  $('pause').textContent = playing ? '暫停' : '播放'
  $<HTMLInputElement>('seek').value = String(time)
  $('time').textContent = `${time.toFixed(1)} / ${length()} 秒`
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = renderer.getPixelRatio()
  if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) renderer.setSize(w, h, false)
  orbit.enabled = state.camera !== 'chase'
  orbit.update()
  sides.forEach((s, i) => {
    updateSide(s, i, w / 2, h, dt)
    renderer.setViewport(i * w / 2, 0, w / 2, h); renderer.setScissor(i * w / 2, 0, w / 2, h)
    renderer.render(s.scene, s.camera)
  })
}

await preloadAircraftModels()
await open()
requestAnimationFrame(draw)
/** 驗收截圖用：跳到第幾秒並停住 */
;(window as unknown as Record<string, unknown>)['__aiLab'] = { state, seek: (t: number) => { time = t; playing = false } }
