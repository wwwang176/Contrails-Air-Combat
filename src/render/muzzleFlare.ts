import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DataTexture, DoubleSide, LinearFilter,
  LinearMipmapLinearFilter, MeshBasicMaterial, OneFactor, OneMinusSrcAlphaFactor, RedFormat, UnsignedByteType,
} from 'three'
import { injectGlowGain } from './glowGain'

/**
 * 火舌的長度，m。按真實比例，不加螢幕尺寸下限：遠處「有人在開槍」由曳光彈表示，
 * 槍焰只是近處看得到的細節。
 */
export const MUZZLE_LENGTH = 1.8

/** 火舌圖的半寬，m。火舌本身只佔中間，愈往外愈散 */
export const MUZZLE_HALF_WIDTH = 0.675

/** 槍口火球那一片的半徑，m */
const BALL_RADIUS = 0.63
/** 火球中心在槍口前方多遠，m。太遠會看起來離開機身 */
const BALL_AHEAD = 0.12
/** 火舌的根部往槍管裡退多少，m。圖的根部是淡入的，不退的話會跟機身隔一條縫 */
const ROOT_INSET = 0.06

/** 圖裡有幾種火舌、幾種火球 */
const TONGUES = 8
const BALLS = 16

/** 每一格的像素。火舌 2 欄 4 列佔上半，火球 4 欄 4 列佔下半 */
const ATLAS_W = 256
const ATLAS_H = 512
const TONGUE_W = 128
const BALL_W = 64

/** 固定種子的亂數：每次開遊戲產生同一組形狀 */
function random(seed: number): () => number {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

/** 平滑的雜訊，約 0～1 */
function noise(table: Float32Array, x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy)
  const at = (i: number, j: number): number => table[((j & 31) << 5) | (i & 31)]!
  const a = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * u
  const b = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * u
  return a + (b - a) * v
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * 火焰的熱度圖：0 是沒有火，1 是最亮的核心；顏色由著色器照熱度上。
 *
 * 每一格的邊緣都淡到 0，縮小取樣時相鄰兩格不會互相滲進來。
 */
function bakeHeat(): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(ATLAS_W * ATLAS_H)
  const rnd = random(4127)
  const table = new Float32Array(1024)
  for (let i = 0; i < table.length; i++) table[i] = rnd()

  for (let k = 0; k < TONGUES; k++) {
    // 一條主火舌，旁邊幾條短的往兩側岔開
    const count = 3 + Math.floor(rnd() * 3)
    const tongues = Array.from({ length: count }, (_, i) => ({
      slope: i === 0 ? (rnd() - 0.5) * 0.12 : (rnd() - 0.5) * 0.95,
      length: i === 0 ? 0.72 + rnd() * 0.24 : 0.28 + rnd() * 0.38,
      width: i === 0 ? 0.24 + rnd() * 0.08 : 0.12 + rnd() * 0.1,
      heat: i === 0 ? 1 : 0.6 + rnd() * 0.3,
    }))
    const shift = k * 7.3
    for (let j = 0; j < BALL_W; j++) {
      for (let i = 0; i < TONGUE_W; i++) {
        const u = (i + 0.5) / TONGUE_W
        const v0 = ((j + 0.5) / BALL_W) * 2 - 1
        // 愈往外扭得愈厲害；根部貼著槍口不動
        const v = v0 + (noise(table, u * 7 + shift, v0 * 2.2 + 9) - 0.5) * 0.55 * u
        let heat = 0
        for (const t of tongues) {
          const along = u / t.length
          if (along >= 1) continue
          const half = t.width * (0.35 + 1.5 * along) * Math.sqrt(1 - along)
          const off = (v - t.slope * u) / half
          const h = t.heat * Math.exp(-off * off * 1.6) * (1 - along) ** 0.75
          heat = Math.max(heat, h)
        }
        // 外段被風扯碎：愈遠愈多破口
        const torn = noise(table, u * 11 + shift * 3, v0 * 5 + 3) * 0.6 + noise(table, u * 23 + shift, v0 * 10) * 0.4
        heat -= (1 - torn) * 0.62 * smooth(0.12, 0.8, u)
        heat *= (1 - smooth(0.8, 0.97, Math.abs(v0))) * (1 - smooth(0.86, 0.98, u)) * smooth(0, 0.03, u)
        const x = (k % 2) * TONGUE_W + i, y = Math.floor(k / 2) * BALL_W + j
        data[y * ATLAS_W + x] = Math.round(255 * Math.min(1, Math.max(0, heat)))
      }
    }
  }

  for (let k = 0; k < BALLS; k++) {
    // 正面看是一團火，邊上隨機竄出幾條長短不一的火舌，方向不平均
    const count = 2 + Math.floor(rnd() * 3)
    const spikes = Array.from({ length: count }, () => ({
      angle: rnd() * Math.PI * 2, length: 0.5 + rnd() * 0.45, width: 0.09 + rnd() * 0.12,
    }))
    const shift = k * 5.1
    for (let j = 0; j < BALL_W; j++) {
      for (let i = 0; i < BALL_W; i++) {
        const x0 = ((i + 0.5) / BALL_W) * 2 - 1, y0 = ((j + 0.5) / BALL_W) * 2 - 1
        const r = Math.sqrt(x0 * x0 + y0 * y0)
        const wob = 0.5 + 0.95 * noise(table, x0 * 2.2 + shift + 8, y0 * 2.2 + 8)
        let heat = 1.1 * Math.exp(-((r / (0.38 * wob)) ** 2))
        for (const s of spikes) {
          const c = Math.cos(s.angle), n = Math.sin(s.angle)
          const along = (x0 * c + y0 * n) / s.length
          if (along <= 0 || along >= 1) continue
          const off = (y0 * c - x0 * n) / (s.width * (1 + along))
          heat = Math.max(heat, 0.75 * Math.exp(-off * off) * (1 - along) ** 0.8)
        }
        heat -= (1 - noise(table, x0 * 6 + shift, y0 * 6 + 5)) * 0.45 * smooth(0.15, 0.7, r)
        heat *= 1 - smooth(0.82, 0.97, r)
        const x = (k % 4) * BALL_W + i, y = ATLAS_H / 2 + Math.floor(k / 4) * BALL_W + j
        data[y * ATLAS_W + x] = Math.round(255 * Math.min(1, Math.max(0, heat)))
      }
    }
  }
  return data
}

