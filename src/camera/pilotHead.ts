import { Quaternion, Vector3 } from 'three'
import { DEG, clamp } from '../core/math'

/** 頭轉得到的範圍，rad：左右、往下、往上 */
export const HEAD_YAW = 150 * DEG
export const HEAD_DOWN = -55 * DEG
export const HEAD_UP = 80 * DEG
/** 頭轉的最快速度，rad/s。瞄準點繞到機尾時左右會從一側跳到另一側，靠它變成一段轉頭 */
const HEAD_RATE = 9
/** 右鍵轉頭的時間常數，s：拖曳中、放開回正 */
const LOOK_TIME = 0.04
const RETURN_TIME = 0.15
/**
 * 畫面轉平的最快速度，rad/s。比飛機滾轉快，滾轉時地平線不會落後；倒飛換邊或切換傾斜程度時才看得到
 * 它在轉
 */
const ROLL_RATE = 14

const Q = new Quaternion(), TURN = new Quaternion()
const V = new Vector3(), U = new Vector3()
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1)

/** 右鍵拖曳換算成轉頭角度時需要知道的事（`input/actions.ts` 的 `slewLook`） */
export interface LookFrame {
  /** 不含右鍵那一份的上下角，rad */
  readonly pitch: number
  /** 畫面相對頭部轉了多少，rad */
  readonly viewRoll: number
}

/**
 * 座艙視角的頭：眼睛固定在座椅上，頭在機體裡左右上下轉去看瞄準點。
 *
 * 畫面跟著機身傾斜多少由 `tilt` 決定：1 = 固定在座艙裡，0 = 地平線永遠是平的（座艙在畫面裡歪）
 */
export class PilotHead implements LookFrame {
  yaw = 0
  pitch = 0
  viewRoll = 0
  private baseRoll = 0
  private lookYaw = 0
  private lookPitch = 0

  /**
   * @param out 相機的世界姿態
   * @param outBase 不含右鍵轉頭的那一份：滑鼠移動瞄準點的左右上下軸
   * @param dt 0 = 直接到位（切進座艙的那一幀）
   */
  update(
    body: Quaternion, aim: Vector3, lookYaw: number, lookPitch: number, tilt: number, dt: number,
    out: Quaternion, outBase: Quaternion,
  ): void {
    const a = V.copy(aim).applyQuaternion(Q.copy(body).invert())
    const flat = Math.hypot(a.x, a.z)
    // 視線接近機背正上方時左右角沒有意義，維持原本的
    const wantYaw = flat > 0.08 ? clamp(Math.atan2(-a.x, -a.z), -HEAD_YAW, HEAD_YAW) : this.yaw
    const wantPitch = clamp(Math.atan2(a.y, flat), HEAD_DOWN, HEAD_UP)
    const step = dt > 0 ? HEAD_RATE * dt : Infinity
    this.yaw += clamp(wantYaw - this.yaw, -step, step)
    this.pitch += clamp(wantPitch - this.pitch, -step, step)
    const tau = lookYaw === 0 && lookPitch === 0 ? RETURN_TIME : LOOK_TIME
    const k = dt > 0 ? 1 - Math.exp(-dt / tau) : 1
    this.lookYaw += (lookYaw - this.lookYaw) * k
    this.lookPitch += (lookPitch - this.lookPitch) * k

    this.baseRoll = compose(body, this.yaw, this.pitch, tilt, dt, this.baseRoll, outBase)
    this.viewRoll = compose(
      body,
      clamp(this.yaw + this.lookYaw, -HEAD_YAW, HEAD_YAW),
      clamp(this.pitch + this.lookPitch, HEAD_DOWN, HEAD_UP),
      tilt, dt, this.viewRoll, out,
    )
  }
}

/** 頭的左右、上下角 → 世界姿態；回傳新的畫面傾斜角 */
function compose(
  body: Quaternion, yaw: number, pitch: number, tilt: number, dt: number, roll: number, out: Quaternion,
): number {
  out.copy(body).multiply(TURN.setFromAxisAngle(Y, yaw)).multiply(TURN.setFromAxisAngle(X, pitch))
  if (tilt >= 1) return 0
  const forwardY = V.set(0, 0, -1).applyQuaternion(out).y
  const upY = U.copy(Y).applyQuaternion(out).y
  const rightY = U.copy(X).applyQuaternion(out).y
  // 繞視線轉多少，地平線才會平。看向接近正上方或正下方時沒有定義，漸漸不轉
  const want = Math.atan2(-rightY, upY) * (1 - tilt) * Math.min(1, (1 - Math.abs(forwardY)) / 0.05)
  // 倒飛時要轉的方向會由一側跳到另一側，沿最短的一邊追過去
  const d = Math.atan2(Math.sin(want - roll), Math.cos(want - roll))
  const step = dt > 0 ? ROLL_RATE * dt : Infinity
  const now = roll + clamp(d, -step, step)
  out.multiply(TURN.setFromAxisAngle(Z, now))
  return now
}
