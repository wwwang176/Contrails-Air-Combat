import '../render/heightFogInstall'
import {
  BufferGeometry, Color, Float32BufferAttribute, LineBasicMaterial, LineSegments, MeshBasicMaterial, TextureLoader, Vector3,
  type InstancedMesh, type Mesh, Raycaster,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createCameraShake } from '../camera/cameraShake'
import { assetUrl } from '../core/asset'
import {
  BLAST_PACE, WATER_BLAST, createBlastSmoke, createDust, createEmberSmoke, createFireGlow, createWaterMist,
  emitEmber, emitMist, type BlastPools,
} from '../render/blast'
import { createBlastLights } from '../render/blastLights'
import { createBlastPresentation } from '../render/blastPresentation'
import { createBlastSparks } from '../render/blastSparks'
import { createCameraSmoke } from '../render/cameraSmoke'
import { BLAST_DEBRIS_COLOR, DEBRIS_CAPACITY, createDebris } from '../render/debris'
import { createDirtImpacts } from '../render/dirtImpact'
import { createEffectStepper } from '../render/effectStepper'
import { createFireball } from '../render/fireball'
import { DIRT_BURST_TEXTURES, DIRT_LOOK, FIRE_CLOUD_TEXTURES, createFireClouds } from '../render/fireClouds'
import { createFirePuff } from '../render/firePuff'
import { createTexturedFireChunks } from '../render/fireSurface'
import { createFlakBursts } from '../render/flakBursts'
import { syncGlowGains } from '../render/glowGain'
import { createGroundFires, lightGroundFire, stepGroundFires } from '../render/groundFires'
import { createMuzzleBlast } from '../render/muzzleBlast'
import { fieldInnerFor, fineRiverFor, readQuality } from '../render/quality'
import { createScene } from '../render/scene'
import { createShipFireSmoke, createSteam } from '../render/smoke'
import { addSmokeLighting } from '../render/smokeLighting'
import { createSmokeTrails } from '../render/smokeTrails'
import { createSparks } from '../render/sparks'
import { createSplashes } from '../render/splash'
import { WATER_COLOR, createSpray } from '../render/spray'
import { createTerrain, preloadTerrainScenery, type Terrain } from '../render/terrain'
import { applyTimeOfDay, paletteOf, type TimeOfDay } from '../render/timeOfDay'
import { CLOUD_ATLAS_URL, cloudColorOf, createClouds, scatterClouds, type CloudSpec } from '../render/clouds'
import { skySun } from '../render/sky'
import { createCloudSolid } from './cloudSolid'
import { JET_RISE, createWaterJets } from '../render/waterJets'
import {
  WRECK_FIRE_SCALE, WRECK_FIRE_SMOKE_COLOR, WRECK_FIRE_SMOKE_COLOR_2, WRECK_FIRE_SMOKE_SCALE, WRECK_DRAG, WRECK_TERMINAL, createWrecks,
} from '../render/wrecks'
import { createSmokeVolume, FLAT } from './smokeFlat'
import { buildAircraft, preloadAircraftModels } from '../render/geometry/buildAircraft'
import { F6F5 } from '../specs/f6f5'
import { prepareVolumeData } from '../render/smokeVolumeData'
import { createBulletSplash } from '../render/bulletSplash'
import { createLongTrail } from '../render/longTrail'
import { createGroundModels, type GroundModels } from '../render/groundTargets'
import { preloadGroundModels } from '../render/geometry/ground'
import { createGroundTarget, type GroundTarget } from '../world/groundTargets'
import { groundCannonScale } from '../render/muzzleBlast'
import { gunMountMuzzle } from '../weapons/gunMount'
import { SMOKE_WIND } from '../render/wind'
import { emitFlakBursts } from '../render/flakBursts'
import { hash01 } from '../core/hash'
import { FIRE_SECONDS } from '../render/shipFires'
import { preloadShipModels } from '../render/shipAssets'
import { createShipModels, type ShipModels } from '../render/ships'
import { SHIP_CLASSES, createShip, type Ship } from '../world/ships'
import { createGroundBattery, createShipGuns } from '../world/shipGuns'
import { clearImpacts, createImpacts, pushImpact } from '../world/events'
import { clearKills, createKills, pushKill } from '../world/kills'

/**
 * 爆炸試驗場：自己選種類、發射、轉視角、定格。只留本機。
 *
 * 池子、爆炸呈現與每幀推進都是遊戲的那幾支，所以看到的就是遊戲裡的樣子。
 * 格線與土色兩個旋鈕是在這一頁把著色器補幾行，不影響遊戲。
 *
 * 進入方式：/tools/effects-lab.html
 */

type Kind = 'burn' | 'steam' | 'air' | 'land' | 'ship' | 'water' | 'torpedo' | 'strafe' | 'flak' | 'trail' | 'battery' | 'armour' | 'broadside' | 'cloud'
const KINDS: readonly [Kind, string][] = [
  ['burn', '持續燃燒'], ['steam', '煙囪白煙'], ['land', '炸陸地'], ['ship', '炸船'], ['air', '空中擊墜'], ['water', '炸水面'], ['torpedo', '魚雷'],
  ['strafe', '機槍打水面'], ['flak', '高砲黑煙'], ['trail', '墜機長煙'], ['battery', '高砲'], ['armour', '戰車・反坦克砲'], ['broadside', '艦砲'], ['cloud', '積雲'],
]
/** 空中擊墜離地多高，m */
const AIR_HEIGHT = 250
/** 墜機長煙：從離地多高、多快開始掉，鏡頭看多高。掉的方式與遊戲的殘骸相同 */
const FALL = { from: 800, speed: 130, look: 560, away: 900 } as const
/** 一枚基準彈（500 lb）與基準魚雷的爆心傷害 */
const BOMB_DAMAGE = 9000, TORPEDO_DAMAGE = 15000

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('scene')
const ctx = createScene(canvas, 'noon', { effects: true })
if (ctx.hdr !== null) syncGlowGains(ctx.hdr.options.bloom)
const sun = ctx.lights.sun, hemi = ctx.lights.hemi
await preloadTerrainScenery('farmland')

const add = <T extends { object: Parameters<typeof ctx.scene.add>[0] }>(p: T): T => { ctx.scene.add(p.object); return p }
const texture = (url: string) => new TextureLoader().load(assetUrl(url))
const smokeTexture = texture('/textures/smoke.png')

// ── 池子：建立與加進場景的先後照 main.ts ──
const sparks = add(createSparks()), blastSparks = add(createBlastSparks()), splashes = add(createSplashes())
const cameraSmoke = createCameraSmoke(smokeTexture)
if (ctx.hdr !== null) cameraSmoke.attach(ctx.scene)
const flakBursts = add(createFlakBursts(undefined, smokeTexture))
const dirt = createDirtImpacts(undefined, smokeTexture)
for (const p of Object.values(dirt.pools)) ctx.scene.add(p.object)
const blastLights = add(createBlastLights())
const fireball = add(createFireball())
const shipFireSmoke = createShipFireSmoke(undefined, smokeTexture)
const lit = (p: Parameters<typeof addSmokeLighting>[0], ambient?: number) =>
  addSmokeLighting(p, sun.position, sun.color, sun.intensity, ambient, blastLights.smokeUniforms)
