import {
  AddEquation, CustomBlending, Float32BufferAttribute, FloatType, GLSL3, HalfFloatType, InstancedBufferGeometry, LinearFilter, Matrix3, Mesh, NearestFilter,
  OneFactor, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget, type Camera, type IUniform, type Texture, type WebGLRenderer,
} from 'three'
import { NOISE_SIZE } from './smokeVolumeData'

/**
 * 黑煙柱的煙朵先壓成一張跟畫面一樣大的圖：每個像素存「總共多濃、多亮、離鏡頭多遠」，`smokeVolume` 的視線走到那個距離再把它貼上去。
 * 疊了幾十朵時，每一朵只走自己那一小段，前面已經看不透的就不走，成本不會隨疊幾層往上翻。
 *
 * 每一朵是一片剛好框住它的長方形，用相加的方式畫，不必排先後。誰擋誰分兩趟決定：
 * 1. `thickMaterial`：各朵沿視線的濃度怎麼分布，存成總量與距離的一到四次方和。解析度減半，只取大塊的起伏；
 * 2. `sheetMaterial`：從那五個數推出「這一朵之前的煙擋掉多少光」（`leftAt`），照它決定這一朵的明暗佔多少份量，幾乎全被擋掉的不走。
 * 分布要從真正的煙量；拿包住煙的球當前緣的話，球的邊會在後面的煙上切出一圈痕跡。
 */

/** `cull` 是前面擋到只剩多少光就不走；`over` 是推估擋光時自己那一份算多少（0 偏亮、1 偏暗）；`steps` 是還沒碰到煙時一朵走幾步；
 *  碰到煙之後一步至少 `voxel` 格、`pixels` 個像素寬：太粗的話近看會有一條一條的紋 */
const LAY = { cull: 0.004, over: 0.25, steps: 8, voxel: 1.3, pixels: 2.5 } as const

/** `spans` 是 `uReach` 有幾個 vec4、`frames` 一種煙有幾格時間、`kind` 煙朵是第幾種煙、`density` 濃度資料的邊長；
 *  `reading`、`placing` 是讀資料與轉到煙自己座標的那幾支 GLSL 函式；`texels` 是清單一列幾格 */
interface SheetDeps {
  uniforms: Record<string, IUniform>; reading: string; placing: string
  spans: number; frames: number; kind: number; density: number; texels: number
}

