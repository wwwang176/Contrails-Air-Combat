import { hypot3 } from '../core/math'
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, Vector3,
} from 'three'
import { hash01 } from '../core/hash'
import { BLAST_LIGHT_COUNT, createBlastLightUniforms, type BlastLightUniforms } from './blastLights'
import { BLAST_SMOKE_FALLOFF, BLAST_SMOKE_GAIN, type SmokeLightingControl } from './smokeLighting'
import { SMOKE_WIND } from './wind'

/**
 * # 碎片拖的煙帶
 *
 * 每一片冒煙的碎片一條連續的帶子：沿路留下節點，節點之間由面接起來，所以飛得再快也不會斷成
 * 一顆一顆。帶子永遠側面朝向鏡頭；邊緣與濃淡由著色器的雜訊打散，頭細尾粗、越舊越稀。
 *
 * 節點每幀老化並重寫頂點，只上傳活著的那一段。熱路徑：`advance` 與 `step` 不配置。
 */

/** 同時最多幾條。一次爆炸 4 條、每條約 6 秒：32 次爆炸擠在 6 秒內才會蓋掉最舊的 */
export const SMOKE_TRAIL_CAPACITY = 128
/** 節點的間隔，s */
export const SMOKE_TRAIL_INTERVAL = 0.05
/** 一條最多幾個節點。碎片至多冒 1.5 秒（`DEBRIS_SMOKE_SECONDS_MAX`），30 個間隔加頭尾 */
export const SMOKE_TRAIL_NODES = 34
/** 一段煙活多久，s；逐條 ±20% */
export const SMOKE_TRAIL_LIFE = 4.5
const LIFE_JITTER = 0.2
/** 剛冒出來與散掉時的半寬，m */
const RADIUS_FROM = 0.5
const RADIUS_TO = 3.6
/** 煙往上飄，m/s */
const RISE = 0.8
/** 亂流把帶子吹彎的速度，m/s */
const WANDER = 0.9
const ALPHA = 0.85
/** 煙的本色（線性）。比背景的黑煙亮的話，疊在上面會像幾條白線 */
const SOOT = [0.022, 0.02, 0.0185] as const

export interface SmokeTrails {
  readonly object: Mesh
  /** 還看得見的有幾條 */
  readonly live: number
  readonly lighting: SmokeLightingControl & { setAmbient(sky: Color, intensity: number): void }
  /**
   * 某一片碎片這一幀在哪裡。每幀呼叫，停止呼叫就是停煙。
   *
   * @param key 碎片的格號，0～`keys`−1
   * @param strength 冒得多濃，1 → 0。**只會變小**；變大就是同一格換了一片新的，另起一條
   */
  advance(key: number, x: number, y: number, z: number, strength: number): void
  step(dt: number): void
  reset(): void
  dispose(): void
}

