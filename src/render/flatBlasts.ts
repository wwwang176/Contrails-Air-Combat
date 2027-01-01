import { ImageLoader, Texture, type WebGLRenderer } from 'three'
import { assetUrl } from '../core/asset'
import type { BlastLightUniforms } from './blastLights'
import { DIRT_BURST_TEXTURES, DIRT_LOOK, FIRE_CLOUD_TEXTURES, createFireClouds } from './fireClouds'

const FILES = [...FIRE_CLOUD_TEXTURES, ...DIRT_BURST_TEXTURES]

/**
 * 平面版的火球與土柱。立體的關掉、畫不了或資料下載失敗時才用得到，所以圖**用到才下載**：四張
 * 共 11 MB，在顯示卡上約 120 MB。圖還沒到之前爆炸看不見，呼叫端要等 `load` 回來才換過來。
 */
export function createFlatBlasts(
  renderer: Pick<WebGLRenderer, 'initTexture'>, blast: BlastLightUniforms,
  fetchImage: (url: string) => Promise<HTMLImageElement> = (url) => new ImageLoader().loadAsync(url),
) {
  const textures = FILES.map(() => new Texture())
  const fire = createFireClouds(textures[0]!, textures[1]!, blast)
  const dirt = createFireClouds(textures[2]!, textures[3]!, blast, DIRT_LOOK)
  let ready = false, loading: Promise<boolean> | null = null, done = 0
  const watchers = new Set<(done: number, total: number) => void>()

  async function start(): Promise<boolean> {
    done = 0
    try {
      const images = await Promise.all(FILES.map(async (file) => {
        const image = await fetchImage(assetUrl(file))
        done++
        for (const w of watchers) w(done, FILES.length)
        return image
      }))
      textures.forEach((t, i) => { t.image = images[i]!; t.needsUpdate = true; renderer.initTexture(t) })
      ready = true
    } catch {
      // 下一次 `load` 再試
      loading = null
    }
    return ready
  }

  return {
    /** 油料燒起來的火球與黑煙 */
    fire,
    /** 炸彈落地掀起的土 */
    dirt,
    get ready(): boolean { return ready },
    /** 下載並送進顯示卡，回傳備好了沒。下載中再呼叫等的是同一次；失敗的下一次重新下載 */
    async load(onFile?: (done: number, total: number) => void): Promise<boolean> {
      if (ready) return true
      if (onFile !== undefined) watchers.add(onFile)
      try { return await (loading ??= start()) } finally { if (onFile !== undefined) watchers.delete(onFile) }
    },
  }
}
