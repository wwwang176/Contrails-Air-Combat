import { BackSide, BoxGeometry, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, type Color, type Data3DTexture, Vector3 } from 'three'
import { hash01 } from '../core/hash'
import { GLOW_GAIN } from './glowGain'
import { SMOKE_WIND } from './wind'

/**
 * 飛機拖的長煙：沿路留下節點，兩個節點之間是一節圓柱，著色器算視線穿過這一節多厚。
 * 相鄰兩節以同一個平面為界，厚度剛好接得起來，所以從正後方順著看也是連續的。
 */
const TRAILS = 24, NODES = 128, SEGMENTS = 2048
/** 節點間隔、煙活多久，s */
const INTERVAL = 0.1, LIFE = 10
/** 剛冒出來與散掉時的半徑，m */
const FROM = 0.8, TO = 11
const RISE = 0.8, WANDER = 0.8

export function createLongTrail(noise: Data3DTexture) {
  const size = TRAILS * NODES
  const p = new Float32Array(size * 3), age = new Float32Array(size), strong = new Float32Array(size), along = new Float32Array(size)
  const count = new Uint16Array(TRAILS), head = new Uint16Array(TRAILS), seed = new Float32Array(TRAILS), girth = new Float32Array(TRAILS), open = new Uint8Array(TRAILS)
  const names = ['aFrom', 'aTo', 'aIn', 'aOut'] as const
  const parts = names.map(() => { const a = new InstancedBufferAttribute(new Float32Array(SEGMENTS * 4), 4); a.setUsage(DynamicDrawUsage); return a })
  const [from, to, enter, leave] = parts as [InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute]
  const geometry = new BoxGeometry(2, 2, 1)
  names.forEach((n, i) => geometry.setAttribute(n, parts[i] as BufferAttribute))
  const uniforms = {
    uNoise: { value: noise }, uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Vector3(1, 1, 1) }, uSky: { value: new Vector3(0.3, 0.35, 0.4) },
    /** 煙整體飄了多遠：花紋跟著煙走 */
    uDrift: { value: new Vector3() }, uGlowFire: GLOW_GAIN.fire,
  }
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, side: BackSide, premultipliedAlpha: true })
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms)
    const shared = 'varying vec3 vAt; flat varying vec4 vFrom; flat varying vec4 vTo; flat varying vec4 vIn; flat varying vec4 vOut;'
    // aFrom、aTo：位置與半徑。aIn、aOut：那一端的走向與老化比例（整數部分是濃度 0～100，沒有火苗的加 1000）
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
      float lumps(vec3 x) { return 0.6 * textureLod(uNoise, x * 0.035, 0.0).a + 0.4 * textureLod(uNoise, x.zxy * 0.11, 0.0).a; }`)
      .replace('#include <color_fragment>', `
        vec3 ray = normalize(vAt - cameraPosition), way = normalize(vTo.xyz - vFrom.xyz), o = cameraPosition - vFrom.xyz;
        float wide = max(vFrom.w, vTo.w);
        vec3 k = ray - way * dot(ray, way), m = o - way * dot(o, way);
        float A = max(dot(k, k), 1e-6), B = dot(k, m), C = dot(m, m) - wide * wide, D = B * B - A * C;
        if (D <= 0.0) discard;
        float lo = max((-B - sqrt(D)) / A, 0.3), hi = (-B + sqrt(D)) / A;
        float sa = dot(ray, vIn.xyz), ea = -dot(o, vIn.xyz), sb = dot(ray, vOut.xyz), eb = dot(vTo.xyz - cameraPosition, vOut.xyz);
        if (sa > 1e-5) lo = max(lo, ea / sa); else if (sa < -1e-5) hi = min(hi, ea / sa); else if (ea > 0.0) discard;
        if (sb > 1e-5) hi = min(hi, eb / sb); else if (sb < -1e-5) lo = max(lo, eb / sb); else if (eb < 0.0) discard;
        if (hi <= lo) discard;
        float part = (hi - lo) / 4.0, left = 1.0, far = 0.0, seen = 0.0, heat = 0.0;
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          float t = lo + part * (float(i) + 0.5);
          vec3 x = cameraPosition + ray * t;
          float da = dot(x - vFrom.xyz, vIn.xyz), db = dot(vTo.xyz - x, vOut.xyz), at = clamp(da / max(da + db, 1e-4), 0.0, 1.0);
          float r = mix(vFrom.w, vTo.w, at), old = mix(fract(vIn.w), fract(vOut.w), at), rich = mix(richOf(vIn.w), richOf(vOut.w), at), fire = 1.0 - mix(step(500.0, vIn.w), step(500.0, vOut.w), at);
          vec3 out_ = (x - mix(vFrom.xyz, vTo.xyz, at)) / r, y = x - uDrift;
          float n = lumps(y), body = 1.0 - dot(out_, out_);
          float d = smoothstep(0.0, 0.55, body * 1.15 + (n - 0.5) * mix(2.6, 4.6, min(1.0, 2.0 * old)) - 0.2 - 0.6 * old) * rich * pow(1.0 - old, 1.2);
          if (d <= 0.001) continue;
          float a = 1.0 - exp(-d * part * 3.4 / (0.35 * r + 0.8));
          float lit = clamp(0.42 + 0.5 * dot(out_, uSun) + (n - lumps(y + uSun * 0.35 * r)) * 1.8, 0.0, 1.0);
          sum += left * a * vec3(0.024, 0.022, 0.0205) * (uSunColor * lit + uSky * (0.55 + 0.45 * out_.y));
          float young = max(0.0, 1.0 - old * ${(LIFE / 0.24).toFixed(1)});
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
  let next = 0, born = 0
  return {
    object,
    lighting: {
      setLight(d: Vector3, c: Color, k: number): void { uniforms.uSun.value.copy(d).normalize(); uniforms.uSunColor.value.set(c.r, c.g, c.b).multiplyScalar(k) },
      setAmbient(c: Color, k: number): void { uniforms.uSky.value.set(c.r, c.g, c.b).multiplyScalar(k) },
    },
    /** 開一條新的，回傳編號。`width` 是粗細的倍率 */
    start(width = 1): number { const t = next; next = (next + 1) % TRAILS; count[t] = 0; head[t] = 0; open[t] = 1; girth[t] = width; seed[t] = hash01(++born * 5 + 1) * 40; return t },
    stop(t: number): void { open[t] = 0 },
    /** 冒煙的地方這一幀在哪。`burning` = 出口有火苗 */
    advance(t: number, x: number, y: number, z: number, strength: number, burning = true): void {
      if (open[t] === 0) return
      const n = count[t]!
      // 最後一個節點貼著飛機走；與前一個隔夠久了才留在原地、另接一個
      if (n < 2 || age[cellOf(t, n - 2)]! >= INTERVAL) { head[t] = (head[t]! + 1) % NODES; count[t] = Math.min(NODES, n + 1) }
      const m = count[t]!, i = cellOf(t, m - 1)
      p.set([x, y, z], i * 3); age[i] = 0; strong[i] = burning ? strength : strength + 10
      const b = m > 1 ? cellOf(t, m - 2) : i
      along[i] = m > 1 ? along[b]! + Math.hypot(x - p[b * 3]!, y - p[b * 3 + 1]!, z - p[b * 3 + 2]!) : 0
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
        while (count[t]! > 0 && age[cellOf(t, 0)]! >= LIFE) count[t]!--
        const n = count[t]!
        const way = (j: number, out: Vector3): void => {
          const a = cellOf(t, Math.max(0, j - 1)), b = cellOf(t, Math.min(n - 1, j + 1))
          out.set(p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!).normalize()
        }
        for (let j = 0; j + 1 < n && k < SEGMENTS; j++) {
          const a = cellOf(t, j), b = cellOf(t, j + 1)
          if (Math.hypot(p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!) < 0.05) continue
          way(j, T[0]); way(j + 1, T[1])
          const old = (i: number): number => Math.min(0.999, age[i]! / LIFE), wide = (i: number): number => {
            // 一陣一陣地冒：粗細沿路有起伏
            const s = along[i]! * 0.06 + seed[t]!, puff = 1 + 0.28 * Math.sin(s) * Math.sin(s * 0.37 + 1) + 0.16 * Math.sin(s * 2.3)
            return (FROM + (TO - FROM) * Math.sqrt(old(i))) * puff * girth[t]!
          }
          from.setXYZW(k, p[a * 3]!, p[a * 3 + 1]!, p[a * 3 + 2]!, wide(a)); to.setXYZW(k, p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]!, wide(b))
          enter.setXYZW(k, T[0].x, T[0].y, T[0].z, Math.round(strong[a]! * 100) + old(a)); leave.setXYZW(k++, T[1].x, T[1].y, T[1].z, Math.round(strong[b]! * 100) + old(b))
        }
      }
      object.count = k
      for (const a of parts) { a.clearUpdateRanges(); a.addUpdateRange(0, k * 4); a.needsUpdate = true }
    },
    reset(): void { count.fill(0); open.fill(0); object.count = 0 },
  }
}
