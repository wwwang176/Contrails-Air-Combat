import { Group, Quaternion, TextureLoader, Vector3, type Camera, type Color, type Scene, type WebGLRenderer } from 'three'
import { assetUrl } from '../core/asset'
import { hash01 } from '../core/hash'
import { IMPACT_STRIDE, type ImpactEvents } from '../world/events'
import { clearBursts, createBursts, pushBurst, type BurstEvents } from '../world/flak'
import type { GroundTarget } from '../world/groundTargets'
import { PLANT_STACKS } from '../world/leuna'
import type { Ship } from '../world/ships'
import type { TerrainKind } from '../world/terrainKind'
import type { Anchors } from './anchors'
import type { BlastLightUniforms } from './blastLights'
import { createBulletSplash } from './bulletSplash'
import type { FireClouds } from './fireClouds'
import type { GroundFires } from './groundFires'
import { createLongTrail } from './longTrail'
import type { MuzzleKind } from './muzzleBlast'
import type { SolidSmoke } from './quality'
import type { ShipFires } from './shipFires'
import { createSmokeVolume } from './smokeVolume'
import type { VolumeData } from './smokeVolumeData'
import type { Splashes } from './splash'
import { createVolumeFires } from './volumeFires'

/**
 * # 立體的爆炸、火與煙
 *
 * 遊戲與立體特效之間的一層。資料在背景下載；**還沒載好、裝置畫不了、玩家關掉時，每一支都
 * 改走原本的平面版**，呼叫端不必分辨。
 */

const FOLDER = '/volumes', SHEET = '/volumes/bullet-splash.png'
/** 多遠以內、同時幾朵以內的高砲雲用立體的。一整片彈幕全用立體的話，每個像素要穿過上百團 */
const FLAK_REACH = 1500, FLAK_MOST = 60
/** 高砲雲的半徑是砲彈自己帶的散佈半徑的幾倍 */
const FLAK_SIZE = 0.8
/** 基準彈在水面的水柱多高、魚雷的多高，m */
const BOMB_WATER = 48, TORPEDO_WATER = 62
/** 子彈水花的平均高度，m */
const BULLET_WATER = 12
/** 砲口噴火：散開後多寬、煙比黑煙亮幾倍（負的更深） */
const GUN_SIZE = 11, GUN_SHADE = -0.1, NAVAL_SIZE = 14, NAVAL_SHADE = -0.45
/** 有砲口制退器的砲：正前方那一股縮多小、兩側各多大 */
const BRAKED_AHEAD = 0.8, BRAKED_ASIDE = 0.5
/** 殘骸多久沒有再冒火就收掉長煙，s；慢於這個速度（躺在地上燒）改用往上飄的煙，m/s */
const TRAIL_HOLD = 0.4, TRAIL_SLOW = 12
/** 殘骸的長煙：每一段活幾秒、離開火苗之後是原本的幾倍粗。收細是為了拖得長而不多花成本 */
export const TRAIL_LIFE = 10, TRAIL_THIN = 0.7
/** 還在飛的受損飛機：同時幾架、拖的煙是殘骸的幾倍粗、多濃 */
const PLUMES = 64, PLUME_WIDTH = 0.35, PLUME_STRENGTH = 0.6
/** 砲彈命中、砲位被毀這種小爆炸：多遠以內用立體的，m */
const SMALL_REACH = 2500
/** 燒著往下掉的氣球：同時幾顆、多久沒再報就收掉，s */
const BALLOONS = 32, BALLOON_HOLD = 0.5
/** 煙囪與冷卻塔的白煙柱大小 */
const CHIMNEY = 0.6, TOWER = 0.9

export interface SolidEffectsDeps {
  readonly scene: Scene
  readonly renderer: WebGLRenderer
  readonly blast: BlastLightUniforms
  /** 鏡頭的位置，每幀讀它 */
  readonly eye: Vector3
  readonly fireClouds: Pick<FireClouds, 'burst'>
  readonly dirtBursts: Pick<FireClouds, 'burst'>
  readonly splashes: Pick<Splashes, 'emit' | 'step'>
  readonly groundFires: GroundFires
  readonly shipFires: ShipFires
  /** 殘骸的錨點 */
  readonly anchors: Anchors
  readonly wrecks: number
}

