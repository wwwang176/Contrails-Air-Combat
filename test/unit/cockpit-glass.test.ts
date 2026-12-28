import { readFileSync, writeFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { ALL_SPECS } from '../../src/battle/skirmish'
import { glassGeometry } from '../../src/render/cockpit/glassGeometry'
import { outerParts } from '../../src/render/cockpit/pit'
import { COCKPITS } from '../../src/render/cockpit/planes'
import { buildAircraft } from '../../src/render/geometry/buildAircraft'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import { loadGlbTemplatesForNode } from '../fixtures/glb'

/**
 * 座艙玻璃的存檔對得上現在的模型。對不上時遊戲不會壞，但載入那一台會多卡好幾秒。
 * 外觀模型、內裝、眼睛或 `glassGeometry.ts` 的常數改了，用 `BAKE_GLASS=1` 跑這一支重新存檔。
 */
describe('座艙玻璃的存檔', () => {
  beforeAll(async () => { await loadGlbTemplatesForNode() })

  for (const [id, cfg] of Object.entries(COCKPITS)) {
    it(id, async () => {
      const file = `public/cockpit/${id}_glass.bin`
      const own = buildAircraft(ALL_SPECS.find((s) => s.id === id)!)
      const glb = readFileSync(`public/models/${id}_cockpit.glb`)
      const { scene } = await createGltfLoader().parseAsync(new Uint8Array(glb).buffer, '')
      scene.updateMatrixWorld(true)
      own.group.updateMatrixWorld(true)
      const bake = process.env['BAKE_GLASS'] === '1'
      const saved = bake ? null : new Uint8Array(readFileSync(file))
      const parts = outerParts(own.group, scene, cfg, (g) => g)
      const made = glassGeometry({ ...parts, saved }, own.group, new Vector3(...cfg.eye))
      if (bake) writeFileSync(file, made.baked)
      else expect(made.fromSaved).toBe(true)
      expect(made.geometry.index!.count).toBeGreaterThan(0)
    }, 60_000)
  }
})
