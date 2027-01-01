import {
  DirectionalLight, DoubleSide, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Plane, Quaternion, RepeatWrapping, Scene,
  SRGBColorSpace, TextureLoader, Vector3,
  type AmbientLight, type BufferGeometry, type HemisphereLight, type Material, type Object3D, type Texture, type WebGLRenderer,
} from 'three'
import { assetUrl } from '../../core/asset'
import { DEG, clamp } from '../../core/math'
import type { AircraftModel } from '../geometry/buildAircraft'
import { createGltfLoader } from '../geometry/gltfLoader'
import { mirrorReflective } from '../environment'
import type { Lights } from '../lighting'
import { needleAngle, type CockpitConfig, type NeedleSource } from './config'
import { DIALS, dialMask } from './dials'
import { createDirtyGlass, OVERLAY, PIT_ORDER } from './glass'
import { createGlassDamage } from './glassDamage'
import type { GlassHits } from '../bulletHoles'
import type { GlassParts } from './glassGeometry'
import { createGlassRain } from './glassRain'
import { createPitGun } from './gun'
import { pitVolume, splitPit } from './pitGeometry'
import { createPitMaterial, glowMarks } from './pitSkin'
import { createSightMaterial } from './sight'

/**
 * # 座艙：第二趟畫的東西
 *
 * 內裝與自己的機身離眼睛不到一公尺，遊戲的相機近平面是 1 m，直接畫會被裁掉；把近平面調近則遠處
 * 海面的深度會打架。所以世界畫完之後清掉深度，用另一台近平面 3 cm 的相機再畫這一份。
 *
 * 場景的原點是飛機的位置，只轉不移：座標小，浮點誤差不會讓儀表抖動。
 */

/** 儀表與操縱裝置要的讀數。長度 m、角度 rad、速度 m/s */
export interface PitReadings {
  ias: number
  altitude: number
  climb: number
  throttle: number
  pitch: number
  bank: number
  heading: number
  /** 正 = 往右轉 */
  turnRate: number
  slip: number
  /** 舵面的實際位置，−1…1 */
  aileron: number
  elevator: number
  rudder: number
}

export interface Pit {
  update(r: Readonly<PitReadings>, dt: number): void
  setPropSpin: AircraftModel['setPropSpin']
  /** 玻璃上的雨水。`airspeed` 是真空速，m/s */
  rain(raining: boolean, airspeed: number, seconds: number): void
  /** 活動機槍的指向，機體座標單位向量；沒有那挺槍的機種是空的 */
  aimGun(dir: Vector3): void
  /**
   * 疊到目前的渲染目標上。
   *
   * @param eye 相機的位置，相對飛機，世界方向
   * @param under 與 `world`：見 `hdrFrame.ts` 的 `SceneOverlay`
   */
  render(
    renderer: WebGLRenderer, under: Mesh | null, world: Texture | null,
    body: Quaternion, view: Quaternion, eye: Vector3, fov: number, aspect: number,
  ): void
  /** 編好著色器。渲染目標要先綁成正式畫的那一張 */
  compile(renderer: WebGLRenderer): Promise<void>
  /** 自己機身上的彈孔，機體座標；沒有就給 null。幾何與材質由呼叫端持有 */
  showHoles(geometry: BufferGeometry | null, material: Material): void
  /** 自己的玻璃中了哪些彈；沒有就給 null */
  showGlass(hits: GlassHits | null): void
  dispose(): void
}

/** 影子的範圍（半寬，m）與太陽離多遠 */
const SHADOW_HALF = 1.5
const SUN_DISTANCE = 6

/** 拿掉整片落在範圍裡、而且朝向範圍中心的三角形；沒有就回 null */
function stripInward(mesh: Mesh, [lo, hi]: NonNullable<CockpitConfig['pitBox']>): Mesh['geometry'] | null {
  const g = mesh.geometry, p = g.getAttribute('position')
  const n = g.index?.count ?? p.count
  const keep: number[] = []
  const a = new Vector3(), b = new Vector3(), c = new Vector3()
  const mid = new Vector3(...lo).add(new Vector3(...hi)).multiplyScalar(0.5)
  const inside = (v: Vector3): boolean =>
    v.x >= lo[0] && v.x <= hi[0] && v.y >= lo[1] && v.y <= hi[1] && v.z >= lo[2] && v.z <= hi[2]
  for (let i = 0; i < n; i += 3) {
    const at = (k: number): number => g.index === null ? i + k : g.index.getX(i + k)
    a.fromBufferAttribute(p, at(0)); b.fromBufferAttribute(p, at(1)); c.fromBufferAttribute(p, at(2))
    if (inside(a) && inside(b) && inside(c) && b.clone().sub(a).cross(c.clone().sub(a)).dot(mid.clone().sub(a)) > 0) continue
    keep.push(at(0), at(1), at(2))
  }
  if (keep.length === n) return null
  const out = g.clone()
  out.setIndex(keep)
  return out
}

