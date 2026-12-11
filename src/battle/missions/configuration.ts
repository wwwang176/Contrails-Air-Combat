import type { BattleConfig } from '../battleConfig'
import { Vector3 } from 'three'
import { unitFrame } from '../flightSpawn'
import { DEFAULT_BATTLE } from '../battleDefaults'
import { VETERAN } from '../../ai/profile'
import { ENTRY_PLANS, type EntryPlan, type SideEntry } from '../entry'
import {
  WAVE_LANE, convoyLine, lineAbreast, otherBlueFlights, pincer, rotateEntry, soloBombers, spreadBlue,
  stackedEntry, waveColumn, type FlightPlan,
} from '../order'
import { SCHWARM_SIZE } from '../flights'
import type { Beat, BeatCondition, RecycleBeat, ReinforceBeat, WithdrawBeat } from '../beats'
import type { MissionRules } from '../mission'
import type { AircraftSpec } from '../../specs/types'
import type { Team } from '../../world/team'
import type {
  GroundEntry, MissionBattle, MissionFleet, MissionRecycle, MissionSide,
  MissionTrigger, MissionWave, MissionWithdraw, ReadyMissionCard,
} from './types'
import { convoyGround, columnGround } from './groundColumns'

/**
 * 撤離點的座標。**返航節拍與撤離卡共用這一條。**
 *
 * 【為什麼是固定的世界座標而不是「從玩家位置往前 distance」】藍隊開局在
 * z ≈ +5,000，所以 `distance = 12,000` 實際要飛約 17 km。那是刻意的：終點
 * 是關卡設計的一部分，不該隨玩家開場飄。
 *
 * 【高度取戰場高度，不是玩家那一架的】單一分隊的高度層會偏 ±300 m
 * （`altitudeOffset`），而判定半徑是 1,000 m —— 差得進去。
 */
function evacuatePoint(altitude: number, distance: number): Vector3 {
  return new Vector3(0, altitude, -distance)
}

/**
 * 卡片 → 勝負條件。
 *
 * 【為什麼撤離點的高度是參數而不是常數】高度設定改了，撤離點要自動跟上。
 * 寫死 4000 的話兩者會在某次調整之後靜靜地差開 —— 而症狀是「圓環浮在
 * 戰場上方，飛過去卻沒判到」。
 *
 * 【為什麼判準是 `type` 而不是 `targetDistance > 0`】後者把「這是撤離任務」
 * 這件事編碼進一個數字的正負，而那個數字的意思是距離。
 */
