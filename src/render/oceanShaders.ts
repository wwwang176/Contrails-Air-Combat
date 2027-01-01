import { FOAM_NOISE_GLSL } from './foamNoise'
import { FOAM_FAR, ROCK_HEX, SHORE_FOAM_COLOR, SHORE_FOAM_GLSL, SHORE_FOAM_OPACITY, WET_TINT } from './shoreFoam'
import { ROCK_FROM, ROCK_FULL } from './shoreProfile'
import { Color } from 'three'
import { WAVES } from '../core/oceanWaves'

const ROCK = new Color(ROCK_HEX)

/** 最長那道波的波長，m。著色器的早退用 —— 見 `oceanWaveHeight`。 */
const LONGEST_WAVE = WAVES.reduce((a, w) => (w.wavelength > a ? w.wavelength : a), 0)

/**
 * 浪高函式的本體。`slope` = false：`oceanWaveHeight`，只回浪高；true：`oceanWave`，回
 * (浪高, x 方向坡度, z 方向坡度)，頂點法線用。**兩支由同一段字串產生**，浪高的算式不會漂開。
 *
 * 坡度是浪高對座標的導數，含座標扭曲與浪高包絡；隨距離淡出的那一份變化很慢，不計。它只跟位置
 * 有關、與網格無關，所以兩層網格共用的頂點法線相同
 */
const waveGlsl = (slope: boolean): string => /* glsl */ `
  ${slope ? 'vec3 oceanWave' : 'float oceanWaveHeight'}(vec2 rawXZ, float vCell) {
    // 格子粗過最長那道波就一定是平的，先收
    if (vCell >= ${LONGEST_WAVE.toFixed(1)} * uVertFadeHi) return ${slope ? 'vec3(0.0)' : '0.0'};
    vec2 p = rawXZ + oceanWarp(rawXZ, uTime);
    float envG = oceanEnvField(rawXZ, uTime);
    float h = 0.0;${slope ? `
    vec2 grad = vec2(0.0);
    // 扭曲後的座標對原座標的導數，一欄一個方向
    float wt = uTime * uWarpSpd;
    mat2 bend = mat2(
      1.0 + cos(rawXZ.x * uWarp2.y - wt * uWarp2.y + 1.7) * uWarp2.x * uWarp2.y,
      cos(rawXZ.x * uWarp.z - wt * uWarp.z) * uWarp.x * uWarp.z,
      cos(rawXZ.y * uWarp.y + wt * uWarp.y) * uWarp.x * uWarp.y,
      1.0 + cos(rawXZ.y * uWarp2.z + wt * uWarp2.z + 4.1) * uWarp2.x * uWarp2.z);
    vec2 envA = vec2(rawXZ.x * uEnv.y + wt * uEnv.y, rawXZ.y * uEnv.z - wt * uEnv.z * 0.7);
    vec2 envGrad = vec2(cos(envA.x) * sin(envA.y) * uEnv.y, sin(envA.x) * cos(envA.y) * uEnv.z)
      * 0.5 * (1.0 - uEnvLo) * uEnv.x;` : ''}
    for (int i = 0; i < ${WAVES.length}; i++) {
      float k = 6.28318530718 / uWaveLen[i];
      float lod = 1.0 - smoothstep(
        uWaveLen[i] * uVertFadeLo, uWaveLen[i] * uVertFadeHi, vCell);
      float amp = uWaveAmp[i] * oceanEnv(envG, float(i)) * lod;
      float phase = k * dot(uWaveDir[i], p) - uWaveSpd[i] * k * uTime;
      h += amp * sin(phase);${slope ? `
      // 網格用直線接起來的面比真正的坡度緩，格子越粗差越多；不壓的話遠處的浪紋比網格的起伏還強
      float chord = 0.5 * k * vCell;
      grad += amp * cos(phase) * k * (sin(chord) / chord) * (uWaveDir[i] * bend)
        + uWaveAmp[i] * lod * sin(phase) * cos(envG * uEnv.x + float(i) * 2.399963) * envGrad;` : ''}
    }
    return ${slope ? 'vec3(h, grad)' : 'h'};
  }
`

/**
 * 頂點與片段共用的宣告。兩個材質都要。
 *
 * 【為什麼波高是一支函數而不是兩段抄寫】頂點著色器要它算位移、片段著色器要它
 * 算面重心的高度（白點的浪峰偏置吃那一個）。兩份會漂開，而漂開的症狀是
 * 「白點跑到浪谷去」—— 沒有任何測試守得住。
 */
