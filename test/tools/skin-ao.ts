/**
 * 烘接合處的暗部：翼根、尾翼根部、進氣口被旁邊的面擋住多少天空。版面與塗裝相同，
 * 給 `skinDetail.ts` 讀。GLB 或塗裝版面改了要重跑。
 *
 *   npx vite-node test/tools/skin-ao.ts -- [--glass-only] <機種 id>...
 *
 * 輸出 `public/textures/<id>_ao.png`（灰階，255 = 沒有遮蔽），與 `<id>_glass.png`：
 * 蒙皮離玻璃與窗框多遠，以及沿窗緣排好的鉚釘在哪（編碼見 `GLASS_RANGE`、`GLASS_ROW`）。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'
import { type Group, type Material, type Mesh, type Object3D } from 'three'
import { GLB_MODELS } from '../../src/render/geometry/buildAircraft'
import { createGltfLoader } from '../../src/render/geometry/gltfLoader'
import { applyLiveryUv, LIVERY_WIDTH, liveryMoveFor } from '../../src/render/geometry/livery'
import { GLASS_RANGE, GLASS_ROW } from '../../src/render/geometry/skinDetail'

const W = 512
const H = 384
const RAYS = 96
/** 多遠以內的面算遮蔽，m；越遠越輕 */
const REACH = 1.6
const CELL = 0.2
/** 看得到天空的射線少於這個比例，就是包在別的零件裡面的面 */
const SEALED = 0.05
/** 射線最先打到面的背面超過這個比例，也是包在裡面：機翼是空心的，沿翼展射出去的會跑到 `REACH` 外 */
const INSIDE = 0.3
/** 往外補幾圈：貼圖內插時不會讀到沒畫的地方 */
const GROW = 4

/** 餘弦加權的半球方向（z 朝外） */
const DIRS = Array.from({ length: RAYS }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / RAYS)
  const a = i * 2.399963
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)] as const
})

