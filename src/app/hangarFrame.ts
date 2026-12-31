import type { Object3D } from 'three'
import type { Showcase } from './showcase'
import type { SceneContext } from '../render/scene'
import type { Terrain } from '../render/terrain'

/**
 * 渲染一幀機庫畫面；只有機庫用到的接線集中在這裡。
 *
 * `stepScene` 推進共用的東西（特效池、航跡、立體煙、雲）。【不能省】它們上一次畫好的樣子留在場景裡，
 * 不推進的話短片最後一幀的煙與雲會凍在機庫的天上
 *
 * `motionMovers`／`motionOwn` 是 `hdr.setMotion` 給的那兩個陣列，幀迴圈開頭已經清空
 */
export function renderHangarFrame(
  frameSeconds: number,
  elapsed: number,
  showcase: Pick<Showcase, 'update' | 'fillMotion'>,
  ctx: Pick<SceneContext, 'camera' | 'draw' | 'scene'>,
  terrain: Pick<Terrain, 'update'>,
  motionMovers: Object3D[],
  motionOwn: Object3D[],
  stepScene: () => void,
): void {
  showcase.update(frameSeconds, ctx.camera)
  terrain.update(elapsed, ctx.camera.position.x, ctx.camera.position.z)
  showcase.fillMotion(motionMovers, motionOwn)
  stepScene()
  ctx.draw(ctx.scene, ctx.camera)
}
