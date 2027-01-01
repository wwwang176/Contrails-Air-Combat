import { Quaternion, Vector3, type Camera } from 'three'
import type { World } from '../world/World'
import type { Combatant } from '../world/combatant'
import { clearImpacts, createImpacts, IMPACT_STRIDE } from '../world/events'
import { clearKills } from '../world/kills'
import { clearDamage, DAMAGE_STRIDE } from '../world/damage'
import { eachNearMiss, NEAR_MISS_MARGIN } from '../world/nearMiss'
import { burstDamageTo, clearBursts } from '../world/flak'
import { pushDamageMark, type DamageMark } from '../hud/damageMarks'
import type { createBattleAudioCues } from '../audio/battleAudioCues'
import type { createBlastPresentation } from '../render/blastPresentation'
import type { createSparks } from '../render/sparks'
import type { DirtImpacts } from '../render/dirtImpact'
import type { createSplashes } from '../render/splash'
import type { createDebris } from '../render/debris'
import type { BulletHoles } from '../render/bulletHoles'
import type { createTerrain } from '../render/terrain'
import type { Particles } from '../render/particles'
import { lightShipFires, type ShipFires } from '../render/shipFires'
import { lightGroundFires, type GroundFires } from '../render/groundFires'
import { emitSpray, WAKE_SPRAY_COUNT } from '../render/spray'
import { emitFlakBursts } from '../render/flakBursts'
import { emitFlakBlasts, type BlastPools } from '../render/blast'
import type { SolidEffects } from '../render/solidEffects'

type EventWorld = Pick<World,
  'time' | 'killEvents' | 'groundKillEvents' | 'balloonKillEvents' | 'bombEvents'
  | 'torpedoEvents' | 'torpedoWakeEvents' | 'burstEvents' | 'hitEvents' | 'terrainHitEvents'
  | 'splashEvents'
  | 'damageEvents' | 'projectiles' | 'materialHits' | 'groundTargets' | 'ships' | 'combatants'>
type EventTerrain = Pick<ReturnType<typeof createTerrain>, 'heightAt' | 'collisionHeightAt' | 'waterAt'>

export interface BattleEventSinks {
  readonly camera: Pick<Camera, 'position' | 'quaternion'>
  readonly damageMarks: DamageMark[]
  readonly nearMarks: DamageMark[]
  readonly battleAudioCues: Pick<ReturnType<typeof createBattleAudioCues>, 'queueAudioCues' | 'noteWaterHits'>
  readonly sparks: Pick<ReturnType<typeof createSparks>, 'emit'>
  readonly dirt: Pick<DirtImpacts, 'emit'>
  readonly splashes: Pick<ReturnType<typeof createSplashes>, 'emit'>
  readonly blastPresentation: Pick<ReturnType<typeof createBlastPresentation>,
    'emitKillBlasts' | 'emitGroundKills' | 'emitBalloonPops' | 'emitBombBlasts'
    | 'emitTorpedoBlasts' | 'shakeFlakBursts'>
  readonly debris: Pick<ReturnType<typeof createDebris>, 'emit' | 'chip'>
  readonly debrisColorOf: (index: number) => number
  readonly bulletHoles?: Pick<BulletHoles, 'hit'>
  readonly shipFires: ShipFires
  readonly groundFires: GroundFires
  readonly spray: Pick<Particles, 'emit'>
  readonly flakBursts: Pick<Particles, 'emit'>
  readonly BLAST_POOLS: BlastPools
  /** 立體的高砲雲。放掉近的，回傳其餘要用平面版放的 */
  readonly solid?: Pick<SolidEffects, 'flak'>
}

/**
 * 離鏡頭多遠以外的命中不噴屑，m。最大的屑 0.28 m，800 m 外不到半個像素，
 * 噴了只是佔掉碎片池
 */
export const HIT_CHIP_RANGE = 800

/**
 * 受擊事件只有受害者、沒有彈著點；彈著點在擊中事件裡（同一發兩邊各推一筆）。
 * 取離受害者最近、在這個距離內的那一筆，m。比最大的機體（B-17 翼展約 32 m）的一半大
 */
export const HIT_CHIP_MATCH = 20