const shipFireLighting = lit(shipFireSmoke)
const wreckFireSmoke = add(createShipFireSmoke(undefined, smokeTexture, WRECK_FIRE_SMOKE_COLOR, WRECK_FIRE_SMOKE_COLOR_2))
add(shipFireSmoke)
const steam = add(createSteam(undefined, smokeTexture)), spray = add(createSpray(WATER_COLOR))
const groundFires = createGroundFires(), debris = createDebris()
const blastChunks = add(createTexturedFireChunks(BLAST_PACE, (x, y, z, vx, vy, vz, d, slot) => {
  emitEmber(blastEmber, slot, x, y, z, vx, vy, vz, d)
}))
const blastGlow = add(createFireGlow(undefined, BLAST_PACE))
const blastEmber = add(createEmberSmoke(undefined, BLAST_PACE, smokeTexture))
const muzzleBlast = add(createMuzzleBlast(blastEmber))
const blastSmoke = add(createBlastSmoke(undefined, BLAST_PACE, smokeTexture))
const emberLighting = lit(blastEmber, 0), smokeLighting = lit(blastSmoke, 0)
const debrisTrails = add(createSmokeTrails(DEBRIS_CAPACITY, blastLights.smokeUniforms))
const fireClouds = add(createFireClouds(
  texture(FIRE_CLOUD_TEXTURES[0]), texture(FIRE_CLOUD_TEXTURES[1]), blastLights.smokeUniforms,
))
const dirtBursts = add(createFireClouds(
  texture(DIRT_BURST_TEXTURES[0]), texture(DIRT_BURST_TEXTURES[1]), blastLights.smokeUniforms, DIRT_LOOK,
))
/** 立體煙的試作。`solid` 時土柱與火球改走這一份 */
const volume = add(createSmokeVolume(await prepareVolumeData('/volumes'), blastLights.smokeUniforms, ctx.camera.position))
let solid = true
const bullets = add(createBulletSplash(texture('/volumes/bullet-splash.png')))
const trails = add(createLongTrail(volume.uniforms.uNoise.value))
SMOKE_WIND.x = 2
// ── 積雲：貼片版是遊戲現在的雲，立體版只在這一頁 ──
const flatClouds = add(createClouds(texture(CLOUD_ATLAS_URL), 4096, skySun(ctx.sky)))
const solidClouds = createCloudSolid()
ctx.scene.add(solidClouds.object)
/** 雲底離地多高、單朵的半徑，m */
const CLOUD_BASE = 700, CLOUD_RADIUS = 120
const CLOUD_COUNTS = ['one', 'group', 'field', 'layer'] as const
type CloudView = 'flat' | 'solid' | 'both'
let cloudView: CloudView = 'solid', cloudCount: 'one' | 'group' | 'field' | 'layer' = 'one', piercing = false
let piercer: ReturnType<typeof buildAircraft>['group'] | null = null
function cloudLight(): void {
  const p = paletteOf(tod, 'farmland'), sky = new Color(p.hemiSky).multiplyScalar(0.5 * p.hemiIntensity).add(new Color(p.ambientColor).multiplyScalar(p.ambientIntensity))
  solidClouds.light({
    dir: new Vector3(...p.sunDir).normalize(), sun: new Color(p.sunColor).multiplyScalar(0.8 * Math.min(1, p.sunIntensity / 2.2)), sky,
    ground: sky.clone().multiplyScalar(0.62),
  })
}
function showClouds(): void {
  const on = kind === 'cloud', y = origin.y + CLOUD_BASE, { x, z } = origin
  solidClouds.object.visible = on && cloudView !== 'flat'
  if (piercer !== null) piercer.visible = on && piercing
  if (!on) { flatClouds.clear(); return }
  cloudLight()
  const colour = cloudColorOf(paletteOf(tod, 'farmland'), new Color()), both = cloudView === 'both', aside = !both ? 0 : cloudCount === 'one' ? 190 : cloudCount === 'group' ? 480 : 0
  const list: CloudSpec[] = cloudCount === 'one' ? [{ x, y, z, radius: CLOUD_RADIUS }]
    : cloudCount === 'group' ? [[0, 0, 0, 120], [210, 20, -90, 95], [-230, -10, -160, 140], [60, 15, -330, 110], [-120, 5, 210, 80], [330, 0, 150, 100]].map(([a, b, c, radius]) => ({ x: x + a!, y: y + b!, z: z + c!, radius: radius! }))
      : [{ x, y, z, radius: CLOUD_RADIUS }, ...scatterClouds({ x, z, inner: 250, outer: 6000, yMin: y - 100, yMax: y + 250, rMin: 60, rMax: 140, count: 80, seed: 5 })]
  solidClouds.layer(cloudCount === 'layer' ? { y, radius: 500 } : null)
  if (cloudCount === 'layer') { solidClouds.set([]); flatClouds.clear(); return }
  // 兩種不能疊在一起：貼片會先佔住前後位置，後面的立體雲被挖出洞。整片天空是左半貼片、右半立體
  const halved = both && cloudCount === 'field', half = (side: number): CloudSpec[] => halved ? list.filter((c) => (c.x - x) * side > c.radius * 1.6) : list
  solidClouds.set(half(1).map((c) => ({ ...c, x: c.x + aside })))
  if (cloudView === 'solid') flatClouds.clear(); else flatClouds.set(half(-1).map((c) => ({ ...c, x: c.x - aside })), colour)
}
async function pierce(on: boolean): Promise<void> {
  piercing = on
  if (on && piercer === null) {
    await preloadAircraftModels()
    piercer = buildAircraft(F6F5).group
    ctx.scene.add(piercer)
    solidClouds.fly(piercer)
  }
  showClouds()
}
/** 來回穿過雲的中段，一趟 8 秒 */
function flyPiercer(): void {
  if (piercer === null || !piercer.visible) return
  const t = (elapsed / 8) % 2, back = t > 1, along = (back ? 2 - t : t) * 2 - 1
  piercer.position.set(origin.x + along * 260, origin.y + CLOUD_BASE + 45, origin.z + 10)
  piercer.rotation.set(0, back ? Math.PI / 2 : -Math.PI / 2, 0)
}
const soil: Pick<typeof dirtBursts, 'burst'> = { burst: (...a) => { (solid ? volume : dirtBursts).burst(...a) } }
const blaze: Pick<typeof fireClouds, 'burst'> = { burst: (...a) => { if (solid) volume.fire(...a); else fireClouds.burst(...a) } }
const blastDust = add(createDust(undefined, BLAST_PACE, smokeTexture))
const blastMist = add(createWaterMist(undefined, BLAST_PACE, smokeTexture))
const blastJets = add(createWaterJets({
  capacity: 256, life: 1.5 * BLAST_PACE, rise: JET_RISE, alphaFrom: 0.8,
  onFade: (x, y, z, height, radius, slot) => {
    emitMist(blastMist, slot, WATER_BLAST.mistPerJet, WATER_BLAST.mistSize, x, y, z, height, radius)
  },
}))
ctx.scene.add(debris.object)
const wrecks = createWrecks(1, () => {})
const BLAST_POOLS: BlastPools = {
  fireball: blastChunks, smoke: blastSmoke, dust: blastDust, spray, splashEvents: createImpacts(), glow: blastGlow, jets: blastJets,
}
const presentation = createBlastPresentation({
  BLAST_POOLS, cameraPosition: ctx.camera.position, cameraShake: createCameraShake(),
  blastLights, muzzleBlast, blastSparks, debris, groundFires, fireClouds: blaze, dirtBursts: soil,
})
const stepEffects = createEffectStepper({
  sparks, dirt, blastSparks, wrecks, debris, debrisTrails, spray, BLAST_POOLS,
  emitWreckFirePuff: createFirePuff(BLAST_POOLS, wreckFireSmoke, WRECK_FIRE_SCALE, WRECK_FIRE_SMOKE_SCALE, wrecks.anchors),
  splashes, fireball, steam, shipFireSmoke, wreckFireSmoke, blastJets, blastChunks, blastGlow, muzzleBlast,
  blastEmber, blastSmoke, blastDust, blastMist, flakBursts, blastLights, fireClouds, dirtBursts,
})
const emitFirePuff = createFirePuff(BLAST_POOLS, shipFireSmoke)
const POOLS: readonly { reset(): void }[] = [
  blastSparks, blastLights, fireball, shipFireSmoke, wreckFireSmoke, spray, groundFires, debris, blastChunks, blastGlow,
  blastEmber, blastSmoke, debrisTrails, fireClouds, dirtBursts, volume, bullets, trails, flakBursts, blastDust, blastMist, blastJets, splashes,
]

