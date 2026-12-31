// Speaker worker: downloads and checks CAM++ and the onnxruntime-web .wasm, then computes voiceprints on one thread,
// apart from the caption worker so speaker work never slows captions down.
//
// Step 1 of the speaker build order: the model and a speed check only. No microphone sound reaches this worker yet.
import { FileError, fetchApproved } from '../tinyasr/integrity';
import approved from './approved-files.json';
import { CamPlus } from './campplus';
import type { FromSpeaker, ToSpeaker } from './protocol';

export const MODEL_FILE = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx';
export const RUNTIME_FILE = 'ort-wasm-simd-threaded.wasm';
/** 1.5 s windows every 0.75 s (D26). */
const WINDOW = 24000;
const HOP_MS = 750;

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromSpeaker) => ctx.postMessage(m);

let cam: CamPlus | null = null;
let benchTimer: ReturnType<typeof setInterval> | null = null;
let busy = false;
const recent: number[] = [];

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
    case 'bench':
      if (benchTimer) clearInterval(benchTimer);
      benchTimer = null;
      recent.length = 0;
      if (m.on) benchTimer = setInterval(() => void benchOnce(), HOP_MS);
      break;
  }
};
