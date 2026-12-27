import { clamp } from '../core/math'
import type { InputState } from './InputState'

/**
 * 自由視角的靈敏度：每移動「一個螢幕半高」轉多少弧度。
 *
 * 比瞄準靈敏度高一截是刻意的——瞄準要能穩穩壓在目標上，看四周則是要能
 * 一把甩過去。5.5 之下掃滿 ±160° 偏航約需 180 px 的滑鼠位移。
 *
 * 手感的另一半在 CameraRig.lookFollowTime——靈敏度決定「移多少轉多少」，
 * 時間常數決定「多久才轉到」。兩個都要短，轉頭才跟手。
 */
const LOOK_SENSITIVITY = 5.5
const LOOK_YAW_LIMIT = 160 * (Math.PI / 180)
const LOOK_PITCH_LIMIT = 80 * (Math.PI / 180)

/**
 * 自由視角轉一段，單位螢幕半高。滑鼠右鍵與觸控右半邊共用。
 *
 * 【死亡鏡頭下不轉】視線由 `deathCamAim` 接管，轉頭會把它從擊殺者身上拉走
 * 【座艙裡照畫面拖】畫面相對頭轉了一個角度時（`headTilt` 不是 1），拖曳方向先轉回去
 * 【望遠時慢下來】乘上 `lookScale`（1 / 望遠倍率）
 */
export function slewLook(
  state: Pick<InputState, 'dead' | 'lookYaw' | 'lookPitch' | 'lookScale' | 'head'>, dx: number, dy: number,
): void {
  if (state.dead) return
  const k = LOOK_SENSITIVITY * state.lookScale
  if (state.head !== null) {
    const { viewRoll, pitch } = state.head
    const c = Math.cos(viewRoll), s = Math.sin(viewRoll)
    // 抬頭或低頭時，左右轉同樣角度在畫面上走得比較短
    const near = Math.max(0.3, Math.cos(pitch + state.lookPitch));
    [dx, dy] = [(dx * c + dy * s) / near, dy * c - dx * s]
  }
  state.lookYaw = clamp(state.lookYaw - dx * k, -LOOK_YAW_LIMIT, LOOK_YAW_LIMIT)
  state.lookPitch = clamp(state.lookPitch - dy * k, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT)
}

/** 放開自由視角：鏡頭回正 */
export function endLook(state: Pick<InputState, 'lookActive' | 'lookYaw' | 'lookPitch'>): void {
  state.lookActive = false
  state.lookYaw = 0
  state.lookPitch = 0
}

/** 座艙畫面傾斜的三檔，照這個順序輪流 */
const HEAD_TILTS = [1, 0.5, 0] as const

/** `X`：換畫面傾斜的程度。只在座艙裡作用 */
export function cycleHeadTilt(state: Pick<InputState, 'head' | 'headTilt'>): void {
  if (state.head === null) return
  state.headTilt = HEAD_TILTS[(HEAD_TILTS.indexOf(state.headTilt as 1) + 1) % HEAD_TILTS.length]!
}

/** 座艙視野的範圍與滾輪一格，度 */
const COCKPIT_FOV_MIN = 40
const COCKPIT_FOV_MAX = 95
const COCKPIT_FOV_STEP = 3

/** 滾輪：座艙的視野。`direction` 正 = 變寬 */
export function stepCockpitFov(state: Pick<InputState, 'head' | 'cockpitFov'>, direction: number): void {
  if (state.head === null) return
  state.cockpitFov = clamp(state.cockpitFov + Math.sign(direction) * COCKPIT_FOV_STEP, COCKPIT_FOV_MIN, COCKPIT_FOV_MAX)
}

/**
 * 投彈鍵（鍵盤 `B`、觸控的投彈鈕）。
 *
 * 【只有掛得了彈的飛機能按】`bombCapable` 由 `main.ts` 在換飛機時寫入
 * —— 輸入層對飛機一無所知（見 `attachInput` 的檔頭）
 * 【死亡鏡頭下也不作用】那條相機分支完全不看視線，進去就把死亡鏡頭蓋掉
 * 【掛彈的戰鬥機與 Ju 87：直接投彈】不切視角，見 `InputState.bombRelease`
 * 【`repeat` 為真不連投】作業系統的自動重複只算第一次
 */
export function pressBomb(
  state: Pick<InputState, 'bombCapable' | 'dead' | 'viewMode' | 'bombRelease' | 'bombTaps'>,
  repeat = false,
): void {
  if (state.bombCapable && !state.dead) {
    state.viewMode = state.viewMode === 'bomb' ? 'third' : 'bomb'
  } else if (state.bombRelease && !state.dead && !repeat) {
    state.bombTaps++
  }
}
