import { DEG } from '../../core/math'
import { P51D } from '../../specs/p51d'
import { BF109K4 } from '../../specs/bf109k4'
import { F6F5 } from '../../specs/f6f5'
import { B17G } from '../../specs/b17g'
import { A6M5 } from '../../specs/a6m5'
import { G4M } from '../../specs/g4m'
import { GROUND_FLAK_SPEC } from '../../world/shipGuns'
import { A6M5_BOMB_LOADOUT } from '../../weapons/stores'
import { PLANT_LOW_FOG } from '../../world/leuna'
import { CONVOY, KILL, LEUNA_GROUND, TF58_GROUP } from './shared'
import type { MissionCard } from './types'

/** 盟軍線的三關。**這一條線的卡片只住在這裡。** */
export const ALLIES: readonly MissionCard[] = [
  {
    id: 'allies-m1', titleKey: 'mission.allies-m1.title', type: 'escort',
    summaryKey: 'mission.allies-m1.summary',
    placeKey: 'mission.allies-m1.place', period: { year: 1944, month: 3 },
    battle: {
      ...CONVOY, objectiveKey: 'mission.allies-m1.objective', bannerKey: 'mission.allies-m1.banner',
      blueSpec: P51D, redSpec: BF109K4, convoySpec: B17G,
      /**
       * 【藍隊 20 席用滿】4 架 P-51 加 16 架 B-17，沒有我方增援的空間。
       * 16 架排成三中隊箱型（`order.ts` 的 `pushBox`），一條橫線會超出抵達半徑。
       */
      blueCount: 4, redCount: 3,
      convoyCount: 16, convoyBox: true,
      // P-51 從箱型後方進場；預留直飛時的爬升，第三鏡與中央排 B-17 幾乎同高穿出。
      playerFlightOffset: { x: 0, y: -655, z: 900 },
      // 至少送達 6 架；存活與已抵達合計不足 6 架時判敗。
      need: 6,
      targetDistance: 8450,
      /**
       * 【優先突破護航、攻擊 B-17】提高被護送者的選敵權重，讓 Bf 109
       * 更集中攻擊轟炸機；距離、射擊角度與自衛仍由共用 AI 判斷。
       */
      convoyPriority: 30,
      interceptConvoy: 'theirs',
      // 以 250 km/h 真空速護航，出生與途中都使用同一個目標速度。
      convoyCruiseTas: 250 / 3.6,
      terrain: 'farmland',
      // 南北一條走廊：箱子從 z +5.5 km 飛到終點 −8.45 km，從側面進場的波次在 x +8.2 km
      arena: { x: 0, z: -3000, radius: 12000 },
      // 夏天的晴天積雲，在 4,000 m 的轟炸機腳下
      clouds: { yMin: 1200, yMax: 1800, amount: 'some' },
      /**
       * 【開場導覽】先認清護送的 B-17，再看攔截的 Bf 109，最後迎拍玩家飛越轟炸機群：
       *
       * ```
       *   1  領頭 B-17 開場在 (−1,000, 3,700, 5,000)，從左前上方近拍，慢慢靠近機首
       *   2  領頭 Bf 109 開場在 (750, 4,300, −5,000)，從左前上方迎拍，慢慢靠近
       *   3  玩家 P-51 由 (−750, 3,645, 5,900) 向北追上 B-17，鏡頭在機首前方回看；
       *      第三鏡貼近中央排穿出，收尾繞回同一架玩家飛機
       * ```
       *
       * 三段都跟著飛機移動，超越使用原本的速度差。**鏡位與秒數是起始值。**
       */
      intro: [
        {
          kind: 'follow', seconds: 3, subject: { air: 'blue', role: 'bomber' },
          back: -65, backTo: -40, up: 12, side: -38, lead: 0, fov: 42,
        },
        {
          kind: 'follow', seconds: 2.5, subject: { air: 'red', role: 'fighter' },
          back: -50, backTo: -30, up: 30, side: -40, lead: 0, fov: 30,
        },
        {
          kind: 'follow', seconds: 4.5, subject: { player: true },
          back: -40, backTo: -34, up: 5, side: -8, sideTo: -12, lead: 0, lookUp: 2, fov: 46,
        },
      ],
      /**
       * 【航程約 3 分鐘】終點在 z = −8,450、轟炸機出生在 z ≈ +5,000，
       * 以 250 km/h 巡航，計入抵達圈半徑與箱型縱深後約 3 分鐘達標。
       * 開場 3 架；任務計時 60、120 秒各加入 3 架，前一批是否存活不影響增援。
       *
       * 每批提前 5 秒預警，整場最多 3 + 3 + 3 = 9 架，不再全滅補回。
       * 全部的秒數與架數都是**起始值，由試飛裁定。**
       */
      waves: [
        {
          when: { kind: 'clock', at: 55 },
          warnKey: 'mission.allies-m1.wave.more', warnLead: 5,
          side: 'theirs', spec: BF109K4, count: 3,
        },
        {
          when: { kind: 'clock', at: 115 },
          warnKey: 'mission.allies-m1.wave.join', warnLead: 5,
          side: 'theirs', spec: BF109K4, count: 3,
        },
      ],
    },
  },
  {
    id: 'allies-m2', titleKey: 'mission.allies-m2.title', type: 'strike',
    summaryKey: 'mission.allies-m2.summary',
    // 【與德 M1 是同一場的兩個座位】空域要不同 —— 簡報的護欄要求各關互不
    // 相同；這一關的視角在廠區上空，德 M1 在梅澤堡外圍攔截
    placeKey: 'mission.allies-m2.place', period: { year: 1944, month: 11 },
    battle: {
      objectiveKey: 'mission.allies-m2.objective', bannerKey: 'mission.allies-m2.banner',
      blueSpec: B17G, redSpec: BF109K4, convoySpec: null,
      /**
       * 【十二架分三群擺開】玩家在中間那一群的前頭，前後各一群
       * （`order.ts` 的 `stackedEntry`：前後 500 m、左右錯半個身位、高度分層）。
       * **只是開場站位，不編隊** —— 每一架自成一個小隊（`soloBombers`），
       * 十一架 AI 照自己的攻擊航路投（`ai/strikeRun.ts`）。
       *
       * 【為什麼不是四架】史實這一場第八航空軍出動六百多架；四架在畫面上
       * 是一支巡邏隊，不是一次轟炸。**起始值，由試飛裁定。**
       *
       * 開場四架 Bf 109 由 `headOn` 放在正前方，接近約 40 秒 —— 1944 年
       * 標準的十二點鐘正面攻擊
       */
      blueCount: 12, redCount: 4,
      blueStacked: true,
      convoyCount: 0, convoyPriority: 1,
      targetDistance: 0, targetRadius: 0, seconds: Infinity,
      entry: 'headOn',
      terrain: 'leuna',
      ambientFog: {
        places: PLANT_LOW_FOG, tint: 0xbab7aa,
        every: 0.48, spread: 170, sizeFrom: 50, sizeTo: 360,
        alpha: 0.22, liftMin: 10, liftMax: 28,
      },
      // 進場走廊加上廠區；最遠的是廠區東南角的重砲（5.4, −12.0 km）
      arena: { x: 0, z: -4000, radius: 13000 },
      // 高過 1,500 m 的投彈高度，不擋攻擊路線
      clouds: { yMin: 2000, yMax: 2600, amount: 'few' },
      // 洛伊納地形會將一般正午套成秋天正午的完整色盤，與遭遇戰一致。
      timeOfDay: 'noon',
      /**
       * 【1,500 m 而不是預設的 4,000】史實的投彈高度在 7,000 m 以上，但
       * 那個高度上廠區只剩一片灰色的紋理，而投下的彈要飛四十秒才落地。
       * **起始值，由試飛裁定。**
       */
      altitude: 1500,
      ground: LEUNA_GROUND,
      /**
       * 【開場導覽】廠區設施、高空俯拍煉油廠，再接回進場的 B-17：
       *
       * ```
       *   1  從西南側低角度橫移，看冷卻塔 (−709, −7,242)、儲氣槽 (−683, −7,125)
       *      與煙囪 (−560, −7,214)，三座都是可炸的任務目標
       *   2  從廠區上方約 1,200 m 向北俯拍，緩緩推進，交代煉油廠的建物與道路配置
       *   3  玩家 B-17 開場在 (−750, 1,350, 5,000)，從左前方約 55 m 迎拍並緩緩靠近；
       *      前景保留玩家完整機身特寫，後景帶入其他轟炸機，收尾繞回同一架飛機的機尾
       * ```
       *
       * 廠區與砲位用離地高度，飛機鏡頭跟隨進場。**鏡位與秒數是起始值。**
       */
      intro: [
        {
          kind: 'pan', seconds: 3, aboveGround: true, fov: 45,
          from: { x: -880, y: 30, z: -7040 }, to: { x: -850, y: 30, z: -7030 },
          lookFrom: { x: -650, y: 35, z: -7200 }, lookTo: { x: -650, y: 35, z: -7200 },
        },
        {
          kind: 'pan', seconds: 3, aboveGround: true, fov: 55,
          from: { x: -450, y: 1200, z: -6350 }, to: { x: -400, y: 1100, z: -6550 },
          lookFrom: { x: -250, y: 0, z: -7250 }, lookTo: { x: -200, y: 0, z: -7350 },
        },
        {
          kind: 'follow', seconds: 2.5, subject: { player: true },
          back: -55, backTo: -50, up: -3, side: -12, lead: 0, lookUp: 6, fov: 45,
        },
      ],
      /**
       * 【這一關的高砲射速是通用值的兩倍】洛伊納是德國本土最密的火網之一，
       * 而 `GROUND_FLAK_SPEC` 的 15 發/分是路邊一座砲位的值。
       *
       * 30 發/分超出 88 的持續射速（史實約 20），與 5 吋砲初速訂 450（真砲
       * 790）同一個性質：那一層的存在條件是手感。**起始值，由試飛裁定。**
       */
      flakSpec: { ...GROUND_FLAK_SPEC, roundsPerMinute: 30 },
      // 【炸毀任意六座】計數的池是廠區十二座構件與四十八座砲位 —— 全部都是
      // 敵方的地面目標。**起始值**
      destroyCount: 6,
      waves: [{
        when: { kind: 'clock', at: 90 },
        warnKey: 'mission.allies-m2.wave.rear',
        warnLead: 5,
        side: 'theirs', spec: BF109K4, count: 4,
        // 【從後方】對應突擊大隊從尾部衝進轟炸箱。省略的話沿用紅方的正面
        // 進場，會生在前方反向飛來
        starboard: Math.PI,
      }],
    },
  },
  {
    id: 'allies-m3', titleKey: 'mission.allies-m3.title', type: 'annihilate',
    summaryKey: 'mission.allies-m3.summary',
    placeKey: 'mission.allies-m3.place', period: { year: 1945, month: 4 },
    battle: {
      ...KILL,
      objectiveKey: 'mission.allies-m3.objective', bannerKey: 'mission.allies-m3.banner',
      blueSpec: F6F5, redSpec: A6M5,
      // 【零戰掛爆戦】1945 年 4 月的沖繩，零戰掛彈攻擊第 58 特遣艦隊。A6M5 預設
      // 不掛彈，只有這一關指定；依機種複寫，第五批陸攻的魚雷不受影響
      loadouts: { a6m5: A6M5_BOMB_LOADOUT },
      // 敵方攻擊隊的任務是攻擊航母；選船優先權與艦級血量分開。
      shipPriority: { theirs: 'essex' },
      // 【右舷那一路第一隊打近側的巡洋艦】`TF58_GROUP` 第 2 艘（x = +500）。右舷那一路
      // 從 +x 側進場，不必橫越艦隊。重生之後仍打它，沉了才回去打航母
      squadShips: [{ side: 'theirs', squad: 2, ship: 2 }],
      /**
       * 【開場十六架分兩路，被殲滅的小隊整隊重生】掛彈的零戰走的是掃射航路
       * （`ai/bombRun.ts` 的落彈點瞄準）：機首指著艦隊一路壓下去、投彈、
       * 再拉起。那條航路把自己送進近迫火網。
       *
       * 【十六架是門檻，不是喜好】投彈點在離目標約 600 m 的斜距上，而它們
       * 在 900 m 附近就開始掉。實測開場八架時**一枚都投不出來**：每一架都
       * 死在 900 到 600 那一段。十六架同時到，防空火力分不完，才有幾架
       * 突得進去（十枚）。
       *
       * 分兩路的用意也是分散火力：艦隊的防空要同時顧兩個方位，八架 F6F
       * 分頭攔也只擋得下一部分。重生讓畫面上一直有東西在進場，而席位維持
       * 16 + 8 —— 同時在場的架數不比開場多。
       */
      blueCount: 8, redCount: 16,
      // 【藍隊貼著艦隊低空待命】守的是原點的艦隊；擺在對頭那 5 km 外的話，
      // 敵機投完彈玩家才趕到
      entry: 'carrierGuard',
      redStarboard: 45 * DEG,
      terrain: 'sea',
      // 圍著艦隊；最遠的是雷擊波次的出生點（3.6, −10.2 km）。重生的零戰最多在界外
      // 0.5 km 出生，出生後朝艦隊飛進來
      arena: { x: 0, z: -2000, radius: 12000 },
      // 熱帶海上的積雲低
      clouds: { yMin: 600, yMax: 900, amount: 'some' },
      fleet: TF58_GROUP,
      // 【開場導覽】先貼著海面沿航母右舷由艦首滑到艦尾，再從領頭零戰的右前下方近拍。
      // 第 6 秒領頭機約在 (315, 1,482, −4,234)，後景同路零戰向 x 536～1,415、
      // 高度 1,544～1,719 m 展開；沿隊列斜向看回去，前景留完整機身，後景多架以天空襯托。
      // 第三鏡從玩家 F6F 左前上方近拍，再繞回同一架飛機的操作視角。
      // **鏡位與秒數是起始值。**
      intro: [
        {
          kind: 'follow', seconds: 3.5, subject: { ship: 'vital' },
          back: -220, backTo: 120, up: 30, side: 260, lead: 0, lookUp: 20,
        },
        {
          kind: 'follow', seconds: 3.5, subject: { air: 'red', role: 'fighter' },
          back: -22, backTo: -18, up: -4, side: 42, lead: 0, lookUp: 2, fov: 38,
        },
        {
          kind: 'follow', seconds: 3, subject: { player: true },
          back: -24, backTo: -20, up: 6, side: -28, sideTo: -32, lead: 0, lookUp: 1, fov: 38,
        },
      ],
      /**
       * 【2,000 m 而不是預設的 4,000】G4M 進場之後要降到
       * `ai/torpedoRun.ts` 的 `RUN_ALTITUDE`（150 m）才投得出雷，從
       * 4,000 m 掉下來那一段是空白時間。**起始值，由試飛裁定。**
       */
      altitude: 2000,
      /**
       * 【哪一支小隊被殲滅，那一支就整隊重生】掛彈的零戰是被**防空砲**打掉
       * 的，不是被 F6F 攔掉的：一架活到離航母 936 m、剛切進落彈點瞄準，
       * 零點三秒後陣亡。四支小隊各自在防空網前面死光、各自重生，場上於是
       * 一直有零戰在進場，而同時在場的不超過十六架。
       *
       * 【六批】開場 16 加重生 24，共 40 架次零戰。
       *
       * 【`warnLead` 那幾秒不會被判成勝利】`MissionInputs.redInbound`
       * 擋著（`defend` 的勝利條件讀它），等重生的小隊也算在路上。少了那
       * 一格，紅方在預警期間歸零會先判勝、下一批永遠不來。
       *
       * 全部的數字都是**起始值，由試飛裁定**。
       */
      recycle: {
        side: 'theirs', role: 'fighter', batches: 6,
        // 【不宣稱方位】重生的橫向槽位把它推到開場那兩路之外，實際方位
        // 因此不等於這裡設的 45°。寫「發生了什麼」，不要寫「在哪裡」
        //
        // 【寫成無線電通報，不寫批數】玩家不知道也不該知道自己在打第幾批
        // —— 那是設定檔的內部結構。1945 年的第 58 特遣艦隊有戰鬥機管制台，
        // 雷達通報就是這一則訊息的來源
        warnKey: 'mission.allies-m3.recycle',
        warnLead: 5,
        starboard: 45 * DEG,
        // 第一個重生、還沒有指定船的小隊打另一艘巡洋艦（`TF58_GROUP` 第 1 艘，x = −500）
        ships: [1],
      },
      /**
       * 【陸攻跟著第四批重生進場】它與零戰的節奏綁在一起：玩家打得越快，
       * 雷擊來得越早。批數只增不減，所以不必兜底。
       */
      waves: [
        {
          when: { kind: 'batch', at: 4 },
          warnKey: 'mission.allies-m3.wave.torpedo',
          warnLead: 6,
          side: 'theirs', spec: G4M, count: 4,
          /**
           * 【10 km 而不是紅方開局的 5 km】開局那一點太近，雷擊機一生成就
           * 貼在艦隊眼前。兩倍遠約多飛四十秒，所以進場批次也提前一批。
           *
           * **起始值，由試飛裁定。**
           */
          along: -1,
          /**
           * 【1,000 而不是任務高度的 2,000】投雷高度是 150 m。從 2,000 掉
           * 下來的話飛到航母正上方時還在下降，姿態進不了投放包絡就不准鎖
           * 航向，整個第一趟帶著雷飛過去，繞回來才投得出，而那時水中航程
           * 只剩一百多公尺 —— 雷幾乎是貼著船身入水的。
           *
           * **起始值，由試飛裁定。**
           */
          altitude: 1000,
        },
      ],
    },
  },
]