/**
 * 浪高：頂點位移用的那一支 `oceanWaveHeight` 與它要的 uniform 與函數。**海面與貼著
 * 海面的東西（船的航跡）共用這一段** —— 兩份會漂開，漂開的症狀是航跡被浪蓋掉或浮起來。
 * uniform 的物件由 `Ocean.heightUniforms` 給，同一組、同一個 uTime。
 */
export const OCEAN_HEIGHT_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec2 uOrigin;
  uniform vec2 uWaveDir[${WAVES.length}];
  uniform float uWaveAmp[${WAVES.length}];
  uniform float uWaveLen[${WAVES.length}];
  uniform float uWaveSpd[${WAVES.length}];
  uniform vec3 uWarp;   // x: 振幅 m, y: 波數 A, z: 波數 B
  uniform float uWarpSpd;
  uniform vec3 uWarp2;  // x: 振幅 m, y: 波數 A, z: 波數 B
  uniform vec3 uEnv;    // x: 展幅, y: 波數 A, z: 波數 B
  uniform float uEnvLo;
  uniform float uBaseCell;
  uniform float uInvHalfSeg;
  uniform float uVertFadeLo;
  uniform float uVertFadeHi;

  // 座標扭曲。**與 ocean.ts 的 waveWarp 必須逐字相同** —— 那是 CPU 的
  // 那一份，水柱與殘骸入水讀它。設計理由見 WAVE_WARP_AMP 與 WAVE_WARP2_AMP。
  vec2 oceanWarp(vec2 p, float time) {
    float t = time * uWarpSpd;
    return vec2(
      sin(p.y * uWarp.y + t * uWarp.y) * uWarp.x
        + sin(p.x * uWarp2.y - t * uWarp2.y + 1.7) * uWarp2.x,
      sin(p.x * uWarp.z - t * uWarp.z) * uWarp.x
        + sin(p.y * uWarp2.z + t * uWarp2.z + 4.1) * uWarp2.x
    );
  }

  // 浪高包絡的底層場，值域 [-1, 1]。**與 waveEnvField 必須逐字相同**
  float oceanEnvField(vec2 p, float time) {
    float t = time * uWarpSpd;
    return sin(p.x * uEnv.y + t * uEnv.y) * sin(p.y * uEnv.z - t * uEnv.z * 0.7);
  }

  // 第 i 道波的振幅倍率。**與 waveEnv 必須逐字相同**
  float oceanEnv(float g, float i) {
    float u = 0.5 + 0.5 * sin(g * uEnv.x + i * 2.399963);
    return uEnvLo + (1.0 - uEnvLo) * u;
  }

  /**
   * 這裡的格子多大。**由離中心的距離推得，不是查這個頂點屬於第幾層** ——
   * 兩層交界上同一點兩層算出同一個值，淡出量因此逐位元一致，交界不會有高低差。
   */
  float oceanVCell(vec2 local) {
    return max(uBaseCell, length(local) * uInvHalfSeg);
  }

  /**
   * 未位移座標 rawXZ 處的浪高。vCell 決定哪幾道波在這裡還表現得出來。
   *
   * 【網格表現不出來的波，從幾何裡拿掉】見 OCEAN_VERT_FADE_LO。上界 0.5 是
   * Nyquist（格子＝半波長），是硬上限不是美學選擇。
   */