export function createSmokeTrails(
  keys: number, blast: BlastLightUniforms = createBlastLightUniforms(),
): SmokeTrails {
  const T = SMOKE_TRAIL_CAPACITY, N = SMOKE_TRAIL_NODES
  const px = new Float32Array(T * N), py = new Float32Array(T * N), pz = new Float32Array(T * N)
  const nodeAge = new Float32Array(T * N), nodeStrength = new Float32Array(T * N)
  /** 冒出來時離起點多遠，m。雜訊貼在這上面，帶子變形時花紋不滑動 */
  const along = new Float32Array(T * N)
  const count = new Uint8Array(T), life = new Float32Array(T), seedOf = new Float32Array(T)
  /** 這一條屬於哪個格號；停煙或被蓋掉之後是 −1 */
  const keyOf = new Int32Array(T).fill(-1)
  const trailOf = new Int32Array(keys).fill(-1)
  let next = 0, born = 0, live = 0

  const vertices = T * N * 2
  const attribute = (n: number): BufferAttribute => {
    const a = new BufferAttribute(new Float32Array(vertices * n), n)
    a.setUsage(DynamicDrawUsage)
    return a
  }
  const position = attribute(3), tangent = attribute(3)
  /** 哪一側（±1）、沿路幾公尺、老化比例、半寬 */
  const shape = attribute(4)
  /** 不透明度、這一條的種子 */
  const look = attribute(2)
  const attributes = [position, tangent, shape, look]
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', position)
  geometry.setAttribute('aTangent', tangent)
  geometry.setAttribute('aShape', shape)
  geometry.setAttribute('aLook', look)
  const index = new BufferAttribute(new Uint16Array(T * (N - 1) * 6), 1)
  index.setUsage(DynamicDrawUsage)
  geometry.setIndex(index)
  geometry.setDrawRange(0, 0)

  const uniforms = {
    uTrailSun: { value: new Vector3(0, 1, 0) },
    uTrailSunColor: { value: new Color(1, 1, 1) },
    uTrailSky: { value: new Color(0.3, 0.35, 0.4) },
    ...blast,
  }
  // 【forceSinglePass】預設分兩趟畫、每趟都重查著色器程式；帶子永遠正對鏡頭，只看得到一面
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true })
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aTangent;
        attribute vec4 aShape;
        attribute vec2 aLook;
        uniform vec3 uTrailSun;
        uniform vec3 uBlastLightPos[${BLAST_LIGHT_COUNT}];
        uniform vec3 uBlastLightColor[${BLAST_LIGHT_COUNT}];
        uniform float uBlastLightRadius[${BLAST_LIGHT_COUNT}];
        varying vec4 vTrail;
        varying vec3 vTrailSun;
        varying vec3 vTrailFlash;
        varying float vTrailAlpha;`)
      .replace('#include <project_vertex>', `
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vec3 way = mat3(modelViewMatrix) * aTangent;
        vec3 eye = normalize(-mvPosition.xyz);
        vec3 side = cross(way, eye);
        float bend = length(side);
        side = bend > 1e-3 ? side / bend : vec3(1.0, 0.0, 0.0);
        mvPosition.xyz += side * aShape.x * aShape.w;
        gl_Position = projectionMatrix * mvPosition;
        vTrail = vec4(aShape.xyz, aLook.y);
        vTrailAlpha = aLook.x * smoothstep(1.0, 10.0, -mvPosition.z);
        vec3 toSun = normalize(mat3(viewMatrix) * uTrailSun);
        vTrailSun = vec3(dot(toSun, side), dot(toSun, way), dot(toSun, eye));
        vTrailFlash = vec3(0.0);
        for (int i = 0; i < ${BLAST_LIGHT_COUNT}; i++) {
          float reach = max(uBlastLightRadius[i], 1.0);
          vec3 gap = position - uBlastLightPos[i];
          vTrailFlash += uBlastLightColor[i] * pow(clamp(1.0 - dot(gap, gap) / (reach * reach), 0.0, 1.0), ${BLAST_SMOKE_FALLOFF.toFixed(1)});
        }`)
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uTrailSunColor;
        uniform vec3 uTrailSky;
        varying vec4 vTrail;
        varying vec3 vTrailSun;
        varying vec3 vTrailFlash;
        varying float vTrailAlpha;
        float trailHash(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * 0.1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        float trailNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(trailHash(i), trailHash(i + vec2(1.0, 0.0)), f.x),
            mix(trailHash(i + vec2(0.0, 1.0)), trailHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float trailPuffs(vec2 p, float blur) {
          return mix(trailNoise(p), 0.5, smoothstep(0.4, 1.0, blur)) * 0.55
            + mix(trailNoise(p * 2.3 + 7.1), 0.5, smoothstep(0.4, 1.0, blur * 2.3)) * 0.30
            + mix(trailNoise(p * 5.1 + 3.7), 0.5, smoothstep(0.4, 1.0, blur * 5.1)) * 0.15;
        }`)
      .replace('#include <color_fragment>', `
        float run = vTrail.y / 1.5 + vTrail.w;
        float across = vTrail.x * 1.25 + (trailNoise(vec2(run * 0.4, vTrail.w)) - 0.5) * 0.8;
        vec2 at = vec2(run, across * 1.1 + vTrail.w * 3.0);
        float blur = max(length(dFdx(at)), length(dFdy(at)));
        float puffs = trailPuffs(at, blur);
        float body = 1.0 - across * across;
        float thick = body * 1.35 + (puffs - 0.5) * 2.8 - vTrail.z * 0.6;
        float cover = smoothstep(0.0, 0.9, thick) * smoothstep(1.0, 0.7, abs(vTrail.x));
        float bump = puffs - trailPuffs(at + vTrailSun.yx * 0.35, blur);
        float round = clamp(across, -1.0, 1.0);
        float lit = clamp(0.45 + 0.55 * (round * vTrailSun.x + sqrt(1.0 - round * round) * vTrailSun.z) + bump * 1.8, 0.0, 1.0);
        diffuseColor.rgb = vec3(${SOOT.join(', ')}) * (uTrailSunColor * lit + uTrailSky * 0.7)
          + vTrailFlash * ${(BLAST_SMOKE_GAIN * 0.2).toFixed(3)};
        diffuseColor.a = cover * vTrailAlpha;`)
  }
  material.customProgramCacheKey = () => 'smoke-trails-v1'

  const object = new Mesh(geometry, material)
  // 包圍球是建立時算的（全部在原點），開著剔除的話鏡頭一離開原點就整批消失
  object.frustumCulled = false

  function release(t: number): void {
    const k = keyOf[t]!
    if (k >= 0 && trailOf[k] === t) trailOf[k] = -1
    keyOf[t] = -1
  }

  function start(key: number): number {
    const old = trailOf[key]!
    if (old >= 0) release(old)
    const t = next
    next = (next + 1) % T
    release(t)
    count[t] = 0
    keyOf[t] = key
    trailOf[key] = t
    born++
    life[t] = SMOKE_TRAIL_LIFE * (1 + (hash01(born * 3 + 1) * 2 - 1) * LIFE_JITTER)
    seedOf[t] = hash01(born * 3 + 2) * 60
    return t
  }

  return {
    object,
    get live() { return live },
    lighting: {
      enabled: true,
      setEnabled() {},
      setLight(direction, color, intensity) {
        uniforms.uTrailSun.value.copy(direction).normalize()
        uniforms.uTrailSunColor.value.copy(color).multiplyScalar(intensity)
      },
      setAmbient(sky, intensity) { uniforms.uTrailSky.value.copy(sky).multiplyScalar(intensity) },
    },

    advance(key, x, y, z, strength) {
      let t = trailOf[key]!
      if (t < 0 || (count[t]! > 0 && strength > nodeStrength[t * N + count[t]! - 1]!)) t = start(key)
      const base = t * N
      let n = count[t]!
      // 最後一個節點是頭端，每幀貼著碎片；與前一個隔夠久了才留在原地、另接一個新的頭端
      if (n < 2 || (n < N && nodeAge[base + n - 2]! - nodeAge[base + n - 1]! >= SMOKE_TRAIL_INTERVAL)) count[t] = ++n
      const i = base + n - 1
      px[i] = x; py[i] = y; pz[i] = z
      nodeAge[i] = 0
      nodeStrength[i] = strength
      along[i] = n < 2 ? 0 : along[i - 1]! + hypot3(x - px[i - 1]!, y - py[i - 1]!, z - pz[i - 1]!)
    },

    step(dt) {
      live = 0
      let v = 0, w = 0
      for (let t = 0; t < T; t++) {
        const n = count[t]!
        if (n === 0) continue
        const base = t * N, span = life[t]!, seed = seedOf[t]!
        // 頭端是最年輕的；它也過期了，整條就沒了
        if (nodeAge[base + n - 1]! + dt >= span) { count[t] = 0; release(t); continue }
        live++
        for (let i = base; i < base + n; i++) {
          const age = nodeAge[i]! + dt, calm = 1 - Math.exp(-age)
          nodeAge[i] = age
          const s = along[i]! * 0.09 + seed
          px[i]! += (SMOKE_WIND.x + Math.sin(s * 1.7 + seed) * WANDER) * calm * dt
          py[i]! += (RISE + Math.sin(s * 1.3 + seed * 2) * WANDER) * calm * dt
          pz[i]! += (SMOKE_WIND.z + Math.sin(s * 1.9 + seed * 3) * WANDER) * calm * dt
        }
        if (n < 2) continue
        for (let j = 0; j < n; j++) {
          const i = base + j, a = j > 0 ? i - 1 : i, b = j < n - 1 ? i + 1 : i
          let tx = px[b]! - px[a]!, ty = py[b]! - py[a]!, tz = pz[b]! - pz[a]!
          const length = Math.sqrt(tx * tx + ty * ty + tz * tz)
          if (length > 1e-6) { tx /= length; ty /= length; tz /= length } else { tx = 0; ty = 0; tz = 1 }
          const old = Math.min(1, nodeAge[i]! / span), strong = nodeStrength[i]!
          const radius = (RADIUS_FROM + (RADIUS_TO - RADIUS_FROM) * Math.sqrt(old)) * (0.55 + 0.45 * strong)
          // 兩端都收到零，不留切齊的邊
          const end = Math.min(1, j / 2) * Math.min(1, strong * 4)
          const alpha = ALPHA * end * (1 - old) ** 1.3
          for (let side = -1; side <= 1; side += 2) {
            position.setXYZ(v, px[i]!, py[i]!, pz[i]!)
            tangent.setXYZ(v, tx, ty, tz)
            shape.setXYZW(v, side, along[i]!, old, radius)
            look.setXY(v, alpha, seed)
            v++
          }
          if (j === 0) continue
          index.setX(w++, v - 4); index.setX(w++, v - 3); index.setX(w++, v - 2)
          index.setX(w++, v - 2); index.setX(w++, v - 3); index.setX(w++, v - 1)
        }
      }
      geometry.setDrawRange(0, w)
      if (w === 0) return
      for (const a of attributes) {
        a.clearUpdateRanges()
        a.addUpdateRange(0, v * a.itemSize)
        a.needsUpdate = true
      }
      index.clearUpdateRanges()
      index.addUpdateRange(0, w)
      index.needsUpdate = true
    },

    reset() {
      count.fill(0)
      keyOf.fill(-1)
      trailOf.fill(-1)
      next = 0
      live = 0
      geometry.setDrawRange(0, 0)
    },

    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