// ── 這一頁才有的格線與土色 ──
const grid = { value: 0 }, dark = { value: 1 }, contrast = { value: 0 }
function tweak(mesh: InstancedMesh, soil: boolean): void {
  const material = mesh.material as MeshBasicMaterial, base = material.onBeforeCompile, key = material.customProgramCacheKey
  material.onBeforeCompile = (s, renderer): void => {
    base.call(material, s, renderer)
    Object.assign(s.uniforms, { uGrid: grid, uDark: dark, uContrast: contrast })
    const end = s.fragmentShader.lastIndexOf('}')
    s.fragmentShader = s.fragmentShader.slice(0, end).replace('void main() {', `
      uniform float uGrid; uniform float uDark; uniform float uContrast;
      void main() {`)
      .replace('diffuseColor.a = max(cover', `${soil ? 'diffuseColor.rgb *= uDark * mix(1.0, 0.4 + 2.4 * sunlit, uContrast);' : ''}
        diffuseColor.a = max(cover`) + `
      if (uGrid > 0.5) {
        vec2 q = (vCloudAt * mix(vCloudFrame.z, vCloudFrame.w, vCloudMix.x) - vec2(0.0, mix(vCloudView.z, vCloudView.w, vCloudView.y)) + 0.5) * 8.0;
        vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q);
        float inside = step(-0.05, min(q.x, q.y)) * step(max(q.x, q.y), 8.05);
        float line = (1.0 - smoothstep(0.6, 1.4, min(g.x, g.y))) * inside;
        float rim = (1.0 - smoothstep(0.0, 0.07, min(min(q.x, q.y), min(8.0 - q.x, 8.0 - q.y)))) * inside;
        gl_FragColor = mix(gl_FragColor, vec4(1.0, 0.85, 0.1, 1.0), max(line * 0.45, rim) * step(0.01, vCloudAlpha));
      }
    }`
  }
  material.customProgramCacheKey = () => `${key.call(material)}-lab`
}
tweak(dirtBursts.object, true)
tweak(fireClouds.object, false)

// ── 地形：田地與海各一份，照種類換 ──
const lands: Partial<Record<'farmland' | 'sea', Terrain>> = {}
let terrain!: Terrain
let tod: TimeOfDay = 'noon'
let elapsed = 100
let cage: LineSegments[] = []
const origin = new Vector3()
const heightAt = (x: number, z: number): number => terrain.heightAt(x, z, elapsed)

function useTerrain(name: 'farmland' | 'sea'): void {
  if (terrain !== undefined) ctx.scene.remove(terrain.object)
  terrain = lands[name] ??= createTerrain(name, {
    renderer: ctx.renderer, fieldInner: fieldInnerFor(readQuality()), fineRiver: fineRiverFor(readQuality()),
  })
  ctx.scene.add(terrain.object)
  applyTimeOfDay(ctx, terrain, tod, name)
  origin.set(SPOT.x, 0, SPOT.z)
  origin.y = name === 'sea' ? 0 : heightAt(origin.x, origin.z)
  syncLight()
  buildCage()
}
/** 田地上一塊沒有樹的空地 */
const SPOT = { x: 0, z: 230 }

function syncLight(): void {
  for (const l of [fireClouds.lighting, dirtBursts.lighting, volume.lighting, debrisTrails.lighting, bullets.lighting, trails.lighting]) l.setAmbient(hemi.color, hemi.intensity)
  for (const l of [fireClouds.lighting, dirtBursts.lighting, volume.lighting, debrisTrails.lighting, bullets.lighting, trails.lighting, shipFireLighting, emberLighting, smokeLighting]) {
    l.setLight(sun.position, sun.color, sun.intensity)
  }
}

/** 地面每格 10 m、中央豎線每刻度 10 m */
function buildCage(): void {
  for (const o of cage) { ctx.scene.remove(o); o.geometry.dispose() }
  const line = (v: number[], color: number, onTop: boolean): LineSegments => {
    const o = new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(v, 3)),
      new LineBasicMaterial({ color, transparent: true, depthTest: !onTop, fog: false }))
    o.frustumCulled = false
    o.renderOrder = onTop ? 999 : 0
    o.visible = grid.value > 0
    ctx.scene.add(o)
    return o
  }
  const floor: number[] = [], { x, z } = origin, sea = atSea()
  const put = (a: number, b: number): void => {
    floor.push(x + a * 10, (sea ? 1.5 : heightAt(x + a * 10, z + b * 10)) + 0.5, z + b * 10)
  }
  for (let i = -5; i <= 5; i++) for (let j = -5; j < 5; j++) { put(i, j); put(i, j + 1); put(j, i); put(j + 1, i) }
  const y = origin.y + (airborneKind() ? AIR_HEIGHT - 50 : 0), pole = [x, y, z, x, y + 100, z]
  for (let k = 1; k <= 10; k++) pole.push(x - 3, y + k * 10, z, x + 3, y + k * 10, z, x, y + k * 10, z - 3, x, y + k * 10, z + 3)
  cage = [line(floor, 0xffffff, false), line(pole, 0x30e0ff, true)]
}

