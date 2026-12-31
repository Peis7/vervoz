// Speaker worker: downloads and checks CAM++ and the onnxruntime-web .wasm, then matches voices on one thread, apart
// from the caption worker so speaker work never slows captions down. The work itself is in speaker-core.ts.
//
// Numbered microphone sound arrives straight from the worklet and is held only in a 30 s ring buffer, wiped when
// captions stop and gone when the worker ends. Voiceprints stay in this worker's memory; only speaker numbers,
// similarity scores and timings are sent to the page.
import type { NumberedChunk } from '../audio/capture';
import { FileError, fetchApproved } from '../tinyasr/integrity';
import approved from './approved-files.json';
import { CamPlus } from './campplus';
import type { FromSpeaker, ToSpeaker } from './protocol';
import { SpeakerCore } from './speaker-core';

export const MODEL_FILE = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx';
export const RUNTIME_FILE = 'ort-wasm-simd-threaded.wasm';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromSpeaker) => ctx.postMessage(m);

let core: SpeakerCore | null = null;
let audioPort: MessagePort | null = null;

async function init(baseUrl: string, firstNumber: number): Promise<void> {
  const total = approved.files[MODEL_FILE].bytes + approved.files[RUNTIME_FILE].bytes;
  let runtimeLoaded = 0;
  let modelLoaded = 0;
  const progress = () => post({ type: 'progress', loaded: runtimeLoaded + modelLoaded, total });
  const [wasm, model] = await Promise.all([
    fetchApproved(baseUrl, RUNTIME_FILE, (l) => ((runtimeLoaded = l), progress()), fetch, approved.files),
    fetchApproved(baseUrl, MODEL_FILE, (l) => ((modelLoaded = l), progress()), fetch, approved.files),
  ]);
  const cam = await CamPlus.create(wasm, model);
  core = new SpeakerCore(cam, post, firstNumber);
  post({ type: 'ready' });
}

function onAudio(ev: MessageEvent<NumberedChunk>): void {
  const { first, pcm } = ev.data;
  if (core) core.audio(first, pcm);
  else pcm.fill(0);
}

ctx.onmessage = (ev: MessageEvent<ToSpeaker>) => {
  const m = ev.data;
  switch (m.type) {
    case 'init':
      init(m.baseUrl, m.firstNumber).catch((err) => {
        if (err instanceof FileError) post({ type: 'error', kind: err.kind, file: err.file, detail: err.message });
        else post({ type: 'error', kind: 'engine', detail: String(err) });
      });
      break;
    case 'audio-port':
      audioPort?.close();
      audioPort = m.port;
      audioPort.onmessage = onAudio;
      break;
    case 'words':
      core?.words(m.spans);
      break;
    case 'enroll-start':
      core?.enrollStart(m.targetSeconds);
      break;
    case 'enroll-cancel':
      core?.enrollCancel();
      break;
    case 'delete-voice':
      core?.deleteVoice(m.number);
      break;
    case 'clear-voices':
      core?.clearVoices();
      break;
    case 'stop':
      core?.stop();
      break;
  }
};
