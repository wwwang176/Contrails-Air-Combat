import { Vector2, Vector3, Vector4, type Camera, type PerspectiveCamera } from 'three'

/**
 * 速度模糊：畫面從前進方向的那一點往外拉出放射狀的拖影，自己的飛機不糊。在輸出趟裡做
 * （`hdrFrame.ts`），畫面效果開著才有。
 *
 * 【強度看「速度 ÷ 離地高度」】那是地面在視野裡掃過的快慢（每秒掃過幾個離地高度）。
 * 高空同樣的速度底下什麼都沒在動，糊了只是糊；貼地掃射才是看得出快的時候。
 * `from` 以下沒有、`full` 以上最強；`strength` 是畫面往前進點拉近的比例。
 */
export const SPEED_BLUR = { from: 1, full: 5, strength: 0.05 }

/** 這一幀的模糊強度。`agl`：離地（離海）高度，m */
export function speedBlurAmount(speed: number, agl: number): number {
  const flow = speed / Math.max(agl, 1)
  const k = Math.min(1, Math.max(0, (flow - SPEED_BLUR.from) / (SPEED_BLUR.full - SPEED_BLUR.from)))
  return k * SPEED_BLUR.strength
}

const V = /* @__PURE__ */ new Vector3()

/**
 * 前進方向在畫面上的位置（0～1，y 朝上）寫進 `out`。速度是零、往鏡頭後面、或落在離畫面
 * 中央超過一個畫面寬（高）時回 false，`out` 不動。相機的世界矩陣與投影矩陣要是這一幀的。
 *
 * 【為什麼畫面外要放棄】拖影長度與「像素到中心的距離」成正比；轉頭橫著看時中心投影到
 * 幾十個畫面外，整個畫面會被拉成邊緣色的條紋
 */
export function motionCenter(camera: Camera, velocity: Vector3, out: Vector2): boolean {
  const l = velocity.length()
  if (l < 1e-3) return false
  // 方向只要轉進相機座標，不帶位置
  V.copy(velocity).multiplyScalar(100 / l).transformDirection(camera.matrixWorldInverse).multiplyScalar(100)
  if (V.z >= -1e-3) return false
  V.applyMatrix4(camera.projectionMatrix)
  if (Math.abs(V.x) > 2 || Math.abs(V.y) > 2) return false
  out.set(V.x * 0.5 + 0.5, V.y * 0.5 + 0.5)
  return true
}

/**
 * 自己的飛機在畫面上的橢圓（中心 xy、半徑 zw，都是畫面的 0～1）。`radius`：飛機的半徑，m。
 * 飛機在鏡頭後面時回 false
 */
export function ownMask(camera: PerspectiveCamera, position: Vector3, radius: number, out: Vector4): boolean {
  V.copy(position).applyMatrix4(camera.matrixWorldInverse)
  const depth = -V.z
  if (depth < 1e-3) return false
  const ry = (radius * camera.projectionMatrix.elements[5]!) / depth / 2
  V.applyMatrix4(camera.projectionMatrix)
  out.set(V.x * 0.5 + 0.5, V.y * 0.5 + 0.5, ry / camera.aspect, ry)
  return true
}

/**
 * 強度追目標值的時間常數，s。越過山脊時離地高度一幀跳幾十公尺，不平滑的話整個畫面閃一下
 */
export const BLUR_SMOOTH_SECONDS = 0.3

/** 輸出趟上收這一幀模糊的那一個方法（`HdrFrame.setBlur`） */
export interface BlurTarget {
  setBlur(center: Vector2, amount: number, mask: Vector4): void
}

/**
 * 每一幀的速度模糊。`target` 是 null（畫面效果關著）時什麼都不做。不配置記憶體。
 *
 * 【離開戰鬥要 `clear`】輸出趟的強度一直留著，選單短片與機庫走的是同一個輸出趟
 */
export function createSpeedBlur(target: BlurTarget | null) {
  const center = new Vector2(0.5, 0.5)
  const mask = new Vector4()
  let amount = 0
  return {
    /**
     * `active`：鏡頭跟著活著的玩家、戰鬥還在打。不是的話當下就歸零 —— 換鏡頭是一刀切，
     * 慢慢退的話新鏡頭會帶著舊中心的拖影。`position`／`velocity`：飛機畫面上的位置與對地
     * 速度；`radius`：飛機的半徑，m
     */
    update(
      dt: number, camera: PerspectiveCamera, position: Vector3, velocity: Vector3,
      agl: number, radius: number, active: boolean,
    ): void {
      if (target === null) return
      if (!active) {
        amount = 0
        target.setBlur(center, 0, mask)
        return
      }
      const want = motionCenter(camera, velocity, center) ? speedBlurAmount(velocity.length(), agl) : 0
      amount += (want - amount) * (1 - Math.exp(-dt / BLUR_SMOOTH_SECONDS))
      if (!ownMask(camera, position, radius, mask)) mask.set(0, 0, 0, 0)
      target.setBlur(center, amount, mask)
    },
    clear(): void {
      amount = 0
      target?.setBlur(center, 0, mask)
    },
  }
}

/**
 * 一個像素最多讀幾次：拖影每兩個像素一次，48 像素以上均分。1080p 全強度時角落的拖影
 * 約 55 像素；讀得太疏的話高對比的邊（曳光彈、地平線）會變成一格一格的重影
 */
export const BLUR_TAPS = 24

/**
 * 輸出趟用的 GLSL：`speedBlurTaps` 回傳這個像素要讀幾次（1：不糊），`speedBlurSmear` 是
 * 拖影的長度與方向。橢圓內不糊，往外到 1.6 倍半徑漸漸糊滿
 */
export const SPEED_BLUR_GLSL = /* glsl */ `
uniform vec2 uBlurCenter;
uniform float uBlurAmount;
uniform vec4 uBlurMask;
vec2 speedBlurSmear( vec2 uv ) {
  float open = 1.0;
  if ( uBlurMask.w > 0.0 ) open = smoothstep( 1.0, 1.6, length( ( uv - uBlurMask.xy ) / uBlurMask.zw ) );
  return ( uv - uBlurCenter ) * uBlurAmount * open;
}
int speedBlurTaps( vec2 smear, vec2 texel ) {
  return int( clamp( length( smear / texel ) * 0.5, 1.0, ${BLUR_TAPS.toFixed(1)} ) );
}
`