// ── 船：選到才載入 ──
const SHIPS = {
  essex: { length: 250, width: 28 }, wichita: { length: 180, width: 16 }, fletcher: { length: 110, width: 9 },
} as const
type Hull = keyof typeof SHIPS
let hull: Hull = 'essex'
const fleet: Partial<Record<Hull, { ships: Ship[]; models: ShipModels }>> = {}
const ray = new Raycaster(), DOWN = new Vector3(0, -1, 0)
function airborneKind(): boolean { return kind === 'air' || kind === 'flak' || kind === 'trail' }
function atSea(): boolean { return kind === 'water' || kind === 'torpedo' || afloat() || kind === 'strafe' }
function afloat(): boolean { return kind === 'ship' || kind === 'broadside' }
/** 地上的砲。`count` 決定幾門開火 */
const GUNS = { battery: ['flakHeavy', 'usFlakHeavy'], armour: ['tank', 'panzer4', 'atGun', 'usTank', 'tiger'] } as const
type GunRow = keyof typeof GUNS
const rows: Partial<Record<GunRow, { targets: GroundTarget[]; models: GroundModels }>> = {}
/** 高砲的砲口朝天多高 */
const GUN_LIFT = 50 * Math.PI / 180
function gunRow(): GunRow | null { return kind === 'battery' || kind === 'armour' ? kind : null }
async function showGuns(row: GunRow): Promise<void> {
  await preloadGroundModels()
  if (rows[row] === undefined) {
    const units = GUNS[row]
    const targets = Array.from({ length: 12 }, (_, i) => {
      const t = createGroundTarget(i, units[i % units.length]!, 'red', SPOT.x + ((i % 2 ? 1 : -1) * Math.ceil(i / 2)) * 16, SPOT.z + (i % 3) * 5, -Math.PI / 2)
      t.position.y = heightAt(t.position.x, t.position.z)
      if (row === 'battery') t.guns = createGroundBattery()
      for (const g of t.guns) { g.aim.set(0, Math.sin(GUN_LIFT), -Math.cos(GUN_LIFT)); g.muzzleYaw = 0 }
      return t
    })
    rows[row] = { targets, models: createGroundModels(targets) }
    ctx.scene.add(rows[row].models.object)
  }
  const { targets, models } = rows[row]
  models.object.visible = kind === row
  models.update(targets, ctx.camera.position, 1)
  models.object.updateMatrixWorld(true)
}
async function showShip(): Promise<void> {
  for (const f of Object.values(fleet)) f.models.object.visible = false
  for (const id of ['battery', 'armour'] as const) if (rows[id]) rows[id].models.object.visible = kind === id
  const row = gunRow()
  if (row !== null) { await showGuns(row); return }
  if (!afloat()) return
  const id = hull
  if (fleet[id] === undefined) {
    await preloadShipModels([id])
    const ship = createShip(0, SHIP_CLASSES[id], 'red', SPOT.x, SPOT.z, -Math.PI / 2, 0)
    ship.guns = createShipGuns(ship.cls)
    fleet[id] ??= { ships: [ship], models: createShipModels([ship]) }
    ctx.scene.add(fleet[id].models.object)
  }
  const { ships, models } = fleet[id]
  models.object.visible = afloat() && hull === id
  models.update(ships, () => {}, 0, undefined, ctx.camera.position)
  models.object.updateMatrixWorld(true)
}
/** 炸彈從上面落下來，第一個碰到的地方 */
function deckAt(x: number, z: number): number {
  const f = fleet[hull]
  if (f === undefined) return 0
  ray.set(new Vector3(x, 200, z), DOWN)
  return ray.intersectObject(f.models.object, true).find((h) => (h.object as Mesh).isMesh)?.point.y ?? 0
}

// ── 發射 ──
let kind: Kind = 'land', count = 1, speed = 1, fires = true
let since = Infinity, shot = 1
const bombs = createImpacts(), torpedoes = createImpacts(), kills = createKills(16)

const spots: { x: number; y: number; z: number; n: number }[] = []
/** 水柱。魚雷的火被水蓋住，只留一瞬間的閃光 */
function splash(torpedo: boolean): void {
  const power = Math.cbrt(Number($<HTMLInputElement>('power').value))
  for (const s of spots) {
    volume.splash(s.x, 0, s.z, (torpedo ? 62 : 48) * power, s.n)
    blastLights.flash(s.x, 2, s.z, power, ctx.camera.position)
  }
}

