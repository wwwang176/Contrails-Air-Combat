import { describe, expect, it } from 'vitest'
import { Object3D, PerspectiveCamera, Scene } from 'three'
import { renderHangarFrame } from '../../src/app/hangarFrame'

describe('機庫的一幀', () => {
  it('畫之前先登記動態模糊的來源、再推進整個場景：鏡頭跟著的那一架漏掉的話整架糊掉', () => {
    const plane = new Object3D(), movers: Object3D[] = [], own: Object3D[] = []
    const order: string[] = []
    let seen = { movers: 0, own: 0 }
    renderHangarFrame(
      1 / 60, 0,
      {
        update: () => { order.push('update') },
        fillMotion: (m, o) => { order.push('fill'); m.push(plane); o.push(plane) },
      },
      { camera: new PerspectiveCamera(), scene: new Scene(), draw: () => { order.push('draw'); seen = { movers: movers.length, own: own.length } } },
      { update: () => {} },
      movers, own, () => { order.push('scene') },
    )
    expect(order).toEqual(['update', 'fill', 'scene', 'draw'])
    expect(seen).toEqual({ movers: 1, own: 1 })
  })
})
