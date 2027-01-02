import { hypot3 } from '../core/math'
import { BackSide, BoxGeometry, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, type Color, type Data3DTexture, Vector3 } from 'three'
import { hash01 } from '../core/hash'
import { CLOUD_VEIL_GLSL, cloudVeil } from './cloudVeil'
import { GLOW_GAIN } from './glowGain'
import { NOISE_SIZE } from './smokeVolumeData'
import { SMOKE_WIND } from './wind'

/**
 * 飛機拖的長煙：沿路留下節點，兩個節點之間是一節圓柱，著色器算視線穿過這一節多厚。
 * 相鄰兩節以同一個平面為界，厚度剛好接得起來，所以從正後方順著看也是連續的。
 */
const TRAILS = 40, NODES = 128, SEGMENTS = 4096
/** 節點間隔、沒有指定時煙活多久，s。活得比 `NODES × INTERVAL` 久的話尾端會被切掉 */
const INTERVAL = 0.1, LIFE = 10
/** 剛冒出來與散掉時的半徑，m */
const FROM = 0.8, TO = 11
/** 出口的火苗燒多久、煙到幾秒時收細完，s */
const FLAME = 0.24, SLIM = 1.5
const RISE = 0.8, WANDER = 0.8
/** 視線每走幾公尺看一次：`hop` 加上距離的 `far` 倍，最粗是半徑的 `wide` 倍，一節最多看 `most` 次。順著煙看時一節要穿過很長，看得太疏會出現一道道弧線。
 *  看的位置從這一節的中心往前後每 `hop` 一格，頭尾兩格只算落在這一節裡的長度。從鏡頭數起的話，鏡頭一動格子就在煙裡滑動，花紋會抖；照每條視線的長度平分的話，次數一變就有一道邊 */
const LOOK = { hop: 1.2, far: 0.035, wide: 0.45, most: 20 } as const

