import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial,
  type Texture,
} from 'three'
import type { Ship, ShipClassId } from '../world/ships'
import { OCEAN_HEIGHT_GLSL } from './oceanShaders'
import { WAKE_COLOR, type OceanHeightUniforms } from './wake'

// 從各 GLB 的 y=0 截面量出，沿船長每 5% 一筆半寬（公尺）。擱淺的 LST 沒有舷浪。
const BEAMS: Record<Exclude<ShipClassId, 'lst'>, readonly number[]> = {
  fletcher: [0, .71, 1.53, 2.36, 3.15, 3.86, 4.48, 4.99, 5.38, 5.66, 5.83, 5.92, 5.94, 5.89, 5.78, 5.61, 5.37, 5.04, 4.55, 3.82, 0],
  wichita: [0, 1.42, 2.24, 3.44, 4.76, 6.03, 7.18, 8.12, 8.82, 9.25, 9.39, 9.41, 9.41, 9.37, 9.23, 8.95, 8.56, 8.01, 7.38, 6.55, 0],
  essex: [0, 1.62, 3.05, 5.25, 7.9, 10.25, 12, 13.14, 13.79, 14.08, 14.15, 14.11, 13.94, 13.59, 13.11, 12.51, 11.62, 10.06, 8.09, .64, 0],
}

const SECTIONS = BEAMS.fletcher.length - 1
const VERTICES = (SECTIONS + 1) * 2
const INDICES = SECTIONS * 6

type Hull = Pick<Ship, 'cls' | 'position' | 'orientation' | 'speed' | 'index'>

/** 左右兩舷共用一次遮罩繪製，船身內側多蓋一公尺，避免水線隨浪高改變時露縫。 */
export function createHullFoam(slots: number, foam: Texture) {
  const count = slots * 2 * VERTICES
  const pos = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
  const uv = new BufferAttribute(new Float32Array(count * 2), 2).setUsage(DynamicDrawUsage)
  const alpha = new BufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage)
  const indices: number[] = []
  for (let base = 0; base < count; base += VERTICES) {
    for (let i = base; i < base + VERTICES - 2; i += 2) indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
  }
  const geometry = new BufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position', pos)
  geometry.setAttribute('uv', uv)
  geometry.setAttribute('aAlpha', alpha)
  const material = new ShaderMaterial({
    uniforms: { foam: { value: foam }, red: { value: new Color(WAKE_COLOR).r } },
    transparent: true, depthWrite: false, depthTest: false, side: DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      ${OCEAN_HEIGHT_GLSL}
      attribute float aAlpha;
      varying vec3 band;
      void main() {
        float wave = oceanWaveHeight(position.xz, oceanVCell(position.xz - uOrigin));
        float impact = smoothstep(-1.5, 2.0, wave);
        band = vec3(uv, aAlpha * (0.68 + 0.55 * impact));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D foam;
      uniform float red;
      varying vec3 band;
      void main() {
        float bubbles = texture2D(foam, vec2(band.x * 0.18, band.y)).a;
        float edge = 1.0 - smoothstep(0.24, 1.0, band.x);
        float opacity = band.z * edge * smoothstep(0.02, 0.44, bubbles);
        gl_FragColor = vec4(red, 0.0, 0.0, min(1.0, opacity));
      }`,
  })
  const mesh = new Mesh(geometry, material)
  let bound: OceanHeightUniforms | null = null
  return {
    mesh,
    update(ships: readonly Hull[], ocean: OceanHeightUniforms, time: number, minSpeed: number) {
      if (bound !== ocean) {
        Object.assign(material.uniforms, ocean)
        bound = ocean
      }
      let i = 0
      for (let k = 0; k < Math.min(slots, ships.length); k++) {
        const ship = ships[k]!
        if (ship.cls.id === 'lst' || ship.speed <= minSpeed) continue
        const widths = BEAMS[ship.cls.id]
        const half = ship.cls.hull[0]!.half
        const speed = Math.min(1, (ship.speed - minSpeed) / 12)
        const yaw = 2 * Math.atan2(ship.orientation.y, ship.orientation.w)
        const cos = Math.cos(yaw), sin = Math.sin(yaw)
        for (let side = -1; side <= 1; side += 2) {
          for (let j = 0; j <= SECTIONS; j++) {
            const t = j / SECTIONS
            const z = (2 * t - 1) * half.z
            const front = Math.max(0, 1 - Math.abs(t - .22) * 3)
            const aft = Math.max(0, (t - .6) * 3)
            const flow = z - time * 3.5 + side * 17 + ship.index * 23
            const pulse = .5 + .5 * Math.sin(flow * .43 + Math.sin(flow * .17))
            const strength = Math.min(1, t * 12, (1 - t) * 8) * Math.sqrt(speed)
              * (.68 + .34 * front + .34 * aft) * (.48 + .7 * pulse)
            const width = (1.4 + .31 * half.x) * (.45 + speed) * (.68 + .48 * front + .36 * pulse)
            for (let edge = 0; edge < 2; edge++, i++) {
              const x = side * (widths[j]! + (edge ? width : -1))
              pos.setXYZ(i, ship.position.x + x * cos + z * sin, 0, ship.position.z + z * cos - x * sin)
              uv.setXY(i, edge, flow / 24)
              alpha.setX(i, strength)
            }
          }
        }
      }
      // 遮罩依非零 alpha 收集包圍盒，停船後不能留下上幀的範圍。
      alpha.array.fill(0, i)
      geometry.setDrawRange(0, i / VERTICES * INDICES)
      pos.needsUpdate = uv.needsUpdate = alpha.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
