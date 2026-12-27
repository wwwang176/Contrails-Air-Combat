import type { CockpitConfig } from './config'

/** 有座艙內裝的機種。沒有登記的（Yak-1B）切到座艙視角時留在機外 */
export const COCKPITS: Readonly<Record<string, CockpitConfig>> = {
  f4f4: {
    eye: [0, 0.99, 0.86],
    clipX: 0.66,
    engine: { map: [18, 48], rpm: [1200, 2700] },
    pedals: -0.42,
    ball: 0.018,
    compass: true,
    needles: {
      Needle_Compass: { src: 'heading', per: 360 },
      Needle_AltLong: { src: 'alt_ft', per: 1000 },
      Needle_AltShort: { src: 'alt_ft', per: 10000 },
      Needle_Asi: { src: 'ias_kt', table: [[0, 0], [40, 20], [60, 50], [80, 95], [100, 130], [120, 175], [140, 215], [160, 265], [180, 315], [200, 360], [250, 410], [300, 480], [350, 555], [400, 650]] },
      Needle_Climb: { src: 'climb_kfpm', table: [[-6, -255], [6, 75]] },
      Needle_Man: { src: 'map', table: [[10, -120], [75, 210]] },
      Needle_RpmLong: { src: 'rpm', per: 1000 },
      Needle_RpmShort: { src: 'rpm', per: 10000 },
      Needle_Turn: { src: 'turn_dps', table: [[-5, -40], [5, 40]] },
    },
    sight: {
      width: 2,
      color: [1, 0.62, 0.18],
      dot: 1.2,
      rings: [50, 100],
      gap: 2.6,
      spokes: [[0, 10, 150], [180, 10, 150], [225, 25, 150], [315, 25, 150], [90, 100, 122]],
      ticks: [[90, 10, 9, 4.7], [270, 10, 15, 4.7]],
    },
  },
}
