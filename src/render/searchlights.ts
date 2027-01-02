import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry,
  Group, Mesh, Quaternion, ShaderMaterial, Sprite, SpriteMaterial, Texture, Vector2, Vector3,
} from 'three'
import type { GroundTarget } from '../world/groundTargets'
import type { GroundBeamSource } from './groundTargets'
import { GROUND_FLAK_SPEC } from '../world/shipGuns'
import type { Team } from '../world/team'

/** 探照燈基座只提供種類、存活狀態、位置與朝向。 */
type SearchlightBase = Pick<GroundTarget, 'unit' | 'alive' | 'position' | 'orientation'>

/**
 * # 探照燈的光束
 *
 * 每一座 `searchlight` 地面目標一根光錐：加法混色、不寫深度，每個像素算視線穿過光錐裡
 * 被照亮的空氣（`BEAM_LOOK`），軸上最亮、柱壁淡到 0。從裡面看出去和從外面看都有
 * 光柱。**有敵機進到偵測距離才亮**，亮了就
 * 追燈最少的那一架，追的速度有上限；沒有目標就關。
 * 純畫面 —— 不接砲火、不改砲的散布。
 *
 * 【沿大圓弧轉】光束的方向是一個向量，每幀朝目標方向繞兩者的叉積軸轉，
 * 一步最多 `SLEW_RATE × dt`，俯仰與方位同時到。分軸各自限速的話，從天頂
 * 掃下來會先倒到仰角、再繞水平掃過去，看起來像兩段動作。
 *
 * 【偵測距離比重砲的射程遠】砲打得到的那一刻燈已經照著了；反過來的話
 * 玩家會先挨砲才看到燈。
 *
 * 【加法混色不用管排序】透明物件的排序錯誤在加法下看不出來 —— 兩根光柱
 * 交疊只是更亮。
 */
export const BEAM_LENGTH = 5000
/** 底端半徑：模型鏡面的半徑，光柱才和燈一樣粗 */
const BEAM_BOTTOM = 0.785
/** 燈筒轉軸離地多高、鏡面在轉軸前方多遠，m。要與模型一致，不然光束不從鏡面出來 */
export const LAMP_PIVOT_Y = 1.62
export const LAMP_FACE = 0.54
/** 頂端半徑：張角與長度一起放大，光柱不變細 */
const BEAM_TOP = 24
/**
 * 鎖定之後的微晃，rad。兩個慢頻率的正弦 —— 操作手在追，不是伺服在追。
 * **要小於光柱的張角**（24 / 5,000 ≈ 0.28°），飛機與鏡頭才一直在光裡；
 * 大過張角的話光束會掃過去而不是罩著，眩光一閃一閃。
 */
const WOBBLE_AMPLITUDE = 0.125 * Math.PI / 180
const BEAM_COLOR = 0xdfe8ff

/**
 * 光柱裡的空氣有多亮（所有光束共用，`__beam` 可即時改）。
 *
 * - `density`：軸上每公尺的散射量。每個像素的亮度 = 1 − exp(−density × 視線在光柱裡走過的
 *   加權長度)；權重在軸上是 1、到柱壁是 0，所以邊緣沒有硬邊，周圍是暗的
 * - `nearFrom`／`nearTo`：離鏡頭這段距離內的空氣不算，m。鏡頭在光柱裡時，眼前的空氣不會
 *   把整個畫面糊成一片
 */
export const BEAM_LOOK = {
  density: { value: 0.02 },
  nearFrom: { value: 3 },
  nearTo: { value: 15 },
}

/** 沿光束的亮度：燈座 1，線性淡到末端 0，末端沒有一條硬邊 */
export function beamFade(axial: number): number {
  return Math.min(1, Math.max(0, 1 - axial / BEAM_LENGTH))
}
/** `beamFade` 的著色器版，`a` 是離燈座的軸向距離 */
const BEAM_FADE_GLSL = 'clamp( 1.0 - a / len, 0.0, 1.0 )'

