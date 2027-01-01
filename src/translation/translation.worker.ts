// Translation worker: downloads and checks the Bergamot engine and the packages of the current language pair, then
// translates text sent by the page. It runs apart from TinyASR and CAM++ (T60). Text stays in this worker's memory
// only while it is translated; it is never stored, sent or logged, and error reports never include it (T64).
import { FileError, fetchApproved } from '../tinyasr/integrity';
import { BergamotEngine, type DirectionFiles } from './bergamot';
import { DIRECTIONS, ENGINE_FILE, TRANSLATION_FILES, type Direction } from './manifest';
import type { FromTranslation, LoadTiming, ToTranslation } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromTranslation) => ctx.postMessage(m);

let baseUrl = '';
let engine: BergamotEngine | null = null;
let route: string[] = [];
/** Waiting translations. Each runs in its own task, so a `cancel` can arrive in between. */
let queue: { id: number; text: string; route?: string[] }[] = [];
let pumping = false;

const fetchFile = (name: string, onProgress?: (loaded: number) => void) =>
  fetchApproved(baseUrl, name, onProgress && ((l) => onProgress(l)), fetch, TRANSLATION_FILES);

async function init(url: string): Promise<void> {
  baseUrl = url;
  const t0 = performance.now();
  const wasm = await fetchFile(ENGINE_FILE);
  const t1 = performance.now();
  engine = await BergamotEngine.create(wasm);
  post({ type: 'ready', engine: { fetchMs: t1 - t0, buildMs: performance.now() - t1, bytes: wasm.byteLength } });
}

async function fetchDirection(d: Direction, onProgress: (loaded: number) => void): Promise<DirectionFiles> {
  const loaded: Record<string, number> = {};
  const progress = (name: string) => (l: number) => {
    loaded[name] = l;
    onProgress(Object.values(loaded).reduce((a, b) => a + b, 0));
  };
  const get = (role: string) => {
    const f = d.files.find((x) => x.role === role);
    if (!f) throw new Error(`${d.id}: no ${role} file`);
    return fetchFile(f.name, progress(f.name));
  };
  const hasPair = d.files.some((f) => f.role === 'srcvocab');
  const [model, lex, ...vocabs] = await Promise.all([
    get('model'),
    get('lex'),
    ...(hasPair ? [get('srcvocab'), get('trgvocab')] : [get('vocab')]),
  ]);
  return { model, lex, vocabs };
}

async function load(wanted: string[]): Promise<void> {
  const eng = engine;
  if (!eng) throw new Error('engine not ready');
  const dirs = wanted.map((id) => {
    const d = DIRECTIONS.find((x) => x.id === id);
    if (!d) throw new FileError('unapproved', id, 'not in the list of approved packages');
    return d;
  });
  for (const id of eng.loaded()) if (!wanted.includes(id)) eng.unload(id);
  const missing = dirs.filter((d) => !eng.loaded().includes(d.id));
  const total = missing.reduce((n, d) => n + d.files.reduce((m, f) => m + f.bytes, 0), 0);
  const done: Record<string, number> = {};
  const progress = (id: string) => (l: number) => {
    done[id] = l;
    post({ type: 'progress', loaded: Object.values(done).reduce((a, b) => a + b, 0), total });
  };
  const timings: Record<string, LoadTiming> = {};
  // One direction at a time: peak memory stays at one package of unpacked bytes.
  for (const d of missing) {
    const t0 = performance.now();
    const files = await fetchDirection(d, progress(d.id));
    const t1 = performance.now();
    eng.load(d.id, files);
    timings[d.id] = {
      fetchMs: t1 - t0,
      buildMs: performance.now() - t1,
      bytes: d.files.reduce((n, f) => n + f.bytes, 0),
    };
  }
  route = wanted;
  post({ type: 'loaded', route, timings });
}

function pump(): void {
  const job = queue.shift();
  if (!job) {
    pumping = false;
    return;
  }
  try {
    if (!engine) throw new Error('engine not ready');
    const t0 = performance.now();
    const text = engine.translate(job.route ?? route, job.text);
    post({ type: 'result', id: job.id, text, ms: performance.now() - t0 });
  } catch (err) {
    // The message of an engine error could quote its input; report only that it failed.
    post({ type: 'error', kind: 'translate', id: job.id, detail: err instanceof Error ? err.name : 'error' });
  }
  setTimeout(pump, 0);
}

const reportError = (err: unknown) => {
  if (err instanceof FileError) post({ type: 'error', kind: err.kind, file: err.file, detail: err.message });
  else post({ type: 'error', kind: 'engine', detail: String(err) });
};

ctx.onmessage = (ev: MessageEvent<ToTranslation>) => {
  const m = ev.data;
  switch (m.type) {
    case 'init':
      init(m.baseUrl).catch(reportError);
      break;
    case 'load':
      load(m.route).catch(reportError);
      break;
    case 'translate':
      queue.push({ id: m.id, text: m.text, route: m.route });
      if (!pumping) {
        pumping = true;
        setTimeout(pump, 0);
      }
      break;
    case 'cancel':
      queue = [];
      break;
    case 'memory':
      post({ type: 'memory', heapBytes: engine?.heapBytes() ?? 0 });
      break;
  }
};
