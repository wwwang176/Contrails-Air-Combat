import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/**
 * 音效的接線護欄 —— **讀 `main.ts` 的原始碼**，照 `bomb-bay-wiring.test.ts` 的寫法。
 * 小部件各自有單元測試；這裡守的是「有沒有接上、接的順序對不對」，
 * 那種壞法不會報錯，只是某個聲音不見或停不下來。
 */
const SRC = new TextDecoder().decode(readFileSync('src/main.ts')).replace(/\r\n/g, '\n').split('\n')
const ALL = SRC.join('\n')
const CONTROLLER = new TextDecoder().decode(readFileSync('src/app/battleAudioController.ts')).replace(/\r\n/g, '\n')
  .split('\n').map(line => line.replace(/^  /, ''))
const EVENTS = readFileSync('src/app/battleEventPresentation.ts', 'utf8').replace(/\r\n/g, '\n').split('\n')
const FLIGHT = readFileSync('src/audio/flightAudio.ts', 'utf8').replace(/\r\n/g, '\n')
  .split('\n').map(line => line.replace(/^  /, ''))
const LOOPS = readFileSync('src/audio/aircraftLoopAudio.ts', 'utf8').replace(/\r\n/g, '\n')
  .split('\n').map(line => line.replace(/^  /, ''))
const CUES = readFileSync('src/audio/battleAudioCues.ts', 'utf8').replace(/\r\n/g, '\n')
  .split('\n').map(line => line.replace(/^  /, ''))
const VOLLEY = readFileSync('src/audio/volleyGroups.ts', 'utf8').replace(/\r\n/g, '\n')
const SCENERY = readFileSync('src/render/battleScenery.ts', 'utf8')
const CANNONS = readFileSync('src/audio/cannonAudio.ts', 'utf8').replace(/\r\n/g, '\n')
  .split('\n').map(line => line.replace(/^  /, ''))
const ENGINE = readFileSync('src/audio/engine.ts', 'utf8').replace(/\r\n/g, '\n')
  .split('\n').map(line => line.replace(/^  /, ''))

function lines(needle: string, source = SRC): number[] {
  const hits: number[] = []
  for (let i = 0; i < source.length; i++) if (source[i]!.includes(needle)) hits.push(i)
  return hits
}

/** 從 `head` 那一行起、到下一個頂層 `}` 為止的函式本體 */
function body(head: string, source = SRC): string {
  const at = source.findIndex(line => line.includes(head))
  expect(at, head).toBeGreaterThanOrEqual(0)
  let end = at! + 1
  while (end < source.length && source[end] !== '}') end++
  return source.slice(at, end + 1).join('\n')
}

/**
 * 【選單背景音樂的四個時機】按「開始遊戲」開始、開始載入戰鬥時停（排在載入之前，0.5 s 淡出蓋在
 * 載入畫面上）、離開戰鬥回到選單再開始、開發用的 `__drill` 直接進戰鬥也停。漏掉任何一處，
 * 那條路徑上音樂不是不響就是帶進戰鬥，而且不報錯
 */
describe('選單背景音樂的接線', () => {
  it('onEvent：開始、進戰鬥、離開戰鬥；__drill', () => {
    const fn = body('  onEvent(event) {')
    expect(fn).toContain("if (event === 'start') audio.music.start()")
    const fight = fn.slice(fn.indexOf("if (event === 'fight' && screen === 'battle') {"))
    expect(fight.indexOf('audio.music.stop()')).toBeGreaterThan(-1)
    expect(fight.indexOf('audio.music.stop()')).toBeLessThan(fight.indexOf('void loadBattle()'))
    const leave = fn.slice(fn.indexOf("if (from === 'battle' && screen !== 'battle') {"))
    expect(leave.indexOf('audio.music.start()')).toBeGreaterThan(leave.indexOf('leaveBattle()'))
    expect(leave.indexOf('audio.music.start()')).toBeLessThan(leave.indexOf('\n    }'))
    expect(body("(window as unknown as Record<string, unknown>)['__drill'] = ")).toContain('audio.music.stop()')
  })

  /**
   * 【引擎那一半】音樂接在輸出端的音樂匯流排（共用淡入之後）；匯流排跟著主音量；context 的播停
   * 要通知音樂 —— context 暫停只是不輸出，元素照樣往前走
   */
  it('引擎：第一次開始才建、建在音樂匯流排上、匯流排跟著主音量、播停通知音樂', () => {
    const engine = ENGINE.join('\n')
    const make = body('function menuMusic(', ENGINE)
    expect(make).toContain("music = createMusic(ctx, output.musicInput, new Audio(assetUrl('/music/menu.mp3')), session)")
    // 【系統媒體控制接到音樂】不接的話通知列按暫停，音樂以為還在播
    expect(make).toContain("'mediaSession' in navigator ? navigator.mediaSession : null")
    // 【建的時候對齊現在的播停】否則 context 早就在跑，音樂卻以為沒在跑而永遠不播
    expect(make).toContain('music.setRunning(running)')
    expect(body('function applyRunState(', ENGINE)).toContain('music?.setRunning(run)')
    const vol = body('  setVolume(db) {', ENGINE)
    expect(vol).toContain('if (db !== null) output.musicInput.gain.value = dbToGain(db + MIX_HEADROOM_DB)')
    expect(engine).toContain('music: { start: () => menuMusic().start(), stop: () => music?.stop() },')
  })
})

/**
 * 【播停交給 `runControl`】喚醒要在點擊的當下呼叫、已經停了不再停、每一步有時限 —— 自己在引擎裡
 * 排 promise 鏈的話，Safari 上第一個 suspend() 不回來，之後的喚醒全部卡住，遊戲整場無聲
 */
describe('音訊 context 的播停接線', () => {
  it('引擎每次狀態變動都交給 runControl，判準是解鎖、沒靜音、沒暫停', () => {
    const engine = ENGINE.join('\n')
    expect(engine).toContain('const runControl = createRunControl(ctx, () => unlocked && !playback.muted && !paused)')
    expect(body('function applyRunState(', ENGINE)).toContain('runControl.apply()')
    expect(engine).not.toContain('runChain')
  })
})

