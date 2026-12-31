import {
  AddEquation, CustomBlending, Float32BufferAttribute, GLSL3, HalfFloatType, InstancedBufferGeometry, LinearFilter, Matrix3, Mesh, NoBlending,
  OneFactor, Scene, ShaderMaterial, Vector2, Vector3, WebGL3DRenderTarget, type Camera, type IUniform, type WebGLRenderer,
} from 'three'

/**
 * 把一群靠在一起的煙朵先倒進一個立體格子，視線每走一步只問格子一次，不管那裡疊了幾朵。
 *
 * 格子跟著煙一起飄，煙在格子裡幾乎不動，所以一輪可以分好幾幀慢慢倒。三個格子輪流：上一個、現在這個、正在倒的這個。
 * 畫面上是前兩個混在一起，下一輪倒了幾成就混過來幾成：倒完那一刻剛好混滿，煙的形狀才會每一幀都在變，不會一頓一頓。
 */

/** 格子長、高、寬各幾格；最後一個數字是一輪要畫幾層，越多越貴 */
const FINE = [192, 128, 64] as const, COARSE = [128, 88, 44] as const
/** 粗格的一格是細格的幾格。粗格是空的就整格跳過 */
const ROUGH = 4
/** 一輪幾秒、最少與最多分幾幀。FPS 低時一輪的幀數要少，不然混的時間拉長，煙會變糊 */
const CYCLE = 0.1, FEWEST = 2, MOST = 12
/** 離中間那處火多遠以內的火算同一群，m。放大的話格子要跟著變大，一格就粗到看不出形狀 */
const TOGETHER = 130
/** 幾朵以上、來自幾處火才值得用格子；少於 `ENOUGH_LEFT` 朵才收掉，不會在邊界來回換 */
const ENOUGH = 24, ENOUGH_LEFT = 10, ROOTS = 2
/** 另一群要比現在這一群值得幾倍才換過去 */
const BETTER = 1.6
/** 一格的邊長最小幾公尺、一級差幾倍。只取固定的幾級、起點對齊整格，前後兩個格子才疊得準 */
const FINEST = 0.6, NOTCH = 1.12
/** 主軸偏離煙的走向多少（餘弦）才重新轉正 */
const STRAIGHT = 0.96

/** 格子需要知道的一朵煙 */
export interface JarPuff { readonly at: Vector3; readonly root: number; jar: number; next: number; fresh: boolean }

/** 倒煙的著色器要用的資料：貼圖、每一團的表、GLSL 裡取資料的函式與把取樣點換到某一團裡的那一段 */
export interface JarSource { readonly uniforms: Record<string, IUniform>; readonly head: string; readonly body: string; readonly columns: number }

/** 視線那支著色器要貼進去的宣告 */
export const JAR_HEAD = `
  uniform highp sampler3D uJar; uniform highp sampler3D uJarWas; uniform highp sampler3D uJarRough; uniform bool uJarOn; uniform bool uJarWasOn; uniform float uJarMixed; uniform float uJarStep;
  uniform vec3 uJarAt; uniform vec3 uJarSize; uniform vec2 uJarTurn; uniform vec3 uJarRooms; uniform mat3 uJarBack; uniform vec3 uJarShift; uniform vec3 uJarDrift; uniform vec3 uJarFlow;
  vec3 jarred(vec3 p) { return vec3(uJarTurn.x * p.x + uJarTurn.y * p.z, p.y, uJarTurn.x * p.z - uJarTurn.y * p.x); }
  vec4 jarAt(vec3 u) {
    vec4 now = textureLod(uJar, u, 0.0);
    return uJarMixed > 0.999 ? now : mix(uJarWasOn ? textureLod(uJarWas, uJarBack * u + uJarShift, 0.0) : vec4(0.0), now, uJarMixed);
  }`

interface Box { readonly at: Vector3; readonly size: Vector3; readonly turn: Vector2 }

export type SmokeJar = ReturnType<typeof createSmokeJar>

