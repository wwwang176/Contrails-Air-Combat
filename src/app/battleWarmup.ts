import type { BattleConfig } from '../battle/battleConfig'
import type { Object3D, Quaternion, Vector3, WebGLRenderer } from 'three'
import { liveryTexturesFor } from '../render/geometry/buildAircraft'
import { drawEachOnce } from '../render/drawEachOnce'
import type { SceneContext } from '../render/scene'

/**
 * 在載入畫面後完成 GPU 的首次工作，避免第一幀與增援出現時才編譯或上傳。
 * 呼叫端須先建好戰場並排乾地形的增量重建；本函式只在進場時執行。
 *
 * 【畫面效果開著時場景對著半浮點畫面編譯】渲染目標是程式參數的一部分，對著畫布編好的
 * 程式在第一幀會整批重編。輸出趟畫在畫布上，所以對著畫布編。
 */
export async function warmBattleGraphics(
  ctx: Pick<SceneContext, 'renderer' | 'scene' | 'camera' | 'draw' | 'hdr'>,
  cfg: Pick<BattleConfig, 'beats' | 'liveries'>,
  spawn: Vector3,
  orientation: Quaternion,
  cameraSmoke: { compile(renderer: WebGLRenderer): Promise<unknown> },
  /** 編完、第一次繪製之前等它一次（載入進度用） */
  beforeDraw?: () => Promise<void>,
  /** 每一種東西各畫一次的進度，0…1 */
  onDrawn?: (fraction: number) => void,
  /** 最後畫一次座艙。會動到鏡頭，下一幀的鏡頭會重擺 */
  drawCockpit?: () => void,
): Promise<void> {
  ctx.renderer.setRenderTarget(ctx.hdr?.target ?? null)
  await ctx.renderer.compileAsync(ctx.scene, ctx.camera)
  // 鏡頭內的煙平時看不見，第一次穿煙時才編的話那一幀會卡
  await cameraSmoke.compile(ctx.renderer)
  ctx.renderer.setRenderTarget(null)
  if (ctx.hdr !== null) await ctx.renderer.compileAsync(ctx.hdr.outputScene, ctx.hdr.outputCamera)
  // 場上已有的機種由繪製帶上 GPU；增援尚未在場，需預傳其貼圖與 mipmap。
  const reinforcements: string[] = []
  for (const beat of cfg.beats ?? []) {
    if (beat.kind === 'reinforce') for (const s of beat.flight.members) reinforcements.push(s.id)
  }
  for (const t of await liveryTexturesFor(reinforcements, cfg.liveries)) ctx.renderer.initTexture(t)
  await beforeDraw?.()
  // ANGLE 仍可能把部分編譯留到第一次繪製；鏡頭後方與視野外的模型也要暖機。
  ctx.camera.position.copy(spawn)
  ctx.camera.quaternion.copy(orientation)
  ctx.camera.updateMatrixWorld(true)
  const culled: Object3D[] = []
  ctx.scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false } })
  ctx.draw(ctx.scene, ctx.camera)
  for (const o of culled) o.frustumCulled = true
  // 上面那一張只有鏡頭前面的東西畫得出像素；其餘的（背後的船、遠近換級、還沒出現的特效）逐種補
  await drawEachOnce(ctx.renderer, ctx.scene, ctx.hdr?.target ?? null, onDrawn)
  drawCockpit?.()
  // 讀回像素才會等待 GPU 完成，否則第一幀仍會等在繪製佇列後面。`draw` 最後畫的是畫布
  const gl = ctx.renderer.getContext()
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
}