type Parts = ReturnType<typeof build>

function build(d: SolidEffectsDeps, data: VolumeData) {
  const volume = createSmokeVolume(data, d.blast, d.eye)
  const bullets = createBulletSplash(new TextureLoader().load(assetUrl(SHEET)))
  const trails = createLongTrail(volume.uniforms.uNoise.value)
  return { volume, bullets, trails, fires: createVolumeFires(volume, d.groundFires, d.shipFires) }
}

/** 在背景執行緒備資料；下載或解壓縮失敗回 `null` */
function fetchData(): Promise<VolumeData | null> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./smokeVolume.worker.ts', import.meta.url), { type: 'module', name: 'smoke-volume' })
    const done = (v: VolumeData | null): void => { worker.terminate(); resolve(v) }
    worker.onmessage = (e: MessageEvent<VolumeData | null>) => done(e.data)
    worker.onerror = () => done(null)
    worker.postMessage(new URL(assetUrl(FOLDER), location.href).href)
  })
}

/** 立體貼圖最長的一邊不能超過裝置的上限 */
function fits(renderer: WebGLRenderer, data: VolumeData): boolean {
  const gl = renderer.getContext() as WebGL2RenderingContext, most = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) as number
  const one = data.metas[0]!, tall = data.metas[data.metas.length - 1]!, cubes = data.metas.length - 1
  return Math.max(one.density * one.columns, one.density * one.frames / one.columns * cubes, tall.tall! * tall.frames / tall.columns) <= most
}

export type SolidEffects = ReturnType<typeof createSolidEffects>

