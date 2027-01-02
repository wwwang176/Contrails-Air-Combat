import {
  BufferAttribute, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  Points, ShaderMaterial, Vector2, Vector3, type Object3D,
} from 'three'

import { createRainRoofs, type RainRoofs, type RoofSpot } from './rainRoofs'

/**
 * # 雨
 *
 * 鏡頭周圍一個方盒裡的雨絲。**雨滴釘在世界座標上**：每一滴由自己的種子加上
 * `雨速 × 時間` 決定位置，再對方盒取餘數繞回鏡頭身邊 —— 鏡頭移動時雨從身邊
 * 掠過，視差是對的。
 *
 * 【雨絲沿著相對速度拉開】一滴雨在畫面上劃出的是它**相對鏡頭**的軌跡
 * （`rainApparentVelocity`）。停著看是斜落的短絲；高速往前飛時轉成迎面射過來
 * 的長絲，轉彎、爬升時跟著轉。
 *
 * 【一大一小兩個方盒】雨滴很細，十幾公尺外就不到一個像素。大半的雨滴放在鏡頭身邊的小方盒，
 * 密度接近真的大雨裡的大顆雨滴；其餘的撒在大方盒，讓雨有深度。
 *
 * 【亮度照天色】雨滴像小透鏡，映出來的多半是天空：襯著暗的地面看得清楚，襯著天空很淡；閃電時
 * 跟著天空一起亮。
 *
 * 【鏡頭身邊與方盒邊緣淡掉】身邊 `NEAR_CLEAR` 以內不畫 —— 一條雨絲會蓋住半個畫面；方盒邊緣
 * 淡掉 —— 繞回另一邊的那一下看不到。
 *
 * 每幀只寫幾個 uniform，不配置。
 */

/** 雨滴數 */
const DROPS = 14000
/** 大方盒的邊長，m。雨只在鏡頭身邊這一塊 */
const BOX = 70
/** 小方盒的邊長，m。【要是 `BOX` 的整數分之一】飄移量對 `BOX` 取餘數，不整除的話繞回時雨會跳 */
const NEAR_BOX = BOX / 3
/** 幾成的雨滴在小方盒裡 */
const NEAR_SHARE = 0.65
/** 雨絲的粗細，m。真的大雨滴是 2～5 mm，畫粗一倍才看得到 */
const WIDTH = [0.004, 0.011] as const
/**
 * 雨在世界裡的速度，m/s。**落速 9 m/s 是大雨滴（直徑 4～5 mm）的終端速度**，
 * 熱帶雷雨就是這個量級；帶一點風。
 */
export const RAIN_VELOCITY: Readonly<{ x: number; y: number; z: number }> = { x: 2.5, y: -9, z: 1.2 }
/** 雨絲的「曝光時間」，s：長度 = 相對速度 × 它 */
const STREAK_SECONDS = 0.035
/** 雨絲長度的上下限，m。太短看不到、太長像一條線掃過畫面 */
const STREAK_MIN = 0.6
const STREAK_MAX = 5
/**
 * 雨絲越長越淡：一滴雨的亮度攤在整條絲上。這個長度以內不淡，m。
 * 少了它高速飛行時滿畫面都是亮線，像跳進光速。
 */
const STREAK_BRIGHT = 1.2
/** 鏡頭身邊這麼近的雨不畫，m */
const NEAR_CLEAR = 1.2
/** 雨絲比天空亮幾倍。1 = 襯著天空就看不見 */
const BRIGHT = 1.9
const OPACITY = 0.8

/** 相對速度逐幀平滑的時間常數，s（真實時間）。幀時間的抖動不該變成雨絲的抖動 */
const REL_TAU = 0.05

/**
 * 雨滴這一幀在鏡頭眼裡的速度，m/s（每**真實**秒）：雨在世界時間裡走的路，
 * 減掉鏡頭這一幀的位移，除以真實的幀時間。雨絲沿它的反方向從雨滴拖出。
 *
 * 【為什麼不拿現成的鏡頭速度】上帝視角的鏡頭照真實時間移動、最快好幾百 m/s，
 * 而音訊那一份用世界時間相除、超過 400 m/s 就當瞬移歸零 —— 雨滴明明正高速
 * 掠過，雨絲卻直直往下，兩者對不上。這裡算的就是雨滴在畫面上實際的移動，
 * 暫停、慢動作、上帝視角都一致。
 *
 * @param camStep 鏡頭這一幀的位移，m
 * @param worldDt 這一幀世界前進的時間，s（暫停時 0）
 * @param frameDt 這一幀的真實時間，s。**必須 > 0**
 */