${waveGlsl(false)}
`

/** 近海頂點法線用的 `oceanWave`；接在 `OCEAN_HEIGHT_GLSL` 之後 */
export const OCEAN_SLOPE_GLSL = waveGlsl(true)

export const SPARKLE_COMMON = /* glsl */ `
${OCEAN_HEIGHT_GLSL}
  uniform vec3 uSunDirection;
  uniform float uCrestBias;   // 見 SPARKLE_CREST_BIAS
  uniform float uCrestRef;
  uniform float uSigmaBase;
  uniform float uSigmaTail;
  uniform float uTailWeight;
  uniform float uDimLo;
  uniform float uDimHi;
  uniform float uDimFloor;
  uniform float uDensity;
  uniform float uSparkleStrength;
  uniform float uGlowSea;
  uniform float uEnvelopePow;
  uniform float uFaceLift;
  uniform sampler2D uShoreMap;
  uniform float uShoreExtent;   // size × cell：第 col 個 texel 的中心在 (col + 0.5) / size
  uniform float uShoreCell;
  uniform float uPMax;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyZenith;
  uniform float uSkyPower;
  uniform float uReflectF0;
  uniform float uReflectStrength;
  uniform float uHalfSeg;
  uniform float uMaxLevel;
  uniform float uMorphStart;
  uniform float uSnap;
  uniform vec2 uCenter;   // 相機的水平位置，不吸附
  uniform float uShadeGain;
  uniform float uAttenNear;
  uniform float uAttenFar;
  uniform float uFarDim;
  uniform float uFadeStart;
  uniform float uFadeEnd;
  uniform float uAerialHi;
  uniform float uAerialLo;
  uniform float uAerialStrength;
  uniform vec3 uHorizonColor;
  uniform vec3 uTrailColor;
  uniform sampler2D uShipTrail;
  uniform sampler2D uShipDetail;
  uniform vec3 uTrailArea;
  uniform vec3 uDetailArea;
  uniform sampler2D uTerrainH;
  uniform vec3 uSeaBed;
  uniform float uFoamAngle;
  uniform float uFoamTwinkle;
  uniform float uFoamClump;
  uniform float uFoamFill;
  uniform float uGlintTilt;
  uniform float uGlintFill;
  uniform float uFoamDepth;
  uniform float uFoamGrain;
  varying vec3 vOceanWorld;
  varying float vOceanHeight;   // 浪高；遠海是 0，不是遠海那片網格的高度

  /**
   * 格距 cell 那一層在世界座標 world 處要往外一層過渡多少：0 = 自己，1 = 完全
   * 是外一層。見 OCEAN_MORPH_START。
   *
   * 【量的是離相機的距離，不是離吸附中心】吸附中心每 OCEAN_SNAP 跳一次，以它
   * 為準的話過渡量會跟著跳。以相機為準是連續的；終點再往內留半個吸附距離，
   * 所以不論中心跳到哪裡，走到這一層的外緣時都已經拉滿。
   *
   * 【最外一層不過渡】外面是平的遠海，沒有更粗的一層
   */
  float oceanMorph(float cell, vec2 world) {
    if (cell > uBaseCell * exp2(uMaxLevel) * 0.75) return 0.0;
    float ringHalf = cell * uHalfSeg;
    vec2 d = abs(world - uCenter);
    return smoothstep(uMorphStart * ringHalf, ringHalf - 0.5 * uSnap, max(d.x, d.y));
  }

  /**
   * 【不用 sin 型的 hash】fract(sin(dot(p, k)) * 43758.5) 在大座標下會壞：
   * 格號到 10⁴ 時 sin 的引數約 4×10⁶，而 float32 在那裡的 ulp 是 0.25 ——
   * 引數本身已經量化，輸出會出現規則結構而不是噪聲。這一版（Hoskins）
   * 全程只用 fract 與乘法，不吃三角函數的相位精度。
   */
  float oceanHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  // 固定世界座標與格距決定每個小三角的身分。鏡頭只影響反射角與層間權重。
  float oceanGlint(vec2 xz, float cell, vec3 normalW, vec3 halfW, float density, float gain) {
    vec2 q = xz / cell;
    vec2 f = fract(q);
    vec2 id = floor(q) + 0.5 * step(1.0, f.x + f.y);
    float seed = oceanHash(id + vec2(41.7, 13.1));
    float phase = oceanHash(id + vec2(23.9, 61.3));
    float rate = 0.6 + 0.8 * oceanHash(id + vec2(7.9, 37.1));
    float cycle = phase + uTime * uFoamTwinkle * rate;

    // 微面連續擺動。只在亮度包絡回到零時換下一次閃光的機率樣本。
    vec2 tilt = sin(vec2(2.7, 3.8) * cycle + vec2(seed, phase) * 6.2831853);
    vec3 n = normalize(normalW + vec3(tilt.x, 0.0, tilt.y) * uGlintTilt);
    float delta = 1.0 - clamp(dot(n, halfW), 0.0, 1.0);
    float alignment = mix(exp(-delta / (uSigmaBase * uSigmaBase)),
      exp(-delta / (uSigmaTail * uSigmaTail)), uTailWeight);
    float p = min(alignment * density * (1.0 + gain * smoothstep(0.01, 0.45, alignment)), uPMax);
    float k = floor(cycle);
    float roll = oceanHash(vec2(seed * 512.0 + k, seed * 731.0 - k * 1.3));
    // 視線掃過反射角時柔化亮滅門檻，避免單幀跳到全亮。
    float width = max(0.00001, 0.3 * p);
    float visible = p > 0.0 ? smoothstep(roll - width, roll + width, p) : 0.0;
    float strength = mix(0.52, 1.0, smoothstep(0.0, 0.38, alignment));
    return visible * strength * pow(max(sin(fract(cycle) * 3.14159265), 1e-6), uEnvelopePow);
  }

