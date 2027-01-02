import { Quaternion, Vector3 } from 'three'
import { DEG, clamp, smoothstep, hypot2 } from '../core/math'
import { holdInReach, seatDirection } from '../input/aim'

/** 頭轉的最快速度，rad/s */
const HEAD_RATE = 9
/** 放開右鍵後視線回到瞄準點的時間常數，s */
const RETURN_TIME = 0.15
/** 畫面不跟著機身時，右鍵轉頭最高、最低看到哪裡，rad */
const FREE_PITCH = 80 * DEG
/**
 * 畫面轉平的最快速度，rad/s。比飛機滾轉快，滾轉時地平線不會落後；倒飛換邊或切換傾斜程度時才看得到
 * 它在轉
 */
const ROLL_RATE = 260 * DEG
/**
 * 視線離座艙水平面多少度開始、到多少度完全不跟著左右角自轉。
 *
 * 【為什麼要】視線靠近頭頂時，飛機滾一點、瞄準點偏一點，左右角就跳一大截，畫面照著轉會突然甩一大圈
 */
const STEADY_FROM = 35 * DEG, STEADY_FULL = 60 * DEG
/** 畫面在座艙裡轉正的時間常數，s。視線愈靠近頭頂愈慢，到頂與看後面時停住 */
const UPRIGHT_TIME = 0.25
/** 轉正的最快速度，rad/s：歪很多時才碰得到 */
const UPRIGHT_RATE = 100 * DEG
/** 右鍵一次最多轉多少，rad。拖得更快時拆成幾次，否則畫面的歪斜補不準，仰過頭頂後會亂轉 */
const TURN_STEP = 5 * DEG
/** 左右角的速度上限最多放寬到幾倍：靠近頭頂時左右角走很多，視線其實只移一點 */
const YAW_RATE_GAIN = 60

const Q = new Quaternion(), TURN = new Quaternion()
const V = new Vector3(), U = new Vector3()
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1)

/** 按住右鍵轉頭的這一幀 */
export interface SeatLook {
  /** 畫面往右、往上轉多少，rad */
  right: number
  up: number
  /** 視線跟著飛機轉；否則固定在世界裡 */
  carried: boolean
}

/**
 * 座艙視角的頭：眼睛固定在座椅上，頭在機體裡左右上下轉去看瞄準點。
 *
 * 【跟瞄準點不在這裡設極限】脖子的極限擋在瞄準點上（`input/aim.ts` 的 `holdInReach`）；只擋頭的話，
 * 瞄準點繞過機尾或機腹時，頭會從一側的極限甩到另一側
 *
 * 畫面跟著機身傾斜多少由 `tilt` 決定：1 = 固定在座艙裡，0 = 地平線永遠是平的（座艙在畫面裡歪）
 */
export class PilotHead {
  private readonly base: Pose = { yaw: 0, pitch: 0, roll: 0 }
  private readonly view: Pose = { yaw: 0, pitch: 0, roll: 0 }
  /** 轉頭時的視線，世界方向。`away` 時才有意義 */
  private readonly gaze = new Vector3(0, 0, -1)
  /** 視線離開瞄準點了：正在轉頭，或放開後還沒回到 */
  private away = false
  /** 視線離瞄準點的左右、上下角與歪斜；放開右鍵後縮到零 */
  private offYaw = 0
  private offPitch = 0
  private offRoll = 0
  /** 上一幀的機身與畫面 */
  private readonly lastBody = new Quaternion()
  private readonly lastOut = new Quaternion()

