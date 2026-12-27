import { Vector3 } from 'three'
import type { ShipGunMount } from './shipGunMounts'

/** Eight physical mounts share five existing batteries; hull tubs stay fixed. */
export const LST_GUN_MOUNTS: Readonly<Record<string, ShipGunMount>> = {
  autocannon_c1: { id: 'autocannon_c1', tier: 'autocannon', modelNode: 'LST_mount_autocannon_c1',
    pivot: new Vector3(0, 10.65, -46.8), elevationPivot: new Vector3(0, 0, 0.000001), muzzles: [new Vector3(-0.25, 0, -2.59999817), new Vector3(0.25, 0, -2.59999817)],
    restYaw: 0, restPitch: 0.3490659543473927, yawSectors: [[-1.9198621771937625, 1.9198621771937625]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  autocannon_c2: { id: 'autocannon_c2', tier: 'autocannon', modelNode: 'LST_mount_autocannon_c2',
    pivot: new Vector3(0, 9.65, 47.3), elevationPivot: new Vector3(0, 0, 0.000001), muzzles: [new Vector3(-0.25, 0, -2.59999851), new Vector3(0.25, 0, -2.59999851)],
    restYaw: -3.141592653589793, restPitch: 0.3490663157678253, yawSectors: [[1.7453292519943295, 3.141592653589793], [-3.141592653589793, -1.7453292519943295]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  autocannon_p1: { id: 'autocannon_p1', tier: 'autocannon', modelNode: 'LST_mount_autocannon_p1',
    pivot: new Vector3(-4.8, 9.85, -38.8), elevationPivot: new Vector3(-4.3e-7, 0, -2.5e-7), muzzles: [new Vector3(-0.25, 0, -2.60000133), new Vector3(0.25, 0, -2.60000133)],
    restYaw: 0.5235987753070718, restPitch: 0.3490659209667778, yawSectors: [[0.17453292519943295, 2.9670597283903604]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  autocannon_s1: { id: 'autocannon_s1', tier: 'autocannon', modelNode: 'LST_mount_autocannon_s1',
    pivot: new Vector3(5.4, 9.85, -36.4), elevationPivot: new Vector3(-7e-8, 0, -0.00000112), muzzles: [new Vector3(-0.25, 0, -2.60000191), new Vector3(0.25, 0, -2.60000191)],
    restYaw: -0.5235983934260544, restPitch: 0.34906583993099194, yawSectors: [[-2.9670597283903604, -0.17453292519943295]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  mg_p1: { id: 'mg_p1', tier: 'mg', modelNode: 'LST_mount_mg_p1',
    pivot: new Vector3(-3, 9.4, -43.4), elevationPivot: new Vector3(9e-8, 0.000001, 0.34640907), muzzles: [new Vector3(0, 0, -1.99999881)],
    restYaw: 0.34906597546867496, restPitch: 0.5235991184254765, yawSectors: [[0, 2.0943951023931953]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  mg_s1: { id: 'mg_s1', tier: 'mg', modelNode: 'LST_mount_mg_s1',
    pivot: new Vector3(3, 9.4, -43.4), elevationPivot: new Vector3(-9e-8, 0.000001, 0.34640907), muzzles: [new Vector3(0, 0, -1.99999881)],
    restYaw: -0.34906597546867496, restPitch: 0.5235991184254765, yawSectors: [[-2.0943951023931953, 0]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  mg_p2: { id: 'mg_p2', tier: 'mg', modelNode: 'LST_mount_mg_p2',
    pivot: new Vector3(-5.8, 7.6, -26.5), elevationPivot: new Vector3(6.9e-7, 0, 0.34640962), muzzles: [new Vector3(0, 0, -1.99999989)],
    restYaw: 1.0471982530891017, restPitch: 0.5235993840839822, yawSectors: [[0.17453292519943295, 2.792526803190927]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
  mg_s2: { id: 'mg_s2', tier: 'mg', modelNode: 'LST_mount_mg_s2',
    pivot: new Vector3(5.8, 7.6, -26.5), elevationPivot: new Vector3(-6.9e-7, 0, 0.34640962), muzzles: [new Vector3(0, 0, -1.99999989)],
    restYaw: -1.0471982530891017, restPitch: 0.5235993840839822, yawSectors: [[-2.792526803190927, -0.17453292519943295]], pitchRange: [0.2617993877991494, 1.4835298641951802] },
}

export const LST_GUN_GROUPS: Readonly<Record<string, readonly ShipGunMount[]>> = {
  autocannon_c: ['autocannon_c1', 'autocannon_c2', 'autocannon_p1', 'autocannon_s1'].map(id => LST_GUN_MOUNTS[id]!),
  mg_pa: ['mg_p2'].map(id => LST_GUN_MOUNTS[id]!),
  mg_pf: ['mg_p1'].map(id => LST_GUN_MOUNTS[id]!),
  mg_sa: ['mg_s2'].map(id => LST_GUN_MOUNTS[id]!),
  mg_sf: ['mg_s1'].map(id => LST_GUN_MOUNTS[id]!),
}