export function createLongTrail(noise: Data3DTexture) {
  const size = TRAILS * NODES
  const p = new Float32Array(size * 3), age = new Float32Array(size), strong = new Float32Array(size), along = new Float32Array(size)
  const count = new Uint16Array(TRAILS), head = new Uint16Array(TRAILS), seed = new Float32Array(TRAILS), girth = new Float32Array(TRAILS), open = new Uint8Array(TRAILS), life = new Float32Array(TRAILS), slim = new Float32Array(TRAILS)
  const names = ['aFrom', 'aTo', 'aIn', 'aOut'] as const
  const parts = names.map(() => { const a = new InstancedBufferAttribute(new Float32Array(SEGMENTS * 4), 4); a.setUsage(DynamicDrawUsage); return a })
  /** 每一節的資料照產生的順序放（`names` 那四項各四格），`arrange` 再由遠到近抄進 `parts` */
  const made = new Float32Array(SEGMENTS * 16), away = new Float32Array(SEGMENTS), order = new Uint16Array(SEGMENTS)
  let segments = 0
  const geometry = new BoxGeometry(2, 2, 1)
  names.forEach((n, i) => geometry.setAttribute(n, parts[i] as BufferAttribute))
  const uniforms = {
    uNoise: { value: noise }, uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Vector3(1, 1, 1) }, uSky: { value: new Vector3(0.3, 0.35, 0.4) },
    /** 煙整體飄了多遠：花紋跟著煙走 */
    uDrift: { value: new Vector3() }, uGlowFire: GLOW_GAIN.fire, ...cloudVeil,
  }
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, side: BackSide, premultipliedAlpha: true })
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms)
    const shared = 'varying vec3 vAt; flat varying vec4 vFrom; flat varying vec4 vTo; flat varying vec4 vIn; flat varying vec4 vOut;'
    // aFrom、aTo：位置與半徑。aIn、aOut：那一端的走向（長度是這一條的煙活幾秒）與老化比例（整數部分是濃度 0～100，沒有火苗的加 1000）
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aFrom; attribute vec4 aTo; attribute vec4 aIn; attribute vec4 aOut; ${shared}`)
      .replace('#include <project_vertex>', `
        vec3 way = aTo.xyz - aFrom.xyz; float span = max(length(way), 1e-3); way /= span;
        vec3 a = normalize(cross(way, abs(way.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), b = cross(way, a);
        float wide = max(aFrom.w, aTo.w), over = 0.35 * wide;
        vAt = 0.5 * (aFrom.xyz + aTo.xyz) + (a * position.x + b * position.y) * wide + way * position.z * (span + 2.0 * over);
        vFrom = aFrom; vTo = aTo; vIn = aIn; vOut = aOut;
        vec4 mvPosition = viewMatrix * vec4(vAt, 1.0);
        gl_Position = projectionMatrix * mvPosition;`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      precision highp sampler3D;
      uniform sampler3D uNoise; uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uSky; uniform vec3 uDrift; uniform float uGlowFire; uniform mat4 projectionMatrix; ${shared}
      float richOf(float w) { float k = floor(w); return (k - 1000.0 * step(500.0, k)) * 0.01; }
      float grain = 0.0;
      ${CLOUD_VEIL_GLSL}
      float lumps(vec3 x) { return 0.6 * textureLod(uNoise, x * 0.035, grain + ${Math.log2(0.035 * NOISE_SIZE).toFixed(3)}).a + 0.4 * textureLod(uNoise, x.zxy * 0.11, grain + ${Math.log2(0.11 * NOISE_SIZE).toFixed(3)}).a; }`)
      .replace('#include <color_fragment>', `
        vec3 ray = normalize(vAt - cameraPosition), way = normalize(vTo.xyz - vFrom.xyz), o = cameraPosition - vFrom.xyz;
        float wide = max(vFrom.w, vTo.w), pixel = max(length(dFdx(ray)), length(dFdy(ray)));
        vec3 k = ray - way * dot(ray, way), m = o - way * dot(o, way);
        float A = max(dot(k, k), 1e-6), B = dot(k, m), C = dot(m, m) - wide * wide, D = B * B - A * C;
        if (D <= 0.0) discard;
        float lo = max((-B - sqrt(D)) / A, 0.3), hi = (-B + sqrt(D)) / A;
        float sa = dot(ray, vIn.xyz), ea = -dot(o, vIn.xyz), sb = dot(ray, vOut.xyz), eb = dot(vTo.xyz - cameraPosition, vOut.xyz);
        if (sa > 1e-5) lo = max(lo, ea / sa); else if (sa < -1e-5) hi = min(hi, ea / sa); else if (ea > 0.0) discard;
        if (sb > 1e-5) hi = min(hi, eb / sb); else if (sb < -1e-5) lo = max(lo, eb / sb); else if (eb < 0.0) discard;
        if (hi <= lo) discard;
        float mid = length(0.5 * (vFrom.xyz + vTo.xyz) - cameraPosition), hop = max(min(${LOOK.hop.toFixed(2)} + ${LOOK.far.toFixed(3)} * mid, ${LOOK.wide.toFixed(2)} * wide), (2.0 * wide + length(vTo.xyz - vFrom.xyz)) / ${LOOK.most}.0);
        float first = floor((lo - mid) / hop), part, left = 1.0, far = 0.0, seen = 0.0, heat = 0.0;
        vec3 sum = vec3(0.0);
        for (int i = 0; i < ${LOOK.most + 2}; i++) {
          float a0 = max(lo, mid + (first + float(i)) * hop), a1 = min(hi, mid + (first + float(i) + 1.0) * hop), t = 0.5 * (a0 + a1);
          if (a0 >= hi || left < 0.02) break;
          part = max(a1 - a0, 0.0);
          grain = log2(max(max(t * pixel, 0.15 * hop), 1e-3));
          vec3 x = cameraPosition + ray * t;
          float da = dot(x - vFrom.xyz, vIn.xyz), db = dot(vTo.xyz - x, vOut.xyz), at = clamp(da / max(da + db, 1e-4), 0.0, 1.0);
          float r = mix(vFrom.w, vTo.w, at), old = mix(fract(vIn.w), fract(vOut.w), at), rich = mix(richOf(vIn.w), richOf(vOut.w), at), fire = 1.0 - mix(step(500.0, vIn.w), step(500.0, vOut.w), at);
          vec3 out_ = (x - mix(vFrom.xyz, vTo.xyz, at)) / r, y = x - uDrift;
          float n = lumps(y), body = 1.0 - dot(out_, out_);
          float d = smoothstep(0.0, 0.55, body * 1.15 + (n - 0.5) * mix(2.6, 4.6, min(1.0, 2.0 * old)) - 0.2 - 0.6 * old) * smoothstep(0.0, 0.25, body) * rich * pow(1.0 - old, 1.2);
          if (d <= 0.001) continue;
          float a = 1.0 - exp(-d * part * 3.4 / (0.35 * r + 0.8));
          float lit = clamp(0.42 + 0.5 * dot(out_, uSun) + (left * a > 0.01 ? (n - lumps(y + uSun * 0.35 * r)) * smoothstep(0.01, 0.04, left * a) : 0.0) * 1.8, 0.0, 1.0);
          sum += left * a * vec3(0.024, 0.022, 0.0205) * (uSunColor * lit + uSky * (0.55 + 0.45 * out_.y));
          float young = max(0.0, 1.0 - old * length(vIn.xyz) / ${FLAME.toFixed(2)});
          heat += fire * left * a * rich * young * young * smoothstep(0.42, 0.66, n + 0.12 * young) * smoothstep(1.0, 0.8, young) * 1.5;
          far += left * a * t; seen += left * a;
          left *= 1.0 - a;
        }
        if (seen < 0.003) discard;
        far /= seen;
        heat = min(heat, 1.2);
        vec3 flame = vec3(smoothstep(-0.02, 0.42, heat), smoothstep(0.05, 0.75, heat) * 0.84, smoothstep(0.45, 1.1, heat) * 0.55) * smoothstep(0.004, 0.02, heat);
        diffuseColor.rgb = (sum * (1.0 - smoothstep(0.03, 0.25, heat)) + flame * (1.0 + (uGlowFire - 1.0) * smoothstep(0.3, 1.0, heat))) / seen;
        diffuseColor.a = seen;
        vec4 spot = projectionMatrix * viewMatrix * vec4(cameraPosition + ray * far, 1.0);
        diffuseColor.a *= cloudVeilAt(spot.xy / spot.w * 0.5 + 0.5, far);
        float z = far * (viewMatrix * vec4(ray, 0.0)).z;
        gl_FragDepth = clamp(0.5 - 0.5 * (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / z, 0.0, 1.0);`)
  }
  material.customProgramCacheKey = () => 'long-trail'
  const object = new InstancedMesh(geometry, material, SEGMENTS)
  object.frustumCulled = false
  object.count = 0
  const T = [new Vector3(), new Vector3()] as const
  /** 第 j 個節點（0 最舊）放在環狀緩衝的哪一格 */
  const cellOf = (t: number, j: number): number => t * NODES + (head[t]! - count[t]! + j + NODES) % NODES
  /** 第 j 個節點那裡煙的走向，長度是這一條的壽命 */
  const way = (t: number, n: number, j: number, out: Vector3): void => {
    const a = cellOf(t, Math.max(0, j - 1)), b = cellOf(t, Math.min(n - 1, j + 1))
    out.set(p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!).setLength(life[t]!)
  }
  /** 第 `i` 格活了壽命的幾成 */
  const old = (t: number, i: number): number => Math.min(0.999, age[i]! / life[t]!)
  const wide = (t: number, i: number): number => {
    // 一陣一陣地冒：粗細沿路有起伏
    const s = along[i]! * 0.06 + seed[t]!, puff = 1 + 0.28 * Math.sin(s) * Math.sin(s * 0.37 + 1) + 0.16 * Math.sin(s * 2.3)
    return (FROM + (TO - FROM) * Math.sqrt(old(t, i))) * puff * girth[t]! * (1 + (slim[t]! - 1) * Math.min(1, Math.max(0, (age[i]! - FLAME) / (SLIM - FLAME))))
  }
  /** 遠的排前面。回整數：直接相減的話每比一次就配置一個小數物件 */
  const farFirst = (a: number, b: number): number => away[a]! > away[b]! ? -1 : away[a]! < away[b]! ? 1 : 0
  let next = 0, born = 0
  return {
    object,
    lighting: {
      setLight(d: Vector3, c: Color, k: number): void { uniforms.uSun.value.copy(d).normalize(); uniforms.uSunColor.value.set(c.r, c.g, c.b).multiplyScalar(k) },
      setAmbient(c: Color, k: number): void { uniforms.uSky.value.set(c.r, c.g, c.b).multiplyScalar(k) },
    },
    /** 開一條新的，回傳編號；每一條都還在冒時回 −1，`advance`、`stop` 收到 −1 不做事。
     *  先挑散完的，再挑已經停的：搶走還在冒的那一條，煙會在兩架飛機之間拉來拉去。`width` 是粗細的倍率，`seconds` 是每一段煙活多久，
     *  `thin` 是離開火苗之後的煙再細幾倍（火苗不受影響） */
    start(width = 1, seconds = LIFE, thin = 1): number { 
      let t = -1
      for (let k = 0; k < TRAILS; k++) {
        const c = (next + k) % TRAILS
        if (open[c] === 1) continue
        if (count[c] === 0) { t = c; break }
        if (t < 0) t = c
      }
      if (t < 0) return -1
      next = (t + 1) % TRAILS
      count[t] = 0; head[t] = 0; open[t] = 1; girth[t] = width; life[t] = seconds; slim[t] = thin; seed[t] = hash01(++born * 5 + 1) * 40
      return t
    },
    stop(t: number): void { if (t >= 0) open[t] = 0 },
    /** 冒煙的地方這一幀在哪。`burning` = 出口有火苗 */
    advance(t: number, x: number, y: number, z: number, strength: number, burning = true): void {
      if (t < 0 || open[t] === 0) return
      const n = count[t]!
      // 最後一個節點貼著飛機走；與前一個隔夠久了才留在原地、另接一個
      if (n < 2 || age[cellOf(t, n - 2)]! >= INTERVAL) { head[t] = (head[t]! + 1) % NODES; count[t] = Math.min(NODES, n + 1) }
      const m = count[t]!, i = cellOf(t, m - 1)
      p.set([x, y, z], i * 3); age[i] = 0; strong[i] = burning ? strength : strength + 10
      const b = m > 1 ? cellOf(t, m - 2) : i
      along[i] = m > 1 ? along[b]! + hypot3(x - p[b * 3]!, y - p[b * 3 + 1]!, z - p[b * 3 + 2]!) : 0
    },
    step(dt: number): void {
      uniforms.uDrift.value.x += SMOKE_WIND.x * dt; uniforms.uDrift.value.y += RISE * dt; uniforms.uDrift.value.z += SMOKE_WIND.z * dt
      let k = 0
      for (let t = 0; t < TRAILS; t++) {
        for (let j = 0; j < count[t]!; j++) {
          const i = cellOf(t, j)
          age[i]! += dt
          const s = along[i]! * 0.045 + seed[t]!, calm = 1 - Math.exp(-age[i]!)
          p[i * 3]! += (SMOKE_WIND.x + Math.sin(s * 1.7 + seed[t]!) * WANDER) * calm * dt
          p[i * 3 + 1]! += (RISE + Math.sin(s * 1.3 + seed[t]! * 2) * WANDER) * calm * dt
          p[i * 3 + 2]! += (SMOKE_WIND.z + Math.sin(s * 1.9 + seed[t]! * 3) * WANDER) * calm * dt
        }
        while (count[t]! > 0 && age[cellOf(t, 0)]! >= life[t]!) count[t]!--
        const n = count[t]!
        for (let j = 0; j + 1 < n && k < SEGMENTS; j++) {
          const a = cellOf(t, j), b = cellOf(t, j + 1)
          if (hypot3(p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!) < 0.05) continue
          way(t, n, j, T[0]); way(t, n, j + 1, T[1])
          const o = k++ * 16
          made[o] = p[a * 3]!; made[o + 1] = p[a * 3 + 1]!; made[o + 2] = p[a * 3 + 2]!; made[o + 3] = wide(t, a)
          made[o + 4] = p[b * 3]!; made[o + 5] = p[b * 3 + 1]!; made[o + 6] = p[b * 3 + 2]!; made[o + 7] = wide(t, b)
          made[o + 8] = T[0].x; made[o + 9] = T[0].y; made[o + 10] = T[0].z; made[o + 11] = Math.round(strong[a]! * 100) + old(t, a)
          made[o + 12] = T[1].x; made[o + 13] = T[1].y; made[o + 14] = T[1].z; made[o + 15] = Math.round(strong[b]! * 100) + old(t, b)
        }
      }
      segments = k
    },
    /** 每幀畫之前照鏡頭的位置由遠到近排好，不然遠處的煙與火光會蓋到近處的煙上面。
     *  遠近用兩端距離的平均：相鄰兩節比的正好是鏡頭在它們交界面的哪一側 */
    arrange(eye: Vector3): void {
      for (let i = 0; i < segments; i++) {
        const o = i * 16
        order[i] = i
        away[i] = hypot3(made[o]! - eye.x, made[o + 1]! - eye.y, made[o + 2]! - eye.z) + hypot3(made[o + 4]! - eye.x, made[o + 5]! - eye.y, made[o + 6]! - eye.z)
      }
      order.subarray(0, segments).sort(farFirst)
      for (let m = 0; m < 4; m++) {
        const a = parts[m]!, list = a.array
        for (let i = 0; i < segments; i++) for (let e = 0, o = order[i]! * 16 + m * 4; e < 4; e++) list[i * 4 + e] = made[o + e]!
        a.clearUpdateRanges(); a.addUpdateRange(0, segments * 4); a.needsUpdate = true
      }
      object.count = segments
    },
    reset(): void { count.fill(0); open.fill(0); segments = 0; object.count = 0 },
  }
}