  /**
   * @param aim 瞄準點，世界方向
   * @param look 按住右鍵時的位移；null = 沒按
   * @param out 相機的世界姿態（in/out）：轉頭照上一幀的畫面轉
   * @param outBase 不含右鍵轉頭的那一份：滑鼠移動瞄準點的左右上下軸
   * @param dt 0 = 直接到位（切進座艙的那一幀）
   */
  update(
    body: Quaternion, aim: Vector3, look: Readonly<SeatLook> | null, tilt: number, dt: number,
    out: Quaternion, outBase: Quaternion,
  ): void {
    const { base, view, gaze } = this
    face(body, aim, base, tilt, dt > 0 ? HEAD_RATE * dt : Infinity, dt, false, outBase)
    if (dt <= 0) this.away = false
    else if (look !== null) {
      if (!this.away) gaze.set(0, 0, -1).applyQuaternion(outBase)
      this.away = true
      if (tilt >= 1) this.turnInSeat(body, look, dt, out)
      else this.turnFreely(body, look)
    } else if (this.away) this.goBack(body, tilt, dt, out)
    this.lastBody.copy(body)

    if (this.away) {
      if (tilt < 1) face(body, gaze, view, tilt, Infinity, dt, look !== null, out)
      if (look !== null) {
        this.offYaw = view.yaw - base.yaw
        this.offPitch = view.pitch - base.pitch
        this.offRoll = wrap(view.roll - base.roll)
        // 從頭頂仰過去的：同一個姿態改記成上下角超過 90°，放開後才會從頭頂原路回來，不從旁邊繞
        if (tilt >= 1 && Math.cos(this.offRoll) < 0) {
          this.offYaw = wrap(this.offYaw + Math.PI)
          this.offPitch = (view.pitch < 0 ? -Math.PI : Math.PI) - view.pitch - base.pitch
          this.offRoll = wrap(this.offRoll + Math.PI)
        }
      }
    } else {
      out.copy(outBase)
      view.yaw = base.yaw
      view.pitch = base.pitch
      view.roll = base.roll
    }
    this.lastOut.copy(out)
  }

  /** 畫面跟著機身：照畫面的上下左右轉，擋在脖子轉得到的範圍內 */
  private turnInSeat(body: Quaternion, look: Readonly<SeatLook>, dt: number, out: Quaternion): void {
    const { gaze, view, lastOut } = this
    if (look.carried) gaze.applyQuaternion(Q.copy(this.lastBody).invert()).applyQuaternion(body)
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(look.right), Math.abs(look.up)) / TURN_STEP))
    for (let i = 0; i < steps; i++) {
      U.set(0, 1, 0).applyQuaternion(lastOut)
      V.set(1, 0, 0).applyQuaternion(lastOut)
      gaze.applyQuaternion(Q.setFromAxisAngle(U, -look.right / steps))
        .applyQuaternion(Q.setFromAxisAngle(V, look.up / steps)).normalize()
      // `view` 是上一步的角度：飛機轉動時極限會推著視線走。歪超過 90° 就是仰過頭頂了
      holdInReach(gaze, body, view, Math.cos(view.roll) < 0)
      face(body, gaze, view, 1, Infinity, dt / steps, false, out)
      lastOut.copy(out)
    }
  }

  /**
   * 畫面不跟著機身：與機外的自由視角一樣，左右繞世界的垂直軸轉一整圈，沒有脖子的極限。
   *
   * 【上下仍停在 `FREE_PITCH`】越過正上方的話，地平線要轉平就得翻半圈，滑鼠的上下也跟著反過來
   */
  private turnFreely(body: Quaternion, look: Readonly<SeatLook>): void {
    const { gaze } = this
    // 只跟機首的方向，不跟滾轉
    if (look.carried) {
      gaze.applyQuaternion(Q.setFromUnitVectors(
        U.set(0, 0, -1).applyQuaternion(this.lastBody), V.set(0, 0, -1).applyQuaternion(body),
      ))
    }
    // 「一半」的畫面相對地平線是歪的，拖曳方向先轉回去
    const rightY = U.set(1, 0, 0).applyQuaternion(this.lastOut).y, upY = U.set(0, 1, 0).applyQuaternion(this.lastOut).y
    const size = Math.max(Math.sqrt(rightY * rightY + upY * upY), 1e-6), c = upY / size, s = rightY / size
    const pitch = Math.asin(clamp(gaze.y, -1, 1)), most = Math.max(FREE_PITCH, Math.abs(pitch))
    const yaw = Math.atan2(-gaze.x, -gaze.z) - (look.right * c - look.up * s)
    seatDirection(yaw, clamp(pitch + look.right * s + look.up * c, -most, most), Q.identity(), gaze)
  }

  /**
   * 放開右鍵：視線轉回瞄準點，到了就不再是轉頭。
   *
   * 【照左右、上下角轉，不走最短的路】最短的路可能從機尾繞過去
   * 【縮小差距，不是追過去】飛機在轉時瞄準點在座艙裡一直移動，用追的會永遠落後一截
   */
  private goBack(body: Quaternion, tilt: number, dt: number, out: Quaternion): void {
    const { base, view, gaze } = this
    const rolled = tilt >= 1 ? this.offRoll : wrap(base.roll - view.roll)
    if (Math.abs(this.offYaw) + Math.abs(this.offPitch) < 0.003 && Math.abs(rolled) < 0.01) {
      this.away = false
      return
    }
    const most = HEAD_RATE * dt, k = 1 - Math.exp(-dt / RETURN_TIME)
    this.offYaw -= clamp(this.offYaw * k, -most, most)
    this.offPitch -= clamp(this.offPitch * k, -most, most)
    const yaw = base.yaw + this.offYaw, pitch = base.pitch + this.offPitch
    seatDirection(yaw, pitch, body, gaze)
    if (tilt < 1) return
    // 【歪斜也一起回到底下那一份】滑鼠推瞄準點照底下那一份的軸，兩份歪得不一樣時會推歪
    this.offRoll -= clamp(this.offRoll * k, -ROLL_RATE * dt, ROLL_RATE * dt)
    const roll = base.roll + this.offRoll
    out.copy(body).multiply(TURN.setFromAxisAngle(Y, yaw)).multiply(TURN.setFromAxisAngle(X, pitch))
      .multiply(TURN.setFromAxisAngle(Z, roll))
    const over = Math.cos(pitch) < 0
    view.yaw = wrap(over ? yaw + Math.PI : yaw)
    view.pitch = wrap(over ? Math.PI - pitch : pitch)
    view.roll = wrap(over ? roll + Math.PI : roll)
  }
}