export function missionRules(
  card: ReadyMissionCard, altitude: number, lateralOffset: number,
): MissionRules {
  const b = card.battle
  // 【截斷排在最前】它與其他數數量的規則不共存；排前面只是讓讀的人先看到它
  if (b.interdict !== undefined) {
    return { kind: 'interdict', count: b.interdict.count, leak: b.interdict.leak, unit: b.interdict.unit }
  }
  // 【擊沉排在最前面】判準是卡片上有沒有 `sinkCount`，不是 `type` ——
  // `type` 是給玩家看的分類（打擊／殲滅／護航…），一張打擊卡可能是炸機場、
  // 也可能是雷擊。用 type 推導的話，日後多一張「打擊」卡就會靜靜地變成
  // 擊沉任務。
  if (b.sinkCount !== undefined) {
    // 【有攻擊隊才有護衛編制】其餘藍隊飛機就是護衛，全滅判敗。沒有攻擊隊的
    // 擊沉關（日 M2 全是陸攻）連鍵都不放，否則戰鬥機數恆為 0 會開場判敗
    return b.convoyDuty === 'strike'
      ? { kind: 'sink', count: b.sinkCount, escorts: true }
      : { kind: 'sink', count: b.sinkCount }
  }
  // 【炸毀與擊沉並列】同樣是「卡片上有沒有那一格」，同樣排在守住艦隊之前
  if (b.destroyCount !== undefined) {
    // 【單位省略時連鍵都不放】理由同下面的 `huntRole`
    return {
      kind: 'destroy',
      count: b.destroyCount,
      ...(b.destroyUnit === undefined ? {} : { unit: b.destroyUnit }),
      ...(b.defeatOnBombers === true ? { bombers: true as const } : {}),
    }
  }
  // 【擊落也並列】三者是同一種形狀：「數到幾個就贏」。`huntRole` 省略時
  // 連鍵都不放 —— `exactOptionalPropertyTypes` 下 `role: undefined` 與
  // 「沒有 role」是兩件事，而基準快照會看得出差別
  if (b.huntCount !== undefined) {
    return b.huntRole === undefined
      ? { kind: 'hunt', count: b.huntCount }
      : { kind: 'hunt', count: b.huntCount, role: b.huntRole }
  }
  // 【判準是「艦隊裡有沒有要害艦」，不是 `type`】理由同上面那一段：`type`
  // 是給玩家看的分類，用它推導的話日後多一張「殲滅」卡就會靜靜地變成
  // 守住艦隊。**排在擊沉之後** —— 進攻的規則優先，而日 M3 的艦隊一艘
  // `vital` 都沒有，所以順序不影響它
  if (b.fleet?.ships.some((s) => s.vital === true) === true) {
    return { kind: 'defend' }
  }
  if (card.type === 'withdraw') {
    return {
      kind: 'evacuate',
      point: evacuatePoint(altitude, b.targetDistance),
      radius: b.targetRadius,
      seconds: b.seconds,
    }
  }
  if (card.type === 'escort' || card.type === 'intercept') {
    // 【護航是我方的轟炸機、攔截是敵方的】這一行就是兩張卡的**全部**差別，
    // 判定那一側是同一條規則（見 `mission.ts` 的 convoy）
    const owner: Team = card.type === 'escort' ? 'blue' : 'red'
    const point = routePoint(b, owner, altitude, lateralOffset)
    // 【門檻省略時連鍵都不放】理由同 `huntRole`：`need: undefined` 與「沒有
    // need」在基準快照上看得出差別，而不寫 `need` 的四張卡一個位元都不該動
    return b.need === undefined
      ? { kind: 'convoy', owner, point, radius: b.targetRadius }
      : { kind: 'convoy', owner, point, radius: b.targetRadius, need: b.need }
  }
  return { kind: 'annihilate' }
}

/**
 * transit 那一隊的終點。**護送、攔截與轟炸機流共用。**
 *
 * 【方向跟著那一隊的機首】藍隊開局朝 −Z、紅隊朝 +Z。所以護送的終點在敵人後方
 * （要打穿出去，理由同撤離），而攔截的終點在**我方**後方 —— 那正是「別讓它
 * 飛過去」的意思。
 *
 * 【圈要放在那一隊自己的航道上，不是 x = 0】兩隊對頭時各自橫向偏
 * `across × lateralOffset`（起始值 ∓750 m）—— 那是為了不對撞。判定圈釘在 0 的
 * 話，最外側那一架到圈心是 750 + 300 = 1,050 m，**永遠判不到**，而症狀是「轟炸
 * 機從圈旁邊飛過去，任務永遠不結束」（`test/tools/convoy.probe.ts` 表三）。
 */
function routePoint(
  b: MissionBattle, owner: Team, altitude: number, lateralOffset: number,
): Vector3 {
  const z = owner === 'blue' ? -b.targetDistance : b.targetDistance
  const x = ENTRY_PLANS[b.entry][owner].across * lateralOffset
  return new Vector3(x, altitude, z)
}