export function rainApparentVelocity(
  camStep: Readonly<{ x: number; y: number; z: number }>, worldDt: number, frameDt: number, out: Vector3,
): Vector3 {
  return out.set(
    (RAIN_VELOCITY.x * worldDt - camStep.x) / frameDt,
    (RAIN_VELOCITY.y * worldDt - camStep.y) / frameDt,
    (RAIN_VELOCITY.z * worldDt - camStep.z) / frameDt,
  )
}

/**
 * 每一條是一片長條，兩端各在雨滴與尾巴上，朝著鏡頭攤開。
 *
 * 【不能畫得比一個像素細】會斷成一排點。改成畫滿一個像素、照比例變淡：遠的雨自然化進天色裡
 */
const VERTEX = /* glsl */ `
uniform vec3 uCam;
uniform vec3 uRel;
uniform vec3 uDrift;
uniform float uStreak;
uniform float uHeight;
attribute vec4 aSeed;
attribute float aBox;
varying float vAlpha;
varying float vAcross;
void main() {
  // 雨滴的世界位置，繞回以鏡頭為中心的方盒裡
  vec3 p = aSeed.xyz * aBox + uDrift;
  p = mod(p - uCam + 0.5 * aBox, aBox) - 0.5 * aBox;
  float speed = length(uRel);
  float len = clamp(speed * uStreak, ${STREAK_MIN.toFixed(2)}, ${STREAK_MAX.toFixed(2)});
  vec3 dir = speed > 1e-3 ? uRel / speed : vec3(0.0, -1.0, 0.0);
  // 頭在雨滴上，尾巴往相對速度的反方向拖
  vec3 at = mat3(viewMatrix) * (p - dir * len * position.y);
  vec3 side = cross(mat3(viewMatrix) * dir, at);
  side /= max(length(side), 1e-4);
  float real = mix(${WIDTH[0].toFixed(4)}, ${WIDTH[1].toFixed(4)}, aSeed.w * aSeed.w);
  float pixel = 2.0 * abs(at.z) / (projectionMatrix[1][1] * uHeight);
  float wide = max(real, 1.5 * pixel);
  float edge = max(max(abs(p.x), abs(p.y)), abs(p.z)) / (0.5 * aBox);
  float near = smoothstep(${NEAR_CLEAR.toFixed(1)}, ${(NEAR_CLEAR * 2).toFixed(1)}, length(p));
  float spread = min(1.0, ${STREAK_BRIGHT.toFixed(2)} / len);
  vAlpha = (1.0 - smoothstep(0.7, 1.0, edge)) * near * (1.0 - 0.8 * position.y) * spread * real / wide;
  vAcross = position.x * 2.0;
  gl_Position = projectionMatrix * vec4(at + side * position.x * wide, 1.0);
}
`

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
varying float vAcross;
void main() {
  gl_FragColor = vec4(uColor, uOpacity * vAlpha * (1.0 - vAcross * vAcross));
  #include <colorspace_fragment>
}
`

export interface Rain {
  readonly object: Object3D
  /**
   * 每幀在鏡頭定位之後、渲染之前呼叫。
   *
   * @param worldDt 這一幀世界前進的時間，s。**暫停時 0** —— 雨停在半空
   * @param frameDt 這一幀的真實時間，s
   * @param stillView 雨絲照「鏡頭停著」畫，不跟鏡頭的移動轉 —— 上帝視角與開場導覽用
   * @param heightAt 地面（含海面）的高度。地上的水花靠它；省略 = 沒有水花
   */
  update(
    camPos: Readonly<Vector3>, worldDt: number, frameDt: number, stillView?: boolean, heightAt?: GroundHeightAt,
  ): void
  /** 附近的車與船。不呼叫 `gather` 的話水花只落在地面 */
  readonly roofs: RainRoofs
  /** 照天空現在的顏色上色。閃電改了天空之後呼叫 */
  setSky(sky: Mesh): void
  /** 地上的水花。**鏡頭離地 `SPLASH_CEILING` 以上是隱藏的**。給測試讀 */
  readonly splash: Points
  /** 目前的 uniform，給測試讀 —— shader 在無頭測試裡不會跑 */
  readonly uniforms: { readonly uCam: { value: Vector3 }; readonly uRel: { value: Vector3 }; readonly uDrift: { value: Vector3 } }
  dispose(): void
}

// ── 地面的水花 ─────────────────────────────────────────────────────────

/** 同時存在的水花數，與一朵濺出幾顆水珠 */
const SPLASHES = 2600
const BURST = 6
/** 幾成的水花先試著落在車頂與甲板上；附近沒有就照樣落在地面 */
const SPLASH_ROOF_SHARE = 0.4
/** 水花撒在鏡頭下方這麼大的圓裡，m */
export const SPLASH_RADIUS = 200
/**
 * 大半的水花集中在這麼大的圓裡，m。十幾公分高的水花，再遠就看不到了。鏡頭每高 1 m 再放大
 * `SPLASH_SPREAD` m：平視時畫面下緣看到的地面離鏡頭有好幾倍高度遠
 */
const SPLASH_NEAR = 20
const SPLASH_SPREAD = 2.5
const SPLASH_NEAR_SHARE = 0.8
/** 水珠的直徑，m。比真的大好幾倍，不然看不到 */
const SPLASH_DROP = 0.026
/** 一朵水花的壽命與彈起高度的範圍 */
const SPLASH_LIFE = [0.25, 0.4] as const
export const SPLASH_HEIGHT = [0.05, 0.17] as const
/**
 * 水花彈出去的方向：向上的錐，半頂角，rad。每一顆水珠在錐裡隨機挑一個方向，
 * 所以是往旁邊濺，不是原地上下。
 */
export const SPLASH_CONE = (40 * Math.PI) / 180
/** 鏡頭離地這麼高以內全亮、到上限淡光，m。上限以上不畫也不算 */
const SPLASH_FULL = 60
export const SPLASH_CEILING = 100
const SPLASH_OPACITY = 0.7
/** 水花比雨絲再亮幾倍：地上的水珠底下常是亮的泥土與沙灘 */
const SPLASH_BRIGHT = 1.4

/** 水花的時鐘到這裡歸零，s。太大時著色器的精度不夠 */
const SPLASH_CLOCK = 1000

/**
 * 一朵水花是一個實例，頂點是它的幾顆水珠：`position` 是（橫移、彈多高、橫移），每一朵轉一個角度、
 * 縮放一點。拋物線：出生時在地面、半途最高、壽命到回到地面；水平等速往旁邊走。
 *
 * 水珠近大遠小。不到一個像素的畫滿一個像素、照比例變淡
 */
const SPLASH_VERTEX = /* glsl */ `
uniform float uHeight, uClock;
attribute vec3 aBase;
attribute vec3 aLife;   // 出生的時刻、壽命、亂數
attribute vec2 aDrift;  // 落在開動的車、船上時跟著它走，m/s
varying float vAlpha;
void main() {
  float u = clamp((uClock - aLife.x) / aLife.y, 0.0, 1.0);
  float c = cos(aLife.z * 6.2831853), s = sin(aLife.z * 6.2831853);
  vec3 run = position * mix(0.65, 1.0, fract(aLife.z * 37.0));
  vec3 p = aBase + vec3(c * run.x - s * run.z, 0.0, s * run.x + c * run.z) * u;
  p.xz += aDrift * aLife.y * u;
  p.y += run.y * 4.0 * u * (1.0 - u);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  float real = ${SPLASH_DROP.toFixed(4)} * projectionMatrix[1][1] * uHeight * 0.5 / max(gl_Position.w, 0.1);
  gl_PointSize = clamp(real * 1.8, 2.5, 18.0);
  vAlpha = min(1.0, real * 1.8 / 2.5);
}
`
const SPLASH_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
void main() {
  // 細長的一道，不是圓珠
  vec2 d = (gl_PointCoord * 2.0 - 1.0) * vec2(2.4, 1.0);
  gl_FragColor = vec4(uColor * ${SPLASH_BRIGHT.toFixed(2)}, uOpacity * vAlpha * (1.0 - smoothstep(0.1, 1.0, length(d))));
  #include <colorspace_fragment>
}
`

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** 地面（含海面）的高度，m。水花落在它上面 */
export type GroundHeightAt = (x: number, z: number) => number

