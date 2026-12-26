import type { BufferGeometry, MeshStandardMaterial } from 'three'
import { SKIN_LAYOUT_KEY } from './geometry/ground/skin'
import { applyGroundDust, groundGrimeTexture } from './groundGrime'
import { installGroundSkin } from './groundSkin'

/**
 * 車輛與地面砲（GLB 那幾台）的兩種表面：登記了 `skin` 的走 `groundSkin.ts`，其餘蓋髒污圖集。
 * 任務目標與佈景裡停著的車共用，同一台車在兩邊才會長得一樣。
 */
export interface GroundVehicleMaterials {
  /** 這份幾何用哪一種 */
  of(geometry: BufferGeometry): MeshStandardMaterial
  dispose(): void
}

/** @param base 頂點色的底材質，照它複製；仍歸呼叫端釋放 */
export function createGroundVehicleMaterials(base: MeshStandardMaterial): GroundVehicleMaterials {
  const grimed = base.clone()
  const grime = groundGrimeTexture()
  if (grime !== null) {
    grimed.map = grime
    applyGroundDust(grimed)
  }
  const skinned = base.clone()
  installGroundSkin(skinned)
  return {
    of: (geometry) => geometry.userData[SKIN_LAYOUT_KEY] === undefined ? grimed : skinned,
    // 髒污圖集是共用的（`groundGrimeTexture`），只釋放材質
    dispose() {
      grimed.dispose()
      skinned.dispose()
    },
  }
}
