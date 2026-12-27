import type { Material, MeshStandardMaterial } from 'three'
import type { GroundProgram } from './geometry/ground/skin'
import { installGroundSkin } from './groundSkin'

/** 車輛的材質 → 取它某一支著色器程式的那一份 */
const PROGRAMS = new WeakMap<Material, (program: GroundProgram) => MeshStandardMaterial>()

/** 合批時照程式拆池子用；不是車輛表面的材質回 `undefined`。拿到的材質跟著原本那一份一起釋放 */
export function vehiclePrograms(material: Material): ((program: GroundProgram) => MeshStandardMaterial) | undefined {
  return PROGRAMS.get(material)
}

/**
 * 車輛與地面砲（GLB 那幾台）的材質，表面在 `groundSkin.ts`。任務目標與佈景裡停著的車共用同一種，
 * 同一台車在兩邊才會長得一樣。由呼叫端釋放。
 *
 * @param base 頂點色的底材質，照它複製；仍歸呼叫端釋放
 * @param lit 探照燈的鏡面發亮
 */
export function createGroundVehicleMaterial(base: MeshStandardMaterial, lit = false): MeshStandardMaterial {
  const material = base.clone()
  installGroundSkin(material, lit)
  const split = new Map<GroundProgram, MeshStandardMaterial>()
  PROGRAMS.set(material, (program) => {
    let m = split.get(program)
    if (m === undefined) {
      split.set(program, m = base.clone())
      installGroundSkin(m, lit, program)
    }
    return m
  })
  material.addEventListener('dispose', () => {
    for (const m of split.values()) m.dispose()
    split.clear()
  })
  return material
}
