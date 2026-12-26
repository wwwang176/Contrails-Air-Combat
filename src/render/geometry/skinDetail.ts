import { Color, Vector2, Vector4, type MeshStandardMaterial, type Texture } from 'three'
import { DETAIL_LAYER, groundDetailUniforms } from '../groundDetail'
import { LIVERY_HEIGHT, LIVERY_WIDTH } from './livery'

/**
 * # 蒙皮的細節：一片片鋁皮的接縫、鉚釘、鼓凹、反光與漆面的深淺
 *
 * 全部在片段著色器照機體座標算，不加三角形。接縫的位置每個機種各給一份（`SkinSeams`），照真機的分片；
 * 左右對稱，上下共用。
 *
 * 【跟著像素淡掉】比像素細的線照覆蓋率變淡，看不清間隔的紋理回到平均值。遠處的敵機因此不閃爍，
 * 輪廓與顏色和沒有細節時相同。
 *
 * 【機翼與平尾靠位置認】上下視裡離中線超過 `bodyHalf` 的就是翼面。
 */

/** 一段直的接縫：起點與終點（m）。平面是（離中線, z），側面是（z, y） */
type Seam = readonly [number, number, number, number]

/**
 * 接縫的位置。`panels` 的線兩側是不同的蒙皮，深淺與反光不同；`lines` 只畫線（艙蓋、翼肋）。
 * `panels` 的線兩端要停在另一條線或外緣上，否則深淺會在沒有線的地方斷開
 */
export interface SkinSeams {
  /** 機身的環形接縫在哪些 z */
  readonly frames: readonly number[]
  /** 等距的機身環：第一圈的 z、間距、幾圈。著色器直接算出最近的一圈，圈數不影響成本 */
  readonly rings?: { readonly from: number; readonly step: number; readonly count: number }
  readonly plan: { readonly panels: readonly Seam[]; readonly lines: readonly Seam[] }
  readonly side: { readonly panels: readonly Seam[]; readonly lines: readonly Seam[] }
  /** 機身的環往上畫到多高（y，m），再上去是垂尾。不填是 1 */
  readonly bodyTop?: number
  /** 翼面補土磨平或是木製：線比較淡，沒有鉚釘 */
  readonly smoothWing?: boolean
  /** 鉚釘多明顯：不填是 1（凸頭），埋頭鉚釘與蒙皮齊平，用 `FLUSH_RIVETS` */
  readonly rivets?: number
  /** 鉚釘只到這個 z 為止（m）：機鼻是鋁板、後面是蒙布或木板的機種用。不填是整架 */
  readonly rivetsTo?: number
}

/**
 * 機翼上的引擎艙。接縫用公式畫，不套機身與機翼的那一份。
 * 內外兩組各給離中線多遠 `x`、軸心高度 `y`、前緣 `front`（z）；只有一組就兩格填一樣的
 */
export interface SkinPods {
  readonly x: readonly [number, number]
  readonly y: readonly [number, number]
  readonly front: readonly [number, number]
  /** 半寬；從前緣往後多長這一段在翼面上方也算引擎艙，m */
  readonly half: number
  readonly deep: number
  /** 三圈接縫離前緣多遠，m。前兩圈之間是一片片的散熱片 */
  readonly rings: readonly [number, number, number]
  /** `rings` 前兩圈之間有沒有散熱片 */
  readonly flaps: boolean
  /**
   * 朝座艙那半邊的防眩漆（sRGB）。由著色器上色：引擎艙的側面與機身在塗裝貼圖上共用同一塊像素，
   * 畫進貼圖會連機身一起塗到。不填就沒有
   */
  readonly glare?: number
  /**
   * 排氣的煙燻：排氣口離前緣 `front`…`back`、離軸心左右 `x` 與上下 `y`、往後拖多長 `length`；
   * 上面、下面、側面各多濃（0…1）
   */
  readonly soot: {
    readonly front: number; readonly back: number; readonly x: number; readonly y: number; readonly length: number
    readonly top: number; readonly bottom: number; readonly side: number
  }
}

export interface SkinDetail {
  readonly seams: SkinSeams
  /**
   * 接合處的暗部（`public/` 底下，灰階，1 = 沒有遮蔽），版面與塗裝相同。
   * 由 `test/tools/skin-ao.ts` 從 GLB 烘出來；**GLB 換了或塗裝版面改了要重烘**，否則暗部會錯位
   */
  readonly ao: string
  /** 蒙皮離玻璃與窗框多遠（R）與最近一顆窗緣鉚釘的位置（GB），版面與塗裝相同，與 `ao` 一起烘 */
  readonly glass: string
  /** 機身半寬，m */
  readonly bodyHalf: number
  /**
   * 機身兩側的排氣管（機體座標，m）：第一根的前緣 `front`、最後一根的後緣 `back`、高度 `y`，
   * 煙燻往後拖多長 `length`、每往後 1 m 高度變多少 `drift`
   */
  readonly exhaust?: { readonly front: number; readonly back: number; readonly y: number; readonly length: number; readonly drift: number }
  /** 機翼上的引擎艙 */
  readonly pods?: SkinPods
  /**
   * 機首上方左右各一條的機槍槽（機體座標，m）：離中線 `x`、從 `front` 到 `back`，槍口在後端；
   * 只畫在高於 `above` 的面。`back` 要在武器表的槍口後面一點
   */
  readonly troughs?: { readonly x: number; readonly front: number; readonly back: number; readonly above: number }
  /** 暗色材質的引擎罩（z，m）：前後緣與兩圈接縫。沒有塗裝貼圖，髒污另外畫，見 `installCowlDirt` */
  readonly cowl?: { readonly front: number; readonly back: number; readonly rings: readonly [number, number] }
  /** 翼根上面踩得到的範圍（機體座標，m）：離中線 `inner`…`outer`，z 從 `front` 到 `back` */
  readonly walk?: { readonly inner: number; readonly outer: number; readonly front: number; readonly back: number }
}

