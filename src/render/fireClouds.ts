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
import { DIRT_BURST_LIFT, DIRT_BURST_RADIUS } from './dirtBurstFrames'
import { FIRE_CLOUD_CENTRE, FIRE_CLOUD_RADIUS } from './fireCloudFrames'

/**
 * # 爆炸的火、煙與土
 *
 * 兩種，各播放一組預先算好的動態圖：油料燒起來的火球與黑煙（`scripts/bake-fire-cloud.py`），
 * 以及炸彈落地掀起的土（`scripts/bake-dirt-burst.py`）。**火與煙在同一張圖裡**：煙擋住
 * 後面的火、火從煙的裂縫透出來，都在圖裡算好了，不必在遊戲裡排火與煙的先後。
 *
 * 貼圖存的是四個方向打光的亮度，不是顏色 —— 太陽從哪邊來，著色器就照那個方向混，所以同一組
 * 圖白天、黃昏、夜裡都對。
 *
 * 一次爆炸是幾團疊起來的：每一團的轉角、左右翻、大小、起步時間都不同，看不出是同一組圖。
 * 土柱站在地上：爆點釘住、永遠朝世界的上方，鏡頭怎麼滾轉都不倒；側面、斜 45 度、正上方各有一組
 * 圖，依看過去的俯角混用。
 */

export const FIRE_CLOUD_TEXTURES = ['/textures/fire-cloud-a.webp', '/textures/fire-cloud-b.webp'] as const
export const DIRT_BURST_TEXTURES = ['/textures/dirt-burst-a.webp', '/textures/dirt-burst-b.webp'] as const

/** 一種動態圖怎麼擺、什麼顏色 */
export interface CloudLook {
  /** 每一格的取景半寬，佔最後一格的比例 */
  readonly reach: readonly number[]
  /** 爆點在圖中心下方多遠，佔半寬的比例 */
  readonly centre: number
  /** 貼圖集一列幾格；一格一個時刻，由左到右、由上到下，換一個俯角接著往下排 */
  readonly columns: number
  /**
   * 站在地上的：從側面、斜 45 度、正上方看的三組圖，爆點各在格子中心下方多遠，佔半寬的比例。
   * 飄在空中的只有一組，是空陣列
   */
  readonly lift: readonly number[]
  /** 煙或土的本色（線性） */
  readonly tint: readonly [number, number, number]
  /** 播完之後，到消失時再大多少倍 */
  readonly spread: number
  /** 自己往上飄，m/s */
  readonly rise: number
}
export const FIRE_LOOK: CloudLook = {
  reach: FIRE_CLOUD_RADIUS, centre: FIRE_CLOUD_CENTRE, columns: 8, lift: [], tint: [0.027, 0.0245, 0.0225], spread: 1.7, rise: 1.6,
}
export const DIRT_LOOK: CloudLook = {
  reach: DIRT_BURST_RADIUS, centre: 0, columns: 16, lift: DIRT_BURST_LIFT, tint: [0.052, 0.041, 0.021], spread: 1.35, rise: 0,
}

/** 一組圖幾個時刻 */
const FRAMES = 64
/** 烘圖時的時間分布：前面密、後面疏。與 `bake-fire-cloud.py` 的 `FRAME_CURVE` 相同 */
const FRAME_CURVE = 1.7

/** 整組圖播幾秒。火球亮約前三分之一，之後是翻滾的黑煙 */
export const FIRE_CLOUD_PLAY = 6
/** 播完之後停在最後一格，煙繼續變大、從薄的地方開始散掉，到這時消失，s */
export const FIRE_CLOUD_LIFE = 15
/** 散掉的過程從幾秒開始 */
const THIN_FROM = 3.5
/** 阻尼，s⁻¹。母機的速度約一秒內被空氣煞住 */
const DRAG = 1.7

/** 一次空中爆炸的主團半徑（播到最後一格時的取景半寬），m */
export const AIR_CLOUD_RADIUS = 21
/** 主團之外再甩出幾團。土柱只多疊一根矮的，讓一整串炸彈不會長得一樣 */
const LOBES = 4
/** 甩出去的初速，m/s */
const LOBE_SPEED = 13

/** 一次爆炸 1 + `LOBES` 團、活 15 秒：約 50 次擠在 15 秒內才會蓋掉最舊的（編隊投彈） */
const CAPACITY = 256