export function createSmokeJar(source: JarSource) {
  const drift = new Vector3(), wasDrift = new Vector3()
  const uniforms = {
    /** r = 濃度，g、b = 濃度 × 受光與天光，a = 濃度 × 不透明度 */
    uJar: { value: null as unknown }, uJarWas: { value: null as unknown }, uJarRough: { value: null as unknown },
    uJarOn: { value: false }, uJarWasOn: { value: false },
    /** 從上一個格子混到現在這個幾成 */
    uJarMixed: { value: 1 },
    /** 每幾公尺取一次樣 */
    uJarStep: { value: 1.8 },
    /** 格子的角落、邊長、長邊朝哪；`uJarRooms` 是粗格有幾格 */
    uJarAt: { value: new Vector3() }, uJarSize: { value: new Vector3(1, 1, 1) }, uJarTurn: { value: new Vector2(1, 0) }, uJarRooms: { value: new Vector3() },
    /** 現在這個格子裡的位置換到上一個格子裡 */
    uJarBack: { value: new Matrix3() }, uJarShift: { value: new Vector3() },
    /** 煙總共飄了多遠、這一幀飄了多遠：細紋要跟著煙走 */
    uJarDrift: { value: drift }, uJarFlow: { value: new Vector3() },
  }
  const target = (): WebGL3DRenderTarget => {
    const t = new WebGL3DRenderTarget(1, 1, 1, { type: HalfFloatType, depthBuffer: false })
    t.texture.minFilter = t.texture.magFilter = LinearFilter
    t.texture.generateMipmaps = false
    return t
  }
  const fine = [target(), target(), target()], rough = [target(), target(), target()]
  const boxes: Box[] = fine.map(() => ({ at: new Vector3(), size: new Vector3(1, 1, 1), turn: new Vector2(1, 0) }))
  let dims: readonly [number, number, number] = FINE
  let last = 0, now = 1, back = 2
  /** 正在用的、正在倒的是第幾輪；−2、−3 是沒有 */
  let front = -2, filling = -3, rounds = 0, frame = -1, frames = 6, pace = 1 / 60, anchor = -1, straight = false, alone = true
  /** 一格的邊長 */
  const edge = [0, 0, 0], low = [0, 0, 0], high = [0, 0, 0], from = [0, 0, 0]
  const many = new Float64Array(source.columns), px = new Float64Array(source.columns), pz = new Float64Array(source.columns)

  const into = { uJarLayer: { value: 0 }, uJarFrom: { value: 0 }, uPourAt: { value: new Vector3() }, uPourSize: { value: new Vector3() }, uPourTurn: { value: new Vector2() }, uPourLayers: { value: 1 } }
  const quad = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]
  const quads = new InstancedBufferGeometry()
  quads.setAttribute('position', new Float32BufferAttribute(quad, 3))
  // 一層一層畫：每一朵在這一層切出一個圓，疊在一起的濃度相加
  const pourer = new ShaderMaterial({
    glslVersion: GLSL3, depthTest: false, depthWrite: false, transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendEquation: AddEquation,
    uniforms: { ...source.uniforms, ...into },
    vertexShader: `
      uniform highp sampler2D uList; uniform int uJarFrom; uniform float uJarLayer; uniform float uPourLayers; uniform vec3 uPourAt; uniform vec3 uPourSize; uniform vec2 uPourTurn;
      flat out int row; out vec3 vAt;
      void main() {
        row = uJarFrom + gl_InstanceID;
        vec4 ball = texelFetch(uList, ivec2(7, row), 0);
        vec3 p = ball.xyz - uPourAt;
        p = vec3(uPourTurn.x * p.x + uPourTurn.y * p.z, p.y, uPourTurn.x * p.z - uPourTurn.y * p.x);
        float z = (uJarLayer + 0.5) / uPourLayers * uPourSize.z, r = ball.w * ball.w - (z - p.z) * (z - p.z);
        if (r <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vAt = vec3(p.xy + position.xy * sqrt(r), z);
        gl_Position = vec4(vAt.xy / uPourSize.xy * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `
      precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2D;
      uniform vec3 uPourAt; uniform vec2 uPourTurn; flat in int row; in vec3 vAt; layout(location = 0) out vec4 oJar;
      ${source.head}
      void main() {
        vec3 spot = uPourAt + vec3(uPourTurn.x * vAt.x - uPourTurn.y * vAt.z, vAt.y, uPourTurn.y * vAt.x + uPourTurn.x * vAt.z);
        ${source.body}
      }`,
  })
  // 粗格要包住前後兩個格子，混的時候才不會跳過其中一個；多看一圈，被雜訊推歪的取樣點也算在內
  const sifter = new ShaderMaterial({
    glslVersion: GLSL3, depthTest: false, depthWrite: false, blending: NoBlending,
    uniforms: { uJarLayer: into.uJarLayer, uPourLayers: into.uPourLayers, uJar: { value: null }, uJarWas: { value: null }, uJarWasOn: { value: false }, uJarBack: { value: new Matrix3() }, uJarShift: { value: new Vector3() } },
    vertexShader: 'out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      precision highp float; precision highp sampler3D;
      uniform sampler3D uJar; uniform sampler3D uJarWas; uniform bool uJarWasOn; uniform mat3 uJarBack; uniform vec3 uJarShift; uniform float uJarLayer; uniform float uPourLayers;
      in vec2 vUv; layout(location = 0) out vec4 oMost;
      void main() {
        vec3 at = vec3(vUv, (uJarLayer + 0.5) / uPourLayers), two = 2.0 / vec3(textureSize(uJar, 0));
        float most = 0.0;
        for (int i = 0; i < 27; i++) {
          vec3 u = at + two * vec3(i % 3 - 1, (i / 3) % 3 - 1, i / 9 - 1);
          most = max(most, textureLod(uJar, u, 0.0).r);
          if (uJarWasOn) most = max(most, textureLod(uJarWas, uJarBack * u + uJarShift, 0.0).r);
        }
        oMost = vec4(most);
      }`,
  })
  const pouring = new Scene(), sifting = new Scene(), sheet = new Mesh(quads, pourer), single = new InstancedBufferGeometry()
  single.setAttribute('position', new Float32BufferAttribute(quad, 3))
  single.instanceCount = 1
  const sieve = new Mesh(single, sifter)
  sheet.frustumCulled = sieve.frustumCulled = false
  pouring.add(sheet); sifting.add(sieve)

  /** 格子 `a` 裡的 0…1 換到格子 `b` 裡的 0…1 */
  function between(a: Box, b: Box, turn: Matrix3, shift: Vector3): void {
    const c = a.turn.x * b.turn.x + a.turn.y * b.turn.y, s = a.turn.x * b.turn.y - a.turn.y * b.turn.x
    const dx = a.at.x - b.at.x, dz = a.at.z - b.at.z
    turn.set(c * a.size.x / b.size.x, 0, s * a.size.z / b.size.x, 0, a.size.y / b.size.y, 0, -s * a.size.x / b.size.z, 0, c * a.size.z / b.size.z)
    shift.set((b.turn.x * dx + b.turn.y * dz) / b.size.x, (a.at.y - b.at.y) / b.size.y, (b.turn.x * dz - b.turn.y * dx) / b.size.z)
  }

  const joins = (root: number, to: number): boolean => many[root]! > 0 && (px[root]! - px[to]!) ** 2 + (pz[root]! - pz[to]!) ** 2 < TOGETHER * TOGETHER

  /** 挑最值得用格子的一群火：煙朵多、離鏡頭近。回傳中間那處火，沒有就 −1 */
  function pick(puffs: readonly JarPuff[], can: (i: number) => boolean, eye: Vector3): number {
    many.fill(0); px.fill(0); pz.fill(0)
    for (let i = 0; i < puffs.length; i++) if (can(i)) { const p = puffs[i]!; many[p.root]!++; px[p.root]! += p.at.x; pz[p.root]! += p.at.z }
    for (let r = 0; r < many.length; r++) if (many[r]! > 0) { px[r]! /= many[r]!; pz[r]! /= many[r]! }
    let best = -1, most = 0
    for (let r = 0; r < many.length; r++) {
      if (many[r] === 0) continue
      let all = 0, roots = 0
      for (let k = 0; k < many.length; k++) if (joins(k, r)) { all += many[k]!; roots++ }
      const going = r === anchor && front >= 0
      if (going ? all < ENOUGH_LEFT : all < ENOUGH || roots < ROOTS) continue
      const worth = all / Math.max(150, Math.hypot(px[r]! - eye.x, pz[r]! - eye.z)) * (going ? BETTER : 1)
      if (worth > most) { most = worth; best = r }
    }
    return best
  }

  function stop(): void { front = -2; filling = -3; frame = -1; anchor = -1; straight = false; alone = true }

  return {
    uniforms,
    /** 關掉就照每朵各自算的畫法 */
    on: { value: true },
    /** 這一朵已經在格子裡，不必單獨畫 */
    holds: (p: JarPuff): boolean => p.jar === front && !p.fresh,
    /** 這一朵有出現在現在這個格子裡 */
    shows: (p: JarPuff): boolean => p.jar === front,
    /** 這一朵要倒進下一個格子 */
    takes: (p: JarPuff): boolean => p.next === filling,
    /** 單獨畫的那一份剩幾成：剛進格子的一邊淡出、一邊由格子接手 */
    alone: (p: JarPuff): number => p.jar === front ? 1 - uniforms.uJarMixed.value : 1,
    get live(): boolean { return front >= 0 },
    /** 低檔用粗一點的格子。`stride` 是每幾公尺取一次樣 */
    refine(low: boolean, stride: number): void {
      uniforms.uJarStep.value = stride
      const want = low ? COARSE : FINE
      if (want !== dims) { dims = want; stop() }
    },
    /** 煙飄了 (x, y, z) */
    carry(dt: number, x: number, y: number, z: number): void {
      drift.x += x; drift.y += y; drift.z += z
      if (dt > 0) pace += (dt - pace) * 0.1
    },
    reset: stop,
    /** 載入時先配好格子、編好兩支著色器。不先做的話，第一次有兩處火靠在一起時畫面會停一下 */
    rehearse(renderer: WebGLRenderer, camera: Camera): void {
      const kept = renderer.getRenderTarget(), [x, y, z] = dims
      quads.instanceCount = 1
      sifter.uniforms.uJar!.value = sifter.uniforms.uJarWas!.value = fine[0]!.texture
      for (let i = 0; i < 3; i++) {
        fine[i]!.setSize(x, y, z); rough[i]!.setSize(x / ROUGH, y / ROUGH, z / ROUGH)
        renderer.setRenderTarget(fine[i]!, 0); renderer.render(pouring, camera)
      }
      for (const t of rough) { renderer.setRenderTarget(t, 0); renderer.render(sifting, camera) }
      renderer.setRenderTarget(kept)
    },
    /** 每幀一次，排在寫清單之前。上一輪倒完了就決定下一輪要倒哪些、格子擺在哪 */
    begin(puffs: readonly JarPuff[], can: (i: number) => boolean, wide: (i: number) => number, eye: Vector3): void {
      if (!this.on.value) { if (front !== -2 || frame >= 0) stop(); return }
      if (frame >= 0) return
      const chosen = pick(puffs, can, eye)
      if (chosen < 0) { stop(); return }
      if (anchor >= 0 && !joins(chosen, anchor)) stop()
      anchor = chosen
      let k = 0, mx = 0, mz = 0
      for (let r = 0; r < many.length; r++) if (joins(r, chosen)) { k += many[r]!; mx += px[r]! * many[r]!; mz += pz[r]! * many[r]! }
      mx /= k; mz /= k
      const box = boxes[back]!
      let xx = 0, zz = 0, xz = 0
      filling = ++rounds
      for (let i = 0; i < puffs.length; i++) {
        const p = puffs[i]!
        if (!can(i) || !joins(p.root, chosen)) continue
        p.next = filling
        const x = p.at.x - mx, z = p.at.z - mz
        xx += x * x; zz += z * z; xz += x * z
      }
      const yaw = 0.5 * Math.atan2(2 * xz, xx - zz), c = Math.cos(yaw), s = Math.sin(yaw), was = boxes[now]!.turn
      if (straight && Math.abs(c * was.x + s * was.y) > STRAIGHT) box.turn.copy(was)
      else { box.turn.set(c, s); straight = true; edge.fill(0) }
      low.fill(1e9); high.fill(-1e9)
      for (let i = 0; i < puffs.length; i++) {
        const p = puffs[i]!
        if (p.next !== filling) continue
        // 一輪倒完之前煙還會再脹、再翻，多留一點
        const w = wide(i) * 0.62 + 3, x = p.at.x - drift.x, z = p.at.z - drift.z, a = box.turn.x * x + box.turn.y * z, b = p.at.y - drift.y, d = box.turn.x * z - box.turn.y * x
        low[0] = Math.min(low[0]!, a - w); high[0] = Math.max(high[0]!, a + w)
        low[1] = Math.min(low[1]!, b - w); high[1] = Math.max(high[1]!, b + w)
        low[2] = Math.min(low[2]!, d - w); high[2] = Math.max(high[2]!, d + w)
      }
      for (let i = 0; i < 3; i++) {
        const need = (high[i]! - low[i]!) / (dims[i]! - 2)
        if (need > edge[i]! || need < edge[i]! * 0.75) edge[i] = Math.max(FINEST, NOTCH ** Math.ceil(Math.log(need) / Math.log(NOTCH)))
        from[i] = Math.floor(low[i]! / edge[i]!) * edge[i]!
      }
      box.size.set(edge[0]! * dims[0], edge[1]! * dims[1], edge[2]! * dims[2])
      box.at.set(box.turn.x * from[0]! - box.turn.y * from[2]!, from[1]!, box.turn.y * from[0]! + box.turn.x * from[2]!)
      frame = 0
      frames = Math.max(FEWEST, Math.min(MOST, Math.round(CYCLE / Math.max(pace, 1e-3)) - 1))
    },
    /** 每幀一次，倒這一幀的份。要倒的煙朵在清單的第 `row` 列起、共 `count` 列。會換掉畫圖的目標，呼叫端自己換回來 */
    pour(renderer: WebGLRenderer, camera: Camera, puffs: readonly JarPuff[], row: number, count: number): void {
      uniforms.uJarFlow.value.copy(drift).sub(wasDrift); wasDrift.copy(drift)
      if (frame >= 0) {
        const jar = fine[back]!, box = boxes[back]!, [x, y, z] = dims
        if (jar.width !== x || jar.depth !== z) {
          jar.setSize(x, y, z); rough[back]!.setSize(x / ROUGH, y / ROUGH, z / ROUGH)
        }
        into.uPourAt.value.copy(box.at).add(drift); into.uPourSize.value.copy(box.size); into.uPourTurn.value.copy(box.turn)
        into.uJarFrom.value = row; into.uPourLayers.value = z
        quads.instanceCount = count
        if (frame < frames) for (let k = Math.floor(z * frame / frames), end = Math.floor(z * (frame + 1) / frames); k < end; k++) {
          into.uJarLayer.value = k
          renderer.setRenderTarget(jar, k)
          renderer.render(pouring, camera)
        }
        if (++frame > frames) {
          const first = front < 0, u = sifter.uniforms
          u.uJar!.value = jar.texture; u.uJarWas!.value = fine[now]!.texture; u.uJarWasOn!.value = !first
          between(box, boxes[now]!, u.uJarBack!.value as Matrix3, u.uJarShift!.value as Vector3)
          into.uPourLayers.value = z / ROUGH
          for (let k = 0; k < z / ROUGH; k++) { into.uJarLayer.value = k; renderer.setRenderTarget(rough[back]!, k); renderer.render(sifting, camera) }
          for (const p of puffs) if (p.next === filling) { p.fresh = p.jar !== front; p.jar = filling }
          front = filling; filling = -3; frame = -1
          const spare = last
          last = now; now = back; back = spare; alone = first
        }
      }
      uniforms.uJarOn.value = front >= 0
      if (front < 0) return
      const box = boxes[now]!, old = boxes[last]!
      uniforms.uJarMixed.value = frame < 0 ? 0 : frame / (frames + 1)
      uniforms.uJar.value = fine[now]!.texture; uniforms.uJarRough.value = rough[now]!.texture; uniforms.uJarWas.value = fine[alone ? now : last]!.texture
      uniforms.uJarWasOn.value = !alone
      uniforms.uJarAt.value.copy(box.at).add(drift); uniforms.uJarSize.value.copy(box.size); uniforms.uJarTurn.value.copy(box.turn)
      uniforms.uJarRooms.value.set(dims[0] / ROUGH, dims[1] / ROUGH, dims[2] / ROUGH)
      between(box, old, uniforms.uJarBack.value, uniforms.uJarShift.value)
    },
  }
}
