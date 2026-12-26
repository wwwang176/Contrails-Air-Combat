/**
 * 烘接合處的暗部：翼根、尾翼根部、進氣口被旁邊的面擋住多少天空。版面與塗裝相同，
 * 給 `skinDetail.ts` 讀。GLB 或塗裝版面改了要重跑。
 *
 *   npx vite-node test/tools/skin-ao.ts -- <機種 id>...
 *
 * 輸出 `public/textures/<id>_ao.png`（灰階，255 = 沒有遮蔽）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'
import { type Group, type Material, type Mesh, type Object3D } from 'three'
import { GLB_MODELS } from '../../src/render/geometry/buildAircraft'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import { applyLiveryUv, liveryMoveFor } from '../../src/render/geometry/livery'

const W = 512
const H = 384
const RAYS = 96
/** 多遠以內的面算遮蔽，m；越遠越輕 */
const REACH = 1.6
const CELL = 0.2
/** 看得到天空的射線少於這個比例，就是包在別的零件裡面的面 */
const SEALED = 0.05
/** 往外補幾圈：貼圖內插時不會讀到沒畫的地方 */
const GROW = 4

/** 餘弦加權的半球方向（z 朝外） */
const DIRS = Array.from({ length: RAYS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / RAYS)
  const a = i * 2.399963
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)] as const
})

