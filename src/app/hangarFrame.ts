import type { Object3D } from 'three'
import type { Showcase } from './showcase'
import type { SceneContext } from '../render/scene'
import type { Terrain } from '../render/terrain'

/**
 * 渲染一幀機庫畫面；只有機庫用到的接線集中在這裡。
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
): void {
  showcase.update(frameSeconds, ctx.camera)
  terrain.update(elapsed, ctx.camera.position.x, ctx.camera.position.z)
  showcase.fillMotion(motionMovers, motionOwn)
  ctx.draw(ctx.scene, ctx.camera)
}
