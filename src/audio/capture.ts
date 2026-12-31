// Opens the microphone (audio only, never the camera) and connects it to the resampling worklet. The worklet sends
// 16 kHz chunks directly to `sink` (a port owned by the recognition worker); the page only receives a loudness level.
import workletUrl from './resampler.worklet.js?url';

export interface Mic {
  stream: MediaStream;
  ctx: AudioContext;
  close(): void;
}

/**
 * raw: without the browser's echo cancellation, noise suppression and gain control (the model was trained on raw
 * audio). Some setups only deliver sound with them on; the caller retries with raw = false.
 */
export async function openMic(raw: boolean, sink: MessagePort, onPeak: (peak: number) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
    video: false,
  });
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