let heatMap: DataTexture | null = null

/** 全部槍焰共用一張，用到才產生，整場不釋放 */
function heatTexture(): DataTexture {
  if (heatMap !== null) return heatMap
  const t = new DataTexture(bakeHeat(), ATLAS_W, ATLAS_H, RedFormat, UnsignedByteType)
  t.minFilter = LinearMipmapLinearFilter
  t.magFilter = LinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return heatMap = t
}

/**
 * 一發槍焰的幾何：一片火舌、一片火球，共 4 個三角形。
 *
 * `position` 是槍口座標裡的樣子（+Z 是槍管方向）；真正的朝向由頂點著色器照鏡頭決定。
 * `flare` 的前兩格是圖上的位置（−1～1），第三格 0 是火舌、1 是火球。
 */
export function flareGeometry(): BufferGeometry {
  const w = MUZZLE_HALF_WIDTH, l = MUZZLE_LENGTH, r = BALL_RADIUS, a = BALL_AHEAD
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array([
    -w, 0, -ROOT_INSET, w, 0, -ROOT_INSET, w, 0, l, -w, 0, l,
    -r, -r, a, r, -r, a, r, r, a, -r, r, a,
  ]), 3))
  g.setAttribute('flare', new BufferAttribute(new Float32Array([
    -1, -1, 0, -1, 1, 0, 1, 1, 0, 1, -1, 0,
    -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  ]), 3))
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
  return g
}

/**
 * 每一發的編號，0～1：亮度沒有比上一幀低就是又擊發了一次，換一個新的。
 *
 * 同一發的幾幀之間不能換，不然高更新率的螢幕上一發火光會閃成好幾種形狀。
 */
export function createFlareSeeds(capacity: number): (slot: number, level: number) => number {
  const last = new Float32Array(capacity)
  const seeds = new Float32Array(capacity)
  let next = 0.37
  return (slot, level) => {
    if (level >= last[slot]! || seeds[slot] === 0) {
      next = (next + 0.6180339887) % 1
      seeds[slot] = next
    }
    last[slot] = level
    return seeds[slot]!
  }
}

const VERTEX_HEAD = /* glsl */ `
attribute vec3 flare;
varying vec2 vFlareUv;
varying float vFlareLevel;
float flareHash( float n ) { return fract( sin( n * 127.1 ) * 43758.5453 ); }
`

/**
 * 火舌愈朝著鏡頭看起來愈短，寬度跟著收窄；不收的話從斜前方看是一塊壓扁的火。
 *
 * 還沒擊發過的池沒有實例顏色，預先編譯時會走到沒有 `USE_INSTANCING_COLOR` 的那一版
 */
