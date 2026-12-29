import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Projectiles } from '../../src/world/Projectiles'
import { eachNearMiss } from '../../src/world/nearMiss'

const DT = 1 / 240

/** 一發子彈與一架飛機各走一秒，回傳每一次擦過的來彈方向 */
function fly(from: [number, number, number], v: [number, number, number], mine: [number, number, number], team = 1, bounced = 0): number[][] {
  const p = new Projectiles(8), out: number[][] = []
  const pos = new Vector3(), prev = new Vector3()
  p.owner[3] = 5; p.team[3] = team; p.bounced[3] = bounced
  ;[p.x[3], p.y[3], p.z[3]] = from
  ;[p.vx[3], p.vy[3], p.vz[3]] = v
  Object.defineProperty(p, 'live', { value: 1 })
  for (let k = 0; k < 240; k++) {
    prev.copy(pos)
    pos.addScaledVector(new Vector3(...mine), DT)
    p.sx[3] = p.x[3]!; p.sy[3] = p.y[3]!; p.sz[3] = p.z[3]!
    p.x[3]! += v[0] * DT; p.y[3]! += v[1] * DT; p.z[3]! += v[2] * DT
    eachNearMiss(p, 0, prev, pos, 20, (x, y, z) => out.push([x, y, z]))
  }
  return out
}

describe('子彈擦過', () => {
  it('從旁邊飛過叫一次，方向指向來的那一邊', () => {
    const [d, ...rest] = fly([200, 8, -30], [-800, 0, 0], [0, 0, -120])
    expect(rest).toHaveLength(0)
    expect(d![0]).toBeCloseTo(1, 6)
  })

  it('追尾的子彈只比自己快一點，也剛好叫一次', () => {
    const hits = fly([10, 0, 60], [0, 0, -300], [0, 0, -200])
    expect(hits).toHaveLength(1)
    expect(hits[0]![2]).toBeCloseTo(1, 6)
  })

  it('離得遠、還沒飛到、自己人的、彈開過的都不叫', () => {
    expect(fly([200, 25, 0], [-800, 0, 0], [0, 0, 0])).toHaveLength(0)
    expect(fly([2000, 0, 0], [-800, 0, 0], [0, 0, 0])).toHaveLength(0)
    expect(fly([200, 0, 0], [-800, 0, 0], [0, 0, 0], 0)).toHaveLength(0)
    expect(fly([200, 0, 0], [-800, 0, 0], [0, 0, 0], 1, 1)).toHaveLength(0)
  })
})