/**
 * 把自己的外觀模型分類給玻璃用（`glassGeometry.ts`）。座艙裡不畫的（黑色座艙槽、內裝自己有的窗框）
 * 順便藏起來，座艙坑壁朝內的面拿掉。
 *
 * @param interior 內裝模型的根，矩陣要是新的
 * @param keep 收下新做的幾何，由呼叫端釋放
 */
export function outerParts(
  own: Object3D, interior: Object3D, cfg: CockpitConfig, keep: (g: BufferGeometry) => BufferGeometry,
): Omit<GlassParts, 'saved'> {
  const glass: Mesh[] = [], hidden: Mesh[] = [], skin: Mesh[] = [], frames: Mesh[] = []
  own.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const mat = mesh.material as MeshStandardMaterial
    if (mesh.userData['inwardShell'] === true) { mesh.visible = false; return }
    if (mat.userData['propBlades'] !== undefined) return
    if (mat.transparent) { glass.push(mesh); return }
    // 窗框是唯一不透明又雙面的外觀材質
    if (mat.side === DoubleSide) {
      if (cfg.ownFrames === false) { mesh.visible = false; hidden.push(mesh); return }
      frames.push(mesh)
    }
    if (cfg.pitBox !== undefined) {
      const stripped = stripInward(mesh, cfg.pitBox)
      if (stripped !== null) mesh.geometry = keep(stripped)
    }
    if (cfg.skinPosts === true && mesh.userData['part'] === undefined) skin.push(mesh)
  })
  // 從座艙裡看，玻璃的邊就是內裝的窗框與側壁上緣
  for (const name of ['Frames', 'Tub']) {
    interior.getObjectByName(name)?.traverse((o) => { if ((o as Mesh).isMesh) frames.push(o as Mesh) })
  }
  return { glass, hidden, skin, frames }
}

/** 玻璃的存檔；沒有就回 null（`glassGeometry.ts` 會當場算） */
async function loadGlass(id: string): Promise<Uint8Array | null> {
  const r = await fetch(assetUrl(`/cockpit/${id}_glass.bin`))
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
}

async function loadImage(name: string): Promise<Texture> {
  const t = await new TextureLoader().loadAsync(assetUrl(`/textures/cockpit/${name}.png`))
  t.flipY = false
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 16
  return t
}

/**
 * @param own 自己的外觀模型，專給座艙用的一具（材質會換掉、有些零件不畫）
 * @param lights 世界的燈：方向、顏色與強度每次畫之前照抄
 */
