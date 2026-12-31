// Opens the microphone (audio only, never the camera) and connects it to the resampling worklet. The worklet sends
// 16 kHz chunks directly to `sink` (a port owned by the recognition worker); the page only receives a loudness level.
import workletUrl from './resampler.worklet.js?url';

export interface Mic {
  stream: MediaStream;
  ctx: AudioContext;
  close(): void;
}

export interface MicOptions {
  /**
   * Without the browser's echo cancellation (the model was trained on raw audio). Some setups only deliver sound with
   * it on; the caller retries with raw = false.
   */
  raw: boolean;
  /** The browser's noise suppression, as a setting to compare. */
  noiseSuppression: boolean;
}

/** Automatic gain control is always off: it raises distant voices and room noise, which defeats the level gate. */
export function micConstraints({ raw, noiseSuppression }: MicOptions): MediaStreamConstraints {
  return {
    audio: { echoCancellation: !raw, noiseSuppression, autoGainControl: false },
    video: false,
  };
}

export async function openMic(opts: MicOptions, sink: MessagePort, onPeak: (peak: number) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia(micConstraints(opts));
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule(workletUrl);
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'vervoz-resampler-16k', { numberOfInputs: 1, numberOfOutputs: 0 });
    node.port.onmessage = (ev) => onPeak(ev.data.peak);
    node.port.postMessage({ sink }, [sink]);
    src.connect(node);
    if (ctx.state === 'suspended') await ctx.resume();
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close();
    throw err;
  }
  const c = ctx;
  return {
    stream,
    ctx: c,
    close() {
      stream.getTracks().forEach((t) => t.stop());
      void c.close();
    },
  };
}
