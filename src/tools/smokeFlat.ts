import {
  type FogExp2,
  GLSL3, Matrix3, Matrix4, Color, Data3DTexture, DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter,
  HalfFloatType, Group, Mesh, MeshBasicMaterial, NoBlending, PlaneGeometry, Scene, ShaderChunk, ShaderMaterial, RedFormat, RGBAFormat, RGFormat, RepeatWrapping, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type Camera, type TextureDataType, type WebGLRenderer,
} from 'three'
import { InstancedBufferGeometry, Float32BufferAttribute, CustomBlending, OneFactor, AddEquation } from 'three'
export const FLAT: any = (globalThis as any).__flat = { on: false, k: 8, from: 1.0, load: 3, cull: 0.004, over: 0.25, step: 1.3, dots: 2.5, count: 0 }
import { hash01 } from '../core/hash'
import { coneDirection } from '../render/scatter'
import { BLAST_LIGHT_COUNT, type BlastLightUniforms } from '../render/blastLights'
import { FIRE_FOG } from '../render/fireFog'
import { AIR_CLOUD_RADIUS, DIRT_LOOK, FIRE_LOOK } from '../render/fireClouds'
import { GLOW_GAIN } from '../render/glowGain'
import { createSmokeJar, JAR_HEAD } from './smokeJar'
import { BLAST_SMOKE_FALLOFF, BLAST_SMOKE_GAIN } from '../render/smokeLighting'
import { SMOKE_WIND } from '../render/wind'
import { BOUND, CUBES, NOISE_SIZE, type VolumeData, type VolumeMeta } from '../render/smokeVolumeData'

/**
 * 立體的火、煙、土與水：煙存成一格一格的立體資料，著色器沿視線穿過去累加，所以從任何角度看都是對的。
 *
 * 所有的團在同一條視線上一起算：走到哪裡，就把那裡每一團的煙加在一起，交疊的兩團才會互相穿插。
 * 深度用「看得到的那一層煙」的位置，
 * 樹在煙的前面還是後面才判得對。
 */
/** 一種煙：顏色、散開時變大多少、往上飄多快 */
interface Kind { tint: readonly number[]; spread: number; rise: number }

const PLAY = 6, CURVE = 1.7, CAPACITY = 960, COLUMNS = 48
/** 畫面切成幾欄幾列的小區，每一區先列好看得到哪幾團，視線只問自己那一區的 */
const TILES_X = 24, TILES_Y = 14
/** 各區的名單接成一串，一列幾個、最多幾列。放不下時每條視線改問全部 */
const ROLL = 512, ROLLS = 64
/** 沿視線最多取幾次樣 */
const MAX_STEPS = 112
/** 煙的範圍往外留多少，盒子邊長的幾分之幾：雜訊最多把取樣點推歪這麼遠 */
const LOOSE = 0.045
/** 每一團在 `uList` 佔幾格 */
const TEXELS = 9
/** 一條視線同時算幾團；算完一團就換下一團，總數不限 */
const HITS = 6
/** 火球往外甩的小團：幾團、初速 m/s、空氣煞住的快慢 */
const LOBES = 4, LOBE_SPEED = 13, DRAG = 1.7
/** 空中還有幾團火球煙時，新的爆炸只甩兩團、只甩一團。疊在一起的團數決定成本，一整排同時炸開時要壓住 */
const FEWER = 10, FEWEST = 20
/** 土、火、水各從幾秒開始散、幾秒散完 */
const THIN_FROM = [2, 2, 1.8, 0], LIFE = [8, 8, 7.5, 0]
/** 黑煙柱的高度是資料的幾倍（大小 1 的時候）。超過資料的那一截接著播資料的上半段，不把資料拉長：拉長的翻滾看起來像被抹開。
 *  小火的柱子變細但矮不了多少：高度只跟著大小的 `TALL_POWER` 次方走 */
const TALLER = 1.75, TALL_POWER = 0.3
/** 接上去的那一截每升高一個資料的高度，寬度多幾倍；每一段的翻滾比下面那段大幾倍（寬高一起大，才不會壓扁）；各段錯開幾格時間（同一刻才不會看到一樣的翻滾） */
const WIDEN = 0.5, GROW = 1.6, SHIFT = 7
/** 煙柱裡的煙上升多快，m/s。柱頂往上長、熄火後底部往上收都照它 */
const COLUMN_RISE = 8
/** 黑煙柱後半段的破洞多密，越大洞越小越多 */
const GAPS = 0.075
/** 上升速度的落差：每一根各自快慢差這麼多，同一根又隨時間忽快忽慢這麼多。都一樣快的話，一排煙柱會整齊得像同一根 */
const UNEVEN = 0.1
/** 持續燃燒的火比爆炸的火球旺幾倍；亮度跟著它的平方走 */
const FLAME_HEAT = 1.4
/** 水幾乎是白的，只染上這麼多陽光的顏色 */
const WATER_WARMTH = 0.3
/** 煙越高升得越慢，被風帶得越遠：彎的那一份佔多少 */
const BOW = 0.6
/** 煙柱最多斜成幾比一：船跑得快時不會整根躺平 */
const MOST_LEAN = 1.1
/** 前一半是高砲炸開、後一半是砲口噴火：從第幾格開始、資料播幾秒、幾秒開始散、幾秒散完、開頭放多慢（愈小，火球留得愈久） */
const PUFFS = [{ from: 0, play: 5, thin: 1.8, life: 6.5, curve: 1.45 }, { from: 20, play: 3.5, thin: 0.4, life: 3.4, curve: 1.45 }] as const
/** 持續燃燒的火：火源一顆接一顆冒出空中爆炸那種火球，燒黑之後併進煙柱。每隔幾秒一顆、幾秒開始散、幾秒散完、從第幾秒的樣子開始（更早是一片白光）、火球大小的倍率。隨時有好幾顆疊著，火才會一直翻滾 */
const FLAME = { wide: 0.7, every: 0.5, thin: 1.5, life: 2.7, from: 0.32 } as const
/** 黑煙柱：火源一朵接一朵吐出剛燒黑的爆炸雲，往上飄、越飄越大。每隔幾秒一朵、剛冒出來多寬（大小 1，要跟火球燒完時一樣，不然火與煙接不起來）、
 *  離開火之後再脹大幾倍與脹多快、幾秒才升到全速、每升高 1 m 寬多少、
 *  從資料的哪裡播到哪裡、活到幾成開始散、輪流活多久（短的先散，柱子越往上越稀，也省掉疊在一起的）、比爆炸的黑煙亮幾倍（負的是更黑）、
 *  往外翻多快：外緣往下捲的速度是上升的幾倍 */
const CLOUD = { every: 1.05, wide: 16, swell: 0.7, slow: 4, lift: 0.8, grow: 0.34, from: 0.3, to: 0.97, thin: 0.4, lives: [1, 0.6, 0.82, 0.46], shade: -0.35, roll: 0.6 } as const
/** 不同火源的兩朵煙飄到幾乎疊在一起時，其中一朵慢慢散掉：後面那朵被擋住了還是照樣要算，火點一多就很貴。
 *  `near` 是中心離多近算疊（大的那朵寬度的幾倍），`fade` 是幾秒散完，`every` 是隔幾秒查一次 */
const CROWD = { near: 0.5, fade: 3, every: 0.25 } as const
const PUFF_FRAMES = 20
/** 一朵煙離開火之後 `age` 秒，等於用全速升了幾秒。剛燒完時慢，才會先黏著火再往上走 */
const climbed = (age: number): number => age - CLOUD.lift * (1 - Math.exp(-age / CLOUD.lift))
/** 黑煙柱的寬度是資料的幾倍；高度不變。底部是 SLIM，越高越往外散，頂端再乘 SPREAD */
const SLIM = 0.55, SPREAD = 1.9
/** 煙的小圖一級一級縮放，一級是 NOTCH 倍 */
const NOTCH = 0.88
/** 剛算好的像素佔多少，其餘留上一幀的。每次取樣的落點都不同，全用新的，煙的中間會一直閃 */
const NEWER = 0.25
/** 上一幀的顏色可以跟四周差幾成還照用。四周的取樣深度差不多，限太緊的話各幀平均不起來，貼近往下看會有一條條的直紋；
 *  濃度不放寬，輪廓才不會拖出殘影 */
const DRIFT = 0.35
/** 一個檔次：小圖的邊長是畫面的幾倍；最多算幾個像素（盒子疊幾層就算幾次），超過就畫小張一點，煙貼到臉上、螢幕解析度再高，
 *  成本都有上限；最小縮到畫面的幾倍；每幾格取一次樣。
 *  邊長與像素都照拼好的整張算，每一幀實際只算四分之一 */
interface Fineness { readonly scale: number; readonly budget: number; readonly coarsest: number; readonly stride: number }
const LEVELS: Readonly<Record<'high' | 'medium' | 'low', Fineness>> = {
  high: { scale: 0.7, budget: 900_000, coarsest: 0.32, stride: 2.8 },
  medium: { scale: 0.7, budget: 380_000, coarsest: 0.3, stride: 3.3 },
  low: { scale: 0.56, budget: 200_000, coarsest: 0.25, stride: 4 },
}
/** 煙朵離開火幾秒後可以倒進立體格子：更早還在燒、也還小，格子裝不下那麼細的樣子。`stride` 是每幾公尺取一次樣（取樣最密的檔次），
 *  `load` 是格子蓋到的畫面算幾層：算少了解析度會自動升上去，省下來的就不會變成 FPS */
const JAR = { from: 2.5, stride: 1.8, load: 3 } as const
/** 排在水面與地面之後、其他半透明的東西（0 以上）之前 */
const PASTE_ORDER = -0.5
const DIR = new Vector3()

