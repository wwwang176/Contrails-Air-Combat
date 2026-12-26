import { P51D } from '../../specs/p51d'
import { BF109K4 } from '../../specs/bf109k4'
import { B17G } from '../../specs/b17g'
import { HE111 } from '../../specs/he111'
import { FLARE_DROPS, PARKED_ROWS as POLTAVA_PARKED } from '../../world/poltava'
import {
  DUMPS as ASCH_DUMPS, FLAK_SITES as ASCH_FLAK, HOLD_ROWS as ASCH_HOLD, PARKED_ROWS as ASCH_PARKED,
  TAKEOFF_LINE,
} from '../../world/asch'
import { GROUND_FLAK_SPEC } from '../../world/shipGuns'
import { JU87 } from '../../specs/ju87'
import { YAK1B } from '../../specs/yak1b'
import { FW190 } from '../../specs/fw190'
import {
  ARTILLERY_ZONE, BATTLE_HAZE, COLUMN_GAP, COLUMN_SPEED, COLUMN_STAGGER, COLUMN_TURN_RADIUS, GERMAN_AT_GUNS,
  GERMAN_DUG_PANZERS, GERMAN_DUG_PANZER_SCRIPTED, GERMAN_FLAK, GERMAN_INFANTRY, GERMAN_MORTARS, GERMAN_RESERVE_EAST,
  GERMAN_RESERVE_WEST, GERMAN_TRUCKS, RZHEV_DUSTS, RZHEV_SMOKES, SOVIET_DEPLOY, SOVIET_FLAK, SOVIET_INFANTRY,
  SOVIET_MORTARS, SOVIET_ROUTE_A, SOVIET_ROUTE_B, SOVIET_SUPPORT_GUNS, STALLED_SOVIET_TANKS, WRECK_GERMAN_PANZERS,
  WRECK_SOVIET_TANKS,
} from '../../world/rzhev'
import { POLTAVA_GROUND } from './shared'
import type { GroundEntry, MissionCard, MissionTrigger } from './types'

/**
 * Y-29 的地面目標：16 架 P-51（停機墊 12、跑道頭 4）、兩堆油桶、12 輛 M16 防空
 * 半履帶車，全部是紅方的。佈局在 `world/asch.ts`；營房、補給堆與其餘的車是佈景，
 * 不在這裡。
 */
const ASCH_GROUND: readonly GroundEntry[] = [
  ...[...ASCH_PARKED, ...ASCH_HOLD].map((p): GroundEntry => ({
    unit: 'parkedP51', team: 'red', x: p.x, z: p.z, heading: p.heading,
  })),
  ...ASCH_DUMPS.map((d): GroundEntry => ({
    unit: d.kind, team: 'red', x: d.x, z: d.z, heading: d.heading,
  })),
  ...ASCH_FLAK.map((s): GroundEntry => ({
    unit: 'usFlakTrack', team: 'red', x: s.x, z: s.z, heading: s.heading,
  })),
]

/**
 * 勒熱夫的固定地面單位。佈局在 `world/rzhev.ts`。德軍（藍）守村南的陣地，蘇軍（紅）在無人地帶以南。
 *
 * 【殘骸與劇本】`killAt: 0` 的是開場就燒著的殘骸；其餘 `killAt` 是地面戰的戲裡
 * 照劇本被打掉的那幾輛。劇本打掉的不算進摧毀數。
 *
 * 【紅隊的殘骸與劇本戰車是 `tankDug`，不是 `tank`】同一個 T-34 模型、也會冒煙，但 `tank` 是
 * 第二段要數的單位：用 `tankDug` 才不會讓第一段先炸掉的戰車把第二段的數量湊滿，
 * `campaigns.test.ts` 也不准紅隊帶 `killAt` 的條目是任務目標的單位。
 */
