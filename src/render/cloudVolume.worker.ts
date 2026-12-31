/// <reference lib="webworker" />
import { createCloudBaker, type SunDir } from './cloudVolumeData'

/** 一開就算好雲形送出去；之後每收到一個太陽方向，回那一份受光 */
const scope = self as DedicatedWorkerGlobalScope
const baker = createCloudBaker(), shapes = baker.shapes()
scope.postMessage({ shapes }, [shapes.far.buffer, shapes.sheet.buffer, shapes.noise.buffer])

scope.onmessage = (e: MessageEvent<{ key: string; sun: SunDir; whole: boolean }>): void => {
  const glow = baker.light(e.data.sun, e.data.whole)
  scope.postMessage({ key: e.data.key, glow }, [glow.buffer])
}
