// Speaker worker: downloads and checks CAM++ and the onnxruntime-web .wasm, then computes voiceprints on one thread,
// apart from the caption worker so speaker work never slows captions down.
//
// So far (speaker build steps 1 and 2): the model, a speed check on generated noise, and the shared clock. Numbered
// microphone sound arrives straight from the worklet and is held only in a 30 s ring buffer, wiped when captions stop
// and gone when the worker ends. No voiceprint is made from it yet.
import type { NumberedChunk } from '../audio/capture';
import { FileError, fetchApproved } from '../tinyasr/integrity';
import approved from './approved-files.json';
import { CamPlus } from './campplus';
import type { FromSpeaker, ToSpeaker } from './protocol';
import { SampleRing } from './sample-ring';

export const MODEL_FILE = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx';
export const RUNTIME_FILE = 'ort-wasm-simd-threaded.wasm';
/** 1.5 s windows every 0.75 s (D26). */
const WINDOW = 24000;
const HOP_MS = 750;
/** At most the last 30 s of sound (D26). */
export const RING_SECONDS = 30;
const RATE = 16000;

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromSpeaker) => ctx.postMessage(m);

let cam: CamPlus | null = null;
let benchTimer: ReturnType<typeof setInterval> | null = null;
let busy = false;
const recent: number[] = [];
const ring = new SampleRing(RING_SECONDS * RATE);
let audioPort: MessagePort | null = null;

function onAudio(ev: MessageEvent<NumberedChunk>): void {
  const { first, pcm } = ev.data;
  ring.write(first, pcm);
  pcm.fill(0);
}

async function init(baseUrl: string): Promise<void> {
  const total = approved.files[MODEL_FILE].bytes + approved.files[RUNTIME_FILE].bytes;
  let runtimeLoaded = 0;
  let modelLoaded = 0;
  const progress = () => post({ type: 'progress', loaded: runtimeLoaded + modelLoaded, total });
  const [wasm, model] = await Promise.all([
    fetchApproved(baseUrl, RUNTIME_FILE, (l) => ((runtimeLoaded = l), progress()), fetch, approved.files),
    fetchApproved(baseUrl, MODEL_FILE, (l) => ((modelLoaded = l), progress()), fetch, approved.files),
  ]);
  cam = await CamPlus.create(wasm, model);
  post({ type: 'ready' });
}

function noise(): Float32Array {
  const x = new Float32Array(WINDOW);
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() - 0.5) * 0.1;
  return x;
}

async function benchOnce(): Promise<void> {
  if (!cam || busy) return;
  busy = true;
  try {
    const t0 = performance.now();
    await cam.embed(noise());
    recent.push(performance.now() - t0);
    if (recent.length > 8) recent.shift();
    post({ type: 'speed', ms: recent.reduce((a, b) => a + b, 0) / recent.length });
  } finally {
    busy = false;
  }
}

ctx.onmessage = (ev: MessageEvent<ToSpeaker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'init':
      init(m.baseUrl).catch((err) => {
        if (err instanceof FileError) post({ type: 'error', kind: err.kind, file: err.file, detail: err.message });
        else post({ type: 'error', kind: 'engine', detail: String(err) });
      });
      break;
    case 'audio-port':
      audioPort?.close();
      audioPort = m.port;
      audioPort.onmessage = onAudio;
      break;
    case 'clear':
      ring.clear();
      break;
    case 'check': {
      const before = Math.max(0, m.startSample - RATE / 2);
      // TinyASR's last end time can be one 40 ms step past the sound received so far.
      const end = Math.min(m.endSample, ring.span?.end ?? m.endSample);
      post({
        type: 'check',
        startSample: m.startSample,
        endSample: m.endSample,
        db: ring.levelDb(m.startSample, end),
        beforeDb: before < m.startSample ? ring.levelDb(before, m.startSample) : null,
      });
      break;
    }
    case 'bench':
      if (benchTimer) clearInterval(benchTimer);
      benchTimer = null;
      recent.length = 0;
      if (m.on) benchTimer = setInterval(() => void benchOnce(), HOP_MS);
      break;
  }
};