${FOAM_NOISE_GLSL}
${SHORE_FOAM_GLSL}
  /**
   * 海床在 uv 處的高度與兩個方向的高差（每格）。**與地面網格切成同樣的兩個三角形**
   * （buildGroundRect，對角線是 tx + tz = 1）。貼圖自己的內插是曲面，岸線會差到十幾公尺，
   * 而且一格只分 256 階，水邊是一格一格的鋸齒
   */
  vec3 seabedAt(vec2 uv) {
    int last = textureSize(uTerrainH, 0).x - 1;
    vec2 q = clamp(uv * float(last + 1) - 0.5, 0.0, float(last) - 0.001);
    ivec2 c = ivec2(q);
    vec2 t = q - vec2(c);
    float right = texelFetch(uTerrainH, c + ivec2(1, 0), 0).r;
    float below = texelFetch(uTerrainH, c + ivec2(0, 1), 0).r;
    if (t.x + t.y <= 1.0) {
      float corner = texelFetch(uTerrainH, c, 0).r;
      vec2 d = vec2(right, below) - corner;
      return vec3(corner + dot(d, t), d);
    }
    float corner = texelFetch(uTerrainH, c + 1, 0).r;
    vec2 d = corner - vec2(below, right);
    return vec3(corner - dot(d, 1.0 - t), d);
  }

  // 泡沫的細顆粒，航跡、浪頭白沫、岸邊碎浪共用。p 是水面座標（m），pixel 是一個像素
  // 蓋住多大一塊水面，warp 把格子推歪。用柔邊的雜訊，不能用硬邊的小格：邊緣會鋸齒跳動，
  // 貼近看是馬賽克。太細的先平均成 0.5，才不會在像素之間閃
  float foamGrain(vec2 p, float pixel, float warp) {
    if (pixel >= 0.6) return 0.5;
    float speck = pixel < 0.17
      ? mix(foamNoise(p.yx / 0.17 + 3.0 * warp), 0.5, smoothstep(0.04, 0.17, pixel)) : 0.5;
    // 轉一個角度，重複的方向才不會跟大塊的花紋對齊
    const mat2 turn = mat2(0.777, 0.629, -0.629, 0.777);
    return mix(0.55 * foamNoise(turn * p / 0.55 + 2.0 * warp) + 0.45 * speck, 0.5,
      smoothstep(0.14, 0.6, pixel));
  }

`

/**
 * 疊在 `color_fragment` 之後 —— **必須排在 `SPARKLE_FRAGMENT` 之前**。
 *
 * 【四個視線量刻意宣告在 block 外】碎光要用的是同一組值，而兩段都展開在
 * `main()` 裡，宣告在這裡後面就看得到 —— 省一次 length、一次除法、一次
 * normalize。半角向量兩邊**完全相同**：基色拿它對平坦法線（`oceanH.y`），
 * 碎光拿它對波法線（`dot(N, oceanH)`），差別只在跟誰內積。
 *
 * 【順帶擋掉一個靜默失效】若 three 日後把 `color_fragment` 改名，這裡的
 * `.replace()` 會 no-op，四個變數從未宣告，而 `SPARKLE_FRAGMENT` 引用它們
 * —— shader 編譯錯誤，會響。共用視線量把「基色悄悄消失」變成「整片海直接
 * 不編譯」，所以這三處注入不需要另外的防呆。
 *
 * 【為什麼沒有距離守衛】碎光可以在 `uFadeEnd` 之外整段跳過，基色不行：它是
 * 每一個海面像素都要的顏色。代價只有一次 smoothstep 與一次 mix。
 */
export const SEA_DIM_FRAGMENT = /* glsl */ `
  vec3 oceanToEye = cameraPosition - vOceanWorld;
  float oceanDist = length(oceanToEye);
  vec3 oceanV = oceanToEye / max(oceanDist, 1e-4);
  vec3 oceanH = normalize(oceanV + uSunDirection);

  // 大氣透視的量。**在塊外宣告**，因為碎光那段（SPARKLE_FRAGMENT）也要用它
  // 把交界區的白點沖淡。**用仰角 oceanV.y 而不是距離**：只有視線掠向地平線
  // （oceanV.y 小）才融入天空，中遠海保持本色，不會整片糊成霧。見 SEA_AERIAL_HI。
  float oceanAerial = smoothstep(uAerialHi, uAerialLo, oceanV.y) * uAerialStrength;

  {
    // 平坦法線（+Y）下的半角對齊 —— dot(vec3(0, 1, 0), oceanH) 就是
    // oceanH.y。用波法線會讓整片海的顏色跟著浪呼吸，見 SEA_DIM_LO。
    float lit = smoothstep(uDimLo, uDimHi, oceanH.y);
    diffuseColor.rgb *= mix(uDimFloor, 1.0, lit);
    // 【大氣透視不在這裡】它移到 SPARKLE_FRAGMENT 末的**最終色**去 mix ——
    // 在 albedo 融會被 PBR 光照＋高粗糙度去飽和成灰。這裡只留方位漸層。
  }
