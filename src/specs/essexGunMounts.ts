import { Vector3 } from 'three'
import type { ShipGunMount } from './shipGunMounts'

const DEG = Math.PI / 180

interface Arc { readonly yaw: number; readonly sector: readonly [number, number]; readonly pitchMax: number }
/** 砲口平時朝正舷外；射界左右各 45 度。 */
const BEAM: Arc = { yaw: 90, sector: [45, 135], pitchMax: 85 }
/** 左舷低處兩座頭上是走廊，仰角只到 35 度。 */
const LOW: Arc = { ...BEAM, pitchMax: 35 }
/** 艦島前段那排 20 mm 頭上是艦橋的翼台，仰角只到 25 度。 */
const UNDER_BRIDGE: Arc = { ...BEAM, pitchMax: 25 }
/** 艦尾兩座朝後，頭上是飛行甲板的尾端。 */
const STERN: Arc = { yaw: 160, sector: [140, 180], pitchMax: 60 }

/**
 * 停放的朝向與仰角、射界的聯集決定一區多久能開火、能打到哪個方位，
 * 改了防空火力就會變。左舷為正，右舷鏡像。
 */
function mount(id: string, tier: ShipGunMount['tier'], pivot: Vector3, elevationPivot: Vector3,
  muzzles: readonly Vector3[], arc: Arc, restPitch = 0): ShipGunMount {
  const side = pivot.x < 0 ? 1 : -1
  const [a, b] = arc.sector.map(v => v * side * DEG) as [number, number]
  return {
    id, tier, modelNode: 'ESSEX_mount_' + id, pivot, elevationPivot, muzzles,
    restYaw: arc.yaw * side * DEG, restPitch,
    yawSectors: [[Math.min(a, b), Math.max(a, b)]], pitchRange: [0, arc.pitchMax * DEG],
  }
}

const twinFiveInch = (id: string, x: number, y: number, z: number): ShipGunMount =>
  mount(id, 'flak', new Vector3(x, y, z), new Vector3(0, 0, -1.9), [new Vector3(-1.02, 0, -3.1), new Vector3(1.02, 0, -3.1)], BEAM)
const openFiveInch = (id: string, x: number, y: number, z: number): ShipGunMount =>
  mount(id, 'flak', new Vector3(x, y, z), new Vector3(), [new Vector3(0, 0, -4.48)], BEAM)
/** 四根砲管兩兩成對，一對算一個砲口。 */
const quad40 = (id: string, x: number, y: number, z: number, arc: Arc = BEAM): ShipGunMount =>
  mount(id, 'autocannon', new Vector3(x, y, z), new Vector3(), [new Vector3(-0.62, 0, -3.02), new Vector3(0.62, 0, -3.02)], arc)
const mg20 = (id: string, x: number, y: number, z: number, arc: Arc = BEAM): ShipGunMount =>
  mount(id, 'mg', new Vector3(x, y, z), new Vector3(), [new Vector3(0, 0, -1.92)], { ...arc, yaw: 1.3016332 / DEG }, 0.3028541)