export function createSolidEffects(d: SolidEffectsDeps) {
  const object = new Group()
  object.name = 'solidEffects'
  d.scene.add(object)
  let parts: Parts | null = null, wanted = false, level: Exclude<SolidSmoke, 'off'> = 'medium', loading: Promise<void> | null = null
  const sun = { direction: new Vector3(0, 1, 0), color: null as Color | null, intensity: 1, sky: null as Color | null, ambient: 1 }
  /** 立體的開著而且備好了 */
  const on = (): Parts | null => wanted ? parts : null

  function relight(p: Parts): void {
    for (const l of [p.volume.lighting, p.bullets.lighting, p.trails.lighting]) {
      if (sun.color !== null) l.setLight(sun.direction, sun.color, sun.intensity)
      if (sun.sky !== null) l.setAmbient(sun.sky, sun.ambient)
    }
  }

  async function start(): Promise<void> {
    const data = await fetchData()
    if (data === null || !fits(d.renderer, data)) return
    const p = build(d, data)
    relight(p)
    p.volume.refine(level)
    object.add(p.volume.object, p.bullets.object, p.trails.object)
    parts = p
  }

  let seed = 0
  const aside = new Vector3(), along = new Vector3(), up = new Vector3(0, 1, 0)
  const rest = createBursts()

  // 每一具殘骸的長煙：哪一條、火在機體的哪裡、還能撐幾秒、上一幀在哪
  const trailOf = new Int16Array(d.wrecks).fill(-1), held = new Float64Array(d.wrecks), slow = new Uint8Array(d.wrecks)
  const local = Array.from({ length: d.wrecks }, () => new Vector3()), last = Array.from({ length: d.wrecks }, () => new Vector3())
  const at = new Vector3(), turn = new Quaternion()

  function endTrail(p: Parts, i: number): void {
    if (trailOf[i]! >= 0) p.trails.stop(trailOf[i]!)
    trailOf[i] = -1
  }

  function stepTrails(p: Parts, dt: number): void {
    if (dt <= 0) return
    for (let i = 0; i < d.wrecks; i++) {
      if (held[i]! <= 0) continue
      held[i]! -= dt
      if (held[i]! <= 0 || !d.anchors.frame(i, at, turn)) { held[i] = 0; slow[i] = 0; endTrail(p, i); continue }
      at.add(along.copy(local[i]!).applyQuaternion(turn))
      const fresh = trailOf[i]! < 0 && slow[i] === 0, speed = fresh ? Infinity : at.distanceTo(last[i]!) / dt
      last[i]!.copy(at)
      slow[i] = speed < TRAIL_SLOW ? 1 : 0
      if (slow[i] === 1) { endTrail(p, i); continue }
      if (trailOf[i]! < 0) trailOf[i] = p.trails.start(1, TRAIL_LIFE, TRAIL_THIN)
      p.trails.advance(trailOf[i]!, at.x, at.y, at.z, 1)
    }
  }

  // 還在飛的受損飛機：每一架用哪一條、這一幀有沒有報位置
  const plumeOf = new Int16Array(PLUMES).fill(-1), fed = new Uint8Array(PLUMES)

  /** 沒再報位置的就收掉，已經拖出來的留在原地慢慢散 */
  function stepPlumes(p: Parts, dt: number): void {
    if (dt <= 0) return
    for (let i = 0; i < PLUMES; i++) {
      if (plumeOf[i]! >= 0 && fed[i] === 0) { p.trails.stop(plumeOf[i]!); plumeOf[i] = -1 }
      fed[i] = 0
    }
  }

  // 燒著往下掉的氣球：每一顆用哪一條、還能撐幾秒
  const balloonOf = new Int16Array(BALLOONS).fill(-1), balloonHeld = new Float64Array(BALLOONS)

  function stepBalloons(p: Parts, dt: number): void {
    for (let i = 0; i < BALLOONS; i++) {
      if (balloonOf[i]! < 0 || (balloonHeld[i]! -= dt) > 0) continue
      p.trails.stop(balloonOf[i]!)
      balloonOf[i] = -1
    }
  }

  // 白煙柱：廠區的煙囪開場就在冒，不必從頭長起來。`steamOf` 是每個地面目標的那一根
  let stacks = false
  const steamOf: number[] = []

  function reset(): void {
    trailOf.fill(-1); held.fill(0); slow.fill(0); plumeOf.fill(-1); fed.fill(0); balloonOf.fill(-1)
    stacks = false
    steamOf.length = 0
    if (parts === null) return
    parts.volume.reset(); parts.bullets.reset(); parts.trails.reset(); parts.fires.reset()
  }

  return {
    object,
    get active(): boolean { return on() !== null },
    get parts(): Parts | null { return parts },
    /** 玩家的選擇。關掉時已經在空中的收掉，之後走平面版；換檔次時空中的照留 */
    choose(value: SolidSmoke): void {
      if (value === 'off') {
        if (wanted) reset()
        wanted = false
        return
      }
      wanted = true
      level = value
      parts?.volume.refine(value)
    },
    /** 下載並備好。只做一次；失敗就一直用平面版 */
    load(): Promise<void> { return wanted ? loading ??= start() : Promise.resolve() },
    /** 載入畫面後面先畫一次：貼圖上傳與著色器都在這裡做完。回傳收拾的函式，畫完呼叫 */
    rehearse(camera: Camera): () => void {
      const p = on()
      if (p === null) return reset
      camera.updateMatrixWorld(true)
      camera.getWorldDirection(along).multiplyScalar(80).add(camera.position)
      p.volume.fire(along.x, along.y, along.z, 0, 0, 0, 14, 1)
      // 先燒過 4 秒：飄出來的煙朵走另外兩支著色器，也要先畫到
      p.volume.burn(along.x, along.y - 20, along.z, 0.5, 10, 1, 4)
      p.volume.step(0.5)
      p.volume.prepare(d.renderer, d.scene, camera)
      return reset
    },
    /** 主畫面之前每幀一次 */
    prepare(camera: Camera): void {
      const p = on()
      object.visible = p !== null
      if (p === null) return
      p.bullets.arrange(camera.position.x, camera.position.y, camera.position.z)
      p.trails.arrange(camera.position)
      p.volume.prepare(d.renderer, d.scene, camera)
    },
    step(dt: number): void {
      const p = on()
      if (p === null) return
      stepTrails(p, dt); stepPlumes(p, dt); stepBalloons(p, dt)
      p.volume.step(dt); p.bullets.step(dt); p.trails.step(dt)
    },
    reset,
    lighting: {
      setLight(direction: Vector3, color: Color, intensity: number): void {
        sun.direction.copy(direction); sun.color = color; sun.intensity = intensity
        if (parts !== null) relight(parts)
      },
      setAmbient(sky: Color, intensity: number): void {
        sun.sky = sky; sun.ambient = intensity
        if (parts !== null) relight(parts)
      },
    },

    /** 油料的火球與黑煙。參數同 `FireClouds.burst` */
    fire: { burst(...a: Parameters<FireClouds['burst']>): void { const p = on(); if (p !== null) p.volume.fire(...a); else d.fireClouds.burst(...a) } } satisfies Pick<FireClouds, 'burst'>,
    /** 炸彈落地掀起的土 */
    soil: { burst(...a: Parameters<FireClouds['burst']>): void { const p = on(); if (p !== null) p.volume.burst(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7]); else d.dirtBursts.burst(...a) } } satisfies Pick<FireClouds, 'burst'>,

    /** 小爆炸（砲彈命中、砲位被毀）。太遠或立體的沒開回 false，呼叫端放平面的 */
    small(x: number, y: number, z: number, radius: number): boolean {
      const p = on()
      if (p === null || (x - d.eye.x) ** 2 + (y - d.eye.y) ** 2 + (z - d.eye.z) ** 2 > SMALL_REACH * SMALL_REACH) return false
      p.volume.pop(x, y, z, radius, ++seed)
      return true
    },

    /** 久燒的煙柱，每隔一小段時間報一次（見 `VolumeFires` 的 `keep`）。回 false 時呼叫端放平面的 */
    smolder(x: number, y: number, z: number, age: number): boolean {
      const p = on()
      return p !== null && p.fires.keep(x, y, z, age)
    },

    /** 第 `i` 顆氣球燒著往下掉，(x, y, z) 是現在的位置。回 false 時呼叫端放平面的煙 */
    balloon(i: number, x: number, y: number, z: number): boolean {
      const p = on()
      if (p === null || i < 0 || i >= BALLOONS) return false
      if (balloonOf[i]! < 0) balloonOf[i] = p.trails.start()
      balloonHeld[i] = BALLOON_HOLD
      p.trails.advance(balloonOf[i]!, x, y, z, 1)
      return true
    },

    /** 炸彈或魚雷在水裡炸開的水柱。`scale` 是相對基準彈的尺度。回 false 時呼叫端放平面的 */
    splash(x: number, y: number, z: number, scale: number, torpedo: boolean, n: number): boolean {
      const p = on()
      if (p === null) return false
      p.volume.splash(x, y, z, (torpedo ? TORPEDO_WATER : BOMB_WATER) * scale, n)
      return true
    },

    /** 大砲開火的火與煙。回 false 時呼叫端放平面的 */
    muzzle(x: number, y: number, z: number, dx: number, dy: number, dz: number, scale: number, kind: MuzzleKind): boolean {
      const p = on()
      if (p === null) return false
      const naval = kind === 'naval', size = naval ? NAVAL_SIZE : GUN_SIZE * scale, shade = naval ? NAVAL_SHADE : GUN_SHADE
      p.volume.muzzle(x, y, z, dx, dy, dz, kind === 'braked' ? size * BRAKED_AHEAD : size, ++seed, shade)
      if (kind !== 'braked') return true
      // 砲口制退器把一部分火藥氣體往左右兩側、略往後導
      along.set(dx, dy, dz)
      for (let side = -1; side <= 1; side += 2) {
        aside.crossVectors(along, up).normalize().multiplyScalar(side).addScaledVector(along, -0.15).normalize()
        p.volume.muzzle(x, y, z, aside.x, aside.y, aside.z, size * BRAKED_ASIDE, ++seed, shade)
      }
      return true
    },

    /** 高砲炸開。近的放立體的，回傳其餘要用平面版放的 */
    flak(events: BurstEvents): BurstEvents {
      const p = on()
      if (p === null) return events
      clearBursts(rest)
      let room = FLAK_MOST - p.volume.flakAlive
      for (let e = 0; e < events.count; e++) {
        const x = events.x[e]!, y = events.y[e]!, z = events.z[e]!
        const far = (x - d.eye.x) ** 2 + (y - d.eye.y) ** 2 + (z - d.eye.z) ** 2
        if (room > 0 && far < FLAK_REACH * FLAK_REACH) { room--; p.volume.flak(x, y, z, events.smoke[e]! * FLAK_SIZE, ++seed) }
        else pushBurst(rest, x, y, z, events.team[e]!, events.radius[e]!, events.damage[e]!, events.smoke[e]!, events.blast[e]!, events.shake[e]!)
      }
      return rest
    },

    /** 子彈打在水面。介面同平面的水柱池 */
    splashes: {
      emit(events: ImpactEvents, heightAt: (x: number, z: number, t: number) => number, time: number): void {
        const p = on()
        if (p === null) { d.splashes.emit(events, heightAt, time); return }
        for (let e = 0; e < events.count; e++) {
          const o = e * IMPACT_STRIDE, x = events.data[o]!, z = events.data[o + 2]!
          p.bullets.emit(x, heightAt(x, z, time), z, BULLET_WATER * (0.45 + 0.75 * hash01(++seed * 13 + 5)))
        }
      },
      step(dt: number): void { d.splashes.step(dt) },
    },

    /** 殘骸 `i` 的引擎在燒，(x, y, z) 是機體座標。回 false 時呼叫端放往上飄的煙 */
    trail(i: number, x: number, y: number, z: number): boolean {
      if (on() === null || i < 0 || i >= d.wrecks) return false
      local[i]!.set(x, y, z)
      held[i] = TRAIL_HOLD
      return slow[i] === 0
    },

    /** 還在飛的第 `i` 架在拖煙，每幀報一次引擎的世界座標。回 false 時呼叫端放平面的 */
    plume(i: number, x: number, y: number, z: number, burning: boolean): boolean {
      const p = on()
      if (p === null || i < 0 || i >= PLUMES) return false
      if (plumeOf[i]! < 0) plumeOf[i] = p.trails.start(PLUME_WIDTH)
      fed[i] = 1
      p.trails.advance(plumeOf[i]!, x, y, z, PLUME_STRENGTH, burning)
      return true
    },

    /** 每幀一次，排在兩支火點的 step 之前。回傳哪些火點不必再冒平面的煙 */
    fires(ships: readonly Ship[], dt: number): { ground: Uint8Array; ship: Uint8Array } | undefined {
      const p = on()
      if (p === null) return undefined
      p.fires.sync(ships, dt)
      return p.fires.covered
    },

    /** 廠區的白煙。回 false 時呼叫端放平面的 */
    steam(targets: readonly GroundTarget[], terrain: TerrainKind): boolean {
      const p = on()
      if (p === null) return false
      if (!stacks) {
        stacks = true
        if (terrain === 'leuna') for (const s of PLANT_STACKS) p.volume.steam(s.x, s.y, s.z, CHIMNEY, ++seed)
      }
      for (let k = 0; k < targets.length; k++) {
        const t = targets[k]!, tower = t.unit.id === 'coolingTower'
        if (!tower && t.unit.id !== 'chimney') continue
        const i = steamOf[k]
        if (i === undefined) steamOf[k] = t.alive ? p.volume.steam(t.position.x, t.impactY, t.position.z, tower ? TOWER : CHIMNEY, ++seed) : -1
        else if (i >= 0 && !t.alive) { p.volume.feed(i, 0); steamOf[k] = -1 }
      }
      return true
    },
  }
}