describe('音效的生命週期接線', () => {
  /** 【手勢裡解鎖】瀏覽器要使用者手勢才肯出聲；出擊那一下就是 grabPointer */
  it('grabPointer 裡解鎖音訊', () => {
    expect(body('function grabPointer(')).toContain('audio.unlock()')
  })

  /**
   * 【主程式的三個入口都要轉給控制器】少了任何一行，那條路徑上的聲音整個不動
   * （每幀不更新、換場不歸零、換機不重建齊射分組），而且不會報錯。
   */
  it('主程式的 updateAudio／resetAudioState／setPlayer 轉給 battleAudio', () => {
    expect(body('function updateAudio(')).toContain('battleAudio.update(')
    expect(body('function updateAudio(')).toContain('input.godView || missionIntro.busy')
    expect(body('function updateAudio(')).toContain('0.5 + 0.5 * missionIntro.returnWeight')
    expect(body('function resetAudioState(')).toContain('battleAudio.reset()')
    const set = body('function setPlayer(')
    expect(set).toContain('player = c')
    expect(set).toContain('battleAudio.setPlayer(c)')
  })

  /**
   * 【暫停只有一個入口】`paused` 的寫入點散在好幾處（Esc、教學卡、重新開始、
   * 換畫面）。漏掉任何一處，那條路徑上的聲音就不會停。
   */
  it('paused 只在 setPausedState 裡寫，而它同時通知音訊', () => {
    const fn = body('function setPausedState(')
    expect(fn).toContain('audio.setPaused(')
    const outside = ALL.replace(fn, '').replace('let paused = false', '')
    expect(outside).not.toMatch(/\bpaused = (true|false)/)
  })

  it('離開戰鬥停掉所有聲音', () => {
    expect(body('function leaveBattle(')).toContain('audio.stopAll()')
  })

  /**
   * 【短片停下、進戰鬥也停】短片的雷聲要等音波走幾秒才響；不停的話落在下一場或機庫裡。
   * 結算的「再打一場」不經過 `leaveBattle`，同樣靠這裡清掉上一場的尾巴
   */
  it('短片停下（進機庫、進戰鬥）時停掉所有聲音', () => {
    expect(ALL).toMatch(
      /if \(screen === 'hangar' \|\| screen === 'battle'\) \{\n\s*menuReel\.stop\(\)\n\s*audio\.stopAll\(\)\n\s*\}/,
    )
  })

  /**
   * 【背景下載】音效不擋開場；進戰鬥時才等它。
   * 沒載完時這是唯一還要連網的一步 —— 不掛進度的話載入畫面會卡在一個數字不動。
   */
  it('進戰鬥前等音效載完，而且把進度掛上載入畫面', () => {
    const fn = body('async function loadBattle(')
    expect(fn).toContain('await audio.load((done, total) =>')
    expect(fn).toContain("battleLoadWithin('loading.audio', fileFraction(done, total))")
  })

  it('離開戰鬥清空佇列、重設邊緣偵測的狀態', () => {
    const fn = body('function leaveBattle(')
    expect(fn).toContain('battleAudioCues.clear()')
    expect(fn).toContain('resetAudioState()')
  })

  /** 【接手僚機也要重設】上一架正在裝填、新的這架沒有，會誤播「裝填完成」 */
  it('接手僚機時重設邊緣偵測的狀態', () => {
    const at = lines('if (battle.player !== player) {')[0]!
    expect(SRC.slice(at, at + 30).join('\n')).toContain('resetAudioState()')
  })

  it('設定頁改音量會套用到音訊', () => {
    const at = lines('onVolume(db) {')[0]!
    expect(SRC.slice(at, at + 5).join('\n')).toContain('audio.setVolume(db)')
  })
})