/** `pixels` 每格 1（灰階）或 3（RGB）個位元組 */
function png(pixels: Uint8Array, W: number, H: number): Buffer {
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
  const row = pixels.length / H
  head[9] = row === W ? 0 : 2
  const raw = Buffer.alloc((row + 1) * H)
  for (let y = 0; y < H; y++) raw.set(pixels.subarray(y * row, (y + 1) * row), y * (row + 1) + 1)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

/** 點到三角形最近的距離平方。`t` 是頂點 a 與兩條邊 */
function pointTriangle(x: number, y: number, z: number, t: readonly number[], i: number): number {
  const e1x = t[i + 3]!, e1y = t[i + 4]!, e1z = t[i + 5]!, e2x = t[i + 6]!, e2y = t[i + 7]!, e2z = t[i + 8]!
  const px = x - t[i]!, py = y - t[i + 1]!, pz = z - t[i + 2]!
  const a = e1x * e1x + e1y * e1y + e1z * e1z, b = e1x * e2x + e1y * e2y + e1z * e2z, c = e2x * e2x + e2y * e2y + e2z * e2z
  const d = e1x * px + e1y * py + e1z * pz, e = e2x * px + e2y * py + e2z * pz
  const at = (u: number, v: number): number => (px - u * e1x - v * e2x) ** 2 + (py - u * e1y - v * e2y) ** 2 + (pz - u * e1z - v * e2z) ** 2
  const det = a * c - b * b
  if (det > 1e-14) {
    const u = (c * d - b * e) / det
    const v = (a * e - b * d) / det
    if (u >= 0 && v >= 0 && u + v <= 1) return at(u, v)
  }
  const unit = (n: number, m: number): number => (m > 0 ? Math.min(1, Math.max(0, n / m)) : 0)
  const k = unit(e - d + a - b, a - 2 * b + c)
  return Math.min(at(unit(d, a), 0), at(0, unit(e, c)), at(1 - k, k))
}

/**
 * 沿著 `field` 等於 `GLASS_ROW.off` 的線排鉚釘，回傳位置（格）。`cell` 是一格幾公尺。
 * 兩顆的直線距離不小於間距：轉角與兩扇窗之間的窄柱排不下就少放，不會擠成一團
 */
function windowRivets(field: Float32Array, w: number, h: number, cell: number): [number, number][] {
  // 每一段接在格線的邊上；同一條邊最多兩段相接，照邊串成線
  const links = new Map<number, number[]>()
  const points = new Map<number, [number, number]>()
  const side = w / 2
  for (let y = 0; y + 1 < h; y++) {
    for (let x = 0; x + 1 < w; x++) {
      if (x === side - 1) continue
      const a = field[y * w + x]!, b = field[y * w + x + 1]!, c = field[(y + 1) * w + x + 1]!, d = field[(y + 1) * w + x]!
      const lo = Math.min(a, b, c, d)
      const hi = Math.max(a, b, c, d)
      // 有一角沒有蒙皮，或相鄰兩格其實是前後兩片不相連的面
      if (!(lo < GLASS_ROW.off && hi >= GLASS_ROW.off) || hi - lo > 4 * cell) continue
      const hit: number[] = []
      const cross = (key: number, p: number, q: number, px: number, py: number, dx: number, dy: number): void => {
        if ((p < GLASS_ROW.off) === (q < GLASS_ROW.off)) return
        const t = (GLASS_ROW.off - p) / (q - p)
        points.set(key, [px + dx * t + 0.5, py + dy * t + 0.5])
        hit.push(key)
      }
      const k = (y * w + x) * 2
      cross(k, a, b, x, y, 1, 0)
      cross(k + 3, b, c, x + 1, y, 0, 1)
      cross(k + 2 * w, d, c, x, y + 1, 1, 0)
      cross(k + 1, a, d, x, y, 0, 1)
      for (let i = 0; i + 1 < hit.length; i += 2) {
        for (const [p, q] of [[hit[i]!, hit[i + 1]!], [hit[i + 1]!, hit[i]!]] as const) {
          const at = links.get(p)
          if (at === undefined) links.set(p, [q])
          else at.push(q)
        }
      }
    }
  }
  const pitch = GLASS_ROW.pitch / cell
  const out: [number, number][] = []
  const seen = new Set<number>()
  const walk = (start: number): void => {
    const line = [points.get(start)!]
    seen.add(start)
    let length = 0
    for (let at: number | undefined = start; at !== undefined;) {
      const next: number | undefined = links.get(at)!.find((q) => !seen.has(q))
      if (next !== undefined) {
        seen.add(next)
        const p = points.get(next)!
        length += Math.hypot(p[0] - line.at(-1)![0], p[1] - line.at(-1)![1])
        line.push(p)
      } else if (line.length > 2 && links.get(at)!.includes(start)) line.push(line[0]!)
      at = next
    }
    // 只有兩三顆長的線是面與面交界的碎段，不是窗緣
    if (length < 3 * pitch) return
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = line[i]!
      const [bx, by] = line[i + 1]!
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.05)
      for (let s = 0; s < steps; s++) {
        const x = ax + (bx - ax) * s / steps
        const y = ay + (by - ay) * s / steps
        if (out.every(([u, v]) => Math.hypot(u - x, v - y) >= pitch)) out.push([x, y])
      }
    }
  }
  // 先走有端點的線，剩下的是圈
  for (const [k, l] of links) if (l.length === 1 && !seen.has(k)) walk(k)
  for (const k of links.keys()) if (!seen.has(k)) walk(k)
  return out
}

/**
 * 蒙皮的每一格離玻璃或窗框多遠。同一格疊了好幾個面時取最外面的；側視裡機身以外的面（引擎艙、翼尖）不算。
 * 窗洞裡面沒有蒙皮，照旁邊的斜率往裡面延伸成負的：貼圖內插到窗緣才會剛好是 0
 */