export function createSmokeSheet(d: SheetDeps) {
  const own = {
    uFrom: { value: 0 }, uTanF: { value: new Vector2() }, uTurnF: { value: new Matrix3() }, uFull: { value: new Vector2() },
    /** 一格蓋住畫面幾個像素：第一趟 4、第二趟 2 */
    uWide: { value: 2 },
    /** 畫面佔這張圖的幾分之幾：邊長除不盡時圖會大一點。`uPart` 是第二趟讀第一趟的圖用的 */
    uShown: { value: new Vector2(1, 1) }, uPart: { value: new Vector2(1, 1) },
    /** 最近與最遠的煙離鏡頭多遠，距離換成 −1～1 才存得準 */
    uSpan: { value: new Vector2(1, 2) },
    uThick: { value: null as Texture | null }, uWhere: { value: null as Texture | null },
    uK: { value: LAY.steps as number }, uCull: { value: LAY.cull as number }, uOver: { value: LAY.over as number }, uBias: { value: 0 }, uFine: { value: new Vector2(LAY.voxel, LAY.pixels) },
  }
  /** 給貼上去的那支著色器：總濃度與朝哪一面，以及份量、照到太陽多少、照到天空多少、距離（都乘了份量） */
  const uniforms = { uLaid: { value: false }, uSheetThick: { value: null as Texture | null }, uSheetLook: { value: null as Texture | null } }
  // 球投影出來的外框逐軸算切線；鏡頭在球裡或球跨過鏡頭平面時蓋滿整張
  const vertexShader = `
      uniform highp sampler2D uList; uniform int uFrom; uniform mat3 uTurnF; uniform vec2 uTanF; uniform vec2 uShown;
      flat out int row;
      void main() {
        row = uFrom + gl_InstanceID;
        vec4 ball = texelFetch(uList, ivec2(7, row), 0);
        vec3 v = transpose(uTurnF) * (ball.xyz - cameraPosition);
        float R = ball.w * 1.02, far = dot(v, v);
        if (far < R * R * 1.7 || -v.z < R + 1.0) { gl_Position = vec4(position.xy, 0.0, 1.0); return; }
        vec2 lo, hi;
        for (int i = 0; i < 2; i++) { float x = v[i], z = -v.z, d = z * z - R * R, k = R * sqrt(max(x * x + d, 0.0)); lo[i] = (x * z - k) / d; hi[i] = (x * z + k) / d; }
        vec2 at = mix(lo, hi, position.xy * 0.5 + 0.5) / uTanF;
        gl_Position = vec4((at * 0.5 + 0.5) * uShown * 2.0 - 1.0, 0.0, 1.0);
      }`
  const head = `precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2D;
      flat in int row; uniform sampler2D uList; uniform mat3 uTurnF; uniform vec2 uTanF; uniform vec2 uFull; uniform vec2 uCorner; uniform float uWide; uniform vec2 uSpan; uniform int uK;
      uniform sampler3D uDensity; uniform sampler3D uLight; uniform sampler3D uTallDensity; uniform sampler3D uTallLight; uniform sampler3D uNoise; uniform vec3 uSun; uniform float uRoll; uniform float uShift; uniform float uPixel;
      uniform vec4 uReach[${d.spans}]; uniform vec4 uMiddle[${d.spans}]; uniform float uSolid[6]; uniform float uRelief[6]; uniform float uDepth[6];
      #define tap(s, c) textureLod(s, c, 0.0)
      ${d.reading}
      ${d.placing}
      vec2 dot2() { return gl_FragCoord.xy * uWide + (uWide < 3.0 ? uCorner - 0.5 : vec2(0.0)); }
      float deep(float t) { return clamp(log(max(t, 1e-3) / uSpan.x) / log(uSpan.y / uSpan.x), 0.0, 1.0) * 2.0 - 1.0; }`
  // 兩趟共用：這條視線在這一朵裡從哪走到哪，只走真正有煙的盒子
  const enter = `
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
        float f0 = floor(state.x + 1e-3), f1 = min(f0 + 1.0, ${d.frames - 1}.0), m = clamp(state.x - f0, 0.0, 1.0);
        int i0 = ${d.frames * d.kind} + int(f0), i1 = ${d.frames * d.kind} + int(f1);
        float r0 = reachAt(i0), r1 = reachAt(i1), rr = mix(r0, r1, m), c0 = middleAt(i0), c1 = middleAt(i1), c = mix(c0, c1, m);
        vec2 grow = vec2(rr / r0, rr / r1), lift = 0.5 - 0.5 * grow + 0.5 * vec2(c - c0, c - c1) / vec2(r0, r1);
        float unit = 1.0 / (${d.density}.0 * length(k)), hop = max((t1 - t0) / float(uK), 1.6 * unit), roll = uRoll * state.w;`
  const adding = {
    glslVersion: GLSL3, depthTest: false, depthWrite: false, transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendEquation: AddEquation,
    uniforms: { ...d.uniforms, ...own }, vertexShader,
  } as const
  const thickMaterial = new ShaderMaterial({ ...adding, fragmentShader: `${head}
      layout(location = 0) out vec4 oThick; layout(location = 1) out vec4 oWhere;
      void main() {
        ${enter}
        float t = t0 + hop * 0.5, tau = 0.0; vec4 sum = vec4(0.0);
        for (int i = 0; i < 24; i++) {
          if (t > t1 || tau > 8.0) break;
          vec3 q = e + k * t; vec4 n = tap(uNoise, q * 2.6 + turn.w - vec3(0.0, roll, 0.0)); vec3 w = q + (n.rgb - 0.5) * 0.045;
          float raw = mix(smokeAt(${d.kind}, f0, w * grow.x + vec3(0.0, lift.x, 0.0)).r, smokeAt(${d.kind}, f1, w * grow.y + vec3(0.0, lift.y, 0.0)).r, m), bite = (0.05 + 0.50 * state.y) * (0.45 * n.a + 0.275) * 1.4, dens = max(0.0, raw - bite) / (1.0 - min(bite, 0.9));
          float own = -log(1.0 - min(dens * dens * uSolid[${d.kind}], 0.98)) * hop / unit, z = deep(t);
          tau += own; sum += own * vec4(z, z * z, z * z * z, z * z * z * z); t += hop;
        }
        if (tau < 1e-4) discard;
        float scale = -log(max(1.0 - state.z * (1.0 - exp(-tau)), 1e-4)) / tau;
        oThick = vec4(tau * scale, 0.0, 0.0, 0.0); oWhere = sum * scale;
      }` })
  // 沒碰到煙大步走；一碰到就退回上一步改小步（`met` 是碰到的地方，走過它之後連續幾步沒煙才放大，不然會原地來回，步數用完留下破洞）。
  // `face` 是這裡從哪個方向來的光會比較亮（轉回世界的方向，越長差越多），爆炸的閃光照它分出亮面與暗面。
  // 整朵變淡用 `state.z`：這條視線穿過整朵之後剛好剩那麼淡
  const sheetMaterial = new ShaderMaterial({ ...adding, fragmentShader: `${head}
      uniform sampler2D uThick; uniform sampler2D uWhere; uniform float uCull; uniform float uOver; uniform float uBias; uniform vec2 uFine; uniform vec2 uPart;
      layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
      float total; vec4 b;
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
        ${enter}
        vec2 uv = dot2() / uFull * uPart; total = textureLod(uThick, uv, 0.0).r;
        b = textureLod(uWhere, uv, 0.0) / max(total, 1e-6); b = mix(b, vec4(0.0, 0.375, 0.0, 0.375), uBias);
        if (leftAt(t0) < uCull) discard;
        ivec2 spot = ivec2(gl_FragCoord.xy); vec3 toSun = normalize(dived(turned(uSun, turn), dive));
        float jitter = fract(float((spot.x & 1) * 2 + ((spot.x + spot.y) & 1)) * 0.25 + 0.125 + uShift);
        float fineHop = min(hop, max(uFine.x * unit, uFine.y * t0 * uPixel)), tau = 0.0, left = 1.0, t = t0 + hop * jitter; vec3 mine = vec3(0.0), face = vec3(0.0); float met = 0.0; int blank = 0; bool slow = false;
        for (int i = 0; i < 48; i++) {
          if (t > t1 || tau > 4.0) break;
          vec3 q = e + k * t; vec4 n = tap(uNoise, q * 2.6 + turn.w - vec3(0.0, roll, 0.0)); vec3 w = q + (n.rgb - 0.5) * 0.045;
          float raw = mix(smokeAt(${d.kind}, f0, w * grow.x + vec3(0.0, lift.x, 0.0)).r, smokeAt(${d.kind}, f1, w * grow.y + vec3(0.0, lift.y, 0.0)).r, m), pace = slow ? fineHop * (1.0 + 0.6 * tau) : hop;
          if (raw > 0.02) {
            blank = 0;
            if (!slow && fineHop < 0.7 * hop) { slow = true; met = t; t = max(t - hop, t0) + fineHop * jitter; continue; }
            float coarse = log2(max(max(t * uPixel, 0.5 * pace) / unit * ${(7 * NOISE_SIZE / d.density).toFixed(3)}, 0.01));
            vec4 fine = textureLod(uNoise, q * 7.0 - turn.w - vec3(0.0, 2.2 * roll, 0.0), coarse);
            float bite = (0.05 + 0.50 * state.y) * (0.45 * n.a + 0.55 * fine.a) * 1.4, dens = max(0.0, raw - bite) / (1.0 - min(bite, 0.9));
            if (dens > 0.004) {
              float own = -log(1.0 - min(dens * dens * uSolid[${d.kind}], 0.98)) * pace / unit;
              vec3 l = m < 0.5 ? w * grow.x + vec3(0.0, lift.x, 0.0) : w * grow.y + vec3(0.0, lift.y, 0.0);
              float fr = m < 0.5 ? f0 : f1;
              vec4 g = lightAt(${d.kind}, fr, l);
              float lit = clamp(g.r + 2.0 * (toSun.x * (g.g - 0.5) + toSun.z * (g.a - 0.5)) + max(toSun.y, 0.0) * (g.b - g.r), 0.0, 1.0);
              float s2d = tau > 1.5 ? raw : smokeAt(${d.kind}, fr, l + toSun * ${(5.5 / d.density).toFixed(5)}).r, s1d = mix(raw, s2d, 0.3);
              float hollow = exp(-uRelief[${d.kind}] * (2.5 * s1d * s1d + 6.5 * s2d * s2d)), depth = uDepth[${d.kind}];
              lit = min(1.0, (0.15 + 1.1 * hollow) * mix(lit, 1.0, 0.25 * (1.0 - depth)));
              lit = mix(lit, 3.5 * lit * lit, depth);
              float rim = smoothstep(0.25, 0.9, (g.r + 0.6 * exp(-3.0 * raw)) / 1.3), behind = max(0.0, dot(toSun, -normalize(k)));
              lit *= mix(1.0, 0.25 + 0.9 * rim * rim, behind);
              float a = 1.0 - exp(-own);
              mine += left * a * vec3(lit, (0.35 + 0.65 * hollow) * mix(1.0, 0.3 + 0.7 * rim, behind) * (0.15 + 0.85 * g.b * g.b), t); face += left * a * vec3(2.0 * (g.g - 0.5), g.b - g.r, 2.0 * (g.a - 0.5)); left *= 1.0 - a; tau += own;
            }
          } else if (slow && ++blank > 3 && t > met) { slow = false; blank = 0; }
          t += pace;
        }
        if (tau < 1e-4) discard;
        float cover = 1.0 - left, scale = -log(max(1.0 - state.z * cover, 1e-4)) / tau; mine /= max(cover, 1e-4); face /= max(cover, 1e-4);
        float share = 64.0 * cover * state.z * max(leftAt(mine.z), 1e-4);
        o0 = vec4(tau * scale, share * turned(dived(face, vec2(dive.x, -dive.y)), vec4(turn.x, -turn.y, turn.zw))); o1 = share * vec4(1.0, mine.xy, mine.z * 0.01);
      }` })
  const quads = new InstancedBufferGeometry()
  quads.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const mesh = new Mesh(quads, thickMaterial), scene = new Scene(), ahead = new Vector3()
  mesh.frustumCulled = false
  scene.add(mesh)
  let thick: WebGLRenderTarget | null = null
  const sheet = new WebGLRenderTarget(1, 1, { count: 2, depthBuffer: false, type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter })
  return {
    uniforms,
    /** 取樣粗細照檔次放大 */
    refine(ratio: number): void { own.uFine.value.set(LAY.voxel * ratio, LAY.pixels * ratio) },
    /** 畫清單 `data` 第 `from` 列起的 `count` 朵；`width`、`height` 是煙那張小圖的大小。沒有煙朵時也要呼叫，不然會貼出上一次留下的圖 */
    lay(renderer: WebGLRenderer, camera: Camera, eye: Vector3, data: Float32Array, from: number, count: number, width: number, height: number): void {
      uniforms.uLaid.value = count > 0
      if (count === 0) return
      if (thick === null) {
        // 四次方和要全精度才準；不支援的裝置用半精度，把分布抹開一點，前後會混得比較柔
        const whole = renderer.extensions.has('EXT_float_blend') && renderer.extensions.has('OES_texture_float_linear')
        thick = new WebGLRenderTarget(1, 1, { count: 2, depthBuffer: false, type: whole ? FloatType : HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter })
        own.uBias.value = whole ? 3e-5 : 2e-3
      }
      const e = camera.projectionMatrix.elements, w = Math.ceil(width / 2), h = Math.ceil(height / 2)
      thick.setSize(w, h); sheet.setSize(width, height)
      own.uFrom.value = from; own.uTanF.value.set(1 / e[0]!, 1 / e[5]!); own.uTurnF.value.setFromMatrix4(camera.matrixWorld); own.uFull.value.set(width * 2, height * 2)
      camera.getWorldDirection(ahead)
      let near = Infinity, far = 1
      for (let i = 0; i < count; i++) {
        const o = (from + i) * d.texels * 4 + 28, r = data[o + 3]!
        const z = (data[o]! - eye.x) * ahead.x + (data[o + 1]! - eye.y) * ahead.y + (data[o + 2]! - eye.z) * ahead.z
        near = Math.min(near, z - r); far = Math.max(far, z + r)
      }
      near = Math.max(near, 1); own.uSpan.value.set(near, Math.max(far, near * 1.5))
      quads.instanceCount = count
      own.uPart.value.set(width / (2 * w), height / (2 * h))
      own.uWide.value = 4; own.uShown.value.copy(own.uPart.value); own.uThick.value = own.uWhere.value = null
      mesh.material = thickMaterial; renderer.setRenderTarget(thick); renderer.render(scene, camera)
      own.uWide.value = 2; own.uShown.value.set(1, 1); own.uThick.value = thick.textures[0]!; own.uWhere.value = thick.textures[1]!
      mesh.material = sheetMaterial; renderer.setRenderTarget(sheet); renderer.render(scene, camera)
      uniforms.uSheetThick.value = sheet.textures[0]!; uniforms.uSheetLook.value = sheet.textures[1]!
    },
  }
}