/**
 * 卡片 → 戰鬥設定。與 `skirmish.ts` 的 `battleConfigFrom` 對稱 ——
 * **兩者都是「設定 → `BattleConfig`」的唯一入口**，難度也在這裡套
 * （理由見 `setup.ts` 的 `aiProfile` 註解）。
 *
 * 【玩家恆在藍隊】換的是機種不是隊伍顏色（M9 spec §14、M10 spec §7.1）。
 *
 * 【不再吃陣營】雙方飛什麼由卡片自己說。三條戰役之後「另外一個陣營」不存在
 * ——盟軍線的「沖繩外海」敵人是日本魚雷機。
 *
 * 【為什麼架數不夾制】`battleConfigFrom` 要夾是因為那些數字從 DOM 讀進來；
 * 這裡的來源是本檔的常數表，夾制只會把一個寫錯的關卡藏起來。
 *
 * 【但「寫錯就會炸」只對一半】`blueCount` 為 0 時 `createBattle` 確實會拋
 * 「玩家沒有被建立」；**雙方總席位超出特效池容量也不會拋**。
 * 因此由任務測試檢查設定，波次測試也把增援預留算進 `MAX_COMBATANTS`。
 */
export function missionConfigFrom(card: ReadyMissionCard): BattleConfig {
  const b = card.battle
  // 【高度只讀一次，兩邊共用】`missionRules` 拿它算撤離點與集合點的高度。
  // 一邊讀卡片、一邊讀預設的話，圓環會浮在編隊上方幾千公尺而不報錯。
  const altitude = b.altitude ?? DEFAULT_BATTLE.altitude
  const rules = missionRules(card, altitude, DEFAULT_BATTLE.lateralOffset)
  // 【擺法是生成器的第一個參數】`entry` 仍然是 `ENTRY_PLANS` 的鍵，那張表
  // 一個字不動
  const plan = ENTRY_PLANS[b.entry]
  // 【省略時連鍵都不放】理由同 `need`：沒寫 `convoyBox` 的卡一個位元都不該動
  const box = b.convoyBox === true ? { box: true } as const : {}
  const rows = b.convoyRows === undefined ? {} : { rows: b.convoyRows }
  // 【轟炸機一架一隊】見 `soloBombers`。波次在 `cardBeats` 過同一支
  const solo = soloBombers(rules.kind === 'convoy'
    ? convoyLine(plan, {
      fighter: b.blueSpec,
      fighters: b.blueCount,
      bomber: rules.owner === 'blue' ? convoyOf(card) : null,
      bombers: b.convoyCount,
      ...box,
      ...rows,
    }, {
      fighter: b.redSpec,
      fighters: b.redCount,
      bomber: rules.owner === 'red' ? convoyOf(card) : null,
      bombers: b.convoyCount,
      ...box,
      ...rows,
    })
    // 【攻擊隊走同一支編組，職務換成 combat】少了這一條，`convoySpec` 那幾架
    // 根本不會被生出來，而卡片與簡報看起來一切正常
    : b.convoyDuty === 'strike'
      ? convoyLine(plan, {
        fighter: b.blueSpec,
        fighters: b.blueCount,
        bomber: convoyOf(card),
        bombers: b.convoyCount,
        bomberDuty: 'strike',
        ...rows,
      }, {
        fighter: b.redSpec,
        fighters: b.redCount,
        bomber: null,
        bombers: 0,
      })
    // 【轟炸機流排進紅隊，職務是 transit】終點由下面的 `route` 給
    : b.convoyDuty === 'stream'
      ? convoyLine(plan, {
        fighter: b.blueSpec,
        fighters: b.blueCount,
        bomber: null,
        bombers: 0,
      }, {
        fighter: b.redSpec,
        fighters: b.redCount,
        bomber: convoyOf(card),
        bombers: b.convoyCount,
        ...rows,
      })
    : b.blueWaves !== undefined
      ? waveColumn(
        plan, b.blueSpec, b.blueCount, b.blueWaves.size, b.blueWaves.depth, b.redSpec, b.redCount,
        b.blueWaves.escort,
      )
    : b.blueStacked === true
      ? stackedEntry(plan, b.blueSpec, b.blueCount, b.redSpec, b.redCount)
      : b.redStarboard === undefined
        ? lineAbreast(plan, b.blueSpec, b.blueCount, b.redSpec, b.redCount)
        : pincer(
          plan, b.blueSpec, b.blueCount, b.redSpec, b.redCount, b.redStarboard,
          DEFAULT_BATTLE.entryRange, DEFAULT_BATTLE.lateralOffset,
        ), DEFAULT_BATTLE.schwarmSpacing)
  const mixed = b.blueOthers === undefined ? solo : otherBlueFlights(solo, b.blueOthers)
  // 【藍方開場重排在拆單機之後】`spreadBlue` 只收單機小隊
  const spread = b.blueSpawn === undefined
    ? mixed
    : spreadBlue(mixed, b.blueSpawn, altitude, DEFAULT_BATTLE.schwarmSpacing)
  const offset = b.playerFlightOffset
  const playerPlaced = offset === undefined ? spread : spread.map(unit => unit.player !== true ? unit : {
    ...unit,
    slide: (unit.slide ?? 0) + offset.x,
    rise: (unit.rise ?? 0) + offset.y,
    depth: (unit.depth ?? 0) + offset.z,
  })
  const convoyTeam = rules.kind === 'convoy' ? rules.owner : b.convoyDuty === 'stream' ? 'red' : 'blue'
  const spawnAltitude = b.convoySpawnAltitude
  const lifted = spawnAltitude === undefined ? playerPlaced : playerPlaced.map(unit => {
    if (unit.team !== convoyTeam || unit.members[0] !== b.convoySpec) return unit
    // 由共用出生幾何反算高度差，避免重複維護 tier、climb、rise 的計算規則。
    const height = unitFrame({ ...DEFAULT_BATTLE, altitude }, unit).leadY
    return { ...unit, rise: (unit.rise ?? 0) + spawnAltitude - height }
  })
  const units = squadShipsOf(lifted, b.squadShips, b.fleet)
  // 【縱隊排在最後】`depart` 節拍用索引範圍指認它們，而地面目標的索引就是在這張
  // 清單裡的位置
  const ground: GroundEntry[] = [
    ...(b.ground ?? []),
    ...(b.vehicleConvoy === undefined ? [] : convoyGround(b.vehicleConvoy)),
  ]
  const columnFirst: number[] = []
  for (const c of b.columns ?? []) {
    columnFirst.push(ground.length)
    ground.push(...columnGround(c))
  }
  const beats = cardBeats(card, plan, altitude, columnFirst)
  return {
    ...DEFAULT_BATTLE,
    units,
    altitude,
    aiProfile: VETERAN,
    rules,
    // 【只有護送／攔截會偏離中性值】其餘卡片的 `convoyPriority` 是 1，
    // 那時這一份與 `NEUTRAL_TUNING` 的行為逐字相同
    tuning: {
      convoyPriority: b.convoyPriority,
      ...(b.interceptConvoy === undefined ? {} : {
        interceptConvoy: b.interceptConvoy === 'mine' ? 'blue' as const : 'red' as const,
      }),
      ...(b.priorityGroundUnit === undefined
        ? {}
        : { priorityGroundUnit: b.priorityGroundUnit }),
      ...(b.bomberPriority === undefined ? {} : { bomberPriority: b.bomberPriority }),
      ...(b.airOnly === undefined ? {} : { airOnly: b.airOnly }),
      ...(b.shipPriority === undefined ? {} : { shipPriority: {
        ...(b.shipPriority.mine === undefined ? {} : { blue: b.shipPriority.mine }),
        ...(b.shipPriority.theirs === undefined ? {} : { red: b.shipPriority.theirs }),
      } }),
    },
    ...(beats === undefined ? {} : { beats }),
    ...(b.convoyCruiseTas === undefined ? {} : { convoyCruiseTas: b.convoyCruiseTas }),
    // 【轟炸機流的終點】不判勝負，只給 transit 的那幾架一個飛去的點
    ...(b.convoyDuty === 'stream'
      ? {
        route: {
          owner: 'red' as const,
          point: routePoint(b, 'red', altitude, DEFAULT_BATTLE.lateralOffset),
          radius: b.targetRadius,
        },
      }
      : {}),
    ...(b.fleet === undefined ? {} : { fleet: b.fleet }),
    // 【同樣明列】漏抄的症狀是警戒靜靜地不存在，艦隊一開場就開火
    ...(b.alert === undefined ? {} : { alert: b.alert }),
    ...(b.balloons === undefined ? {} : { balloons: b.balloons }),
    // 【車隊與縱隊併進地面目標】三者都沒有時連鍵都不放
    ...(b.ground === undefined && b.vehicleConvoy === undefined && b.columns === undefined
      ? {}
      : { ground }),
    ...(b.flakSpec === undefined ? {} : { flakSpec: b.flakSpec }),
    // 【明列，因為這一支不透傳】漏抄的症狀是複寫靜靜失效、玩家掛著預設的
    // 東西起飛，而且不報錯。護欄在 `missions.test.ts`
    ...(b.blueLoadout === undefined ? {} : { blueLoadout: b.blueLoadout }),
    ...(b.loadouts === undefined ? {} : { loadouts: b.loadouts }),
    // 【同樣明列】漏抄的症狀是雪地上一架綠飛機，而且不報錯
    ...(b.liveries === undefined ? {} : { liveries: b.liveries }),
    // 【同樣明列】漏抄的症狀是雪地上一台沙黃的戰車，而且不報錯
    ...(b.groundLivery === undefined ? {} : { groundLivery: b.groundLivery }),
    // 【同樣明列】漏抄的症狀是 Ju 87 爬得跟轟炸機一樣慢，而且不報錯
    ...(b.feels === undefined ? {} : { feels: b.feels }),
  }
}

