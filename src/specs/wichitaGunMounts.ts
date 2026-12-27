import { Vector3 } from 'three'
import { createModelGunMount, type ShipGunMount } from './shipGunMounts'

const model = createModelGunMount.bind(null, 'WICHITA_mount_')

/**
 * 5 吋砲：四座有砲塔、四座開放式。兩舷六座朝外停放；中線兩座的停放朝向由
 * `centre` 給。停放姿態與射界決定多久能開火，所以各組的反應時間與總射界不隨砲位改變。
 */
function fiveInch(id: string, pivot: Vector3, sector: readonly [number, number], enclosed: boolean, centre?: number): ShipGunMount {
  return {
    id, tier: 'flak', pivot, modelNode: 'WICHITA_5in_' + id.slice(5),
    elevationPivot: new Vector3(0, 0, enclosed ? -1.55 : 0),
    muzzles: [new Vector3(0, 0, enclosed ? -3.85 : -4.75)],
    restYaw: centre ?? Math.atan2(2.45, 2.05) * Math.sign(-pivot.x),
    restPitch: centre === undefined ? Math.atan2(0.7, Math.hypot(2.45, 2.05)) : 0,
    yawSectors: [[sector[0] * Math.PI / 180, sector[1] * Math.PI / 180]],
  }
}

/**
 * Wichita GLB measurements in ship coordinates. Twenty-six AA mounts share eight batteries.
 * Firing sectors clear the bridge, funnels and turrets. Each battery covers the same union of
 * bearings as before, and cadence belongs to the battery, so extra mounts add no firepower.
 * The centreline 5-inch mounts belong to one side each: forward to port, aft to starboard.
 * 40 mm: mounts 1 and 3 are quadruple, 2 and 4 twin; the outer barrels are the muzzles.
 * The three 8-inch main turrets remain static; they have no existing weapon simulation.
 */