const RZHEV_GROUND: readonly GroundEntry[] = [
  ...GERMAN_AT_GUNS.map((s): GroundEntry => ({ unit: 'atGun', team: 'blue', ...s })),
  ...GERMAN_DUG_PANZERS.map((s, i): GroundEntry => ({
    unit: 'panzer4', team: 'blue', ...s,
    ...(i === GERMAN_DUG_PANZER_SCRIPTED.index ? { killAt: GERMAN_DUG_PANZER_SCRIPTED.at } : {}),
  })),
  ...WRECK_GERMAN_PANZERS.map((s): GroundEntry => ({ unit: 'panzer4', team: 'blue', ...s, killAt: 0 })),
  ...WRECK_SOVIET_TANKS.map((s): GroundEntry => ({ unit: 'tankDug', team: 'red', ...s, killAt: 0 })),
  ...STALLED_SOVIET_TANKS.map((s): GroundEntry => ({
    unit: 'tankDug', team: 'red', x: s.x, z: s.z, heading: s.heading, killAt: s.killAt,
  })),
  ...GERMAN_INFANTRY.map((s): GroundEntry => ({ unit: 'infantry', team: 'blue', ...s })),
  ...SOVIET_INFANTRY.map((s): GroundEntry => ({ unit: 'infantry', team: 'red', ...s })),
  ...GERMAN_FLAK.map((s): GroundEntry => ({ unit: 'flakLight', team: 'blue', ...s })),
  ...SOVIET_FLAK.map((s): GroundEntry => ({ unit: 'flakLight', team: 'red', ...s })),
  ...SOVIET_SUPPORT_GUNS.map((s): GroundEntry => ({ unit: 'atGun', team: 'red', ...s })),
  ...GERMAN_MORTARS.map((s): GroundEntry => ({ unit: 'mortar', team: 'blue', ...s })),
  ...SOVIET_MORTARS.map((s): GroundEntry => ({ unit: 'mortar', team: 'red', ...s })),
  ...GERMAN_TRUCKS.map((s): GroundEntry => ({ unit: 'deTruck', team: 'blue', ...s })),
]

/**
 * 第一段要炸掉幾門蘇軍支援砲。**不必全部殲滅** —— 炸到這個數，蘇軍的第二梯隊戰車就投入，德軍的預備隊
 * 反擊，剩下的砲由德軍的反坦克砲打掉（`mopUp`）。**起始值，由試飛裁定。**
 */
const BREAKTHROUGH_GUNS = 7

/** 蘇軍支援砲炸夠數：蘇軍戰車縱隊出發、德軍預備隊反擊、目標換成突擊的 T-34、剩下的砲被打掉，同一刻 */
const RZHEV_BREAKTHROUGH: MissionTrigger = { kind: 'destroyed', atLeast: BREAKTHROUGH_GUNS, unit: 'atGun' }

/**
 * 德軍線的卡片。**這一條線的卡片只住在這裡。**
 *
 * 【陣列順序就是選單順序】選單的「第 N 關」是位置 + 1。id 不跟著位置走（測試與 i18n 的鍵都以 id 取卡），
 * 所以 `germany-m4` 排在 `germany-m1` 後面、第二關。
 */