/**
 * 被護送／被攔截的機種。**護送與攔截一定要有，否則那一關贏不了。**
 *
 * 【為什麼拋錯而不是落回一台】少填的症狀是那一隊沒有轟炸機，而勝負條件
 * 是「轟炸機抵達／全滅」—— 一場永遠不會結束的仗，畫面上一切正常。
 */
function convoyOf(card: ReadyMissionCard): AircraftSpec {
  const s = card.battle.convoySpec
  if (s === null) throw new Error(`${card.id} 是${card.type}，但沒有指定被護送的機種`)
  return s
}

/**
 * 卡片上的波次與返航 → 節拍。**沒有任何一種就回 undefined。**
 *
 * 【為什麼返航排在波次後面】`createBattle` 的 `reserve` 是照 `beats` 裡
 * reinforce 的順序推的，而 `stepBeats` 依陣列順序判斷。返航不佔預留的位子，
 * 所以排哪裡都不影響行為 —— 寫死在最後只是為了讀起來一致。
 */
function cardBeats(
  card: ReadyMissionCard, plan: EntryPlan, altitude: number, columnFirst: readonly number[],
): readonly Beat[] | undefined {
  const b = card.battle
  const out: Beat[] = []
  // 【重生排在波次前面】掛在 `batch` 條件上的波次讀的是同一步剛加上的批數，
  // 排在後面會晚一個物理步預警，而兩則預警本該同一刻
  if (b.recycle !== undefined) out.push(recycleBeat(b.recycle, plan, b.fleet))
  // 【轟炸機的波次拆成幾個同時生效的節拍】一個增援節拍帶一個小隊，而轟炸機
  // 一架一隊（`soloBombers`）。同一個條件、同一則預警，同一步一起進場
  b.waves?.forEach((w, i) => {
    const wave = waveBeat(w, i, plan, altitude)
    for (const flight of soloBombers([wave.flight], DEFAULT_BATTLE.schwarmSpacing)) {
      out.push({ ...wave, flight })
    }
  })
  if (b.flares !== undefined) {
    out.push({ kind: 'flare', when: triggerToCondition(b.flares.when), points: b.flares.points })
  }
  b.columns?.forEach((c, i) => {
    out.push({
      kind: 'depart', when: triggerToCondition(c.depart), first: columnFirst[i]!, count: c.units.length,
    })
  })
  if (b.retarget !== undefined) {
    const r = b.retarget
    out.push({
      kind: 'retarget', when: triggerToCondition(r.when), messageKey: r.messageKey,
      rules: {
        kind: 'destroy', count: r.destroyCount, unit: r.destroyUnit,
        ...(b.defeatOnBombers === true ? { bombers: true as const } : {}),
      },
    })
  }
  if (b.mopUp !== undefined) {
    out.push({ kind: 'mopUp', when: triggerToCondition(b.mopUp.when), unit: b.mopUp.unit, within: b.mopUp.within })
  }
  if (b.withdraw !== undefined) out.push(withdrawBeat(b.withdraw, altitude))
  if (b.convoyDuty === 'stream') out.push({ kind: 'conveyor' })
  return out.length === 0 ? undefined : out
}