function bakeGlass(id: string, scale: number, bodyHalf: number, windows: readonly number[], lit: readonly { p: ArrayLike<number>; uv: ArrayLike<number> }[]): void {
  // 轟炸機的版面每公尺只有戰鬥機的三分之一，圖要大一號
  const w = scale < 60 ? 2048 : 1024
  const h = w * 3 / 4
  const { min, max } = GLASS_RANGE
  const cell = max
  const near = new Map<string, number[]>()
  for (let t = 0; t < windows.length; t += 9) {
    const lo: number[] = []
    const hi: number[] = []
    for (let c = 0; c < 3; c++) {
      const a = windows[t + c]!, b = a + windows[t + 3 + c]!, d = a + windows[t + 6 + c]!
      lo.push(Math.floor((Math.min(a, b, d) - max) / cell))
      hi.push(Math.floor((Math.max(a, b, d) + max) / cell))
    }
    for (let i = lo[0]!; i <= hi[0]!; i++) for (let j = lo[1]!; j <= hi[1]!; j++) for (let k = lo[2]!; k <= hi[2]!; k++) {
      const key = `${i},${j},${k}`
      const at = near.get(key)
      if (at === undefined) near.set(key, [t])
      else at.push(t)
    }
  }
  const out = new Float32Array(w * h).fill(NaN)
  const depth = new Float32Array(w * h).fill(-Infinity)
  for (const { p, uv } of lit) {
    for (let i = 0, k = 0; i < p.length; i += 9, k += 6) {
      const ux = [uv[k]! * w, uv[k + 2]! * w, uv[k + 4]! * w]
      const uy = [uv[k + 1]! * h, uv[k + 3]! * h, uv[k + 5]! * h]
      const area = (ux[1]! - ux[0]!) * (uy[2]! - uy[0]!) - (ux[2]! - ux[0]!) * (uy[1]! - uy[0]!)
      if (Math.abs(area) < 1e-9) continue
      const side = uy[0]! > h * 2 / 3
      for (let y = Math.max(0, Math.floor(Math.min(...uy))); y <= Math.min(h - 1, Math.max(...uy)); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(...ux))); x <= Math.min(w - 1, Math.max(...ux)); x++) {
          const v = ((x + 0.5 - ux[0]!) * (uy[2]! - uy[0]!) - (ux[2]! - ux[0]!) * (y + 0.5 - uy[0]!)) / area
          const u = ((ux[1]! - ux[0]!) * (y + 0.5 - uy[0]!) - (x + 0.5 - ux[0]!) * (uy[1]! - uy[0]!)) / area
          if (v < 0 || u < 0 || v + u > 1) continue
          const at = (c: number): number => p[i + c]! + (p[i + 3 + c]! - p[i + c]!) * v + (p[i + 6 + c]! - p[i + c]!) * u
          const X = at(0), Y = at(1), Z = at(2)
          if (side && Math.abs(X) > bodyHalf) continue
          const outer = side ? Math.abs(X) : (x < w / 2 ? Y : -Y)
          if (outer <= depth[y * w + x]!) continue
          depth[y * w + x] = outer
          let best = max * max
          for (const t of near.get(`${Math.floor(X / cell)},${Math.floor(Y / cell)},${Math.floor(Z / cell)}`) ?? []) best = Math.min(best, pointTriangle(X, Y, Z, windows, t))
          out[y * w + x] = Math.sqrt(best)
        }
      }
    }
  }
  for (let g = 0; g < 8; g++) {
    const from = out.slice()
    for (let i = 0; i < out.length; i++) {
      if (!Number.isNaN(from[i]!)) continue
      let sum = 0
      let count = 0
      const x = i % w
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const q = i + dx + dy * w
        const r = q + dx + dy * w
        if (x + 2 * dx < 0 || x + 2 * dx >= w || r < 0 || r >= out.length || Number.isNaN(from[q]!)) continue
        sum += Number.isNaN(from[r]!) ? from[q]! : 2 * from[q]! - from[r]!
        count++
      }
      if (count > 0) out[i] = Math.min(max, Math.max(min, sum / count))
    }
  }
  const file = `public/textures/${id}_glass.png`
  const cellSize = LIVERY_WIDTH / scale / w
  const rivets = windowRivets(out, w, h, cellSize)
  const rgb = new Uint8Array(w * h * 3)
  for (let i = 0; i < out.length; i++) rgb[i * 3] = Number.isNaN(out[i]!) ? 255 : Math.round((out[i]! - min) / (max - min) * 255)
  // 每一格記最近那顆在哪；(0, 0) 是附近沒有
  const best = new Float32Array(w * h).fill(Infinity)
  const code = (d: number): number => Math.round(128 + d * cellSize / GLASS_ROW.reach * 127)
  for (const [u, v] of rivets) {
    for (let y = Math.floor(v) - 2; y <= Math.floor(v) + 2; y++) {
      for (let x = Math.floor(u) - 2; x <= Math.floor(u) + 2; x++) {
        const du = u - x - 0.5
        const dv = v - y - 0.5
        const i = y * w + x
        if (x < 0 || y < 0 || x >= w || y >= h || Math.max(Math.abs(du), Math.abs(dv)) * cellSize > GLASS_ROW.reach || Math.hypot(du, dv) >= best[i]!) continue
        best[i] = Math.hypot(du, dv)
        rgb[i * 3 + 1] = code(du)
        rgb[i * 3 + 2] = code(dv)
      }
    }
  }
  const bytes = png(rgb, w, h)
  writeFileSync(file, bytes)
  console.log(`${file}  ${w}×${h}  ${Math.round(bytes.length / 1024)} KB  窗緣鉚釘 ${rivets.length}`)
}