export const GERMANY: readonly MissionCard[] = [
  {
    id: 'germany-m1', titleKey: 'mission.germany-m1.title', type: 'intercept',
    summaryKey: 'mission.germany-m1.summary',
    placeKey: 'mission.germany-m1.place', period: { year: 1944, month: 11 },
    battle: {
      objectiveKey: 'mission.germany-m1.objective', bannerKey: 'mission.germany-m1.banner',
      blueSpec: BF109K4, redSpec: P51D, convoySpec: B17G,
      /**
       * 【在路途上攔截】B-17 是 transit：從進場點直飛終點、不迴轉、不投彈。
       * 每架只飛一趟；十四架全部擊落獲勝，任何一架抵達終點就突破攔截、判敗。
       *
       * 【沒有地面目標、沒有廠區】廠區屬於盟 M2。地形是晚秋的內陸（農地的高度場
       * 配洛伊納的色盤）—— `leuna` 會把廠區的墊面與佈景烤進地形，拿掉 `ground`
       * 之後靜態的工廠仍然在。
       *
       * 【開場沒有戰鬥機】護航的 P-51 全部由波次給，`redSpec` 是它們的機種。
       */
      // 4＋2 兩個分隊；14 架轟炸機分三排進場，保留隊友支援與逐批攔截的時間。
      blueCount: 6, redCount: 0,
      convoyCount: 14, convoyPriority: 1,
      convoyRows: { size: 6, depth: 600 },
      convoyCruiseTas: 250 / 3.6,
      interceptConvoy: 'mine',
      // 紅方只要抵達一架就贏；必須攔下全部轟炸機。
      need: 1,
      // 編隊中心從 z = −5 km 飛向 +16.85 km，250 km/h 下約五分鐘進入終點圈。
      targetDistance: 16850, targetRadius: 1000, seconds: Infinity,
      entry: 'headOn',
      terrain: 'autumnFarmland',
      // 戰場中心隨航線往南移，讓進場點與終點圈都留在戰場範圍內；最遠的增援
      // P-51 離圓心約 11.9 km，半徑留 1 km 以上，玩家追擊剛進場的護航機不會出界。
      arena: { x: 750, z: 5900, radius: 13000 },
      // 秋冬陰天的層積雲
      clouds: { yMin: 800, yMax: 1500, amount: 'many' },
      timeOfDay: 'noon',
      /**
       * 【開場導覽】先認清攔截目標，再交代護航威脅與我方戰鬥機：
       *
       * ```
       *   1  B-17 按 6＋6＋2 分三排，排距 600 m、橫向間距 200 m；
       *      從它右前側近拍，沿隊列看過去，前景一架特寫、後景帶出整批轟炸機
       *   2  領頭 P-51 開場在 (3,150, 3,700, −5,000)，從左前上方迎拍，辨識護航機
       *   3  玩家長機 Bf 109 開場在 (−350, 4,300, 5,000)，從右前下方沿左後側僚機隊列迎拍；
       *      長機在前景，僚機落後約 120 m 且高 50 m，最後接回玩家視角
       * ```
       *
       * 三段都跟著飛機移動並慢慢靠近；只有 B-17 是擊落計數的目標。**鏡位與秒數是起始值。**
       */
      intro: [
        {
          kind: 'follow', seconds: 3, subject: { air: 'red', role: 'bomber' },
          back: -22, backTo: -17, up: 6, side: 45, lead: 0, lookUp: 4, fov: 42,
        },
        {
          kind: 'follow', seconds: 3, subject: { air: 'red', role: 'fighter' },
          back: -45, backTo: -32, up: 14, side: -25, lead: 0, fov: 30,
        },
        {
          kind: 'follow', seconds: 2.5, subject: { player: true },
          back: -14, backTo: -10, up: -8, side: 26, lead: 0, lookUp: 0, fov: 34,
        },
      ],
      // 開場護航 4＋2 架，第 45 秒再來 4 架；紅隊席位 14 + 4 + 2 + 4 = 24。
      waves: [
        {
          when: { kind: 'clock', at: 0 },
          warnKey: 'mission.germany-m1.wave.escort',
          warnLead: 0,
          side: 'theirs', spec: P51D, count: 4,
        },
        {
          when: { kind: 'clock', at: 0 },
          warnKey: 'mission.germany-m1.wave.escort',
          warnLead: 0,
          side: 'theirs', spec: P51D, count: 2,
        },
        {
          // 第 41 秒預警，加上 4 秒預警時間，於第 45 秒進場。
          when: { kind: 'clock', at: 41 },
          warnKey: 'mission.germany-m1.wave.more',
          warnLead: 4,
          side: 'theirs', spec: P51D, count: 4,
        },
      ],
    },
  },
  {
    id: 'germany-m4', titleKey: 'mission.germany-m4.title', type: 'strike',
    summaryKey: 'mission.germany-m4.summary',
    placeKey: 'mission.germany-m4.place', period: { year: 1942, month: 11 },
    battle: {
      objectiveKey: 'mission.germany-m4.objective', bannerKey: 'mission.germany-m4.banner',
      blueSpec: JU87, redSpec: P51D, convoySpec: null,
      // 【開場沒有敵機】`redCount` 是 0，`redSpec` 只是型別要填；蘇軍戰鬥機走下面的 `waves`
      // 【村在敵我正中】第一批在村中心北邊 2 km（局部座標 (0, −2,911.5)）、機首朝南對著村；Yak 在村中心
      // 南邊 2 km、機首朝北，兩邊對頭。見 `STRIKE_FROM_NORTH`。
      // 【2 + 2 + 2】三批各兩架，相鄰兩批往北前後差 2,300 m：開場速度約 81 m/s；Ju 87 一輪約 72 秒，
      // 三批的俯衝大致錯開三分之一輪。**起始值，由試飛裁定**
      //
      // 【護航六架】與 Ju 87 同一刻生成：3 + 3 兩個小隊，在轟炸機上方 600 m、落在領頭 Ju 87 後方 500～800 m
      // （`depth` 590 加上每架 0～60 m 的隊形縱深）、左右各 ±400 m，Yak 來時就在玩家身邊。Bf 109 K-4 只是
      // 代用的機型。開場空速是 `tas` 的 0.5（約 100 m/s，與 Ju 87 的 81 m/s 同一個量級）：照戰鬥機的
      // 187 m/s 會一開場就超過轟炸機、掉頭回來，機首背對村莊
      blueCount: 6, redCount: 0,
      // 【冬季塗裝】雪地上的綠飛機太顯眼；Ju 87、Yak-1B 與護航的 Bf 109 都穿白漆。只影響畫面
      liveries: { ju87: 'winter', yak1b: 'winter', bf109k4: 'winter' },
      // 【地面的車也刷白】1942–43 冬天的勒熱夫，蘇軍與德軍的戰車、砲、卡車都塗白漆。敵我靠標記分辨
      groundLivery: 'winter',
      // 【Ju 87 用戰鬥機的手感】爬回 800 m 進場高度太慢，一輪俯衝的節奏拖沓。戰鬥機那一組的功率與阻力
      // 同倍率放大：800 m 爬升 9.2 → 13.7 m/s、極速不動（358 → 360 km/h），而且倍率不超過戰鬥機。
      // 平常（遭遇戰、其他任務、機庫）它仍是轟炸機的手感。**起始值，由試玩裁定**
      feels: { ju87: 'fighter' },
      blueWaves: { size: 2, depth: 2300, escort: { spec: BF109K4, count: 6, depth: 590, speed: 0.5 } },
      // 護航與 Yak 都是開場的陣容：簡報列出 K-4 ×6 與 Yak-1B ×6
      briefsOpening: true,
      convoyCount: 0, convoyPriority: 1,
      targetDistance: 0, targetRadius: 0, seconds: Infinity,
      entry: 'strikeFromNorth',
      terrain: 'rzhev',
      // 戰場加上三批 Ju 87 從北邊進場的航線
      arena: { x: -3000, z: 0, radius: 10000 },
      // 高過 Ju 87 的 800 m 進場俯衝
      clouds: { yMin: 1500, yMax: 2200, amount: 'some' },
      // 【清晨】十一月日出後的低太陽；雪原與霧，地平線一片灰白
      timeOfDay: 'winterMorning',
      /**
       * 【2,000 m】俯衝轟炸要有高度可以換；輕型防空的射程 2,640 m 打得到。
       * **起始值，由試飛裁定。**
       */
      altitude: 2000,
      ground: RZHEV_GROUND,
      /**
       * 【開場導覽】一發砲彈接兩個鏡頭，再跟拍 Ju 87：
       *
       * ```
       *   1  蘇軍反坦克砲 (−3,040, 3,291) 的正前方偏 15°、離它 13→11 m、離地 1.6 m 平拍；
       *      第 1.1 秒它朝德軍 IV 號 (−2,892, 2,761) 開一發；德軍的回擊落在它周圍
       *   2  跳切到那輛 IV 號，15° 俯視，鏡頭在它側面 50 m（與彈道垂直）。砲彈飛 550 m 約 1.2 秒，
       *      切過來 0.3 秒就落在它前方 14 m（偏向砲那一側）；之後還有三發陸續落在它周圍
       *   3  玩家 Ju 87 後方 45 m、上方 25 m 跟拍；第 6 秒約在 (−2,790, 1,687, 311)，
       *      以機身為中心俯看前方戰場，收尾保持跟隨玩家並漸變到操作視角
       * ```
       *
       * 砲→IV 號的方向約 (0.27, −0.96)，與它垂直的是 (0.96, 0.27)。這一發只有畫面，不扣血。
       * 最前面那輛 IV 號 (−3,495, 2,794) 開場就是燒著的殘骸，所以選這一輛。**鏡位與秒數是起始值。**
       */
      intro: [
        {
          kind: 'pan', seconds: 2, aboveGround: true, fov: 40,
          from: { x: -3033.7, y: 1.6, z: 3279.8 }, to: { x: -3034.7, y: 1.6, z: 3281.5 },
          lookFrom: { x: -3040.3, y: 1, z: 3291 }, lookTo: { x: -3040.3, y: 1, z: 3291 },
          fires: [
            // 德軍回擊：IV 號與兩門反坦克砲朝這門砲打，在鏡頭裡落在它後方與兩側（1.2～1.8 秒落地）
            { at: 0, from: { x: -2892.4, z: 2760.7 }, to: { x: -3040.3, z: 3291 }, miss: { x: -21.5, z: 12.8 } },
            { at: 0.05, from: { x: -2723.8, z: 2696.9 }, to: { x: -3040.3, z: 3291 }, miss: { x: -6.7, z: 30.9 } },
            { at: 0, from: { x: -3224.2, z: 2530.3 }, to: { x: -3040.3, z: 3291 }, miss: { x: 6.7, z: 20.2 } },
            // 這門砲朝 IV 號開火：切到下一段 0.3 秒後落地
            { at: 1.1, from: { x: -3040.3, z: 3291 }, to: { x: -2892.4, z: 2760.7 }, miss: { x: -3.8, z: 13.5 } },
            // 旁邊的砲也打 IV 號：下一段 0.9 秒落地
            { at: 1.5, from: { x: -2832.3, z: 3390.2 }, to: { x: -2892.4, z: 2760.7 }, miss: { x: 4.8, z: -17.3 } },
          ],
        },
        {
          kind: 'pan', seconds: 2.5, aboveGround: true, fov: 40,
          from: { x: -2846.1, y: 13, z: 2780.9 }, to: { x: -2850.9, y: 13, z: 2779.6 },
          lookFrom: { x: -2894.3, y: 2, z: 2767.5 }, lookTo: { x: -2894.3, y: 2, z: 2767.5 },
          // 再兩門砲打 IV 號：這一段 1.5、2.2 秒落地。落點散在它前後左右
          fires: [
            { at: 0, from: { x: -2571.8, z: 3373.3 }, to: { x: -2892.4, z: 2760.7 }, miss: { x: -11.8, z: 5 } },
            { at: 0.6, from: { x: -3336.3, z: 3351.1 }, to: { x: -2892.4, z: 2760.7 }, miss: { x: 10.1, z: -6.5 } },
          ],
        },
        {
          kind: 'follow', seconds: 3, subject: { player: true },
          back: 45, up: 25, side: 20, lead: 0, lookUp: 0,
        },
      ],
      /**
       * 【四支縱隊全部藏著，同一個觸發出發】蘇軍兩支戰車（各 10 輛）從戰場框外的南邊沿斜路與南路進來、
       * 停在雷帶南緣外；德軍兩支預備隊（各 10 輛 IV 號）從村北沿村的東西外側南下。蘇軍藏著是為了第二段
       * 的數量：開場就在場上的話，第一段先炸掉的戰車會把第二段的 8 輛湊滿
       */
      columns: [
        {
          team: 'red', route: SOVIET_ROUTE_A, speed: COLUMN_SPEED, turnRadius: COLUMN_TURN_RADIUS,
          gap: COLUMN_GAP, stagger: COLUMN_STAGGER, deploy: SOVIET_DEPLOY, units: Array<'tank'>(10).fill('tank'),
          depart: RZHEV_BREAKTHROUGH, hidden: true,
        },
        {
          team: 'red', route: SOVIET_ROUTE_B, speed: COLUMN_SPEED, turnRadius: COLUMN_TURN_RADIUS,
          gap: COLUMN_GAP, stagger: COLUMN_STAGGER, deploy: SOVIET_DEPLOY, units: Array<'tank'>(10).fill('tank'),
          depart: RZHEV_BREAKTHROUGH, hidden: true,
        },
        {
          team: 'blue', route: GERMAN_RESERVE_WEST, speed: COLUMN_SPEED, turnRadius: COLUMN_TURN_RADIUS,
          gap: COLUMN_GAP, stagger: COLUMN_STAGGER, units: Array<'panzer4'>(10).fill('panzer4'),
          depart: RZHEV_BREAKTHROUGH, hidden: true,
        },
        {
          team: 'blue', route: GERMAN_RESERVE_EAST, speed: COLUMN_SPEED, turnRadius: COLUMN_TURN_RADIUS,
          gap: COLUMN_GAP, stagger: COLUMN_STAGGER, units: Array<'panzer4'>(10).fill('panzer4'),
          depart: RZHEV_BREAKTHROUGH, hidden: true,
        },
      ],
      // 【第一段：蘇軍支援砲炸掉七門】防空、步兵、殘骸打得掉但不算
      destroyCount: BREAKTHROUGH_GUNS, destroyUnit: 'atGun',
      // 【炸夠數之後，剩下的砲由德軍的反坦克砲與戰車打掉】只打敵方；劇本打掉的不算摧毀數，畫面上由
      // 地面戰的戲補一發命中的砲彈。**起始值，由試飛裁定**
      mopUp: { when: RZHEV_BREAKTHROUGH, unit: 'atGun', within: [12, 45] },
      // 【第二段：突擊的 T-34 炸掉 8 輛】二十輛裡的八輛，其餘由德軍的戰車與反坦克砲對付。**起始值，由試飛裁定**
      retarget: {
        when: RZHEV_BREAKTHROUGH, messageKey: 'mission.germany-m4.retarget',
        destroyCount: 8, destroyUnit: 'tank',
      },
      // 【節奏】戰車與砲一台平均 4 秒一發，再慢從空中看起來像沒在交火；步兵不吃這個週期，一串一串連發
      // （`render/groundBattle.ts` 的 `INFANTRY_BURST_*`）。砲兵的彈著 1.6 秒一柱
      theater: {
        shooters: ['panzer4', 'tank', 'tankDug', 'atGun', 'infantry', 'mortar'],
        period: 4,
        range: 1500,
        artillery: { ...ARTILLERY_ZONE, period: 1.6 },
        smokes: RZHEV_SMOKES,
        haze: BATTLE_HAZE,
        // 白霧：雪原的霧是白的，不是砲擊揚起的灰黃塵煙。**起始值，拿眼睛校**
        fogColor: 0xe8edf1,
      },
      // 村莊懸浮塵霧與其他關卡共用環境霧池；配色維持與本關高度霧一致。
      ambientFog: {
        places: RZHEV_DUSTS, tint: 0xe8edf1, skyMix: 0.4, shade: 0.85, shadeJitter: 0.3,
        every: 0.15, spread: 70, sizeFrom: 30, sizeTo: 200,
        alpha: 0.35, liftMin: 8, liftMax: 40,
      },
      /**
       * 【蘇軍戰鬥機六架】開場就預警、5 秒後兩批各三架 Yak-1B 在村中心南邊 2 km 朝北出現，不等玩家的戰果。
       * 兩批的橫向槽位各 ∓½（±400 m）：預設外推 3 格會生在軸線外 2.4 km，擦邊而過、不是對頭。
       *
       * 【Yak 先打 Ju 87】`bomberPriority` 讓 Ju 87 在 Yak 的目標評分裡值 20 倍，不去纏護航機。
       *
       * 【護航機只打飛機】`airOnly`：沒被分到目標的僚機預設去掃射地面，敵機進場前整隊也會離開
       * 轟炸機去掃地、或直飛出場；開了之後沒有空中目標時，僚機飛站位跟長機，長機守在最近的友軍
       * 轟炸機旁（後 150 m、側 350 m、上 450 m），Yak 進場後去打 Yak。
       *
       * 【Ju 87 全滅就敗】`defeatOnBombers`：護航機還活著也一樣。
       *
       * 全 AI 量測：Ju 87 六架到 420 秒還剩三架（沒有護航時 177 秒全滅），護航六架都活著、Yak 掉兩架。
       * 架數與時間都是**起始值，由試飛裁定**。
       */
      bomberPriority: 20,
      airOnly: true,
      defeatOnBombers: true,
      waves: [
        {
          when: { kind: 'clock', at: 0 },
          warnKey: 'mission.germany-m4.wave.fighters',
          warnLead: 5,
          side: 'theirs', spec: YAK1B, count: 3, lane: -0.5,
        },
        {
          when: { kind: 'clock', at: 0 },
          warnKey: 'mission.germany-m4.wave.fighters',
          warnLead: 5,
          side: 'theirs', spec: YAK1B, count: 3, lane: 0.5,
        },
      ],
    },
  },
  {
    id: 'germany-m2', titleKey: 'mission.germany-m2.title', type: 'strike',
    summaryKey: 'mission.germany-m2.summary',
    placeKey: 'mission.germany-m2.place', period: { year: 1944, month: 6 },
    battle: {
      objectiveKey: 'mission.germany-m2.objective', bannerKey: 'mission.germany-m2.banner',
      blueSpec: HE111, redSpec: P51D, convoySpec: null,
      // 【沒有敵機】史實上蘇軍夜戰機沒有攔到任何一架；壓力全在地面的防空。
      // `redSpec` 只是型別要填：野馬就在皮里亞廷，沒起飛
      blueCount: 8, redCount: 0,
      blueStacked: true,
      convoyCount: 0, convoyPriority: 1,
      targetDistance: 0, targetRadius: 0, seconds: Infinity,
      entry: 'headOn',
      terrain: 'poltava',
      // 進場走廊加上機場（0, −7 km）與它的重砲圈
      arena: { x: 0, z: -2000, radius: 11000 },
      // 夜間的雲是暗藍灰，多了糊成一片
      clouds: { yMin: 2000, yMax: 2500, amount: 'few' },
      timeOfDay: 'night',
      /**
       * 【1,500 m】輕型砲射程 2,640 m 打得到、重砲也打得到；爬到 3,000 以上
       * 輕砲搆不著但瞄準變難 —— 那是這一關的取捨。**起始值，由試玩裁定。**
       */
      altitude: 1500,
      ground: POLTAVA_GROUND,
      /**
       * 【開場導覽】先看停放的轟炸機，再交代分散停機位與我方進場：
       *
       * ```
       *   1  東南停機位的 B-17 (630, −6,640)，從東北側低角度近拍，機首與機翼朝向月光
       *   2  西北八架 B-17 分列 x −970、−806，z −7,100～−7,310，從東北側高 55 m 緩緩橫移
       *   3  玩家 He 111 開場在 (−510, 1,350, 5,250)，從右前下方迎拍，後景保留左後方僚機
       * ```
       *
       * 停機位是任務目標；開場照明彈尚未投下，探照燈也尚未追到飛機，鏡位沿月光方向辨識機身。
       * 地面鏡頭用離地高度；He 111 收尾鏡位保留前方 45 m 的距離，讓回到操作視角時機身仍在畫面內。
       * **鏡位與秒數是起始值。**
       */
      intro: [
        {
          kind: 'pan', seconds: 3, aboveGround: true, fov: 42,
          from: { x: 675, y: 12, z: -6670 }, to: { x: 668, y: 12, z: -6666 },
          lookFrom: { x: 630, y: 4, z: -6640 }, lookTo: { x: 630, y: 4, z: -6640 },
        },
        {
          kind: 'pan', seconds: 3, aboveGround: true, fov: 45,
          from: { x: -700, y: 55, z: -7410 }, to: { x: -720, y: 55, z: -7395 },
          lookFrom: { x: -830, y: 3, z: -7220 }, lookTo: { x: -830, y: 3, z: -7220 },
        },
        {
          kind: 'follow', seconds: 2.5, subject: { player: true },
          back: -55, backTo: -45, up: -7, side: 50, lead: 0, lookUp: 0, fov: 40,
        },
      ],
      // 【停機線上的 B-17 全部炸毀】堆、砲位、探照燈打得掉但不算。
      // 8 架 × 8 枚 = 64 枚
      destroyCount: POLTAVA_PARKED.length, destroyUnit: 'parkedB17',
      // 【重砲照 5 吋艦砲的路數】高射速、小範圍、單發輕 —— 與盟 M3 的艦隊
      // 防空同一種壓力：黑雲多而不致命
      flakSpec: { ...GROUND_FLAK_SPEC, roundsPerMinute: 20, burstRadius: 50, burstDamage: 100 },
      /**
       * 【80 秒】He 111 約 85 m/s 從 12 km 外進場，80 秒時離機場約 5 km；
       * 照明彈燒到 380 秒，整個投彈段都亮著。各枚的高度與時間差在
       * `FLARE_DROPS`，都在投彈高度之下 —— 光在飛機下面，照的是地。
       * **起始值，由試玩裁定。**
       */
      flares: { when: { kind: 'clock', at: 80 }, points: FLARE_DROPS },
    },
  },
  {
    id: 'germany-m3', titleKey: 'mission.germany-m3.title', type: 'strike',
    summaryKey: 'mission.germany-m3.summary',
    placeKey: 'mission.germany-m3.place', period: { year: 1945, month: 1 },
    battle: {
      objectiveKey: 'mission.germany-m3.objective', bannerKey: 'mission.germany-m3.banner',
      blueSpec: FW190, redSpec: P51D, convoySpec: null,
      // 【敵機全部從地上來】沒有空中巡邏，起飛的野馬全部由波次給。
      // 紅隊席位：跑道頭 4 ＋ 停機墊 12（四個小隊）；藍隊 4 ＋ 4 ＋ 2
      blueCount: 10, redCount: 0,
      // 玩家那一隊 4 架 Fw 190 D-9，另外兩隊（4 ＋ 2）是 Bf 109 K-4
      blueOthers: BF109K4,
      convoyCount: 0, convoyPriority: 1,
      targetDistance: 0, targetRadius: 0, seconds: Infinity,
      // 【從東邊橫切】史實上 JG 11 從德國那一側來。橫切跑道與停機線，一趟只
      // 掃得到一兩架
      entry: 'aschEast',
      terrain: 'asch',
      // 從東邊 7.6 km 貼地進場到機場（−0.75, −2.5 km）
      arena: { x: 3000, z: -2500, radius: 10000 },
      // 清晨，積雲還沒長起來
      clouds: { yMin: 800, yMax: 1500, amount: 'few' },
      timeOfDay: 'dawn',
      /**
       * 【500 m】分隊的高度層是任務高度 ±`altitudeSpread`（300 m），最低那一隊
       * 生在 200 m。再低的話最低那一隊開場就在撞地判定之下。**起始值，由試飛裁定。**
       */
      altitude: 500,
      ground: ASCH_GROUND,
      /**
       * 【開場導覽】停機位上的目標、正在滑行的野馬，再接玩家低空進場：
       *
       * ```
       *   1  北側停機墊 P-51 在 (−1,020, 0, −2,995)，從機首前側約 45° 俯拍
       *   2  跑道入口第一架 P-51 第 6 秒約在 (−750, 0, −1,876)，從東北前側約 45° 俯拍，
       *      拉遠涵蓋跑道入口的四架野馬，交代前機轉北加速、後機排隊滑行
       *   3  玩家 Fw 190 第 6 秒約在 (5,748, 367, −2,500)，右前上方特寫，
       *      讓樹林與田野在機身後方掠過，交代低空進場，收尾跟隨玩家漸變回操作視角
       * ```
       *
       * 地面近景用離地高度；跑道鏡頭沿滑行路徑移動，飛行鏡頭跟隨玩家。**鏡位與秒數是起始值。**
       */
      intro: [
        {
          kind: 'pan', seconds: 3, aboveGround: true, fov: 42,
          from: { x: -1002, y: 25, z: -2981 }, to: { x: -1005, y: 25, z: -2978 },
          lookFrom: { x: -1020, y: 2, z: -2995 }, lookTo: { x: -1020, y: 2, z: -2995 },
        },
        {
          kind: 'pan', seconds: 3, aboveGround: true, fov: 45,
          from: { x: -745, y: 100, z: -1934 }, to: { x: -743, y: 100, z: -1943 },
          lookFrom: { x: -812, y: 1.5, z: -1860 }, lookTo: { x: -800, y: 1.5, z: -1863 },
        },
        {
          kind: 'follow', seconds: 2.5, subject: { player: true },
          back: -14, backTo: -10, up: 6, side: 26, lead: 0, lookUp: 0, fov: 34,
        },
      ],
      // 【第三張任務卡限定】先完成機場掃射；已升空的 P-51 只有形成直接射擊威脅
      // 時才插隊。AI 核心只看單位 id，不知道 germany-m3，也不污染其他關卡。
      priorityGroundUnit: 'parkedP51',
      // 四批都從停機位出發：簡報列 P-51D ×16，等於下面要擊毀的架數
      briefsOpening: true,
      // 【停機線上的 P-51 全部擊毀】地上打掉的、起飛後被擊落的都算（每一架只算
      // 一次，見 `objectiveQueries.ts` 的 `destroyedInPool`），所以這就是「所有野馬」。
      // 油桶堆與防空車打得掉但不算
      destroyCount: ASCH_PARKED.length + ASCH_HOLD.length, destroyUnit: 'parkedP51',
      /**
       * 【地上的每一架最後都起得來】四批各一個小隊、席位合計 16，等於地上的架數。
       * 被打掉的起不來：那一批地上剩幾架就上幾架（`setup.ts` 的 `reinforce`），
       * 一架都不剩就不來。打得慢就全部升空 —— 那正是這一關的壓力。
       *
       * 【跑道頭那一批排第一】每一批挑離起飛點最近、還停著的那幾架，所以第一批
       * 就是 `HOLD_ROWS` 那 4 架：滑幾十公尺上跑道，玩家約 37 秒到場前全部升空。
       *
       * 【其餘從停機墊滑出去】每一架沿滑行帶滑到跑道口（`world/asch.ts` 的
       * `taxiRoute`），滑到就滾行，不等小隊到齊。停機墊的第一批開場就開始滑，
       * 玩家到場時看得到它們在滑行道上。各批的秒數是**起始值，由試飛裁定**。
       *
       * 【同一秒兩批只剩一句預警】`b.message` 只有一格，後寫的蓋掉先寫的；兩批
       * 用同一句
       */
      waves: [
        {
          when: { kind: 'clock', at: 0 },
          warnKey: 'mission.germany-m3.wave.taxi',
          warnLead: 0,
          side: 'theirs', spec: P51D, count: 4, takeoff: TAKEOFF_LINE, departs: 'parkedP51',
        },
        {
          when: { kind: 'clock', at: 0 },
          warnKey: 'mission.germany-m3.wave.taxi',
          warnLead: 0,
          side: 'theirs', spec: P51D, count: 4, takeoff: TAKEOFF_LINE, departs: 'parkedP51',
        },
        {
          when: { kind: 'clock', at: 30 },
          warnKey: 'mission.germany-m3.wave.more',
          warnLead: 0,
          side: 'theirs', spec: P51D, count: 4, takeoff: TAKEOFF_LINE, departs: 'parkedP51',
        },
        {
          when: { kind: 'clock', at: 60 },
          warnKey: 'mission.germany-m3.wave.last',
          warnLead: 0,
          side: 'theirs', spec: P51D, count: 4, takeoff: TAKEOFF_LINE, departs: 'parkedP51',
        },
      ],
    },
  },
]