/**
 * 一個返航 → 一個 `WithdrawBeat`。撤離點與 `missionRules` 走同一條路。
 *
 * 【高度跟著卡片】撤離的判定是三維距離（`mission.ts` 的 `distanceTo`）。用預設的
 * 4,000 m 的話，低空關的圓環浮在玩家頭上兩三公里、飛不進去。
 */
function withdrawBeat(w: MissionWithdraw, altitude: number): WithdrawBeat {
  return {
    kind: 'withdraw',
    when: triggerToCondition(w.when),
    messageKey: w.messageKey,
    point: evacuatePoint(altitude, w.distance),
    fromPlayer: w.from === 'player',
    radius: w.radius,
    seconds: w.seconds,
  }
}

/**
 * 一個波次 → 一個增援節拍。
 *
 * 【橫向槽位逐波次 +1，而且從 `WAVE_LANE` 起跳】出生點是
 * `lane × schwarmSpacing + across × lateralOffset`（`unitFrame`），而高度那一軸
 * 的鋸齒**週期只有 5**（`altitudeOffset`）—— 光靠 `tier` 的話第 1 與第 6 個
 * 波次會生在完全相同的一點上。橫向槽位每支差 1，任何兩支就至少差一個
 * `schwarmSpacing`。
 */
function waveBeat(
  w: MissionWave, index: number, plan: EntryPlan, altitude: number,
): ReinforceBeat {
  if (!Number.isInteger(w.count) || w.count < 1 || w.count > SCHWARM_SIZE) {
    throw new Error(`波次的架數要是 1…${SCHWARM_SIZE} 的整數，收到 ${w.count}`)
  }
  const ours = w.side === 'mine'
  const turned = turnedEntry(plan, w.side, w.starboard)
  // 【卡片寫絕對高度，`SideEntry` 存的是相對任務高度的加成】換算只有這一處
  const base = w.altitude === undefined
    ? turned
    : { ...turned, climb: w.altitude - altitude }
  return {
    kind: 'reinforce',
    when: triggerToCondition(w.when),
    warnKey: w.warnKey,
    warnLead: w.warnLead,
    flight: {
      team: ours ? 'blue' : 'red',
      members: Array.from({ length: w.count }, () => w.spec),
      // 【只覆寫縱深】橫向、高度、朝向與速度沿用那一邊的擺法 ——
      // 它們仍然是那一隊的飛機，只是在路的另一段等你
      entry: w.along === undefined ? base : { ...base, along: w.along },
      duty: 'combat',
      lane: w.lane ?? WAVE_LANE + index,
      tier: index,
      ...(w.takeoff === undefined ? {} : { takeoff: w.takeoff }),
      ...(w.departs === undefined ? {} : { departs: w.departs }),
    },
  }
}

