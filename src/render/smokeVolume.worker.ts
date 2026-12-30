/// <reference lib="webworker" />
import { prepareVolumeData } from './smokeVolumeData'

/** 收到資料夾的網址就去備資料；備不成回傳 `null`，由主執行緒改用平面的煙 */
const scope = self as DedicatedWorkerGlobalScope

scope.onmessage = async (e: MessageEvent<string>): Promise<void> => {
  try {
    const d = await prepareVolumeData(e.data)
    scope.postMessage(d, [d.density.buffer, d.light.buffer, d.filled.buffer, d.tallDensity.buffer, d.tallLight.buffer, d.tallFilled.buffer, d.noise.buffer])
  } catch {
    scope.postMessage(null)
  }
}
