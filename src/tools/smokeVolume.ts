import {
  type FogExp2,
  Color, Data3DTexture, DataTexture, FloatType, LinearFilter, NearestFilter,
  HalfFloatType, Mesh, MeshBasicMaterial, NoBlending, PlaneGeometry, Scene, ShaderChunk, ShaderMaterial, RGBAFormat, RGFormat, RepeatWrapping, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type Camera, type TextureDataType, type WebGLRenderer,
} from 'three'
import { hash01 } from '../core/hash'
import { coneDirection } from '../render/scatter'
import { BLAST_LIGHT_COUNT, type BlastLightUniforms } from '../render/blastLights'
import { FIRE_FOG } from '../render/fireFog'
import { AIR_CLOUD_RADIUS } from '../render/fireClouds'
import { GLOW_GAIN } from '../render/glowGain'
import { BLAST_SMOKE_FALLOFF, BLAST_SMOKE_GAIN } from '../render/smokeLighting'
import { SMOKE_WIND } from '../render/wind'

/**
 * 立體煙的試作：煙存成一格一格的立體資料，著色器沿視線穿過去累加。只給爆炸試驗場用。
 *
 * 所有的團在同一條視線上一起算：走到哪裡，就把那裡每一團的煙加在一起，交疊的兩團才會互相穿插。
 * 深度用「看得到的那一層煙」的位置，
 * 樹在煙的前面還是後面才判得對。
 */
interface Meta { frames: number; columns: number; density: number; light: number; radius: number[]; centre?: number[]
  /** 只有煙柱有：高的方向幾格、循環幾秒、整柱多高、底部半寬、頂端再加多寬、格子往底部擠多少、寬度隨高度的次方 */
  tall?: number; loop?: number; height?: number; base?: number; flare?: number; bend?: number; power?: number }

/** 一種煙：顏色、散開時變大多少、往上飄多快 */
interface Kind { tint: readonly number[]; spread: number; rise: number }

const PLAY = 6, CURVE = 1.7, CAPACITY = 160, COLUMNS = 32
/** 沿視線最多取幾次樣 */
const MAX_STEPS = 112
/** 一條視線同時算幾團；算完一團就換下一團，總數不限 */
const HITS = 8
/** 火球往外甩的小團：幾團、初速 m/s、空氣煞住的快慢 */
const LOBES = 4, LOBE_SPEED = 13, DRAG = 1.7
/** 土、火、水各從幾秒開始散、幾秒散完 */
const THIN_FROM = [2, 2, 1.8, 0], LIFE = [8, 8, 7.5, 0]
/** 煙柱裡的煙上升多快，m/s。與 `sim-plume.py` 的 RISE 一致，柱頂往上長、熄火後底部往上收都照它 */
const COLUMN_RISE = 8
/** 煙越高升得越慢，被風帶得越遠：彎的那一份佔多少 */
const BOW = 0.6
/** 前一半是高砲炸開、後一半是砲口噴火：從第幾格開始、資料播幾秒、幾秒開始散、幾秒散完、開頭放多慢（愈小，火球留得愈久） */
const PUFFS = [{ from: 0, play: 5, thin: 1.8, life: 6.5, curve: 1.45 }, { from: 20, play: 3.5, thin: 0.4, life: 3.4, curve: 1.45 }] as const
/** 持續燃燒的火：火源一顆接一顆冒出空中爆炸那種火球，燒黑之後併進煙柱。每隔幾秒一顆、幾秒開始散、幾秒散完、從第幾秒的樣子開始（更早是一片白光）、火球大小的倍率 */
const FLAME = { wide: 0.7, every: 0.95, thin: 1.5, life: 2.7, from: 0.32 } as const
const PUFF_FRAMES = 20
/** 黑煙柱的寬度是資料的幾倍；高度不變。底部是 SLIM，越高越往外散，頂端再乘 SPREAD */
const SLIM = 0.55, SPREAD = 1.9
/** 煙的小圖最多算幾個像素（盒子疊幾層就算幾次），超過就畫小張一點：煙貼到臉上、螢幕解析度再高，成本都有上限。
 *  一級一級縮放，一級是 NOTCH 倍；COARSEST 是最小縮到畫面的幾倍 */
const BUDGET = 190_000, COARSEST = 0.3, NOTCH = 0.88
const DIR = new Vector3()