/**
 * 那一邊開局的擺法，依卡片指定的方位轉過去。
 *
 * 【方位先轉，高度與縱深後套】旋轉是繞原點的幾何，改的是 across／along／
 * heading；呼叫端另外覆寫的那兩格是獨立的，順序因此不影響結果。
 */
function turnedEntry(plan: EntryPlan, side: MissionSide, starboard?: number): SideEntry {
  const base = side === 'mine' ? plan.blue : plan.red
  if (starboard === undefined) return base
  return rotateEntry(
    base, starboard, DEFAULT_BATTLE.entryRange, DEFAULT_BATTLE.lateralOffset,
  )
}

/** 艦隊序號要落在艦隊裡；寫錯的話那一隊靜靜地照艦級打，不報錯 */
function inFleet(ship: number, fleet: MissionFleet | undefined): boolean {
  return Number.isInteger(ship) && ship >= 0 && ship < (fleet?.ships.length ?? 0)
}

/**
 * 卡片的 `squadShips` → 對應小隊的 `FlightPlan.priorityShip`。小隊序號數的是那一邊的
 * 開場小隊，依 `units` 的順序。艦隊序號就是 `World.ships` 的序號（`placeFleet` 依序放）
 */
function squadShipsOf(
  units: readonly FlightPlan[], squadShips: MissionBattle['squadShips'], fleet: MissionFleet | undefined,
): readonly FlightPlan[] {
  if (squadShips === undefined) return units
  const out = units.slice()
  for (const s of squadShips) {
    const team = s.side === 'mine' ? 'blue' : 'red'
    if (!inFleet(s.ship, fleet)) {
      throw new Error(`${s.side} 第 ${s.squad} 支小隊的艦隊序號 ${s.ship} 不在艦隊裡（共 ${fleet?.ships.length ?? 0} 艘）`)
    }
    let k = 0
    const at = out.findIndex(u => u.team === team && k++ === s.squad)
    if (at < 0) throw new Error(`${s.side} 沒有第 ${s.squad} 支開場小隊`)
    out[at] = { ...out[at]!, priorityShip: s.ship }
  }
  return out
}