export const WICHITA_GUN_MOUNTS: Readonly<Record<string, ShipGunMount>> = {
  flak_p1: fiveInch('flak_p1', new Vector3(0, 12.54, -28.2), [26, 140], true, 0),
  flak_s1: fiveInch('flak_s1', new Vector3(0, 10.17, 40.4), [-115, -40], true, Math.PI),
  flak_p2: fiveInch('flak_p2', new Vector3(-7, 10.01, -17.7), [10, 145], true),
  flak_s2: fiveInch('flak_s2', new Vector3(7, 10.01, -17.7), [-145, -10], true),
  flak_p3: fiveInch('flak_p3', new Vector3(-7.9, 7.35, 12.5), [10, 170], false),
  flak_s3: fiveInch('flak_s3', new Vector3(7.9, 7.35, 12.5), [-170, -10], false),
  flak_p4: fiveInch('flak_p4', new Vector3(-7.9, 7.35, 24.2), [10, 175], false),
  flak_s4: fiveInch('flak_s4', new Vector3(7.9, 7.35, 24.2), [-175, -10], false),
  autocannon_p1: model('autocannon_p1', 'autocannon', new Vector3(-6.4, 11.75, -12.2), new Vector3(-6.4, 11.75, -12.5), new Vector3(-6.4, 12.1624, -14.8), 0.62, [[10, 170]]),
  autocannon_s1: model('autocannon_s1', 'autocannon', new Vector3(6.4, 11.75, -12.2), new Vector3(6.4, 11.75, -12.5), new Vector3(6.4, 12.1624, -14.8), 0.62, [[-170, -10]]),
  autocannon_p2: model('autocannon_p2', 'autocannon', new Vector3(-6.15, 7.28, -31.2), new Vector3(-6.15, 7.28, -31.5), new Vector3(-6.15, 7.6924, -33.8), 0.3, [[10, 125]]),
  autocannon_s2: model('autocannon_s2', 'autocannon', new Vector3(6.15, 7.28, -31.2), new Vector3(6.15, 7.28, -31.5), new Vector3(6.15, 7.6924, -33.8), 0.3, [[-125, -10]]),
  autocannon_p3: model('autocannon_p3', 'autocannon', new Vector3(-4.85, 9.36, 31.2), new Vector3(-4.85, 9.36, 30.9), new Vector3(-4.85, 9.7724, 28.6), 0.62, [[20, 170]]),
  autocannon_s3: model('autocannon_s3', 'autocannon', new Vector3(4.85, 9.36, 31.2), new Vector3(4.85, 9.36, 30.9), new Vector3(4.85, 9.7724, 28.6), 0.62, [[-170, -20]]),
  autocannon_p4: model('autocannon_p4', 'autocannon', new Vector3(-5.5, 7.66, 87), new Vector3(-5.5, 7.66, 86.7), new Vector3(-5.5, 8.0724, 84.4), 0.3, [[20, 170]]),
  autocannon_s4: model('autocannon_s4', 'autocannon', new Vector3(5.5, 7.66, 87), new Vector3(5.5, 7.66, 86.7), new Vector3(5.5, 8.0724, 84.4), 0.3, [[-170, -20]]),
  mg_p1: model('mg_p1', 'mg', new Vector3(-1.5, 8.22, -85.2), new Vector3(-1.6, 8.22, -85.25), new Vector3(-3.05, 8.67, -85.6), 0, [[10, 170]]),
  mg_s1: model('mg_s1', 'mg', new Vector3(1.5, 8.22, -85.2), new Vector3(1.6, 8.22, -85.25), new Vector3(3.05, 8.67, -85.6), 0, [[-170, -10]]),
  mg_p2: model('mg_p2', 'mg', new Vector3(-4.75, 8.79, -3.6), new Vector3(-4.85, 8.79, -3.65), new Vector3(-6.35, 9.24, -4), 0, [[10, 170]]),
  mg_s2: model('mg_s2', 'mg', new Vector3(4.75, 8.79, -3.6), new Vector3(4.85, 8.79, -3.65), new Vector3(6.35, 9.24, -4), 0, [[-170, -10]]),
  mg_p3: model('mg_p3', 'mg', new Vector3(-4.75, 8.71, -1.25), new Vector3(-4.85, 8.71, -1.3), new Vector3(-6.35, 9.16, -1.65), 0, [[10, 170]]),
  mg_s3: model('mg_s3', 'mg', new Vector3(4.75, 8.71, -1.25), new Vector3(4.85, 8.71, -1.3), new Vector3(6.35, 9.16, -1.65), 0, [[-170, -10]]),
  mg_p4: model('mg_p4', 'mg', new Vector3(-4.75, 8.71, 1.1), new Vector3(-4.85, 8.71, 1.05), new Vector3(-6.35, 9.16, 0.7), 0, [[10, 170]]),
  mg_s4: model('mg_s4', 'mg', new Vector3(4.75, 8.71, 1.1), new Vector3(4.85, 8.71, 1.05), new Vector3(6.35, 9.16, 0.7), 0, [[-170, -10]]),
  mg_p5: model('mg_p5', 'mg', new Vector3(-4.75, 8.66, 4), new Vector3(-4.85, 8.66, 3.95), new Vector3(-6.35, 9.11, 3.6), 0, [[10, 170]]),
  mg_s5: model('mg_s5', 'mg', new Vector3(4.75, 8.66, 4), new Vector3(4.85, 8.66, 3.95), new Vector3(6.35, 9.11, 3.6), 0, [[-170, -10]]),
}

export const WICHITA_GUN_GROUPS: Readonly<Record<string, readonly ShipGunMount[]>> = {
  flak_p: [1, 2, 3, 4].map(n => WICHITA_GUN_MOUNTS[`flak_p${n}`]!),
  flak_s: [1, 2, 3, 4].map(n => WICHITA_GUN_MOUNTS[`flak_s${n}`]!),
  autocannon_p: [1, 2, 3, 4].map(n => WICHITA_GUN_MOUNTS[`autocannon_p${n}`]!),
  autocannon_s: [1, 2, 3, 4].map(n => WICHITA_GUN_MOUNTS[`autocannon_s${n}`]!),
  mg_pf: [WICHITA_GUN_MOUNTS.mg_p1!],
  mg_pa: [2, 3, 4, 5].map(n => WICHITA_GUN_MOUNTS[`mg_p${n}`]!),
  mg_sf: [WICHITA_GUN_MOUNTS.mg_s1!],
  mg_sa: [2, 3, 4, 5].map(n => WICHITA_GUN_MOUNTS[`mg_s${n}`]!),
}
