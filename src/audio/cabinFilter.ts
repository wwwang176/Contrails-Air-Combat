import { dbToGain } from './curves'

/**
 * # 座艙隔音
 *
 * 坐在座艙裡，外面的聲音高頻少、低頻多。用一階低通與原音照比例相加：從 `cornerHz` 開始緩緩往下
 * （每高一倍頻率約少 6 dB），掉到 `floorDb` 就停住，不會在某個頻率突然消失。
 *
 * 【兩條路可以直接相加】一階低通與原音的相位差不到 90 度，怎麼混都不會互相抵消，所以進出座艙只要
 * 漸變比例，中途不會有奇怪的音色。
 */
export interface CabinSound {
  /** 從哪個頻率開始往下，Hz */
  readonly cornerHz: number
  /** 高頻最多少多少，dB（負的） */
  readonly floorDb: number
  /** 180 Hz 以下加多少，dB */
  readonly bassDb: number
  /** 整體大小，dB */
  readonly gainDb: number
}

/** 低音加重的分界，Hz */
export const BASS_HZ = 180

export interface CabinFilter {
  readonly input: GainNode
  readonly output: GainNode
  /** `amount` 0 = 機外（原音）、1 = 座艙裡；`seconds` 是漸變多久 */
  set(amount: number, seconds: number): void
  dispose(): void
}

/** 一階低通的係數（雙線性轉換） */
export function firstOrder(ctx: BaseAudioContext, hz: number): IIRFilterNode {
  const k = Math.tan(Math.PI * Math.min(hz, ctx.sampleRate * 0.45) / ctx.sampleRate)
  return ctx.createIIRFilter([k / (1 + k), k / (1 + k)], [1, (k - 1) / (1 + k)])
}

export function createCabinFilter(ctx: BaseAudioContext, spec: CabinSound): CabinFilter {
  const input = ctx.createGain(), output = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain()
  const low = firstOrder(ctx, spec.cornerHz)
  const bass = ctx.createBiquadFilter()
  bass.type = 'lowshelf'
  bass.frequency.value = BASS_HZ
  bass.gain.value = 0
  wet.gain.value = 0
  input.connect(dry).connect(bass)
  input.connect(low).connect(wet).connect(bass)
  bass.connect(output)
  const floor = dbToGain(spec.floorDb)
  const ramp = (p: AudioParam, v: number, seconds: number): void => {
    const now = ctx.currentTime
    p.cancelScheduledValues(now)
    if (seconds <= 0) p.setValueAtTime(v, now)
    else p.setTargetAtTime(v, now, seconds / 3)
  }
  return {
    input, output,
    set(amount, seconds) {
      ramp(dry.gain, 1 - amount * (1 - floor), seconds)
      ramp(wet.gain, amount * (1 - floor), seconds)
      ramp(bass.gain, amount * spec.bassDb, seconds)
      ramp(output.gain, dbToGain(amount * spec.gainDb), seconds)
    },
    dispose() {
      for (const n of [input, dry, low, wet, bass, output]) n.disconnect()
    },
  }
}