function png(gray: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(W, 0)
  head.writeUInt32BE(H, 4)
  head[8] = 8
  const raw = Buffer.alloc((W + 1) * H)
  for (let y = 0; y < H; y++) raw.set(gray.subarray(y * W, (y + 1) * W), y * (W + 1) + 1)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

async function bake(id: string): Promise<void> {
  const def = GLB_MODELS[id]
  if (def?.livery === undefined) throw new Error(`${id} 沒有塗裝版面`)
  const L = def.livery
  const buf = readFileSync(`public${def.url}`)
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const scene = await new Promise<Group>((res, rej) => createGltfLoader().parse(bytes, '', (g) => res(g.scene), rej))
  scene.updateMatrixWorld(true)

  /** 每個遮蔽的三角形：頂點 a、兩條邊 */
  const tri: number[] = []
  const lit: { p: ArrayLike<number>; uv: ArrayLike<number> }[] = []
  scene.traverse((o: Object3D) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const kind = def.materials[(mesh.material as Material).name]
    if (kind === 'glass' || def.props.some((p) => mesh.name.startsWith(p.node))) return
    let geo = mesh.geometry.clone()
    geo.applyMatrix4(mesh.matrixWorld)
    if (geo.index !== null) geo = geo.toNonIndexed()
    const p = geo.getAttribute('position').array
    for (let i = 0; i < p.length; i += 9) {
      tri.push(p[i]!, p[i + 1]!, p[i + 2]!)
      for (const k of [3, 6]) for (let c = 0; c < 3; c++) tri.push(p[i + k + c]! - p[i + c]!)
    }
    if (kind !== 'body') return
    applyLiveryUv(geo, L, liveryMoveFor(L, mesh.name, mesh.userData['part']))
    lit.push({ p, uv: geo.getAttribute('uv').array })
  })

  const grid = new Map<number, number[]>()
  const key = (i: number, j: number, k: number): number => ((i + 512) * 1024 + j + 512) * 1024 + k + 512
  for (let t = 0; t < tri.length; t += 9) {
    const lo = [0, 0, 0]
    const hi = [0, 0, 0]
    for (let c = 0; c < 3; c++) {
      const a = tri[t + c]!, b = a + tri[t + 3 + c]!, d = a + tri[t + 6 + c]!
      lo[c] = Math.floor(Math.min(a, b, d) / CELL)
      hi[c] = Math.floor(Math.max(a, b, d) / CELL)
    }
    for (let i = lo[0]!; i <= hi[0]!; i++) for (let j = lo[1]!; j <= hi[1]!; j++) for (let k = lo[2]!; k <= hi[2]!; k++) {
      const at = grid.get(key(i, j, k))
      if (at === undefined) grid.set(key(i, j, k), [t])
      else at.push(t)
    }
  }

  /** 最近的交點多遠；`REACH` 以內沒有就回 `REACH` */
  const cast = (x: number, y: number, z: number, dx: number, dy: number, dz: number): number => {
    let best = REACH
    let last = NaN
    for (let s = 0; s < REACH + CELL; s += CELL / 2) {
      if (s > best + CELL) break
      const k = key(Math.floor((x + dx * s) / CELL), Math.floor((y + dy * s) / CELL), Math.floor((z + dz * s) / CELL))
      if (k === last) continue
      last = k
      for (const t of grid.get(k) ?? []) {
        const e1x = tri[t + 3]!, e1y = tri[t + 4]!, e1z = tri[t + 5]!, e2x = tri[t + 6]!, e2y = tri[t + 7]!, e2z = tri[t + 8]!
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
        const det = e1x * px + e1y * py + e1z * pz
        if (Math.abs(det) < 1e-12) continue
        const tx = x - tri[t]!, ty = y - tri[t + 1]!, tz = z - tri[t + 2]!
        const u = (tx * px + ty * py + tz * pz) / det
        if (u < 0 || u > 1) continue
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x
        const v = (dx * qx + dy * qy + dz * qz) / det
        if (v < 0 || u + v > 1) continue
        const d = (e2x * qx + e2y * qy + e2z * qz) / det
        if (d > 1e-3 && d < best) best = d
      }
    }
    return best
  }

  const out = new Float32Array(W * H).fill(-1)
  for (const { p, uv } of lit) {
    for (let i = 0, k = 0; i < p.length; i += 9, k += 6) {
      const ux = [uv[k]! * W, uv[k + 2]! * W, uv[k + 4]! * W]
      const uy = [uv[k + 1]! * H, uv[k + 3]! * H, uv[k + 5]! * H]
      const area = (ux[1]! - ux[0]!) * (uy[2]! - uy[0]!) - (ux[2]! - ux[0]!) * (uy[1]! - uy[0]!)
      if (Math.abs(area) < 1e-9) continue
      const e1 = [p[i + 3]! - p[i]!, p[i + 4]! - p[i + 1]!, p[i + 5]! - p[i + 2]!]
      const e2 = [p[i + 6]! - p[i]!, p[i + 7]! - p[i + 1]!, p[i + 8]! - p[i + 2]!]
      let nx = e1[1]! * e2[2]! - e1[2]! * e2[1]!
      let ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!
      let nz = e1[0]! * e2[1]! - e1[1]! * e2[0]!
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l; ny /= l; nz /= l
      // 切線：找一個不平行的軸
      const h = Math.abs(ny) < 0.9 ? [0, 1, 0] : [1, 0, 0]
      let ax = h[1]! * nz - h[2]! * ny, ay = h[2]! * nx - h[0]! * nz, az = h[0]! * ny - h[1]! * nx
      const al = Math.hypot(ax, ay, az)
      ax /= al; ay /= al; az /= al
      const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax
      for (let y = Math.floor(Math.min(...uy)); y <= Math.max(...uy); y++) {
        for (let x = Math.floor(Math.min(...ux)); x <= Math.max(...ux); x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue
          const v = ((x + 0.5 - ux[0]!) * (uy[2]! - uy[0]!) - (ux[2]! - ux[0]!) * (y + 0.5 - uy[0]!)) / area
          const w = ((ux[1]! - ux[0]!) * (y + 0.5 - uy[0]!) - (x + 0.5 - ux[0]!) * (uy[1]! - uy[0]!)) / area
          if (v < 0 || w < 0 || v + w > 1) continue
          const ox = p[i]! + e1[0]! * v + e2[0]! * w + nx * 0.01
          const oy = p[i + 1]! + e1[1]! * v + e2[1]! * w + ny * 0.01
          const oz = p[i + 2]! + e1[2]! * v + e2[2]! * w + nz * 0.01
          let open = 0
          let sky = 0
          for (const [a, b, c] of DIRS) {
            const d = cast(ox, oy, oz, ax * a + bx * b + nx * c, ay * a + by * b + ny * c, az * a + bz * b + nz * c)
            open += Math.min(1, d / REACH)
            if (d >= REACH) sky++
          }
          // 【包住的面不寫】它看不到，但接近全黑，會從貼圖的空格滲到旁邊看得到的面上；空格改由下面往外補
          if (sky / RAYS < SEALED) continue
          // 【同一格疊了好幾個面時取最亮的】機翼穿進機身的那一段與機背投到同一格，看得到的是外面那一片
          out[y * W + x] = Math.max(out[y * W + x]!, open / RAYS)
        }
      }
    }
  }
  for (let g = 0; g < GROW; g++) {
    const from = out.slice()
    for (let i = 0; i < out.length; i++) {
      if (from[i]! >= 0) continue
      let sum = 0
      let count = 0
      const x = i % W
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const q = i + dx + dy * W
        if (x + dx < 0 || x + dx >= W || q < 0 || q >= out.length || from[q]! < 0) continue
        sum += from[q]!
        count++
      }
      if (count > 0) out[i] = sum / count
    }
  }
  const file = `public/textures/${id}_ao.png`
  const bytesOut = png(Uint8Array.from(out, (v) => (v < 0 ? 255 : Math.round(v * 255))))
  writeFileSync(file, bytesOut)
  console.log(`${file}  ${W}×${H}  ${Math.round(bytesOut.length / 1024)} KB`)
}

const ids = process.argv.slice(2).filter((a) => a !== '--')
for (const id of ids.length > 0 ? ids : Object.keys(GLB_MODELS).filter((k) => GLB_MODELS[k]!.skin !== undefined)) await bake(id)