async function load(url: string): Promise<Uint8Array> {
  const r = await fetch(url)
  return new Uint8Array(await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

/** 可無縫重複的立體雜訊：rgb 用來把取樣點推歪、a 用來把邊緣咬碎 */
export function noiseTexture(): Data3DTexture {
  const N = 32, data = new Uint8Array(N ** 3 * 4)
  const lattice = (n: number, seed: number) => {
    const g = Array.from({ length: n ** 3 }, (_, i) => hash01(i * 7 + seed * 7919))
    return (x: number, y: number, z: number): number => {
      const c = [x, y, z].map((v) => { const f = v * n / N, i = Math.floor(f), t = f - i; return [i, t * t * (3 - 2 * t)] as const })
      let sum = 0
      for (let k = 0; k < 8; k++) {
        const i = c.map(([b], a) => (b + (k >> a & 1)) % n), w = c.reduce((m, [, t], a) => m * (k >> a & 1 ? t : 1 - t), 1)
        sum += w * g[(i[2]! * n + i[1]!) * n + i[0]!]!
      }
      return sum
    }
  }
  const push = [1, 2, 3].map((s) => [lattice(8, s), lattice(16, s + 10)] as const), bite = [lattice(8, 21), lattice(16, 22), lattice(32, 23)]
  for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o += 4) {
    push.forEach(([a, b], k) => { data[o + k] = 255 * (0.62 * a(x, y, z) + 0.38 * b(x, y, z)) })
    data[o + 3] = 255 * (0.5 * bite[0]!(x, y, z) + 0.3 * bite[1]!(x, y, z) + 0.2 * bite[2]!(x, y, z))
  }
  const t = new Data3DTexture(data, N, N, N)
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping
  t.minFilter = t.magFilter = LinearFilter
  t.needsUpdate = true
  return t
}

function volume(data: Uint8Array, size: number, meta: Meta, format: typeof RGFormat | typeof RGBAFormat, tall = size): Data3DTexture {
  const t = new Data3DTexture(data as Uint8Array<ArrayBuffer>, size * meta.columns, tall * meta.frames / meta.columns, size)
  t.format = format
  t.type = UnsignedByteType as TextureDataType
  t.minFilter = t.magFilter = LinearFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

/** 第二個通道：離最近一塊有煙的有幾塊遠（三個方向取大的），空的地方才能一步跨過去 */
function away(top: Uint8Array, out: Uint8Array, w: number, h: number, B: number, U: number): void {
  const FAR = 12, d = new Uint8Array(top.length).map((_, i) => top[i]! > 3 ? 0 : FAR)
  // 三個方向各掃一次；x、y 不可以跨到別的時間格
  const sweep = (step: number, size: number, starts: (visit: (i: number) => void) => void): void => {
    const line = new Uint8Array(size)
    starts((first) => {
      for (let i = 0; i < size; i++) {
        let v = FAR
        for (let j = Math.max(0, i - FAR); j <= Math.min(size - 1, i + FAR); j++) v = Math.min(v, Math.max(Math.abs(i - j), d[first + j * step]!))
        line[i] = v
      }
      for (let i = 0; i < size; i++) d[first + i * step] = line[i]!
    })
  }
  sweep(1, B, (go) => { for (let i = 0; i < top.length; i += B) go(i) })
  sweep(w, U, (go) => { for (let z = 0; z < B; z++) for (let y = 0; y < h; y += U) for (let x = 0; x < w; x++) go((z * h + y) * w + x) })
  sweep(w * h, B, (go) => { for (let i = 0; i < w * h; i++) go(i) })
  for (let i = 0; i < d.length; i++) out[i * 2 + 1] = d[i]!
}

/** 每 4 格一塊，記那一塊與四周鄰塊裡最濃的煙。取樣點會被雜訊推歪，所以要把鄰塊也算進來 */
function filled(data: Uint8Array, meta: Meta): Data3DTexture {
  const V = meta.density, B = V / 4, U = (meta.tall ?? V) / 4, W = V * meta.columns, H = U * 4 * meta.frames / meta.columns
  const w = B * meta.columns, h = U * meta.frames / meta.columns
  const top = new Uint8Array(w * h * B), out = new Uint8Array(top.length * 2)
  for (let z = 0, o = 0; z < V; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++, o += 2) {
    const i = ((z >> 2) * h + (y >> 2)) * w + (x >> 2), v = Math.max(data[o]!, data[o + 1]!)
    if (v > top[i]!) top[i] = v
  }
  for (let z = 0; z < B; z++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0
    for (let c = Math.max(0, z - 1); c <= Math.min(B - 1, z + 1); c++) for (let b = y - 1; b <= y + 1; b++) for (let a = x - 1; a <= x + 1; a++) {
      // 鄰塊不可以跨到別的時間格
      if (b < 0 || a < 0 || Math.floor(b / U) !== Math.floor(y / U) || Math.floor(a / B) !== Math.floor(x / B)) continue
      v = Math.max(v, top[(c * h + b) * w + a]!)
    }
    out[((z * h + y) * w + x) * 2] = v
  }
  away(top, out, w, h, B, U)
  const t = new Data3DTexture(out, w, h, B)
  t.format = RGFormat
  t.type = UnsignedByteType as TextureDataType
  t.minFilter = t.magFilter = NearestFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

/** 第幾種：0 是土、1 是火球與黑煙 */
const DIRT = 0, FIRE = 1, WATER = 2, PUFF = 3, COLUMN = 4, STEAM = 5
const NAMES = ['dirt', 'fire', 'water', 'puff', 'plume'] as const
/** 前幾種是方盒 */
const CUBES = 4

export async function createSmokeVolume(folder: string, blast: BlastLightUniforms, kinds: readonly Kind[], eye: Vector3) {
  const [metas, density, light] = await Promise.all([
    Promise.all(NAMES.map((k) => fetch(`${folder}/${k}-volume.json`).then((r) => r.json() as Promise<Meta>))),
    Promise.all(NAMES.map((k) => load(`${folder}/${k}-density.bin`))),
    Promise.all(NAMES.map((k) => load(`${folder}/${k}-light.bin`))),
  ])
  const one = metas[0]!, F = one.frames, C = one.columns, R = F / C
  /** 每一格時間的取景半寬與中心高度，土接著火 */
  const reaches = metas.flatMap((m) => m.radius), middles = metas.flatMap((m) => m.centre ?? new Array<number>(F).fill(0))
  const fours = (v: number[]): Vector4[] => Array.from({ length: v.length / 4 }, (_, i) => new Vector4(...v.slice(i * 4, i * 4 + 4)))
  /** 每一團四格：底部中心與寬、轉角與高寬比與種子、第幾格與散掉多少與不透明度與年齡、閃光與種類 */
  const ALL = CAPACITY + COLUMNS
  const plume = metas[COLUMN]!, wideTop = plume.base! + plume.flare!
  const data = new Float32Array(ALL * 20)
  const list = new DataTexture(data, 5, ALL, RGBAFormat, FloatType)
  /** 沿 y 疊起來。資料的順序是 z、y、x，所以要一片一片接 */
  const joined = (parts: readonly Uint8Array[]): Uint8Array => {
    const depth = parts === density ? one.density : one.light, slab = parts[0]!.length / depth, out = new Uint8Array(parts[0]!.length * CUBES)
    for (let z = 0; z < depth; z++) for (let k = 0; k < CUBES; k++) out.set(parts[k]!.subarray(z * slab, (z + 1) * slab), (z * CUBES + k) * slab)
    return out
  }
  const uniforms = {
    // 土、火、水的格子一樣大，疊成一張：每次取樣就不必先挑貼圖
    uDensity: { value: volume(joined(density), one.density, { ...one, frames: F * CUBES }, RGFormat) },
    uLight: { value: volume(joined(light), one.light, { ...one, frames: F * CUBES }, RGBAFormat) },
    uFilled: { value: filled(joined(density), { ...one, frames: F * CUBES }) },
    uTallDensity: { value: volume(density[COLUMN]!, plume.density, plume, RGFormat, plume.tall) },
    uTallLight: { value: volume(light[COLUMN]!, plume.light, plume, RGBAFormat, plume.tall! / 2) },
    uTallFilled: { value: filled(density[COLUMN]!, plume) },
    /** 煙柱被風吹斜：每升高 1 m 往旁邊偏幾公尺 */
    uLean: { value: new Vector2() },
    /** 離鏡頭 1 m 的地方，小圖的一個像素有多寬 */
    uPixel: { value: 0.002 },
    /** 近看補上的細節強度 */
    uNear: { value: 1 },
    /** 看不太到的地方步伐放大幾倍 */
    uSkim: { value: 0 },
    uNoise: { value: noiseTexture() },
    uReach: { value: fours(reaches) }, uMiddle: { value: fours(middles) },
    uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uSky: { value: new Color() },
    uTint: { value: kinds.map((k) => new Vector3(...k.tint)) },
    uList: { value: list }, uCount: { value: 0 },
    /** 有煙的範圍，畫面座標 */
    uRect: { value: new Vector4(-1, -1, 1, 1) },
    /** 每幾格取一次樣 */
    uStride: { value: 2.2 },
    /** 凹處壓暗的強度：土、火球、水、小團、煙柱、白煙 */
    uRelief: { value: [0.9, 0.42, 0.30, 0.5, 0.42, 0.20] },
    /** 煙的濃度倍率，越大表面越實：土、火球、水、小團、煙柱、白煙 */
    uSolid: { value: [2.2, 1.2, 1.6, 2.2, 1.2, 0.5] },
    /** 火的亮度倍率 */
    uVein: { value: 1 }, uBlaze: { value: 1.7 },
    /** 細紋往上翻的速度：資料播完之後煙才不會定住 */
    uRoll: { value: 0.035 },
    /** 一團煙剩多少透光就當成看不透 */
    uEnough: { value: 0.05 },
    uDark: { value: 1 }, uContrast: { value: 0 },
    uGlowFire: GLOW_GAIN.fire,
    ...blast,
  }
  const material = new MeshBasicMaterial({ depthWrite: false, depthTest: false, blending: NoBlending, transparent: true, premultipliedAlpha: true })
  // 一條視線同時算 HITS 團，走完或看不透的那一團讓出位置，換後面的補上。每一步：
  // 1. 先問每一團在這裡有沒有煙，決定走多遠。前面擋掉越多、或上一步幾乎沒有煙，步伐就放大；
  //    煙柱的格子上下寬窄不同，不能跨太遠。
  // 2. 這一步裡每一團各擋多少，一起算。淡出是整團一起變淡，所以先算這一團自己的透光，再折算成這一步
  //    擋掉的比例。前面已經擋掉大半時，明暗只取一格時間、只往太陽試一次。
  // 雜訊的座標照實際大小走，煙柱的跟著煙往上升；靠近時資料的一格比像素大，用更細的雜訊補細節與凹凸。
  // 煙柱在火源那一段讓給火球，正在燒的地方黑煙薄一點，火才露得出來。
  // 水柱的腳往鏡頭挪一點，才不會被起伏的浪切出缺口。
  //
  // 每一團記的東西：`eyeIn`／`rayIn`／`sunIn` 是它自己座標裡的眼睛、視線、太陽；`path` 是進出的深度、一格
  // 有多深、還剩多少透光；`cell` 是兩格時間資料與各自的縮放、`lift` 是各自的上移；`stand` 是煙柱頂端長到哪、
  // 底部收到哪、火多旺；`bows` 是煙柱彎離斜線多少；`unit` 是這一步裡一格有多深、`ratio` 是盒子的高寬比。
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms)
    // 頂點放在鏡頭前 1 m 的平面上：內插出來的視線乘上深度就是世界位置，霧也照同一個比例
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vRay;
      uniform vec4 uRect;`)
      .replace('#include <project_vertex>', `
        vec4 mvPosition = vec4(mix(uRect.x, uRect.z, uv.x) / projectionMatrix[0][0], mix(uRect.y, uRect.w, uv.y) / projectionMatrix[1][1], -1.0, 1.0);
        gl_Position = vec4(mix(uRect.xy, uRect.zw, uv), 0.0, 1.0);
        vRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform highp sampler3D uDensity; uniform highp sampler3D uLight; uniform highp sampler3D uFilled;
      uniform highp sampler3D uTallDensity; uniform highp sampler3D uTallLight; uniform highp sampler3D uTallFilled;
      uniform highp sampler3D uNoise; uniform vec2 uLean; uniform float uPixel; uniform float uNear; uniform float uSkim;
      uniform vec4 uReach[${reaches.length / 4}]; uniform vec4 uMiddle[${reaches.length / 4}];
      uniform int uCount;
      uniform highp sampler2D uList;
      uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uSky; uniform vec3 uTint[6];
      uniform float uStride; uniform float uDark; uniform float uContrast; uniform float uGlowFire; uniform float uRelief[6]; uniform float uSolid[6]; uniform float uBlaze; uniform float uVein; uniform float uEnough; uniform float uRoll;
      varying vec3 vRay;
      #define tap(s, c) textureLod(s, c, 0.0)
      layout(location = 1) out highp vec4 gFar;
      #define VOXEL ${(1 / one.density).toFixed(5)}
      #define HITS ${HITS}
      float reachAt(int i) { return uReach[i / 4][i % 4]; }
      float middleAt(int i) { return uMiddle[i / 4][i % 4]; }
      vec3 slot(float f, vec3 q, vec3 n, float rows) {
        q = clamp(vec3(q.x + 0.5, q.y, q.z + 0.5), 0.5 / n, 1.0 - 0.5 / n);
        return vec3((mod(f, ${C}.0) + q.x) / ${C}.0, (floor(f / ${C}.0) + q.y) / rows, q.z);
      }
      float grain(int kind) { return kind < 4 ? ${one.density}.0 : ${plume.density}.0; }
      vec2 smokeAt(int kind, float f, vec3 q) {
        if (kind >= 4) return tap(uTallDensity, slot(f, q, vec3(${plume.density}.0, ${plume.tall}.0, ${plume.density}.0), ${R}.0)).rg;
        return tap(uDensity, slot(f + float(kind * ${F}), q, vec3(${one.density}.0), ${R * CUBES}.0)).rg;
      }
      vec4 lightAt(int kind, float f, vec3 q) {
        if (kind >= 4) return tap(uTallLight, slot(f, q, vec3(${plume.light}.0, ${plume.tall! / 2}.0, ${plume.light}.0), ${R}.0));
        return tap(uLight, slot(f + float(kind * ${F}), q, vec3(${one.light}.0), ${R * CUBES}.0));
      }
      vec2 filledAt(int kind, float f, vec3 q) {
        if (kind >= 4) return tap(uTallFilled, slot(f, q, vec3(${plume.density / 4}.0, ${plume.tall! / 4}.0, ${plume.density / 4}.0), ${R}.0)).rg;
        return tap(uFilled, slot(f + float(kind * ${F}), q, vec3(${one.density / 4}.0), ${R * CUBES}.0)).rg;
      }
      float widthAt(int kind, float y) {
        y = clamp(y, 0.0, 1.0);
        if (kind == 4) return ${(plume.base! / wideTop / SPREAD).toFixed(4)} + ${(1 - plume.base! / wideTop / SPREAD).toFixed(4)} * pow(y, 1.05);
        return ${(plume.base! / wideTop).toFixed(4)} + ${(plume.flare! / wideTop).toFixed(4)} * pow(y, ${plume.power!.toFixed(2)});
      }
      float inBox(vec3 q) { vec3 e = step(abs(vec3(q.x, q.y - 0.5, q.z)), vec3(0.5)); return e.x * e.y * e.z; }
      vec3 turned(vec3 p, vec4 turn) { return vec3(turn.x * p.x - turn.y * p.z, p.y, turn.y * p.x + turn.x * p.z); }
      vec3 dived(vec3 p, vec2 d) { return vec3(p.x, d.x * p.y + d.y * p.z, d.x * p.z - d.y * p.y); }`)
      .replace('#include <color_fragment>', `
        int kinds[HITS];
        vec4 states[HITS];
        int ids[HITS];
        float seeds[HITS], mixing[HITS];
        vec3 eyeIn[HITS], rayIn[HITS], sunIn[HITS];
        vec4 path[HITS], cell[HITS];
        vec2 lift[HITS];
        vec4 stand[HITS];
        float unit[HITS], ratio[HITS];
        vec2 bows[HITS];
        for (int h = 0; h < HITS; h++) path[h] = vec4(0.0);
        int waiting = 0, taken = 0;
        float jitter = (mod(floor(gl_FragCoord.x), 2.0) * 2.0 + mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0)) * 0.25 + 0.125;
        float left = 1.0, heat = 0.0, fresh = 0.0, seenAt = 0.0, shaded = 0.0, t = 0.0, first = -1.0, hot = 0.0, calm = 0.0;
        vec3 sum = vec3(0.0);
        for (int step = 0; step < ${MAX_STEPS * 3}; step++) {
          float hop = 1e9;
          float seen = smoothstep(0.10, 0.80, left), pace = (1.0 + uSkim * (1.0 - seen)) * (1.0 + 0.6 * uSkim * calm);
          int live = 0, last = 0;
          for (int h = 0; h < HITS; h++) {
            if (h >= taken && waiting >= uCount) break;
            while ((t >= path[h].y || path[h].w <= 0.0) && waiting < uCount) {
              int i = waiting++;
              vec4 at = texelFetch(uList, ivec2(0, i), 0), turn = texelFetch(uList, ivec2(1, i), 0);
              vec3 size = at.w * vec3(1.0, turn.z, 1.0);
              int kind = int(texelFetch(uList, ivec2(3, i), 0).w + 0.5);
              vec3 from = cameraPosition - at.xyz, along = vRay;
              if (kind >= 4) { from.xz -= uLean * from.y; along.xz -= uLean * along.y; }
              vec3 e = turned(from, turn), k = turned(along, turn), sun = turned(uSun, turn);
              if (kind == 3) {
                vec2 dive = texelFetch(uList, ivec2(4, i), 0).xy;
                e = dived(e - vec3(0.0, 0.5 * size.y, 0.0), dive) + vec3(0.0, 0.5 * size.y, 0.0); k = dived(k, dive); sun = dived(sun, dive);
              }
              e /= size; k /= size;
              vec3 inv = 1.0 / (k + vec3(equal(k, vec3(0.0))) * 1e-6);
              vec3 ta = (vec3(-0.5, 0.0, -0.5) - e) * inv, tb = (vec3(0.5, 1.0, 0.5) - e) * inv;
              vec3 lo = min(ta, tb), hi = max(ta, tb);
              float a = max(max(max(lo.x, lo.y), lo.z), 0.0), b = min(min(hi.x, hi.y), hi.z);
              if (b <= max(a, t)) continue;
              vec4 state = texelFetch(uList, ivec2(2, i), 0);
              kinds[h] = kind; states[h] = state; ids[h] = i; seeds[h] = turn.w; eyeIn[h] = e; rayIn[h] = k;
              sunIn[h] = normalize(sun * size);
              path[h] = vec4(a, b, 1.0 / (grain(kind) * length(k * vec3(1.0, kind >= 4 ? ${(plume.tall! / plume.density).toFixed(3)} : 1.0, 1.0))), 1.0);
              stand[h] = texelFetch(uList, ivec2(4, i), 0); ratio[h] = turn.z;
              bows[h] = kind >= 4 ? turned(vec3(uLean.x, 0.0, uLean.y), turn).xz * turn.z * ${BOW.toFixed(2)} : vec2(0.0);
              float f0 = floor(state.x + 1e-3), f1 = kind >= 4 ? mod(f0 + 1.0, ${F}.0) : min(f0 + 1.0, ${F - 1}.0), m = clamp(state.x - f0, 0.0, 1.0);
              int i0 = min(kind, 4) * ${F} + int(f0), i1 = min(kind, 4) * ${F} + int(f1);
              float r0 = reachAt(i0), r1 = reachAt(i1), r = mix(r0, r1, m);
              cell[h] = vec4(f0, f1, r / r0, r / r1);
              mixing[h] = m;
              float c0 = middleAt(i0), c1 = middleAt(i1), c = mix(c0, c1, m);
              lift[h] = kind != 1 && kind != 3 ? vec2(0.0) : 0.5 - 0.5 * cell[h].zw + 0.5 * vec2(c - c0, c - c1) / vec2(r0, r1);
            }
            if (t >= path[h].y || path[h].w <= 0.0) continue;
            last = h + 1;
            float stride = uStride * path[h].z * (1.0 - 0.45 * hot);
            if (t < path[h].x) { hop = min(hop, path[h].x - t + stride * jitter + 1e-3); continue; }
            if (first < 0.0) { hop = min(hop, stride * jitter + 1e-3); continue; }
            vec3 q = eyeIn[h] + rayIn[h] * t;
            unit[h] = path[h].z;
            if (kinds[h] >= 4) {
              if (q.y > stand[h].x + 0.08 || q.y < stand[h].y - 0.08) { hop = min(hop, 6.0 * path[h].z); continue; }
              q.xz += bows[h] * q.y * (1.0 - q.y);
              float wide = widthAt(kinds[h], q.y);
              unit[h] *= wide;
              q = vec3(q.x / wide, pow(clamp(q.y, 0.0, 1.0), ${(1 / plume.bend!).toFixed(4)}), q.z / wide);
              if (max(abs(q.x), abs(q.z)) > 0.5) { hop = min(hop, max(uStride, 4.0) * unit[h]); continue; }
            }
            stride = uStride * unit[h] * (1.0 - 0.45 * hot) * mix(pace, 0.85, uNear * seen * (1.0 - calm) * (1.0 - smoothstep(0.35, 1.2, t * uPixel / unit[h])));
            vec2 fill0 = filledAt(kinds[h], cell[h].x, q * cell[h].z + vec3(0.0, lift[h].x, 0.0)), fill1 = filledAt(kinds[h], cell[h].y, q * cell[h].w + vec3(0.0, lift[h].y, 0.0));
            if (max(fill0.r, fill1.r) < max(0.012, 0.28 * (0.05 + 0.50 * (kinds[h] >= 4 ? 0.40 * (eyeIn[h].y + rayIn[h].y * t) : states[h].y)))) {
              hop = min(hop, unit[h] * 4.0 * clamp(min(fill0.g, fill1.g) * 255.0 - 1.0, 1.0, kinds[h] >= 4 ? 2.0 : 12.0));
              continue;
            }
            hop = min(hop, stride);
            live |= 1 << h;
          }
          taken = last;
          if (hop > 1e8) break;
          if (first < 0.0) first = t;
          hot = 0.0;
          float through = 1.0, weight = 0.0, ahead = 0.0;
          vec3 color = vec3(0.0);
          for (int h = 0; h < taken; h++) {
            if ((live & (1 << h)) == 0) continue;
            vec4 state = states[h];
            int kind = kinds[h];
            float seed = seeds[h], f0 = cell[h].x, f1 = cell[h].y, m = mixing[h], thick = hop / unit[h];
            vec3 q = eyeIn[h] + rayIn[h] * t, toSun = sunIn[h];
            if (kind >= 4) q.xz += bows[h] * q.y * (1.0 - q.y);
            vec3 grid = kind >= 4 ? vec3(q.x, q.y * ratio[h] - state.w, q.z) * (kind == 4 ? ${(2.4 * SPREAD).toFixed(2)} : 2.4) : q;
            float up = q.y, roll = kind >= 4 ? 0.0 : uRoll * state.w;
            if (kind >= 4) {
              float wide = widthAt(kind, q.y);
              q = vec3(q.x / wide, pow(clamp(q.y, 0.0, 1.0), ${(1 / plume.bend!).toFixed(4)}), q.z / wide);
            }
            vec4 n = tap(uNoise, grid * 2.6 + seed - vec3(0.0, roll, 0.0));
            vec4 fine = tap(uNoise, grid * 7.0 - seed - vec3(0.0, 2.2 * roll, 0.0));
            vec3 w = q + ((n.rgb - 0.5) * 0.045 + (fine.rgb - 0.5) * 0.020);
            float near_by = uNear * (1.0 - smoothstep(0.35, 1.2, t * uPixel / unit[h]));
            vec4 extra = vec4(0.5);
            if (near_by > 0.02) {
              extra = tap(uNoise, grid * 19.0 + seed * 3.1 - vec3(0.0, 4.0 * roll, 0.0));
              w += (extra.rgb - 0.5) * 0.012 * near_by;
            }
            vec3 q0 = w * cell[h].z + vec3(0.0, lift[h].x, 0.0), q1 = w * cell[h].w + vec3(0.0, lift[h].y, 0.0);
            vec2 d = mix(smokeAt(kind, f0, q0) * inBox(q0), smokeAt(kind, f1, q1) * inBox(q1), m);
            float ragged = kind >= 4 ? 0.40 * up : state.y;
            d.y *= stand[h].z;
            if (kind >= 4) {
              float edge = up + (n.a - 0.5) * 0.12;
              d.x *= (1.0 - smoothstep(stand[h].x - 0.10, stand[h].x, edge)) * smoothstep(stand[h].y - 0.02, stand[h].y + 0.12, edge);
              if (kind == 4) d.x *= smoothstep(0.0, 0.11, up);
              d.x *= 1.0 - 0.45 * smoothstep(0.03, 0.30, d.y);
            }
            float e = (0.05 + 0.50 * ragged) * (0.45 * n.a + 0.55 * fine.a) * 1.4 + near_by * 0.22 * extra.a;
            float dens = max(0.0, d.x - e) / (1.0 - min(e, 0.9));
            if (dens < 0.004 && d.y < 0.02) continue;
            float before = path[h].w, after = before * pow(1.0 - min(dens * dens * uSolid[kind], 0.98), thick);
            if (after < uEnough) after = 0.0;
            path[h].w = after;
            float a = 1.0 - (1.0 - state.z * (1.0 - after)) / max(1.0 - state.z * (1.0 - before), 1e-4);
            float vein = d.y < 0.03 ? 0.0 : 1.0 - abs(2.0 * tap(uNoise, (kind >= 4 ? grid * 2.0 : w) * 5.0 + seed * 1.7 - vec3(0.0, 1.6 * roll, 0.0)).a - 1.0);
            float lick = kind == 0 ? 1.0 : mix(1.0, 0.14 + 2.1 * pow(vein, 6.0), uVein);
            float lace = 1.0 - abs(2.0 * extra.a - 1.0);
            lick *= mix(1.0, 0.45 + 1.1 * lace * lace * lace, near_by);
            float burning = left * d.y * d.y * lick * 0.2 * thick * (kind == 0 ? 1.0 : kind == 4 ? 0.12 * uBlaze : uBlaze) * (kind >= 4 ? 1.0 : 1.0 - state.y) * state.z;
            heat += burning;
            hot = max(hot, smoothstep(0.02, 0.15, d.y));
            fresh += burning * (kind >= 4 ? 0.35 : kind == 3 ? 0.22 : 1.0 - 0.45 * smoothstep(0.15, 0.4, state.x / ${F - 1}.0));
            if (a <= 0.0) continue;
            bool full = left > 0.35;
            if (kind == 2) ahead = 5.0;
            vec4 g = full ? mix(lightAt(kind, f0, q0), lightAt(kind, f1, q1), m) : m < 0.5 ? lightAt(kind, f0, q0) : lightAt(kind, f1, q1);
            float sunlit = clamp(g.r + 2.0 * (toSun.x * (g.g - 0.5) + toSun.z * (g.a - 0.5)) + max(toSun.y, 0.0) * (g.b - g.r), 0.0, 1.0);
            vec3 near = toSun * VOXEL * 1.5, far = toSun * VOXEL * 5.5;
            float s1d = mix(smokeAt(kind, f0, q0 + near).r, smokeAt(kind, f1, q1 + near).r, m);
            float s2d = !full ? s1d : mix(smokeAt(kind, f0, q0 + far).r, smokeAt(kind, f1, q1 + far).r, m);
            float hollow = exp(-uRelief[kind] * (2.5 * s1d * s1d + 6.5 * s2d * s2d));
            sunlit = min(1.0, (0.15 + 1.1 * hollow) * mix(sunlit, 1.0, 0.25));
            float rough = near_by * (kind == 2 || kind == 5 ? 0.35 : kind == 4 ? 0.55 : 1.0);
            float bump = smoothstep(0.30, 0.68, 0.45 * fine.a + 0.55 * extra.a);
            sunlit *= mix(1.0, 0.30 + 1.3 * bump, rough);
            float rim = smoothstep(0.25, 0.9, (g.r + 0.6 * exp(-3.0 * d.x)) / 1.3);
            float behind = max(0.0, dot(toSun, normalize(-rayIn[h])));
            sunlit *= mix(1.0, 0.25 + 0.9 * rim * rim, behind);
            float open = mix(1.0, 0.55 + 0.85 * bump, rough) * (0.35 + 0.65 * hollow) * mix(1.0, 0.3 + 0.7 * rim, behind);
            color += a * (uTint[kind] * (1.0 + (kind == 3 ? stand[h].w : 0.0)) * (kind == 0 ? uDark : 1.0) * mix(1.0, 0.4 + 2.4 * sunlit, uContrast) * (uSunColor * sunlit + (kind == 0 || kind == 2 || kind == 5 ? uSky : mix(uSky, vec3(dot(uSky, vec3(0.2126, 0.7152, 0.0722))), 0.25)) * (0.15 + 0.85 * g.b * g.b) * open)
              + texelFetch(uList, ivec2(3, ids[h]), 0).rgb * (0.25 + 0.75 * g.r) * ${(BLAST_SMOKE_GAIN * 0.3).toFixed(3)}
              + vec3(0.30, 0.065, 0.008) * min(1.0, 2.0 * d.y * d.y) * (kind >= 4 ? 1.0 : 1.0 - state.y));
            weight += a;
            through *= 1.0 - a;
          }
          if (weight > 0.0) {
            float a = 1.0 - through;
            sum += left * a * color / weight;
            shaded += left * a;
            seenAt += left * a * max(t - ahead, 0.5);
            left *= through;
            calm = smoothstep(0.93, 0.99, through) * (1.0 - hot);
            if (left < 0.04) { left = 0.0; break; }
          }
          t += hop;
        }
        float cover = 1.0 - left;
        fresh /= max(heat, 1e-4);
        heat = min(heat, 1.0);
        if (cover < 0.004 && heat < 0.004) discard;
        diffuseColor.rgb = sum / max(shaded, 1e-3);
        diffuseColor.a = cover;
        float shownAt = cover > 0.004 ? seenAt / max(shaded, 1e-3) : max(first, 0.5);`)
      .replace('#include <fog_fragment>', ShaderChunk.fog_fragment.replaceAll('vFogDepth', '(vFogDepth * shownAt)').replaceAll('vFogRay', '(vFogRay * shownAt)'))
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        float known = max(cover, heat);
        gFar = vec4(shownAt * known, heat, heat * fresh, known);`)
  }
  material.customProgramCacheKey = () => 'smoke-volume-lab-eight'

  const cover = new Mesh(new PlaneGeometry(2, 2), material)
  cover.frustumCulled = false
  const slots = Array.from({ length: CAPACITY }, () => ({
    at: new Vector3(), going: new Vector3(), kind: DIRT, size: 0, tall: 1, yaw: 0, seed: 0, pace: 1, age: Infinity, far: 0, puff: -1, flame: false, dive: 0, shade: 0,
  }))
  /** 燒著的火點與煙囪。`burn` 秒後熄掉，煙從底部往上收 */
  const columns = Array.from({ length: COLUMNS }, () => ({ at: new Vector3(), kind: COLUMN, size: 0, yaw: 0, seed: 0, age: Infinity, burn: 0, wait: 0, far: 0 }))
  const order = slots.slice(), standing = columns.slice(), corner = new Vector3()
  let nextColumn = 0, flares = 0
  const HIGH = plume.height!, WIDE = 2 * wideTop, slim = (kind: number): number => kind === COLUMN ? SLIM * SPREAD : 1
  let next = 0

  /** 所有的盒子加起來蓋滿幾個畫面；`notch` 是小圖縮了幾級 */
  let piled = 0, notch = 0
  function write(camera: Camera): void {
    piled = 0
    for (const s of slots) s.far = s.age === Infinity ? Infinity : s.at.distanceTo(eye) - s.size * 0.5
    for (const c of columns) c.far = c.age === Infinity ? Infinity : Math.hypot(c.at.x - eye.x, c.at.z - eye.z) - c.size * WIDE * slim(c.kind) * 0.5
    // 照視線最早可能碰到的距離排，遞補時才不會補得太晚
    order.sort((a, b) => a.far - b.far || 0)
    standing.sort((a, b) => a.far - b.far || 0)
    const lean = uniforms.uLean.value.set(SMOKE_WIND.x, SMOKE_WIND.z).divideScalar(COLUMN_RISE)
    let n = 0
    const rect = uniforms.uRect.value.set(1, 1, -1, -1)
    /** 盒子的八個角收進畫面範圍 */
    const cover = (x: number, y: number, z: number, d: number, h: number, dx = 0, dz = 0): void => {
      let x0 = 1, y0 = 1, x1 = -1, y1 = -1
      for (let k = 0; k < 8; k++) {
        const top = k & 2 ? 1 : 0
        // 盒子會轉，水平方向用外接圓
        corner.set(x + (k & 1 ? 0.71 : -0.71) * d + top * dx * h, y + top * h, z + (k & 4 ? 0.71 : -0.71) * d + top * dz * h)
          .applyMatrix4(camera.matrixWorldInverse)
        if (corner.z > -0.5) { x0 = y0 = -1; x1 = y1 = 1; break }
        corner.applyMatrix4(camera.projectionMatrix)
        x0 = Math.min(x0, corner.x); y0 = Math.min(y0, corner.y); x1 = Math.max(x1, corner.x); y1 = Math.max(y1, corner.y)
      }
      rect.set(Math.min(rect.x, x0), Math.min(rect.y, y0), Math.max(rect.z, x1), Math.max(rect.w, y1))
      piled += Math.max(0, Math.min(x1, 1) - Math.max(x0, -1)) * Math.max(0, Math.min(y1, 1) - Math.max(y0, -1)) / 4
    }
    const column = (c: typeof columns[number]): void => {
      const d = c.size * WIDE * slim(c.kind), h = c.size * HIGH, climb = COLUMN_RISE / h
      data.set([c.at.x, c.at.y, c.at.z, d, Math.cos(c.yaw), Math.sin(c.yaw), h / d, c.seed,
        ((c.age / plume.loop! + c.seed) % 1) * F, 0, 1, c.age * COLUMN_RISE / d, 0, 0, 0, c.kind,
        c.age * climb + 0.05, Math.max(0, c.age - c.burn) * climb * 1.4 - 0.13, c.kind === STEAM ? 0 : Math.min(1, c.age * 2) * Math.max(0, Math.min(1, 1 + (c.burn - c.age) / 3)), 0], n * 20)
      glow(c.at.x, c.at.y + h * 0.1, c.at.z)
      n++
      cover(c.at.x, c.at.y, c.at.z, d, h, lean.x, lean.y)
    }
    const glow = (x: number, y: number, z: number): void => {
      for (let l = 0; l < BLAST_LIGHT_COUNT; l++) {
        const range = Math.max(blast.uBlastLightRadius.value[l]!, 1), p = blast.uBlastLightPos.value[l]!, c = blast.uBlastLightColor.value[l]!
        const gap = ((x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2) / (range * range)
        if (gap >= 1) continue
        const k = (1 - gap) ** BLAST_SMOKE_FALLOFF
        data[n * 20 + 12]! += c.x * k; data[n * 20 + 13]! += c.y * k; data[n * 20 + 14]! += c.z * k
      }
    }
    let nth = 0
    for (const s of order) {
      while (nth < COLUMNS && standing[nth]!.far <= s.far) { const c = standing[nth++]!; if (c.age !== Infinity) column(c) }
      if (s.age === Infinity || s.age < 0) continue
      const look = kinds[s.kind]!, wide = metas[s.kind]!.radius, high = metas[s.kind]!.centre
      const puff = PUFFS[s.puff], fade = s.flame ? FLAME : puff, begin = fade?.thin ?? THIN_FROM[s.kind]!, late = Math.max(0, (s.age - begin) / ((fade?.life ?? LIFE[s.kind]!) - begin))
      const frame = puff ? puff.from + (PUFF_FRAMES - 1.01) * Math.min(1, s.age / puff.play) ** (1 / puff.curve) : (F - 1) * Math.min(1, s.age * s.pace / PLAY) ** (1 / CURVE)
      const i = Math.floor(frame), j = Math.min(F - 1, i + 1), reach = wide[i]! + (wide[j]! - wide[i]!) * (frame - i)
      // 火源的火球從頭到尾照一條曲線邊升邊脹；照資料的大小走會先停一下、再脹第二次
      const u = s.flame ? Math.max(0, (s.age - FLAME.from) / (FLAME.life - FLAME.from)) : 0
      const d = s.flame ? s.size * (0.30 + 0.94 * u ** 0.8 - 0.55 * Math.max(0, u - 0.6) ** 1.5 / 0.253) : s.size * reach * (1 + (look.spread - 1) * late)
      // 火球的盒子以重心為中心，土柱的盒子底面貼地
      const off = high === undefined || s.flame ? 0 : (high[i]! + (high[j]! - high[i]!) * (frame - i)) * s.size * 0.5
      // 小團朝任意方向：重心沿它自己的軸往前
      const out = puff ? Math.sin(s.dive) * off : 0, x = s.at.x + Math.sin(s.yaw) * out, z = s.at.z + Math.cos(s.yaw) * out
      const y = high === undefined ? s.at.y : s.at.y + (puff ? Math.cos(s.dive) : 1) * off - d * 0.5
      data.set([x, y, z, d, Math.cos(s.yaw), Math.sin(s.yaw), s.tall, s.seed,
        frame, late * 0.8, Math.min(1, s.flame ? (s.age - FLAME.from) / 0.12 : s.age / 0.03) * (1 - late * late), s.age, 0, 0, 0, s.kind, Math.cos(s.dive), Math.sin(s.dive), s.puff === 1 ? 2.1 * Math.max(0, Math.min(1, (0.3 - s.age) / 0.12)) : s.puff === 0 ? 3.6 * Math.max(0, Math.min(1, (0.5 - s.age) / 0.2)) : 1, s.shade], n * 20)
      glow(s.at.x, s.at.y, s.at.z)
      n++
      if (puff) cover(x, y - d * 0.37, z, d * 1.22, d * 1.74)
      else cover(s.at.x, y, s.at.z, d, d * s.tall)
    }
    rect.set(Math.max(rect.x, -1), Math.max(rect.y, -1), Math.min(rect.z, 1), Math.min(rect.w, 1))
    uniforms.uCount.value = rect.x < rect.z && rect.y < rect.w ? n : 0
    list.needsUpdate = true
  }
  function emit(
    kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, delay: number, seed: number,
  ): void {
    const s = slots[next]!
    next = (next + 1) % CAPACITY
    s.puff = -1; s.flame = false; s.shade = 0; s.kind = kind; s.at.set(x, y, z); s.going.set(vx, vy, vz)
    s.size = size; s.tall = kind === FIRE || kind === PUFF ? 1 : 0.85 + hash01(seed * 5 + 6) * 0.35; s.yaw = hash01(seed * 5 + 1) * Math.PI * 2
    s.seed = hash01(seed * 5 + 2) * 7; 
    // 各團燒的快慢不同，不會整片一起熄
    s.pace = kind === FIRE ? 0.75 + hash01(seed * 5 + 4) * 0.6 : 0.9 + hash01(seed * 5 + 4) * 0.25; s.age = -delay
  }
  // 煙先單獨畫到一張小圖：第一張存顏色，第二張存離鏡頭多遠。貼回主畫面時用全解析度比前後
  const target = new WebGLRenderTarget(1, 1, { count: 2, type: HalfFloatType, depthBuffer: false })
  for (const t of target.textures) { t.minFilter = t.magFilter = LinearFilter; t.generateMipmaps = false }
  const alone = new Scene()
  alone.add(cover)
  const pasted = new ShaderMaterial({
    uniforms: { uColor: { value: target.textures[0] }, uFar: { value: target.textures[1] },
      /** 取四點平均的間距（小圖的像素）。取樣起點每 2×2 像素輪一次，0.5 剛好把那四種平均掉，換別的值會出現網點 */
      uSoft: { value: 0.5 }, uFog: { value: 0 }, uGlowFire: uniforms.uGlowFire },
    transparent: true, premultipliedAlpha: true, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D uColor; uniform sampler2D uFar; uniform float uSoft; uniform float uFog; uniform float uGlowFire; uniform mat4 projectionMatrix; varying vec2 vUv;
      void main() {
        vec2 px = uSoft / vec2(textureSize(uColor, 0));
        vec4 c = vec4(0.0), f = vec4(0.0);
        for (int i = 0; i < 4; i++) {
          vec2 at = vUv + px * vec2(i < 2 ? -1.0 : 1.0, (i & 1) == 0 ? -1.0 : 1.0);
          c += 0.25 * texture2D(uColor, at);
          f += 0.25 * texture2D(uFar, at);
        }
        if (max(c.a, f.y) < 0.004) discard;
        float away = max(f.x / max(f.w, 1e-4), 0.05), z = -away, heat = f.y;
        gl_FragDepth = clamp(0.5 - 0.5 * (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / z, 0.0, 1.0);
        vec3 flame = vec3(smoothstep(-0.02, 0.42, heat), smoothstep(0.05, 0.75, heat) * 0.84, smoothstep(0.45, 1.1, heat) * 0.55) * smoothstep(0.004, 0.02, heat);
        flame *= 1.0 - (1.0 - exp(-uFog * uFog * away * away)) * ${FIRE_FOG.toFixed(2)};
        flame *= 1.0 + (uGlowFire - 1.0) * smoothstep(0.30, 1.0, heat) * f.z / max(f.y, 1e-4);
        gl_FragColor = vec4(c.rgb * (1.0 - smoothstep(0.03, 0.25, heat)) + flame, max(c.a, smoothstep(0.02, 0.30, heat)));
      }`,
  })
  const object = new Mesh(new PlaneGeometry(2, 2), pasted)
  object.frustumCulled = false
  const full = new Vector2(), oldClear = new Color()
  /** 小圖的邊長是畫面的幾倍 */
  const scale = { value: 0.5 }, budget = { value: BUDGET }
  /** 主畫面之前呼叫 */
  function prepare(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    camera.updateMatrixWorld()
    write(camera)
    object.visible = uniforms.uCount.value > 0
    if (!object.visible) return
    renderer.getDrawingBufferSize(full)
    const want = Math.sqrt(budget.value / Math.max(1, piled * full.x * full.y)) / scale.value
    const ideal = Math.max(0, Math.log(Math.max(want, COARSEST / scale.value)) / Math.log(NOTCH))
    // 差超過大半級才換，不會在邊界來回跳
    if (Math.abs(ideal - notch) > 0.7) notch = Math.round(ideal)
    full.multiplyScalar(scale.value * NOTCH ** notch).ceil()
    target.setSize(full.x, full.y)
    uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5]! * full.y)
    alone.fog = scene.fog
    pasted.uniforms.uFog!.value = (scene.fog as FogExp2 | null)?.density ?? 0
    const before = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), auto = renderer.autoClear
    renderer.getClearColor(oldClear)
    renderer.setRenderTarget(target)
    renderer.setClearColor(0x000000, 0)
    renderer.autoClear = true
    renderer.render(alone, camera)
    renderer.autoClear = auto
    renderer.setClearColor(oldClear, alpha)
    renderer.setRenderTarget(before)
  }
  function flare(c: (typeof columns)[number]): void {
    const n = ++flares * 11, a = hash01(n) * Math.PI * 2, away = Math.sqrt(hash01(n + 1)) * 2.6 * c.size, wide = (22 + 9 * hash01(n + 2)) * c.size * FLAME.wide
    c.wait = FLAME.every * (0.6 + 0.8 * hash01(n + 3))
    const s = slots[next]!
    emit(FIRE, c.at.x + Math.cos(a) * away, c.at.y + wide * 0.05, c.at.z + Math.sin(a) * away, 0, (5.5 + 2.5 * hash01(n + 4)) * c.size, 0, wide, -FLAME.from, n)
    s.flame = true; s.pace = 0.72 + 0.2 * hash01(n + 5)
  }
  function light_up(kind: number, x: number, y: number, z: number, size: number, burn: number, seed: number): void {
    const c = columns[nextColumn]!
    nextColumn = (nextColumn + 1) % COLUMNS
    c.kind = kind; c.at.set(x, y, z); c.size = size; c.burn = burn; c.age = 0; c.wait = 0
    c.yaw = hash01(seed * 5 + 1) * Math.PI * 2; c.seed = hash01(seed * 5 + 2)
  }
  return {
    object, prepare, scale, budget, uniforms, get load() { return piled }, get rows() { return target.height },
    lighting: {
      setLight(direction: Vector3, color: Color, intensity: number): void {
        uniforms.uSun.value.copy(direction).normalize()
        uniforms.uSunColor.value.copy(color).multiplyScalar(intensity)
      },
      setAmbient(sky: Color, intensity: number): void { uniforms.uSky.value.copy(sky).multiplyScalar(intensity) },
    },
    /** 陸地的土柱 */
    burst(x: number, y: number, z: number, _vx: number, _vy: number, _vz: number, radius: number, seed: number): void {
      emit(DIRT, x, y, z, 0, 0, 0, radius * 2.3, 0, seed)
    },
    /** 火球：一團大的加四團往外甩的小的。`onto` 是炸在表面上，只往上甩 */
    fire(x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, seed: number, onto = false): void {
      if (onto) y += radius * 0.3
      emit(FIRE, x, y, z, vx, vy, vz, radius * 2, 0, seed * 17)
      for (let k = 0; k < LOBES; k++) {
        const s = seed * 17 + k + 1
        coneDirection(0, 1, 0, onto ? Math.PI * 0.45 : Math.PI, s, DIR)
        const v = LOBE_SPEED * (0.5 + hash01(s * 7 + 6)) * radius / AIR_CLOUD_RADIUS
        emit(FIRE, x + DIR.x * radius * 0.15, y + DIR.y * radius * 0.15, z + DIR.z * radius * 0.15,
          vx + DIR.x * v, vy + DIR.y * v, vz + DIR.z * v, radius * 2 * (0.42 + 0.3 * hash01(s * 7 + 5)), hash01(s * 7 + 7) * 0.12, s)
      }
    },
    /** 高砲的一朵黑煙：往四面刺出去，之後掛在原地。`radius` 是散開後的半徑，m */
    flak(x: number, y: number, z: number, radius: number, seed: number, late = 0): void {
      const s = slots[next]!
      emit(PUFF, x, y, z, 0, 0, 0, radius * 2, late, seed)
      s.puff = 0; s.dive = Math.acos(1 - 2 * hash01(seed * 5 + 3)); s.pace = 1
    },
    /** 大砲開火：火與煙從砲口沿 (dx, dy, dz) 噴出去。`size` 是煙散開後多寬，m；`shade` 是煙比黑煙亮幾倍 */
    muzzle(x: number, y: number, z: number, dx: number, dy: number, dz: number, size: number, seed: number, shade: number): void {
      const s = slots[next]!
      emit(PUFF, x, y, z, 0, 0, 0, size, 0, seed)
      s.puff = 1; s.shade = shade; s.dive = Math.acos(Math.max(-1, Math.min(1, dy))); s.yaw = Math.atan2(dx, dz)
    },
    /** 水柱。`height` 是柱子最高多高，m；`late` 是晚幾秒才衝上來 */
    splash(x: number, y: number, z: number, height: number, seed: number, late = 0): void { emit(WATER, x, y, z, 0, 0, 0, height * 1.1, late, seed) },
    /** 一處火，燒 `burn` 秒。`size` 1 = 煙柱約 180 m 高 */
    burn(x: number, y: number, z: number, size: number, burn: number, seed: number): void { light_up(COLUMN, x, y, z, size, burn, seed) },
    /** 煙囪的白煙 */
    steam(x: number, y: number, z: number, size: number, seed: number): void { light_up(STEAM, x, y, z, size, 1e9, seed) },
    step(dt: number): void {
      for (const c of columns) {
        if (c.age === Infinity) continue
        c.age += dt
        if (c.kind === COLUMN && c.age < c.burn && (c.wait -= dt) <= 0) flare(c)
        if ((c.age - c.burn) * COLUMN_RISE * 1.4 > c.size * HIGH * 1.2) c.age = Infinity
      }
      const damp = Math.exp(-DRAG * dt)
      for (const s of slots) {
        if (s.age === Infinity) continue
        s.age += dt
        if (s.age >= (s.flame ? FLAME.life : PUFFS[s.puff]?.life ?? LIFE[s.kind]!)) { s.age = Infinity; continue }
        if (s.flame) { s.at.x += SMOKE_WIND.x * 0.8 * dt; s.at.y += s.going.y * dt; s.at.z += SMOKE_WIND.z * 0.8 * dt; continue }
        const calm = 1 - Math.exp(-Math.max(0, s.age))
        s.going.multiplyScalar(damp)
        s.at.x += (s.going.x + SMOKE_WIND.x * calm) * dt
        s.at.y += (s.going.y + kinds[s.kind]!.rise * calm) * dt
        s.at.z += (s.going.z + SMOKE_WIND.z * calm) * dt
      }
    },
    reset(): void { for (const s of slots) s.age = Infinity; for (const c of columns) c.age = Infinity },
  }
}