/** 還沒打到水面的子彈、還沒炸的高砲、正在往下掉的飛機 */
const hits: { x: number; z: number; at: number }[] = [], shells: { x: number; y: number; z: number; at: number }[] = []
const planes: { x: number; y: number; z: number; vx: number; vy: number; vz: number; turn: number; trail: number; puff: number; n: number; age: number }[] = []
const wreckPuff = createFirePuff(BLAST_POOLS, wreckFireSmoke, WRECK_FIRE_SCALE, WRECK_FIRE_SMOKE_SCALE)
const splashed = createImpacts()
const bursts = { count: 0, x: [0], y: [0], z: [0], smoke: [0] }
const blasts: { x: number; y: number; z: number; dx: number; dy: number; dz: number; size: number; shade: number; at: number }[] = []
const BRAKED: readonly string[] = ['atGun', 'panzer4', 'tiger']
const mouth = new Vector3(), aside = new Vector3(), barrel = new Vector3(), UP = new Vector3(0, 1, 0), RIGHT = new Vector3(1, 0, 0)
/** 每門砲三輪，各門錯開一點 */
function shoot(k: number, size: number, shade: number, braked = false): void {
  for (let round = 0; round < 3; round++) {
    const at = round * 3 + hash01(shot * 31 + k * 7 + round) * 0.8
    blasts.push({ x: mouth.x, y: mouth.y, z: mouth.z, dx: barrel.x, dy: barrel.y, dz: barrel.z, size: braked ? size * 0.8 : size, shade, at })
    if (braked) for (const side of [-1, 1]) {
      // 砲口制退器把一部分火藥氣體往左右兩側、略往後導
      aside.crossVectors(barrel, UP).normalize().multiplyScalar(side).addScaledVector(barrel, -0.15).normalize()
      blasts.push({ x: mouth.x, y: mouth.y, z: mouth.z, dx: aside.x, dy: aside.y, dz: aside.z, size: size * 0.5, shade, at })
    }
  }
}
/** 會持續一段時間的發射 */
function launch(): void {
  const r = (k: number): number => hash01(shot * 977 + k)
  if (kind === 'strafe') for (let g = 0; g < count; g++) for (let i = 0; i < 90; i++) {
    const k = g * 400 + i * 4, t = i / 45
    hits.push({ x: origin.x - 70 + t * 70 + (r(k) - 0.5) * 7, z: origin.z + (g - (count - 1) / 2) * 25 + (i % 2 ? 2.2 : -2.2) + (r(k + 1) - 0.5) * 5, at: t + r(k + 2) * 0.05 + g * 0.15 })
  }
  if (kind === 'flak') for (let i = 0; i < count * 6; i++) {
    shells.push({ x: origin.x + (r(i * 4) - 0.5) * 90 * Math.sqrt(count), y: origin.y + AIR_HEIGHT + (r(i * 4 + 1) - 0.5) * 60, z: origin.z + (r(i * 4 + 2) - 0.5) * 90 * Math.sqrt(count), at: i * 0.25 / Math.sqrt(count) })
  }
  const guns = rows[gunRow() ?? 'battery']
  if (gunRow() !== null && guns) for (let i = 0; i < count; i++) {
    if (guns.models.muzzle(i, mouth, barrel)) shoot(i, 11 * (groundCannonScale(guns.targets[i]!.unit.id) || 1), -0.1, BRAKED.includes(guns.targets[i]!.unit.id))
  }
  const ship = kind === 'broadside' ? fleet[hull]?.ships[0] : undefined
  ship?.guns.forEach((g, i) => {
    if (g.zone.tier !== 'flak') return
    g.projectileMounts?.forEach((m, k) => {
      const pose = g.mountPoses![k]!
      pose.yaw = m.restYaw; pose.pitch = 0.5
      barrel.set(0, 0, -1).applyAxisAngle(RIGHT, pose.pitch).applyAxisAngle(UP, pose.yaw)
      mouth.set(0, 0, 0)
      gunMountMuzzle(m, barrel, pose.yaw, 1, mouth)
      mouth.applyQuaternion(ship.orientation).add(ship.position); barrel.applyQuaternion(ship.orientation)
      shoot(i * 8 + k, 14, -0.45)
    })
  })
  if (kind === 'trail') for (let i = 0; i < count; i++) {
    planes.push({ x: origin.x - 450 + (i % 4) * 25, y: origin.y + FALL.from + (i % 3) * 25, z: origin.z + (i - (count - 1) / 2) * 45, vx: FALL.speed, vy: 0, vz: 0, turn: (r(i) - 0.5) * 0.08, trail: solid ? trails.start(1, Number($<HTMLInputElement>('fade').value), Number($<HTMLInputElement>('girth').value)) : -1, puff: 0, n: shot * 31 + i, age: 0 })
  }
}
function stepLaunched(dt: number): void {
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]!
    if ((h.at -= dt) > 0) continue
    hits.splice(i, 1)
    if (solid) bullets.emit(h.x, heightAt(h.x, h.z), h.z, 12 * (0.45 + 0.75 * hash01(h.x * 91 + h.z * 17)))
    else { pushImpact(splashed, h.x, 0, h.z, 1, 0, 0); splashes.emit(splashed, terrain.heightAt, elapsed); clearImpacts(splashed) }
  }
  for (let i = shells.length - 1; i >= 0; i--) {
    const s = shells[i]!
    if ((s.at -= dt) > 0) continue
    shells.splice(i, 1)
    if (solid) volume.flak(s.x, s.y, s.z, 11, Math.floor(s.x * 13 + s.z * 7))
    else {
      bursts.count = 1; bursts.x[0] = s.x; bursts.y[0] = s.y; bursts.z[0] = s.z; bursts.smoke[0] = 6
      emitFlakBursts(flakBursts, bursts as unknown as Parameters<typeof emitFlakBursts>[1])
    }
  }
  for (let i = blasts.length - 1; i >= 0; i--) {
    const b = blasts[i]!
    if ((b.at -= dt) > 0) continue
    blasts.splice(i, 1)
    if (solid) {
      volume.muzzle(b.x, b.y, b.z, b.dx, b.dy, b.dz, b.size, Math.floor(b.x * 7 + b.z * 13 + since * 60), b.shade)
      blastLights.flashMuzzle(b.x, b.y, b.z, ctx.camera.position, 0.8)
    } else presentation.emitMuzzleBlast(b.x, b.y, b.z, b.dx, b.dy, b.dz, 1)
  }
  for (let i = planes.length - 1; i >= 0; i--) {
    const a = planes[i]!, c = Math.cos(a.turn * dt), s = Math.sin(a.turn * dt), vx = a.vx * c - a.vz * s
    a.vz = a.vx * s + a.vz * c; a.vx = vx
    const damp = Math.exp(-WRECK_DRAG * dt)
    a.vx *= damp; a.vz *= damp; a.vy = a.vy * damp - WRECK_DRAG * WRECK_TERMINAL * dt
    const smoking = (a.age += dt) < Number($<HTMLInputElement>('smoking').value)
    a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt
    const ground = heightAt(a.x, a.z)
    if (a.y <= ground) {
      planes.splice(i, 1)
      if (a.trail >= 0) { if (smoking) trails.advance(a.trail, a.x, ground, a.z, 1); trails.stop(a.trail) }
      if (solid) volume.fire(a.x, ground, a.z, 0, 0, 0, 14, a.n, true)
      if (fires && solid) volume.burn(a.x, ground, a.z, 0.5, FIRE_SECONDS, a.n)
      continue
    }
    if (!smoking) continue
    if (a.trail >= 0) trails.advance(a.trail, a.x, a.y, a.z, 1)
    else if ((a.puff += dt) >= 0.1) { a.puff -= 0.1; wreckPuff(a.x, a.y, a.z) }
  }
}