describe('音效的戰鬥事件接線', () => {
  const advance = lines('loop.advance(frameSeconds, (dt) => {')[0]!
  const endPhysics = lines('perf.endPhysics()')[0]!
  const inStep = (i: number): boolean => i > advance && i < endPhysics

  /**
   * 【讀在清之前】世界的事件在物理子步裡就被清掉。記錄的那一行排在清除之後，
   * 讀到的永遠是空的 —— 一個聲音都沒有，而且不報錯。
   */
  it('子步裡記事件，排在每一種事件的清除之前', () => {
    expect(lines('presentBattleEvents(world, battle.player, terrain, elapsed, input.godView || missionIntro.busy)').filter(inStep)).toHaveLength(1)
    const q = lines('battleAudioCues.queueAudioCues(world, player, terrain, godView)', EVENTS)
    expect(q).toHaveLength(1)
    for (const clear of ['clearDamage(dmg)', 'blastPresentation.emitGroundKills(world.groundKillEvents, world.time, world.groundTargets)', 'clearKills(world.killEvents)',
      'clearImpacts(world.bombEvents)', 'clearImpacts(world.torpedoEvents)', 'clearBursts(world.burstEvents)']) {
      const c = lines(clear, EVENTS)
      expect(c, clear).toHaveLength(1)
      expect(q[0]!, clear).toBeLessThan(c[0]!)
    }
  })

  /**
   * 【被打中要分機體與部位】不分的話 B-17 與零戰被打中一模一樣。部位由受擊事件
   * 帶過來（`DAMAGE_STRIDE` 的第 5 格），質量與護甲讀自己那架的 spec。
   */
  it('自己被打中的播放速度依機體質量與部位護甲', () => {
    expect(body('function queueAudioCues(', CUES)).toContain('pushCue(cues, CUE.HitSelf, dmg.data[o + 4]!')
    expect(body('function playCues(', CUES)).toContain("audio.playPool('hit', 'hitSelf', 0, 0, 0, false, BULLET_HIT_DB, true, selfHitRate(player, x))")
    const fn = body('function selfHitRate(', CUES)
    expect(fn).toContain('hitRate(spec.mass, spec.protection[partOf(partIndex)])')
    expect(body('function partOf(', CUES)).toContain('HIT_PARTS[partIndex]')
  })

  /**
   * 【打中誰都播，走同一條曲線】不分射手 —— 僚機打中的也聽得到，太遠的由距離
   * 衰減擋掉。所以距離要量**真正被打中的那一架**，不能拿「最近的敵機」來估；
   * 同一幀有好幾架被打中時取離鏡頭最近的那一架。
   */
  it('有飛機被打中就播，速度與距離都看這一幀被打中、離鏡頭最近的那一架', () => {
    const q = body('function queueAudioCues(', CUES)
    expect(q).toContain('noteDealt(dmg.data[o]!, dmg.data[o + 4]!)')
    const fn = body('function playHitDealt(', CUES)
    expect(fn).toContain('world.combatants[dealtVictims[k]!]')
    expect(fn).toContain('hitFeedback(best.aircraft.state.position.distanceTo(cam), HIT_FB)')
    expect(fn).toContain('hitRate(spec.mass, spec.protection[partOf(bestPart)])')
    expect(fn).toContain('false, rate, HIT_FB.cutoffHz)')
    const upd = body('function update(', CONTROLLER)
    expect(upd).toContain('battleAudioCues.playFrame(world, player, elapsed, flying)')
    const play = body('function playFrame(', CUES)
    expect(play).toContain('if (dealtCount > 0 && flying) playHitDealt(world, elapsed)')
    expect(play).toContain('dealtCount = 0')
    expect(body('function reset(', CONTROLLER)).toContain('battleAudioCues.reset()')
    expect(body('function reset(', CUES)).toContain('dealtCount = 0')
  })

  /**
   * 【擦過看鏡頭不看機身】上帝視角時鏡頭在世界裡自由飛，從它旁邊掠過的子彈
   * 一樣該有聲音；那時也不屬於任何一邊，兩邊的子彈都算（隊伍傳 −1）。
   */
  it('擦過判定用鏡頭位置，上帝視角時兩邊的子彈都算', () => {
    const fn = body('function update(', FLIGHT)
    expect(fn).toContain('nearMiss(world.projectiles, team, eye.x, eye.y, eye.z, FLYBY_RADIUS)')
    expect(fn).toContain('const team = cameraView ? -1 : teamSlot(me.team)')
    // 擦過排在「沒坐在座艙裡就提前結束」之前
    expect(fn.indexOf('nearMiss(')).toBeLessThan(fn.indexOf('if (!flying) {'))
  })

  /**
   * 【打在飛機以外的東西上要有聲音】船殼、建築各有自己的材質；查不到的走預設，
   * 不會整個沒聲音。**一定要限頻率** —— 對船掃射每秒命中幾十發，不限的話
   * 光這一項就把事件佇列灌滿，爆炸與擊落全被擠掉。
   */
  /**
   * 【會飛的彈打到水都有聲音】三條來源：彈丸穿過海面（`splashEvents`）、打進河床（`dirt.emit`
   * 轉成的 `riverSplashes`）、地面戰的砲彈落在河裡（`shellRiverSplash`）。每一條都要在排空之前
   * 交給音效 —— 排在清除之後就永遠是空的，而且不報錯
   */
  it('打到水面的三條來源都在排空之前交給音效', () => {
    const ev = EVENTS.join('\n')
    expect(ev).toContain('battleAudioCues.noteWaterHits(world.splashEvents)')
    expect(ev).toContain('battleAudioCues.noteWaterHits(riverSplashes)')
    expect(ev.indexOf('battleAudioCues.noteWaterHits(world.splashEvents)')).toBeLessThan(ev.indexOf('clearImpacts(world.splashEvents)'))
    expect(ev.indexOf('battleAudioCues.noteWaterHits(riverSplashes)')).toBeGreaterThan(ev.indexOf('dirt.emit(world.terrainHitEvents'))
    expect(ev.indexOf('battleAudioCues.noteWaterHits(riverSplashes)')).toBeLessThan(ev.indexOf('clearImpacts(riverSplashes)'))
    const shell = body('const onShellLanded = ')
    expect(shell).toContain('battleAudioCues.noteWaterHits(shellRiverSplash)')
    expect(shell.indexOf('battleAudioCues.noteWaterHits(shellRiverSplash)')).toBeLessThan(shell.indexOf('clearImpacts(shellRiverSplash)'))
    const play = body('function playFrame(', CUES)
    expect(play).toContain('playWaterHit(elapsed)')
  })

  /**
   * 【地面戰的彈著打到地面有聲音】砲彈打偏（`onShellLanded`）與步兵的槍彈打偏（`onBulletLanded`）落在
   * 地上交給 `noteGroundFireHit`，落在河裡走打到水面。少接一條就整場無聲，而且不報錯
   */
  it('地面戰的彈著：砲彈與槍彈落地交給音效，落在河裡的走水面', () => {
    const shell = body('const onShellLanded = ')
    expect(shell).toContain('if (terrain.waterAt(x, z) < y) battleAudioCues.noteGroundFireHit(x, y, z, true)')
    const bullet = body('const onBulletLanded = ')
    expect(bullet).toContain('battleAudioCues.noteGroundFireHit(x, y, z, false)')
    expect(bullet).toContain('battleAudioCues.noteWaterHits(bulletLanding)')
    expect(bullet.indexOf('battleAudioCues.noteWaterHits(bulletLanding)')).toBeLessThan(bullet.indexOf('clearImpacts(bulletLanding)'))
    expect(ALL).toContain('landed: onShellLanded, bulletLanded: onBulletLanded,')
    expect(SCENERY).toMatch(/createGroundBattle\(theater, assets\.burn, assets\.smokeTexture,\s*assets\.impact, assets\.fired, assets\.landed, cannon, assets\.bulletLanded, assets\.shelled\)/)
    expect(body('function playFrame(', CUES)).toContain('playGroundFireHits(elapsed)')
  })

  it('子彈打到船殼、建築有定位的撞擊聲，而且限頻率', () => {
    const q = body('function queueAudioCues(', CUES)
    expect(q).toContain('world.materialHits')
    expect(q).toContain('MATERIAL_HIT_GAP')
    // 【先濾距離再佔時段】聽不到的遠處命中不能把時段佔掉
    expect(q).toContain('CATEGORY.impact.max')
    expect(q.indexOf('lastMaterialHit = world.time')).toBeGreaterThan(q.indexOf('if (best >= 0)'))
    expect(q).toContain('pushCue(cues, CUE.MaterialHit')
    expect(q).toContain('clearImpacts(mh)')
    const fn = body('function playCues(', CUES)
    expect(fn).toContain('const m = impactSound(scale)')
    expect(fn).toContain("audio.playPool(m.pool, 'impact', x, y, z, true, m.gainDb, false, m.rate, m.cutoffHz)")
  })

  /**
   * 【三層砲都要響】原本只有五吋砲出聲，40 mm 與 20 mm 完全沒聲音。
   * 而三層的射速差 24 倍，不各自限頻率的話 20 mm 會把聲道吃光。
   */
  /**
   * 【音高亂數吃類別的幅度】砲聲每種只有一個檔，`cannon` 類別縮到 ±4%。引擎沒讀類別的話
   * 照舊是 ±8%，聽起來像換了一門砲，而且不報錯
   */
  it('引擎每次播放的隨機音高吃類別的 pitchJitter', () => {
    expect(ENGINE.join('\n')).toContain('const rate = randomRate(Math.random, CATEGORY[cat].pitchJitter) * rateScale')
  })

  it('艦砲三層都出聲，各層各自限頻率', () => {
    const fn = body('function playCannons(', CANNONS)
    expect(fn).not.toContain("gun.zone.tier !== 'flak'")
    expect(fn).toContain('const g = gunSound(gun.zone.sound ?? shipGunSound(gun.zone.tier))')
    expect(fn).toContain('const g = gunSound(queueKind[i]!)')
    expect(fn).toContain('g.gainDb + (rand() * 2 - 1) * GUN_GAIN_JITTER_DB, false)')
    expect(body('function reset(', CONTROLLER)).toContain('cannonAudio.reset()')
  })

  /**
   * 【砲位每一座各自限頻率，總量交給引擎】全場同一種共用一個時段的話，一公里外那座先開火就把
   * 旁邊這座消音。引擎的每類配額與「比響度」已經管住總量（勒熱夫實測：旁邊那座 75% 的開火被擋）。
   * 地面戰依 `groundBattle` 的單位序號，同一套。
   */
  it('砲位與地面戰都是每一座／每一台各自限頻率', () => {
    const fn = body('function playCannons(', CANNONS)
    expect(fn).toContain('if (elapsed - lastShotAt[s]! < g.gap) continue')
    expect(fn).toContain('lastShotAt[s] = elapsed')
    expect(fn).toContain("audio.playPool(g.pool, 'cannon', GUN_POS.x, GUN_POS.y, GUN_POS.z, true,")
    // 地面戰：佇列裡每一發依開砲那一台的時段
    expect(fn).toContain('if (u < lastUnitShotAt.length && elapsed - lastUnitShotAt[u]! < g.gap) continue')
    expect(fn).toContain("audio.playPool(g.pool, 'cannon', queueX[i]!, queueY[i]!, queueZ[i]!, true,")
    expect(CANNONS).not.toContain('gunPick')
    expect(CANNONS).not.toContain('lastGunKind')
    // 【滿了只停止記錄】返回的話地面戰那一趟不會跑，那一幀它們整個啞掉
    expect(fn).toContain('if (slot >= prevGunShots.length) break')
    expect(fn).not.toContain('if (slot >= prevGunShots.length) return')
    const reset = body('function reset(', CANNONS)
    expect(reset).toContain('queued = 0')
    expect(reset).toContain('lastUnitShotAt.fill(-Infinity)')
    expect(reset).toContain('lastShotAt.fill(-Infinity)')
  })

  /**
   * 【地面戰的砲口聲走同一條路】回呼在 `groundBattle.update` 裡（排在 `updateAudio` 之後），
   * 所以候選要跨幀留到下一幀的 `playCannons`：清除放在播完之後，放在第一趟之前會把它抹掉，
   * 症狀是戰車與反坦克砲整場無聲，而且不報錯。
   */
  it('地面戰的砲口聲：回呼排進佇列，playCannons 播完才清', () => {
    expect(ALL).toContain('burn: burnLong, impact: onGroundImpact, fired: noteGroundShot')
    expect(ALL).toContain('battleScenery.rebuild(world, pendingMission?.battle.theater, battle.cfg.groundLivery, pendingMission?.battle.ambientFog)')
    expect(SCENERY).toMatch(/createGroundBattle\(theater, assets\.burn, assets\.smokeTexture,\s*assets\.impact, assets\.fired, assets\.landed, cannon, assets\.bulletLanded, assets\.shelled\)/)
    expect(ALL).toContain('const cannonAudio = createCannonAudio(audio, audioEar)')
    expect(ALL).toContain('const noteGroundShot = cannonAudio.noteGroundShot')
    const note = body('function noteGroundShot(', CANNONS)
    expect(note).toContain('const kind = groundGunTier(unit)')
    expect(note).toContain('if (kind === null) return')
    expect(note).toContain('if (d >= CANNON_AUDIO_RANGE) return')
    const fn = body('function playCannons(', CANNONS)
    expect(fn).toContain('queued = 0')
    expect(fn.lastIndexOf('queued = 0')).toBeGreaterThan(fn.indexOf("audio.playPool(g.pool, 'cannon', queueX[i]!"))
  })

  /**
   * 【自己那架的後座機槍與前機槍走同一個機制】Ju 87 的 MG 15 有齊射庫：槍焰由 0 變正在**物理子步**
   * 裡看（一幀可能跑好幾步、一發只亮 0.03 s），每發記一筆 `SelfVolley`，幀裡以 `fireSelf` 播。
   * 兩條路只能走一條：自己那架要排除在砲塔循環的候選之外（上帝視角除外），否則一發聽成兩種聲音。
   */
  it('自己那架的後座砲塔走齊射庫：與前機槍同一組分組、同一個事件，並且不進砲塔循環', () => {
    const rebuild = body('function rebuildVolleyGroups(', CUES)
    expect(rebuild).toContain('buildVolleyGroups(player, prevVolleyFlash.length, TURRET_VOLLEY_DB)')
    expect(rebuild).toContain('ownTurretVolley = built.ownTurretVolley')
    expect(VOLLEY).toContain('ownTurretVolleyPools(player.aircraft.spec.turrets)')
    expect(VOLLEY).toContain('groups.push({ mount: -1, turret: i, pool: rear[i]!, db: turretDb, jam: null })')
    const q = body('function queueAudioCues(', CUES)
    expect(q).toContain('player.turretStates[g.turret]')
    expect(q).toContain('pushCue(cues, CUE.SelfVolley, i, 0, 0)')
    const play = body('function playCues(', CUES)
    expect(play).toContain("audio.playPool(g.pool, 'fireSelf', 0, 0, 0, false, g.db)")
    const upd = body('function update(', CONTROLLER)
    expect(upd).toMatch(/aircraftLoopAudio\.update\(\s*world\.combatants, renderPositions, me, elapsed, flying,\s*battleAudioCues\.ownTurretVolley,?\s*\)/)
    expect(body('function update(', LOOPS)).toContain('!(c === me && flying && ownTurretVolley)')
  })

  it('記錄擊落、空爆、自己被打', () => {
    const fn = body('function queueAudioCues(', CUES)
    for (const cue of ['CUE.FlakBurst', 'CUE.HitSelf']) expect(fn).toContain(`pushCue(cues, ${cue}`)
    const call = 'queueExplosionCues(cues, world, terrain, crashBlastHeight)'
    expect(fn).toContain(call)
    expect(CUES.filter(line => line.includes('queueExplosionCues('))).toHaveLength(1)
    // 【第四個是玩家的控制器】快過熱時每一發配一聲槍機聲；漏接的話黃色階段一聲都不響、不報錯
    expect(ALL).toContain('createBattleAudioCues(audio, audioEar, CRASH_BLAST_HEIGHT, playerController)')
    expect(fn.indexOf(call)).toBeGreaterThan(fn.indexOf('CUE.SelfVolley'))
    expect(fn.indexOf(call)).toBeLessThan(fn.indexOf('const f = world.burstEvents'))
  })

  /** 【子步不碰 Web Audio】240 Hz 裡建音源會每步配置 */
  it('子步裡沒有直接播放', () => {
    for (const call of ['audio.playPool(', 'audio.playFile(', 'audio.selfLoop(', 'audio.assign(']) {
      expect(lines(call).filter(inStep), call).toHaveLength(0)
    }
  })

  /** 【鏡頭更新完才播】距離、延遲、低通都量到鏡頭；用上一幀的鏡頭會差一幀 */
  it('每一幀在鏡頭定位之後播放並清空佇列', () => {
    const cam = lines('updateBattleCameraFrame(')[0]!
    const call = lines('updateAudio(').filter((i) => !SRC[i]!.includes('function'))
    expect(call).toHaveLength(1)
    expect(call[0]!).toBeGreaterThan(cam)
    const fn = body('function update(', CONTROLLER)
    expect(fn).toContain('battleAudioCues.playFrame(world, player, elapsed, flying)')
    const play = body('function playFrame(', CUES)
    expect(play).toContain('playCues(player, flying)')
    expect(play.indexOf('clearCues(cues)')).toBeGreaterThan(play.indexOf('playCues(player, flying)'))
  })

  /**
   * 【先更新聲道再播單次音效】搶聲道比的是估計響度。順序反過來的話，新的聲音
   * 拿這一幀的距離去跟播放中聲道上一幀的舊值比，明明比較響也會被擋掉。
   */
  it('beginFrame 排在所有單次音效之前', () => {
    const fn = body('function update(', CONTROLLER)
    expect(fn.indexOf('audio.beginFrame(')).toBeGreaterThan(0)
    for (const call of ['battleAudioCues.playFrame(world, player, elapsed, flying)', 'cannonAudio.playCannons(world, elapsed)']) {
      expect(fn.indexOf('audio.beginFrame('), call).toBeLessThan(fn.indexOf(call))
    }
    expect(fn.indexOf('aircraftLoopAudio.update(')).toBeGreaterThan(fn.indexOf('cannonAudio.playCannons('))
    expect(fn.indexOf('aircraftLoopAudio.update(')).toBeLessThan(fn.indexOf('audio.endFrame()'))
    expect(fn.indexOf('audio.endFrame()')).toBeLessThan(fn.indexOf('flightAudio.update('))
  })

  /**
   * 【哪幾類疊兩層】爆炸、水花、自己被打一次挑兩個不同的疊；受創疊一下命中。
   * 打中敵機、砲擊、空爆、擦過不疊 —— 太密集，聲道會被吃光。
   */
  it('爆炸、水花、自己被打疊兩層；受創疊命中', () => {
    const fn = body('function playCues(', CUES)
    expect(fn).toContain("x, y, z, true, db, true, rate)")
    expect(fn).toContain("audio.playPool('splash', 'splash', x, y, z, true, db, true, rate)")
    expect(fn).toContain("audio.playPool('hit', 'hitSelf', 0, 0, 0, false, BULLET_HIT_DB, true, selfHitRate(player, x))")
    expect(fn).toContain("audio.playPool('flakBurst', 'flakBurst', x, y, z, true, 0, true)")
    expect(fn).toContain('playHeavyHit(x)')
    const heavy = body('function playHeavyHit(', CUES)
    expect(heavy).toContain("audio.playPool('damage'")
    expect(heavy).toContain("audio.playPool('hit', 'hitSelf', 0, 0, 0, false, db + LAYER_DB)")
  })

  /**
   * 【只有機槍命中吃那一截】受創的悶響與疊在它上面的金屬聲共用 `hitSelf` 這一類，
   * 五吋砲空爆造成的受創走的就是那一條。把 `BULLET_HIT_DB` 挪去改類別增益、
   * 或多加在受創那一層，空爆的受創聲會跟著變小而沒有任何測試變紅。
   */
  it('機槍命中的額外增益只出現在那一條', () => {
    expect(CUES.join('\n').match(/BULLET_HIT_DB/g) ?? []).toHaveLength(2)
    expect(body('function playHeavyHit(', CUES)).not.toContain('BULLET_HIT_DB')
  })

  /**
   * 【多普勒只給循環音】Web Audio 沒有內建的 Doppler，自己乘在播放速度上。
   * 三個循環池都要乘 —— 只給引擎的話，同一架飛機的引擎升調而機槍不動。
   */
  it('三個定位循環都乘上多普勒', () => {
    const fn = body('function update(', LOOPS)
    for (const pool of ["audio.assign('engine'", "audio.assign('fire'", "audio.assign('turret'"]) {
      const at = fn.indexOf(pool)
      expect(at, pool).toBeGreaterThan(0)
      // 引擎那一行的係數先算在上一行，其他兩個寫在參數裡 —— 前後都看
      expect(fn.slice(Math.max(0, at - 180), at + 260), pool)
        .toContain('dopplerRate(p, c.aircraft.state.velocity, cam, camVel)')
    }
  })

  /**
   * 【鏡頭瞬移不是速度】切視角、重生、換場會讓鏡頭一幀跳幾百公尺，
   * 相減出來是幾千 m/s —— 那一幀所有引擎聲會整片變調。
   */
  it('聽者速度每幀更新一次，在音效定位前取得，換場時重設', () => {
    expect(ALL).toContain('const listenerMotion = createListenerMotion()')
    expect(ALL).toContain('const camVel = listenerMotion.velocity')
    expect(lines('listenerMotion.update(', CONTROLLER)).toHaveLength(1)
    const upd = body('function update(', CONTROLLER)
    // 【聽者的速度量耳朵，不量鏡頭】第三人稱轉頭時鏡頭繞機身轉，量鏡頭的話都卜勒會變調
    const call = 'listenerMotion.update(ear, worldSeconds)'
    expect(upd).toContain(call)
    expect(upd.indexOf(call)).toBeLessThan(upd.indexOf('aircraftLoopAudio.update('))
    expect(body('function reset(', CONTROLLER)).toContain('listenerMotion.reset()')
    expect(body('function reset(', CONTROLLER)).toContain('flightAudio.reset()')
    expect(ALL).toContain('const flightAudio = createFlightAudio(audio, audioEar, input, {')
    expect(ALL).toContain('const aircraftLoopAudio = createAircraftLoopAudio(audio, audioEar, camVel)')
    // 引擎與各模組持有同一個耳朵物件；控制器寫它
    expect(ALL).toContain('const audio = createAudioEngine(ctx.camera, audioEar)')
    expect(ALL).toContain('ear: audioEar')
    // 引擎的距離與方位讀耳朵，朝向讀鏡頭
    expect(body('function camDistance(', ENGINE)).toContain('ear.x')
    expect(body('function camDistance(', ENGINE)).not.toContain('camera.position')
    const pose = body('function readPose(', ENGINE)
    expect(pose).toContain('const p = ear')
    expect(pose).toContain('camera.quaternion')
    expect(ALL).toContain('playHeavyHit: battleAudioCues.playHeavyHit, teamSlot,')
  })

  /**
   * 【爆炸聲跟著當量走】零戰的 60 kg 彈當量尺度 0.11、陸攻的魚雷 1.67，差 15 倍。
   * 不帶當量的話兩者一模一樣響 —— 不報錯，只是聽不出打的是什麼。
   * 當量與畫面那一套同一個來源（`blastScaleOf`），兩邊才不會各說各話。
   */
  /**
   * 【軍火的爆炸與飛機解體分開】幾百公斤的裝藥在地面炸開，幾公里外聽得到才對；
   * 飛機爆炸傳那麼遠的話，空戰時滿天都是，會變成持續的隆隆聲。
   * 兩者共用爆炸庫，差別只在類別（`CATEGORY.blast` 的 `rolloff`）。
   */
  it('炸彈、魚雷、地面目標走 blast 類別，飛機擊落走 explosion', () => {
    const fn = body('function playCues(', CUES)
    expect(fn).toContain("cues.data[o]! === CUE.Blast ? 'blast' : 'explosion'")
    expect(fn).toContain("audio.playPool('explosion', 'blast', x, y, z, true, db - 12")
  })

  it('炸彈與魚雷的爆炸、水花帶當量', () => {
    const play = body('function playCues(', CUES)
    expect(play).toContain('blastGainDb(scale)')
    expect(play).toContain('blastRate(scale)')
  })

  /**
   * 【打中敵機要限頻率】掃到敵機時幾乎每一幀都有命中，而命中聲平均長 0.65 s；
   * 不限的話 60 fps 會疊將近 40 層，比單獨一次大 16 dB，還會把聲道池佔滿。
   */
  it('打中敵機不疊、限制頻率、依距離衰減與變悶', () => {
    const fn = body('function playHitDealt(', CUES)
    expect(fn).toContain('HIT_DEALT_GAP')
    expect(fn).toContain('hitFeedback(')
    expect(fn).toContain("audio.playPool('hit', 'hitDealt', 0, 0, 0, false, HIT_FB.gainDb, false, rate, HIT_FB.cutoffHz)")
  })

  /** 【投彈只在自機響】釋放聲是自己飛機的機械聲，一輪一聲（`flight-audio.test.ts`）；自己投的炸彈照樣呼嘯 */
  it('自機投彈有釋放聲，自己投的炸彈也會呼嘯', () => {
    const fn = body('function update(', FLIGHT)
    expect(fn).toContain("audio.playPool('release', 'reload', 0, 0, 0, false)")
    expect(ALL).not.toContain("audio.playPool('release'")
    expect(fn).toContain('audio.playFile(SINGLE_FILES.whistle')
    expect(fn).not.toContain('bombs.owner[i] === me.index')
  })

  /**
   * 【被高射砲炸到也要有感覺】爆風的傷害不走子彈那條事件，只能自己判 —— 用與
   * `World.applyBursts` 同一支 `burstDamageTo`（那一發自己的半徑與傷害、同隊不傷）
   */
  it('高射砲的爆風打到自己時記一筆機身受創', () => {
    const fn = body('function queueAudioCues(', CUES)
    expect(fn).toContain('pushCue(cues, CUE.Damage')
    expect(fn).toContain('burstDamageTo(f, i,')
  })

  /** 【超速也要警告】原本只有飛出邊界會響；超速是另一種「再這樣下去會出事」 */
  it('飛出邊界或超速時警告蜂鳴', () => {
    const fn = body('function update(', FLIGHT)
    expect(body('function update(', CONTROLLER)).toContain('flightAudio.update(world, me, elapsed, worldSeconds, arenaWarning, cameraView, introGain)')
    expect(fn).toContain('arenaWarning')
    expect(fn).toContain('OVERSPEED_FULL')
  })

  /**
   * 【自己的槍不播循環】循環是連續掃射，播多久就聽到幾發 —— 點放一次會被聽成
   * 好幾發，停的時候又一定切在某一發中間。自己那架改成一次擊發播一個齊射
   * one-shot；別人的槍與砲塔仍用循環加保持時間（`fireHold`），不然聲道一直釋放又重播。
   */
  it('自己的槍用齊射 one-shot，別人的才用開火循環', () => {
    for (const src of [ALL, CONTROLLER.join('\n'), FLIGHT.join('\n'), LOOPS.join('\n'), CUES.join('\n')]) {
      expect(src).not.toContain("audio.selfLoop('fire'")
    }
    expect(body('function playCues(', CUES)).toContain("audio.playPool(g.pool, 'fireSelf'")
    expect(body('function update(', LOOPS)).toContain("audio.assign('fire'")
  })

  /**
   * 【擊發要在子步裡記】槍焰只亮 0.03 s，而世界時鐘一幀最多走 8/240 = 33.3 ms，
   * 每一幀才看一次的話整次擊發會被跳過 —— 不報錯，只是偶爾沒聲音。
   */
  it('自己開火在子步裡做邊緣偵測', () => {
    const fn = body('function queueAudioCues(', CUES)
    expect(fn).toContain('pushCue(cues, CUE.SelfVolley')
    expect(fn).toContain('prevVolleyFlash')
    expect(fn).toContain('godView')
  })

  /**
   * 【換機要重算分組】掛架與武器種類都變了，沿用上一架的分組會播錯庫或整組沒聲音。
   * `player` 的寫入點有三處（開場、換場、接手僚機），漏掉任何一處都不會報錯。
   */
  it('player 只在 setPlayer 裡寫，而它同時重算齊射分組', () => {
    const fn = body('function setPlayer(', CONTROLLER)
    expect(fn).toContain('battleAudioCues.rebuildVolleyGroups(me)')
    expect(ALL.match(/(^|[^.\w])player = /gm) ?? []).toHaveLength(1)
  })

  it('按 B 切換投彈視角時響一下彈艙', () => {
    const fn = body('function update(', FLIGHT)
    expect(fn).toContain('prevViewMode')
    expect(fn).toContain("audio.playFile(SINGLE_FILES.bayToggle")
  })

  /**
   * 【上帝視角不播身上的聲音】那時鏡頭在世界裡、離自機很遠，而這些聲音是不定位的
   * —— 貼在鏡頭上播等於「在耳邊」，與畫面完全對不上。
   */
  it('上帝視角時不記、不播自己身上的單次音效', () => {
    expect(body('function queueAudioCues(', CUES)).toContain('godView')
    const fn = body('function update(', CONTROLLER)
    expect(fn).toContain('const flying = me.alive && !cameraView')
    expect(fn).toContain('battleAudioCues.playFrame(world, player, elapsed, flying)')
    expect(body('function playFrame(', CUES)).toContain('if (dealtCount > 0 && flying)')
  })

  it('增援預警換新時播無線電', () => {
    const mission = readFileSync('src/hud/missionFeed.ts', 'utf8').split('\n')
    const at = lines('messageKey = battle.message', mission)[0]!
    expect(mission.slice(at - 3, at + 6).join('\n')).toContain("audio.playPool('radio'")
    expect(body('function stepAndDrawBattle(')).toContain('fillMissionHud(battle, mode, pendingMission, elapsed,')
  })
})