/** 埋頭鉚釘的明顯程度 */
export const FLUSH_RIVETS = 0.5

/** 除錯與同頁對照：0 = 不畫 */
export const SKIN_DETAIL = { on: { value: 1 }, soot: { value: 1 } }

/** 著色器裡接縫陣列的長度：平面與側面合計 */
const MAX_SEAMS = 48
/** 接縫半寬；鉚釘離接縫、間距、半徑，m。比真的大一點，十公尺左右還看得出是一點一點 */
const SEAM = 0.0045
const RIVET = { off: 0.026, pitch: 0.045, r: 0.006 } as const
/** 蒙皮中間的鉚釘排隔多遠，m：翼肋（離中線）、機身隔框（z）、機身的縱向骨架與垂尾的翼肋 */
const RIVET_ROW = { rib: 0.38, frame: 0.42, stringer: 0.21 } as const

/** `glass` 那張圖 R 的 0…255 對到離窗緣多遠，m；負的是窗洞裡面 */
export const GLASS_RANGE = { min: -0.1, max: 0.2 } as const
/**
 * 窗緣的鉚釘，m：離窗多遠、間距；`clear` 以內不排別的鉚釘、接縫也到此為止；`reach` 是 GB 的 1…255 對到格子中心往兩邊多遠，
 * (0, 0) 是附近沒有。
 *
 * 【除了 `clear` 都烘在圖裡】改了要重跑 `test/tools/skin-ao.ts`。間距要大於烘圖一格的 1.41 倍（最粗的一格 3.1 cm），
 * 否則一格裡擠進兩顆，會缺角
 */
export const GLASS_ROW = { off: 0.03, pitch: 0.045, clear: 0.06, reach: 0.06 } as const

const VERTEX = `
vSkin = position;`

const n = (v: number): string => v.toFixed(4)
const G = DETAIL_LAYER.gravel.toFixed(1)

const PARS = `
varying vec3 vSkin;
uniform mat3 normalMatrix;
uniform highp sampler2DArray uDetail;
uniform sampler2D uSkinAo;
uniform sampler2D uGlass;
// 版面的長寬，m
uniform vec2 uSheet;
uniform float uSkinOn;
uniform float uSkinHalf;
// 起點、單位方向；長度與分片的鍵
uniform vec4 uSeam[${MAX_SEAMS}];
uniform vec2 uSeamLen[${MAX_SEAMS}];
// 平面：接縫到 x 為止分片、到 y 為止只畫線；側面同樣用 z、w
uniform vec4 uSeamEnd;
uniform vec4 uRings;
// 內外兩組的離中線、軸心高度；前緣、半寬、多長；三圈接縫、有沒有散熱片
uniform vec4 uPod;
uniform vec4 uPodSize;
uniform vec4 uPodRings;
uniform vec4 uPodSoot;
uniform vec4 uPodSootAt;
uniform vec4 uPodGlare;
uniform float uSmoothWing;
uniform float uRivets;
uniform float uRivetsTo;
uniform float uSkinSoot;
uniform vec4 uExhaust;
uniform float uExhaustDrift;
uniform vec4 uWalk;
uniform vec4 uTrough;
uniform float uTroughAbove;
vec3 skinSlope = vec3(0.0);
float skinAo = 1.0;
float skinLine(float d, float halfW, float px) { return clamp((halfW - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * halfW / px); }
// 一排鉚釘：離這一排多遠、沿著它走到哪裡。間隔比像素密的時候看不出一點一點，改成同樣深淺的一條線
float rivetRow(float d, float along, float pxAcross, float pxAlong) {
  float dots = skinLine((fract(along / ${n(RIVET.pitch)}) - 0.5) * ${n(RIVET.pitch)}, ${n(RIVET.r)}, pxAlong);
  return skinLine(d, ${n(RIVET.r)}, pxAcross) * mix(dots, ${n(2 * RIVET.r / RIVET.pitch)}, smoothstep(${n(RIVET.pitch * 0.3)}, ${n(RIVET.pitch * 0.6)}, pxAlong));
}
float glassGap(vec2 uv) { return mix(${n(GLASS_RANGE.min)}, ${n(GLASS_RANGE.max)}, texture(uGlass, uv).r); }
float rowGap(float v, float step) { return (fract(v / step) - 0.5) * step; }
`