/** 沿視線取樣幾次 */
const BEAM_STEPS = 16

/**
 * 光束的頂點：網格本地座標裡燈座在原點、軸是 +Y。網格只有旋轉與平移，鏡頭位置用旋轉的
 * 轉置換進本地座標，每座燈共用同一支材質
 */
const BEAM_VERTEX = /* glsl */ `
varying vec3 vLocal;
varying vec3 vLocalCam;
void main() {
  vLocal = position;
  mat3 r = mat3( modelMatrix );
  vLocalCam = transpose( r ) * ( cameraPosition - modelMatrix[3].xyz );
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4( position, 1.0 );
}
`

/**
 * 光束的片元：只畫包圍錐的背面，每個像素一次。算出視線落在光錐裡的那一段（錐面是二次式，
 * 再夾在燈座與末端之間），沿這段取樣累加權重。錐角極小，視線幾乎平行光軸時二次項趨近
 * 0，改用一次式求交；任何非有限值輸出 0，否則光暈會把它擴散成一大塊
 */
const BEAM_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float density;
uniform float nearFrom;
uniform float nearTo;
uniform float len;
uniform vec2 radii;
varying vec3 vLocal;
varying vec3 vLocalCam;
const int STEPS = ${BEAM_STEPS};
void main() {
  vec3 o = vLocalCam;
  vec3 toEnd = vLocal - o;
  float tEnd = length( toEnd );
  vec3 d = toEnd / tEnd;
  float da = d.y;
  float oa = o.y;
  float t0 = 0.0, t1 = tEnd;
  if ( abs( da ) > 1e-5 ) {
    float ta = -oa / da, tb = ( len - oa ) / da;
    t0 = max( t0, min( ta, tb ) );
    t1 = min( t1, max( ta, tb ) );
  } else if ( oa < 0.0 || oa > len ) discard;
  float k = ( radii.y - radii.x ) / len;
  float aV = -radii.x / k;
  float k2 = k * k;
  float A = 1.0 - da * da - k2 * da * da;
  float B = 2.0 * ( dot( o, d ) - oa * da - k2 * ( oa - aV ) * da );
  float C = dot( o, o ) - oa * oa - k2 * ( oa - aV ) * ( oa - aV );
  if ( abs( A ) < 1e-6 ) {
    if ( abs( B ) > 1e-6 ) {
      float root = -C / B;
      if ( B > 0.0 ) t1 = min( t1, root ); else t0 = max( t0, root );
    } else if ( C > 0.0 ) discard;
  } else {
    float disc = B * B - 4.0 * A * C;
    if ( disc < 0.0 ) { if ( A > 0.0 ) discard; }
    else {
      float q = sqrt( disc );
      float r1 = ( -B - q ) / ( 2.0 * A ), r2 = ( -B + q ) / ( 2.0 * A );
      float lo = min( r1, r2 ), hi = max( r1, r2 );
      if ( A > 0.0 ) { t0 = max( t0, lo ); t1 = min( t1, hi ); }
      else {
        float s0 = t0, s1 = min( t1, lo ), u0 = max( t0, hi ), u1 = t1;
        if ( s1 - s0 >= u1 - u0 ) { t0 = s0; t1 = s1; } else { t0 = u0; t1 = u1; }
      }
    }
  }
  if ( !( t1 > t0 ) ) discard;
  float dt = ( t1 - t0 ) / float( STEPS );
  float sum = 0.0;
  for ( int i = 0; i < STEPS; i++ ) {
    float t = t0 + ( float( i ) + 0.5 ) * dt;
    vec3 p = o + d * t;
    float a = p.y;
    float r = length( p.xz ) / ( radii.x + k * a );
    float soft = clamp( 1.0 - r * r, 0.0, 1.0 );
    sum += soft * soft * ${BEAM_FADE_GLSL} * smoothstep( nearFrom, nearTo, t );
  }
  float light = 1.0 - exp( -density * sum * dt );
  light = light >= 0.0 ? min( light, 1.0 ) : 0.0;
  gl_FragColor = vec4( color * light, 1.0 );
}
`
/** 偵測距離，m：重砲射程（初速 × 引信上限）再多四分之一 */
export const SEARCHLIGHT_RANGE = GROUND_FLAK_SPEC.muzzleVelocity * GROUND_FLAK_SPEC.maxFuse * 1.25
/** 光束轉動的速率上限，rad/s */
const SLEW_RATE = 40 * Math.PI / 180
/** 圓柱的分段 —— 光柱不需要圓，八段就夠 */
const SEGMENTS = 8
/** 眩光在畫面上的視角大小，rad：貼圖的邊長 = 距離 × 它 */
const GLARE_ANGULAR_SIZE = 0.08
/**
 * 鏡頭在光柱裡時整個畫面加上去的白，0…1。光柱的薄壁從裡面看只剩遠壁一層，
 * 亮度攤在整個視野上幾乎看不見，「被照到」的感覺靠這一層
 */
export const VEIL_OPACITY = 0.17
const VEIL_COLOR = /* @__PURE__ */ new Color(BEAM_COLOR)

/** 白紗的頂點直接落在裁剪空間，不吃相機矩陣，FOV 怎麼變都蓋滿畫面 */
const VEIL_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`
const VEIL_FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float strength;
void main() {
  gl_FragColor = vec4(color, strength);
}
`

/** 從光束底座指向目標的方位與仰角。`yaw` 繞 Y（0 = 朝 −Z）、`pitch` 是仰角 */
export function aimAngles(
  bx: number, by: number, bz: number, tx: number, ty: number, tz: number,
  out: { yaw: number; pitch: number },
): void {
  const dx = tx - bx
  const dy = ty - by
  const dz = tz - bz
  out.yaw = Math.atan2(-dx, -dz)
  out.pitch = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz))
}

/** 光柱在離燈座 `axial` 公尺處的半徑：底 `BEAM_BOTTOM`、頂 `BEAM_TOP` 之間線性 */
export function beamRadiusAt(axial: number): number {
  return BEAM_BOTTOM + (BEAM_TOP - BEAM_BOTTOM) * (axial / BEAM_LENGTH)
}

/**
 * 眩光強度 0…1：**鏡頭在光柱裡才有**。`axial` 是鏡頭沿光束軸的距離、
 * `radial` 是離軸的垂直距離；出了光柱的長度或半徑就是 0，靠近柱壁略暗。
 */
export function glareStrength(axial: number, radial: number): number {
  if (axial <= 0 || axial > BEAM_LENGTH) return 0
  const r = beamRadiusAt(axial)
  if (radial >= r) return 0
  const t = radial / r
  return 1 - t * t * t * t
}

/**
 * 十字狀的眩光貼圖：兩道細長的光芒加中央的光暈，畫在 canvas 上。
 * **只在瀏覽器裡叫**（node 測試傳一張空的 `Texture`）。
 */
export function makeGlareTexture(size = 256): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2
  ctx.clearRect(0, 0, size, size)
  // 中央光暈
  const core = ctx.createRadialGradient(c, c, 0, c, c, size * 0.18)
  core.addColorStop(0, 'rgba(255,255,255,1)')
  core.addColorStop(0.4, 'rgba(255,250,235,0.55)')
  core.addColorStop(1, 'rgba(255,250,235,0)')
  ctx.fillStyle = core
  ctx.fillRect(0, 0, size, size)
  // 兩道光芒：沿長軸從中心往兩端淡出，橫向極窄
  for (const [w, h] of [[size, size * 0.05], [size * 0.05, size]] as const) {
    const g = w > h
      ? ctx.createLinearGradient(0, c, size, c)
      : ctx.createLinearGradient(c, 0, c, size)
    g.addColorStop(0, 'rgba(255,255,255,0)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.9)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(c - w / 2, c - h / 2, w, h)
  }
  const tex = new CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

/** 探照燈要認的目標：隊伍、活著、位置 —— `Combatant` 就滿足 */
export interface SearchTarget {
  readonly team: Team
  readonly alive: boolean
  readonly aircraft: { readonly state: { readonly position: Vector3 } }
}

/** `beamDir`、`beamOn` 收的是建立時那一份目標清單的序號 */
export interface Searchlights extends GroundBeamSource {
  readonly object: Group
  /**
   * 每一渲染幀呼叫。`seconds` 是畫面時間（轉速由它的差算）；`camera` 是鏡頭
   * 的世界座標，眩光看它
   */
  update(seconds: number, targets: readonly SearchTarget[], camera: Vector3): void
  dispose(): void
}

interface Beam {
  readonly mesh: Mesh
  /** 燈座上的眩光，光束掃到鏡頭才亮 */
  readonly glare: Sprite
  readonly base: SearchlightBase
  /** 微晃的相位，每座不同 */
  readonly phase: number
  /** 現在照的是 `targets` 裡第幾架。−1 = 沒有 */
  target: number
  /** 光束此刻的方向，單位向量。燈關著時停在最後那個方向 */
  readonly dir: Vector3
}

const WANT = { yaw: 0, pitch: 0 }
const UP = /* @__PURE__ */ new Vector3(0, 1, 0)
const WANT_DIR = /* @__PURE__ */ new Vector3()
const AXIS = /* @__PURE__ */ new Vector3()
const Q = /* @__PURE__ */ new Quaternion()
const TO_CAMERA = /* @__PURE__ */ new Vector3()
const PIVOT = /* @__PURE__ */ new Vector3()

/**
 * 把 `dir` 朝 `want` 沿大圓弧轉，一步最多 `maxStep` rad；兩者反向時繞 +X
 * 轉（哪一邊都是最短）。轉完仍是單位向量。
 */
function slewDir(dir: Vector3, want: Vector3, maxStep: number): void {
  const angle = Math.acos(Math.min(1, Math.max(-1, dir.dot(want))))
  if (angle <= maxStep) {
    dir.copy(want)
    return
  }
  AXIS.crossVectors(dir, want)
  if (AXIS.lengthSq() < 1e-12) AXIS.set(1, 0, 0)
  else AXIS.normalize()
  Q.setFromAxisAngle(AXIS, maxStep)
  dir.applyQuaternion(Q).normalize()
}

/**
 * @param glareTexture 眩光的貼圖，瀏覽器用 `makeGlareTexture()`。**由呼叫端
 *   持有**，這裡不 dispose —— 每一場重建光束時貼圖不必重畫
 */
export function createSearchlights(targets: readonly SearchlightBase[], glareTexture: Texture): Searchlights {
  const object = new Group()
  // 包圍錐：軸沿 Y，底在 0、頂在 BEAM_LENGTH，有蓋。多邊形的內切圓要包住光錐，半徑放大
  // 1 / cos(π / 段數) 再多 2%；包不住的話光束的邊被多邊形切掉，成了一條硬邊
  const grow = 1.02 / Math.cos(Math.PI / SEGMENTS)
  const geometry = new CylinderGeometry(BEAM_TOP * grow, BEAM_BOTTOM * grow, BEAM_LENGTH, SEGMENTS, 1, false)
  geometry.translate(0, BEAM_LENGTH / 2, 0)
  // 【只畫背面】每個像素畫一次，視線的終點是背面（或擋在前面的東西）。鏡頭在光錐裡時只
  // 剩背面看得到
  const material = new ShaderMaterial({
    vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT,
    uniforms: {
      color: { value: new Color(BEAM_COLOR) },
      density: BEAM_LOOK.density,
      nearFrom: BEAM_LOOK.nearFrom,
      nearTo: BEAM_LOOK.nearTo,
      len: { value: BEAM_LENGTH },
      radii: { value: new Vector2(BEAM_BOTTOM, BEAM_TOP) },
    },
    blending: AdditiveBlending, transparent: true, depthWrite: false, side: BackSide,
  })
  // 【不做深度測試】眩光是鏡頭裡的現象，不是場景裡的物體 —— 機翼擋在前面
  // 它也該炸開在機翼上
  const glareMaterial = new SpriteMaterial({
    map: glareTexture, color: 0xffffff, blending: AdditiveBlending, transparent: true,
    depthWrite: false, depthTest: false,
  })
  const beams: Beam[] = []
  /** 照 `targets` 的序號找，不是探照燈的是 undefined */
  const byTarget: (Beam | undefined)[] = []
  for (const t of targets) {
    if (t.unit.id !== 'searchlight') {
      byTarget.push(undefined)
      continue
    }
    const mesh = new Mesh(geometry, material)
    mesh.name = 'beam'
    mesh.visible = false
    object.add(mesh)
    const glare = new Sprite(glareMaterial.clone())
    glare.visible = false
    object.add(glare)
    // 開場朝天：第一次亮起來是從正上方掃下來
    beams.push({ mesh, glare, base: t, phase: beams.length * 1.9, target: -1, dir: new Vector3(0, 1, 0) })
    byTarget.push(beams[beams.length - 1])
  }
  glareMaterial.dispose()
  // 【全畫面白紗】兩個三角形蓋滿裁剪空間，加法混色、最後畫、不測深度。
  // 只有一座燈也建，沒有探照燈的場就沒有這個群組
  const veilGeometry = new BufferGeometry()
  veilGeometry.setAttribute('position', new BufferAttribute(new Float32Array([
    -1, -1, 0, 1, -1, 0, 1, 1, 0,
    -1, -1, 0, 1, 1, 0, -1, 1, 0,
  ]), 3))
  const veilMaterial = new ShaderMaterial({
    vertexShader: VEIL_VERTEX, fragmentShader: VEIL_FRAGMENT,
    uniforms: { color: { value: VEIL_COLOR }, strength: { value: 0 } },
    blending: AdditiveBlending, transparent: true, depthTest: false, depthWrite: false,
  })
  const veil = new Mesh(veilGeometry, veilMaterial)
  veil.name = 'veil'
  // 頂點不經相機矩陣，包圍盒對剔除沒有意義 —— 剔掉了效果就無聲消失
  veil.frustumCulled = false
  veil.renderOrder = 1000
  veil.visible = false
  object.add(veil)
  let last = -1
  /** 每一架身上有幾盞燈。長度跟著目標清單走，只在清單變長時重配 */
  let loads = new Int32Array(0)

  return {
    object,
    beamDir: (k) => byTarget[k]?.dir ?? null,
    beamOn: (k) => byTarget[k]?.mesh.visible ?? false,
    update(seconds, list, camera) {
      const dt = last < 0 ? 0 : Math.min(0.1, Math.max(0, seconds - last))
      last = seconds
      const maxStep = SLEW_RATE * dt
      const range2 = SEARCHLIGHT_RANGE * SEARCHLIGHT_RANGE
      // 【每一架身上有幾盞燈】從上一幀的鎖定數起來，這一幀換鎖時就地增減
      if (loads.length < list.length) loads = new Int32Array(list.length)
      loads.fill(0)
      for (const b of beams) if (b.target >= 0 && b.target < list.length) loads[b.target]!++
      /** 這一幀鏡頭被照到的最強一束；取最大不取總和，兩束交疊不會白到爆 */
      let veilStrength = 0
      for (const b of beams) {
        const base = b.base
        if (!base.alive) {
          b.mesh.visible = false
          b.glare.visible = false
          continue
        }
        // 【分攤】挑「燈最少的那一架」，同數再比距離 —— 第一架進來時全部照它，
        // 第二架進來就有燈換過去。自己現在照的那一架只要不比別架多超過一盞
        // 就不換，否則兩座燈會每一幀互相換來換去
        let best = -1
        let bestLoad = Infinity
        let bestD2 = range2
        let keepD2 = -1
        for (let i = 0; i < list.length; i++) {
          const c = list[i]!
          if (!c.alive || c.team !== 'blue') continue
          const p = c.aircraft.state.position
          const dx = p.x - base.position.x
          const dy = p.y - base.position.y
          const dz = p.z - base.position.z
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 >= range2) continue
          if (i === b.target) keepD2 = d2
          const load = loads[i]! - (i === b.target ? 1 : 0)
          if (load < bestLoad || (load === bestLoad && d2 < bestD2)) {
            best = i; bestLoad = load; bestD2 = d2
          }
        }
        if (best < 0) {
          if (b.target >= 0 && b.target < loads.length) loads[b.target]!--
          b.target = -1
          b.mesh.visible = false
          b.glare.visible = false
          continue
        }
        if (keepD2 >= 0 && loads[b.target]! - 1 <= bestLoad) best = b.target
        if (best !== b.target) {
          if (b.target >= 0 && b.target < loads.length) loads[b.target]!--
          loads[best]!++
          b.target = best
        }
        const p = list[best]!.aircraft.state.position
        PIVOT.set(0, LAMP_PIVOT_Y, 0).applyQuaternion(base.orientation).add(base.position)
        aimAngles(PIVOT.x, PIVOT.y, PIVOT.z, p.x, p.y, p.z, WANT)
        // 【追的是「目標附近」】瞄準點加一個慢慢繞的偏差，光柱才不會像釘死的
        const w = b.phase
        WANT.yaw += WOBBLE_AMPLITUDE * Math.sin(seconds * 2.7 + w)
        WANT.pitch += WOBBLE_AMPLITUDE * Math.sin(seconds * 1.9 + w * 1.6)
        // 方位 0 = 朝 −Z，與 `aimAngles` 同一個慣例
        const ch = Math.cos(WANT.pitch)
        WANT_DIR.set(-Math.sin(WANT.yaw) * ch, Math.sin(WANT.pitch), -Math.cos(WANT.yaw) * ch)
        slewDir(b.dir, WANT_DIR, maxStep)
        b.mesh.visible = true
        b.mesh.position.copy(PIVOT).addScaledVector(b.dir, LAMP_FACE)
        // 圓柱的軸是 +Y；八段對稱，繞軸的滾轉角無所謂
        b.mesh.quaternion.setFromUnitVectors(UP, b.dir)
        // 【眩光】鏡頭在光柱裡才亮。貼圖的邊長隨距離放大，畫面上的視角大小才固定
        TO_CAMERA.copy(camera).sub(b.mesh.position)
        const dist = TO_CAMERA.length()
        const axial = b.dir.dot(TO_CAMERA)
        const radial = Math.sqrt(Math.max(0, dist * dist - axial * axial))
        const strength = glareStrength(axial, radial)
        const glare = b.glare
        if (strength <= 0) {
          glare.visible = false
        } else {
          glare.visible = true
          glare.position.copy(b.mesh.position)
          const size = dist * GLARE_ANGULAR_SIZE
          glare.scale.set(size, size, 1)
          ;(glare.material as SpriteMaterial).opacity = strength
          if (strength > veilStrength) veilStrength = strength
        }
      }
      veil.visible = veilStrength > 0
      veilMaterial.uniforms['strength']!.value = VEIL_OPACITY * veilStrength
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      veilGeometry.dispose()
      veilMaterial.dispose()
      for (const b of beams) (b.glare.material as SpriteMaterial).dispose()
    },
  }
}