/** 每個物理子步把事件交給音效、HUD 與特效，再依原順序排空來源。接收端與暫存只建一次。 */
export function createBattleEventPresentation({
  camera, damageMarks, nearMarks, battleAudioCues, sparks, dirt, splashes, blastPresentation,
  debris, debrisColorOf, shipFires, groundFires, spray, flakBursts, BLAST_POOLS, solid,
  bulletHoles,
}: BattleEventSinks) {
  const DAMAGE_DIR = new Vector3()
  const DAMAGE_VIEW = new Quaternion()
  /** 掃描時才呼叫，`DAMAGE_VIEW` 已經是這一步的；只建一次，熱路徑不配置 */
  const markNearMiss = (x: number, y: number, z: number): void => {
    DAMAGE_DIR.set(x, y, z).applyQuaternion(DAMAGE_VIEW)
    pushDamageMark(nearMarks, DAMAGE_DIR.x, DAMAGE_DIR.y, DAMAGE_DIR.z)
  }
  /** 打進河床的子彈：土柱推到這裡、同一個子步交給水柱、同一個子步排空 */
  const riverSplashes = createImpacts()
  /** 命中噴屑的種子：每一筆受擊加一 */
  let chipSeed = 0

  /** 子彈打中飛機噴屑。要在擊中與受擊事件排空之前 */
  function emitHitChips(world: EventWorld): void {
    const dmg = world.damageEvents
    const hits = world.hitEvents
    const c = camera.position
    for (let i = 0; i < dmg.count; i++) {
      const seed = chipSeed++
      const index = dmg.data[i * DAMAGE_STRIDE]!
      const victim = world.combatants[index]
      if (victim === undefined) continue
      const p = victim.aircraft.state.position
      if (p.distanceToSquared(c) > HIT_CHIP_RANGE * HIT_CHIP_RANGE) continue
      let best = -1
      let bestD = HIT_CHIP_MATCH * HIT_CHIP_MATCH
      for (let k = 0; k < hits.count; k++) {
        const o = k * IMPACT_STRIDE
        const dx = hits.data[o]! - p.x, dy = hits.data[o + 1]! - p.y, dz = hits.data[o + 2]! - p.z
        const d = dx * dx + dy * dy + dz * dz
        if (d < bestD) { bestD = d; best = o }
      }
      if (best < 0) continue
      const h = hits.data
      const v = victim.aircraft.state.velocity
      debris.chip(h[best]!, h[best + 1]!, h[best + 2]!, v.x, v.y, v.z,
        h[best + 3]!, h[best + 4]!, h[best + 5]!, debrisColorOf(index), seed)
    }
  }

  /** 子彈打中飛機留洞。要在這一個子步裡：飛機的姿態與命中點是同一刻的 */
  function markHoles(world: EventWorld): void {
    if (bulletHoles === undefined) return
    const { data, count } = world.damageEvents
    for (let i = 0; i < count; i++) {
      const o = i * DAMAGE_STRIDE
      const victim = world.combatants[data[o]!]
      if (victim === undefined) continue
      bulletHoles.hit(victim, data[o + 6]!, data[o + 7]!, data[o + 8]!, data[o + 1]!, data[o + 2]!, data[o + 3]!, data[o + 9]!)
    }
  }

  // 每次傳入當前戰局與地形，重新開戰時不會持有上一場的事件池。
  return function presentBattleEvents(
    world: EventWorld, player: Combatant, terrain: EventTerrain, elapsed: number, godView: boolean,
  ): void {
    // 【排在所有事件清除之前】見 `queueAudioCues`
    battleAudioCues.queueAudioCues(world, player, terrain, godView)
    // 【事件必須在物理子步裡排空】World 在每個
    // 物理步產生事件，而一幀可能跑好幾步。在幀尾才讀的話，最後一步以外
    // 的火花與水柱全部漏掉（M7 spec §2.2）。
    //
    // 相機位置用的是上一幀的 —— 火花的剔除半徑是 800 m，而相機一幀移動
    // 不到 4 m，差異在剔除判斷上看不出來。
    sparks.emit(
      world.hitEvents, camera.position.x, camera.position.y, camera.position.z,
    )
    splashes.emit(world.splashEvents, terrain.heightAt, elapsed)
    // 【打到地形噴土】剔除距離與河面判斷在 `dirt.emit` 裡。河面水柱的高度函數
    // 是水面（`waterAt`），不是 `heightAt` —— 後者是陸地與海面取 max，不含河
    const c = camera.position
    dirt.emit(world.terrainHitEvents, c.x, c.y, c.z, terrain.waterAt, riverSplashes)
    splashes.emit(riverSplashes, terrain.waterAt, elapsed)
    // 【打到水面的聲音】海面與河面兩條，都要在下面排空之前交出去
    battleAudioCues.noteWaterHits(world.splashEvents)
    battleAudioCues.noteWaterHits(riverSplashes)
    emitHitChips(world)
    markHoles(world)
    clearImpacts(world.hitEvents)
    clearImpacts(world.terrainHitEvents)
    clearImpacts(riverSplashes)
    clearImpacts(world.splashEvents)
    // 【只取玩家自己的】World 不知道誰是玩家，所以它對每一架都推
    // （受擊方向指示器 spec §3.1）。過濾在這裡做。
    //
    // 【相機用的是上一幀的姿態】`rig.update` 排在物理迴圈之後 —— 硬轉
    // 90°/s、一幀 16 ms 下的誤差是 1.4°，對一個 70° 寬的光團看不出來。
    // 為了少一幀而多開一個暫存緩衝，複雜度換不到任何看得見的東西（spec §6.1）。
    const dmg = world.damageEvents
    if (dmg.count > 0) {
      DAMAGE_VIEW.copy(camera.quaternion).invert()
      for (let i = 0; i < dmg.count; i++) {
        const o = i * DAMAGE_STRIDE
        if (dmg.data[o]! !== player.index) continue
        DAMAGE_DIR.set(dmg.data[o + 1]!, dmg.data[o + 2]!, dmg.data[o + 3]!)
          .applyQuaternion(DAMAGE_VIEW)
        pushDamageMark(damageMarks, DAMAGE_DIR.x, DAMAGE_DIR.y, DAMAGE_DIR.z)
      }
    }
    clearDamage(dmg)
    if (player.alive) {
      const { prevPosition, state } = player.aircraft
      DAMAGE_VIEW.copy(camera.quaternion).invert()
      eachNearMiss(world.projectiles, player.team === 'blue' ? 0 : 1, prevPosition, state.position,
        player.hitRadius + NEAR_MISS_MARGIN, markNearMiss)
    }
    // 【空爆的破片也亮紅邊】它的傷害由 `World.applyBursts` 直接扣，不走上面那條事件
    // （那一條音效也在讀，推進去會多一聲子彈受擊、別人被高砲打中還會播命中確認）。
    // 判準與扣血同一支 `burstDamageTo`；方向是玩家指向爆點 —— 破片從那團黑雲來
    const bursts = world.burstEvents
    if (bursts.count > 0 && player.alive) {
      const me = player.aircraft.state.position
      const team = player.team === 'blue' ? 0 : 1
      for (let k = 0; k < bursts.count; k++) {
        if (burstDamageTo(bursts, k, team, me.x, me.y, me.z) <= 0) continue
        DAMAGE_DIR.set(bursts.x[k]! - me.x, bursts.y[k]! - me.y, bursts.z[k]! - me.z)
        const len = DAMAGE_DIR.length()
        // 炸在機身上：沒有方向可言，整圈亮（視角座標的正後方）
        if (len < 1e-3) {
          pushDamageMark(damageMarks, 0, 0, 1)
          continue
        }
        DAMAGE_VIEW.copy(camera.quaternion).invert()
        DAMAGE_DIR.divideScalar(len).applyQuaternion(DAMAGE_VIEW)
        pushDamageMark(damageMarks, DAMAGE_DIR.x, DAMAGE_DIR.y, DAMAGE_DIR.z)
      }
    }
    // 【火球與零件走事件】它們是世界錨定的一次性效果，用事件裡的子步位置
    // ——與火花同一個理由（M7 spec §2.2）。**玩家自己被擊墜時也要有**，
    // 而那正是「每幀比對 alive」做不到的事（M8 spec §2.1）
    blastPresentation.emitKillBlasts(world.killEvents, world.time, terrain)
    blastPresentation.emitGroundKills(world.groundKillEvents, world.time, world.groundTargets)
    blastPresentation.emitBalloonPops(world.balloonKillEvents, world.time)
    debris.emit(world.killEvents, debrisColorOf)
    clearKills(world.killEvents)
    // 【炸彈的落點也走事件】`World` 只判水陸並推一筆，配方由這裡選
    blastPresentation.emitBombBlasts(world.bombEvents, world.time, terrain, elapsed)
    // 【起火要排在排空之前】兩份事件都在這個物理子步裡就被清掉了；等到
    // 幀率區段才讀的話它們已經是空的，火點永遠是 0 而且不報錯
    lightShipFires(shipFires, world.bombEvents, world.ships)
    // 【落在陸地的炸彈也留火】水上的、打中船的、打中建築的各有各的去處
    lightGroundFires(groundFires, world.bombEvents)
    clearImpacts(world.bombEvents)
    // 【魚雷的兩條管道】引爆走水冠、入水與航跡走水花。兩者都在物理子步裡
    // 消費 —— 一枚魚雷跑 91 秒會推出 250 筆航跡，累到幀尾會滿
    blastPresentation.emitTorpedoBlasts(world.torpedoEvents, world.time, terrain, elapsed)
    lightShipFires(shipFires, world.torpedoEvents, world.ships)
    clearImpacts(world.torpedoEvents)
    emitSpray(spray, world.torpedoWakeEvents, WAKE_SPRAY_COUNT)
    clearImpacts(world.torpedoWakeEvents)
    // 【黑雲與火花同一個約定】`World` 只推事件，排空是呼叫端的責任。
    // 傷害那一半 `World` 自己在物理步裡就吃掉了（見 `stepBursts`）。
    const flatBursts = solid === undefined ? world.burstEvents : solid.flak(world.burstEvents)
    emitFlakBursts(flakBursts, flatBursts)
    // 爆點的閃光與小火球走爆炸那一組池；黑雲留在上面那個池
    emitFlakBlasts(BLAST_POOLS, flatBursts)
    blastPresentation.shakeFlakBursts(world.burstEvents)
    clearBursts(world.burstEvents)
  }
}