/** 接在金屬遮罩之後：遮罩照原本的塗裝色判定，深淺不影響哪裡算金屬 */
const SURFACE = `
bool plan = vMapUv.y < 0.666667;
// 引擎艙：離哪一組近就用哪一組。側視裡機身以外的面都是引擎艙，平面只認機翼前面那一段
vec3 pod = abs(abs(vSkin.x) - uPod.x) < abs(abs(vSkin.x) - uPod.y) ? vec3(uPod.xz, uPodSize.x) : vec3(uPod.yw, uPodSize.y);
pod = vec3(abs(vSkin.x), vSkin.yz) - pod;
bool inPod = uPodSize.z > 0.0 && abs(pod.x) < uPodSize.z && (plan ? pod.z < uPodSize.w : abs(vSkin.x) > uSkinHalf);
if (inPod && uPodGlare.a > 0.5) {
  // 防眩漆：頂端往內側到軸心高度，後緣到機翼前緣。它是漆面，不是金屬
  vec2 e = max(fwidth(pod.xy), vec2(1.0e-4));
  float glare = clamp((0.1 - pod.x) / e.x + 0.5, 0.0, 1.0) * clamp((pod.y - 0.05) / e.y + 0.5, 0.0, 1.0) * step(pod.z, uPodSize.w);
  diffuseColor.rgb = mix(diffuseColor.rgb, uPodGlare.rgb, glare);
  metalnessFactor *= 1.0 - glare;
  roughnessFactor = mix(roughnessFactor, roughness, glare);
}
if (uSkinOn > 0.5) {
  vec3 pb = max(fwidth(vSkin), vec3(1.0e-4));
  bool wing = plan && abs(vSkin.x) > uSkinHalf && !inPod;
  vec2 at = plan ? vec2(abs(vSkin.x), vSkin.z) : vec2(vSkin.z, vSkin.y);
  vec2 px = plan ? pb.xz : pb.zy;
  int from = plan ? 0 : int(uSeamEnd.y);
  int split = int(plan ? uSeamEnd.x : uSeamEnd.z);
  int to = int(plan ? uSeamEnd.y : uSeamEnd.w);
  // 最近的接縫多遠、沿著它走到哪裡、一個像素橫跨它多寬；在哪一片
  float gap = 1.0e6;
  float along = 0.0;
  float across = 1.0;
  float id = 0.0;
  // 前面最近一條橫過氣流的接縫在多前面
  float trail = 1.0e3;
  for (int i = inPod ? to : from; i < to; i++) {
    vec4 s = uSeam[i];
    vec2 rel = at - s.xy;
    float t = dot(rel, s.zw);
    float c = rel.x * s.w - rel.y * s.z;
    float over = t - clamp(t, 0.0, uSeamLen[i].x);
    float q = c * c + over * over;
    if (q < gap) { gap = q; along = t; across = abs(s.w) * px.x + abs(s.z) * px.y; }
    // 機身的環在平面與側面用同一個鍵，兩個視圖的深淺接得起來
    if (i < split && c > 0.0 && over == 0.0) id += uSeamLen[i].y;
    float aft = plan ? -c * sign(s.z) : c * sign(s.w);
    if (over == 0.0 && aft > 0.0 && abs(plan ? s.z : s.w) > 0.7) trail = min(trail, aft);
  }
  if (inPod) {
    vec3 c = pod.z - uPodRings.xyz;
    vec3 a = abs(c);
    float round = atan(pod.x, pod.y) * uPodSize.z;
    gap = min(a.x, min(a.y, a.z));
    along = round;
    across = pb.z;
    id = dot(step(0.0, c), vec3(0.37, 0.23, 0.61));
    trail = c.z > 0.0 ? c.z : c.y > 0.0 ? c.y : 1.0e3;
    if (uPodRings.w > 0.5 && c.x > 0.0 && c.y < 0.0) {
      float slit = abs(rowGap(round, uPodSize.z * 0.349));
      if (slit < gap) { gap = slit; along = pod.z; across = max(pb.x, pb.y); }
      id += fract(floor(round / (uPodSize.z * 0.349)) * 0.618) * 0.3;
    }
    gap *= gap;
  } else if (uRings.z > 0.5) {
    float over = plan ? max(at.x - uSkinHalf, 0.0) : max(max(at.y - uRings.w, -1.5 - at.y), 0.0);
    float turn = (vSkin.z - uRings.x) / uRings.y;
    float c = (turn - clamp(floor(turn + 0.5), 0.0, uRings.z - 1.0)) * uRings.y;
    float q = c * c + over * over;
    if (q < gap) { gap = q; along = plan ? at.x : 1.0 - at.y; across = plan ? px.y : px.x; }
    if (over == 0.0) {
      id += fract(sin(clamp(uRings.z - 1.0 - floor(turn), 0.0, uRings.z) * 12.9898) * 43.7585);
      if (turn > 0.0) trail = min(trail, (turn - min(floor(turn), uRings.z - 1.0)) * uRings.y);
    }
  }
  gap = sqrt(gap);
  float smoothed = wing ? uSmoothWing : 0.0;
  float seen = 1.0 - smoothstep(0.06, 0.25, max(px.x, px.y));
  float metal = metalnessFactor > 0.0 ? clamp(metalnessFactor / max(metalness, 0.01), 0.0, 1.0) : 0.0;

  // 褪色是大片柔和的深淺（讀模糊的那幾層）；流痕只從接縫後面開始，往後拖一小段就淡掉，長短不一
  // 【橫向的座標沿著表面走】機身繞著圓周、機翼順著翼展、垂尾往上，都要一直變；停住不變的地方花紋會被拉成條紋，
  // 上視與側視分開取則會在交界斷開。最後一項讓左右兩邊不一樣
  vec2 flow = vec2(0.7 * atan(abs(vSkin.x), vSkin.y) + abs(vSkin.x) - vSkin.y + 0.3 * vSkin.x, vSkin.z);
  float fade = clamp((texture(uDetail, vec3(flow / vec2(5.3, 8.9) + 0.13, ${G}), 5.0).b * 2.0 - 1.0) * 2.4, -1.0, 1.0);
  vec4 blot = texture(uDetail, vec3(flow.yx / 7.1 + 0.37, ${G})) * 2.0 - 1.0;
  // 窗框是一整件：接縫、一片片的深淺與別的鉚釘都停在窗緣那圈鉚釘外面，不穿過窗柱
  float glass = !plan && abs(vSkin.x) > uSkinHalf ? 1.0 : glassGap(vMapUv);
  float open = smoothstep(${n(GLASS_ROW.clear - 0.015)}, ${n(GLASS_ROW.clear)}, glass);
  // 加一點偏移：接縫的位置乘 4 剛好是整數時，捨入誤差會讓相鄰的像素各讀各的花紋，變成一片雜點
  float drip = texture(uDetail, vec3(flow.x / 3.1, floor((flow.y - trail) * 4.0 + 0.02) * 0.137, ${G}), 1.0).b * 2.0 - 1.0;
  float stain = open * smoothstep(0.05, 0.6, drip) * exp(-trail / (0.1 + 0.45 * max(drip, 0.0))) * seen * (1.0 - 0.5 * smoothed);
  float tone = (fract(id * 3.17 + 0.5) - 0.5) * open;
  float sheen = (fract(id * 7.31 + 0.5) - 0.5) * open;
  float seam = open * skinLine(gap, ${n(SEAM)}, across) * (1.0 - 0.2 * smoothed);
  float grime = open * exp(-gap / 0.035) * seen * (1.0 - 0.5 * smoothed);
  float lift = tone * mix(0.12, 0.2, metal) * seen + fade * mix(0.13, 0.05, metal) + blot.b * mix(0.05, 0.03, metal);
  vec3 col = diffuseColor.rgb * (1.0 + lift);
  // 褪色的漆往灰白靠
  float grey = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // 冬季的白漆是臨時刷上去的一層水性漆，填平了鉚釘與接縫：越白（漆越厚）越淡，磨薄露出底色的地方照舊
  float wash = smoothstep(0.45, 0.75, grey) * (1.0 - metal);
  seam *= 1.0 - 0.35 * wash;
  col = mix(col, vec3(grey) * 1.12, (1.0 - metal) * clamp(0.1 + fade * 0.14, 0.0, 0.3));
  col *= (1.0 - 0.14 * grime) * (1.0 - 0.5 * seam) * (1.0 - 0.3 * stain);

  // 鉚釘：沿接縫兩側各一排；蒙皮中間照骨架的位置再一排一排，靠近接縫的讓給接縫那兩排
  float rivets = 0.0;
  if (smoothed < 1.0) {
    float fine = max(px.x, px.y);
    float inner = inPod ? rivetRow(rowGap(pod.z, ${n(RIVET_ROW.frame)}), along, pb.z, max(pb.x, pb.y))
      : wing ? rivetRow(rowGap(at.x, ${n(RIVET_ROW.rib)}), at.y, px.x, px.y)
      : max(rivetRow(rowGap(vSkin.z, ${n(RIVET_ROW.frame)}), plan ? at.x : at.y, pb.z, plan ? px.x : px.y),
          rivetRow(rowGap(plan ? at.x : at.y, ${n(RIVET_ROW.stringer)}), vSkin.z, plan ? px.x : px.y, pb.z));
    rivets = max(rivetRow(gap - ${n(RIVET.off)}, along, across, fine), 0.75 * inner * smoothstep(0.03, 0.06, gap)) * open;
    if (glass < ${n(GLASS_ROW.clear)} && fine < 0.05) {
      // 每一格只記一顆，旁邊那顆可能跨進來：四格都看
      vec2 size = vec2(textureSize(uGlass, 0));
      vec2 spot = vMapUv * size;
      for (int i = 0; i < 4; i++) {
        ivec2 c = ivec2(floor(spot - 0.5)) + ivec2(i & 1, i >> 1);
        vec2 off = (texelFetch(uGlass, c, 0).gb * 255.0 - 128.0) * ${n(GLASS_ROW.reach / 127)};
        vec2 d = (spot - vec2(c) - 0.5) * uSheet / size - off;
        rivets = max(rivets, skinLine(d.x, ${n(RIVET.r)}, fine) * skinLine(d.y, ${n(RIVET.r)}, fine));
      }
    }
    rivets *= (1.0 - smoothed) * uRivets * step(vSkin.z, uRivetsTo) * (1.0 - 0.6 * wash);
    col *= 1.0 - 0.5 * rivets;
  }

  // 排氣的煙燻：貼著最後幾根排氣管一小團黑，不到一公尺就淡掉，後面只剩一層薄薄的灰褐色
  float soot = 0.0;
  float bare = 0.0;
  if (uPodSize.z > 0.0 && uSkinSoot > 0.0 && abs(vSkin.x) > uSkinHalf) {
    // 每個引擎艙兩道（左右距離是 0 就合成一道），順著機翼的上下面往後拖
    float back = max(0.0, pod.z - uPodSoot.y);
    float off = plan ? abs(pod.x) - uPodSootAt.x : pod.y - uPodSoot.w;
    float wide = 0.13 + 0.07 * back;
    float wisp = texture(uDetail, vec3((plan ? vSkin.x : vSkin.y) / 0.9, vSkin.z / 13.0, ${G})).b * 2.0 - 1.0;
    float body = smoothstep(uPodSoot.x, uPodSoot.y, pod.z) * exp(-off * off / (wide * wide)) * (1.0 + 0.45 * wisp)
      * (plan ? (vMapUv.x < 0.5 ? uPodSootAt.y : uPodSootAt.z) : uPodSootAt.w);
    float black = body * exp(-back / 0.6);
    float haze = body * 0.68 * exp(-pow(back / uPodSoot.z, 1.6));
    col = mix(col, vec3(0.06, 0.051, 0.042), clamp(haze, 0.0, 0.74) * uSkinSoot);
    col = mix(col, vec3(0.014, 0.013, 0.012), clamp(black, 0.0, 0.88) * uSkinSoot);
    soot = clamp(haze + black, 0.0, 0.9) * uSkinSoot;
    metalnessFactor *= 1.0 - soot;
  }
  if (uExhaust.w > 0.0 && uSkinSoot > 0.0) {
    float back = max(0.0, vSkin.z - uExhaust.y);
    float dy = vSkin.y - uExhaust.z - uExhaustDrift * back;
    float wide = (0.085 + 0.07 * back) * (dy < 0.0 ? 1.4 : 1.0);
    float wisp = texture(uDetail, vec3(vSkin.y / 0.9, vSkin.z / 13.0, ${G})).b * 2.0 - 1.0;
    float body = smoothstep(uExhaust.x, uExhaust.y, vSkin.z) * exp(-dy * dy / (wide * wide))
      * (1.0 - smoothstep(uSkinHalf + 0.05, uSkinHalf + 0.5, abs(vSkin.x))) * (1.0 + 0.45 * wisp);
    float black = body * 1.05 * exp(-back / 0.5);
    float haze = body * 0.68 * exp(-pow(back / uExhaust.w, 1.6));
    col = mix(col, vec3(0.06, 0.051, 0.042), clamp(haze, 0.0, 0.74) * uSkinSoot);
    col = mix(col, vec3(0.014, 0.013, 0.012), clamp(black, 0.0, 0.88) * uSkinSoot);
    soot = clamp(haze + black, 0.0, 0.9) * uSkinSoot;
    metalnessFactor *= 1.0 - soot;
  }

  // 翼根的踩踏：漆面磨出一點一點的鋁色，沒有漆的鋁皮是一片磨霧的髒。飛行員從左邊上下，左邊比較重
  if (uWalk.y > uWalk.x && uSkinSoot > 0.0 && plan && vMapUv.x < 0.5) {
    float x = abs(vSkin.x);
    float tread = smoothstep(uWalk.x - 0.05, uWalk.x + 0.05, x) * (1.0 - smoothstep(mix(uWalk.x, uWalk.y, 0.45), uWalk.y, x))
      * smoothstep(uWalk.z, mix(uWalk.z, uWalk.w, 0.35), vSkin.z) * (1.0 - smoothstep(mix(uWalk.z, uWalk.w, 0.75), uWalk.w, vSkin.z))
      * (vSkin.x < 0.0 ? 1.0 : 0.8) * uSkinSoot;
    float grain = texture(uDetail, vec3(vSkin.xz / 1.3, ${G})).b * 2.0 - 1.0;
    float patches = texture(uDetail, vec3(vSkin.zx / 4.7 + 0.21, ${G})).b * 2.0 - 1.0;
    float worn = tread * (0.36 + 0.8 * patches + 0.95 * grain);
    col *= 1.0 - tread * (0.16 + 0.14 * grain + 0.12 * patches) * mix(0.7, 1.6, metal);
    // 白漆上鋁色比漆暗得多，同樣的濃度會變成一大塊深灰
    bare = smoothstep(0.42, 0.62, worn) * 0.5 * (1.0 - metal) * mix(1.0, 0.35, smoothstep(0.2, 0.5, grey));
    col = mix(col, vec3(0.17, 0.172, 0.172) * (1.0 + 0.3 * grain), bare * 0.85);
    metalnessFactor = mix(metalnessFactor, 0.25, bare);
    roughnessFactor += 0.22 * tread * metal;
  }

  // 機首的槍槽：往前收窄，後端是黑的槍口，周圍有火藥的燻黑
  if (uTrough.w > 0.5 && vSkin.y > uTroughAbove && uSkinSoot > 0.0) {
    float dx = abs(abs(vSkin.x) - uTrough.x);
    float run = (vSkin.z - uTrough.y) / (uTrough.z - uTrough.y);
    float ends = clamp((vSkin.z - uTrough.y) / pb.z + 0.5, 0.0, 1.0) * clamp((uTrough.z - vSkin.z) / pb.z + 0.5, 0.0, 1.0);
    float slot = skinLine(dx, mix(0.012, 0.034, clamp(run, 0.0, 1.0)), pb.x) * ends * uSkinSoot;
    float powder = exp(-dx * dx / 0.0045) * smoothstep(0.1, 0.9, run) * (1.0 - smoothstep(1.0, 1.2, run)) * 0.6 * uSkinSoot;
    float dark = max(slot, powder);
    col = mix(col, vec3(0.02, 0.019, 0.017), powder);
    col = mix(col, mix(vec3(0.022), vec3(0.004), smoothstep(0.8, 0.84, run)), slot);
    metalnessFactor *= 1.0 - dark;
    soot = max(soot, dark);
  }

  skinAo = texture(uSkinAo, vMapUv).r;
  // 引擎艙的側面與機身側面共用同一塊像素，那裡的暗部是機身翼根的
  if (uPodSize.z > 0.0 && !plan && abs(vSkin.x) > uSkinHalf) skinAo = 1.0;
  diffuseColor.rgb = max(col, vec3(0.0)) * mix(0.25, 1.0, skinAo);
  // 光面漆的反光很集中，粗糙度差一點就碎成雲塊：越光滑起伏越小
  float matte = mix(smoothstep(0.2, 0.55, roughnessFactor), 1.0, metal);
  roughnessFactor = clamp(roughnessFactor + sheen * mix(0.24, 0.26, metal) * seen * mix(0.4, 1.0, matte)
    - fade * mix(0.14, 0.08, metal) * matte + blot.b * mix(0.08, 0.06, metal) * matte + 0.16 * grime + 0.15 * stain + 0.3 * seam + 0.2 * rivets, 0.16, 1.0);
  roughnessFactor = mix(mix(roughnessFactor, 0.96, soot), 0.68, bare);

  // 每一片的朝向差一點點，片裡面隨骨架微微起伏；加上不規則的小凹凸
  vec2 bulge = vec2(tone, sheen) * mix(0.015, 0.045, metal) * seen;
  bulge.y += sin(vSkin.z * 12.566) * mix(0.006, 0.014, metal) * seen * (1.0 - smoothed);
  bulge += blot.rg * mix(0.01, 0.012, metal) * mix(0.4, 1.0, matte);
  float s = vSkin.x < 0.0 ? -1.0 : 1.0;
  skinSlope = plan ? vec3(bulge.x * s, 0.0, bulge.y) : vec3(0.0, bulge.x, bulge.y);
}
`

