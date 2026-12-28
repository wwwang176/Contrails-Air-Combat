import { Vector3 } from 'three'
import { DEFAULT_COCKPIT_FOV, DEFAULT_HEAD_TILT } from './cockpitPreferences'

/** 油門初始值：巡航設定（spec 中的「預設 1 倍速」）。 */
export const CRUISE_THROTTLE = 0.7

/** 操控方式：滑鼠瞄準（指方向，指揮儀飛過去）／滑鼠搖桿（滑鼠是一支搖桿） */
export type ControlMode = 'aim' | 'stick'

/** 搖桿自動回中的四檔。時間常數見 `input/mouseStick.ts` 的 `STICK_RECENTER_SECONDS` */
export type StickRecenter = 'off' | 'slow' | 'fast' | 'instant'

/**
 * 上帝視角的六個方向與加速。與 `camera/godCamera.ts` 的 `GodCameraInput`
 * 的前七個欄位**同名**，所以 `main.ts` 抄過去是一對一的，不需要換算。
 */
export interface GodMove {
  /** W */
  forward: boolean
  /** S */
  back: boolean
  /** A */
  left: boolean
  /** D */
  right: boolean
  /** E */
  up: boolean
  /** Q */
  down: boolean
  /** Shift */
  boost: boolean
}