function fire(): void {
  since = 0
  spots.length = hits.length = shells.length = planes.length = blasts.length = 0
  if (kind === 'cloud') return
  if (kind === 'strafe' || kind === 'flak' || kind === 'trail' || gunRow() !== null || kind === 'broadside') { launch(); return }
  const power = Number($<HTMLInputElement>('power').value), airborne = kind === 'air'
  for (let i = 0; i < count; i++) {
    const x = origin.x + (i - (count - 1) / 2) * (airborne ? 45 : kind === 'ship' ? Math.min(30, SHIPS[hull].length * 0.85 / count) : 30)
    const z = origin.z + (count > 1 ? ((i * 7) % 5 - 2) * (kind === 'ship' ? SHIPS[hull].width / 6 : 4) : 0)
    const sea = atSea(), y = kind === 'ship' ? deckAt(x, z) : sea ? 0 : heightAt(x, z)
    spots.push({ x, y, z, n: shot * 31 + i })
    if (kind === 'burn' || kind === 'steam') continue
    if (airborne) pushKill(kills, x, origin.y + AIR_HEIGHT, z, 0, 0, 0, i)
    else if (kind === 'torpedo') pushImpact(torpedoes, x, 0, z, 1, TORPEDO_DAMAGE * power, 0)
    else pushImpact(bombs, x, y, z, kind === 'ship' ? 2 : sea ? 1 : 0, BOMB_DAMAGE * power, 0)
  }
  const time = shot * 7.31
  presentation.emitKillBlasts(kills, time, terrain)
  debris.emit(kills, () => 0x6a6f72)
  if (solid && atSea() && kind !== 'ship') {
    splash(kind === 'torpedo')
    if (kind === 'torpedo') for (const s of spots) {
      // 打中船：碎片拖著煙往外噴、黃色火花；半徑與速度照魚雷的火球
      for (let k = 0; k < 2; k++) {
        debris.burst(s.x, 3, s.z, BLAST_DEBRIS_COLOR, s.n * 2 + k, 0.8 + 0.25 * k)
        blastSparks.burst(s.x, 5, s.z, -0.5, 16, true, s.n * 2 + k, elapsed, ctx.camera.position.x, ctx.camera.position.y, ctx.camera.position.z)
      }
    }
  }
  else {
    presentation.emitBombBlasts(bombs, time, terrain, elapsed)
    presentation.emitTorpedoBlasts(torpedoes, time, terrain, elapsed)
  }
  if (fires) for (const s of spots) {
    if (kind === 'steam') { if (solid) volume.steam(s.x, s.y, s.z, 0.6, s.n) }
    else if (kind === 'ship' || kind === 'burn' || kind === 'land') {
      if (solid) volume.burn(s.x, s.y, s.z, kind === 'land' ? 0.45 : 0.8, FIRE_SECONDS, s.n)
      else lightGroundFire(groundFires, s.x, s.y, s.z)
    }
  }
  clearKills(kills); clearImpacts(bombs); clearImpacts(torpedoes)
}
function clear(): void {
  for (const p of POOLS) p.reset()
  spots.length = hits.length = shells.length = planes.length = blasts.length = 0
  since = Infinity
}
function advance(dt: number): void {
  elapsed += dt
  since += dt
  stepGroundFires(groundFires, dt, emitFirePuff)
  stepEffects(dt, elapsed, terrain, elapsed)
  volume.step(dt)
  stepLaunched(dt)
  bullets.step(dt)
  trails.step(dt)
}
/** 重炸同一發並停在第幾秒 */
function holdAt(seconds: number): void {
  clear()
  fire()
  for (let left = seconds; left > 1e-6; left -= 1 / 60) advance(Math.min(left, 1 / 60))
  setSpeed(0)
}

// ── 鏡頭 ──
const controls = new OrbitControls(ctx.camera, canvas)
controls.enableDamping = true
controls.maxDistance = 3000
const pitch = $<HTMLInputElement>('pitch'), yaw = $<HTMLInputElement>('yaw'), dist = $<HTMLInputElement>('dist')
function place(): void {
  const a = Number(pitch.value) * Math.PI / 180, b = Number(yaw.value) * Math.PI / 180, d = Number(dist.value)
  const flat = Math.max(Math.cos(a), 1e-3)
  ctx.camera.position.set(
    controls.target.x + Math.sin(b) * flat * d, controls.target.y + Math.sin(a) * d, controls.target.z + Math.cos(b) * flat * d)
  controls.update()
}
function aim(): void {
  controls.target.copy(origin)
  controls.target.y += kind === 'cloud' ? CLOUD_BASE + 50 : kind === 'trail' ? FALL.look : airborneKind() ? AIR_HEIGHT : kind === 'ship' ? 30 : kind === 'broadside' ? 14 : kind === 'battery' ? 8 : kind === 'armour' ? 4 : 22
  place()
}
for (const s of [pitch, yaw, dist]) s.addEventListener('input', place)