const NORMAL = `
if (uSkinOn > 0.5) {
  vec3 tilt = normalMatrix * skinSlope;
  normal = normalize(normal + tilt - normal * dot(tilt, normal));
}`

/** 遮蔽的地方也少映一些天空 */
const LIGHT = `
reflectedLight.indirectSpecular *= skinAo;`

/** 粗糙度、金屬遮罩都算完，法線還沒開始 */
const BEFORE_NORMAL = '#include <normal_fragment_begin>'

/** 0…1 的雜湊：同一個 z 的環在平面與側面得到同一個值 */
function seamKey(a: number, b: number): number {
  const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453
  return v - Math.floor(v)
}

/**
 * 接縫攤成著色器的陣列，順序：平面分片、平面線、側面分片、側面線。
 * `seams` 是起點與單位方向，`lengths` 是長度與分片的鍵，`end` 是各段的終點
 */
export function packSeams(s: SkinSeams, bodyHalf: number): { seams: Vector4[]; lengths: Vector2[]; end: Vector4 } {
  // 兩個方向相反：平面與側面都是 z 比較小的那一側算「過了線」
  const planFrames = s.frames.map((z): Seam => [0, z, bodyHalf, z])
  const sideFrames = s.frames.map((z): Seam => [z, s.bodyTop ?? 1, z, -1.5])
  const all = [[...planFrames, ...s.plan.panels], s.plan.lines, [...sideFrames, ...s.side.panels], s.side.lines]
  const seams: Vector4[] = []
  const lengths: Vector2[] = []
  all.forEach((list, k) => {
    for (const [a, b, c, d] of list) {
      const len = Math.hypot(c - a, d - b)
      seams.push(new Vector4(a, b, (c - a) / len, (d - b) / len))
      lengths.push(new Vector2(len, k < 2 ? seamKey(b, d) : seamKey(a, c)))
    }
  })
  if (seams.length > MAX_SEAMS) throw new Error(`接縫 ${seams.length} 條，著色器只放得下 ${MAX_SEAMS}`)
  const end = [0, 0, 0, 0]
  all.reduce((n, list, i) => (end[i] = n + list.length), 0)
  while (seams.length < MAX_SEAMS) {
    seams.push(new Vector4())
    lengths.push(new Vector2())
  }
  return { seams, lengths, end: new Vector4(...end) }
}

