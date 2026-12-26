import { Vector3 } from 'three'
import type { GunMount } from '../weapons/gunMount'
import type { GroundUnitId } from './ground'

/** Model-space pivots/tips measured from the GLBs; geometry agreement is regression tested. */
// Over the traverse axis: turret yaw cannot translate the independently aimed MG.
// The GLB roof here is y=2.61; the pintle adds 0.24 m.
export const SHERMAN_ROOF_GUN = { x: 0, y: 2.85, z: 0 } as const
export const GROUND_GUN_MOUNTS: Readonly<Partial<Record<GroundUnitId, GunMount>>> = {
  flakLight: {
    tier: 'autocannon', pivot: new Vector3(0, 0.34, 0), elevationPivot: new Vector3(0, 0.73, 0),
    muzzles: [new Vector3(-0.38, -0.13, -1.67), new Vector3(0.38, -0.13, -1.67),
      new Vector3(-0.38, 0.21, -1.67), new Vector3(0.38, 0.21, -1.67)],
  },
  usFlakTrack: {
    tier: 'autocannon', pivot: new Vector3(0, 1.3, 1.88), elevationPivot: new Vector3(0, 0.78, 0),
    muzzles: [new Vector3(-0.6, -0.12, -1.32), new Vector3(0.6, -0.12, -1.32),
      new Vector3(-0.47, 0.11, -1.32), new Vector3(0.47, 0.11, -1.32)],
  },
  usTank: {
    tier: 'mg', pivot: new Vector3(SHERMAN_ROOF_GUN.x, SHERMAN_ROOF_GUN.y, SHERMAN_ROOF_GUN.z),
    muzzles: [new Vector3(0, 0, -0.85)],
  },
}
