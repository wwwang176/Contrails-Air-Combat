import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import * as ts from 'typescript'

/**
 * 接線護欄 —— **讀 `main.ts` 的原始碼**。
 *
 * 【判斷方式是順序，不是括號配對】`main.ts` 有樣板字串與大量中文註解，數
 * 大括號會誤判，而會誤報的護欄比沒有護欄更糟。
 */
const SRC = new TextDecoder().decode(readFileSync('src/main.ts')).split('\n')
const MARKER_SRC = new TextDecoder().decode(readFileSync('src/app/battleHudMarkers.ts')).split('\n')
const CAMERA = new TextDecoder().decode(readFileSync('src/app/battleCameraFrame.ts')).split('\n')
const SCENE = new TextDecoder().decode(readFileSync('src/app/battleSceneFrame.ts')).split('\n')
const EVENTS = readFileSync('src/app/battleEventPresentation.ts', 'utf8').split('\n')
const WORLD = new TextDecoder().decode(readFileSync('src/world/World.ts')).replace(/\r\n/g, '\n')
const PLAYER = new TextDecoder().decode(readFileSync('src/control/PlayerController.ts'))
  .replace(/\r\n/g, '\n')

/** 唯一一行含 `needle` 的行號。找不到或找到多行都讓測試失敗 —— 那代表這支護欄該重寫 */
function only(source: readonly string[], needle: string): number {
  const hits = source.flatMap((line, index) => line.includes(needle) ? [index] : [])
  expect(hits, `「${needle}」應該只出現一次`).toHaveLength(1)
  return hits[0]!
}

/** 解析函數本體，避免註解、匯入或巢狀視角分支被誤認成每幀呼叫。 */
function frameCalls(source: readonly string[], functionName: string) {
  const file = ts.createSourceFile('frame.ts', source.join('\n'), ts.ScriptTarget.Latest, true)
  const fn = file.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === functionName)
  if (!fn?.body) throw new Error(`找不到 ${functionName} 的函數本體`)
  const all: string[] = []
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) all.push(node.expression.getText(file))
    ts.forEachChild(node, visit)
  }
  visit(fn.body)
  const direct = fn.body.statements.flatMap((node) =>
    ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
      ? [node.expression.expression.getText(file)] : [])
  return { all, direct }
}

/**
 * 彈艙**只在物理步推進**，玩家與 AI 同一條路。
 *
 * 【兩處推進會快一倍】`World.releaseBombs` 對每一架都推進彈艙；`main.ts` 若
 * 再推進玩家那一個，同一份倒數每幀扣兩次 —— 實測玩家的 B-17 回補 10 s、
 * 同機種的 AI 20 s。不報錯。
 */