// ── 面板 ──
function choices<T>(id: string, list: readonly (readonly [T, string])[], now: () => T, pick: (v: T) => void): () => void {
  const buttons = list.map(([v, name]) => {
    const b = document.createElement('button')
    b.textContent = name
    b.addEventListener('click', () => { pick(v); refresh(); fit(); b.blur() })
    $(id).append(b)
    return [b, v] as const
  })
  const refresh = (): void => { for (const [b, v] of buttons) b.classList.toggle('on', v === now()) }
  refresh()
  return refresh
}
/** 主題：先選主題，面板只出現那個主題的種類與選項 */
type Topic = 'fire' | 'smoke' | 'water' | 'cloud' | 'gun'
const TOPICS: Readonly<Record<Topic, readonly Kind[]>> = {
  fire: ['land', 'ship', 'air', 'burn'], smoke: ['burn', 'steam', 'trail', 'flak'], water: ['water', 'torpedo', 'strafe'], cloud: ['cloud'], gun: ['battery', 'armour', 'broadside'],
}
let topic: Topic = 'fire'
/** 每個主題上次看的是哪一種 */
const lastSeen: Partial<Record<Topic, Kind>> = {}
const bombed = (): boolean => kind === 'land' || kind === 'ship' || kind === 'water' || kind === 'torpedo'
const volumeCloud = (): boolean => kind === 'cloud' && (cloudView !== 'flat' || cloudCount === 'layer')
/** 只在這些時候才有作用的選項；沒列的一直顯示 */
const smoky = (): boolean => topic !== 'water'
const USEFUL: Readonly<Record<string, () => boolean>> = {
  kind: () => topic !== 'cloud', jar: smoky, tumble: smoky, near: smoky, wind: smoky, dummy: smoky,
  cloudCount: () => kind === 'cloud', cloudView: () => kind === 'cloud' && cloudCount !== 'layer', cloudDense: volumeCloud, cloudSharp: volumeCloud, pierce: () => kind === 'cloud',
  hull: afloat, count: () => kind !== 'cloud', power: bombed, fire: () => kind !== 'cloud', speed: () => kind !== 'cloud' || piercing, at: () => kind !== 'cloud',
  smoking: () => kind === 'trail', fade: () => kind === 'trail', girth: () => kind === 'trail',
  level: () => kind !== 'cloud', more: () => kind !== 'cloud', high: () => smoky() && dummy !== 'off',
  dark: () => kind === 'land' || gunRow() !== null, contrast: () => kind === 'land' || gunRow() !== null,
}
function fit(): void {
  kindButtons.forEach((b, i) => { b.hidden = !TOPICS[topic].includes(KINDS[i]![0]) })
  for (const [id, useful] of Object.entries(USEFUL)) { const e = $(id); (e.closest<HTMLElement>('.row, details') ?? e).hidden = !useful() }
}
choices('kind', KINDS, () => kind, (v) => {
  const was = kind
  clear()
  kind = v
  useTerrain(atSea() ? 'sea' : 'farmland')
  if (v === 'cloud') dist.value = '520'; else if (v === 'trail') dist.value = String(FALL.away); else if (was === 'cloud' || was === 'trail') dist.value = '170'
  showClouds()
  void showShip().then(() => { aim(); fire() })
  if (speed === 0) setSpeed(1)
})
const kindButtons = Array.from($('kind').children) as HTMLElement[]
choices<Topic>('topic', [['fire', '火焰'], ['smoke', '煙'], ['water', '水'], ['cloud', '雲'], ['gun', '砲口']], () => topic, (v) => {
  lastSeen[topic] = kind
  topic = v
  const next = lastSeen[v] ?? TOPICS[v][0]!
  if (next !== kind) kindButtons[KINDS.findIndex(([k]) => k === next)]!.click()
})
choices('mode', [[true, '立體'], [false, '平面']] as const, () => solid, (v) => {
  const seconds = since, held = speed
  solid = v
  if (Number.isFinite(seconds)) { holdAt(Math.min(seconds, 80)); setSpeed(held) }
})
/** 特效品質：前三個是遊戲的檔次，`fine` 是全解析度、取樣最密 */
type Level = 'low' | 'medium' | 'high' | 'fine'
const LEVEL_KEYS: readonly Level[] = ['low', 'medium', 'high', 'fine']
let level: Level = 'high'
function setLevel(v: Level): void {
  level = v
  volume.refine(v === 'fine' ? 'high' : v)
  if (v === 'fine') { volume.scale.value = 1; volume.uniforms.uStride.value = 2.2 }
}
/** 量各檔次的煙要幾毫秒：同一個畫面連續畫，每張都等顯示卡畫完，減掉沒有煙的時間 */
let costs = '', measuring = false
async function measure(): Promise<void> {
  if (measuring) return
  measuring = true
  const kept = level, gl = ctx.renderer.getContext(), pixel = new Uint8Array(4)
  const names: readonly (Level | 'none')[] = ['none', ...LEVEL_KEYS], times = names.map((): number[] => [])
  costs = '\n量測中…'
  for (let round = 0; round < 4; round++) for (let i = 0; i < names.length; i++) {
    const name = names[i]!
    if (name !== 'none') setLevel(name)
    for (let k = 0; k < 14; k++) {
      const from = performance.now()
      if (name === 'none') volume.object.visible = false; else volume.prepare(ctx.renderer, ctx.scene, ctx.camera)
      ctx.draw(ctx.scene, ctx.camera)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      ctx.renderer.resetState()
      if (k >= 4) times[i]!.push(performance.now() - from)
    }
    await new Promise((ok) => { setTimeout(ok, 0) })
  }
  const middle = times.map((t) => t.sort((a, b) => a - b)[t.length >> 1]!)
  costs = `\n煙多花幾毫秒（${dist.valueAsNumber.toFixed(0)} m）` + ['低', '中', '高', '全解析度'].map((n, i) => `\n　${n}　${Math.max(0, middle[i + 1]! - middle[0]!).toFixed(1)}`).join('')
  setLevel(kept)
  measuring = false
}
$('measure').addEventListener('click', (e) => { (e.currentTarget as HTMLElement).blur(); void measure() })
setLevel(level)
const refreshLevel = choices<Level>('level', [['low', '低'], ['medium', '中'], ['high', '高'], ['fine', '全解析度']], () => level, setLevel)
let drawnAs: 'old' | 'jar' | 'flat' = 'flat'
function drawAs(v: typeof drawnAs): void { drawnAs = v; volume.jar.on.value = v === 'jar'; FLAT.on = v === 'flat' }
drawAs(drawnAs)
choices('jar', [['old', '原版'], ['jar', '果凍版'], ['flat', '壓平版']] as const, () => drawnAs, drawAs)
choices('tumble', [[0, '關'], [0.5, '慢'], [1, '中'], [2, '快']] as const, () => volume.tumble.value, (v) => { volume.tumble.value = v })
choices('near', [[1, '開'], [0, '關']] as const, () => volume.uniforms.uNear.value, (v) => { volume.uniforms.uNear.value = v })
choices('wind', [[0, '無'], [2, '輕'], [3, '強']] as const, () => SMOKE_WIND.x, (v) => { SMOKE_WIND.x = v })
choices('hull', [['essex', '航空母艦'], ['wichita', '巡洋艦'], ['fletcher', '驅逐艦']] as const, () => hull, (v) => {
  hull = v
  if (afloat()) { clear(); void showShip().then(() => { aim(); fire() }) }
})
choices('count', [[1, '1'], [3, '3'], [12, '一串 12']] as const, () => count, (v) => { count = v; clear(); fire() })
const refreshSpeed = choices('speed', [[0, '暫停'], [0.1, '0.1×'], [0.25, '0.25×'], [0.5, '0.5×'], [1, '正常']] as const,
  () => speed, (v) => { speed = v })
function setSpeed(v: number): void { speed = v; refreshSpeed() }
choices<TimeOfDay>('tod', [['noon', '正午'], ['dawn', '清晨'], ['dusk', '黃昏'], ['night', '夜間']], () => tod, (v) => {
  tod = v
  applyTimeOfDay(ctx, terrain, tod, atSea() ? 'sea' : 'farmland')
  syncLight()
  showClouds()
})
choices<CloudView>('cloudView', [['flat', '貼片（現在）'], ['solid', '立體'], ['both', '並排']], () => cloudView, (v) => { cloudView = v; showClouds() })
choices<typeof CLOUD_COUNTS[number]>('cloudCount', [['one', '一朵'], ['group', '六朵'], ['field', '整片天空'], ['layer', '積層雲（鋪滿）']], () => cloudCount, (v) => { cloudCount = v; showClouds() })
choices('cloudDense', [[1, '100%'], [0.5, '50%'], [0.25, '25%'], [0.12, '12%']] as const, () => solidClouds.uniforms.uDense.value, (v) => { solidClouds.uniforms.uDense.value = v })
choices('cloudSharp', [[0.35, '低'], [0.5, '中'], [1, '全解析度']] as const, () => solidClouds.scale.value, (v) => { solidClouds.scale.value = v })
choices('pierce', [[false, '關'], [true, '開']] as const, () => piercing, (v) => { void pierce(v); piercing = v; if (v && speed === 0) setSpeed(1) })
for (const [name, get, set] of [
  ['格線', () => grid.value > 0, (v: boolean) => { grid.value = v ? 1 : 0; for (const o of cage) o.visible = v }],
  ['起火', () => fires, (v: boolean) => { fires = v; if (!v) groundFires.reset() }],
] as const) {
  const b = document.createElement('button')
  b.textContent = name
  b.classList.toggle('on', get())
  b.addEventListener('click', () => { set(!get()); b.classList.toggle('on', get()); b.blur() })
  $('show').append(b)
}
function slide(id: string, text: (v: number) => string, use?: (v: number) => void): void {
  const s = $<HTMLInputElement>(id), run = (): void => { $(`${id}V`).textContent = text(Number(s.value)) }
  s.addEventListener('input', () => { run(); use?.(Number(s.value)) })
  run()
}
slide('power', (v) => `${v.toFixed(2)}×`)
slide('smoking', (v) => `${v} 秒`, () => again())
slide('fade', (v) => `${v} 秒`, () => again())
slide('girth', (v) => `${v.toFixed(2)}×`, () => again())
slide('dark', (v) => `${v.toFixed(2)}×`, (v) => { dark.value = v; volume.uniforms.uDark.value = v })
slide('contrast', (v) => v.toFixed(2), (v) => { contrast.value = v; volume.uniforms.uContrast.value = v })
const at = $<HTMLInputElement>('at')
let hold = -1
at.addEventListener('input', () => { hold = Number(at.value) })
const again = (): void => {
  shot++
  if (speed === 0) setSpeed(1)
  fire()
}
$('fire').addEventListener('click', (e) => { again(); (e.currentTarget as HTMLElement).blur() })
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat && kind !== 'cloud') again() }
  if (e.code === 'KeyP') setSpeed(speed === 0 ? 1 : 0)
  const pick = LEVEL_KEYS[Number(e.key) - 1]
  if (pick !== undefined) { setLevel(pick); refreshLevel() }
})
window.addEventListener('resize', ctx.resize)