export async function createPit(id: string, cfg: CockpitConfig, own: AircraftModel, lights: Lights): Promise<Pit> {
  const [faces, horizon, compass, gltf, savedGlass, gunFaces, gunModel] = await Promise.all([
    loadImage(id), loadImage(`${id}_horizon`), cfg.compass === true ? loadImage('compass') : null,
    createGltfLoader().loadAsync(assetUrl(`/models/${id}_cockpit.glb`)),
    loadGlass(id),
    cfg.gun === undefined ? null : loadImage('mg15'),
    cfg.gun === undefined ? null : createGltfLoader().loadAsync(assetUrl('/models/mg15.glb')),
  ])
  horizon.center.set(0.5, 0.5)
  if (compass !== null) compass.wrapS = RepeatWrapping

  const scene = new Scene()
  const root = new Group()
  scene.add(root)
  const camera = new PerspectiveCamera(70, 1, 0.03, 60)
  const owned: { dispose(): void }[] = [faces, horizon]
  if (compass !== null) owned.push(compass)
  const keep = <T extends { dispose(): void }>(x: T): T => { owned.push(x); return x }

  // ── 內裝 ──
  const parts = splitPit(gltf.scene)
  const geometries = [parts.fixed, ...(parts.faces === null ? [] : [parts.faces])]
  const volume = pitVolume(geometries)
  keep(volume.texture)
  const floorY = cfg.eye[1] - 0.85, railY = cfg.eye[1] - 0.18
  const plain = keep(createPitMaterial(volume, floorY, railY, null))
  const faced = keep(createPitMaterial(volume, floorY, railY, faces, keep(dialMask(DIALS[id] ?? []))))
  const add = (parent: Object3D, geo: typeof parts.fixed | null, material: MeshStandardMaterial): void => {
    if (geo === null) return
    const m = new Mesh(keep(geo), material)
    m.castShadow = m.receiveShadow = true
    m.renderOrder = PIT_ORDER.interior
    parent.add(m)
  }
  add(root, parts.fixed, plain)
  add(root, parts.faces, faced)
  const node = new Map<string, Object3D>()
  for (const [name, geo] of parts.moving) {
    const source = gltf.scene.getObjectByName(name)!
    const pivot = new Group()
    pivot.position.copy(source.position)
    pivot.quaternion.copy(source.quaternion)
    add(pivot, geo.plain, plain)
    add(pivot, geo.faces, faced)
    root.add(pivot)
    node.set(name, pivot)
  }
  // 【不算進 `volume` 與玻璃的窗框】玻璃的存檔是照內裝與外觀算的，多一塊就對不上
  let gun: ReturnType<typeof createPitGun> | null = null
  if (gunFaces !== null && gunModel !== null) {
    const painted = keep(createPitMaterial(volume, floorY, railY, keep(gunFaces)))
    // 這張貼圖的顏色已經與單色的零件一致，不必提亮
    painted.color.setScalar(1)
    gun = createPitGun(gunModel.scene, id, plain, painted, keep)
    root.add(...gun.parts)
  }
  const sight = cfg.sight === undefined ? null : keep(createSightMaterial(cfg.sight))
  for (const mesh of parts.special) {
    const name = (mesh.material as MeshStandardMaterial).name
    keep(mesh.geometry)
    mesh.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale)
    if (name === 'CP_Reflector') {
      if (sight === null) continue
      mesh.material = sight
      mesh.renderOrder = PIT_ORDER.sight
    } else {
      const m = keep(new MeshStandardMaterial({
        map: name === 'CP_Horizon' ? horizon : compass, roughness: 0.6, side: DoubleSide,
      }))
      m.color.setScalar(1.5)
      glowMarks(m)
      mesh.material = m
      mesh.receiveShadow = true
      mesh.renderOrder = PIT_ORDER.interior
    }
    root.add(mesh)
  }
  const get = (name: string): Object3D => {
    const o = node.get(name)
    if (o === undefined) throw new Error(`座艙 ${id} 沒有節點 ${name}`)
    return o
  }

  // ── 自己的機身：原本那圈黑色座艙槽拿掉，玻璃從裡面看幾乎透明 ──
  // 【畫的順序】機身 → 螺旋槳殘影 → 玻璃 → 內裝，見 `glass.ts` 的 `OVERLAY`
  // 【材質都用自己的一份】與世界裡的同型機共用的話，同一份材質輪流在兩個燈數不同的場景裡畫，
  // three 每一幀要重算兩次該用哪支程式
  const wingClip = [new Plane(), new Plane()]
  const clones = new Map<MeshStandardMaterial, MeshStandardMaterial>()
  const cloneOf = (m: MeshStandardMaterial): MeshStandardMaterial => {
    let c = clones.get(m)
    if (c === undefined) {
      c = keep(m.clone())
      c.onBeforeCompile = m.onBeforeCompile
      c.customProgramCacheKey = m.customProgramCacheKey
      mirrorReflective(c, m)
      clones.set(m, c)
    }
    return c
  }
  root.add(own.group)
  root.updateMatrixWorld(true)
  const outer = outerParts(own.group, gltf.scene, cfg, keep)
  const glass = keep(createDirtyGlass({ ...outer, saved: savedGlass }, root, cfg.eye))
  if (!glass.fromSaved) console.warn(`座艙 ${id}：玻璃的存檔對不上模型，當場重算`)
  own.group.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh || mesh.userData['inwardShell'] === true || outer.hidden.includes(mesh)) return
    const mat = mesh.material as MeshStandardMaterial
    if (mat.userData['propBlades'] !== undefined) {
      mesh.material = Object.assign(cloneOf(mat), OVERLAY)
      mesh.renderOrder = PIT_ORDER.prop
      return
    }
    // 機身蒙皮也擋光，不然太陽會從側壁與地板的接縫漏進來
    mesh.castShadow = !mat.transparent
    if (mesh.userData['part'] === 'wing0') {
      const w = keep(mat.clone())
      w.onBeforeCompile = mat.onBeforeCompile
      w.customProgramCacheKey = mat.customProgramCacheKey
      mirrorReflective(w, mat)
      w.clippingPlanes = wingClip
      w.clipIntersection = true
      w.clipShadows = true
      mesh.material = w
      return
    }
    const c = cloneOf(mat)
    if (mat.transparent) {
      c.opacity = 0.05
      c.roughness = 0.05
      Object.assign(c, OVERLAY)
      mesh.renderOrder = PIT_ORDER.glass
    }
    mesh.material = c
  })
  const water = keep(createGlassRain(glass.mesh.geometry, cfg.eye))
  const damage = keep(createGlassDamage(glass.mesh.geometry, cfg.eye, cfg.armored === true, glass.light))
  root.add(glass.mesh, ...water.meshes, damage.object)

  // ── 燈：與世界同方向，多一張影子，窗框的影子才會隨機身轉動掃過儀表板 ──
  const sun = new DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {
    left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 2 * SUN_DISTANCE,
  })
  sun.shadow.bias = -0.0008
  sun.shadow.normalBias = 0.004
  const eyeAt = new Vector3(...cfg.eye)
  const hemi: HemisphereLight = lights.hemi.clone(), ambient: AmbientLight = lights.ambient.clone()
  scene.add(sun, sun.target, hemi, ambient)
  const syncLights = (body: Quaternion): void => {
    sun.color.copy(lights.sun.color)
    sun.intensity = lights.sun.intensity
    // 影子的範圍罩著座艙，不是飛機的原點：轟炸機的座艙離原點兩公尺多
    sun.target.position.copy(eyeAt).applyQuaternion(body)
    sun.position.copy(lights.sun.position).normalize().multiplyScalar(SUN_DISTANCE).add(sun.target.position)
    hemi.color.copy(lights.hemi.color)
    hemi.groundColor.copy(lights.hemi.groundColor)
    hemi.intensity = lights.hemi.intensity
    ambient.color.copy(lights.ambient.color)
    ambient.intensity = lights.ambient.intensity
  }

  // 駕駛盤掛在柱上，跟著前後擺
  const stick = get('Stick')
  const wheels = ['Wheel', 'Wheel2'].flatMap((name) => node.get(name) ?? [])
  for (const w of wheels) stick.attach(w)
  const pedalL = get('PedalL'), pedalR = get('PedalR'), throttle = get('Throttle'), ball = get('Bank_Ball')
  const needles = Object.entries(cfg.needles).map(([name, needle]) => ({ needle, pivot: get(name) }))
  const ballX = ball.position.x
  const [push, pull] = cfg.stick ?? [16, 16]
  const foot = cfg.pedals ?? 0.42
  const s = { turn: 0, slip: 0, climb: 0, aileron: 0, elevator: 0, rudder: 0 }
  const values: Record<NeedleSource, number> = {
    alt_ft: 0, alt_m: 0, ias_kt: 0, ias_kmh: 0, climb_ms: 0, climb_kfpm: 0, map: 0, rpm: 0, turn_dps: 0, heading: 0,
  }

  const holes = new Mesh()
  // 機身之後、螺旋槳殘影與玻璃之前
  holes.renderOrder = 0.5
  holes.visible = false
  own.group.add(holes)

  const toBody = new Quaternion()
  function prepare(rd: WebGLRenderer, body: Quaternion): void {
    root.quaternion.copy(body)
    glass.sync(lights, toBody.copy(body).invert())
    // 裁切面吃世界座標，跟著機身轉
    wingClip[0]!.normal.set(1, 0, 0).applyQuaternion(body)
    wingClip[1]!.normal.set(-1, 0, 0).applyQuaternion(body)
    wingClip[0]!.constant = wingClip[1]!.constant = -cfg.clipX
    syncLights(body)
    if (sight !== null) {
      ;(sight.uniforms['uForward']!.value as Vector3).set(0, 0, -1).applyQuaternion(body)
      ;(sight.uniforms['uRight']!.value as Vector3).set(1, 0, 0).applyQuaternion(body)
      ;(sight.uniforms['uUp']!.value as Vector3).set(0, 1, 0).applyQuaternion(body)
    }
    rd.localClippingEnabled = true
    rd.shadowMap.enabled = true
  }
  /** 影子與裁切只有這一趟用。開著的話世界那一趟每個材質都要多比對一次 */
  function restore(rd: WebGLRenderer): void {
    rd.localClippingEnabled = false
    rd.shadowMap.enabled = false
  }

  return {
    setPropSpin: (r, blur, thr) => own.setPropSpin(r, blur, thr),
    aimGun: (dir) => gun?.aim(dir),
    rain: water.update,
    showGlass: damage.show,
    showHoles(geometry, material) {
      holes.visible = geometry !== null
      if (geometry === null) return
      holes.geometry = geometry
      holes.material = material
    },
    update(r, dt) {
      const slow = 1 - Math.exp(-dt / 0.25), climb = 1 - Math.exp(-dt / 0.6), hand = 1 - Math.exp(-dt / 0.05)
      s.turn += (r.turnRate - s.turn) * slow
      s.slip += (r.slip - s.slip) * slow
      s.climb += (r.climb - s.climb) * climb
      s.aileron += (r.aileron - s.aileron) * hand
      s.elevator += (r.elevator - s.elevator) * hand
      s.rudder += (r.rudder - s.rudder) * hand
      const { map, rpm } = cfg.engine
      const thr = Math.min(1.1, r.throttle)
      values.alt_ft = r.altitude * 3.28084
      values.alt_m = r.altitude
      values.ias_kt = r.ias * 1.94384
      values.ias_kmh = r.ias * 3.6
      values.climb_ms = s.climb
      values.climb_kfpm = s.climb * 0.19685
      values.map = map[0] + (map[1] - map[0]) * thr
      values.rpm = rpm[0] + (rpm[1] - rpm[0]) * thr
      values.turn_dps = s.turn / DEG
      values.heading = r.heading / DEG
      for (const n of needles) n.pivot.rotation.z = -needleAngle(n.needle, values[n.needle.src]) * DEG
      ball.position.x = ballX + clamp(s.slip * cfg.ball * 5.5, -cfg.ball, cfg.ball)
      // 姿態儀：卡片往反方向走，俯仰的可視範圍約 ±45°
      horizon.rotation = -r.bank
      const off = clamp(r.pitch / (Math.PI / 2) * 0.34, -0.17, 0.17)
      horizon.offset.set(-Math.sin(r.bank) * off, -Math.cos(r.bank) * off)
      if (compass !== null) compass.offset.x = r.heading / (2 * Math.PI)
      stick.rotation.set(s.elevator * (s.elevator > 0 ? pull : push) * DEG, 0, wheels.length > 0 ? 0 : -s.aileron * 0.2)
      for (const w of wheels) w.rotation.z = -s.aileron * 1.3
      // 機首往右：右踏板往前、左踏板往後。平常轉彎方向舵只偏兩成左右，放大兩倍才看得出在踩
      const kick = clamp(s.rudder * 2, -1, 1) * foot
      pedalR.rotation.x = -kick
      pedalL.rotation.x = kick
      throttle.rotation.x = (0.45 - r.throttle) * 0.75
    },
    render(rd, under, world, body, view, eye, fov, aspect) {
      prepare(rd, body)
      water.setWorld(world)
      camera.position.copy(eye)
      camera.quaternion.copy(view)
      if (camera.fov !== fov || camera.aspect !== aspect) {
        camera.fov = fov
        camera.aspect = aspect
        camera.updateProjectionMatrix()
      }
      const { autoClear, autoClearColor } = rd, { autoReset } = rd.info
      // 【讓 `render` 自己清】它先畫影子才清。自己先清的話，中間換去畫影子那一下，整張多重取樣的
      // 畫面要存出去再讀回來。底下鋪了世界時連顏色一起清：反正整張會蓋掉
      rd.autoClear = true
      rd.autoClearColor = under !== null
      // 繪製數要與世界那一趟加總
      rd.info.autoReset = false
      if (under !== null) scene.add(under)
      try {
        rd.render(scene, camera)
      } finally {
        if (under !== null) scene.remove(under)
        rd.autoClear = autoClear
        rd.autoClearColor = autoClearColor
        rd.info.autoReset = autoReset
        restore(rd)
      }
    },
    async compile(rd) {
      prepare(rd, root.quaternion)
      rd.initTexture(damage.texture)
      const done = rd.compileAsync(scene, camera)
      restore(rd)
      await done
    },
    dispose() {
      for (const o of owned) o.dispose()
      sun.dispose()
      own.dispose()
    },
  }
}
