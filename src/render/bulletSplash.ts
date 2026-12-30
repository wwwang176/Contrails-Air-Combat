import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, PlaneGeometry, type Color, type Texture, Vector3 } from 'three'
import { hash01 } from '../core/hash'

/** 子彈打在水面的水花：同一份立體水柱從四個俯角、兩個方位各拍一輪的動態圖，看的角度落在中間就把相鄰兩張混起來。 */
const CAPACITY = 1024, LIFE = 2.0, COLUMNS = 8, ROWS = 4, FRAMES = COLUMNS * ROWS
/** 每個方位拍了幾個俯角（0、30、60、90 度）；兩個方位 */
const TILTS = 4, SHEET_ROWS = ROWS * TILTS * 2

export function createBulletSplash(sheet: Texture) {
  const at = new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4), look = new InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3)
  for (const a of [at, look]) a.setUsage(DynamicDrawUsage)
  const age = new Float32Array(CAPACITY).fill(Infinity), height = new Float32Array(CAPACITY), seed = new Float32Array(CAPACITY)
  const px = new Float32Array(CAPACITY * 3)
  const geometry = new PlaneGeometry(1, 1)
  geometry.setAttribute('aAt', at as BufferAttribute)
  geometry.setAttribute('aLook', look as BufferAttribute)
  const uniforms = { uSheet: { value: sheet }, uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Vector3(1, 1, 1) }, uSky: { value: new Vector3(0.3, 0.35, 0.4) } }
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false })
  // `vTop`：正上方那張固定在世界的方位上。跟著鏡頭轉的話，鏡頭在頭頂稍微一動，整朵就跟著打轉。
  // `cellAt` 先四捨五入：第幾格經過內插會差一點點（8 變 7.99999），直接取整數的話有些像素會拿到隔壁格，畫成碎點。
  // `vHigh`：俯角夠高是 1；平視時把腳底修成圓的，不然像被一刀切平。
  // `vLit.z`：快沒了的時候從薄的地方先破，再整朵變淡
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms)
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aAt; attribute vec3 aLook; uniform vec3 uSun;
      varying vec2 vSpot; varying float vHigh; varying vec2 vTop; varying vec3 vCell; varying vec3 vLit; varying vec3 vMix;`)
      .replace('#include <project_vertex>', `
        vec3 middle = aAt.xyz + vec3(0.0, 0.48 * aLook.x, 0.0), eye = normalize(cameraPosition - middle);
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), eye) + vec3(1e-5, 0.0, 0.0)), up = cross(eye, side);
        float flip = fract(aLook.y * 7.0) < 0.5 ? -1.0 : 1.0, turn = fract(aLook.y * 3.0) < 0.5 ? 0.0 : ${TILTS}.0;
        vec4 mvPosition = viewMatrix * vec4(middle + (side * position.x + up * position.y) * aLook.x, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float f = aAt.w * ${FRAMES - 1}.0, f0 = floor(f), f1 = min(f0 + 1.0, ${FRAMES - 1}.0);
        float tilt = clamp(asin(clamp(eye.y, 0.0, 1.0)) * ${(6 / Math.PI).toFixed(5)}, 0.0, ${TILTS - 1}.0), low = min(floor(tilt), ${TILTS - 2}.0);
        vMix = vec3(f - f0, smoothstep(0.15, 0.85, tilt - low), step(${TILTS - 2}.5, low + 1.0));
        vCell = vec3(f0, f1, turn + low);
        vHigh = smoothstep(0.2, 1.5, tilt);
        vSpot = vec2(flip * position.x, position.y);
        vec2 along = side.xz * position.x + normalize(up.xz + vec2(0.0, 1e-5)) * position.y;
        float spin = aLook.y * 6.2832, c = cos(spin), s = sin(spin);
        vTop = vec2(c * along.x + s * along.y, s * along.x - c * along.y);
        vLit = vec3(dot(uSun, side) * flip, max(uSun.y, 0.0), aLook.z);`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D uSheet; uniform vec3 uSunColor; uniform vec3 uSky; varying vec2 vSpot; varying float vHigh; varying vec2 vTop; varying vec3 vCell; varying vec3 vLit; varying vec3 vMix;
      vec4 cellAt(float cell, float row, vec2 p) {
        float f = floor(cell + 0.5), view = floor(row + 0.5);
        vec2 at = vec2(mod(f, ${COLUMNS}.0), floor(f / ${COLUMNS}.0) + view * ${ROWS}.0) + clamp(vec2(0.5 + p.x, 0.5 - p.y), 0.01, 0.99);
        return texture2D(uSheet, vec2(at.x * ${(1 / COLUMNS).toFixed(6)}, 1.0 - at.y * ${(1 / SHEET_ROWS).toFixed(7)}));
      }
      vec4 viewAt(float view, vec2 p) { return mix(cellAt(vCell.x, view, p), cellAt(vCell.y, view, p), vMix.x); }`)
      .replace('#include <color_fragment>', `
        vec4 g = mix(viewAt(vCell.z, vSpot), viewAt(vCell.z + 1.0, vMix.z > 0.5 ? vTop : vSpot), vMix.y);
        float base = 0.5 * (g.r + g.b), lit = clamp(base + 0.5 * vLit.x * (1.0 - vMix.y * vMix.z) * (g.r - g.b) + vLit.y * (g.g - base), 0.0, 1.0);
        diffuseColor.rgb = vec3(0.34, 0.37, 0.39) * (uSunColor * (0.12 + 0.70 * lit * lit) + uSky * (0.25 + 0.55 * g.g));
        diffuseColor.a = max(0.0, g.a - 0.55 * vLit.z) / (1.0 - 0.55 * vLit.z) * (1.0 - vLit.z) * 0.9;
        diffuseColor.a *= mix(smoothstep(0.0, 0.10, vSpot.y + 0.49 - 1.3 * vSpot.x * vSpot.x), 1.0, vHigh);
        if (diffuseColor.a < 0.004) discard;`)
  }
  material.customProgramCacheKey = () => 'bullet-splash'
  const object = new InstancedMesh(geometry, material, CAPACITY)
  object.frustumCulled = false
  object.count = 0
  let next = 0, born = 0
  const order = new Uint16Array(CAPACITY), far = new Float32Array(CAPACITY)
  const lifeOf = (i: number): number => LIFE * Math.sqrt(height[i]! / 12) * (0.85 + 0.3 * seed[i]!)
  return {
    object,
    lighting: {
      setLight(d: Vector3, c: Color, k: number): void {
        uniforms.uSun.value.copy(d).normalize()
        // 水幾乎是白的，只染上三成陽光的顏色，與炸彈的水柱一致
        const grey = Math.max(c.r, c.g, c.b)
        uniforms.uSunColor.value.set(grey + (c.r - grey) * 0.3, grey + (c.g - grey) * 0.3, grey + (c.b - grey) * 0.3).multiplyScalar(k)
      },
      setAmbient(c: Color, k: number): void { uniforms.uSky.value.set(c.r, c.g, c.b).multiplyScalar(k) },
    },
    /** `tall` 是水花最高多高，m */
    emit(x: number, y: number, z: number, tall: number): void {
      const i = next
      next = (next + 1) % CAPACITY
      px.set([x, y, z], i * 3); age[i] = 0; height[i] = tall; seed[i] = hash01(++born * 7 + 3)
    },
    step(dt: number): void {
      for (let i = 0; i < CAPACITY; i++) if (age[i] !== Infinity && (age[i]! += dt) >= lifeOf(i)) age[i] = Infinity
    },
    /** 畫之前呼叫，鏡頭在 (x, y, z)。由遠到近排好：順序亂的話，後面那朵會蓋到前面那朵上，看起來像變透明 */
    arrange(x: number, y: number, z: number): void {
      let live = 0
      for (let i = 0; i < CAPACITY; i++) {
        if (age[i] === Infinity) continue
        far[i] = (px[i * 3]! - x) ** 2 + (px[i * 3 + 1]! + height[i]! * 0.48 - y) ** 2 + (px[i * 3 + 2]! - z) ** 2
        order[live++] = i
      }
      order.subarray(0, live).sort((a, b) => far[b]! - far[a]!)
      let n = 0
      for (let k = 0; k < live; k++) {
        const i = order[k]!, life = lifeOf(i)
        at.setXYZW(n, px[i * 3]!, px[i * 3 + 1]!, px[i * 3 + 2]!, (age[i]! / life) ** 0.42)
        const going = Math.max(0, Math.min(1, (age[i]! / life - 0.4) / 0.6))
        look.setXYZ(n++, height[i]!, seed[i]!, going * going * (3 - 2 * going))
      }
      object.count = n
      at.needsUpdate = look.needsUpdate = true
    },
    reset(): void { age.fill(Infinity); object.count = 0 },
  }
}
