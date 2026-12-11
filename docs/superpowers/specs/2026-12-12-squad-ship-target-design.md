# 小隊指定攻擊艦隊裡的某一艘船

## 目的

美 M3（沖繩外海）的掛彈零戰原本全部優先打航母（`shipPriority: { theirs: 'essex' }`）。
改成：

- 開場一個小隊（4 架）打一艘巡洋艦；這個小隊全滅重生之後，仍然打同一艘。
- 第 1 批重生的小隊打另一艘巡洋艦，之後每次重生也仍然打它。
- 指定的船沉了，那一隊回到陣營預設（航母）。

兩艘巡洋艦同是 `wichita`，所以現有的「小隊覆寫艦級」（`FlightPlan.priorityShipClass`）
分不出來，要能指定到**艦隊裡的第幾艘**。

## 任務卡

```ts
// MissionBattle
/** 開場第幾支小隊（那一邊開場小隊的序號，從 0 起）打艦隊（`fleet.ships`）的第幾艘 */
readonly squadShips?: readonly { side: MissionSide; squad: number; ship: number }[]

// MissionRecycle
/** 依序交給重生、而且還沒有指定船的小隊（艦隊序號） */
readonly ships?: readonly number[]
```

美 M3：

```ts
squadShips: [{ side: 'theirs', squad: 2, ship: 2 }],   // 右舷那一路第一隊 → x = +500 的巡洋艦
recycle: { ..., ships: [1] },                          // 第一個沒指定船的重生小隊 → x = −500 的巡洋艦
```

開場右舷那一路從 +x 側進場（實測長機 x ≈ 3,700 / 4,500 m），配近側的巡洋艦，
不會橫越整個艦隊。

## 引擎

- 艦隊序號就是 `world.ships` 的序號（`placeFleet` 是唯一放船的地方，依序 push）。
- `FlightPlan.priorityShip?: number`、`Combatant.priorityShip?: number`：記在**席位**上。
  `World.respawn` 就地復活同一個席位，所以重生後自然沿用。
- `RecycleBeat.ships?: readonly number[]`；`Battle.reviveShips`：已經發出去幾艘。
  `reviveFlight` 時，如果這一隊的長機沒有 `priorityShip`、而且還有沒發出去的，整隊寫上
  下一艘。重開一場時歸零（與 `batches` 同一處）。
- `AiController.priorityShip`（−1 = 沒有）。由 `wireBattleAi`（每幀的唯一接線點）與
  `createBattle` 從席位抄過來。
- `pickShipTarget` 多一個參數：那一艘的順位 2，高過艦級的 1。沉了不在候選裡，自然落回艦級。

## 靜態檢查（不寫成跑關卡的測試）

`missionConfigFrom` 擋掉：`squad` 不是那一邊開場小隊的有效序號、`ship` 不是艦隊的有效序號。

## 測試（小功能部件）

- `pickShipTarget`：指定的那艘優先於指定艦級；它沉了就回到艦級。
- `reviveFlight`：沒指定船的小隊重生時拿到 `ships` 的下一艘；已指定的不換；發完就不再發。
- `missionConfigFrom`：`squadShips` 寫進對應小隊的 `FlightPlan.priorityShip`；序號越界會丟錯。
- `wireBattleAi`：席位的 `priorityShip` 抄進控制器。

## 適用範圍

選船走 `pickShipTarget` 的都吃這個欄位：掛彈戰鬥機，以及轟炸機打擊航路的第一次選船
（`pickStrike` 讀 `shipAim.ship` 寫進 `StrikeRef`）。美 M3 只指定零戰小隊。