export interface FireClouds {
  readonly object: InstancedMesh
  readonly live: number
  readonly lighting: SmokeLightingControl & { setAmbient(sky: Color, intensity: number): void }
  /**
   * 一次爆炸。熱路徑：不配置。
   *
   * @param radius 主團的半徑，m（`AIR_CLOUD_RADIUS`）。土柱的高約是它的兩倍
   * @param seed 同一個種子噴出同樣的形狀
   * @param onto 炸在甲板或屋頂上：整團抬高、只往上半邊甩，火不會鑽進底下
   */
  burst(
    x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, seed: number, onto?: boolean,
  ): void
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
export function fireCloudReach(frame: number, reach: readonly number[] = FIRE_CLOUD_RADIUS): number {
  const i = Math.min(FRAMES - 1, Math.floor(frame)), j = Math.min(FRAMES - 1, i + 1)
  return reach[i]! + (reach[j]! - reach[i]!) * (frame - i)
}

const M = new Matrix4()
const DIR = new Vector3()
const WHITE = new Color(1, 1, 1)

export function createFireClouds(
  a: Texture, b: Texture, blast: BlastLightUniforms = createBlastLightUniforms(), look: CloudLook = FIRE_LOOK,
): FireClouds {
  const standing = look.lift.length > 0
  const rows = FRAMES * Math.max(1, look.lift.length) / look.columns
  for (const t of [a, b]) {
    t.colorSpace = NoColorSpace
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    t.anisotropy = 1
  }
  const px = new Float32Array(CAPACITY), py = new Float32Array(CAPACITY), pz = new Float32Array(CAPACITY)
  const vx = new Float32Array(CAPACITY), vy = new Float32Array(CAPACITY), vz = new Float32Array(CAPACITY)
  const pace = new Float32Array(CAPACITY)
  const size = new Float32Array(CAPACITY), tall = new Float32Array(CAPACITY), spin = new Float32Array(CAPACITY), turn = new Float32Array(CAPACITY)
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
  const reach = Array.from({ length: FRAMES / 4 }, (_, i) => new Vector4(...look.reach.slice(i * 4, i * 4 + 4)))

  const uniforms = {
    uCloudA: { value: a }, uCloudB: { value: b },
    uCloudReach: { value: reach },
    uCloudLift: { value: new Vector3(...look.lift) },
    uCloudSun: { value: new Vector3(0, 1, 0) },
    uCloudSunColor: { value: new Color(1, 1, 1) },
    uCloudSky: { value: new Color(0.3, 0.35, 0.4) },
    uCameraSmokeEnabled: cameraSmokeEnabled,
    uGlowFire: GLOW_GAIN.fire,
    ...blast,
  }
  // 斜看時圖的下半截會低於地面。那一截的深度改成貼著地面算，否則被地形切出一條直線。
  // 兩個角度混用時，亮度照各自有多少土來混：沒有土的地方存的亮度沒有意義，混進來會出現暗紋。
  //
  // 太陽在觀看者背後（多半是從上往下看）時整面都受光，只照正面那張圖會平平一片：用三個側向
  // 的亮度估出哪裡是凹處、壓暗它；天光也去掉大半的藍，不然灰煙與土在草地上會發紫。
  //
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
        uniform vec3 uCloudLift;
        uniform vec3 uBlastLightPos[${BLAST_LIGHT_COUNT}];
        uniform vec3 uBlastLightColor[${BLAST_LIGHT_COUNT}];
        uniform float uBlastLightRadius[${BLAST_LIGHT_COUNT}];
        varying vec2 vCloudAt;
        varying vec4 vCloudFrame;
        varying vec4 vCloudView;
        varying vec3 vCloudMix;
        varying vec3 vCloudSun;
        varying vec3 vCloudFlash;
        varying float vCloudAlpha;
        float cloudReach(float i) { return uCloudReach[int(i) / 4][int(i) % 4]; }`)
      .replace('#include <project_vertex>', `
        float c = cos(aCloud.y), sn = sin(aCloud.y);
        vec2 d = vec2(instanceMatrix[0].x, instanceMatrix[1].y), corner = position.xy;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vCloudView = vec4(0.0);
        ${standing ? 'vec3 burstAt = mvPosition.xyz;' : ''}
        ${standing ? `vec3 up = mat3(viewMatrix)[1];
        float away = length(mvPosition.xyz);
        float above = clamp(-dot(mvPosition.xyz, up) / away, 0.0, 1.0);
        float tilt = asin(above) / 0.785398, first = min(floor(tilt), 1.0);
        float blend = smoothstep(0.25, 0.75, tilt - first);
        float l0 = 0.5 * uCloudLift[int(first)], l1 = 0.5 * uCloudLift[int(first) + 1];
        vCloudView = vec4(first, blend, l0, l1);
        float low = blend < 1.0 ? l0 : l1, high = low;
        if (blend > 0.0) { low = min(low, l1); high = max(high, l1); }
        corner.y += position.y > 0.0 ? high : low;
        d.y = mix(d.y, d.x, above);
        vec2 dir = up.xy - mvPosition.xy / min(mvPosition.z, -1.0) * up.z + vec2(0.0, 1e-3);
        dir /= max(length(dir), 1e-4);
        dir = vec2(c * dir.x - sn * dir.y, sn * dir.x + c * dir.y);
        c = dir.y; sn = -dir.x;
        mvPosition.xyz *= 1.0 - min(0.46 * above * d.x / away, 0.5);` : ''}
        mvPosition.xy += mat2(c, sn, -sn, c) * (corner * d);
        gl_Position = projectionMatrix * mvPosition;
        ${standing ? `float ground = dot(burstAt, up) + 0.03 * d.x, under = dot(mvPosition.xyz, up);
        if (under < ground && under < -1.0) {
          vec4 laid = projectionMatrix * vec4(mvPosition.xyz * clamp(ground / under, 0.2, 1.0), 1.0);
          gl_Position.z = laid.z / laid.w * gl_Position.w;
        }` : ''}
        vCloudAlpha = aAlpha * (1.0 - aCameraSmoke * uCameraSmokeEnabled);
        if (vCloudAlpha < 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float f0 = floor(aCloud.x), f1 = min(f0 + 1.0, ${FRAMES - 1}.0), k = aCloud.x - f0;
        float r0 = cloudReach(f0), r1 = cloudReach(f1), r = mix(r0, r1, k);
        vCloudAt = corner * vec2(aCloud.z, 1.0);
        vCloudFrame = vec4(f0, f1, r / r0, r / r1);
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
        varying vec2 vCloudAt;
        varying vec4 vCloudFrame;
        varying vec4 vCloudView;
        varying vec3 vCloudMix;
        varying vec3 vCloudSun;
        varying vec3 vCloudFlash;
        varying float vCloudAlpha;
        vec2 cloudCell(float i, vec2 p) {
          float n = floor(i + 0.5);
          vec2 at = clamp(p, vec2(-0.498), vec2(0.498)) + 0.5;
          return (vec2(mod(n, ${look.columns}.0), ${rows - 1}.0 - floor(n / ${look.columns}.0)) + at) / vec2(${look.columns}.0, ${rows}.0);
        }
        void cloudLook(float view, float lift, out vec3 ca, out vec3 cb) {
          vec2 p0 = vCloudAt * vCloudFrame.z - vec2(0.0, lift), p1 = vCloudAt * vCloudFrame.w - vec2(0.0, lift);
          vec2 u0 = cloudCell(view * ${FRAMES}.0 + vCloudFrame.x, p0), u1 = cloudCell(view * ${FRAMES}.0 + vCloudFrame.y, p1);
          ca = mix(texture2D(uCloudA, u0).rgb, texture2D(uCloudA, u1).rgb, vCloudMix.x);
          cb = mix(texture2D(uCloudB, u0).rgb, texture2D(uCloudB, u1).rgb, vCloudMix.x);
          ${standing ? `vec2 rim = abs(mix(p0, p1, vCloudMix.x));
          float whole = 1.0 - smoothstep(0.455, 0.5, max(rim.x, rim.y));
          ca.b *= whole; cb.b *= whole;` : ''}
        }`)
      .replace('#include <color_fragment>', `
        vec3 ca, cb;
        ${standing ? `if (vCloudView.y < 0.999) cloudLook(vCloudView.x, vCloudView.z, ca, cb);
        if (vCloudView.y > 0.001) {
          vec3 na, nb;
          cloudLook(vCloudView.x + 1.0, vCloudView.w, na, nb);
          if (vCloudView.y < 0.999) {
            float seen = vCloudView.y * na.b / max(mix(ca.b, na.b, vCloudView.y), 1e-3);
            ca = vec3(mix(ca.rg, na.rg, seen), mix(ca.b, na.b, vCloudView.y));
            cb = vec3(mix(cb.rg, nb.rg, seen), mix(cb.b, nb.b, vCloudView.y));
          }
          else { ca = na; cb = nb; }
        }` : 'cloudLook(0.0, 0.0, ca, cb);'}
        float cover = smoothstep(vCloudMix.y * 0.85, 0.25 + vCloudMix.y, ca.b) * ca.b;
        vec3 toward = vCloudSun * vCloudSun;
        float open = smoothstep(0.15, 0.85, (ca.r + ca.g + cb.r) / 3.0);
        float facing = vCloudSun.z > 0.0 ? toward.z : 0.0;
        vec3 sky = mix(uCloudSky, vec3(dot(uCloudSky, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.0, 0.97, 0.88), 0.8 * facing)
          * mix(0.15 + 0.85 * ca.g * ca.g, 0.1 + 0.6 * open, facing);
        float sunlit = toward.x * (vCloudSun.x > 0.0 ? ca.r : cb.r)
          + toward.y * (vCloudSun.y > 0.0 ? ca.g : 0.35 * (1.0 - ca.g))
          + toward.z * (vCloudSun.z > 0.0 ? cb.g * mix(0.18, 0.85, open * open) : 0.6 * (1.0 - ca.b));
        sunlit *= 0.35 + 0.9 * sunlit;
        float heat = cb.b * cb.b * (1.0 - vCloudMix.y);
        float hot = ${standing ? 'cb.b' : 'texture2D(uCloudB, cloudCell(vCloudFrame.x, vCloudAt * vCloudFrame.z), 3.5).b'};
        diffuseColor.rgb = vec3(${look.tint.join(', ')})
          * (uCloudSunColor * sunlit + sky)
          * (1.0 - smoothstep(0.03, 0.25, heat))
          + vCloudFlash * (0.25 + 0.75 * cb.g) * ${(BLAST_SMOKE_GAIN * 0.3).toFixed(3)}
          + vec3(0.30, 0.065, 0.008) * hot * hot;
        diffuseColor.a = max(cover, smoothstep(0.02, 0.30, heat)) * vCloudAlpha;
        ${standing ? 'diffuseColor.a *= mix(smoothstep(0.0, 0.07, vCloudAt.y), 1.0, max(vCloudView.x, vCloudView.y));' : ''}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        vec3 flame = vec3(smoothstep(-0.02, 0.42, heat), smoothstep(0.05, 0.75, heat) * 0.84, smoothstep(0.45, 1.1, heat) * 0.55);
        #ifdef USE_FOG
          float veil = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          flame *= 1.0 - veil * ${FIRE_FOG.toFixed(2)};
        #endif
        flame *= 1.0 + (uGlowFire - 1.0) * smoothstep(0.30, 1.0, heat) * (1.0 - 0.45 * smoothstep(0.15, 0.4, vCloudMix.z));
        gl_FragColor.rgb += flame * vCloudAlpha;`)
  }
  material.customProgramCacheKey = () => `fire-clouds-v5-${standing ? 'standing' : 'free'}`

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
    object.setColorAt(i, WHITE)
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
    tall[i] = standing ? 0.85 + hash01(seed * 5 + 6) * 0.35 : 1
    age[i] = -wait
    // 轉角不超過約 60°：煙往上翻、火在下面，轉過頭會看到火往下燒
    spin[i] = (hash01(seed * 5 + 1) * 2 - 1) * (standing ? 0.1 : 1.05)
    turn[i] = standing ? 0 : (hash01(seed * 5 + 2) * 2 - 1) * 0.12
    flip[i] = hash01(seed * 5 + 3) < 0.5 ? -1 : 1
    // 各團燒的快慢不同，不會整片一起熄
    pace[i] = standing ? 0.9 + hash01(seed * 5 + 4) * 0.25 : 0.75 + hash01(seed * 5 + 4) * 0.6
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

    burst(x, y, z, bx, by, bz, radius, seed, onto = false) {
      if (standing) {
        emit(x, y, z, 0, 0, 0, radius, 0, seed * 17)
        const s = seed * 17 + 1, turned = hash01(s * 7 + 5) * Math.PI * 2, off = radius * 0.22
        emit(x + Math.cos(turned) * off, y, z + Math.sin(turned) * off, 0, 0, 0,
          radius * (0.55 + 0.2 * hash01(s * 7 + 6)), 0.05, s)
        return
      }
      if (onto) y += radius * 0.3
      emit(x, y, z, bx, by, bz, radius, 0, seed * 17)
      for (let k = 0; k < LOBES; k++) {
        const s = seed * 17 + k + 1
        // 半角 π = 整個球面
        coneDirection(0, 1, 0, onto ? Math.PI * 0.45 : Math.PI, s, DIR)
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
        py[i]! += (vy[i]! + look.rise * calm) * dt
        pz[i]! += (vz[i]! + SMOKE_WIND.z * calm) * dt
        if (t < 0) continue
        const frame = fireCloudFrame(t * pace[i]!)
        const late = Math.max(0, (t - THIN_FROM) / (FIRE_CLOUD_LIFE - THIN_FROM))
        const d = size[i]! * fireCloudReach(frame, look.reach) * (1 + (look.spread - 1) * late)
        const angle = spin[i]! + turn[i]! * t
        // 圖的中心在爆點上方，轉了之後往斜上方偏
        const lift = look.centre * size[i]! * 0.5 * Math.cos(angle)
        M.makeScale(d, d * tall[i]!, d).setPosition(px[i]!, py[i]! + lift, pz[i]!)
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