/** 頭在機體裡的左右、上下角，與畫面繞視線轉的角度，rad */
interface Pose {
  yaw: number
  pitch: number
  roll: number
}

/**
 * 頭轉去看 `dir`（世界方向），更新 `pose` 並寫出世界姿態。
 *
 * @param reach 這一幀頭最多轉多少，rad
 * @param level 靠近正上、正下方也照樣轉平。只給停在 `FREE_PITCH` 以內的視線用
 */
function face(
  body: Quaternion, dir: Vector3, pose: Pose, tilt: number, reach: number, dt: number, level: boolean, out: Quaternion,
): void {
  const a = V.copy(dir).applyQuaternion(Q.copy(body).invert())
  const across = hypot2(a.x, a.z)
  // 正上方與正下方的左右角沒有意義，維持原本的
  const wantYaw = across > 1e-3 ? Math.atan2(-a.x, -a.z) : pose.yaw
  const yawStep = reach / Math.max(Math.cos(pose.pitch), 1 / YAW_RATE_GAIN)
  const yaw = wrap(pose.yaw + clamp(wrap(wantYaw - pose.yaw), -yawStep, yawStep))
  const pitch = pose.pitch + clamp(Math.atan2(a.y, across) - pose.pitch, -reach, reach)
  out.copy(body).multiply(TURN.setFromAxisAngle(Y, yaw)).multiply(TURN.setFromAxisAngle(X, pitch))
  // 左右角變多少，畫面就要繞視線轉回多少，才不會跟著自轉
  const back = wrap(yaw - pose.yaw) * Math.sin(pitch)
  pose.yaw = yaw
  pose.pitch = pitch
  if (tilt >= 1) {
    const flat = Math.cos(pitch)
    const roll = wrap(pose.roll + back * smoothstep(STEADY_FROM, STEADY_FULL, Math.abs(pitch)))
    // 【看後面時不轉正】從頭頂仰過去看機尾時畫面是倒的，在那裡轉正等於突然翻一圈，滑鼠的上下也跟著反過來
    const front = smoothstep(-0.3, 0.3, Math.cos(yaw))
    const settle = roll * (1 - Math.exp(-dt * flat * flat * front / UPRIGHT_TIME))
    pose.roll = dt > 0 ? roll - clamp(settle, -UPRIGHT_RATE * dt, UPRIGHT_RATE * dt) : 0
    out.multiply(TURN.setFromAxisAngle(Z, pose.roll))
    return
  }
  const forwardY = V.set(0, 0, -1).applyQuaternion(out).y
  const upY = U.copy(Y).applyQuaternion(out).y
  const rightY = U.copy(X).applyQuaternion(out).y
  // 繞視線轉多少，地平線才會平。看向接近正上方或正下方時沒有定義，漸漸不轉
  const fade = level ? 1 : Math.min(1, (1 - Math.abs(forwardY)) / 0.05)
  const want = Math.atan2(-rightY, upY) * (1 - tilt) * fade
  // 倒飛時要轉的方向會由一側跳到另一側，沿最短的一邊追過去
  pose.roll = wrap(pose.roll + back)
  const d = wrap(want - pose.roll)
  const step = dt > 0 ? ROLL_RATE * dt : Infinity
  pose.roll += clamp(d, -step, step)
  out.multiply(TURN.setFromAxisAngle(Z, pose.roll))
}

/** 收到 −π～π */
function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a))
}