/** 砲耳在艦體座標的位置。78 座共用八個火力區，砲座多不會讓火力變強。 */
export const ESSEX_GUN_MOUNTS: Readonly<Record<string, ShipGunMount>> = {
  flak_s1: twinFiveInch('flak_s1', 12.66, 20.58, -46.12),
  flak_s2: twinFiveInch('flak_s2', 12.66, 22.37, -37.73),
  flak_s3: twinFiveInch('flak_s3', 12.66, 22.37, 24.41),
  flak_s4: twinFiveInch('flak_s4', 12.66, 20.58, 32.8),
  flak_p1: openFiveInch('flak_p1', -16.91, 16.11, -96),
  flak_p2: openFiveInch('flak_p2', -16.91, 16.11, -86.52),
  flak_p3: openFiveInch('flak_p3', -16.91, 16.31, 98.94),
  flak_p4: openFiveInch('flak_p4', -16.91, 16.31, 108.41),
  autocannon_s1: quad40('autocannon_s1', 17.93, 14.26, -26.1),
  autocannon_s2: quad40('autocannon_s2', 12.66, 29.84, -21.42, { ...BEAM, sector: [45, 130] }),
  autocannon_s3: quad40('autocannon_s3', 17.93, 14.26, -17.38),
  autocannon_s4: quad40('autocannon_s4', 17.93, 14.26, 6.96),
  autocannon_s5: quad40('autocannon_s5', 12.66, 25.49, 9.48, { ...BEAM, sector: [50, 135] }),
  autocannon_s6: quad40('autocannon_s6', 12.66, 24.16, 18.47),
  autocannon_s7: quad40('autocannon_s7', 17.09, 10.59, 68.47, { ...BEAM, pitchMax: 80 }),
  autocannon_s8: quad40('autocannon_s8', 17.09, 10.59, 100.35),
  autocannon_p1: quad40('autocannon_p1', -17.24, 16.6, -78.58),
  autocannon_p2: quad40('autocannon_p2', -17.6, 10.63, -67.07, LOW),
  autocannon_p3: quad40('autocannon_p3', -17.6, 10.63, -57.15, LOW),
  autocannon_p4: quad40('autocannon_p4', -22.46, 15.92, 42.59),
  autocannon_p5: quad40('autocannon_p5', -22.46, 15.92, 77.77),
  autocannon_p6: quad40('autocannon_p6', -17.24, 16.6, 90.86),
  autocannon_s9: quad40('autocannon_s9', 3.54, 10.62, 130.05, STERN),
  autocannon_p7: quad40('autocannon_p7', -3.54, 10.62, 130.05, STERN),
  mg_p1: mg20('mg_p1', -17.05, 17.94, -123.72),
  mg_s1: mg20('mg_s1', 15.75, 17.94, -123.26),
  mg_p2: mg20('mg_p2', -17.05, 17.94, -120.48),
  mg_s2: mg20('mg_s2', 15.75, 17.94, -120.02),
  mg_p3: mg20('mg_p3', -17.05, 17.94, -117.23),
  mg_s3: mg20('mg_s3', 15.75, 17.94, -116.77),
  mg_p4: mg20('mg_p4', -17.05, 17.94, -113.99),
  mg_s4: mg20('mg_s4', 15.75, 17.94, -113.53),
  mg_p5: mg20('mg_p5', -17.05, 17.94, -110.75),
  mg_s5: mg20('mg_s5', 15.75, 17.94, -110.29),
  mg_s6: mg20('mg_s6', 15.75, 17.94, -96.14),
  mg_s7: mg20('mg_s7', 15.75, 17.94, -93.87),
  mg_s8: mg20('mg_s8', 15.75, 17.94, -91.48),
  mg_s9: mg20('mg_s9', 15.75, 17.94, -89.1),
  mg_s10: mg20('mg_s10', 15.75, 17.94, -86.79),
  mg_p6: mg20('mg_p6', -20.95, 17.94, -61.23),
  mg_p7: mg20('mg_p7', -20.95, 17.94, -58.87),
  mg_p8: mg20('mg_p8', -20.95, 17.94, -56.42),
  mg_p9: mg20('mg_p9', -20.95, 17.94, -53.96),
  mg_p10: mg20('mg_p10', -20.95, 17.94, -51.51),
  mg_p11: mg20('mg_p11', -20.95, 17.94, -49.05),
  mg_s11: mg20('mg_s11', 15.95, 21.94, -24.77, UNDER_BRIDGE),
  mg_s12: mg20('mg_s12', 15.95, 21.94, -22.43, UNDER_BRIDGE),
  mg_s13: mg20('mg_s13', 15.95, 21.94, -19.77, UNDER_BRIDGE),
  mg_s14: mg20('mg_s14', 15.95, 21.94, -17.19, UNDER_BRIDGE),
  mg_s15: mg20('mg_s15', 15.95, 21.94, -14.57, UNDER_BRIDGE),
  mg_s16: mg20('mg_s16', 15.95, 21.94, 0.9),
  mg_s17: mg20('mg_s17', 15.95, 21.94, 3.94),
  mg_p12: mg20('mg_p12', -20.95, 17.94, 6.57),
  mg_s18: mg20('mg_s18', 15.95, 21.94, 6.93),
  mg_p13: mg20('mg_p13', -20.95, 17.94, 8.92),
  mg_p14: mg20('mg_p14', -20.95, 17.94, 11.38),
  mg_p15: mg20('mg_p15', -20.95, 17.94, 13.83),
  mg_p16: mg20('mg_p16', -20.95, 17.94, 16.29),
  mg_p17: mg20('mg_p17', -20.95, 17.94, 18.74),
  mg_p18: mg20('mg_p18', -20.95, 17.94, 55.38),
  mg_s19: mg20('mg_s19', 16.05, 17.94, 56.5),
  mg_p19: mg20('mg_p19', -20.95, 17.94, 57.74),
  mg_s20: mg20('mg_s20', 16.05, 17.94, 58.9),
  mg_p20: mg20('mg_p20', -20.95, 17.94, 60.19),
  mg_s21: mg20('mg_s21', 16.05, 17.94, 61.3),
  mg_p21: mg20('mg_p21', -20.95, 17.94, 62.65),
  mg_s22: mg20('mg_s22', 16.05, 17.94, 63.68),
  mg_p22: mg20('mg_p22', -20.95, 17.94, 65.1),
  mg_s23: mg20('mg_s23', 16.05, 17.94, 66.07),
  mg_p23: mg20('mg_p23', -20.95, 17.94, 67.56),
  mg_s24: mg20('mg_s24', 16.05, 17.94, 68.45),
  mg_s25: mg20('mg_s25', 16.05, 17.94, 70.84),
  mg_s26: mg20('mg_s26', 15.75, 17.94, 106.11),
  mg_s27: mg20('mg_s27', 15.75, 17.94, 108.96),
  mg_s28: mg20('mg_s28', 16.35, 17.94, 125.27),
  mg_p24: mg20('mg_p24', -17.75, 17.94, 125.27),
  mg_s29: mg20('mg_s29', 16.35, 17.94, 128.47),
  mg_p25: mg20('mg_p25', -17.75, 17.94, 128.47),
}

