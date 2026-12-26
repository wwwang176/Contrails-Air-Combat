import type { MeshStandardMaterial } from 'three'
import { installGroundSkin } from './groundSkin'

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
  return material
}