/** 現在看到的是哪幾個角度的圖：與 `fireClouds.ts` 的混合同一條式子 */
function viewText(degrees: number): string {
  const tilt = Math.max(0, degrees) / 45, first = Math.min(1, Math.floor(tilt))
  const t = Math.min(1, Math.max(0, (tilt - first - 0.25) / 0.5)), w = t * t * (3 - 2 * t)
  const names = ['側面', '斜 45°', '正上方']
  if (w === 0 || w === 1) return names[first + w]!
  return `${names[first]} ${Math.round(100 - 100 * w)}%＋${names[first + 1]} ${Math.round(100 * w)}%`
}

useTerrain('farmland')
aim()
fire()

const offset = new Vector3()
let last = performance.now(), pace = 1 / 60
// ── 測試飛機：看煙有沒有蓋錯前後。位置照鏡頭擺，視角怎麼轉「前面」都是靠鏡頭的那一邊 ──
type Dummy = 'off' | 'front' | 'inside' | 'behind' | 'all'
let dummy: Dummy = 'off', dummies: ReturnType<typeof buildAircraft>['group'][] | null = null
const AHEAD = { front: 26, inside: 0, behind: -26 } as const
async function showDummy(v: Dummy): Promise<void> {
  dummy = v
  if (v === 'off' || dummies !== null) return
  await preloadAircraftModels()
  dummies ??= [0, 1, 2].map(() => { const g = buildAircraft(F6F5).group; ctx.scene.add(g); return g })
}
function putDummies(): void {
  const up = Number(($('high') as HTMLInputElement).value)
  $('highV').textContent = `${up} m`
  if (dummies === null) return
  const b = Math.atan2(ctx.camera.position.x - controls.target.x, ctx.camera.position.z - controls.target.z)
  for (const [i, where] of (['front', 'inside', 'behind'] as const).entries()) {
    const g = dummies[i]!, near = AHEAD[where], aside = dummy === 'all' ? (i - 1) * 32 : 0
    g.visible = dummy === 'all' || dummy === where
    g.position.set(origin.x + SMOKE_WIND.x * up / 8 + Math.sin(b) * near + Math.cos(b) * aside, origin.y + up, origin.z + SMOKE_WIND.z * up / 8 + Math.cos(b) * near - Math.sin(b) * aside)
    g.rotation.set(0, b - Math.PI / 2, 0)
  }
}
choices('dummy', [['off', '關'], ['front', '煙前面'], ['inside', '煙裡面'], ['behind', '煙後面'], ['all', '三架一起']] as const, () => dummy, (v) => { void showDummy(v) })
fit()

function frame(now: number): void {
  const wall = Math.min((now - last) / 1000, 0.1), dt = wall * speed
  last = now
  if (measuring) { requestAnimationFrame(frame); $('stats').textContent = '量測中…'; return }
  if (hold >= 0) { holdAt(hold); hold = -1 }
  if (dt > 0) advance(dt)
  controls.update()
  // 鏡頭不鑽進地面
  const floor = heightAt(ctx.camera.position.x, ctx.camera.position.z) + 2
  if (ctx.camera.position.y < floor) ctx.camera.position.y = floor
  terrain.update(elapsed, ctx.camera.position.x, ctx.camera.position.z)
  cameraSmoke.update(ctx.scene, ctx.camera, wall, dt)
  const sailing = afloat() ? fleet[hull] : undefined
  sailing?.models.update(sailing.ships, () => {}, dt, undefined, ctx.camera.position)
  putDummies()
  bullets.arrange(ctx.camera.position.x, ctx.camera.position.y, ctx.camera.position.z)
  trails.arrange(ctx.camera.position)
  volume.prepare(ctx.renderer, ctx.scene, ctx.camera)
  if (kind === 'cloud') { flyPiercer(); solidClouds.prepare(ctx.renderer, ctx.scene, ctx.camera) }
  ctx.draw(ctx.scene, ctx.camera)
  if (ctx.hdr === null) cameraSmoke.render(ctx.renderer)

  offset.subVectors(ctx.camera.position, controls.target)
  const d = offset.length(), up = Math.asin(offset.y / d) * 180 / Math.PI
  pitch.value = String(up); yaw.value = String(Math.atan2(offset.x, offset.z) * 180 / Math.PI); dist.value = String(d)
  $('pitchV').textContent = `${up.toFixed(0)}°`
  $('yawV').textContent = `${Number(yaw.value).toFixed(0)}°`
  $('distV').textContent = `${d.toFixed(0)} m`
  if (document.activeElement !== at || speed > 0) at.value = String(Math.min(15, since))
  $('atV').textContent = Number.isFinite(since) ? `${since.toFixed(1)} 秒` : '—'
  offset.subVectors(ctx.camera.position, origin)
  const seen = Math.asin(offset.y / offset.length()) * 180 / Math.PI
  $('stats').textContent = solid ? '' : kind === 'land' ? `土柱用的圖：${viewText(seen)}\n` : ''
  pace += (wall - pace) * 0.05
  $('stats').textContent += volume.jar.on.value ? `果凍：${volume.jar.live ? '使用中' : '沒用到（要兩處以上的火）'}\n` : ''
  $('stats').textContent += `${(1 / pace).toFixed(0)} FPS${kind === 'cloud' ? '' : costs}`
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
;(window as unknown as Record<string, unknown>)['__lab'] = { ctx, volume, trails, planes, solidClouds, flatClouds, piercer: () => piercer, set elapsed(v: number) { elapsed = v }, holdAt, SPOT, terrain: () => terrain, aim, origin, raise: (up: number) => { aim(); controls.target.y = origin.y + up; place() } }