`

/**
 * 浪高的深淺、碎光、白沫與船的航跡，接在 `SPARKLE_FRAGMENT` 中間。**近海與遠海都用它**，
 * 只吃世界座標，與幾何平不平無關。
 */
const SURFACE_FRAGMENT = /* glsl */ `
    gl_FragColor.rgb *= 1.0 + clamp(vOceanHeight / uCrestRef, -1.0, 1.0) * uFaceLift;

    if (fade > 0.0) {
      // 【遠處的反光要暗下來】霧淡的時段霧不夠壓，碎光自己補這段大氣消光 ——
      // 見 SPARKLE_ATTEN_NEAR。只乘在加法項上，海的基色不受影響。
      float atten = mix(1.0, uFarDim, smoothstep(uAttenNear, uAttenFar, oceanDist));
      // 【霧化區把白面沖淡】遠海融進天空後不該再有清楚的碎光。
      // oceanAerial 在 SEA_DIM_FRAGMENT 算好（排在本段之前）。
      // 【光暈】只推閃到最亮的那幾片（閃爍包絡接近 1），淡的白點不變；全部推的話淡灰的白點
      // 一起變成純白、白點整體變多。uGlowSea 是 glowGain 的編碼值倍率；這裡還是線性，開回
      // 2.4 次方。光暈關著時倍率是 1，乘數恰好是 1.0
      float sparkleLit = 0.0;
      {
        // 格距從 0.125 m 到 64 m，每次只取相鄰兩層。跨越整數級時，
        // 舊的大格就是新的小格，亮點位置、相位和權重都連續。
        float level = clamp(log2(max(oceanDist * uFoamAngle, 0.125)), -3.0, 6.0);
        float cell = exp2(floor(level));
        float blend = smoothstep(0.0, 1.0, fract(level));
        float bias = clamp(vOceanHeight / uCrestRef, -1.0, 1.0);
        float density = uDensity * fade * uGlintFill * max(1.0 + uCrestBias * bias, 0.0);
        float gain = 0.82 * smoothstep(0.55, 2.65, vOceanHeight);
        float fine = oceanGlint(vOceanWorld.xz, cell, oceanNormal, oceanH, density, gain);
        float coarse = blend > 0.0
          ? oceanGlint(vOceanWorld.xz, 2.0 * cell, oceanNormal, oceanH, density, gain) : fine;
        sparkleLit = mix(fine, coarse, blend);
      }

      // 白沫只混合漫射色，不參與下方的碎光與光暈記號。
      if (oceanDist < 8500.0) {
        vec2 xz = vOceanWorld.xz;
        vec2 coastUV = xz / uShoreExtent + 0.5;
        float reach = max(uFoamDepth, 0.01);
        // 群島海床到 -8 m 就變平。外側用離岸圖延伸浪帶，避免浪谷在外海誤觸。
        float coast = textureLod(uShoreMap, coastUV, 0.0).r;
        float ground = -100.0;
        float depth = 100.0;
        float shallow = smoothstep(0.25, 0.72, coast);
        float visibility = fade * (1.0 - oceanAerial) * (1.0 - smoothstep(${FOAM_FAR[0].toFixed(1)}, ${FOAM_FAR[1].toFixed(1)}, oceanDist));
        // 保留現有海面明暗與時段色。淺灘多透出藍綠色，掠射角仍以天空反射為主。
        // 離岸圖低於 0.04 的外海份量是 0，整段跳過，海底高度也不必查
        if (coast > 0.04) {
          vec3 seabed = seabedAt(coastUV);
          ground = seabed.x;
          depth = vOceanWorld.y - ground;
          float shelf = smoothstep(0.04, 0.95, coast);
          float shoal = 1.0 - smoothstep(0.0, 8.0, max(-ground, depth * 0.6));
          float tintWeight = shelf * (0.46 + 0.54 * shoal)
            * smoothstep(0.0, 0.48, oceanV.y) * visibility;
          gl_FragColor.rgb += gl_FragColor.b * vec3(0.01, 1.35, 0.72) * tintWeight;
          // 很淺的地方看得到底。海面不能真的半透明：透明度是光暈的記號（見 sparkleMark）。
          // 底的亮度用這個像素受到的光算，時段與天氣才跟旁邊的沙灘一致
          float clear = exp(-1.7 * max(depth, 0.0)) * visibility;
          if (clear > 0.02) {
            vec3 bed = mix(uSeaBed, vec3(${ROCK.r.toFixed(4)}, ${ROCK.g.toFixed(4)}, ${ROCK.b.toFixed(4)}),
              smoothstep(${ROCK_FROM.toFixed(2)}, ${ROCK_FULL.toFixed(2)}, length(seabed.yz) / uShoreCell)) * ${WET_TINT};
            vec3 light = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(1e-3));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, bed * light, 0.85 * clear);
          }
        }
        float crestMask = smoothstep(1.05, 2.95, vOceanWorld.y);
        if (shallow + crestMask > 0.0) {
          vec2 drift = xz - uTime * vec2(1.3, 0.45);
          float patches = foamNoise(drift / max(uFoamClump, 0.1));
          float detail = foamNoise(drift * 0.51 + patches);
          // 浪頭白沫很薄，顆粒的對比要拉開才碎得開，不然是一抹霧
          float grain = smoothstep(0.22, 0.78, foamGrain(drift / max(uFoamGrain, 0.1), seaPixel, detail));
          detail = mix(detail, 0.5, smoothstep(0.5, 2.0, seaPixel));
          float flecks = 0.38 * patches + 0.3 * detail + 0.32 * grain;

          // 沿主浪方向拉出斷續的細浪頭，實際水面高度決定何時消散。
          float caps = 0.0;
          if (crestMask > 0.0) {
            vec2 along = vec2(xz.x + 0.32 * xz.y - 5.0 * uTime, xz.y);
            float ridge = foamNoise(along / vec2(2.6, 12.0) + 1.15 * patches);
            caps = crestMask * smoothstep(0.65, 0.88, 0.59 * ridge + 0.41 * flecks)
              * (1.0 - 0.78 * smoothstep(400.0, 2800.0, oceanDist));
          }

          float surf = 0.0;
          // 【不在水深 0 停下】遠處的水深與畫面上的岸線差一點點，停在 0 會在岸邊露出一條沒有白沫的
          // 海水。超過岸線的部分在地形底下，由沙灘遮住
          if (shallow > 0.0) {
            // 相位沿海床等深線向淺處走，正相位是浪頭過後的拖尾。
            float bend = foamNoise(xz / 36.0);
            // 浪頭的線用貼圖平滑內插的水深：跟著三角形走會折出稜角
            float phase = -textureLod(uTerrainH, coastUV, 0.0).r / reach * 0.36 + (1.0 - coast) * 2.9 + uTime * 0.21
              + 0.62 * bend + 0.21 * flecks;
            float age = fract(phase + 0.25) - 0.25;
            // 遠看時把浪頭展寬、壓低對比，避免細線在像素間斷續跳動。
            float farSurf = smoothstep(500.0, 2400.0, oceanDist);
            float front = smoothstep(-0.065 - 0.15 * farSurf, 0.0, age)
              * (1.0 - smoothstep(0.0, 0.24 + 0.2 * farSurf, age));
            float breakup = foamNoise(xz / 26.0 + vec2(0.0, uTime * 0.08));
            front *= smoothstep(0.18, 0.56, breakup) * (1.0 - 0.52 * farSurf);
            float broken = smoothstep(0.28, 0.68, flecks);
            // 浪頭到岸邊交給碎泡沫接手：浪頭只有海面畫得出來，不淡掉的話會在岸線上一刀切斷
            front *= smoothstep(0.0, 1.1, depth);
            surf = shallow * max(shoreFoam(xz, -depth, seaPixel, uTime), front * mix(broken, 0.62, farSurf));
          }
          float foam = clamp(max(caps, surf) * uFoamFill, 0.0, 1.0);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, ${SHORE_FOAM_COLOR},
            ${SHORE_FOAM_OPACITY.toFixed(2)} * foam * visibility);
        }
      }
      // 正交遮罩的上方是 -Z。沿用航跡材質的紅色通道，還原原本的近白色。
      if (uTrailArea.z > 0.0) {
        vec2 offset = (vOceanWorld.xz - uTrailArea.xy) * uTrailArea.z;
        if (max(abs(offset.x), abs(offset.y)) < 0.5) {
          float trail = textureLod(uShipTrail, 0.5 + offset * vec2(1, -1), 0.0).r;
          if (uDetailArea.z > 0.0) {
            vec2 local = (vOceanWorld.xz - uDetailArea.xy) * uDetailArea.z;
            float edge = max(abs(local.x), abs(local.y));
            if (edge < 0.5) {
              float fine = textureLod(uShipDetail, 0.5 + local * vec2(1, -1), 0.0).r;
              trail = mix(fine, trail, smoothstep(0.38, 0.5, edge));
            }
          }
          float thick = min(1.0, trail / uTrailColor.r);
          if (thick > 0.004) {
            // 【遮罩只說這裡有多少泡沫】碎成什麼樣子在這裡逐像素算：濃的地方幾乎全白，
            // 越淡門檻越高、只剩零星的塊與顆粒。花紋釘在世界座標上 —— 跟著風或船走的話
            // 看起來整條航跡在水面上滑
            vec2 at = vOceanWorld.xz;
            float clump = foamNoise(at / 7.0 + 0.35 * sin(uTime * 0.25 + at.yx * 0.11));
            float curl = foamNoise(at / 1.9 + 2.5 * clump);
            float grain = foamGrain(at, seaPixel, curl);
            // 再遠整片換回平均的濃淡
            curl = mix(curl, 0.5, smoothstep(0.5, 2.0, seaPixel));
            float bubble = 0.4 * clump + 0.34 * curl + 0.26 * grain;
            float gate = mix(0.82, 0.12, sqrt(thick));
            // 邊緣也跟著放寬，蓋住的水面越大過渡越軟
            float soft = 0.12 + 0.12 * smoothstep(0.1, 1.5, seaPixel);
            float broken = smoothstep(gate - soft, gate + soft, bubble) * mix(0.55, 1.0, thick)
              * mix(0.62, 1.0, smoothstep(0.2, 0.75, 0.6 * curl + 0.4 * grain));
            float foam = mix(broken, thick * 0.85, smoothstep(1.2, 6.0, seaPixel));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uTrailColor, foam * fade);
          }
        }
      }
      float sparkleGlow = 1.0 + (pow( uGlowSea, 2.4 ) - 1.0) * smoothstep(0.85, 1.0, sparkleLit);
      gl_FragColor.rgb += sparkleLit * uSparkleStrength * atten * sparkleGlow
        * (1.0 - oceanAerial) * vec3(1.0, 0.98, 0.94);
      // 【小光暈的記號】推亮的那幾片透明度降到 0：光暈只照小光暈那一組權重疊，不往外擴
      // （見 bloom.ts 的 PREFILTER_FRAGMENT）。起點與推亮相同，推亮從 0 開始，記號切進來時
      // 沒有超過門檻的部分可分，不會跳。光暈關著時倍率是 1，不做記號
      float sparkleMark = uGlowSea > 1.0 ? step(0.85, sparkleLit) : 0.0;
      gl_FragColor.a *= 1.0 - sparkleMark;
    }