/** 可無縫重複的立體雜訊：rgb 用來把取樣點推歪、a 用來把邊緣咬碎 */
function noiseTexture(data: Uint8Array): Data3DTexture {
  const t = new Data3DTexture(data as Uint8Array<ArrayBuffer>, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE)
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping
  t.magFilter = LinearFilter
  // 細紋比取樣還密時改讀縮小的那幾級，不然煙一動就閃
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

/** 逐塊的濃度。一塊 4 格，不可以內插：跨到隔壁時間格就錯了 */
function blocks(data: Uint8Array, meta: VolumeMeta): Data3DTexture {
  const t = volume(data, meta.density / 4, meta, RGFormat, (meta.tall ?? meta.density) / 4)
  t.minFilter = t.magFilter = NearestFilter
  return t
}

function volume(data: Uint8Array, size: number, meta: VolumeMeta, format: typeof RGFormat | typeof RGBAFormat, tall = size): Data3DTexture {
  const t = new Data3DTexture(data as Uint8Array<ArrayBuffer>, size * meta.columns, tall * meta.frames / meta.columns, size)
  t.format = format
  t.type = UnsignedByteType as TextureDataType
  t.minFilter = t.magFilter = LinearFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

/** 第幾種：土、火球與黑煙、水柱、小團（高砲炸開與砲口噴火）、黑煙柱、白煙柱 */
const DIRT = 0, FIRE = 1, WATER = 2, PUFF = 3, COLUMN = 4, STEAM = 5
/** 六種各自的顏色與散開的樣子，順序同上 */
const KINDS: readonly Kind[] = [
  DIRT_LOOK, FIRE_LOOK, { tint: [0.34, 0.37, 0.39], spread: 1, rise: 0 },
  { tint: [0.0118, 0.0118, 0.0116], spread: 1.15, rise: 0.4 }, FIRE_LOOK, { tint: [0.34, 0.34, 0.33], spread: 1, rise: 0 },
]

/** 黑煙收到的天光乘上這個顏色：背光面偏藍黑，太暗會變成一片剪影 */
const SOOT_SKY = [1.5, 1.7, 2.1]

type Standing = { kind: number, size: number, leanX: number, leanZ: number }

export type SmokeVolume = ReturnType<typeof createSmokeVolume>

/** `eye` 是鏡頭的位置，每幀讀它 */
export function createSmokeVolume(source: VolumeData, blast: BlastLightUniforms, eye: Vector3) {
  const { metas } = source, kinds = KINDS
  const one = metas[0]!, F = one.frames, C = one.columns, R = F / C
  /** 每一格時間的取景半寬與中心高度，照種類接起來 */
  const reaches = metas.flatMap((m) => m.radius), middles = metas.flatMap((m) => m.centre ?? new Array<number>(F).fill(0))
  const fours = (v: number[]): Vector4[] => Array.from({ length: v.length / 4 }, (_, i) => new Vector4(...v.slice(i * 4, i * 4 + 4)))
  /** 每一團八格：底部中心與寬、轉角與高寬比與種子、第幾格與散掉多少與不透明度與年齡、閃光與種類、煙柱長到哪或小團朝哪、煙柱每升高 1 m 往旁邊偏幾公尺與現在有多寬。
   *  最後一格是包住煙的球：球心與半徑，沒碰到球的視線只讀這一格就換下一團。
   *  不是煙柱的，倒數第二、三格是煙真正佔的範圍：最小的 x、y、z、最大的 x、y、z、離中心最遠多遠 */
  const ALL = CAPACITY + COLUMNS
  const plume = metas[COLUMN]!, wideTop = plume.base! + plume.flare!
  const data = new Float32Array(ALL * TEXELS * 4)
  const list = new DataTexture(data, TEXELS, ALL, RGBAFormat, FloatType)
  /** 每一區的名單從第幾個到第幾個、以及接成一串的名單 */
  const tiles = new Float32Array(TILES_X * TILES_Y * 2), roll = new Float32Array(ROLL * ROLLS)
  const tileMap = new DataTexture(tiles, TILES_X, TILES_Y, RGFormat, FloatType), rollMap = new DataTexture(roll, ROLL, ROLLS, RedFormat, FloatType)
  /** 每一團在畫面上佔哪幾區：左、下、右、上 */
  const areas = new Int16Array(ALL * 4)
  const uniforms = {
    uTiles: { value: tileMap }, uNames: { value: rollMap },
    // 土、火、水的格子一樣大，疊成一張：每次取樣就不必先挑貼圖
    uDensity: { value: volume(source.density, one.density, { ...one, frames: F * CUBES }, RGFormat) },
    uLight: { value: volume(source.light, one.light, { ...one, frames: F * CUBES }, RGBAFormat) },
    uFilled: { value: blocks(source.filled, { ...one, frames: F * CUBES }) },
    uTallDensity: { value: volume(source.tallDensity, plume.density, plume, RGFormat, plume.tall) },
    uTallLight: { value: volume(source.tallLight, plume.light, plume, RGBAFormat, plume.tall! / 2) },
    uTallFilled: { value: blocks(source.tallFilled, plume) },
    /** 離鏡頭 1 m 的地方，小圖的一個像素有多寬 */
    uPixel: { value: 0.002 },
    /** 近看補上的細節強度 */
    uNear: { value: 1 },
    /** 看不太到的地方步伐放大幾倍 */
    uSkim: { value: 0 },
    /** 表面的細皺褶照步伐的幾分之幾抹平。走一步跨過好幾道皺褶時，取到哪一道是隨機的，煙一動就閃；越大越平滑 */
    uSmooth: { value: 0.5 },
    uNoise: { value: noiseTexture(source.noise) },
    uReach: { value: fours(reaches) }, uMiddle: { value: fours(middles) },
    uSun: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uSky: { value: new Color() },
    uTint: { value: kinds.map((k) => new Vector3(...k.tint)) },
    uList: { value: list }, uCount: { value: 0 },
    /** 有煙的範圍，畫面座標 */
    uRect: { value: new Vector4(-1, -1, 1, 1) },
    /** 每幾格取一次樣。放大能省時間，薄的邊緣會多出顆粒，靠貼回畫面時的 uBlur 抹平 */
    uStride: { value: LEVELS.medium.stride },
    /** 凹處壓暗的強度：土、火球、水、小團、煙柱、白煙 */
    uRelief: { value: [0.9, 0.42, 0.30, 0.5, 0.42, 0.20] },
    /** 煙的濃度倍率，越大表面越實：土、火球、水、小團、煙柱、白煙 */
    uSolid: { value: [2.2, 1.2, 1.6, 2.2, 1.2, 0.5] },
    /** 受光面與背光面差多少，0 是最平：土、火球、水、小團、煙柱、白煙 */
    uDepth: { value: [0, 0.8, 0, 0.8, 0.45, 0] },
    /** 火的亮度倍率 */
    uVein: { value: 1 }, uBlaze: { value: 1.7 },
    /** 細紋往上翻的速度：資料播完之後煙才不會定住 */
    uRoll: { value: 0.035 },
    /** 一團煙剩多少透光就當成看不透 */
    uEnough: { value: 0.1 },
    uDark: { value: 1 }, uContrast: { value: 0 },
    uGlowFire: GLOW_GAIN.fire,
    /** 快散掉的煙省多少：1 是步伐放大一半、薄處不往太陽查，0 是照樣細算 */
    uThrift: { value: 1 },
    /** 這一幀的取樣起點往前挪幾分之幾步。每次都從同一個深度開始的話，一步一步的深度會在煙的表面留下一圈圈像等高線的紋路，煙一變大就跟著晃；
     *  每幀換一個起點，跟上一幀混合後就平均掉 */
    uShift: { value: 0 },
    /** 這一幀算每 2×2 格的哪一格，四幀算滿一次 */
    uCorner: { value: new Vector2() },
    /** 整張小圖上往右、往上一個像素，視線偏多少 */
    uAside: { value: new Vector3() }, uAbove: { value: new Vector3() },
    ...blast,
  }
  /** 從貼圖取一團的資料，兩支著色器共用 */
  const reading = `float reachAt(int i) { return uReach[i / 4][i % 4]; }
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
      }`
  const placing = `float inBox(vec3 q) { vec3 e = step(abs(vec3(q.x, q.y - 0.5, q.z)), vec3(0.5)); return e.x * e.y * e.z; }
      vec3 turned(vec3 p, vec4 turn) { return vec3(turn.x * p.x - turn.y * p.z, p.y, turn.y * p.x + turn.x * p.z); }
      vec3 dived(vec3 p, vec2 d) { return vec3(p.x, d.x * p.y + d.y * p.z, d.x * p.z - d.y * p.y); }`
  // 一群火的煙朵先倒進立體格子（`smokeJar`）。每一格算的跟視線那支著色器同一套，只留大塊的起伏；細紋與凹處的明暗等視線走到才補。
  // 整朵變淡（`state.z`）換成擋光的比例另外存，穿過整朵剛好剩那麼淡：跟濃度乘在一起的話，淡煙會被細紋整個咬掉，看起來是忽然不見；
  // 存透明度的話，淡煙疊在濃煙上會被平均，濃煙中間破一個洞
  const jar = createSmokeJar({
    uniforms, columns: COLUMNS,
    head: `uniform sampler3D uDensity; uniform sampler3D uLight; uniform sampler3D uTallDensity; uniform sampler3D uTallLight; uniform sampler3D uNoise; uniform sampler2D uList; uniform vec3 uSun; uniform float uRoll;
      uniform vec4 uReach[${reaches.length / 4}]; uniform vec4 uMiddle[${reaches.length / 4}];
      #define tap(s, c) textureLod(s, c, 0.0)
      ${reading}
      ${placing}`,
    body: `
        vec4 at = texelFetch(uList, ivec2(0, row), 0), turn = texelFetch(uList, ivec2(1, row), 0), state = texelFetch(uList, ivec2(2, row), 0);
        vec2 dive = texelFetch(uList, ivec2(4, row), 0).xy;
        vec3 size = at.w * vec3(1.0, turn.z, 1.0), middle = vec3(0.0, 0.5 * size.y, 0.0);
        vec3 toSun = normalize(dived(turned(uSun, turn), dive)), q = (dived(turned(spot - at.xyz, turn) - middle, dive) + middle) / size;
        vec4 n = tap(uNoise, q * 2.6 + turn.w - vec3(0.0, uRoll * state.w, 0.0));
        q += (n.rgb - 0.5) * 0.045;
        float f0 = floor(state.x + 1e-3), f1 = min(f0 + 1.0, ${F - 1}.0), m = clamp(state.x - f0, 0.0, 1.0);
        int i0 = ${F * FIRE} + int(f0), i1 = ${F * FIRE} + int(f1);
        float r0 = reachAt(i0), r1 = reachAt(i1), reach = mix(r0, r1, m), c0 = middleAt(i0), c1 = middleAt(i1), c = mix(c0, c1, m);
        vec2 grow = vec2(reach / r0, reach / r1), lift = 0.5 - 0.5 * grow + 0.5 * vec2(c - c0, c - c1) / vec2(r0, r1);
        vec3 q0 = q * grow.x + vec3(0.0, lift.x, 0.0), q1 = q * grow.y + vec3(0.0, lift.y, 0.0);
        float bite = (0.05 + 0.50 * state.y) * 0.63 * n.a;
        float dens = max(0.0, mix(smokeAt(${FIRE}, f0, q0).r * inBox(q0), smokeAt(${FIRE}, f1, q1).r * inBox(q1), m) - bite) / (1.0 - bite);
        if (dens < 0.004) discard;
        vec4 g = m < 0.5 ? lightAt(${FIRE}, f0, q0) : lightAt(${FIRE}, f1, q1);
        float lit = clamp(g.r + 2.0 * (toSun.x * (g.g - 0.5) + toSun.z * (g.a - 0.5)) + max(toSun.y, 0.0) * (g.b - g.r), 0.0, 1.0);
        oJar = dens * vec4(1.0, lit, g.b, min(1.0, -log(max(1.0 - state.z, 1e-6)) / (0.35 * at.w)));`,
  })
  const material = new MeshBasicMaterial({ depthWrite: false, depthTest: false, blending: NoBlending, transparent: true, premultipliedAlpha: true })
  // 一條視線同時算 HITS 團，走完或看不透的那一團讓出位置，換後面的補上。每一步：
  // 1. 先問每一團在這裡有沒有煙，決定走多遠。前面擋掉越多、或上一步幾乎沒有煙，步伐就放大；
  //    煙柱的格子上下寬窄不同，不能跨太遠。
  //    問到是空的，就記下空到哪裡（`wake`），走到之前不再問那一團。
  // 2. 這一步裡每一團各擋多少，一起算。淡出是整團一起變淡，所以先算這一團自己的透光，再折算成這一步
  //    擋掉的比例。前面已經擋掉大半、或這一步佔畫面很少時，明暗只取一格時間、少往太陽試。
  // 幾團疊在同一處時步伐放大：煙加在一起比較濃，細節也互相蓋掉。
  // 凹處的明暗只往太陽查一次，兩格時間隨機挑一格，近處那一點用它推估。
  // 剩一成透光就當成看不透，越遠放得越寬，後面的不再算。
  // 快散掉的煙（`airy`）步伐放大一點，太薄的地方不往太陽查。
  // 雜訊的座標照實際大小走，煙柱的跟著煙往上升；靠近時資料的一格比像素大，用更細的雜訊補細節與凹凸。
  // 煙柱在火源那一段讓給火球，正在燒的地方黑煙薄一點，火才露得出來。
  // 黑煙柱比資料高的那一截一段一段接著播資料的上半段，接縫用雜訊打散；
  // 那一截的明暗改取資料靠頂端的，中段的明暗是被上面的煙遮著的，接縫會多一圈黑。
  // 柱頂在碰到盒子的頂之前就散光，不然會被切出一條平的硬邊。
  // 黑煙柱越往上越淡，到頂端幾乎看不見。
  // 黑煙柱的後半段一團一團各自先散掉（`broke`），中間留下破洞；散掉的位置跟著煙一起走。
  // 斜的煙柱是整根轉過去（`upright` 把它的軸轉回直的），不是把每一層往旁邊推：推的話圓的煙團會被拉成斜的長條。
  // 火球一塊一塊各自熄（`lump`）：外緣先黑，濃的地方與縫裡最後才熄，熄之前餘燼會亮一點。
  // 黑煙的受光面拉亮、背光面只剩偏藍的天光（`depth`），一團一團才分得開。
  // 水柱的腳往鏡頭挪一點，才不會被起伏的浪切出缺口。
  //
  // 每一團記的東西：`eyeIn`／`rayIn`／`sunIn` 是它自己座標裡的眼睛、視線、太陽；`path` 是進出的深度、一格
  // 有多深、還剩多少透光；`cell` 是兩格時間資料與各自的縮放、`lift` 是各自的上移；`stand` 是煙柱頂端長到哪、
  // 底部收到哪、火多旺、柱子有幾個資料那麼高；`bows` 是煙柱彎離斜線多少；`unit` 是這一步裡一格有多深、`ratio` 是盒子的高寬比。
  material.onBeforeCompile = (s): void => {
    Object.assign(s.uniforms, uniforms, jar.uniforms)
    // 頂點放在鏡頭前 1 m 的平面上：內插出來的視線乘上深度就是世界位置，霧也照同一個比例
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vRay; varying vec2 vTile;
      uniform vec4 uRect;`)
      .replace('#include <project_vertex>', `
        vec4 mvPosition = vec4((mix(uRect.x, uRect.z, uv.x) + projectionMatrix[2][0]) / projectionMatrix[0][0], (mix(uRect.y, uRect.w, uv.y) + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0, 1.0);
        gl_Position = vec4(mix(uRect.xy, uRect.zw, uv), 0.0, 1.0);
        vTile = (gl_Position.xy * 0.5 + 0.5) * vec2(${TILES_X}.0, ${TILES_Y}.0);
        vRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform highp sampler3D uDensity; uniform highp sampler3D uLight; uniform highp sampler3D uFilled;
      uniform highp sampler3D uTallDensity; uniform highp sampler3D uTallLight; uniform highp sampler3D uTallFilled;
      uniform highp sampler3D uNoise; uniform float uPixel; uniform float uNear; uniform float uSkim; uniform float uSmooth;
      uniform vec4 uReach[${reaches.length / 4}]; uniform vec4 uMiddle[${reaches.length / 4}];
      uniform int uCount;
      uniform highp sampler2D uList;
      uniform vec3 uSun; uniform vec3 uSunColor; uniform vec3 uSky; uniform vec3 uTint[6];
      uniform float uStride; uniform float uDark; uniform float uContrast; uniform float uGlowFire; uniform float uRelief[6]; uniform float uSolid[6]; uniform float uDepth[6]; uniform float uBlaze; uniform float uVein; uniform float uEnough; uniform float uRoll; uniform float uThrift; uniform vec2 uCorner; uniform float uShift; uniform vec3 uAside; uniform vec3 uAbove;
      varying vec3 vRay; varying vec2 vTile;
      uniform highp sampler2D uTiles; uniform highp sampler2D uNames;
      uniform vec3 uBlastLightPos[${BLAST_LIGHT_COUNT}]; uniform vec3 uBlastLightColor[${BLAST_LIGHT_COUNT}]; uniform float uBlastLightRadius[${BLAST_LIGHT_COUNT}];
      ${JAR_HEAD}
      #define tap(s, c) textureLod(s, c, 0.0)
      layout(location = 1) out highp vec4 gFar; layout(location = 2) out highp vec4 gMove;
      #define VOXEL ${(1 / one.density).toFixed(5)}
      #define HITS ${HITS}
      ${reading}
      vec2 filledAt(int kind, float f, vec3 q) {
        if (kind >= 4) return tap(uTallFilled, slot(f, q, vec3(${plume.density / 4}.0, ${plume.tall! / 4}.0, ${plume.density / 4}.0), ${R}.0)).rg;
        return tap(uFilled, slot(f + float(kind * ${F}), q, vec3(${one.density / 4}.0), ${R * CUBES}.0)).rg;
      }
      float widthAt(int kind, float y, float spans) {
        y = clamp(y, 0.0, 1.0);
        float v = y * spans;
        if (kind == 4) return (${(plume.base! / wideTop / SPREAD).toFixed(4)} + ${(1 - plume.base! / wideTop / SPREAD).toFixed(4)} * pow(min(v, 1.0), 1.05) + ${WIDEN.toFixed(2)} * max(v - 1.0, 0.0)) / (1.0 + ${WIDEN.toFixed(2)} * (spans - 1.0));
        return ${(plume.base! / wideTop).toFixed(4)} + ${(plume.flare! / wideTop).toFixed(4)} * pow(y, ${plume.power!.toFixed(2)});
      }
      float partAt(float v, float spans) { return spans > 1.0 ? max(0.0, floor(log(max(v, 0.01) / 0.80) * ${(1 / Math.log(GROW)).toFixed(4)}) + 1.0) : 0.0; }
      float rowAt(float v, float part) { return pow(clamp(v * pow(${GROW.toFixed(2)}, -part), 0.0, 1.0), ${(1 / plume.bend!).toFixed(4)}); }
      float frameAt(float f, float part) { return part > 0.0 ? mod(f + ${SHIFT}.0 * part, ${F}.0) : f; }
      float airyAt(float y, float top) { return smoothstep(0.28, 0.85, y / clamp(top, 0.15, 1.0)); }
      ${placing}
      vec3 upright(vec3 p, vec3 rise) { vec3 both = vec3(rise.x, rise.y + 1.0, rise.z); return p - both * dot(p, both) / both.y + vec3(0.0, 2.0 * dot(p, rise), 0.0); }`)
      .replace('#include <color_fragment>', `
        int kinds[HITS];
        vec4 states[HITS];
        int ids[HITS];
        float seeds[HITS], mixing[HITS];
        vec3 eyeIn[HITS], rayIn[HITS], sunIn[HITS];
        vec4 path[HITS], cell[HITS];
        vec2 lift[HITS];
        vec4 stand[HITS];
        float unit[HITS], ratio[HITS], wake[HITS];
        vec2 bows[HITS];
        for (int h = 0; h < HITS; h++) path[h] = vec4(0.0);
        vec2 mine = texelFetch(uTiles, clamp(ivec2(vTile), ivec2(0), ivec2(${TILES_X - 1}, ${TILES_Y - 1})), 0).rg;
        int waiting = int(mine.x), until = int(mine.y), taken = 0;
        ivec2 spot = ivec2(gl_FragCoord.xy);
        vec3 sight = vRay;
        sight += uAside * (uCorner.x - 0.5) + uAbove * (uCorner.y - 0.5);
        float jitter = fract(float((spot.x & 1) * 2 + ((spot.x + spot.y) & 1)) * 0.25 + 0.125 + uShift);
        int main_one = -1;
        float most_hid = 0.0;
        float left = 1.0, heat = 0.0, fresh = 0.0, seenAt = 0.0, shaded = 0.0, t = 0.0, first = -1.0, hot = 0.0, calm = 0.0;
        vec3 sum = vec3(0.0);
        float jarIn = 0.0, jarOut = -1.0, jarWake = 0.0, jarGlow = 0.0, metres = length(sight);
        vec3 jarEye = jarred(cameraPosition - uJarAt) / uJarSize, jarRay = jarred(sight) / uJarSize, jarSun = jarred(uSun) / uJarSize;
        if (uJarOn) {
          vec3 inv = 1.0 / (jarRay + vec3(equal(jarRay, vec3(0.0))) * 1e-7), ta = -jarEye * inv, tb = (1.0 - jarEye) * inv, lo = min(ta, tb), hi = max(ta, tb);
          jarIn = max(max(max(lo.x, lo.y), lo.z), 0.0); jarOut = min(min(hi.x, hi.y), hi.z);
          if (jarOut <= jarIn) jarOut = -1.0;
        }
        for (int step = 0; step < ${MAX_STEPS * 3}; step++) {
          float hop = 1e9;
          float seen = smoothstep(0.10, 0.80, left), pace = (1.0 + uSkim * (1.0 - seen)) * (1.0 + 0.6 * uSkim * calm);
          int live = 0, last = 0;
          for (int h = 0; h < HITS; h++) {
            if (h >= taken && waiting >= until) break;
            while ((t >= path[h].y || path[h].w <= 0.0) && waiting < until) {
              int i = waiting; waiting++;
              if (uCount >= 0) i = int(texelFetch(uNames, ivec2(i % ${ROLL}, i / ${ROLL}), 0).r);
              vec4 round = texelFetch(uList, ivec2(7, i), 0);
              vec3 aim = round.xyz - cameraPosition, past = cross(aim, sight);
              if (dot(past, past) > round.w * round.w * dot(sight, sight)) continue;
              vec4 at = texelFetch(uList, ivec2(0, i), 0), turn = texelFetch(uList, ivec2(1, i), 0);
              vec3 size = at.w * vec3(1.0, turn.z, 1.0);
              int kind = int(texelFetch(uList, ivec2(3, i), 0).w + 0.5);
              vec3 from = cameraPosition - at.xyz, along = sight;
              vec2 lean = kind >= 4 ? texelFetch(uList, ivec2(5, i), 0).xy : vec2(0.0);
              vec3 rise = normalize(vec3(lean.x, 1.0, lean.y));
              vec3 e = turned(upright(from, rise), turn), k = turned(upright(along, rise), turn), sun = turned(upright(uSun, rise), turn);
              if (kind == 3 || kind == 1) {
                vec2 dive = texelFetch(uList, ivec2(4, i), 0).xy;
                e = dived(e - vec3(0.0, 0.5 * size.y, 0.0), dive) + vec3(0.0, 0.5 * size.y, 0.0); k = dived(k, dive); sun = dived(sun, dive);
              }
              e /= size; k /= size;
              vec3 inv = 1.0 / (k + vec3(equal(k, vec3(0.0))) * 1e-6);
              vec3 least = vec3(-0.5, 0.0, -0.5), most = vec3(0.5, 1.0, 0.5);
              if (kind >= 4) {
                vec2 ends = texelFetch(uList, ivec2(4, i), 0).xy;
                least.y = clamp(ends.y - 0.08, 0.0, 1.0); most.y = clamp(ends.x + 0.08, 0.0, 1.0);
                most.xz = vec2(texelFetch(uList, ivec2(5, i), 0).z); least.xz = -most.xz;
              }
              vec2 ball = vec2(0.0, 1e9);
              if (kind < 4) {
                vec4 tight = texelFetch(uList, ivec2(5, i), 0);
                vec4 more = texelFetch(uList, ivec2(6, i), 0);
                least = max(least, tight.xyz); most = min(most, vec3(tight.w, more.xy));
                vec3 off = e - 0.5 * (tight.xyz + vec3(tight.w, more.xy));
                float kk = dot(k, k), along_k = dot(off, k), inside = along_k * along_k - kk * (dot(off, off) - more.z * more.z);
                if (inside <= 0.0) continue;
                inside = sqrt(inside);
                ball = vec2(-along_k - inside, inside - along_k) / kk;
              }
              vec3 ta = (least - e) * inv, tb = (most - e) * inv;
              vec3 lo = min(ta, tb), hi = max(ta, tb);
              float a = max(max(max(lo.x, lo.y), lo.z), max(ball.x, 0.0)), b = min(min(min(hi.x, hi.y), hi.z), ball.y);
              if (b <= max(a, t)) continue;
              vec4 state = texelFetch(uList, ivec2(2, i), 0);
              wake[h] = 0.0; kinds[h] = kind; states[h] = state; ids[h] = i; seeds[h] = turn.w; eyeIn[h] = e; rayIn[h] = k;
              stand[h] = texelFetch(uList, ivec2(4, i), 0); ratio[h] = turn.z;
              float spans = kind >= 4 ? stand[h].w : 1.0;
              sunIn[h] = normalize(sun * size / vec3(1.0, spans / (1.0 + ${WIDEN.toFixed(2)} * (spans - 1.0)), 1.0));
              path[h] = vec4(a, b, 1.0 / (grain(kind) * length(k * vec3(1.0, kind >= 4 ? ${(plume.tall! / plume.density).toFixed(3)} * spans : 1.0, 1.0))), 1.0);
              bows[h] = kind >= 4 ? turned(vec3(lean.x, 0.0, lean.y), turn).xz * turn.z * ${BOW.toFixed(2)} * rise.y * rise.y : vec2(0.0);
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
            if (wake[h] - t > uStride * path[h].z) { hop = min(hop, wake[h] - t); continue; }
            vec3 q = eyeIn[h] + rayIn[h] * t;
            unit[h] = path[h].z;
            float part = 0.0, other = 0.0, v = 0.0, q0y = q.y;
            if (kinds[h] >= 4) {
              if (q.y > stand[h].x + 0.08 || q.y < stand[h].y - 0.08) { wake[h] = t + 6.0 * path[h].z; hop = min(hop, 6.0 * path[h].z); continue; }
              q.xz += bows[h] * q.y * (1.0 - q.y);
              float wide = widthAt(kinds[h], q.y, stand[h].w);
              unit[h] *= wide;
              v = clamp(q.y, 0.0, 1.0) * stand[h].w;
              part = partAt(v - 0.20, stand[h].w); other = partAt(v + 0.20, stand[h].w);
              q = vec3(q.x / wide, rowAt(v, part), q.z / wide);
              if (max(abs(q.x), abs(q.z)) > 0.5) { float gap = max(uStride, 4.0) * unit[h]; wake[h] = t + gap; hop = min(hop, gap); continue; }
            }
            stride = uStride * unit[h] * (1.0 - 0.45 * hot) * mix(pace, 0.85, uNear * seen * (1.0 - calm) * (1.0 - smoothstep(0.35, 1.2, t * uPixel / unit[h])));
            if (kinds[h] == 4) stride *= 1.0 + 0.5 * uThrift * airyAt(q0y, stand[h].x);
            vec2 fill0 = filledAt(kinds[h], frameAt(cell[h].x, part), q * cell[h].z + vec3(0.0, lift[h].x, 0.0)), fill1 = filledAt(kinds[h], frameAt(cell[h].y, part), q * cell[h].w + vec3(0.0, lift[h].y, 0.0));
            if (other != part) {
              q.y = rowAt(v, other);
              vec2 more0 = filledAt(kinds[h], frameAt(cell[h].x, other), q), more1 = filledAt(kinds[h], frameAt(cell[h].y, other), q);
              fill0 = vec2(max(fill0.r, more0.r), min(fill0.g, more0.g)); fill1 = vec2(max(fill1.r, more1.r), min(fill1.g, more1.g));
            }
            if (max(fill0.r, fill1.r) < max(0.012, 0.28 * (0.05 + 0.50 * (kinds[h] >= 4 ? 0.40 * (eyeIn[h].y + rayIn[h].y * t) : states[h].y)))) {
              float gap = unit[h] * 4.0 * clamp(min(fill0.g, fill1.g) * 255.0 - 1.0, 1.0, kinds[h] >= 4 ? 2.0 : 12.0);
              wake[h] = t + gap;
              hop = min(hop, gap);
              continue;
            }
            hop = min(hop, stride);
            live |= 1 << h;
          }
          taken = last;
          vec4 jar = vec4(0.0);
          vec3 jarSpot = vec3(0.0);
          float jarBite = 0.0;
          if (t < jarOut) {
            float stride = uJarStep / metres;
            if (t < jarIn) hop = min(hop, jarIn - t + stride * jitter + 1e-3);
            else if (first < 0.0) hop = min(hop, stride * jitter + 1e-3);
            else if (jarWake > t + 0.02) hop = min(hop, jarWake - t);
            else {
              jarSpot = jarEye + jarRay * t;
              if (textureLod(uJarRough, jarSpot, 0.0).r < 0.004) {
                vec3 room = jarSpot * uJarRooms, d = jarRay * uJarRooms, gap = abs((mix(ceil(room), floor(room), lessThan(d, vec3(0.0))) - room) / (d + vec3(equal(d, vec3(0.0))) * 1e-7));
                float away = min(min(gap.x, gap.y), gap.z) + 0.05 * stride;
                jarWake = t + away;
                hop = min(hop, away);
              } else {
                vec4 fine = textureLod(uNoise, (cameraPosition + sight * t - uJarDrift) / 6.5, log2(max(t * uPixel * ${(NOISE_SIZE / 6.5).toFixed(3)}, 0.01)));
                jarSpot += jarred(fine.rgb - 0.5) * 2.4 / uJarSize;
                jar = jarAt(jarSpot); jarBite = fine.a;
                hop = min(hop, stride * pace);
              }
            }
          }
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
            vec3 grid = kind >= 4 ? vec3(q.x, q.y * ratio[h] - state.w, q.z) * (kind == 4 ? ${(2.4 * SPREAD).toFixed(2)} * (1.0 + ${WIDEN.toFixed(2)} * (stand[h].w - 1.0)) : 2.4) : q;
            float up = q.y, roll = kind >= 4 ? 0.0 : uRoll * state.w;
            vec4 n = tap(uNoise, grid * 2.6 + seed - vec3(0.0, roll, 0.0));
            float part = 0.0, high = up;
            if (kind >= 4) {
              float wide = widthAt(kind, up, stand[h].w);
              high = clamp(up, 0.0, 1.0) * stand[h].w;
              part = partAt(high + (n.a - 0.5) * 0.40 + (jitter - 0.5) * 0.10, stand[h].w);
              q = vec3(q.x / wide, rowAt(high, part), q.z / wide);
              f0 = frameAt(f0, part); f1 = frameAt(f1, part);
            }
            float coarse = log2(max(max(t * uPixel, uSmooth * hop) / unit[h] * ${(7 * NOISE_SIZE / one.density).toFixed(3)}, 0.01));
            vec4 fine = textureLod(uNoise, grid * 7.0 - seed - vec3(0.0, 2.2 * roll, 0.0), coarse);
            vec3 w = q + ((n.rgb - 0.5) * 0.045 + (fine.rgb - 0.5) * 0.020);
            float airy = kind == 4 ? airyAt(up, stand[h].x) : 0.0;
            float near_by = uNear * (1.0 - smoothstep(0.35, 1.2, t * uPixel / unit[h]));
            vec4 extra = vec4(0.5);
            if (near_by > 0.02) {
              extra = textureLod(uNoise, grid * 19.0 + seed * 3.1 - vec3(0.0, 4.0 * roll, 0.0), coarse + 1.44);
              w += (extra.rgb - 0.5) * 0.012 * near_by;
            }
            vec3 q0 = w * cell[h].z + vec3(0.0, lift[h].x, 0.0), q1 = w * cell[h].w + vec3(0.0, lift[h].y, 0.0);
            vec2 d = mix(smokeAt(kind, f0, q0) * inBox(q0), smokeAt(kind, f1, q1) * inBox(q1), m);
            float ragged = kind >= 4 ? 0.40 * up : state.y;
            d.y *= part > 0.0 ? 0.0 : stand[h].z;
            if (kind >= 4) {
              float edge = high + (n.a - 0.5) * 0.12, head = min(stand[h].x, 1.0) * stand[h].w, loose = clamp(head - 0.3, 0.0, 1.0), foot = stand[h].y * stand[h].w;
              d.x *= (1.0 - smoothstep(head - mix(0.10, 0.60, loose), head - mix(0.0, 0.22, loose), high + (n.a - 0.5) * mix(0.12, 0.44, loose))) * smoothstep(foot - 0.02, foot + 0.12, edge);
              if (kind == 4) d.x *= smoothstep(0.0, 0.11, high);
              float broke = kind == 4 ? smoothstep(0.42, 0.90, up / clamp(stand[h].x, 0.15, 1.0)) : 0.0;
              if (broke > 0.01) d.x *= mix(1.0, smoothstep(0.38, 0.47, tap(uNoise, grid * ${GAPS.toFixed(3)} + seed * 5.3).a + 0.22 * (n.a - 0.5) + 0.10 * (fine.a - 0.5) - 0.09 * airy), broke);
              d.x *= 1.0 - 0.45 * smoothstep(0.03, 0.30, d.y);
            }
            float e = (0.05 + 0.50 * ragged) * (0.45 * n.a + 0.55 * fine.a) * 1.4 + near_by * 0.22 * extra.a;
            float dens = max(0.0, d.x - e) / (1.0 - min(e, 0.9));
            if (dens < 0.004 && d.y < 0.02) continue;
                        float before = path[h].w, after = before * pow(1.0 - min(dens * dens * uSolid[kind] * exp(-1.5 * airy), 0.98), thick);
            if (after < uEnough) after = 0.0;
            path[h].w = after;
            float a = 1.0 - (1.0 - state.z * (1.0 - after)) / max(1.0 - state.z * (1.0 - before), 1e-4);
            if ((kind == 1 || kind == 3) && d.y > 0.02) {
              float gone = smoothstep(0.18, 0.74, state.x / ${F - 1}.0);
              float lump = clamp(2.0 * tap(uNoise, w * 1.1 + seed * 2.3).a - 0.5, 0.0, 1.0) + 0.45 * (d.x - 0.45);
              d.y *= (1.0 - smoothstep(-0.16, 0.16, 1.35 * gone - 0.16 - lump)) * (1.0 + gone);
            }
            float vein = d.y < 0.03 ? 0.0 : 1.0 - abs(2.0 * tap(uNoise, (kind >= 4 ? grid * 2.0 : w) * 5.0 + seed * 1.7 - vec3(0.0, 1.6 * roll, 0.0)).a - 1.0);
            float lick = kind == 0 ? 1.0 : mix(1.0, 0.22 + (kind == 1 ? mix(2.2, 0.9, smoothstep(0.08, 0.32, state.x / ${F - 1}.0)) : 0.9) * vein * vein * vein, uVein);
            float lace = 1.0 - abs(2.0 * extra.a - 1.0);
            lick *= mix(1.0, 0.45 + 1.1 * lace * lace * lace, near_by);
            float burning = left * d.y * d.y * lick * 0.2 * thick * (kind == 0 ? 1.0 : kind == 4 ? 0.12 * uBlaze : uBlaze) * (kind >= 4 ? 1.0 : 1.0 - state.y) * state.z;
            heat += burning;
            hot = max(hot, smoothstep(0.02, 0.15, d.y));
            fresh += burning * (kind >= 4 ? 0.35 : kind == 3 ? 0.22 : 1.0 - 0.45 * smoothstep(0.15, 0.4, state.x / ${F - 1}.0));
            if (a <= 0.0) continue;
            bool full = left > 0.35 && left * a > 0.03 + 0.05 * uThrift * airy;
            if (kind == 2) ahead = 5.0;
            vec3 l0 = q0, l1 = q1;
            if (part > 0.0) l0.y = l1.y = mix(q0.y, 0.93, 0.7);
            vec4 g = full ? mix(lightAt(kind, f0, l0), lightAt(kind, f1, l1), m) : m < 0.5 ? lightAt(kind, f0, l0) : lightAt(kind, f1, l1);
            float sunlit = clamp(g.r + 2.0 * (toSun.x * (g.g - 0.5) + toSun.z * (g.a - 0.5)) + max(toSun.y, 0.0) * (g.b - g.r), 0.0, 1.0);
            bool later = jitter < m;
            float s2d = !full ? d.x : smokeAt(kind, later ? f1 : f0, (later ? q1 : q0) + toSun * VOXEL * 5.5).r;
            float s1d = mix(d.x, s2d, 0.3);
            float hollow = exp(-uRelief[kind] * (2.5 * s1d * s1d + 6.5 * s2d * s2d));
            float depth = uDepth[kind];
            sunlit = min(1.0, (0.15 + 1.1 * hollow) * mix(sunlit, 1.0, 0.25 * (1.0 - depth)));
            sunlit = mix(sunlit, 3.5 * sunlit * sunlit, depth);
            float rough = near_by * (kind == 2 || kind == 5 ? 0.35 : kind == 4 ? 0.55 : 1.0);
            float bump = smoothstep(0.30, 0.68, 0.45 * fine.a + 0.55 * extra.a);
            sunlit *= mix(1.0, 0.30 + 1.3 * bump, rough);
            float rim = smoothstep(0.25, 0.9, (g.r + 0.6 * exp(-3.0 * d.x)) / 1.3);
            float behind = max(0.0, dot(toSun, normalize(-rayIn[h])));
            sunlit *= mix(1.0, 0.25 + 0.9 * rim * rim, behind);
            float open = mix(1.0, 0.55 + 0.85 * bump, rough) * (0.35 + 0.65 * hollow) * mix(1.0, 0.3 + 0.7 * rim, behind);
            color += a * (uTint[kind] * (1.0 + (kind == 1 || kind == 3 ? stand[h].w : 0.0)) * (kind == 0 ? uDark : 1.0) * mix(1.0, 0.4 + 2.4 * sunlit, uContrast) * ((kind == 2 ? mix(vec3(max(uSunColor.r, max(uSunColor.g, uSunColor.b))), uSunColor, ${WATER_WARMTH}) : uSunColor) * sunlit + (kind == 0 || kind == 2 || kind == 5 ? uSky : mix(uSky, vec3(dot(uSky, vec3(0.2126, 0.7152, 0.0722))), 0.25) * vec3(${SOOT_SKY.join(', ')})) * (0.15 + 0.85 * g.b * g.b) * open)
              + texelFetch(uList, ivec2(3, ids[h]), 0).rgb * (0.25 + 0.75 * g.r) * ${(BLAST_SMOKE_GAIN * 0.3).toFixed(3)}
              + vec3(0.30, 0.065, 0.008) * min(1.0, 2.0 * d.y * d.y) * (kind >= 4 ? 1.0 : 1.0 - state.y));
            if (left * a > most_hid) { most_hid = left * a; main_one = ids[h]; }
            weight += a;
            through *= 1.0 - a;
          }
          float jarShare = 0.0;
          if (jar.r > 0.01) {
            float dens = min(jar.r, 1.0), e = 0.30 * jarBite * min(1.0, 1.6 * dens), part = clamp(jar.a / dens, 0.0, 1.0);
            dens = max(0.0, dens - e) / (1.0 - e);
            float a = 1.0 - pow(1.0 - min(dens * dens * uSolid[${FIRE}], 0.98), part * hop * metres / 0.7);
            if (a > 0.002) {
              vec2 g = jar.gb / jar.r;
              float s2d = min(textureLod(uJar, jarSpot + jarSun * 4.0, 0.0).r, 1.0), s1d = mix(dens, s2d, 0.3);
              float hollow = exp(-uRelief[${FIRE}] * (2.5 * s1d * s1d + 6.5 * s2d * s2d)), depth = uDepth[${FIRE}];
              float sunlit = min(1.0, (0.15 + 1.1 * hollow) * mix(g.x, 1.0, 0.25 * (1.0 - depth)));
              sunlit = mix(sunlit, 3.5 * sunlit * sunlit, depth);
              float rim = smoothstep(0.25, 0.9, (g.y + 0.6 * exp(-3.0 * dens)) / 1.3), behind = max(0.0, dot(uSun, -sight / metres));
              sunlit *= mix(1.0, 0.25 + 0.9 * rim * rim, behind);
              float open = (0.35 + 0.65 * hollow) * mix(1.0, 0.3 + 0.7 * rim, behind);
              color += a * uTint[${FIRE}] * ${(1 + CLOUD.shade).toFixed(3)} * mix(1.0, 0.4 + 2.4 * sunlit, uContrast) * (uSunColor * sunlit + mix(uSky, vec3(dot(uSky, vec3(0.2126, 0.7152, 0.0722))), 0.25) * vec3(${SOOT_SKY.join(', ')}) * (0.15 + 0.85 * g.y * g.y) * open);
              jarShare = a * (0.25 + 0.75 * g.y);
              if (left * a > most_hid) { most_hid = left * a; main_one = -2; }
              weight += a;
              through *= 1.0 - a;
            }
          }
          if (weight > 0.0) {
            float a = 1.0 - through;
            jarGlow += left * a * jarShare / weight;
            sum += left * a * color / weight;
            shaded += left * a;
            seenAt += left * a * max(t - ahead, 0.5);
            left *= through;
            calm = smoothstep(0.93, 0.99, through) * (1.0 - hot);
            if (left < 0.10 + 0.10 * smoothstep(100.0, 500.0, t)) { left = 0.0; break; }
          }
          t += hop;
        }
        float cover = 1.0 - left;
        fresh /= max(heat, 1e-4);
        heat = min(heat, 1.0);
        if (cover < 0.004 && heat < 0.004) discard;
        if (jarGlow > 0.002) {
          vec3 there = cameraPosition + sight * seenAt / max(shaded, 1e-3);
          for (int l = 0; l < ${BLAST_LIGHT_COUNT}; l++) {
            float range = max(uBlastLightRadius[l], 1.0), gap = max(0.0, 1.0 - dot(there - uBlastLightPos[l], there - uBlastLightPos[l]) / (range * range));
            sum += jarGlow * uBlastLightColor[l] * pow(gap, ${BLAST_SMOKE_FALLOFF.toFixed(1)}) * ${(BLAST_SMOKE_GAIN * 0.3).toFixed(3)};
          }
        }
        diffuseColor.rgb = sum / max(shaded, 1e-3);
        diffuseColor.a = cover;
        float shownAt = cover > 0.004 ? seenAt / max(shaded, 1e-3) : max(first, 0.5);`)
      .replace('#include <fog_fragment>', ShaderChunk.fog_fragment.replaceAll('vFogDepth', '(vFogDepth * shownAt)').replaceAll('vFogRay', '(vFogRay * shownAt)'))
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        float known = max(cover, heat);
        gFar = vec4(shownAt * known, heat, heat * fresh, known);
        vec3 moved = vec3(0.0);
        if (main_one >= 0) {
          vec4 at = texelFetch(uList, ivec2(0, main_one), 0), was = texelFetch(uList, ivec2(8, main_one), 0);
          vec4 turn = texelFetch(uList, ivec2(1, main_one), 0);
          vec3 reach = cameraPosition + sight * shownAt - at.xyz;
          moved = was.xyz - at.xyz + (was.w / at.w - 1.0) * reach;
          moved -= texelFetch(uList, ivec2(6, main_one), 0).w * cross(vec3(turn.x, 0.0, -turn.y), reach - vec3(0.0, 0.5 * at.w * turn.z, 0.0));
        }
        if (main_one == -2) moved = -uJarFlow;
        gMove = vec4(moved * known, 1.0);`)
  }
  material.customProgramCacheKey = () => 'smoke-volume'

  const flatU: any = {
    uFlatFrom: { value: 0 }, uTanF: { value: new Vector2() }, uTurnF: { value: new Matrix3() }, uFull: { value: new Vector2() }, uWide: { value: 2 }, uShown: { value: new Vector2(1, 1) }, uPart: { value: new Vector2(1, 1) }, uSpan: { value: new Vector2(1, 2) },
    uThick: { value: null }, uWhere: { value: null }, uK: { value: 8 }, uCull: { value: 0.004 }, uOver: { value: 0.25 }, uBias: { value: 1e-6 }, uFine: { value: new Vector2(1.3, 2.5) }, uS0: { value: null }, uS1: { value: null },
  }
  const flatVertex = `
      uniform highp sampler2D uList; uniform int uFlatFrom; uniform mat3 uTurnF; uniform vec2 uTanF; uniform vec2 uShown;
      flat out int row;
      void main() {
        row = uFlatFrom + gl_InstanceID;
        vec4 ball = texelFetch(uList, ivec2(7, row), 0);
        vec3 v = transpose(uTurnF) * (ball.xyz - cameraPosition);
        float R = ball.w * 1.02, far = dot(v, v);
        if (far < R * R * 1.7 || -v.z < R + 1.0) { gl_Position = vec4(position.xy, 0.0, 1.0); return; }
        vec2 lo, hi;
        for (int i = 0; i < 2; i++) { float x = v[i], z = -v.z, d = z * z - R * R, k = R * sqrt(max(x * x + d, 0.0)); lo[i] = (x * z - k) / d; hi[i] = (x * z + k) / d; }
        vec2 at = mix(lo, hi, position.xy * 0.5 + 0.5) / uTanF;
        gl_Position = vec4((at * 0.5 + 0.5) * uShown * 2.0 - 1.0, 0.0, 1.0);
      }`
  const flatHead = `precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2D;
      flat in int row; uniform sampler2D uList; uniform mat3 uTurnF; uniform vec2 uTanF; uniform vec2 uFull; uniform vec2 uCorner; uniform float uWide; uniform vec2 uSpan; uniform int uK;
      uniform sampler3D uDensity; uniform sampler3D uLight; uniform sampler3D uTallDensity; uniform sampler3D uTallLight; uniform sampler3D uNoise; uniform vec3 uSun; uniform float uRoll; uniform float uShift; uniform float uPixel;
      uniform vec4 uReach[${reaches.length / 4}]; uniform vec4 uMiddle[${reaches.length / 4}]; uniform float uSolid[6]; uniform float uRelief[6]; uniform float uDepth[6];
      #define tap(s, c) textureLod(s, c, 0.0)
      ${reading}
      ${placing}
      vec2 dot2() { return gl_FragCoord.xy * uWide + (uWide < 3.0 ? uCorner - 0.5 : vec2(0.0)); }
      float deep(float t) { return clamp(log(max(t, 1e-3) / uSpan.x) / log(uSpan.y / uSpan.x), 0.0, 1.0) * 2.0 - 1.0; }`
  // 兩趟共用：這條視線在這一朵裡從哪走到哪，只走真正有煙的盒子
  const flatEnter = `
        vec4 ball = texelFetch(uList, ivec2(7, row), 0);
        vec3 sight = uTurnF * vec3((dot2() / uFull * 2.0 - 1.0) * uTanF, -1.0), off = cameraPosition - ball.xyz; float aa = dot(sight, sight), bb = dot(off, sight), in2 = bb * bb - aa * (dot(off, off) - ball.w * ball.w);
        if (in2 <= 0.0) discard;
        in2 = sqrt(in2);
        float t0 = max((-bb - in2) / aa, 0.3), t1 = (-bb + in2) / aa;
        if (t1 <= t0) discard;
        vec4 at = texelFetch(uList, ivec2(0, row), 0), turn = texelFetch(uList, ivec2(1, row), 0), state = texelFetch(uList, ivec2(2, row), 0);
        vec2 dive = texelFetch(uList, ivec2(4, row), 0).xy;
        vec3 size = at.w * vec3(1.0, turn.z, 1.0), middle = vec3(0.0, 0.5 * size.y, 0.0);
        vec3 e = (dived(turned(cameraPosition - at.xyz, turn) - middle, dive) + middle) / size, k = dived(turned(sight, turn), dive) / size;
        vec4 tight = texelFetch(uList, ivec2(5, row), 0), more = texelFetch(uList, ivec2(6, row), 0);
        vec3 inv = 1.0 / (k + vec3(equal(k, vec3(0.0))) * 1e-6), ta = (tight.xyz - e) * inv, tb = (vec3(tight.w, more.xy) - e) * inv, lo = min(ta, tb), hi = max(ta, tb);
        t0 = max(t0, max(max(lo.x, lo.y), lo.z)); t1 = min(t1, min(min(hi.x, hi.y), hi.z));
        if (t1 <= t0) discard;
        float f0 = floor(state.x + 1e-3), f1 = min(f0 + 1.0, ${F - 1}.0), m = clamp(state.x - f0, 0.0, 1.0);
        int i0 = ${F * FIRE} + int(f0), i1 = ${F * FIRE} + int(f1);
        float r0 = reachAt(i0), r1 = reachAt(i1), rr = mix(r0, r1, m), c0 = middleAt(i0), c1 = middleAt(i1), c = mix(c0, c1, m);
        vec2 grow = vec2(rr / r0, rr / r1), lift = 0.5 - 0.5 * grow + 0.5 * vec2(c - c0, c - c1) / vec2(r0, r1);
        float unit = 1.0 / (${one.density}.0 * length(k)), hop = max((t1 - t0) / float(uK), 1.6 * unit), roll = uRoll * state.w;`
  const thickOf = `mix(smokeAt(${FIRE}, f0, w * grow.x + vec3(0.0, lift.x, 0.0)).r, smokeAt(${FIRE}, f1, w * grow.y + vec3(0.0, lift.y, 0.0)).r, m)`
  const adding = { glslVersion: GLSL3, depthTest: false, depthWrite: false, transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendEquation: AddEquation } as const
  // 第一趟：每一點沿視線的濃度怎麼分布，存成總量與四個動差，可以直接相加、不必排先後
  const thickMaterial = new ShaderMaterial({ ...adding, uniforms: { ...uniforms, ...flatU }, vertexShader: flatVertex,
    fragmentShader: `${flatHead}
      layout(location = 0) out vec4 oThick; layout(location = 1) out vec4 oWhere;
      void main() {
        ${flatEnter}
        float t = t0 + hop * 0.5, tau = 0.0; vec4 sum = vec4(0.0);
        for (int i = 0; i < 24; i++) {
          if (t > t1 || tau > 8.0) break;
          vec3 q = e + k * t; vec4 n = tap(uNoise, q * 2.6 + turn.w - vec3(0.0, roll, 0.0)); vec3 w = q + (n.rgb - 0.5) * 0.045;
          float raw = ${thickOf}, bite = (0.05 + 0.50 * state.y) * (0.45 * n.a + 0.275) * 1.4, dens = max(0.0, raw - bite) / (1.0 - min(bite, 0.9));
          float own = -log(1.0 - min(dens * dens * uSolid[${FIRE}], 0.98)) * hop / unit, z = deep(t);
          tau += own; sum += own * vec4(z, z * z, z * z * z, z * z * z * z); t += hop;
        }
        if (tau < 1e-4) discard;
        float scale = -log(max(1.0 - state.z * (1.0 - exp(-tau)), 1e-4)) / tau;
        oThick = vec4(tau * scale, 0.0, 0.0, 0.0); oWhere = sum * scale;
      }` })
  const flatMaterial = new ShaderMaterial({ ...adding, uniforms: { ...uniforms, ...flatU }, vertexShader: flatVertex,
    fragmentShader: `${flatHead}
      uniform sampler2D uThick; uniform sampler2D uWhere; uniform float uCull; uniform float uOver; uniform float uBias; uniform vec2 uFine; uniform vec2 uPart;
      layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
      float total; vec4 b;
      // 這個距離之前的煙擋掉之後，還剩多少光
      float leftAt(float t) {
        if (total < 1e-3) return 1.0;
        float z = deep(t), l21d11 = b.z - b.x * b.y, d11 = max(b.y - b.x * b.x, 1e-6), l21 = l21d11 / d11, d22 = max(b.w - b.y * b.y - l21d11 * l21, 1e-7);
        vec3 c = vec3(1.0, z, z * z); c.y -= b.x; c.z -= b.y + l21 * c.y; c.y /= d11; c.z /= d22; c.y -= l21 * c.z; c.x -= dot(c.yz, b.xy);
        if (abs(c.z) < 1e-4) c.z = c.z < 0.0 ? -1e-4 : 1e-4;
        float p = c.y / c.z, q = c.x / c.z, r = sqrt(max(p * p * 0.25 - q, 0.0)), z1 = -0.5 * p - r, z2 = -0.5 * p + r;
        float a = z1 < z ? 1.0 : 0.0, d = z2 < z ? 1.0 : 0.0, e1 = z1 - z, e2 = z2 - z;
        if (abs(e1) < 1e-4) e1 = e1 < 0.0 ? -1e-4 : 1e-4; if (abs(e2) < 1e-4) e2 = e2 < 0.0 ? -1e-4 : 1e-4;
        float f01 = (a - uOver) / e1, f12 = (d - a) / max(z2 - z1, 1e-6), f012 = (f12 - f01) / e2;
        float p1 = f01 - f012 * z1, k2 = f012, k1 = p1 - f012 * z, k0 = uOver - p1 * z;
        return exp(-total * clamp(k0 + k1 * b.x + k2 * b.y, 0.0, 1.0));
      }
      void main() {
        ${flatEnter}
        vec2 uv = dot2() / uFull * uPart; total = textureLod(uThick, uv, 0.0).r;
        b = textureLod(uWhere, uv, 0.0) / max(total, 1e-6); b = mix(b, vec4(0.0, 0.375, 0.0, 0.375), uBias);
        if (leftAt(t0) < uCull) discard;
        ivec2 spot = ivec2(gl_FragCoord.xy); vec3 toSun = normalize(dived(turned(uSun, turn), dive));
        float jitter = fract(float((spot.x & 1) * 2 + ((spot.x + spot.y) & 1)) * 0.25 + 0.125 + uShift);
        // 還沒碰到煙大步走；一碰到就退回去改小步，越近步子越小
        float fineHop = min(hop, max(uFine.x * unit, uFine.y * t0 * uPixel)), tau = 0.0, left = 1.0, t = t0 + hop * jitter; vec3 mine = vec3(0.0); float met = 0.0; int blank = 0; bool slow = false;
        for (int i = 0; i < 48; i++) {
          if (t > t1 || tau > 4.0) break;
          vec3 q = e + k * t; vec4 n = tap(uNoise, q * 2.6 + turn.w - vec3(0.0, roll, 0.0)); vec3 w = q + (n.rgb - 0.5) * 0.045;
          float raw = ${thickOf}, pace = slow ? fineHop * (1.0 + 0.6 * tau) : hop;
          if (raw > 0.02) {
            blank = 0;
            if (!slow && fineHop < 0.7 * hop) { slow = true; met = t; t = max(t - hop, t0) + fineHop * jitter; continue; }
            float coarse = log2(max(max(t * uPixel, 0.5 * pace) / unit * ${(7 * NOISE_SIZE / one.density).toFixed(3)}, 0.01));
            vec4 fine = textureLod(uNoise, q * 7.0 - turn.w - vec3(0.0, 2.2 * roll, 0.0), coarse);
            float bite = (0.05 + 0.50 * state.y) * (0.45 * n.a + 0.55 * fine.a) * 1.4, dens = max(0.0, raw - bite) / (1.0 - min(bite, 0.9));
            if (dens > 0.004) {
              float own = -log(1.0 - min(dens * dens * uSolid[${FIRE}], 0.98)) * pace / unit;
              vec3 l = m < 0.5 ? w * grow.x + vec3(0.0, lift.x, 0.0) : w * grow.y + vec3(0.0, lift.y, 0.0);
              float fr = m < 0.5 ? f0 : f1;
              vec4 g = lightAt(${FIRE}, fr, l);
              float lit = clamp(g.r + 2.0 * (toSun.x * (g.g - 0.5) + toSun.z * (g.a - 0.5)) + max(toSun.y, 0.0) * (g.b - g.r), 0.0, 1.0);
              float s2d = tau > 1.5 ? raw : smokeAt(${FIRE}, fr, l + toSun * ${(5.5 / one.density).toFixed(5)}).r, s1d = mix(raw, s2d, 0.3);
              float hollow = exp(-uRelief[${FIRE}] * (2.5 * s1d * s1d + 6.5 * s2d * s2d)), depth = uDepth[${FIRE}];
              lit = min(1.0, (0.15 + 1.1 * hollow) * mix(lit, 1.0, 0.25 * (1.0 - depth)));
              lit = mix(lit, 3.5 * lit * lit, depth);
              float rim = smoothstep(0.25, 0.9, (g.r + 0.6 * exp(-3.0 * raw)) / 1.3), behind = max(0.0, dot(toSun, -normalize(k)));
              lit *= mix(1.0, 0.25 + 0.9 * rim * rim, behind);
              float a = 1.0 - exp(-own);
              mine += left * a * vec3(lit, (0.35 + 0.65 * hollow) * mix(1.0, 0.3 + 0.7 * rim, behind) * (0.15 + 0.85 * g.b * g.b), t); left *= 1.0 - a; tau += own;
            }
          } else if (slow && ++blank > 3 && t > met) { slow = false; blank = 0; }
          t += pace;
        }
        if (tau < 1e-4) discard;
        // 整朵變淡：這條視線穿過整朵之後剛好剩那麼淡
        float cover = 1.0 - left, scale = -log(max(1.0 - state.z * cover, 1e-4)) / tau; mine /= max(cover, 1e-4);
        o0 = vec4(tau * scale, 0.0, 0.0, 0.0); o1 = 64.0 * cover * state.z * max(leftAt(mine.z), 1e-4) * vec4(1.0, mine.xy, mine.z * 0.01);
      }` })
  const flatQuads = new InstancedBufferGeometry(); flatQuads.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const flatMesh = new Mesh(flatQuads, thickMaterial as any), flatScene = new Scene(); flatMesh.frustumCulled = false; flatScene.add(flatMesh)
  const plain = { depthBuffer: false, count: 2 } as const
  let thick: WebGLRenderTarget | null = null
  const sheet2 = new WebGLRenderTarget(1, 1, { ...plain, type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter }), ahead = new Vector3()
  const flatten = (renderer: WebGLRenderer, camera: Camera): void => {
    const e = camera.projectionMatrix.elements
    if (thick === null) {
      const whole = renderer.extensions.has('EXT_float_blend') && renderer.extensions.has('OES_texture_float_linear')
      thick = new WebGLRenderTarget(1, 1, { ...plain, type: whole ? FloatType : HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter }); flatU.uBias.value = whole ? 3e-5 : 2e-3; FLAT.whole = whole
    }
    const w = Math.ceil(target.width / 2), h = Math.ceil(target.height / 2)
    thick.setSize(w, h); sheet2.setSize(target.width, target.height)
    flatU.uFlatFrom.value = pourFrom; flatU.uTanF.value.set(1 / e[0]!, 1 / e[5]!); flatU.uTurnF.value.setFromMatrix4(camera.matrixWorld); flatU.uFull.value.set(target.width * 2, target.height * 2)
    flatU.uCull.value = FLAT.cull; flatU.uOver.value = FLAT.over; flatU.uFine.value.set(FLAT.step, FLAT.dots); flatU.uK.value = FLAT.k
    camera.getWorldDirection(ahead)
    let near = Infinity, far = 1
    for (let i = 0; i < pours; i++) { const o = (pourFrom + i) * TEXELS * 4 + 28, z = (data[o]! - eye.x) * ahead.x + (data[o + 1]! - eye.y) * ahead.y + (data[o + 2]! - eye.z) * ahead.z; near = Math.min(near, z - data[o + 3]!); far = Math.max(far, z + data[o + 3]!) }
    near = Math.max(near, 1); flatU.uSpan.value.set(near, Math.max(far, near * 1.5))
    flatQuads.instanceCount = pours
    // 平滑取樣要多留外框；第一趟的一格是第二趟的兩格寬
    flatU.uWide.value = 4; flatU.uShown.value.set(target.width / (2 * w), target.height / (2 * h)); flatU.uThick.value = flatU.uWhere.value = null
    flatMesh.material = thickMaterial; renderer.setRenderTarget(thick); renderer.render(flatScene, camera)
    flatU.uPart.value.copy(flatU.uShown.value); flatU.uShown.value.set(1, 1)
    flatU.uThick.value = thick.textures[0]; flatU.uWhere.value = thick.textures[1]; flatU.uWide.value = 2
    flatMesh.material = flatMaterial; renderer.setRenderTarget(sheet2); renderer.render(flatScene, camera)
    flatU.uS0.value = sheet2.textures[0]; flatU.uS1.value = sheet2.textures[1]
    FLAT.look = { renderer, thick, sheet2, target, span: flatU.uSpan.value }
  }
  const joinedMaterial = material, laid = new MeshBasicMaterial(joinedMaterial)
  laid.copy(joinedMaterial)
  laid.customProgramCacheKey = () => 'smoke-volume-flat'
  laid.onBeforeCompile = (q, renderer): void => {
    joinedMaterial.onBeforeCompile(q, renderer); Object.assign(q.uniforms, flatU)
    let f = q.fragmentShader
    const cut = (from: string, to: string, by: string): void => { const i = f.indexOf(from), j = f.indexOf(to, i); if (i < 0 || j < 0) throw new Error('cut ' + from); f = f.slice(0, i) + by + f.slice(j) }
    if (!f.includes(JAR_HEAD)) throw new Error('head')
    f = f.replace(JAR_HEAD, `uniform vec3 uJarFlow; uniform highp sampler2D uS0; uniform highp sampler2D uS1;`)
    cut('float jarIn = 0.0', 'for (int step', `float jarGlow = 0.0;
        vec4 leaf; { float thickness = texelFetch(uS0, spot, 0).x; vec4 raw = texelFetch(uS1, spot, 0); leaf = vec4(1.0 - exp(-thickness), raw.yz / max(raw.x, 1e-6), 100.0 * raw.w / max(raw.x, 1e-6)); } bool due = leaf.x > 0.004;
        `)
    cut('vec4 jar = vec4(0.0);', 'if (hop > 1e8) break;', `vec4 page = vec4(0.0);
          if (due) { if (leaf.w <= t + 1e-3) { page = leaf; due = false; hop = min(hop, 1e-3); } else hop = min(hop, leaf.w - t); }
          `)
    cut('float jarShare = 0.0;', 'if (weight > 0.0) {', `float jarShare = 0.0;
          if (page.x > 0.0) {
            float a = min(page.x, 0.999);
            color += a * uTint[${FIRE}] * ${(1 + CLOUD.shade).toFixed(3)} * mix(1.0, 0.4 + 2.4 * page.y, uContrast) * (uSunColor * page.y + mix(uSky, vec3(dot(uSky, vec3(0.2126, 0.7152, 0.0722))), 0.25) * vec3(${SOOT_SKY.join(', ')}) * page.z);
            jarShare = a * (0.25 + 0.75 * page.z);
            if (left * a > most_hid) { most_hid = left * a; main_one = -2; }
            weight += a; through *= 1.0 - a;
          }
          `)
    q.fragmentShader = f
  }
  const screen = new Mesh(new PlaneGeometry(2, 2), material)
  screen.frustumCulled = false
  const slots = Array.from({ length: CAPACITY }, () => ({
    at: new Vector3(), going: new Vector3(), kind: DIRT, size: 0, tall: 1, yaw: 0, seed: 0, pace: 1, age: Infinity, far: 0, puff: -1, flame: false, cloud: 0, root: 0, crowded: 0, jar: -1, next: -1, fresh: false, dive: 0, shade: 0, was: new Float64Array(5), drawn: -1,
  }))
  /** 燒著的火點與煙囪。`burn` 秒後熄掉，煙從底部往上收。`flow` 是煙沿著柱子已經走了幾秒，走得比 `age` 忽快忽慢，斜的走得快 */
  const columns = Array.from({ length: COLUMNS }, () => ({ at: new Vector3(), kind: COLUMN, size: 0, yaw: 0, seed: 0, age: Infinity, flow: 0, pace: 1, burn: 0, wait: 0, puffs: 0, due: 0, hurry: 1, far: 0, leanX: 0, leanZ: 0 }))
  const order = slots.slice(), standing = columns.slice(), corner = new Vector3()
  let flares = 0, flakAlive = 0
  const WIDE = 2 * wideTop, /** 沿著柱子的軸，柱子有幾個資料那麼長 */
    /** 斜著走的路是直著走的幾倍 */
    slope = (c: { leanX: number, leanZ: number }): number => Math.hypot(1, c.leanX, c.leanZ),
    /** 黑煙柱斜了就用更多團煙補滿變長的路，一團還是一樣大 */
    longer = (c: Standing): number => c.kind === COLUMN ? slope(c) : 1,
    spans = (c: Standing): number => c.kind === COLUMN ? Math.max(1, TALLER * c.size ** (TALL_POWER - 1)) * longer(c) : 1,
    tallOf = (c: Standing): number => plume.height! * c.size * spans(c),
    broadOf = (c: Standing): number => c.size * WIDE * slim(c.kind) * (1 + WIDEN * (spans(c) - 1)), slim = (kind: number): number => kind === COLUMN ? SLIM * SPREAD : 1
  let next = 0
  /** 煙柱的一朵現在多寬 */
  const broad = (s: { size: number, age: number }): number => s.size * (1 + CLOUD.swell * (1 - Math.exp(-s.age / CLOUD.slow))) + CLOUD.grow * COLUMN_RISE * climbed(s.age)
  /** 煙柱翻滾的快慢，0 是不翻 */
  const tumble = { value: 1 }

  /** 所有的盒子加起來蓋滿幾個畫面；`notch` 是小圖縮了幾級 */
  let piled = 0, notch = 0
  /** 畫到第幾張 */
  let drawing = 0
  /** 剛才 `cover` 算的那一團在畫面上的範圍 */
  const shown4 = new Float32Array(4)
  const rect = uniforms.uRect.value, nearest = (a: { far: number }, b: { far: number }): number => a.far - b.far || 0

  /** 盒子的八個角收進畫面範圍。整個在畫面外就回 false，那一團不必算 */
  function cover(camera: Camera, x: number, y: number, z: number, d: number, h: number, dx = 0, dz = 0, lip = 0): boolean {
    let x0 = 1, y0 = 1, x1 = -1, y1 = -1, behind = 0
    for (let k = 0; k < 8; k++) {
      const top = k & 2 ? 1 : 0
      // 盒子會轉，水平方向用外接圓。`lip` 是斜著的底面與頂面往上下多出來的
      corner.set(x + (k & 1 ? 0.71 : -0.71) * d + top * dx * h, y + top * h + (top * 2 - 1) * lip, z + (k & 4 ? 0.71 : -0.71) * d + top * dz * h)
        .applyMatrix4(camera.matrixWorldInverse)
      if (corner.z > -0.5) { behind++; continue }
      corner.applyMatrix4(camera.projectionMatrix)
      x0 = Math.min(x0, corner.x); y0 = Math.min(y0, corner.y); x1 = Math.max(x1, corner.x); y1 = Math.max(y1, corner.y)
    }
    if (behind === 8) return false
    // 跨過鏡頭平面的角投影不出來，當成蓋滿
    if (behind > 0) { x0 = y0 = -1; x1 = y1 = 1 }
    x0 = Math.max(x0, -1); y0 = Math.max(y0, -1); x1 = Math.min(x1, 1); y1 = Math.min(y1, 1)
    if (x0 >= x1 || y0 >= y1) return false
    rect.set(Math.min(rect.x, x0), Math.min(rect.y, y0), Math.max(rect.z, x1), Math.max(rect.w, y1))
    piled += (x1 - x0) * (y1 - y0) / 4
    shown4[0] = x0; shown4[1] = y0; shown4[2] = x1; shown4[3] = y1
    return true
  }

  /** 附近的爆炸閃光照在這一團上，寫進第 `n` 團 */
  function glow(n: number, x: number, y: number, z: number): void {
    const o = n * TEXELS * 4 + 12
    data[o] = data[o + 1] = data[o + 2] = 0
    for (let l = 0; l < BLAST_LIGHT_COUNT; l++) {
      const range = Math.max(blast.uBlastLightRadius.value[l]!, 1), p = blast.uBlastLightPos.value[l]!, c = blast.uBlastLightColor.value[l]!
      const gap = ((x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2) / (range * range)
      if (gap >= 1) continue
      const k = (1 - gap) ** BLAST_SMOKE_FALLOFF
      data[o]! += c.x * k; data[o + 1]! += c.y * k; data[o + 2]! += c.z * k
    }
  }

  /** 煙柱在這個高度（0…1）的寬度是盒子的幾倍，與著色器的 `widthAt` 同一條；底下寬不過上面 */
  function broadAt(kind: number, y: number, tall: number): number {
    const v = y * tall, thin = plume.base! / wideTop / (kind === COLUMN ? SPREAD : 1)
    if (kind === COLUMN) return (thin + (1 - thin) * Math.min(v, 1) ** 1.05 + WIDEN * Math.max(v - 1, 0)) / (1 + WIDEN * (tall - 1))
    return thin + plume.flare! / wideTop * y ** plume.power!
  }

  function writeColumn(camera: Camera, c: typeof columns[number], n: number): boolean {
    const d = broadOf(c), h = tallOf(c), climb = COLUMN_RISE / h, tall = spans(c), slant = slope(c), fast = longer(c), up = h / slant
    // 只框住現在有煙的那一截：剛起火的煙只有幾公尺高，照長滿的盒子算會佔滿畫面、白走一大段空的地方
    const top = Math.min(1, c.flow * climb + 0.05 / tall + 0.08), foot = Math.max(0, Math.max(0, c.age - c.burn) * fast * climb * 1.4 - 0.13 / tall - 0.08)
    if (foot >= top) return false
    const wide = Math.min(1, broadAt(c.kind, top, tall) + (c.kind === COLUMN ? 0 : 0.1) + Math.hypot(c.leanX, c.leanZ) * h / d * BOW / slant ** 2 * 0.5 * Math.min(1, 4 * top * (1 - Math.min(top, 0.5))))
    if (!cover(camera, c.at.x + c.leanX * foot * up, c.at.y + foot * up, c.at.z + c.leanZ * foot * up, d * wide, up * (top - foot), c.leanX, c.leanZ, d * wide * 0.5 * Math.sqrt(1 - 1 / slant ** 2))) return false
    const o = n * TEXELS * 4
    data[o] = c.at.x; data[o + 1] = c.at.y; data[o + 2] = c.at.z; data[o + 3] = d
    data[o + 4] = Math.cos(c.yaw); data[o + 5] = Math.sin(c.yaw); data[o + 6] = h / d; data[o + 7] = c.seed
    data[o + 8] = ((c.flow / plume.loop! + c.seed) % 1) * F; data[o + 9] = 0; data[o + 10] = 1; data[o + 11] = c.flow * COLUMN_RISE / d
    data[o + 15] = c.kind
    data[o + 16] = c.flow * climb + 0.05 / tall; data[o + 17] = Math.max(0, c.age - c.burn) * fast * climb * 1.4 - 0.13 / tall
    data[o + 18] = c.kind === STEAM ? 0 : Math.min(1, c.age * 2) * Math.max(0, Math.min(1, 1 + (c.burn - c.age) / 3)); data[o + 19] = tall
    data[o + 20] = c.leanX; data[o + 21] = c.leanZ; data[o + 22] = wide * 0.5; data[o + 23] = 0
    data[o + 28] = c.at.x; data[o + 29] = c.at.y; data[o + 30] = c.at.z; data[o + 31] = 1e6
    data[o + 32] = c.at.x; data[o + 33] = c.at.y; data[o + 34] = c.at.z; data[o + 35] = d; data[o + 27] = 0
    glow(n, c.at.x, c.at.y + h * 0.1, c.at.z)
    return true
  }

  /** 煙真正佔的範圍寫進第 `n` 團：前後兩格時間的聯集，換算到現在這個大小的盒子，再留一圈給雜訊推歪的份 */
  function tighten(n: number, kind: number, i: number, j: number, reach: number, centre: number): void {
    const o = n * TEXELS * 4 + 20, wide = metas[kind]!.radius, high = metas[kind]!.centre
    data[o] = data[o + 1] = data[o + 2] = 1; data[o + 3] = data[o + 4] = data[o + 5] = -1
    for (let f = i; f <= j; f++) {
      const grow = reach / wide[f]!, b = (kind * F + f) * BOUND
      for (let k = 0; k < 3; k++) {
        const lift = k === 1 && high !== undefined ? 0.5 - 0.5 * grow + 0.5 * (centre - high[f]!) / wide[f]! : 0
        data[o + k] = Math.min(data[o + k]!, (source.bounds[b + k]! - lift) / grow - LOOSE)
        data[o + 3 + k] = Math.max(data[o + 3 + k]!, (source.bounds[b + 3 + k]! - lift) / grow + LOOSE)
      }
    }
    // 兩格時間的球心不同，各自到聯集的中心再加上自己的半徑
    data[o + 6] = 0
    for (let f = i; f <= j; f++) {
      const grow = reach / wide[f]!, b = (kind * F + f) * BOUND
      let gap = 0
      for (let k = 0; k < 3; k++) {
        const lift = k === 1 && high !== undefined ? 0.5 - 0.5 * grow + 0.5 * (centre - high[f]!) / wide[f]! : 0
        gap += (((source.bounds[b + k]! + source.bounds[b + 3 + k]!) / 2 - lift) / grow - (data[o + k]! + data[o + 3 + k]!) / 2) ** 2
      }
      data[o + 6] = Math.max(data[o + 6]!, source.bounds[b + 6]! / grow + Math.sqrt(gap) + LOOSE)
    }
  }

  /** `poured` 是要倒進格子的那一份：畫面外的也要，也不必淡出 */
  function writeSlot(camera: Camera, s: typeof slots[number], n: number, poured = false): boolean {
    const look = kinds[s.kind]!, wide = metas[s.kind]!.radius, high = metas[s.kind]!.centre
    const puff = PUFFS[s.puff], fade = s.flame ? FLAME : s.cloud > 0 ? { thin: s.cloud * CLOUD.thin, life: s.cloud } : puff, begin = fade?.thin ?? THIN_FROM[s.kind]!, late = Math.max(s.crowded / CROWD.fade, (s.age - begin) / ((fade?.life ?? LIFE[s.kind]!) - begin))
    const frame = s.cloud > 0 ? (F - 1) * (CLOUD.from + (CLOUD.to - CLOUD.from) * (s.age / s.cloud) ** 0.7) : puff ? puff.from + (PUFF_FRAMES - 1.01) * Math.min(1, s.age / puff.play) ** (1 / puff.curve) : (F - 1) * Math.min(1, s.age * s.pace / PLAY) ** (1 / CURVE)
    const i = Math.floor(frame), j = Math.min(F - 1, i + 1), reach = wide[i]! + (wide[j]! - wide[i]!) * (frame - i)
    // 火源的火球從頭到尾照一條曲線邊升邊脹；照資料的大小走會先停一下、再脹第二次
    const u = s.flame ? Math.max(0, (s.age - FLAME.from) / (FLAME.life - FLAME.from)) : 0
    const d = s.cloud > 0 ? broad(s) : s.flame ? s.size * (0.35 + 0.55 * u ** 0.6) : s.size * reach * (1 + (look.spread - 1) * late)
    // 火球的盒子以重心為中心，土柱的盒子底面貼地
    const off = high === undefined || s.flame || s.cloud > 0 ? 0 : (high[i]! + (high[j]! - high[i]!) * (frame - i)) * s.size * 0.5
    // 小團朝任意方向：重心沿它自己的軸往前
    const out = puff ? Math.sin(s.dive) * off : 0, x = s.at.x + Math.sin(s.yaw) * out, z = s.at.z + Math.cos(s.yaw) * out
    const y = high === undefined ? s.at.y : s.at.y + (puff ? Math.cos(s.dive) : 1) * off - d * 0.5
    tighten(n, s.kind, i, j, reach, high === undefined ? 0 : high[i]! + (high[j]! - high[i]!) * (frame - i))
    // 盒子會轉，水平方向取離軸最遠的角
    const t = n * TEXELS * 4 + 20, round = Math.hypot(Math.max(-data[t]!, data[t + 3]!), Math.max(-data[t + 2]!, data[t + 5]!)) / 0.71
    // 翻滾的煙：真正有煙的那顆球，球心跟著翻
    const cx = (data[t]! + data[t + 3]!) / 2, cy = (data[t + 1]! + data[t + 4]!) / 2, cz = (data[t + 2]! + data[t + 5]!) / 2
    const tilt = Math.cos(s.dive), lean = Math.sin(s.dive), up = tilt * (cy - 0.5) - lean * cz, fore = lean * (cy - 0.5) + tilt * cz, ball = data[t + 6]! * d
    const co = Math.cos(s.yaw), si = Math.sin(s.yaw), bx = x + (co * cx + si * fore) * d, by = y + (0.5 + up) * d, bz = z + (co * fore - si * cx) * d
    if (!(puff ? cover(camera, x, y - d * 0.37, z, d * 1.22, d * 1.74) : s.cloud > 0 ? cover(camera, bx, by - ball, bz, ball * 1.42, ball * 2) || poured : cover(camera, s.at.x, y + data[t + 1]! * d * s.tall, s.at.z, d * Math.min(1, round), d * s.tall * (data[t + 4]! - data[t + 1]!)))) return false
    const o = n * TEXELS * 4
    data[o] = x; data[o + 1] = y; data[o + 2] = z; data[o + 3] = d
    data[o + 4] = co; data[o + 5] = si; data[o + 6] = s.tall; data[o + 7] = s.seed
    data[o + 8] = frame; data[o + 9] = late * 0.8
    data[o + 10] = Math.min(1, s.cloud > 0 ? s.age / 0.5 : s.flame ? (s.age - FLAME.from) / 0.12 : s.age / 0.03) * (1 - late * late) * (poured || s.cloud === 0 ? 1 : jar.alone(s)); data[o + 11] = s.age
    data[o + 15] = s.kind
    data[o + 16] = tilt; data[o + 17] = lean
    data[o + 18] = s.puff === 1 ? 2.1 * Math.max(0, Math.min(1, (0.3 - s.age) / 0.12)) : s.puff === 0 ? 3.6 * Math.max(0, Math.min(1, (0.5 - s.age) / 0.2)) : s.cloud > 0 ? 1.2 * Math.max(0, 1 - s.age / 2.2) : s.flame ? FLAME_HEAT : 1
    data[o + 19] = s.shade
    // 球心從盒子裡的位置轉回世界；朝任意方向的小團改用盒子中心，半徑多算偏心的那一段
    data[o + 28] = puff ? x : bx
    data[o + 29] = y + (puff ? 0.5 : 0.5 + up) * d * s.tall
    data[o + 30] = puff ? z : bz
    data[o + 31] = (data[t + 6]! + (puff ? Math.hypot(cx, cy - 0.5, cz) : 0)) * d * Math.max(1, s.tall)
    // 上一幀的盒子在哪、多大：著色器靠它找到上一幀的同一處煙。上一幀沒畫的當成沒動
    const w = s.was
    if (s.drawn !== drawing - 1) { w[0] = x; w[1] = y; w[2] = z; w[3] = d; w[4] = s.dive }
    data[o + 32] = w[0]!; data[o + 33] = w[1]!; data[o + 34] = w[2]!; data[o + 35] = w[3]!; data[o + 27] = s.dive - w[4]!
    w[4] = s.dive; w[0] = x; w[1] = y; w[2] = z; w[3] = d; s.drawn = drawing
    glow(n, s.at.x, s.at.y, s.at.z)
    return true
  }

  /** 記下第 `n` 團佔了哪幾區。多留一點邊，隔欄取樣的視線會偏半個像素 */
  function place(n: number): void {
    const edge = 0.01, o = n * 4, on = (v: number, count: number): number => Math.max(0, Math.min(count - 1, Math.floor((v * 0.5 + 0.5) * count)))
    areas[o] = on(shown4[0]! - edge, TILES_X); areas[o + 1] = on(shown4[1]! - edge, TILES_Y)
    areas[o + 2] = on(shown4[2]! + edge, TILES_X); areas[o + 3] = on(shown4[3]! + edge, TILES_Y)
  }

  /** 把 `count` 團分到各區，區裡的先後照原本由近到遠。放不下就回 false */
  function deal(count: number): boolean {
    tiles.fill(0)
    const each = (visit: (tile: number, n: number) => void): void => {
      for (let n = 0; n < count; n++) for (let y = areas[n * 4 + 1]!; y <= areas[n * 4 + 3]!; y++) for (let x = areas[n * 4]!; x <= areas[n * 4 + 2]!; x++) visit((y * TILES_X + x) * 2, n)
    }
    each((t) => { tiles[t + 1]!++ })
    let from = 0
    for (let t = 0; t < tiles.length; t += 2) { const many = tiles[t + 1]!; tiles[t] = tiles[t + 1] = from; from += many }
    if (from > roll.length) return false
    each((t, n) => { roll[tiles[t + 1]!++] = n })
    return true
  }

  const canPour = (i: number): boolean => { const s = slots[i]!; return s.cloud > 0 && s.age !== Infinity && s.age > JAR.from }, broadOne = (i: number): number => broad(slots[i]!)
  /** 要倒進格子的煙朵在清單的第幾列起、共幾列 */
  let pourFrom = 0, pours = 0

  function write(camera: Camera): void {
    piled = 0; drawing++
    if (FLAT.on) jar.on.value = false
    jar.begin(slots, canPour, broadOne, eye)
    for (const s of slots) s.far = s.age === Infinity || s.age < 0 ? Infinity : s.at.distanceTo(eye) - s.size * 0.5
    for (const c of columns) c.far = c.age === Infinity ? Infinity : Math.hypot(c.at.x - eye.x, c.at.z - eye.z) - broadOf(c) * 0.5
    // 照視線最早可能碰到的距離排，遞補時才不會補得太晚
    order.sort(nearest)
    standing.sort(nearest)
    let n = 0, a = 0, b = 0
    rect.set(1, 1, -1, -1)
    for (;;) {
      const s = order[a], c = standing[b], sf = s?.far ?? Infinity, cf = c?.far ?? Infinity
      if (sf === Infinity && cf === Infinity) break
      if (sf < cf && (jar.holds(s!) || FLAT.on && s!.cloud > 0 && s!.age > FLAT.from)) { a++; continue }
      if (cf <= sf) { b++; if ((c!.kind !== COLUMN || !clouds.value) && writeColumn(camera, c!, n)) place(n++) } else { a++; if (writeSlot(camera, s!, n)) place(n++) }
    }
    // 負的是名單放不下，每一區都問全部
    uniforms.uCount.value = n
    if (n > 0 && !deal(n)) { for (let t = 0; t < tiles.length; t += 2) { tiles[t] = 0; tiles[t + 1] = n } uniforms.uCount.value = -n }
    const own = piled
    pourFrom = n; pours = 0
    // 已經在格子裡的只拿來框出畫面上的範圍；同一朵可能同時在現在這個、也要倒進下一個
    for (const s of slots) {
      if (s.age === Infinity || s.cloud === 0) continue
      if (FLAT.on) { if (s.age > FLAT.from && writeSlot(camera, s, n)) { n++; pours++ } continue }
      const takes = jar.takes(s)
      if (!takes && !jar.shows(s)) continue
      if (writeSlot(camera, s, n, true) && takes) { n++; pours++ }
    }
    piled = own + (jar.live || FLAT.on ? Math.min(piled - own, Math.max(0, (rect.z - rect.x) * (rect.w - rect.y)) / 4) * (FLAT.on ? FLAT.load : JAR.load) : 0)
    FLAT.count = FLAT.on ? pours : 0; FLAT.own = own; FLAT.single = pourFrom
    list.needsUpdate = n > 0
    tileMap.needsUpdate = rollMap.needsUpdate = pourFrom > 0 || jar.live || pours > 0
  }
  function emit(
    kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, delay: number, seed: number,
  ): void {
    const s = slots[next]!
    s.drawn = -1; s.dive = 0; s.puff = -1; s.flame = false; s.cloud = 0; s.crowded = 0; s.jar = s.next = -1; s.fresh = false; s.shade = 0; s.kind = kind; s.at.set(x, y, z); s.going.set(vx, vy, vz)
    s.size = size; s.tall = kind === FIRE || kind === PUFF ? 1 : 0.85 + hash01(seed * 5 + 6) * 0.35; s.yaw = hash01(seed * 5 + 1) * Math.PI * 2
    s.seed = hash01(seed * 5 + 2) * 7; 
    // 各團燒的快慢不同，不會整片一起熄
    s.pace = kind === FIRE ? 0.75 + hash01(seed * 5 + 4) * 0.6 : 0.9 + hash01(seed * 5 + 4) * 0.25; s.age = -delay
    // 下一個用已經散掉的那一格；照順序硬蓋的話，一輪砲口煙就會把還在燒的煙柱上半截蓋掉。全滿才蓋最舊的
    const from = next
    do next = (next + 1) % CAPACITY; while (slots[next]!.age !== Infinity && next !== from)
    if (next === from) next = (from + 1) % CAPACITY
  }
  // 煙先單獨畫到一張小圖：第一張存顏色，第二張存離鏡頭多遠。貼回主畫面時用全解析度比前後
  const target = new WebGLRenderTarget(1, 1, { count: 3, type: HalfFloatType, depthBuffer: false })
  for (const t of target.textures) { t.minFilter = t.magFilter = LinearFilter; t.generateMipmaps = false }
  // 每一幀只算一部分的格，其餘從上一幀的整張 `olds` 找同一處煙（算到的也混一份進來，壓住閃爍）：每 2×2 格輪流算一格，
  // 四幀算滿，用四分之一的成本拼出整張。
  // 同一處煙的位置照鏡頭與煙自己的移動換算（`uMove`，煙往上飄、越飄越大；只看這條視線上擋掉最多的那一團），再壓進四周剛算好的四格的範圍裡：轉頭或煙在翻滾時才不會拖出殘影。
  // 每一幀都重取一次上一幀，用普通的內插會越取越糊，所以濃的地方顏色用銳一點的內插（`kept`）
  const olds = [0, 1].map(() => {
    const old = new WebGLRenderTarget(1, 1, { count: 2, type: HalfFloatType, depthBuffer: false })
    for (const t of old.textures) { t.minFilter = t.magFilter = LinearFilter; t.generateMipmaps = false }
    return old
  })
  let turnOf = 0, quarter = 0, seenBefore = false
  /** 黑煙柱用一朵一朵的雲疊，關掉就用整根的資料 */
  const clouds = { value: true }
  const wasEye = new Vector3(), wasBack = new Matrix4()
  // 只拼、只貼有煙的那一塊；多留一點邊，平均四格才不會在邊界少掉半格
  const pasteVertex = 'uniform vec4 uRect; varying vec2 vUv; void main() { vec2 at = clamp(mix(uRect.xy - 0.02, uRect.zw + 0.02, uv), -1.0, 1.0); vUv = at * 0.5 + 0.5; gl_Position = vec4(at, 0.0, 1.0); }'
  const joined = new ShaderMaterial({
    glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending,
    uniforms: { uColor: { value: target.textures[0] }, uFar: { value: target.textures[1] }, uMove: { value: target.textures[2] }, uCorner: uniforms.uCorner, uOldColor: { value: null }, uOldFar: { value: null },
      uSize: { value: new Vector2() }, uTan: { value: new Vector2() }, uTurn: { value: new Matrix3() }, uBack: { value: new Matrix4() }, uMoved: { value: new Vector3() }, uUse: { value: 0 }, uRect: uniforms.uRect },
    vertexShader: pasteVertex,
    fragmentShader: `
      uniform highp sampler2D uColor; uniform highp sampler2D uFar; uniform highp sampler2D uMove; uniform vec2 uCorner; uniform highp sampler2D uOldColor; uniform highp sampler2D uOldFar;
      uniform vec2 uSize; uniform vec2 uTan; uniform mat3 uTurn; uniform mat4 uBack; uniform vec3 uMoved; uniform float uUse;
      #define NEWER ${NEWER.toFixed(2)}
      #define DRIFT ${DRIFT.toFixed(2)}
      layout(location = 0) out highp vec4 oColor; layout(location = 1) out highp vec4 oFar;
      vec4 kept(vec2 uv) {
        vec2 size = vec2(textureSize(uOldColor, 0)), at = uv * size, mid = floor(at - 0.5) + 0.5, k = at - mid;
        vec2 w0 = k * (-0.5 + k * (1.0 - 0.5 * k)), w3 = k * k * (-0.5 + 0.5 * k), w1 = 1.0 + k * k * (-2.5 + 1.5 * k), w2 = 1.0 - w0 - w1 - w3, w = w1 + w2;
        vec2 a = (mid - 1.0) / size, b = (mid + w2 / w) / size, c = (mid + 2.0) / size;
        vec4 sum = textureLod(uOldColor, b, 0.0) * w.x * w.y + textureLod(uOldColor, vec2(b.x, a.y), 0.0) * w.x * w0.y + textureLod(uOldColor, vec2(b.x, c.y), 0.0) * w.x * w3.y
          + textureLod(uOldColor, vec2(a.x, b.y), 0.0) * w0.x * w.y + textureLod(uOldColor, vec2(c.x, b.y), 0.0) * w3.x * w.y;
        return sum / (w.x * w.y + w.x * (w0.y + w3.y) + w.y * (w0.x + w3.x));
      }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy), most = textureSize(uColor, 0) - 1, self = p >> 1, o = p - ivec2(uCorner), base = o >> 1, odd = o & 1;
        ivec2 at[4] = ivec2[4](self + ivec2(-1, 0), self + ivec2(1, 0), self + ivec2(0, -1), self + ivec2(0, 1));
        vec4 share = vec4(0.25);
        bool fresh = odd == ivec2(0);
        if (!fresh) {
          at = ivec2[4](base, base + ivec2(1, 0), base + ivec2(0, 1), base + ivec2(1));
          vec2 k = 0.5 * vec2(odd);
          share = vec4((1.0 - k.x) * (1.0 - k.y), k.x * (1.0 - k.y), (1.0 - k.x) * k.y, k.x * k.y);
        }
        vec4 c = vec4(0.0), f = vec4(0.0), cLow = vec4(1e4), cHigh = vec4(-1e4), fLow = vec4(1e6), fHigh = vec4(-1e6);
        vec3 moved = vec3(0.0);
        float near = 1e6, far = 0.0;
        for (int k = 0; k < 4; k++) {
          ivec2 q = clamp(at[k], ivec2(0), most);
          vec4 tone = texelFetch(uColor, q, 0), depth = texelFetch(uFar, q, 0);
          c += share[k] * tone; f += share[k] * depth;
          if (!fresh) moved += share[k] * texelFetch(uMove, q, 0).xyz;
          cLow = min(cLow, tone); cHigh = max(cHigh, tone); fLow = min(fLow, depth); fHigh = max(fHigh, depth);
          if (depth.w > 0.002) { near = min(near, depth.x / depth.w); far = max(far, depth.x / depth.w); }
        }
        if (fresh) {
          c = texelFetch(uColor, self, 0); f = texelFetch(uFar, self, 0); moved = texelFetch(uMove, self, 0).xyz;
          cLow = min(cLow, c); cHigh = max(cHigh, c); fLow = min(fLow, f); fHigh = max(fHigh, f);
          if (f.w > 0.002) { near = min(near, f.x / f.w); far = max(far, f.x / f.w); }
        }
        oColor = c; oFar = f;
        if (uUse < 0.5 || f.w < 0.002) return;
        vec3 ray = uTurn * vec3((gl_FragCoord.xy / uSize * 2.0 - 1.0) * uTan, -1.0);
        vec4 was = uBack * vec4(ray * (f.x / f.w) + moved / f.w + uMoved, 1.0);
        vec2 uv = was.xy / was.w * 0.5 + 0.5;
        if (was.w <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return;
        vec4 old = textureLod(uOldFar, uv, 0.0), cRoom = 0.25 * (cHigh - cLow) + vec4(DRIFT * c.rgb, 0.0), fRoom = 0.25 * (fHigh - fLow);
        oColor = clamp(c.a > 0.5 ? kept(uv) : textureLod(uOldColor, uv, 0.0), max(cLow - cRoom, 0.0), cHigh + cRoom);
        // 距離乘過濃度，要除回來限制：兩個各自限制會湊出錯的距離，小火會被算到地面底下
        oFar = clamp(old, max(fLow - fRoom, 0.0), fHigh + fRoom);
        oFar.x = clamp(old.x / max(old.w, 1e-4), near, far) * oFar.w;
        if (fresh) { oColor = mix(oColor, c, NEWER); oFar = mix(oFar, f, NEWER); }
      }`,
  })
  const joining = new Scene(), joinSheet = new Mesh(new PlaneGeometry(2, 2), joined)
  joinSheet.frustumCulled = false
  joining.add(joinSheet)
  const alone = new Scene()
  alone.add(screen)
  const pasteHead = `
      uniform sampler2D uColor; uniform sampler2D uFar; uniform float uBlur; uniform float uCrease; uniform float uSoft; uniform float uFog; uniform float uGlowFire; uniform mat4 projectionMatrix; varying vec2 vUv;
      void main() {
        vec2 px = uSoft / vec2(textureSize(uColor, 0));
        vec4 c = vec4(0.0), f = vec4(0.0);
        for (int i = 0; i < 4; i++) {
          vec2 at = vUv + px * vec2(i < 2 ? -1.0 : 1.0, (i & 1) == 0 ? -1.0 : 1.0);
          c += 0.25 * texture2D(uColor, at);
          f += 0.25 * texture2D(uFar, at);
        }`
  const pasteDepth = `
        float away = max(f.x / max(f.w, 1e-4), 0.05), z = -away, heat = f.y;
        gl_FragDepth = clamp(0.5 - 0.5 * (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / z, 0.0, 1.0);`
  const pasted = new ShaderMaterial({
    uniforms: { uColor: { value: target.textures[0] }, uFar: { value: target.textures[1] },
      /** 取四點平均的間距（小圖的像素）。取樣起點每 2×2 像素輪一次，0.5 剛好把那四種平均掉，換別的值會出現網點 */
      uSoft: { value: 0.5 },
      /** 薄的邊緣再往外平均多遠（小圖的像素），0 是不做。薄處一條光線只踩到一兩點，不抹平會是一粒一粒的；火不抹；濃的裡面只抹起伏很小的紋路（`uCrease`），煙團的交界留著；遠處只抹七成，全抹的話小小的煙團與破洞會糊成一片 */
      uBlur: { value: 2.5 },
      /** 濃的裡面，明暗差幾成以內當成取樣留下的細紋抹掉，差更多的是煙團的凹凸 */
      uCrease: { value: 0.25 },
      uFog: { value: 0 }, uGlowFire: uniforms.uGlowFire, uRect: uniforms.uRect },
    transparent: true, premultipliedAlpha: true, depthWrite: false,
    vertexShader: pasteVertex,
    fragmentShader: `${pasteHead}
        if (uBlur > 0.0 && c.a > 0.004 && f.y < 0.06) {
          vec2 wide = uBlur * mix(1.0, 0.7, smoothstep(60.0, 250.0, f.x / max(f.w, 1e-4))) / vec2(textureSize(uColor, 0));
          vec4 around = c * 2.0;
          float solid = smoothstep(0.85, 0.98, c.a), tone = length(c.rgb) + 0.01, sum = 2.0;
          for (int i = 0; i < 8; i++) {
            float turn = float(i) * 0.7854 + 0.39;
            vec4 there = texture2D(uColor, vUv + wide * vec2(cos(turn), sin(turn)) * ((i & 1) == 0 ? 1.0 : 0.55));
            float gap = length(there.rgb - c.rgb) / (tone * uCrease), like = mix(1.0, exp(-gap * gap), solid);
            around += there * like;
            sum += like;
          }
          c = mix(c, around / sum, 1.0 - smoothstep(0.01, 0.06, f.y));
        }
        if (max(c.a, f.y) < 0.004) discard;${pasteDepth}
        vec3 flame = vec3(smoothstep(-0.02, 0.42, heat), smoothstep(0.05, 0.75, heat) * 0.84, smoothstep(0.45, 1.1, heat) * 0.55) * smoothstep(0.004, 0.02, heat);
        flame *= 1.0 - (1.0 - exp(-uFog * uFog * away * away)) * ${FIRE_FOG.toFixed(2)};
        flame *= 1.0 + (uGlowFire - 1.0) * smoothstep(0.30, 1.0, heat) * f.z / max(f.y, 1e-4);
        gl_FragColor = vec4(c.rgb * (1.0 - smoothstep(0.03, 0.25, heat)) + flame, max(c.a, smoothstep(0.02, 0.30, heat)));
      }`,
  })
  // 濃的地方補寫深度：之後才畫的半透明東西（曳光、航跡、螺旋槳）在煙後面的會被擋住，在前面的照畫。
  // 薄的地方不寫，不然後面的東西會被切出一圈硬邊
  const solidPart = new ShaderMaterial({
    uniforms: pasted.uniforms, transparent: true, colorWrite: false, vertexShader: pasteVertex,
    fragmentShader: `${pasteHead}
        if (max(c.a, f.y) < 0.85) discard;${pasteDepth}
        gl_FragColor = vec4(0.0);
      }`,
  })
  const object = new Group(), sheet = new PlaneGeometry(2, 2)
  object.name = 'smokeVolume'
  for (const [material, order] of [[pasted, PASTE_ORDER], [solidPart, PASTE_ORDER + 0.1]] as const) {
    const m = new Mesh(sheet, material)
    m.frustumCulled = false
    m.renderOrder = order
    object.add(m)
  }
  const full = new Vector2(), oldClear = new Color()
  /** 小圖的邊長是畫面的幾倍 */
  const scale = { value: LEVELS.medium.scale }, budget = { value: LEVELS.medium.budget }, coarsest = { value: LEVELS.medium.coarsest }
  /** 主畫面之前呼叫 */
  function prepare(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    camera.updateMatrixWorld()
    write(camera)
    object.visible = uniforms.uCount.value !== 0 || jar.live || pours > 0
    if (!object.visible) { seenBefore = false; return }
    renderer.getDrawingBufferSize(full)
    const want = Math.sqrt(budget.value / Math.max(1, piled * full.x * full.y)) / scale.value
    const ideal = Math.max(0, Math.log(Math.max(want, coarsest.value / scale.value)) / Math.log(NOTCH))
    // 差超過大半級才換，不會在邊界來回跳
    if (Math.abs(ideal - notch) > 0.7) notch = Math.round(ideal)
    full.multiplyScalar(scale.value * NOTCH ** notch).ceil()
    const e = camera.projectionMatrix.elements
    full.x += full.x % 2; full.y += full.y % 2
    target.setSize(full.x / 2, full.y / 2)
    // 先算對角的兩格，再算另外兩格：兩幀就把每一格的四周都補到
    uniforms.uCorner.value.set(quarter === 1 || quarter === 2 ? 1 : 0, quarter & 1)
    // 相鄰四個像素已經差四分之一步，所以挪的是四分之一步裡的黃金比例，填得最勻。四幀才輪到同一個像素，所以四幀換一次
    if (quarter === 0) uniforms.uShift.value = (uniforms.uShift.value + 0.1545) % 1
    uniforms.uAside.value.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(2 / (full.x * e[0]!))
    uniforms.uAbove.value.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(2 / (full.y * e[5]!))
    uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5]! * full.y)
    alone.fog = scene.fog
    pasted.uniforms.uFog!.value = (scene.fog as FogExp2 | null)?.density ?? 0
    const before = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), auto = renderer.autoClear
    renderer.getClearColor(oldClear)
    renderer.setClearColor(0x000000, 0)
    renderer.autoClear = true
    jar.pour(renderer, camera, slots, pourFrom, pours)
    if (FLAT.on && pours > 0) flatten(renderer, camera)
    screen.material = FLAT.on && pours > 0 ? laid : joinedMaterial
    renderer.setRenderTarget(target)
    renderer.render(alone, camera)
    const old = olds[turnOf]!, now = olds[1 - turnOf]!, u = joined.uniforms
    now.setSize(full.x, full.y)
    u.uOldColor!.value = old.textures[0]; u.uOldFar!.value = old.textures[1]; u.uUse!.value = seenBefore ? 1 : 0
    u.uSize!.value.copy(full); u.uTan!.value.set(1 / e[0]!, 1 / e[5]!); u.uTurn!.value.setFromMatrix4(camera.matrixWorld)
    u.uBack!.value.copy(wasBack); u.uMoved!.value.setFromMatrixPosition(camera.matrixWorld).sub(wasEye)
    renderer.setRenderTarget(now)
    renderer.render(joining, camera)
    // 位置另外減，這裡只留轉動：座標很大時相減才不會抖
    wasBack.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix)
    wasEye.setFromMatrixPosition(camera.matrixWorld)
    turnOf = 1 - turnOf; quarter = (quarter + 1) & 3
    seenBefore = true
    pasted.uniforms.uColor!.value = now.textures[0]; pasted.uniforms.uFar!.value = now.textures[1]
    renderer.autoClear = auto
    renderer.setClearColor(oldClear, alpha)
    renderer.setRenderTarget(before)
  }
  /** 換檔次。只動畫多細，已經在空中的煙照留 */
  function refine(level: keyof typeof LEVELS): void {
    const l = LEVELS[level]
    scale.value = l.scale; budget.value = l.budget; coarsest.value = l.coarsest
    uniforms.uStride.value = l.stride
    jar.refine(level === 'low', JAR.stride * l.stride / LEVELS.high.stride)
  }
  function flare(c: (typeof columns)[number]): void {
    const n = ++flares * 11, a = hash01(n) * Math.PI * 2, away = Math.sqrt(hash01(n + 1)) * 2.6 * c.size, wide = (22 + 9 * hash01(n + 2)) * c.size * FLAME.wide
    c.wait = FLAME.every * (0.6 + 0.8 * hash01(n + 3))
    const s = slots[next]!
    emit(FIRE, c.at.x + Math.cos(a) * away, c.at.y + wide * 0.05, c.at.z + Math.sin(a) * away, 0, (2 + hash01(n + 4)) * c.size, 0, wide, -FLAME.from, n)
    s.going.x = Math.cos(a) * away; s.going.z = Math.sin(a) * away
    s.flame = true; s.root = columns.indexOf(c); s.pace = 0.72 + 0.2 * hash01(n + 5)
  }
  const near = new Int16Array(CAPACITY), spread = new Float64Array(CAPACITY)
  let sinceThin = 0
  /** 挑出跟別的火源的煙疊在一起的，每朵出生時的亂數決定誰散。比大小的話，船尾的煙出生得晚、永遠比較小，會固定那幾柱消失 */
  function thinOut(): void {
    let n = 0
    for (let i = 0; i < CAPACITY; i++) {
      const s = slots[i]!
      if (s.cloud > 0 && s.age !== Infinity && s.crowded === 0) { near[n] = i; spread[n++] = broad(s) }
    }
    for (let i = 0; i < n; i++) {
      const a = slots[near[i]!]!
      for (let j = i + 1; j < n && a.crowded === 0; j++) {
        const b = slots[near[j]!]!
        if (a.root === b.root || b.crowded > 0) continue
        const reach = CROWD.near * Math.max(spread[i]!, spread[j]!)
        if (a.at.distanceToSquared(b.at) > reach * reach) continue
        const gone = a.seed < b.seed ? a : b
        gone.crowded = 1e-3
      }
    }
  }
  /** 火源吐一朵黑煙，已經飄了 `age` 秒 */
  function puffUp(c: (typeof columns)[number], age: number): void {
    const n = (c.seed * 997 + ++c.puffs) * 13, life = tallOf(c) / COLUMN_RISE / Math.sqrt(c.hurry) * CLOUD.lives[c.puffs % CLOUD.lives.length]!
    if (age >= life) return
    const s = slots[next]!, wide = CLOUD.wide * c.size, a = hash01(n) * Math.PI * 2, away = wide * 0.22 * hash01(n + 1), rise = COLUMN_RISE * (0.92 + 0.16 * hash01(n + 2))
    const side = 0.7 * (2 * hash01(n + 3) - 1), across = 0.7 * (2 * hash01(n + 4) - 1)
    emit(FIRE, c.at.x + Math.cos(a) * away + (SMOKE_WIND.x + side) * age, c.at.y + wide * 0.3 + rise * climbed(age), c.at.z + Math.sin(a) * away + (SMOKE_WIND.z + across) * age, side, rise, across, wide * (0.85 + 0.3 * hash01(n + 5)), -age, n)
    s.cloud = life; s.shade = CLOUD.shade; s.root = columns.indexOf(c)
    // 背對煙柱的軸往前翻，一出現就轉到隨便一面，每一朵才不會長得一樣
    s.yaw = Math.PI / 2 - a; s.dive = hash01(n + 6) * Math.PI * 2; s.pace = 0.7 + 0.6 * hash01(n + 7)
  }
  /** 點一根煙柱，回傳編號；都用完了回 −1 */
  function light(kind: number, x: number, y: number, z: number, size: number, burn: number, seed: number, age = 0): number {
    const i = columns.findIndex((c) => c.age === Infinity), c = columns[i]
    if (c === undefined) return -1
    c.kind = kind; c.at.set(x, y, z); c.size = size; c.burn = age + burn; c.age = age; c.wait = 0
    c.leanX = SMOKE_WIND.x / COLUMN_RISE; c.leanZ = SMOKE_WIND.z / COLUMN_RISE; c.hurry = Math.hypot(1, c.leanX, c.leanZ)
    c.yaw = hash01(seed * 5 + 1) * Math.PI * 2; c.seed = hash01(seed * 5 + 2); c.pace = 1 + UNEVEN * (2 * hash01(seed * 5 + 3) - 1)
    c.flow = age * longer(c); c.puffs = 0; c.due = 0
    if (kind === COLUMN && clouds.value) for (let t = Math.min(age, tallOf(c) / COLUMN_RISE); t > 0; t -= CLOUD.every / c.hurry) puffUp(c, t)
    return i
  }
  return {
    object, prepare, refine, scale, budget, clouds, tumble, uniforms, /** 一群火的煙先倒進立體格子；關掉就每朵各自算 */ jar, columns: COLUMNS,
    /** 還沒散掉的高砲雲有幾朵 */
    get flakAlive() { return flakAlive },
    get load() { return piled }, get rows() { return target.height * 2 },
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
    /** 火球：一團大的，加最多四團往外甩的小的。`onto` 是炸在表面上，只往上甩 */
    fire(x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, seed: number, onto = false): void {
      if (onto) y += radius * 0.3
      emit(FIRE, x, y, z, vx, vy, vz, radius * 2, 0, seed * 17)
      let airborne = 0
      for (const s of slots) if (s.kind === FIRE && !s.flame && s.cloud === 0 && s.age !== Infinity) airborne++
      const lobes = airborne <= FEWER ? LOBES : airborne <= FEWEST ? 2 : 1
      for (let k = 0; k < lobes; k++) {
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
    /** 一處火，燒 `burn` 秒。`size` 1 = 煙柱約 270 m 高（頂端的一截已經散光） */
    burn(x: number, y: number, z: number, size: number, burn: number, seed: number, age = 0): number { return light(COLUMN, x, y, z, size, burn, seed, age) },
    /** 火源移到這裡，(vx, vz) 是它的速度，m/s：煙往後拖 */
    carry(i: number, x: number, y: number, z: number, vx: number, vz: number): void {
      const c = columns[i]!
      c.at.set(x, y, z)
      const lx = (SMOKE_WIND.x - vx) / COLUMN_RISE, lz = (SMOKE_WIND.z - vz) / COLUMN_RISE, k = Math.min(1, MOST_LEAN / Math.max(Math.hypot(lx, lz), 1e-6))
      c.leanX = lx * k; c.leanZ = lz * k
      // 煙離開火源比直直往上快幾倍。每一朵的間隔照它縮短，煙才不會斷成一顆一顆
      c.hurry = Math.hypot(1, lx, lz)
    },
    /** 從現在起再燒 `seconds` 秒。0 = 熄火，煙從底部往上收 */
    feed(i: number, seconds: number): void { const c = columns[i]!; c.burn = c.age + seconds },
    resize(i: number, size: number): void { columns[i]!.size = size },
    /** 煙囪的白煙，一出現就是長成的 */
    steam(x: number, y: number, z: number, size: number, seed: number): number { return light(STEAM, x, y, z, size, 1e9, seed, 60) },
    step(dt: number): void {
      jar.carry(dt, SMOKE_WIND.x * dt, COLUMN_RISE * dt, SMOKE_WIND.z * dt)
      if ((sinceThin += dt) >= CROWD.every) { sinceThin = 0; thinOut() }
      for (const c of columns) {
        if (c.age === Infinity) continue
        c.age += dt
        c.flow += dt * longer(c) * c.pace * (1 + UNEVEN * Math.sin(c.age * 0.9 + c.seed * 40) * Math.cos(c.age * 0.37 + c.seed * 17))
        if (c.kind === COLUMN && c.age < c.burn && (c.wait -= dt) <= 0) flare(c)
        if (c.kind === COLUMN && clouds.value && c.age < c.burn) for (c.due -= dt; c.due <= 0; c.due += CLOUD.every / c.hurry) puffUp(c, -c.due)
        if ((c.age - c.burn) * longer(c) * COLUMN_RISE * 1.4 > tallOf(c) * 1.2) c.age = Infinity
      }
      const damp = Math.exp(-DRAG * dt)
      flakAlive = 0
      for (const s of slots) {
        if (s.age === Infinity) continue
        s.age += dt
        if (s.puff === 0) flakAlive++
        if (s.age >= (s.cloud > 0 ? s.cloud : s.flame ? FLAME.life : PUFFS[s.puff]?.life ?? LIFE[s.kind]!)) { s.age = Infinity; continue }
        if (s.flame) {
          // 火貼著火源、跟著船走；燒成黑煙之後才沿著煙柱的方向離開
          const c = columns[s.root]!, up = s.going.y * Math.max(0, s.age) ** 1.8
          if (c.age !== Infinity) s.at.set(c.at.x + s.going.x + c.leanX * up, c.at.y + s.size * 0.05 + up, c.at.z + s.going.z + c.leanZ * up)
          continue
        }
        if (s.cloud > 0) {
          if (s.crowded > 0 && (s.crowded += dt) >= CROWD.fade) { s.age = Infinity; continue }
          // 中間的熱氣往上衝、外緣往下捲。越大的翻得越慢
          s.dive += tumble.value * CLOUD.roll * s.pace * 2 * COLUMN_RISE / broad(s) * dt
          s.at.x += (s.going.x + SMOKE_WIND.x) * dt; s.at.y += s.going.y * (1 - Math.exp(-s.age / CLOUD.lift)) * dt; s.at.z += (s.going.z + SMOKE_WIND.z) * dt
          continue
        }
        const calm = 1 - Math.exp(-Math.max(0, s.age))
        s.going.multiplyScalar(damp)
        s.at.x += (s.going.x + SMOKE_WIND.x * calm) * dt
        s.at.y += (s.going.y + kinds[s.kind]!.rise * calm) * dt
        s.at.z += (s.going.z + SMOKE_WIND.z * calm) * dt
      }
    },
    reset(): void { flakAlive = 0; jar.reset(); for (const s of slots) s.age = Infinity; for (const c of columns) c.age = Infinity },
  }
}
