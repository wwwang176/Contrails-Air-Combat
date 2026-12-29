import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, MeshBasicMaterial, NoColorSpace, PlaneGeometry, Vector3, Vector4, type Texture,
} from 'three'
import { hash01 } from '../core/hash'
import { BLAST_LIGHT_COUNT, createBlastLightUniforms, type BlastLightUniforms } from './blastLights'
import { BLAST_SMOKE_FALLOFF, BLAST_SMOKE_GAIN, type SmokeLightingControl } from './smokeLighting'
import { cameraSmokeEnabled, registerCameraSmoke, unregisterCameraSmoke, type CameraSmokeSource } from './cameraSmokeField'
import { FIRE_FOG } from './fireFog'
import { GLOW_GAIN } from './glowGain'
import { coneDirection } from './scatter'
import { SMOKE_WIND } from './wind'
import { FIRE_CLOUD_CENTRE, FIRE_CLOUD_RADIUS } from './fireCloudFrames'

/**
 * # 油料燒起來的火球與黑煙
 *
 * 播放一組預先算好的火與煙（`scripts/bake-fire-cloud.py`）。**火與煙在同一張圖裡**：煙擋住
 * 後面的火、火從煙的裂縫透出來，都在圖裡算好了，不必在遊戲裡排火與煙的先後。
 *
 * 貼圖存的是四個方向打光的亮度，不是顏色 —— 太陽從哪邊來，著色器就照那個方向混，所以同一組
 * 圖白天、黃昏、夜裡都對。
 *
 * 一次爆炸是幾團疊起來的：每一團的轉角、左右翻、大小、起步時間都不同，看不出是同一組圖。
 */

export const FIRE_CLOUD_TEXTURES = ['/textures/fire-cloud-a.webp', '/textures/fire-cloud-b.webp'] as const

/** 貼圖集一邊幾格；一格一個時刻，由左到右、由上到下 */
const SIDE = 8
const FRAMES = SIDE * SIDE
/** 烘圖時的時間分布：前面密、後面疏。與 `bake-fire-cloud.py` 的 `FRAME_CURVE` 相同 */
const FRAME_CURVE = 1.7

/** 整組圖播幾秒。火球亮約前三分之一，之後是翻滾的黑煙 */
export const FIRE_CLOUD_PLAY = 6
/** 播完之後停在最後一格，煙繼續變大、從薄的地方開始散掉，到這時消失，s */
export const FIRE_CLOUD_LIFE = 15
/** 散掉的過程從幾秒開始 */
const THIN_FROM = 3.5
/** 播完之後，到消失時再大多少倍 */
const SPREAD = 1.7
/** 阻尼，s⁻¹。母機的速度約一秒內被空氣煞住 */
const DRAG = 1.7
/** 煙團自己往上飄，m/s */
const RISE = 1.6

/** 一次空中爆炸的主團半徑（播到最後一格時的取景半寬），m */
export const AIR_CLOUD_RADIUS = 21
/** 主團之外再甩出幾團 */
const LOBES = 4
/** 甩出去的初速，m/s */
const LOBE_SPEED = 13

const CAPACITY = 96

export interface FireClouds {
  readonly object: InstancedMesh
  readonly live: number
  readonly lighting: SmokeLightingControl & { setAmbient(sky: Color, intensity: number): void }
  /**
   * 一次爆炸。熱路徑：不配置。
   *
   * @param radius 主團的半徑，m（`AIR_CLOUD_RADIUS`）
   * @param seed 同一個種子噴出同樣的形狀
   */
  burst(x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, seed: number): void
  step(dt: number): void
  reset(): void
  dispose(): void
}

/** 年齡 → 播到第幾格（可以是兩格之間） */
export function fireCloudFrame(age: number): number {
  if (age <= 0) return 0
  return (FRAMES - 1) * Math.min(1, age / FIRE_CLOUD_PLAY) ** (1 / FRAME_CURVE)
}

/** 第幾格 → 那一刻的取景半寬，佔最後一格的比例 */
export function fireCloudReach(frame: number): number {
  const i = Math.min(FRAMES - 1, Math.floor(frame)), j = Math.min(FRAMES - 1, i + 1)
  return FIRE_CLOUD_RADIUS[i]! + (FIRE_CLOUD_RADIUS[j]! - FIRE_CLOUD_RADIUS[i]!) * (frame - i)
}

const M = new Matrix4()
const DIR = new Vector3()
/** 煙的本色（線性） */
const SOOT = new Color(0.027, 0.0245, 0.0225)