/** 卡片的重生 → 重生節拍 */
function recycleBeat(r: MissionRecycle, plan: EntryPlan, fleet: MissionFleet | undefined): RecycleBeat {
  if (!Number.isInteger(r.batches) || r.batches < 1) {
    throw new Error(`重生的批數要是正整數，收到 ${r.batches}`)
  }
  for (const ship of r.ships ?? []) {
    if (!inFleet(ship, fleet)) {
      throw new Error(`重生的艦隊序號 ${ship} 不在艦隊裡（共 ${fleet?.ships.length ?? 0} 艘）`)
    }
  }
  return {
    kind: 'recycle',
    team: r.side === 'mine' ? 'blue' : 'red',
    ...(r.role === undefined ? {} : { role: r.role }),
    batches: r.batches,
    warnKey: r.warnKey,
    warnLead: r.warnLead,
    entry: turnedEntry(plan, r.side, r.starboard),
    ...(r.ships === undefined ? {} : { ships: r.ships }),
  }
}

/** 卡片的說法 → 引擎的說法。`mine`／`theirs` 在這裡才變成藍／紅 */
function triggerToCondition(t: MissionTrigger): BeatCondition {
  if (t.kind === 'clock') return { kind: 'clock', at: t.at }
  if (t.kind === 'batch') return { kind: 'batch', at: t.at }
  if (t.kind === 'ground') return { kind: 'ground', below: t.below, byLatest: t.byLatest }
  if (t.kind === 'destroyed') {
    return {
      kind: 'destroyed', atLeast: t.atLeast,
      ...(t.unit === undefined ? {} : { unit: t.unit }),
      ...(t.byLatest === undefined ? {} : { byLatest: t.byLatest }),
    }
  }
  return {
    kind: 'alive',
    team: t.side === 'mine' ? 'blue' : 'red',
    ...(t.role === undefined ? {} : { role: t.role }),
    atMost: t.atMost,
    byLatest: t.byLatest,
  }
}
