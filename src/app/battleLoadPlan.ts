import type { MessageKey } from '../i18n'
import type { TerrainKind } from '../render/terrain'

/** 進關卡的步驟，照先後 */
export const BATTLE_LOAD_STEPS = [
  'loading.clear', 'loading.scenery', 'loading.terrain', 'loading.forces', 'loading.cockpit',
  'loading.fields', 'loading.vegetation', 'loading.audio', 'loading.shaders', 'loading.view',
] as const satisfies readonly MessageKey[]

export type BattleLoadStep = typeof BATTLE_LOAD_STEPS[number]

/** 跟地圖無關的步驟要花的時間，ms。只有彼此的比例有意義 */
const COMMON = { clear: 35, forces: 60, cockpit: 300, audio: 30 } as const

/**
 * 跟地圖有關的步驟要花的時間，ms：佈景、鋪地形、鋪地面、植被、著色器、第一次畫。
 * 地圖之間差很多（洛伊納鋪地形佔四成，海上不到一成），共用一組的話條會停住再衝。
 */
const COST: Record<TerrainKind, readonly [number, number, number, number, number, number]> = {
  sea: [35, 70, 60, 20, 90, 160],
  archipelago: [35, 230, 50, 240, 110, 190],
  leyte: [35, 390, 65, 195, 180, 225],
  farmland: [35, 360, 200, 170, 80, 230],
  autumnFarmland: [35, 360, 420, 165, 280, 270],
  leuna: [230, 1680, 420, 140, 385, 405],
  poltava: [60, 285, 420, 155, 780, 970],
  asch: [35, 450, 450, 155, 345, 455],
  rzhev: [40, 490, 350, 50, 385, 395],
}

/** 一步在整條上從哪裡到哪裡（0…1），與表上的時間，ms */
export interface BattleLoadSpan { readonly from: number; readonly to: number; readonly ms: number }

export function battleLoadPlan(kind: TerrainKind): Record<BattleLoadStep, BattleLoadSpan> {
  const [scenery, terrain, fields, vegetation, shaders, view] = COST[kind]
  const cost: Record<BattleLoadStep, number> = {
    'loading.clear': COMMON.clear, 'loading.scenery': scenery, 'loading.terrain': terrain,
    'loading.forces': COMMON.forces, 'loading.cockpit': COMMON.cockpit, 'loading.fields': fields,
    'loading.vegetation': vegetation, 'loading.audio': COMMON.audio, 'loading.shaders': shaders, 'loading.view': view,
  }
  let total = 0
  for (const s of BATTLE_LOAD_STEPS) total += cost[s]
  const out = {} as Record<BattleLoadStep, BattleLoadSpan>
  let at = 0
  for (const s of BATTLE_LOAD_STEPS) {
    const from = at / total
    at += cost[s]
    out[s] = { from, to: at / total, ms: cost[s] }
  }
  return out
}