export function createFireClouds(
  a: Texture, b: Texture, blast: BlastLightUniforms = createBlastLightUniforms(),
): FireClouds {
  for (const t of [a, b]) {
    t.colorSpace = NoColorSpace
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    t.anisotropy = 1
  }
  const px = new Float32Array(CAPACITY), py = new Float32Array(CAPACITY), pz = new Float32Array(CAPACITY)
  const vx = new Float32Array(CAPACITY), vy = new Float32Array(CAPACITY), vz = new Float32Array(CAPACITY)
  const pace = new Float32Array(CAPACITY)
  const size = new Float32Array(CAPACITY), spin = new Float32Array(CAPACITY), turn = new Float32Array(CAPACITY)
  const flip = new Float32Array(CAPACITY)
  /** 負的年齡是還沒輪到它；無限大是空格 */
  const age = new Float32Array(CAPACITY).fill(Infinity)
  let live = 0, next = 0

  const geometry = new PlaneGeometry(1, 1)
  const dynamic = (n: number): InstancedBufferAttribute => {
    const at = new InstancedBufferAttribute(new Float32Array(CAPACITY * n), n)
    at.setUsage(DynamicDrawUsage)
    return at
  }
  /** 第幾格、轉角、左右翻（±1）、散掉多少 */
  const cloud = dynamic(4), alpha = dynamic(1), handoff = dynamic(1)
  geometry.setAttribute('aCloud', cloud)
  geometry.setAttribute('aAlpha', alpha)
  geometry.setAttribute('aCameraSmoke', handoff)
  /** 每一格的取景半寬，兩格之間要各用各的 */
  const reach = Array.from({ length: SIDE * SIDE / 4 }, (_, i) => new Vector4(...FIRE_CLOUD_RADIUS.slice(i * 4, i * 4 + 4)))

  const uniforms = {
    uCloudA: { value: a }, uCloudB: { value: b },
    uCloudReach: { value: reach },
    uCloudSun: { value: new Vector3(0, 1, 0) },
    uCloudSunColor: { value: new Color(1, 1, 1) },
    uCloudSky: { value: new Color(0.3, 0.35, 0.4) },
    uCameraSmokeEnabled: cameraSmokeEnabled,
    uGlowFire: GLOW_GAIN.fire,
    ...blast,
  }
  // 【預乘 alpha】煙蓋住後面、火加在上面，一次畫完；一般混合做不到又擋又亮
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, premultipliedAlpha: true })
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aCloud;
        attribute float aAlpha;
        attribute float aCameraSmoke;
        uniform float uCameraSmokeEnabled;
        uniform vec4 uCloudReach[${reach.length}];
        uniform vec3 uCloudSun;
        uniform vec3 uBlastLightPos[${BLAST_LIGHT_COUNT}];
        uniform vec3 uBlastLightColor[${BLAST_LIGHT_COUNT}];
        uniform float uBlastLightRadius[${BLAST_LIGHT_COUNT}];
        varying vec4 vCloudUv;
        varying vec3 vCloudMix;
        varying vec3 vCloudSun;
        varying vec3 vCloudFlash;
        varying float vCloudAlpha;
        float cloudReach(float i) { return uCloudReach[int(i) / 4][int(i) % 4]; }
        vec2 cloudCell(float i, vec2 p) {
          vec2 at = clamp(p, vec2(-0.5), vec2(0.5)) + 0.5;
          return (vec2(mod(i, ${SIDE}.0), ${SIDE - 1}.0 - floor(i / ${SIDE}.0)) + at) / ${SIDE}.0;
        }`)
      .replace('#include <project_vertex>', `
        float c = cos(aCloud.y), sn = sin(aCloud.y);
        float d = instanceMatrix[0].x;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvPosition.xy += mat2(c, sn, -sn, c) * (position.xy * d);
        gl_Position = projectionMatrix * mvPosition;
        vCloudAlpha = aAlpha * (1.0 - aCameraSmoke * uCameraSmokeEnabled);
        if (vCloudAlpha < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float f0 = floor(aCloud.x), f1 = min(f0 + 1.0, ${FRAMES - 1}.0), k = aCloud.x - f0;
        float r0 = cloudReach(f0), r1 = cloudReach(f1), r = mix(r0, r1, k);
        vec2 p = position.xy * vec2(aCloud.z, 1.0) * r;
        vCloudUv = vec4(cloudCell(f0, p / r0), cloudCell(f1, p / r1));
        vCloudMix = vec3(k, aCloud.w, aCloud.x / ${FRAMES - 1}.0);
        vec3 toSun = normalize(mat3(viewMatrix) * uCloudSun);
        toSun.xy = vec2(c * toSun.x + sn * toSun.y, c * toSun.y - sn * toSun.x);
        vCloudSun = toSun * vec3(aCloud.z, 1.0, 1.0);
        vec3 at = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vCloudFlash = vec3(0.0);
        for (int i = 0; i < ${BLAST_LIGHT_COUNT}; i++) {
          float reachOf = max(uBlastLightRadius[i], 1.0);
          vec3 gap = at - uBlastLightPos[i];
          vCloudFlash += uBlastLightColor[i] * pow(clamp(1.0 - dot(gap, gap) / (reachOf * reachOf), 0.0, 1.0), ${BLAST_SMOKE_FALLOFF.toFixed(1)});
        }`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uCloudA;
        uniform sampler2D uCloudB;
        uniform vec3 uCloudSunColor;
        uniform vec3 uCloudSky;
        uniform float uGlowFire;
        varying vec4 vCloudUv;
        varying vec3 vCloudMix;
        varying vec3 vCloudSun;
        varying vec3 vCloudFlash;
        varying float vCloudAlpha;`)
      .replace('#include <color_fragment>', `
        vec3 ca = mix(texture2D(uCloudA, vCloudUv.xy).rgb, texture2D(uCloudA, vCloudUv.zw).rgb, vCloudMix.x);
        vec3 cb = mix(texture2D(uCloudB, vCloudUv.xy).rgb, texture2D(uCloudB, vCloudUv.zw).rgb, vCloudMix.x);
        float cover = smoothstep(vCloudMix.y * 0.85, 0.25 + vCloudMix.y, ca.b) * ca.b;
        vec3 toward = vCloudSun * vCloudSun;
        float sunlit = toward.x * (vCloudSun.x > 0.0 ? ca.r : cb.r)
          + toward.y * (vCloudSun.y > 0.0 ? ca.g : 0.35 * (1.0 - ca.g))
          + toward.z * (vCloudSun.z > 0.0 ? cb.g : 0.6 * (1.0 - ca.b));
        sunlit *= 0.35 + 0.9 * sunlit;
        float heat = cb.b * cb.b * (1.0 - vCloudMix.y);
        float hot = texture2D(uCloudB, vCloudUv.xy, 3.5).b;
        diffuseColor.rgb = vec3(${SOOT.r}, ${SOOT.g}, ${SOOT.b})
          * (uCloudSunColor * sunlit + uCloudSky * (0.15 + 0.85 * ca.g * ca.g))
          * (1.0 - smoothstep(0.03, 0.25, heat))
          + vCloudFlash * (0.25 + 0.75 * cb.g) * ${(BLAST_SMOKE_GAIN * 0.3).toFixed(3)}
          + vec3(0.30, 0.065, 0.008) * hot * hot;
        diffuseColor.a = max(cover, smoothstep(0.02, 0.30, heat)) * vCloudAlpha;`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        vec3 flame = vec3(smoothstep(-0.02, 0.42, heat), smoothstep(0.05, 0.75, heat) * 0.84, smoothstep(0.45, 1.1, heat) * 0.55);
        #ifdef USE_FOG
          float veil = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          flame *= 1.0 - veil * ${FIRE_FOG.toFixed(2)};
        #endif
        flame *= 1.0 + (uGlowFire - 1.0) * smoothstep(0.30, 1.0, heat) * (1.0 - 0.45 * smoothstep(0.15, 0.4, vCloudMix.z));
        gl_FragColor.rgb += flame * vCloudAlpha;`)
  }
  material.customProgramCacheKey = () => 'fire-clouds-v1'

  const object = new InstancedMesh(geometry, material, CAPACITY)
  object.instanceMatrix.setUsage(DynamicDrawUsage)
  // 包圍球是建立時算的（全部在原點），開著剔除的話鏡頭一離開原點就整批消失
  object.frustumCulled = false
  const source: CameraSmokeSource = { object, alpha, handoff, slots: new Uint32Array(CAPACITY), count: 0 }
  registerCameraSmoke(source)

  function hide(i: number): void {
    age[i] = Infinity
    object.setMatrixAt(i, M.makeScale(0, 0, 0))
    alpha.setX(i, 0)
    handoff.setX(i, 0)
  }
  function upload(): void {
    object.instanceMatrix.needsUpdate = true
    cloud.needsUpdate = true
    alpha.needsUpdate = true
  }
  for (let i = 0; i < CAPACITY; i++) {
    hide(i)
    object.setColorAt(i, SOOT)
  }

  function emit(
    x: number, y: number, z: number, ex: number, ey: number, ez: number, radius: number, wait: number, seed: number,
  ): void {
    const i = next
    next = (next + 1) % CAPACITY
    hide(i)
    px[i] = x; py[i] = y; pz[i] = z
    vx[i] = ex; vy[i] = ey; vz[i] = ez
    size[i] = radius * 2
    age[i] = -wait
    // 轉角不超過約 60°：煙往上翻、火在下面，轉過頭會看到火往下燒
    spin[i] = (hash01(seed * 5 + 1) * 2 - 1) * 1.05
    turn[i] = (hash01(seed * 5 + 2) * 2 - 1) * 0.12
    flip[i] = hash01(seed * 5 + 3) < 0.5 ? -1 : 1
    // 各團燒的快慢不同，不會整片一起熄
    pace[i] = 0.75 + hash01(seed * 5 + 4) * 0.6
  }

  return {
    object,
    get live() { return live },
    lighting: {
      enabled: true,
      setEnabled() {},
      setLight(direction, color, intensity) {
        uniforms.uCloudSun.value.copy(direction).normalize()
        uniforms.uCloudSunColor.value.copy(color).multiplyScalar(intensity)
      },
      setAmbient(sky, intensity) { uniforms.uCloudSky.value.copy(sky).multiplyScalar(intensity) },
    },

    burst(x, y, z, bx, by, bz, radius, seed) {
      emit(x, y, z, bx, by, bz, radius, 0, seed * 17)
      for (let k = 0; k < LOBES; k++) {
        const s = seed * 17 + k + 1
        // 半角 π = 整個球面
        coneDirection(0, 1, 0, Math.PI, s, DIR)
        const scale = 0.42 + 0.3 * hash01(s * 7 + 5), v = LOBE_SPEED * (0.5 + hash01(s * 7 + 6)) * radius / AIR_CLOUD_RADIUS
        emit(x + DIR.x * radius * 0.15, y + DIR.y * radius * 0.15, z + DIR.z * radius * 0.15,
          bx + DIR.x * v, by + DIR.y * v, bz + DIR.z * v, radius * scale, hash01(s * 7 + 7) * 0.12, s)
      }
    },

    step(dt) {
      const had = live
      live = 0
      source.count = 0
      const damp = Math.exp(-DRAG * dt)
      for (let i = 0; i < CAPACITY; i++) {
        if (age[i] === Infinity) continue
        const t = age[i]! + dt
        age[i] = t
        if (t >= FIRE_CLOUD_LIFE) { hide(i); continue }
        live++
        vx[i]! *= damp; vy[i]! *= damp; vz[i]! *= damp
        // 剛爆開時跟著母機走，慢下來之後才被風吹
        const calm = 1 - Math.exp(-Math.max(0, t))
        px[i]! += (vx[i]! + SMOKE_WIND.x * calm) * dt
        py[i]! += (vy[i]! + RISE * calm) * dt
        pz[i]! += (vz[i]! + SMOKE_WIND.z * calm) * dt
        if (t < 0) continue
        const frame = fireCloudFrame(t * pace[i]!)
        const late = Math.max(0, (t - THIN_FROM) / (FIRE_CLOUD_LIFE - THIN_FROM))
        const d = size[i]! * fireCloudReach(frame) * (1 + (SPREAD - 1) * late)
        const angle = spin[i]! + turn[i]! * t
        // 圖的中心在爆點上方，轉了之後往斜上方偏
        const lift = FIRE_CLOUD_CENTRE * size[i]! * 0.5 * Math.cos(angle)
        M.makeScale(d, d, d).setPosition(px[i]!, py[i]! + lift, pz[i]!)
        object.setMatrixAt(i, M)
        cloud.setXYZW(i, frame, angle, flip[i]!, late * 0.8)
        alpha.setX(i, Math.min(1, t / 0.03) * (1 - late * late))
        source.slots[source.count++] = i
      }
      if (live > 0 || had > 0) upload()
    },

    reset() {
      for (let i = 0; i < CAPACITY; i++) hide(i)
      live = 0
      next = 0
      source.count = 0
      upload()
    },

    dispose() {
      unregisterCameraSmoke(source)
      geometry.dispose()
      material.dispose()
      object.dispose()
    },
  }
}