const VERTEX_PLACE = /* glsl */ `
  float level = 0.001;
  float seed = 0.0;
  #ifdef USE_INSTANCING_COLOR
    level = max( instanceColor.r, level );
    seed = instanceColor.g;
  #endif
  mat4 flareWorld = modelMatrix * instanceMatrix;
  vec3 origin = flareWorld[3].xyz;
  float size = length( flareWorld[2].xyz );
  vec3 axis = flareWorld[2].xyz / max( size, 1e-6 );
  size *= ( 0.7 + 0.3 * level ) / level;
  vec3 toCam = normalize( cameraPosition - origin );
  vec3 side = cross( axis, toCam );
  float across = length( side );
  side = across > 1e-3 ? side / across : normalize( cross( axis, vec3( 0.37, 0.81, 0.45 ) ) );
  float pick = flareHash( seed + 1.0 );
  vec3 at;
  if ( flare.z < 0.5 ) {
    float flip = flareHash( seed + 2.0 ) < 0.5 ? -1.0 : 1.0;
    float stretch = mix( 0.72, 1.12, flareHash( seed + 3.0 ) );
    float spread = mix( 0.75, 1.1, flareHash( seed + 4.0 ) ) * mix( 0.45, 1.0, smoothstep( 0.2, 0.9, across ) );
    at = origin + axis * position.z * size * stretch + side * position.x * size * spread * flip;
    float cell = floor( pick * ${TONGUES}.0 );
    vFlareUv = vec2( ( mod( cell, 2.0 ) + flare.x * 0.5 + 0.5 ) / 2.0, ( floor( cell / 2.0 ) + flare.y * 0.5 + 0.5 ) / 8.0 );
    vFlareLevel = smoothstep( 0.08, 0.4, across );
  } else {
    float turn = flareHash( seed + 5.0 ) * 6.2831853;
    vec2 p = mat2( cos( turn ), sin( turn ), -sin( turn ), cos( turn ) ) * position.xy;
    vec3 up = cross( toCam, side );
    float shrink = mix( 1.0, 0.62, smoothstep( 0.2, 0.9, across ) ) * mix( 0.8, 1.1, flareHash( seed + 6.0 ) );
    at = origin + axis * position.z * size + ( side * p.x + up * p.y ) * size * shrink;
    float cell = floor( pick * ${BALLS}.0 );
    vFlareUv = vec2( ( mod( cell, 4.0 ) + flare.x * 0.5 + 0.5 ) / 4.0, 0.5 + ( floor( cell / 4.0 ) + flare.y * 0.5 + 0.5 ) / 8.0 );
    vFlareLevel = 1.0;
  }
  vFlareLevel *= ( 0.55 + 0.45 * level ) * mix( 0.95, 1.3, flareHash( seed + 7.0 ) );
  vec4 mvPosition = viewMatrix * vec4( at, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
`

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D uFlareHeat;
varying vec2 vFlareUv;
varying float vFlareLevel;
`

const FRAGMENT_HEAT = /* glsl */ `
  float heat = texture2D( uFlareHeat, vFlareUv ).r * vFlareLevel;
  vec3 flame = mix( vec3( 0.42, 0.09, 0.015 ), vec3( 0.72, 0.27, 0.05 ), smoothstep( 0.08, 0.3, heat ) );
  flame = mix( flame, vec3( 1.0, 0.72, 0.34 ), smoothstep( 0.28, 0.62, heat ) );
  diffuseColor = vec4( flame, diffuseColor.a * smoothstep( 0.02, 0.34, heat ) );
`

/**
 * 固定槍、機載砲塔、地面連射武器與船上防空砲共用的槍焰材質。
 *
 * 實例顏色不是顏色：紅是亮度（0～1），綠是這一發的編號（`createFlareSeeds`）。
 *
 * 【蓋上去而不是加上去】顏色先乘透明度，再蓋住後面的畫面。加法在亮的天空前會把橘色洗成
 * 白的，幾把槍疊在一起也會亮成一大團。透明度乘在推亮之後：推亮要讀沒乘過的亮度。
 *
 * 【不吃霧】槍焰是自己發光的，見 `tracers.ts` 的材質
 */
export function createMuzzleMaterial(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.95, fog: false,
    depthWrite: false, side: DoubleSide, forceSinglePass: true,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
  })
  material.onBeforeCompile = (s): void => {
    s.uniforms['uFlareHeat'] = { value: heatTexture() }
    s.vertexShader = s.vertexShader
      .replace('void main() {', `${VERTEX_HEAD}void main() {`)
      .replace('#include <project_vertex>', VERTEX_PLACE)
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', `${FRAGMENT_HEAD}void main() {`)
      .replace('#include <color_fragment>', FRAGMENT_HEAT)
    injectGlowGain(s, 'muzzle')
    const end = s.fragmentShader.lastIndexOf('}')
    s.fragmentShader = `${s.fragmentShader.slice(0, end)}  gl_FragColor.rgb *= gl_FragColor.a;\n${s.fragmentShader.slice(end)}`
  }
  material.customProgramCacheKey = () => 'muzzle-flare'
  return material
}