/**
 * 掛在 `registerReflective` 之後：接在它改寫的著色器後面。`scale` 是塗裝版面每公尺幾 px。材質要有塗裝貼圖 —— 版面的 UV 用來分上下視與側視
 */
export function installSkinDetail(m: MeshStandardMaterial, d: SkinDetail, ao: Texture, glass: Texture, scale: number): void {
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey.bind(m)
  const { seams, lengths, end } = packSeams(d.seams, d.bodyHalf)
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms['uDetail'] = groundDetailUniforms(4)['uDetail']!
    shader.uniforms['uSkinAo'] = { value: ao }
    shader.uniforms['uGlass'] = { value: glass }
    shader.uniforms['uSheet'] = { value: new Vector2(LIVERY_WIDTH / scale, LIVERY_HEIGHT / scale) }
    shader.uniforms['uSkinOn'] = SKIN_DETAIL.on
    shader.uniforms['uSkinHalf'] = { value: d.bodyHalf }
    shader.uniforms['uSeam'] = { value: seams }
    shader.uniforms['uSeamLen'] = { value: lengths }
    shader.uniforms['uSeamEnd'] = { value: end }
    shader.uniforms['uSmoothWing'] = { value: d.seams.smoothWing === true ? 1 : 0 }
    shader.uniforms['uRivets'] = { value: d.seams.rivets ?? 1 }
    shader.uniforms['uRivetsTo'] = { value: d.seams.rivetsTo ?? 1000 }
    const e = d.exhaust
    shader.uniforms['uSkinSoot'] = SKIN_DETAIL.soot
    shader.uniforms['uExhaust'] = { value: e === undefined ? new Vector4() : new Vector4(e.front, e.back, e.y, e.length) }
    const r = d.seams.rings
    shader.uniforms['uRings'] = { value: r === undefined ? new Vector4() : new Vector4(r.from, r.step, r.count, d.seams.bodyTop ?? 1) }
    const o = d.pods
    shader.uniforms['uPod'] = { value: o === undefined ? new Vector4() : new Vector4(...o.x, ...o.y) }
    shader.uniforms['uPodSize'] = { value: o === undefined ? new Vector4() : new Vector4(...o.front, o.half, o.deep) }
    shader.uniforms['uPodRings'] = { value: o === undefined ? new Vector4() : new Vector4(...o.rings, o.flaps ? 1 : 0) }
    shader.uniforms['uPodSoot'] = { value: o === undefined ? new Vector4() : new Vector4(o.soot.front, o.soot.back, o.soot.length, o.soot.y) }
    const paint = new Color(o?.glare ?? 0)
    shader.uniforms['uPodGlare'] = { value: new Vector4(paint.r, paint.g, paint.b, o?.glare === undefined ? 0 : 1) }
    shader.uniforms['uPodSootAt'] = { value: o === undefined ? new Vector4() : new Vector4(o.soot.x, o.soot.top, o.soot.bottom, o.soot.side) }
    const g = d.troughs
    shader.uniforms['uTrough'] = { value: g === undefined ? new Vector4() : new Vector4(g.x, g.front, g.back, 1) }
    shader.uniforms['uTroughAbove'] = { value: g?.above ?? 0 }
    const w = d.walk
    shader.uniforms['uWalk'] = { value: w === undefined ? new Vector4() : new Vector4(w.inner, w.outer, w.front, w.back) }
    shader.uniforms['uExhaustDrift'] = { value: e?.drift ?? 0 }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSkin;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${PARS}`)
      .replace(BEFORE_NORMAL, `${SURFACE}${BEFORE_NORMAL}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${LIGHT}`)
  }
  m.customProgramCacheKey = () => `${key()}:skin`
}

const COWL_PARS = `
varying vec3 vSkin;
uniform highp sampler2DArray uDetail;
uniform float uSkinOn;
uniform float uSkinSoot;
uniform vec4 uCowl;
`

/** 槳葉與引擎罩同一份材質：槳葉的座標以轉軸為原點，z 不在引擎罩的範圍內，不會被畫到 */
const COWL_SURFACE = `
if (uSkinOn > 0.5 && uSkinSoot > 0.0 && vSkin.z > uCowl.x - 0.01 && vSkin.z < uCowl.y + 0.01) {
  vec3 pb = max(fwidth(vSkin), vec3(1.0e-4));
  float seen = 1.0 - smoothstep(0.06, 0.25, max(pb.x, max(pb.y, pb.z)));
  float round = 0.7 * atan(abs(vSkin.x), vSkin.y) + abs(vSkin.x) - vSkin.y + 0.3 * vSkin.x;
  float fade = texture(uDetail, vec3(round / 3.7 + 0.4, vSkin.z / 6.1, ${G}), 3.0).b * 2.0 - 1.0;
  float fine = texture(uDetail, vec3(round / 1.9, vSkin.z / 7.3 + 0.2, ${G}), 1.0).b * 2.0 - 1.0;
  float grain = texture(uDetail, vec3(round / 1.1, vSkin.z / 1.1, ${G})).b * 2.0 - 1.0;
  // 兩圈接縫，加上左右兩側的橫向接縫
  float ring = min(abs(vSkin.z - uCowl.z), abs(vSkin.z - uCowl.w));
  float line = clamp((${n(SEAM)} - ring) / pb.z + 0.5, 0.0, 1.0) * min(1.0, ${n(2 * SEAM)} / pb.z);
  line = max(line, clamp((${n(SEAM)} - abs(vSkin.y)) / pb.y + 0.5, 0.0, 1.0) * min(1.0, ${n(2 * SEAM)} / pb.y) * step(uCowl.z, vSkin.z));
  float trail = vSkin.z - (vSkin.z > uCowl.w ? uCowl.w : uCowl.z);
  float oil = trail > 0.0 ? smoothstep(0.1, 0.55, fine) * exp(-trail / 0.3) : 0.0;
  // 灰塵與排氣的灰褐色往後緣變多；油漬從接縫往後流，比較黑也比較亮
  float rear = smoothstep(uCowl.x, uCowl.y, vSkin.z);
  float dust = clamp(0.22 + 0.3 * rear + 0.45 * fade + 0.4 * fine, 0.0, 1.0);
  float chip = smoothstep(0.5, 0.62, grain) * exp(-min(ring, uCowl.y - vSkin.z) / 0.05) * 0.4 * seen;
  vec3 col = mix(diffuseColor.rgb, vec3(0.088, 0.078, 0.066), dust * 0.55);
  col *= (1.0 - 0.55 * line) * (1.0 - 0.6 * oil);
  diffuseColor.rgb = mix(col, vec3(0.15), chip);
  roughnessFactor = clamp(roughnessFactor + 0.25 * dust - 0.22 * oil, 0.2, 1.0);
}
`

/** 引擎罩的髒污與接縫。`m` 是暗色材質，掛在 `registerReflective` 之後 */
export function installCowlDirt(m: MeshStandardMaterial, c: NonNullable<SkinDetail['cowl']>): void {
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey.bind(m)
  const range = new Vector4(c.front, c.back, c.rings[0], c.rings[1])
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms['uDetail'] = groundDetailUniforms(4)['uDetail']!
    shader.uniforms['uSkinOn'] = SKIN_DETAIL.on
    shader.uniforms['uSkinSoot'] = SKIN_DETAIL.soot
    shader.uniforms['uCowl'] = { value: range }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSkin;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${COWL_PARS}`)
      .replace(BEFORE_NORMAL, `${COWL_SURFACE}${BEFORE_NORMAL}`)
  }
  m.customProgramCacheKey = () => `${key()}:cowl`
}