/**
 * 雨打在地上彈起來的水花：一朵是同一點濺出的幾顆水珠，各往向上的錐裡隨機一個方向
 * 飛出去、落下，壽命到了整朵換到圓裡的另一個地方。一部分落在附近的車頂與甲板上
 * （`rainRoofs.ts`）。**與雨滴無關**，只是隨機撒。
 * **只在鏡頭離地 `SPLASH_CEILING` 以內**。
 *
 * 【落點在 CPU 上算】每一朵要知道那一點的地面高度（山坡、海浪），shader 拿
 * 不到。每幀只有換地方的那一百多朵要算；水珠怎麼飛在 shader 裡算 —— 不配置。
 *
 * @param color 與雨絲同一個顏色物件
 */
function createSplash(rand: () => number, color: Color, height: { value: number }, roofs: RainRoofs): {
  readonly points: Points
  update(camPos: Readonly<Vector3>, worldDt: number, heightAt: GroundHeightAt): void
  dispose(): void
} {
  const base = new Float32Array(SPLASHES * 3)
  const life = new Float32Array(SPLASHES * 3)
  const drift = new Float32Array(SPLASHES * 2)
  const end = new Float64Array(SPLASHES)
  const spot: RoofSpot = { x: 0, y: 0, z: 0, vx: 0, vz: 0 }
  // 【一開始就錯開】全部同一刻出生的話，會一起彈、一起換位置。頭一次全部重生
  for (let i = 0; i < SPLASHES; i++) end[i] = -rand() * SPLASH_LIFE[0]
  const drops = new Float32Array(BURST * 3)
  for (let k = 0; k < BURST; k++) {
    const lift = SPLASH_HEIGHT[0] + rand() * (SPLASH_HEIGHT[1] - SPLASH_HEIGHT[0])
    // 【往錐裡隨機一個方向濺】拋物線的水平射程是 4 × 最高點 × tan(離垂直的角)
    const run = 4 * lift * Math.tan(rand() * SPLASH_CONE)
    const dir = (k + rand()) / BURST * Math.PI * 2
    drops.set([run * Math.cos(dir), lift, run * Math.sin(dir)], k * 3)
  }
  const geometry = new InstancedBufferGeometry()
  geometry.instanceCount = SPLASHES
  geometry.setAttribute('position', new BufferAttribute(drops, 3))
  const baseAttr = new InstancedBufferAttribute(base, 3).setUsage(DynamicDrawUsage)
  const lifeAttr = new InstancedBufferAttribute(life, 3).setUsage(DynamicDrawUsage)
  geometry.setAttribute('aBase', baseAttr)
  geometry.setAttribute('aLife', lifeAttr)
  const driftAttr = new InstancedBufferAttribute(drift, 2).setUsage(DynamicDrawUsage)
  geometry.setAttribute('aDrift', driftAttr)
  const uniforms = {
    uColor: { value: color }, uHeight: height, uOpacity: { value: SPLASH_OPACITY }, uClock: { value: 0 },
  }
  const material = new ShaderMaterial({
    uniforms, vertexShader: SPLASH_VERTEX, fragmentShader: SPLASH_FRAGMENT, transparent: true, depthWrite: false,
  })
  const points = new Points(geometry, material)
  points.frustumCulled = false
  points.visible = false
  let clock = 0

  return {
    points,
    update(camPos, worldDt, heightAt) {
      const agl = camPos.y - heightAt(camPos.x, camPos.z)
      const fade = 1 - smoothstep(SPLASH_FULL, SPLASH_CEILING, agl)
      points.visible = fade > 0
      if (fade <= 0) return
      uniforms.uOpacity.value = SPLASH_OPACITY * fade
      clock += worldDt
      if (clock > SPLASH_CLOCK) {
        clock -= SPLASH_CLOCK
        for (let i = 0; i < SPLASHES; i++) {
          end[i]! -= SPLASH_CLOCK
          life[i * 3]! -= SPLASH_CLOCK
        }
      }
      uniforms.uClock.value = clock
      const close = Math.min(SPLASH_RADIUS, SPLASH_NEAR + SPLASH_SPREAD * Math.max(0, agl))
      for (let i = 0; i < SPLASHES; i++) {
        const over = clock - end[i]!
        if (over < 0) continue
        if (i >= SPLASHES * SPLASH_ROOF_SHARE || !roofs.pick(rand, SPLASHES * SPLASH_ROOF_SHARE, spot)) {
          // 【重生到鏡頭下方的圓裡】半徑取平方根才是按面積均勻
          const r = Math.sqrt(rand()) * (i < SPLASHES * SPLASH_NEAR_SHARE ? close : SPLASH_RADIUS)
          const th = rand() * Math.PI * 2
          spot.x = camPos.x + r * Math.cos(th)
          spot.z = camPos.z + r * Math.sin(th)
          spot.y = heightAt(spot.x, spot.z)
          spot.vx = spot.vz = 0
        }
        const lasts = SPLASH_LIFE[0] + rand() * (SPLASH_LIFE[1] - SPLASH_LIFE[0])
        // 【超出的那一段帶進新的一朵】開場是錯開的，這樣第一次重生後仍然錯開，
        // 不會整片同一刻一起彈
        const born = clock - over % lasts
        end[i] = born + lasts
        base[i * 3] = spot.x
        base[i * 3 + 1] = spot.y
        base[i * 3 + 2] = spot.z
        drift[i * 2] = spot.vx
        drift[i * 2 + 1] = spot.vz
        life[i * 3] = born
        life[i * 3 + 1] = lasts
        life[i * 3 + 2] = rand()
      }
      baseAttr.needsUpdate = true
      lifeAttr.needsUpdate = true
      driftAttr.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}

/** 種子序列：同一場雨每次長一樣 */
function makeRand(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function createRain(): Rain {
  const rand = makeRand(20260925)
  const seeds = new Float32Array(DROPS * 4)
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand()
  const boxes = new Float32Array(DROPS).fill(BOX).fill(NEAR_BOX, 0, Math.round(DROPS * NEAR_SHARE))
  const geometry = new InstancedBufferGeometry()
  // x = 橫向 ±0.5、y = 0 頭 1 尾
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3))
  geometry.setIndex([0, 1, 2, 2, 1, 3])
  geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4))
  geometry.setAttribute('aBox', new InstancedBufferAttribute(boxes, 1))
  geometry.instanceCount = DROPS

  const uniforms = {
    uCam: { value: new Vector3() },
    // 【開場當作鏡頭停著】第一幀還沒有位移可算
    uRel: { value: new Vector3(RAIN_VELOCITY.x, RAIN_VELOCITY.y, RAIN_VELOCITY.z) },
    uDrift: { value: new Vector3() },
    uStreak: { value: STREAK_SECONDS },
    uHeight: { value: 1080 },
    uColor: { value: new Color() },
    uOpacity: { value: OPACITY },
  }
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms,
    transparent: true,
    depthWrite: false,
    // 【forceSinglePass】預設分兩趟畫、每趟都重查著色器程式；雨絲是平的，只看得到一面
    side: DoubleSide, forceSinglePass: true,
  })
  const lines = new Mesh(geometry, material)
  const size = new Vector2()
  // 【不裁】位置在 shader 裡算，包圍球是假的
  lines.frustumCulled = false
  const roofs = createRainRoofs()
  const splash = createSplash(rand, uniforms.uColor.value, uniforms.uHeight, roofs)
  lines.onBeforeRender = splash.points.onBeforeRender = (renderer) => {
    uniforms.uHeight.value = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y
  }
  const group = new Group()
  group.add(lines)
  group.add(splash.points)

  const prevCam = new Vector3()
  let prevValid = false
  const step = new Vector3()
  const rel = new Vector3()
  // 【飄移用雙精度累加、對方盒取餘數】在 shader 裡拿世界時間乘雨速會掉 float32
  // 的精度；差的是整數個方盒，shader 本來就對方盒取餘數，畫面上一模一樣
  let dx = 0
  let dy = 0
  let dz = 0

  return {
    object: group,
    uniforms,
    roofs,
    splash: splash.points,
    setSky(sky) {
      const u = (sky.material as ShaderMaterial).uniforms
      uniforms.uColor.value.copy(u['horizon']!.value as Color).lerp(u['zenith']!.value as Color, 0.3).multiplyScalar(BRIGHT)
    },
    update(camPos, worldDt, frameDt, stillView = false, heightAt) {
      if (heightAt !== undefined) splash.update(camPos, worldDt, heightAt)
      else splash.points.visible = false
      dx = (dx + RAIN_VELOCITY.x * worldDt) % BOX
      dy = (dy + RAIN_VELOCITY.y * worldDt) % BOX
      dz = (dz + RAIN_VELOCITY.z * worldDt) % BOX
      uniforms.uDrift.value.set(dx, dy, dz)
      uniforms.uCam.value.copy(camPos)

      if (!prevValid || !(frameDt > 0)) {
        prevCam.copy(camPos)
        prevValid = true
        return
      }
      step.subVectors(camPos, prevCam)
      prevCam.copy(camPos)
      // 【換鏡頭不是速度】一幀跳過半個方盒以上 —— 切視角、重生 —— 這一幀不算
      if (step.length() > BOX / 2) return
      // 【上帝視角不轉】那是觀察用的鏡頭，雨絲照停著的方向；雨滴仍然釘在世界上
      if (stillView) step.set(0, 0, 0)
      rainApparentVelocity(step, worldDt, frameDt, rel)
      uniforms.uRel.value.lerp(rel, 1 - Math.exp(-frameDt / REL_TAU))
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      splash.dispose()
    },
  }
}