async function bake(id: string, glassOnly: boolean): Promise<void> {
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
  /** 玻璃與窗框，格式同 `tri` */
  const windows: number[] = []
  scene.traverse((o: Object3D) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    const kind = def.materials[(mesh.material as Material).name]
    if (def.props.some((p) => mesh.name.startsWith(p.node))) return
    let geo = mesh.geometry.clone()
    geo.applyMatrix4(mesh.matrixWorld)
    if (geo.index !== null) geo = geo.toNonIndexed()
    const p = geo.getAttribute('position').array
    const into = kind === 'glass' ? [windows] : kind === 'frame' ? [windows, tri] : [tri]
    for (const list of into) for (let i = 0; i < p.length; i += 9) {
      list.push(p[i]!, p[i + 1]!, p[i + 2]!)
      for (const k of [3, 6]) for (let c = 0; c < 3; c++) list.push(p[i + k + c]! - p[i + c]!)
    }
    if (kind !== 'body') return
    applyLiveryUv(geo, L, liveryMoveFor(L, mesh.name, mesh.userData['part']))
    lit.push({ p, uv: geo.getAttribute('uv').array })
  })

  bakeGlass(id, L.scale, def.skin!.bodyHalf, windows, lit)
  if (glassOnly) return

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

  /** 上一次 `cast` 的交點是不是打在面的背面 */
  let behind = false
  /** 最近的交點多遠；`REACH` 以內沒有就回 `REACH` */
  const cast = (x: number, y: number, z: number, dx: number, dy: number, dz: number): number => {
    let best = REACH
    behind = false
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
        if (d > 1e-3 && d < best) { best = d; behind = det < 0 }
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
          let inside = 0
          for (const [a, b, c] of DIRS) {
            const d = cast(ox, oy, oz, ax * a + bx * b + nx * c, ay * a + by * b + ny * c, az * a + bz * b + nz * c)
            open += Math.min(1, d / REACH)
            if (d >= REACH) sky++
            else if (behind) inside++
          }
          // 【包住的面不寫】它看不到，但接近全黑，會從貼圖的空格滲到旁邊看得到的面上；空格改由下面往外補
          if (sky / RAYS < SEALED || inside / RAYS > INSIDE) continue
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
  const bytesOut = png(Uint8Array.from(out, (v) => (v < 0 ? 255 : Math.round(v * 255))), W, H)
  writeFileSync(file, bytesOut)
  console.log(`${file}  ${W}×${H}  ${Math.round(bytesOut.length / 1024)} KB`)
}

const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const glassOnly = process.argv.includes('--glass-only')
for (const id of ids.length > 0 ? ids : Object.keys(GLB_MODELS).filter((k) => GLB_MODELS[k]!.skin !== undefined)) await bake(id, glassOnly)
