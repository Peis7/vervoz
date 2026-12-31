// Recognition worker: downloads and checks the TinyASR files, then turns audio from the worklet into caption events.
// Audio arrives on a MessagePort straight from the AudioWorklet, so it never passes through the main thread. It goes
// through the level gate (which holds at most its fixed pre-roll), then waits in a bounded queue until the recognizer
// takes it. It is never stored or sent anywhere; the page only gets levels (numbers) back.
import { BoundedAudioQueue } from '../audio/bounded-queue';
import { LevelGate } from '../audio/gate';
import { TinyAsrEngine } from './engine';
import { FileError, fetchApproved, type ApprovedName } from './integrity';
import type { FromWorker, ToWorker } from './protocol';

const SAMPLE_RATE = 16000;
/** The most audio that may wait for the recognizer. Beyond it the oldest audio is dropped. */
export const MAX_QUEUED_SECONDS = 30;

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromWorker) => ctx.postMessage(m);

let engine: TinyAsrEngine | null = null;
let audioPort: MessagePort | null = null;
const queue = new BoundedAudioQueue(MAX_QUEUED_SECONDS * SAMPLE_RATE);
const gate = new LevelGate();
let drainScheduled = false;
let reportedDrop = 0;
// Speed over a sliding window: processing seconds and audio seconds.
let busySec = 0;
let audioSec = 0;

async function pickWasm(baseUrl: string, relaxed: ApprovedName, plain: ApprovedName): Promise<Uint8Array> {
  // A fingerprint failure is never a reason to try another file: it propagates and stops loading.
  const r = await fetchApproved(baseUrl, relaxed);
  if (WebAssembly.validate(r as BufferSource)) return r;
  return fetchApproved(baseUrl, plain);
}

async function init(baseUrl: string, threads: number): Promise<void> {
  post({ type: 'progress', stage: 'engine', loaded: 0, total: 1 });
  const wantThreads = threads > 1 && ctx.crossOriginIsolated && typeof SharedArrayBuffer === 'function';
  const [wasm, mtWasm, vad] = await Promise.all([
    pickWasm(baseUrl, 'tinyasr-relaxed.wasm', 'tinyasr.wasm'),
    wantThreads ? pickWasm(baseUrl, 'tinyasr-mt-relaxed.wasm', 'tinyasr-mt.wasm') : Promise.resolve(null),
    fetchApproved(baseUrl, 'silero_vad.onnx.gz'),
  ]);
  const model = await fetchApproved(baseUrl, 'en-es-it-pt.tzf.gz', (loaded, total) =>
    post({ type: 'progress', stage: 'model', loaded, total }),
  );
  const eng = await TinyAsrEngine.create({
    wasm,
    mtWasm,
    threads,
    spawnHelper: () => new Worker(new URL('./helper.worker.ts', import.meta.url), { type: 'module' }),
  });
  try {
    eng.loadModel(model, vad);
  } catch (err) {
    eng.dispose();
    throw err;
  }
  engine = eng;
  post({ type: 'ready', threads: eng.threads, langs: eng.langs() });
}

function onAudio(ev: MessageEvent<Float32Array>): void {
  const chunk = ev.data;
  if (!engine?.hasSession) {
    chunk.fill(0);
    return;
  }
  const gated = gate.process(chunk);
  chunk.fill(0);
  post({ type: 'level', frames: gated.frames, open: gated.open });
  if (gated.pcm.length) queue.push(gated.pcm);
  if (queue.dropped > reportedDrop) {
    post({ type: 'dropped', seconds: (queue.dropped - reportedDrop) / SAMPLE_RATE });
    reportedDrop = queue.dropped;
  }
  if (!drainScheduled) {
    drainScheduled = true;
    setTimeout(drain, 0);
  }
}

function drain(): void {
  drainScheduled = false;
  if (!engine?.hasSession || queue.samples === 0) return;
  const pcm = queue.takeAll();
  const t0 = performance.now();
  let events;
  try {
    events = engine.push(pcm);
  } catch (err) {
    post({ type: 'error', kind: 'session', detail: String(err) });
    return;
  } finally {
    pcm.fill(0);
  }
  if (events.length) post({ type: 'events', events });
  busySec += (performance.now() - t0) / 1000;
  audioSec += pcm.length / SAMPLE_RATE;
  if (audioSec >= 2) {
    post({ type: 'speed', rtf: busySec / audioSec });
    busySec = audioSec = 0;
  }
}

function stop(): void {
  gate.reset();
  queue.clear();
  reportedDrop = 0;
  busySec = audioSec = 0;
  if (engine?.hasSession) {
    const events = engine.finish();
    if (events.length) post({ type: 'events', events });
  }
  post({ type: 'stopped' });
}

ctx.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    switch (m.type) {
      case 'init':
        await init(m.baseUrl, m.threads);
        break;
      case 'audio-port':
        if (audioPort) audioPort.close();
        audioPort = m.port;
        audioPort.onmessage = onAudio;
        break;
      case 'start':
        if (!engine) throw new Error('engine not ready');
        if (engine.hasSession) {
          // A language change: finish the old session so its last words are kept, then start the new one.
          drain();
          const last = engine.finish();
          if (last.length) post({ type: 'events', events: last });
        }
        gate.reset();
        queue.clear();
        reportedDrop = 0;
        engine.startSession(m.lang);
        post({ type: 'started', lang: m.lang });
        break;
      case 'stop':
        stop();
        break;
      case 'gate':
        gate.configure(m.settings);
        break;
    }
  } catch (err) {
    if (err instanceof FileError) post({ type: 'error', kind: err.kind, file: err.file, detail: err.message });
    else post({ type: 'error', kind: m.type === 'init' ? 'engine' : 'session', detail: String(err) });
  }
};
