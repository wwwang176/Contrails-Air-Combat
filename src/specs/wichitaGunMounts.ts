import { Vector3 } from 'three'
import { createShipGunMount as mount, type ShipGunMount } from './shipGunMounts'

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
  autocannon_p1: mount('autocannon_p1', 'autocannon', new Vector3(-6.4, 11.75, -12.2), new Vector3(-6.4, 11.75, -12.5), new Vector3(-6.4, 12.1624, -14.8),
    [-7.45, 10.25, -13.45, -5.35, 12.02, -10.95], [-7.0936, 11.6663, -14.815, -5.7064, 12.2042, -12.4925], 0.62, [[10, 170]]),
  autocannon_s1: mount('autocannon_s1', 'autocannon', new Vector3(6.4, 11.75, -12.2), new Vector3(6.4, 11.75, -12.5), new Vector3(6.4, 12.1624, -14.8),
    [5.35, 10.25, -13.45, 7.45, 12.02, -10.95], [5.7064, 11.6663, -14.815, 7.0936, 12.2042, -12.4925], 0.62, [[-170, -10]]),
  autocannon_p2: mount('autocannon_p2', 'autocannon', new Vector3(-6.15, 7.28, -31.2), new Vector3(-6.15, 7.28, -31.5), new Vector3(-6.15, 7.6924, -33.8),
    [-6.95, 5.78, -32.45, -5.35, 7.55, -29.95], [-6.5236, 7.1963, -33.815, -5.7764, 7.7342, -31.4925], 0.3, [[10, 125]]),
  autocannon_s2: mount('autocannon_s2', 'autocannon', new Vector3(6.15, 7.28, -31.2), new Vector3(6.15, 7.28, -31.5), new Vector3(6.15, 7.6924, -33.8),
    [5.35, 5.78, -32.45, 6.95, 7.55, -29.95], [5.7764, 7.1963, -33.815, 6.5236, 7.7342, -31.4925], 0.3, [[-125, -10]]),
  autocannon_p3: mount('autocannon_p3', 'autocannon', new Vector3(-4.85, 9.36, 31.2), new Vector3(-4.85, 9.36, 30.9), new Vector3(-4.85, 9.7724, 28.6),
    [-5.9, 7.86, 29.95, -3.8, 9.63, 32.45], [-5.5436, 9.2763, 28.585, -4.1564, 9.8142, 30.9075], 0.62, [[20, 170]]),
  autocannon_s3: mount('autocannon_s3', 'autocannon', new Vector3(4.85, 9.36, 31.2), new Vector3(4.85, 9.36, 30.9), new Vector3(4.85, 9.7724, 28.6),
    [3.8, 7.86, 29.95, 5.9, 9.63, 32.45], [4.1564, 9.2763, 28.585, 5.5436, 9.8142, 30.9075], 0.62, [[-170, -20]]),
  autocannon_p4: mount('autocannon_p4', 'autocannon', new Vector3(-5.5, 7.66, 87), new Vector3(-5.5, 7.66, 86.7), new Vector3(-5.5, 8.0724, 84.4),
    [-6.3, 6.16, 85.75, -4.7, 7.93, 88.25], [-5.8736, 7.5763, 84.385, -5.1264, 8.1142, 86.7075], 0.3, [[20, 170]]),
  autocannon_s4: mount('autocannon_s4', 'autocannon', new Vector3(5.5, 7.66, 87), new Vector3(5.5, 7.66, 86.7), new Vector3(5.5, 8.0724, 84.4),
    [4.7, 6.16, 85.75, 6.3, 7.93, 88.25], [5.1264, 7.5763, 84.385, 5.8736, 8.1142, 86.7075], 0.3, [[-170, -20]]),
  mg_p1: mount('mg_p1', 'mg', new Vector3(-1.5, 8.22, -85.2), new Vector3(-1.6, 8.22, -85.25), new Vector3(-3.05, 8.67, -85.6),
    [-1.92, 6.8608, -85.62, -1.08, 8.35, -84.78], [-3.0682, 8.1578, -85.6525, -1.5777, 8.7011, -85.1931], 0, [[10, 170]]),
  mg_s1: mount('mg_s1', 'mg', new Vector3(1.5, 8.22, -85.2), new Vector3(1.6, 8.22, -85.25), new Vector3(3.05, 8.67, -85.6),
    [1.08, 6.8608, -85.62, 1.92, 8.35, -84.78], [1.5777, 8.1578, -85.6525, 3.0682, 8.7011, -85.1931], 0, [[-170, -10]]),
  mg_p2: mount('mg_p2', 'mg', new Vector3(-4.75, 8.79, -3.6), new Vector3(-4.85, 8.79, -3.65), new Vector3(-6.35, 9.24, -4),
    [-5.17, 7.43, -4.02, -4.33, 8.92, -3.18], [-6.3678, 8.7276, -4.0527, -4.8283, 9.2712, -3.5931], 0, [[10, 170]]),
  mg_s2: mount('mg_s2', 'mg', new Vector3(4.75, 8.79, -3.6), new Vector3(4.85, 8.79, -3.65), new Vector3(6.35, 9.24, -4),
    [4.33, 7.43, -4.02, 5.17, 8.92, -3.18], [4.8283, 8.7276, -4.0527, 6.3678, 9.2712, -3.5931], 0, [[-170, -10]]),
  mg_p3: mount('mg_p3', 'mg', new Vector3(-4.75, 8.71, -1.25), new Vector3(-4.85, 8.71, -1.3), new Vector3(-6.35, 9.16, -1.65),
    [-5.17, 7.43, -1.67, -4.33, 8.84, -0.83], [-6.3678, 8.6476, -1.7027, -4.8283, 9.1912, -1.2431], 0, [[10, 170]]),
  mg_s3: mount('mg_s3', 'mg', new Vector3(4.75, 8.71, -1.25), new Vector3(4.85, 8.71, -1.3), new Vector3(6.35, 9.16, -1.65),
    [4.33, 7.43, -1.67, 5.17, 8.84, -0.83], [4.8283, 8.6476, -1.7027, 6.3678, 9.1912, -1.2431], 0, [[-170, -10]]),
  mg_p4: mount('mg_p4', 'mg', new Vector3(-4.75, 8.71, 1.1), new Vector3(-4.85, 8.71, 1.05), new Vector3(-6.35, 9.16, 0.7),
    [-5.17, 7.43, 0.68, -4.33, 8.84, 1.52], [-6.3678, 8.6476, 0.6473, -4.8283, 9.1912, 1.1069], 0, [[10, 170]]),
  mg_s4: mount('mg_s4', 'mg', new Vector3(4.75, 8.71, 1.1), new Vector3(4.85, 8.71, 1.05), new Vector3(6.35, 9.16, 0.7),
    [4.33, 7.43, 0.68, 5.17, 8.84, 1.52], [4.8283, 8.6476, 0.6473, 6.3678, 9.1912, 1.1069], 0, [[-170, -10]]),
  mg_p5: mount('mg_p5', 'mg', new Vector3(-4.75, 8.66, 4), new Vector3(-4.85, 8.66, 3.95), new Vector3(-6.35, 9.11, 3.6),
    [-5.17, 7.43, 3.58, -4.33, 8.79, 4.42], [-6.3678, 8.5976, 3.5473, -4.8283, 9.1412, 4.0069], 0, [[10, 170]]),
  mg_s5: mount('mg_s5', 'mg', new Vector3(4.75, 8.66, 4), new Vector3(4.85, 8.66, 3.95), new Vector3(6.35, 9.11, 3.6),
    [4.33, 7.43, 3.58, 5.17, 8.79, 4.42], [4.8283, 8.5976, 3.5473, 6.3678, 9.1412, 4.0069], 0, [[-170, -10]]),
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