`

/** 疊在 `opaque_fragment` 之後（線性空間）。**近海與遠海都用這一段** */
export const SPARKLE_FRAGMENT = /* glsl */ `
  {
    // 視線量在 SEA_DIM_FRAGMENT 就算好了 —— 那一段必須排在這之前。
    float fade = 1.0 - smoothstep(uFadeStart, uFadeEnd, oceanDist);

    // 一個像素蓋住多大一塊水面，m。泡沫的細顆粒照它淡掉，不能照距離：貼著海面看時
    // 視線幾乎是平的，幾十公尺外一個像素就蓋住好幾顆，留著會閃。抗鋸齒只管模型的邊，
    // 管不到這裡。導數不能放在分支裡，所以在這裡先算
    float seaPixel = max(length(dFdx(vOceanWorld.xz)), length(dFdy(vOceanWorld.xz)));

    // 水面法線 = 內插的頂點法線：近海由浪的坡度算出（oceanMaterials 的頂點段），遠海是 +Y
    //
    // 【一定要轉回世界空間】three 的 normal 是 **view space**，而
    // uSunDirection、oceanV、天空反射全部是世界空間。直接用的話漫射與反射
    // 會隨鏡頭旋轉 —— 而且只在某些視角才看得出來。
    //
    // 【為什麼在這裡算而不是在 SEA_DIM_FRAGMENT】那一段接在 color_fragment
    // 之後，而 three 的 normal 要到 normal_fragment_begin 才存在 —— 在那裡
    // 引用它是「undeclared identifier」，整片海不編譯。
    vec3 oceanNormal = normalize(inverseTransformDirection(normal, viewMatrix));

    // 【小波紋】網格最短只畫得出一百多公尺的浪，中間的細節由貼圖補：坡度改明暗與天空
    // 反射，高低改深淺。碎光不吃它 —— 反光的疏密照大浪走
    vec3 ripple = oceanRipple(vOceanWorld.xz);
    vec3 rippleNormal = normalize(oceanNormal - vec3(ripple.x, 0.0, ripple.y) * uRippleSlope);

    // 【暗處】小波紋的法線從沒進過 three 的光照鏈，補一階 Lambert 差 ——
    // 見 SEA_SHADE_GAIN。**必須排在加碎光之前**，否則亮面也會被調暗。
    gl_FragColor.rgb *= 1.0
      + (dot(rippleNormal, uSunDirection) - uSunDirection.y) * uShadeGain;
    gl_FragColor.rgb *= 1.0 + ripple.z * uRippleTint;

${SURFACE_FRAGMENT}
    // ── 天空反射（菲涅耳）──────────────────────────────────────────
    //
    // 【為什麼這是海面最像水的那一項】從飛機上看海，掠射角佔了畫面絕大部分，
    // 而水在掠射角的反射率逼近 1 —— 那時看到的**幾乎全是天空**，不是水體的
    // 顏色。少了這一層，海就是一片死藍的板子，與天空硬碰硬。
    //
    // 【「近深遠淺」是這一段給的，不是大氣透視】SEA_AERIAL_STRENGTH 是 0。
    // 掠射（遠）反射率趨近 1、看到的是天空；俯視（近）F0 = 0.02、看到的是海
    // 自己的深色。**改壞這一段就是把近深遠淺弄掉**，而沒有測試守得住。
    //
    // 【它與碎光是同一件事的兩端】碎光是「反射到太陽」的那一小塊，這裡是
    // 「反射到整片天空」的其餘部分。兩者共用同一條面法線，所以浪的形狀會
    // 同時出現在反光與反射裡。
    //
    // 【Schlick 近似】F = F0 + (1 − F0)(1 − cosθ)⁵，θ 是視線與法線的夾角。
    // 掠射（cosθ → 0）時 F → 1，垂直俯視時 F → F0，也就是幾乎看不到反射、
    // 看到的是海自己的顏色。**那個由近到遠的明暗變化因此是算出來的，不是
    // 調出來的。**
    //
    // 【天空色與 sky.ts 用同一條公式】t = dirY × 0.5 + 0.5 再取冪，見
    // skyColorAt。差別只在方向：那邊是視線，這邊是**反射線**。
    //
    // 【排在大氣透視之前】大氣消光作用在「已經反射出來的光」上，順序反了
    // 就會變成先把海洗淡、再疊上完整強度的天空。
    {
      float cosVN = clamp(dot(rippleNormal, oceanV), 0.0, 1.0);
      float fres = uReflectF0 + (1.0 - uReflectF0) * pow(1.0 - cosVN, 5.0);
      vec3 refl = reflect(-oceanV, rippleNormal);
      float t = clamp(refl.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 skyCol = mix(uSkyHorizon, uSkyZenith, pow(t, uSkyPower));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, skyCol, fres * uReflectStrength);
    }

    // 【大氣透視在最終色，PBR 之後】所以淺色是純淺藍、不會被光照弄灰。
    // 大氣透視是所有海面像素都有，遠海也要。
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonColor, oceanAerial);
  }
`