const FRAME_PARS = `
varying vec3 vSkin;
uniform highp sampler2DArray uDetail;
uniform float uSkinOn;
uniform vec3 uFrameUnder;
`

/**
 * 窗框的漆：大片的褪色、順著氣流的細髒污、磨掉的小碎片。框條只有幾公分寬，花紋的尺寸比機身的小，
 * 深淺才會在同一根框條上看得出來。碎片在看不清的距離淡掉，遠處不會閃
 */
const FRAME_SURFACE = `
if (uSkinOn > 0.5) {
  vec3 pb = max(fwidth(vSkin), vec3(1.0e-4));
  float seen = 1.0 - smoothstep(0.01, 0.05, max(pb.x, max(pb.y, pb.z)));
  float round = 0.7 * atan(abs(vSkin.x), vSkin.y) + abs(vSkin.x) - vSkin.y + 0.3 * vSkin.x;
  float fade = texture(uDetail, vec3(round / 2.3 + 0.17, vSkin.z / 3.1, ${G}), 3.0).b * 2.0 - 1.0;
  float fine = texture(uDetail, vec3(round / 1.9, vSkin.z / 5.2 + 0.4, ${G}), 1.0).b * 2.0 - 1.0;
  float grain = texture(uDetail, vec3(round / 0.9, vSkin.z / 0.9, ${G})).b * 2.0 - 1.0;
  vec3 col = diffuseColor.rgb * (1.0 + 0.26 * fade + 0.1 * fine);
  float grey = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(grey), clamp(0.1 + 0.2 * fade, 0.0, 0.3));
  float dirt = smoothstep(0.2, 0.8, -fine) * 0.22;
  col *= 1.0 - dirt;
  float chip = smoothstep(0.62, 0.74, grain + 0.2 * fade) * 0.55 * seen;
  diffuseColor.rgb = mix(max(col, vec3(0.0)), uFrameUnder, chip);
  roughnessFactor = clamp(roughnessFactor - 0.22 * fade + 0.15 * fine + 0.2 * dirt, 0.2, 1.0);
}
`

/** 窗框的漆面。`under` 是漆磨掉露出來的顏色；掛在 `registerReflective` 之後 */
export function installFramePaint(m: MeshStandardMaterial, under: number): void {
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey.bind(m)
  const color = new Color(under)
  m.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms['uDetail'] = groundDetailUniforms(4)['uDetail']!
    shader.uniforms['uSkinOn'] = SKIN_DETAIL.on
    shader.uniforms['uFrameUnder'] = { value: color }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSkin;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAME_PARS}`)
      .replace(BEFORE_NORMAL, `${FRAME_SURFACE}${BEFORE_NORMAL}`)
  }
  m.customProgramCacheKey = () => `${key()}:frame`
}
