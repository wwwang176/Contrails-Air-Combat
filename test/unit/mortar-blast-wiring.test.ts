import { describe, expect, it } from 'vitest'

/** 【用 import.meta.glob 而不是 fs】`main.ts` 抓 DOM，載進 vitest 會直接爆；讀原始碼 */
const SOURCES = import.meta.glob(['../../src/render/blastPresentation.ts', '../../src/main.ts', '../../src/render/battleScenery.ts', '../../src/audio/battleAudioCues.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
// 【換行統一成 LF】工作區在 Windows 上是 CRLF
const MAIN = SOURCES['../../src/main.ts']!.replace(/\r\n/g, '\n')
const PRESENTATION = SOURCES['../../src/render/blastPresentation.ts']!.replace(/\r\n/g, '\n').replace(/^  /gm, '')
const CUES = SOURCES['../../src/audio/battleAudioCues.ts']!
const SCENERY = SOURCES['../../src/render/battleScenery.ts']!

describe('迫擊砲彈落地的爆炸', () => {
  /** 配方在 `render/mortarBlast.ts`（炸彈那一份縮小）；`main.ts` 只負責把它接到地面戰的落地回呼 */
  it('用 mortarBlast 的配方，接到地面戰的落地回呼', () => {
    expect(PRESENTATION).toContain("import { MORTAR_BLAST } from './mortarBlast'")
    expect(MAIN).toContain("import { MORTAR_BLAST_SCALE } from './render/mortarBlast'")
    expect(MAIN).toContain('burn: burnLong, impact: onGroundImpact, fired: noteGroundShot')
    expect(MAIN).toContain('battleScenery.rebuild(world, pendingMission?.battle.theater, battle.cfg.groundLivery, pendingMission?.battle.ambientFog)')
    expect(SCENERY).toMatch(/createGroundBattle\(theater, assets\.burn, assets\.smokeTexture,\s*assets\.impact, assets\.fired, assets\.landed, cannon, assets\.bulletLanded, assets\.shelled\)/)
    const at = PRESENTATION.indexOf('const emitMortarBlast')
    expect(at).toBeGreaterThan(0)
    const body = PRESENTATION.slice(at, PRESENTATION.indexOf('\n}\n', at))
    expect(body).toContain('emitBlast(BLAST_POOLS, MORTAR_BLAST,')
  })

  /**
   * 【砲彈打偏落地是土柱】戰車與反坦克砲打偏的那一發，與戰鬥機機槍打到地面同一套（`dirt.emit`：
   * 剔除距離、雪地顏色、河面水柱）。漏接的話落地只剩一小團灰塵，不報錯
   */
  it('砲彈打偏落地接到機槍打地面的那一套土柱', () => {
    expect(MAIN).toContain('landed: onShellLanded')
    const at = MAIN.indexOf('const onShellLanded')
    expect(at).toBeGreaterThan(0)
    const body = MAIN.slice(at, MAIN.indexOf('\n}\n', at))
    expect(body).toContain('dirt.emit(shellLanding, c.x, c.y, c.z, terrain.waterAt, shellRiverSplash, SHELL_DIRT_SCALE)')
    expect(body).toContain('splashes.emit(shellRiverSplash, terrain.waterAt, elapsed)')
    expect(body).toContain("addCannonShake(cameraShake, 'impact', x, y, z, ctx.camera.position)")
  })

  /**
   * 【聲音走一般爆炸的事件】與飛機、炸彈同一條（`CUE.Explosion`），當量與畫面同一個常數 ——
   * 畫面縮小、聲音沒跟著縮的話，一發砲彈聽起來像一顆炸彈。
   */
  it('小爆炸另外送一筆一般爆炸聲，當量與畫面同一個常數', () => {
    const at = MAIN.indexOf('const onGroundImpact')
    expect(at).toBeGreaterThan(0)
    const body = MAIN.slice(at, MAIN.indexOf('\n}\n', at))
    expect(body).toContain('emitMortarBlast(x, y, z)')
    expect(body).toContain('battleAudioCues.queueExplosion(x, y, z, MORTAR_BLAST_SCALE)')
    expect(CUES).toContain('pushCue(cues, CUE.Explosion, x, y, z, scale)')
  })

  /** 落點附帶微震，但不增加閃光與地面火。 */
  it('輕震鏡頭、不打燈、不點地面火', () => {
    const at = PRESENTATION.indexOf('const emitMortarBlast')
    expect(at).toBeGreaterThan(0)
    const body = PRESENTATION.slice(at, PRESENTATION.indexOf('\n}\n', at))
    expect(body).toContain("addCannonShake(cameraShake, 'impact', x, y, z, cameraPosition)")
    for (const word of ['blastLights', 'lightGroundFire']) expect(body, word).not.toContain(word)
  })
})
