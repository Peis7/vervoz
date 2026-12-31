// Opens the microphone (audio only, never the camera) and connects it to the resampling worklet. The worklet sends
// numbered 16 kHz chunks directly to the workers' ports; the page only receives a loudness level and the clock.
import workletUrl from './resampler.worklet.js?url';

/** What a worker receives from the worklet: 640 samples (40 ms) and the event-clock number of the first one. */
export interface NumberedChunk {
  first: number;
  pcm: Float32Array;
}

/** A worker that receives the microphone's sound. */
export type SinkName = 'asr' | 'speaker';

export interface Mic {
  stream: MediaStream;
  ctx: AudioContext;
  /** Sends the numbered sound to `port` too, replacing an earlier port with the same name. */
  addSink(name: SinkName, port: MessagePort): void;
  removeSink(name: SinkName): void;
  /** The event-clock number the next sample will get. */
  readonly nextSample: number;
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

/**
 * Opens the microphone. Its samples are numbered from `startSample`, which must be past every number used before
 * in this event (see nextStartSample).
 */
export async function openMic(
  opts: MicOptions,
  startSample: number,
  sinks: Partial<Record<SinkName, MessagePort>>,
  onPeak: (peak: number) => void,
): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia(micConstraints(opts));
  let ctx: AudioContext | null = null;
  let node: AudioWorkletNode;
  let next = startSample;
  try {
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule(workletUrl);
    const src = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'vervoz-resampler-16k', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      processorOptions: { startSample },
    });
    node.port.onmessage = (ev) => {
      next = ev.data.next;
      onPeak(ev.data.peak);
    };
    for (const [name, port] of Object.entries(sinks)) node.port.postMessage({ name, sink: port }, [port]);
    src.connect(node);
    if (ctx.state === 'suspended') await ctx.resume();
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close();
    throw err;
  }
  const c = ctx;
  const n = node;
  return {
    stream,
    ctx: c,
    addSink(name, port) {
      n.port.postMessage({ name, sink: port }, [port]);
    },
    removeSink(name) {
      n.port.postMessage({ unsink: name });
    },
    get nextSample() {
      return next;
    },
    close() {
      stream.getTracks().forEach((t) => t.stop());
      void c.close();
    },
  };
}

/**
 * Room left in the numbering when the microphone is reopened. The page learns the worklet's count a little late
 * (messages in flight), so a reopened microphone starts this far past the last number the page saw. The clock only
 * has to go forward; the gap is not sound.
 */
export const REOPEN_GAP_SAMPLES = 30 * 16000;

export function nextStartSample(lastSeenNext: number): number {
  return lastSeenNext + REOPEN_GAP_SAMPLES;
}