export interface InputState {
  /**
   * 瞄準點，**世界座標**的單位向量。瞄準點是世界固定的。
   *
   * 玩家的滑鼠位移繞相機的右／上軸旋轉它（`slewAimWorld`），飛機再飛到
   * 它身上並停住。存世界向量而不是螢幕偏移，是「十字追得到圓圈」的前提：
   * 機體固定的偏移在純橫向時誤差角恆定、永遠不收斂。
   * 初始值為姿態單位四元數下的機首方向 −Z。
   */
  aimWorld: Vector3
  /** 本幀累積的滑鼠水平位移，單位螢幕半高，右為正。消費後由呼叫端歸零 */
  aimDeltaX: number
  /** 本幀累積的滑鼠垂直位移，單位螢幕半高，上為正。消費後由呼叫端歸零 */
  aimDeltaY: number
  /** 設定頁選的操控方式。由 `main.ts` 開場讀存檔、設定確定時寫入 */
  controlMode: ControlMode
  /**
   * 這一幀實際用不用搖桿（滑鼠或觸控）。**由 `playerControl` 每幀寫入**，與搖桿位置同一幀
   * 更新。`PlayerController` 讀這一格，不讀 `controlMode` —— 設定在幀中途改了，位置與模式
   * 仍是同一幀的
   */
  stickActive: boolean
  /** 設定頁選的搖桿回中 */
  stickRecenter: StickRecenter
  /**
   * 滑鼠搖桿的位置，−1…1，右、上為正，每軸各自夾在 ±1（`input/mouseStick.ts` 的 `stepStick`）。
   * 是位置不是桿量：送進指令之前還要過死區與曲線（`shapeStick`）
   */
  stickX: number
  stickY: number
  /**
   * 方向舵左右（A、D 按住）。飛行中（非上帝視角）寫；只有滑鼠搖桿讀它。
   * 放開一律清、`clearInputHolds` 清
   */
  rudderLeft: boolean
  rudderRight: boolean
  /** 0 ~ 1.1，1.1 為 WEP */
  throttle: number
  /** 右鍵是否按住 */
  lookActive: boolean
  /** 自由視角偏移，rad */
  lookYaw: number
  lookPitch: number
  /** 座艙裡右鍵轉頭累積的位移，畫面往右、往上，rad。每幀由座艙鏡頭吃掉 */
  seatLookRight: number
  seatLookUp: number
  /** `third` 機外、`bomb` 機腹投彈瞄具（`B` 切換） */
  viewMode: 'third' | 'bomb'
  /** 想坐在座艙裡（`C` 切換）。真的在不在要看內裝有沒有備好、投彈瞄具、陣亡等，見 `seated` */
  cockpit: boolean
  /** 座艙裡畫面跟著機身傾斜多少：1 跟著機身、0.5 一半、0 地平線永遠是平的（設定頁） */
  headTilt: number
  /** 座艙的垂直視野，度（設定頁） */
  cockpitFov: number
  /** 這一幀鏡頭在座艙裡。**由鏡頭每幀寫入** */
  seated: boolean
  /**
   * 按住望遠（鍵盤 `V`、觸控的望遠鈕）：鏡頭留在機外、視野收窄（`CameraRig`）。
   * 陣亡、放掉按住的鍵（`clearHolds`）時清掉；投彈瞄具與上帝視角下鏡頭不吃它
   */
  zoom: boolean
  /**
   * 自由視角靈敏度的倍率（`slewLook` 乘上它）。**由鏡頭每幀寫入**（`1 / 望遠倍率`）。
   * 瞄準不乘：瞄準位移照鏡頭 FOV 換算成角度，FOV 收窄就已經慢下來，再乘一次會慢兩次
   */
  lookScale: number
  /**
   * 設定頁的滑鼠／觸控靈敏度倍率，滑鼠移動與觸控拖曳的瞄準、自由視角都乘。
   * 由 `main.ts` 開場讀存檔、設定確定時寫入
   */
  mouseSensitivity: number
  /**
   * 這一台飛機掛得了彈嗎。**由 `main.ts` 在玩家換飛機時寫入。**
   *
   * 【為什麼不是 bindings 自己判斷】`bindings.ts` 是純 DOM 外殼，對飛機
   * 一無所知（見它的檔頭）。寫入點與 `rig.options.bombPoint` 相同
   * —— 那裡本來就是「玩家換了一台飛機」。
   */
  bombCapable: boolean
  /**
   * 這一台是**直接投彈的機種**（掛彈戰鬥機、Ju 87）：沒有投彈瞄具（模型沒有
   * `bombPoint`）但掛著炸彈。`B` 不切視角，而是直接投彈。**由 `main.ts` 在
   * 玩家換飛機時寫入**，與 `bombCapable` 互斥。
   *
   * 【為什麼不進投彈視角】那個視角是轟炸機機腹的瞄準鏡，平飛通過目標上空
   * 用的。戰鬥機與俯衝轟炸機是俯衝對準落點圈放彈 —— 鏡頭要留在機外看得到
   * 落點圈與地面。
   */
  bombRelease: boolean
  /**
   * 直接投彈機種的投彈鍵（`B`）累計按了幾次。**只增不減**，`PlayerController` 比對
   * 自己上次看到的次數，多了就投一次。
   *
   * 【為什麼是次數不是「按著沒有」】物理步在畫面幀裡批次跑。一次比一幀還短的
   * 輕點，按下與放開會落在兩步之間 —— 記「按著」的話那一下就不見了。
   */
  bombTaps: number
  /**
   * 玩家正在死亡鏡頭裡（陣亡到接手之間的那 2 秒）。**由 `main.ts` 每幀寫入。**
   *
   * 輸入層靠它擋掉右鍵轉頭與 `B`：那 2 秒沒有飛機可以操縱，鏡頭由
   * `deathCamAim` 接管，玩家的轉頭會把視線從擊殺者身上拉走。
   */
  dead: boolean
  /**
   * 扳機是否按住（滑鼠左鍵）。
   *
   * 【為什麼不是單幀旗標】射速時鐘吃的是「這一個物理步扳機在不在」，
   * 240 Hz 下一幀會走好幾步；單幀旗標會讓同一次點擊在多個步裡各觸發一次。
   */
  firing: boolean
  /**
   * 是否按住減速（S）。
   *
   * 與油門是**同一個鍵**：按住 S 同時收油門到下限並套用額外阻力。一鍵一概念，
   * 玩家不需要知道它在物理上做了什麼（M4 spec §2.1）。
   */
  braking: boolean
  /**
   * **自機**是否交給 AI 駕駛。純觀測用：讓同一顆 AI 同時開兩台，
   * 從外面看它到底怎麼打。
   *
   * 【為什麼是切換】接管之後必須拿得回操縱權，所以 `I` 是雙向的。M5 之前
   * 還有 `1`–`5` 可以切換靶機的駕駛者，20v20 裡沒有「靶機」這個角色了，
   * 那組按鍵連同 `droneAi` / `droneManoeuvre` 一起移除。
   *
   * 接管期間右鍵自由視角照常，左鍵失效（開火由 AI 的開火紀律決定）。
   */
  playerAi: boolean
  /**
   * 是否在上帝視角（`G`）。
   *
   * 【它同時開關代飛】進入時 `main.ts` 把 `playerAi` 設為 true，離開時設回
   * false —— 直接對應「取消上帝視角後就回到我自己飛」。副作用是進入前就
   * 開著的 `I` 也會被關掉；刻意不記憶原本的值，那是隱藏狀態，而這個副作用
   * 按一下 `I` 就回來了。
   *
   * 【滑鼠沿用 `aimDeltaX` / `aimDeltaY`】不新增第二組累積器 —— 兩組只會
   * 製造「這一幀該清哪一個」的問題。上帝視角下由 `main.ts` 餵給鏡頭而不是
   * `slewAimWorld`。
   */
  godView: boolean
  /** 顯示進階飛行讀數，預設關閉。 */
  flightReadouts: boolean
  /** 上帝視角的移動輸入。`godView` 為 false 時全部為 false */
  godMove: GodMove
  /**
   * 是否顯示指揮官的集合點（`O`）。**觀測工具，不影響任何模擬。**
   *
   * 【為什麼與 `godView` 獨立】要看的正是「跟拍某一架長機時，它與集合點的
   * 相對位置」—— 綁在上帝視角上就看不到那個畫面了。
   *
   * 【為什麼是切換而不是按住】它要觀察的是一個持續數十秒到數分鐘的現象
   * （集合令遲遲不解除），按住式的等於要按著幾分鐘。
   */
  orderMarkers: boolean
  /**
   * 記分板是否按住（Tab）。
   *
   * 【為什麼是按住而不是切換】看戰績是一個「瞄一眼」的動作。切換式的話，
   * 忘了關就會擋著半個畫面繼續打。
   */
  scoreboardHeld: boolean
  /**
   * 這一幀剛失去指標鎖定。**單幀旗標，呼叫端消費後自行清除。**
   *
   * 【為什麼暫停要靠它而不是 Escape 的 keydown】指標鎖定期間按 ESC，
   * 瀏覽器會解除鎖定並吃掉那個鍵盤事件 —— 那是安全行為，繞不過去
   * （M10 spec §8.2）。
   */
  pointerLockLost: boolean
  /**
   * 玩家這一幀要求暫停（觸控的暫停鈕、觸控操作中切到背景）。**單幀旗標，
   * 呼叫端消費後自行清除。**
   *
   * 觸控裝置沒有指標鎖，`pointerLockLost` 永遠不會成立，暫停要另一個入口。
   */
  pauseRequested: boolean
  /**
   * 玩家這一幀要求跳過開場導覽（空白鍵；觸控是點導覽層）。**單幀旗標，呼叫端
   * 每幀消費後清除** —— 沒在播導覽時也要清，否則下一場一開場就被跳掉
   */
  skipRequested: boolean
}

export function createInputState(): InputState {
  return {
    aimWorld: new Vector3(0, 0, -1),
    aimDeltaX: 0,
    aimDeltaY: 0,
    controlMode: 'aim',
    stickActive: false,
    stickRecenter: 'off',
    stickX: 0,
    stickY: 0,
    rudderLeft: false,
    rudderRight: false,
    throttle: CRUISE_THROTTLE,
    lookActive: false,
    lookYaw: 0,
    lookPitch: 0,
    seatLookRight: 0,
    seatLookUp: 0,
    viewMode: 'third',
    cockpit: false,
    headTilt: DEFAULT_HEAD_TILT,
    cockpitFov: DEFAULT_COCKPIT_FOV,
    seated: false,
    zoom: false,
    lookScale: 1,
    mouseSensitivity: 1,
    bombCapable: false,
    bombRelease: false,
    bombTaps: 0,
    dead: false,
    firing: false,
    braking: false,
    playerAi: false,
    flightReadouts: false,
    godView: false,
    godMove: {
      forward: false, back: false, left: false, right: false,
      up: false, down: false, boost: false,
    },
    orderMarkers: false,
    scoreboardHeld: false,
    pointerLockLost: false,
    pauseRequested: false,
    skipRequested: false,
  }
}