describe('彈艙只在物理步推進', () => {
  it('main.ts 不推進彈艙', () => {
    expect(SRC.join('\n')).not.toContain('stepBombBay(')
  })

  /** 【不分玩家】`World` 認出玩家而跳過的話，玩家的彈艙就沒人推進 */
  it('World 對每一架都推進，沒有玩家或視角的例外', () => {
    const loop = /for \(let ci = 0; ci < this\.combatants\.length; ci\+\+\) \{\s*const c = this\.combatants\[ci\]!\s*if \(!c\.alive\) continue\s*stepFixedGuns\(c, this\.projectiles, dt\)\s*this\.releaseBombs\(c, dt\)/
    expect(WORLD).toMatch(loop)
    expect(WORLD.match(/stepBombBay\(/g)).toHaveLength(1)
  })

  /** 【剛按下才算】持續按著的話，每一次回補完成都會自動再倒一整艙 */
  it('玩家的扣扳機寫進 command.bombing，只在剛按下那一步', () => {
    expect(PLAYER).toContain("const held = this.input.firing && this.input.viewMode === 'bomb'")
    expect(PLAYER).toContain('out.bombing = (held && !this.bombHeld) || tapped')
    // 【戰鬥機的 B 鍵也只看「多按了一下」】比的是計數有沒有變多，不是鍵還按著
    expect(PLAYER).toContain('const tapped = this.input.bombTaps > this.bombTapsSeen')
  })
})

/**
 * # 標記的接線護欄 —— 同樣讀 `main.ts` 的原始碼
 *
 * 守的是「`fillMarkers` 真的被叫到」。`hud-marker-feed.test.ts` 是**直接**
 * 呼叫那支函數，所以把 `main.ts` 裡那一行刪掉不會讓任何測試紅 ——
 * 而 `HudFrame` 開出來 `markerCount` 是 0、widget 只讀前 `markerCount` 格，
 * 症狀就是**整組標記一個都不畫，而且沒有任何錯誤訊息**。
 * 與上面那一支是同一個手法、同一個理由。
 */
describe('標記的接線：`fillMarkers` 必須真的被呼叫', () => {
  const fill = only(MARKER_SRC, '  fillMarkers(')

  it('不在任何視角分支裡 —— 三種視角都要畫標記', () => {
    const calls = frameCalls(MARKER_SRC, 'updateBattleHudMarkers')
    expect(calls.all.filter((name) => name === 'fillMarkers')).toHaveLength(1)
    expect(calls.direct).toContain('fillMarkers')
  })

  it('主程式每幀接上標記更新，且在 HUD 繪製前完成', () => {
    const calls = frameCalls(SRC, 'stepAndDrawBattle')
    expect(calls.all.filter((name) => name === 'updateBattleHudMarkers')).toHaveLength(1)
    const update = calls.direct.indexOf('updateBattleHudMarkers')
    const render = calls.direct.indexOf('hud.render')
    expect(update).toBeGreaterThanOrEqual(0)
    expect(render).toBeGreaterThan(update)
  })

  /** 【兩個池都要餵】少一個就是「魚雷沒有標記」，而且不會有錯誤訊息 */
  it('炸彈與魚雷兩個池都接上去', () => {
    const near = MARKER_SRC.slice(Math.max(0, fill - 6), fill).join('\n')
    expect(near).toContain('world.bombs')
    expect(near).toContain('world.torpedoes')
  })
})

/**
 * # 火災的接線護欄 —— 讀事件呈現模組，畫面步進仍讀 `main.ts`
 *
 * `ship-fires.test.ts` 直接呼叫 `lightShipFires`，所以把事件呈現模組裡那兩行
 * 刪掉不會讓任何測試紅。而症狀是**一個火點都不會出現、零錯誤訊息**。
 *
 * **順序是這支護欄真正的內容**：兩份命中事件都在物理子步裡被 `clearImpacts`
 * 清掉。起火排在排空之後的話讀到的永遠是空的。
 */
describe('火災的接線：起火必須排在事件排空之前', () => {
  const lines = (needle: string, source = EVENTS): number[] => {
    const hits: number[] = []
    for (let i = 0; i < source.length; i++) if (source[i]!.includes(needle)) hits.push(i)
    return hits
  }

  it('炸彈與魚雷兩份事件都拿去起火', () => {
    expect(lines('lightShipFires(')).toHaveLength(2)
    const near = lines('lightShipFires(').map((i) => EVENTS[i]!).join('\n')
    expect(near).toContain('world.bombEvents')
    expect(near).toContain('world.torpedoEvents')
  })

  it('每一個 clearImpacts 的命中事件之前都先起火', () => {
    for (const events of ['world.bombEvents', 'world.torpedoEvents']) {
      const light = lines(`lightShipFires(shipFires, ${events}`)
      const clear = lines(`clearImpacts(${events})`)
      expect(light, events).toHaveLength(1)
      expect(clear, events).toHaveLength(1)
      expect(light[0]!, events).toBeLessThan(clear[0]!)
    }
  })

  /** 【燃燒一幀推一次】它是純裝飾。塞進物理子步的話一幀會燒好幾次。 */
  it('stepShipFires 吃的是 worldSeconds', () => {
    const step = lines('stepShipFires(', SCENE)
    expect(step).toHaveLength(1)
    expect(SCENE[step[0]!]!).toContain('worldSeconds')
  })
})

/**
 * # 畫面那一側的時鐘 —— 同樣讀 `main.ts` 的原始碼
 *
 * 低於 30 fps 時物理丟時間、世界變慢。特效、螺旋槳與鏡頭吃畫面時間的話會比
 * 世界快，慢的電腦上看起來像兩個速度。它們要吃 `worldSeconds`。
 */
describe('特效、螺旋槳與鏡頭跟世界同一個時鐘', () => {
  const all = SRC.join('\n') + '\n' + CAMERA.join('\n') + '\n' + SCENE.join('\n')

  it('特效沒有任何一支還吃 frameSeconds', () => {
    expect(all).not.toMatch(/\.step\(frameSeconds/)
  })

  it('螺旋槳、座艙鏡頭、過渡與震動吃 worldSeconds', () => {
    expect(all).toContain('propRotation += worldSeconds')
    expect(all).toContain('input.lookPitch, worldSeconds')
    expect(all).toContain('applyBlend(godBlend, ctx.camera, worldSeconds)')
    expect(all).toContain('stepCameraShake(cameraShake, worldSeconds)')
  })

  it('海浪與地形讀的 elapsed 也只前進世界的時間', () => {
    expect(all).toContain('const world = loop.worldSeconds(sim)')
    expect(all).toContain('elapsed += world')
    expect(all).not.toContain('elapsed += sim')
  })
})

/**
 * # 地面目標的標記接線
 *
 * `hud-marker-feed.test.ts` 直接呼叫 `fillMarkers`，所以 `main.ts` 忘了把
 * `world.groundTargets` 傳進去不會讓任何測試紅 —— 症狀是**畫面上沒有任何
 * 建築的標記**，而船與炸彈的都在。呼叫是多行的，看呼叫起點之後幾行。
 */
describe('標記的接線：地面目標必須傳進 `fillMarkers`', () => {
  it('呼叫的引數裡有 world.groundTargets', () => {
    const fill = only(MARKER_SRC, '  fillMarkers(')
    const call = MARKER_SRC.slice(fill, fill + 4).join('\n')
    expect(call).toContain('world.ships')
    expect(call).toContain('world.groundTargets')
  })
})

/**
 * 代飛（按 I、上帝視角）的那一顆 `playerAi` 要看得到玩家那一架的彈艙 ——
 * 否則它只會掃射，與同一關的友軍 AI 行為不同。不會報錯。
 */
describe('代飛接上玩家的彈艙', () => {
  const ALL = readFileSync('src/app/wireBattleAi.ts', 'utf8')

  it('playerAi.bombBay 接的是玩家那一架的彈艙', () => {
    expect(frameCalls(SRC, 'stepAndDrawBattle').direct).toContain('wireBattleAi')
    expect(SRC.join('\n')).toContain('wireBattleAi(world, battle.cfg.tuning, player, playerAi, aiTerrain)')
    expect(ALL).toContain('playerAi.bombBay = player.bombBay')
    expect(ALL).not.toMatch(/playerAi\.bombBay = null/)
  })

  it('雷擊或投彈的航路跟著玩家的掛載', () => {
    expect(ALL).toMatch(/playerAi\.strikeProfile = player\.loadout\?\.kind === 'torpedo'/)
  })
})