export const ESSEX_GUN_GROUPS: Readonly<Record<string, readonly ShipGunMount[]>> = {
  autocannon_p: ['autocannon_p1', 'autocannon_p2', 'autocannon_p3', 'autocannon_p4', 'autocannon_p5', 'autocannon_p6', 'autocannon_p7'].map(id => ESSEX_GUN_MOUNTS[id]!),
  autocannon_s: ['autocannon_s1', 'autocannon_s2', 'autocannon_s3', 'autocannon_s4', 'autocannon_s5', 'autocannon_s6', 'autocannon_s7', 'autocannon_s8', 'autocannon_s9'].map(id => ESSEX_GUN_MOUNTS[id]!),
  flak_p: ['flak_p1', 'flak_p2', 'flak_p3', 'flak_p4'].map(id => ESSEX_GUN_MOUNTS[id]!),
  flak_s: ['flak_s1', 'flak_s2', 'flak_s3', 'flak_s4'].map(id => ESSEX_GUN_MOUNTS[id]!),
  mg_pa: ['mg_p12', 'mg_p13', 'mg_p14', 'mg_p15', 'mg_p16', 'mg_p17', 'mg_p18', 'mg_p19', 'mg_p20', 'mg_p21', 'mg_p22', 'mg_p23', 'mg_p24', 'mg_p25'].map(id => ESSEX_GUN_MOUNTS[id]!),
  mg_pf: ['mg_p1', 'mg_p2', 'mg_p3', 'mg_p4', 'mg_p5', 'mg_p6', 'mg_p7', 'mg_p8', 'mg_p9', 'mg_p10', 'mg_p11'].map(id => ESSEX_GUN_MOUNTS[id]!),
  mg_sa: ['mg_s17', 'mg_s18', 'mg_s19', 'mg_s20', 'mg_s21', 'mg_s22', 'mg_s23', 'mg_s24', 'mg_s25', 'mg_s26', 'mg_s27', 'mg_s28', 'mg_s29'].map(id => ESSEX_GUN_MOUNTS[id]!),
  mg_sf: ['mg_s1', 'mg_s2', 'mg_s3', 'mg_s4', 'mg_s5', 'mg_s6', 'mg_s7', 'mg_s8', 'mg_s9', 'mg_s10', 'mg_s11', 'mg_s12', 'mg_s13', 'mg_s14', 'mg_s15', 'mg_s16'].map(id => ESSEX_GUN_MOUNTS[id]!),
}