describe('單次音效的聲道池', () => {
  const ENGINE = new TextDecoder().decode(readFileSync('src/audio/engine.ts')).replace(/\r\n/g, '\n')

  /**
   * 【每一幀重算距離】聲音長達兩三秒，這期間鏡頭會飛掉好幾百公尺。
   * 只在起播時算一次的話，俯衝進爆炸點也不會變清晰 —— 不報錯，只是怎麼靠近都悶悶的。
   */
  it('每一幀更新播放中定位聲道的低通與音量', () => {
    const fn = ENGINE.slice(ENGINE.indexOf('function updateVoices('), ENGINE.indexOf('function beginFrame('))
    expect(fn).toContain('camDistance(')
    expect(fn).toContain('v.air.setDistance(d * v.airScale, now')
    expect(fn).not.toContain('absorptionDb(d)')
    expect(fn).toContain('voiceLoudnessDb(')
    const begin = ENGINE.slice(ENGINE.indexOf('function beginFrame('), ENGINE.indexOf('function assign('))
    expect(begin).toContain('updateVoices(dt)')
  })

  /** 起播時漏乘的話，自己的命中第一下照真實距離變悶，下一幀才變亮 —— 不報錯，只是聽起來怪 */
  it('起播與逐幀的空氣吸收都照類別的倍率算距離', () => {
    const fn = ENGINE.slice(ENGINE.indexOf('function playFile('), ENGINE.indexOf('function playPool('))
    expect(fn).toContain('pick.airScale = spec.airScale ?? 1')
    expect(fn).toContain('pick.air.setDistance(loc ? d * pick.airScale : 0')
  })

  /**
   * 【搶聲道比響度】一波投彈幾十聲同時發生。只比距離的話，
   * 遠處一聲不重要的呼嘯會佔著聲道，近處的爆炸就整個沒聲音。
   */
  it('池滿時搶最不響的，而且新的更小聲就不播', () => {
    const fn = ENGINE.slice(ENGINE.indexOf('function playFile('), ENGINE.indexOf('function playPool('))
    expect(fn).toContain('v.loudness < pick.loudness')
    expect(fn).toContain('pick.loudness >= loud')
  })

  /**
   * 【延遲不能排進 start()】`AudioBufferSourceNode.start()` 一旦排下去就改不了。
   * 起播時算好一個固定延遲的話，朝爆炸點衝過去也要等滿原本的秒數。
   */
  it('定位的單次音效等音波傳到才播，每一幀用當下距離重問', () => {
    const play = ENGINE.slice(ENGINE.indexOf('function playFile('), ENGINE.indexOf('function playPool('))
    expect(play).toContain('pick.waitingSince = ctx.currentTime')
    const update = ENGINE.slice(ENGINE.indexOf('function updateVoices('), ENGINE.indexOf('function beginFrame('))
    expect(update).toContain('soundArrived(now - v.waitingSince, d)')
    expect(update).toContain('v.audio.play(v.waitDelay)')
  })

  /** 【自己的命中不等音速】定位與距離衰減照舊，只是跳過等音波那一段；疊的那一層也一樣 */
  it('instant 的定位音效跳過等音波，playPool 兩層都帶下去', () => {
    const play = ENGINE.slice(ENGINE.indexOf('function playFile('), ENGINE.indexOf('function playPool('))
    expect(play).toContain('if (loc && d > 0 && !instant) {')
    const pool = ENGINE.slice(ENGINE.indexOf('function playPool('), ENGINE.indexOf('function playPool(') + 900)
    expect(pool.match(/cutoffHz, instant\)/g)).toHaveLength(2)
  })

  /**
   * 【起播時左右立刻到位】播放中的左右是平滑過去的；起播那一下也平滑的話，
   * 起音會從上一個聲音的方向與距離滑過來。
   */
  it('每次開始播之前把左右矩陣立刻設好', () => {
    const play = ENGINE.slice(ENGINE.indexOf('function playFile('), ENGINE.indexOf('function playPool('))
    expect(play).toMatch(/panVoice\(pick, ctx\.currentTime, 0\)\n\s*a\.play\(/)
    const update = ENGINE.slice(ENGINE.indexOf('function updateVoices('), ENGINE.indexOf('function beginFrame('))
    expect(update).toMatch(/panVoice\(v, now, 0\)\n\s*v\.audio\.play\(/)
  })

  /** 【等待中的聲道也佔著】它已經排好要響，被搶走就整個沒聲音 */
  it('搶聲道時把等音波的聲道算成佔用中', () => {
    const fn = ENGINE.slice(ENGINE.indexOf('function playFile('), ENGINE.indexOf('function playPool('))
    expect(fn).toContain('!v.audio.isPlaying && v.waitingSince < 0')
  })

  /** 【聲道不夠就先別疊】疊第二層是好聽，發得出聲才是必要 */
  it('空聲道不足時不疊第二層', () => {
    const end = ENGINE.indexOf('function framePeak(')
    expect(end).toBeGreaterThan(ENGINE.indexOf('function playPool('))
    const fn = ENGINE.slice(ENGINE.indexOf('function playPool('), end)
    expect(fn).toContain('lastFreeVoices < LAYER_MIN_FREE')
  })
})

/**
 * # 選單按鈕的聲音
 *
 * 【這一支守的是什麼】三件靜靜壞掉的事：暫停選單上的按鈕沒聲音（世界那個
 * context 被 suspend 了）、返回與一般按鈕用同一個音（兩者的差別就是這件事的
 * 全部）、以及回到選單之後按鈕用戰場最後的流速播。
 */
describe('選單按鈕的聲音', () => {
  const ENGINE = new TextDecoder().decode(readFileSync('src/audio/engine.ts')).replace(/\r\n/g, '\n')

  it('每一顆按鈕都響', () => {
    expect(ALL).toContain("const b = (e.target as HTMLElement).closest('button')")
    expect(ALL).toContain('if (b === null || b.disabled) return')
    expect(ALL).toContain("audio.playUi(uiSound(b.dataset['act']))")
  })

  /**
   * 【兩份名單各自分得清楚】漏掉一顆就是那一顆用錯音效，而畫面上完全看不
   * 出來。取的是 `data-act` —— 選單那一層唯一的協定。退回上一頁與收起疊在上面的
   * 暫停、確認框、設定、教學卡是同一聲；其餘是一般按鈕
   */
  it('退回／關閉、一般兩份名單各自分得清楚', async () => {
    const { uiSound } = await import('../../src/ui/menuSound')
    const { SINGLE_FILES } = await import('../../src/audio/catalog')
    const pick = uiSound
    for (const act of ['back', 'toSetup', 'toMission', 'toMenu', 'resume', 'tutorialOk', 'restartNo',
      'abandonNo', 'toMenuNo', 'settingsCancel', 'reloadNo', 'planePickCancel']) {
      expect(pick(act), act).toBe(SINGLE_FILES.uiClose)
    }
    for (const act of ['start', 'fight', 'mission', 'skirmish', 'hangar', 'settings',
      'settingsApply', 'restart', 'abandon', 'restartYes', 'abandonYes', 'toMenuYes',
      'reloadYes', 'help']) {
      expect(pick(act), act).toBe(SINGLE_FILES.uiClick)
    }
  })

  /**
   * 【UI 走自己的 context】暫停時主 context 整個 suspend（連排程中的聲音一起
   * 凍住，那是刻意的）。共用的話，暫停選單上那幾顆唯一按得到的按鈕反而沒聲音。
   */
  it('playUi 不走主 context，而且吃主音量', () => {
    expect(ENGINE).toContain('const uiAudio = createUiAudio(buffers, makeup)')
    expect(ENGINE).toContain('playUi: uiAudio.play')
    const vol = ENGINE.slice(ENGINE.indexOf('setVolume(db) {'), ENGINE.indexOf('setPaused(p) {'))
    expect(vol).toContain('uiAudio.setVolume(db)')
  })

  it('戰場暫停、慢動作與停止聲道不操作選單音效', () => {
    for (const head of ['setPaused(p) {', 'setTimeScale(s) {', 'function stopAll()']) {
      const start = ENGINE.indexOf(head)
      expect(start).toBeGreaterThan(-1)
      const end = ENGINE.indexOf(head.startsWith('function') ? '\n  }\n' : '\n    },', start)
      expect(end).toBeGreaterThan(start)
      expect(ENGINE.slice(start, end)).not.toContain('uiAudio.')
    }
  })

  /**
   * 【按鈕音要插隊下載】整包音效在背景載，照字母序它們排在最後 —— 開場
   * 那幾下按鈕會是靜音的，而那是玩家聽到的第一個聲音。
   */
  it('按鈕音排在下載佇列最前面', async () => {
    const { FIRST_FILES, SINGLE_FILES } = await import('../../src/audio/catalog')
    expect([...FIRST_FILES]).toEqual([SINGLE_FILES.uiClick, SINGLE_FILES.uiClose])
    expect(ENGINE).toContain('const { buffers, makeup, envelopes, load: loadAssets } = createAudioAssets(ctx)')
    expect(ENGINE).toContain('loadAssets(onProgress), airAbsorption.prepare()')
    expect(ENGINE).toMatch(/return \{\s+load,/)
  })

  /** 【離場要把流速收回 1】不然選單的按鈕音用戰場最後的慢動作播 */
  it('離開戰鬥時流速歸 1', () => {
    expect(body('function reset(', CONTROLLER)).toContain('audio.setTimeScale(1)')
  })
})

describe('世界的聲音淡入', () => {
  const ENGINE = new TextDecoder().decode(readFileSync('src/audio/engine.ts')).replace(/\r\n/g, '\n')

  /**
   * 【淡入接在最後一段】three 的 `AudioListener.gain` 直接接到喇叭；世界的聲音
   * 全部經過它，所以淡入的增益要插在它與喇叭之間，才管得到每一個聲道
   */
  it('世界的聲音經過淡入的增益才到喇叭', () => {
    const OUTPUT = readFileSync('src/audio/output.ts', 'utf8')
    expect(ENGINE).toContain('createAudioOutput(ctx, listener.gain)')
    expect(OUTPUT).toContain('input.disconnect()')
    expect(OUTPUT).toContain('input.connect(fade)')
    expect(OUTPUT).toContain('fade.connect(ctx.destination)')
  })

  /**
   * 【從停到播就淡入】暫停、切走分頁、關掉音量回來都會經過這裡。
   * 只在「停 → 播」的那一次做：已經在播時再叫一次 `setPaused(false)`，
   * 聲音不該被拉回 0
   */
  it('主 context 從停轉播時淡入，已經在播時不動', () => {
    const fn = ENGINE.slice(ENGINE.indexOf('function applyRunState('), ENGINE.indexOf('function gainOf('))
    expect(fn).toContain('fadeIn(RESUME_FADE_IN)')
    expect(fn).toContain('running = run')
    expect(fn.indexOf('running = run')).toBeGreaterThan(fn.indexOf('if (run && !running)'))
    // 【限幅器的緩衝也在這一支清】它在 `fade` 下游，留著的是乘過舊增益的樣本
    expect(fn.indexOf('resetLimiter()')).toBeGreaterThan(fn.indexOf('if (run && !running)'))
    expect(fn.indexOf('resetLimiter()')).toBeLessThan(fn.indexOf('fadeIn(RESUME_FADE_IN)'))
  })

  /**
   * 【進場淡入排在載入畫面收掉之後】載入期間 context 是開著的；在前面淡的話，
   * 載入畫面還沒收，淡入就已經走完了
   */
  it('進戰鬥與重新開始都從靜音淡入', () => {
    const fn = body('async function loadBattle(')
    const fade = fn.indexOf('audio.fadeIn(BATTLE_FADE_IN)')
    expect(fade).toBeGreaterThan(fn.indexOf('loading.hide()'))
    const restart = ALL.slice(ALL.indexOf('onRestart() {'))
    const r = restart.slice(0, restart.indexOf('},'))
    // 【排在 setPausedState(false) 之後】那一下會排一段較短的淡入，後叫的才算數
    expect(r.indexOf('audio.fadeIn(BATTLE_FADE_IN)')).toBeGreaterThan(r.indexOf('setPausedState(false)'))
  })
})

describe('循環音的起音', () => {
  const engine = ENGINE.join('\n')
  const assign = engine.slice(engine.indexOf('function assign('), engine.indexOf('function endFrame('))

  /** 【槍第一發就到位】開火與砲塔約 10 ms 爬完；引擎與警笛維持 0.1，一下子冒出來很突兀 */
  it('起音時間常數：開火與砲塔 1/300 s，引擎與警笛 0.1 s', () => {
    expect(engine).toMatch(
      /const LOOP_ATTACK: Record<LoopPool, number> = \{\s*engine: 0\.1, fire: 0\.01 \/ 3, turret: 0\.01 \/ 3, siren: 0\.1,/)
  })

  /**
   * 【新播與淡出中被叫回來都算起音】淡出中的判斷要在清掉 `releaseAt` 之前讀，
   * 順序反了就永遠是 false —— 停火 0.3 秒內再開火時又回到慢慢爬
   */
  it('新播或淡出中被叫回來用起音的速度，其餘每幀以 0.1 跟隨', () => {
    expect(assign).toMatch(/const rising = v\.releaseAt >= 0\n\s+v\.assigned = true\n\s+v\.releaseAt = -1/)
    expect(assign).toMatch(/setTargetAtTime\(gainOf\(file, cat, duck \+ gainDb\), now,\s+fresh \|\| rising \? LOOP_ATTACK\[pool\] : 0\.1\)/)
  })

  /** 【槍停了就停】開火與砲塔 0.1 秒收完，拖長的話停火後還聽得到一發；引擎與警笛 0.3 秒 */
  it('收尾：開火與砲塔 0.1 秒，引擎與警笛 0.3 秒', () => {
    expect(engine).toMatch(
      /const LOOP_FADE: Record<LoopPool, number> = \{\s*engine: 0\.3, fire: 0\.1, turret: 0\.1, siren: 0\.3,/)
    const end = engine.slice(engine.indexOf('function endFrame('))
    expect(end).toContain('v.releaseAt = now + LOOP_FADE[pool]')
    expect(end).toContain('setTargetAtTime(0, now, LOOP_FADE[pool] / 3)')
  })
})
