// A thin wrapper around TinyASR's WebAssembly C API (include/tinyasr.h at the pinned commit). Ported from the
// library's web demo (web/index.html), without its file transcription, language replay and kept recording.
// Runs in a Web Worker in the app, and in Node for tests.

export interface Word {
  text: string;
  start: number;
  end?: number;
  /** Joined to the previous word without a space. */
  join?: boolean;
  /**
   * The same times on the shared event clock (D25), as sample numbers. `start` and `end` above are seconds from the
   * start of the TinyASR session; these are added by the caption worker.
   */
  startSample?: number;
  endSample?: number;
  /**
   * The speaker's name on a committed word, filled in once by the page (word-labels.ts): a speaker number,
   * 'unknown', or null for no name. Undefined while it is not decided.
   */
  speaker?: number | 'unknown' | null;
}

export type AsrEvent =
  | { type: 'commit'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'eou'; at: number; p: number; atSample?: number }
  | { type: 'replace'; words: Word[] };

/** Starts one helper thread. The app uses a module worker running helper.worker.ts. */
export type HelperFactory = () => Worker;

export interface EngineOptions {
  /** Single-thread build (required: the fallback). */
  wasm: Uint8Array;
  /** Threaded build; used only when threads > 1 and the page is cross-origin isolated. */
  mtWasm?: Uint8Array | null;
  threads?: number;
  spawnHelper?: HelperFactory;
}

/** Beam width of the full-context passes: 1 is greedy, as in the demo (beam 4 is about 20% slower in wasm). */
const BEAM = 1;
const SPIN = 2000;
const STACK = 1 << 20;

type Exports = Record<string, any>;

export class TinyAsrEngine {
  private constructor(
    private readonly x: Exports,
    private readonly memory: WebAssembly.Memory,
    /** Helper threads (0 = single thread). */
    readonly helpers: Worker[],
  ) {}

  private models = 0;
  private session = 0;

  get threads(): number {
    return this.helpers.length + 1;
  }

  static async create(opts: EngineOptions): Promise<TinyAsrEngine> {
    const now = () => performance.now() / 1000;
    const threads = opts.threads ?? 1;
    const canThread =
      !!opts.mtWasm &&
      threads > 1 &&
      !!opts.spawnHelper &&
      (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true &&
      typeof SharedArrayBuffer === 'function';

    if (canThread) {
      try {
        return await createThreaded(opts.mtWasm!, threads, opts.spawnHelper!, now);
      } catch (err) {
        console.warn('tinyasr: threads failed, using one thread', err);
      }
    }
    const mod = await WebAssembly.compile(opts.wasm as BufferSource);
    const inst = await WebAssembly.instantiate(mod, { env: { now } });
    const x = inst.exports as Exports;
    return new TinyAsrEngine(x, x.memory as WebAssembly.Memory, []);
  }

  private mem(): Uint8Array {
    return new Uint8Array(this.memory.buffer);
  }

  private str(p: number): string | null {
    if (!p) return null;
    const m = this.mem();
    let e = p;
    while (m[e]) e++;
    return new TextDecoder().decode(m.slice(p, e));
  }

  private put(b: Uint8Array): [number, number] {
    const p = this.x.tinyasr_alloc(b.length);
    this.mem().set(b, p);
    return [p, b.length];
  }

  private free([p, n]: [number, number]): void {
    this.x.tinyasr_dealloc(p, n);
  }

  /** Loads a recognizer (.tzf, unpacked) and Silero VAD (.onnx, unpacked). Both are copied into the engine. */
  loadModel(asr: Uint8Array, vad: Uint8Array): void {
    if (this.models) throw new Error('a model is already loaded');
    const a = this.put(asr);
    const v = this.put(vad);
    const err = this.x.tinyasr_alloc(256);
    this.mem()[err] = 0;
    const m = this.x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
    this.free(a);
    this.free(v);
    const e = this.str(err);
    this.x.tinyasr_dealloc(err, 256);
    if (!m) throw new Error(e || 'could not load the model');
    if (this.helpers.length) {
      this.x.tinyasr_set_parallel_for(m, this.x.tinyasr_web_parallel_for(), 0, this.helpers.length + 1);
    }
    this.models = m;
  }

  langs(): string[] {
    const n = this.x.tinyasr_lang_count(this.models);
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(this.str(this.x.tinyasr_lang(this.models, i))!);
    return out;
  }

  get hasSession(): boolean {
    return this.session !== 0;
  }

  /** Starts a live session in exactly one language. Any running session is dropped first. */
  startSession(lang: string): void {
    this.dropSession();
    const l = this.put(new TextEncoder().encode(lang + '\0'));
    const err = this.x.tinyasr_alloc(512);
    this.mem()[err] = 0;
    const s = this.x.tinyasr_session_new(this.models, l[0], this.x.tinyasr_clock(), BEAM, 0, err, 512);
    const e = this.str(err);
    this.free(l);
    this.x.tinyasr_dealloc(err, 512);
    if (!s) throw new Error(e || 'could not start recognition');
    this.session = s;
  }

  /** Feeds 16 kHz mono audio. The engine's copy is zeroed after use. */
  push(pcm: Float32Array): AsrEvent[] {
    if (!this.session || pcm.length === 0) return [];
    const bytes = pcm.length * 4;
    const p = this.x.tinyasr_alloc(bytes);
    const view = new Float32Array(this.memory.buffer, p, pcm.length);
    view.set(pcm);
    try {
      return JSON.parse(this.str(this.x.tinyasr_session_push(this.session, p, pcm.length)) || '[]');
    } finally {
      new Float32Array(this.memory.buffer, p, pcm.length).fill(0);
      this.x.tinyasr_dealloc(p, bytes);
    }
  }

  /** Ends the session and returns its last events. */
  finish(): AsrEvent[] {
    if (!this.session) return [];
    const ev = JSON.parse(this.str(this.x.tinyasr_session_finish(this.session)) || '[]');
    this.dropSession();
    return ev;
  }

  dropSession(): void {
    if (this.session) {
      this.x.tinyasr_session_free(this.session);
      this.session = 0;
    }
  }

  dispose(): void {
    this.dropSession();
    if (this.models) {
      this.x.tinyasr_free(this.models);
      this.models = 0;
    }
    for (const w of this.helpers) w.terminate();
    this.helpers.length = 0;
  }

  static fromParts(x: Exports, memory: WebAssembly.Memory, helpers: Worker[]): TinyAsrEngine {
    return new TinyAsrEngine(x, memory, helpers);
  }
}

// Threads, as in the demo: the module runs on shared memory; helpers run their share of every parallel step. The
// calling thread publishes each step in a small shared control block and takes tasks too.
async function createThreaded(
  mtWasm: Uint8Array,
  threads: number,
  spawnHelper: HelperFactory,
  now: () => number,
): Promise<TinyAsrEngine> {
  // Same limits as the build: 64 MiB at start, up to 1 GiB.
  const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
  // step, n, next task, helpers done, task, ctx
  const ctl = new Int32Array(new SharedArrayBuffer(64));
  let runTask: ((task: number, ctx: number, i: number) => void) | null = null;
  let helperCount = 0;

  const parallel_for = (n: number, task: number, ctx: number) => {
    ctl[1] = n;
    ctl[4] = task;
    ctl[5] = ctx;
    Atomics.store(ctl, 2, 0);
    Atomics.store(ctl, 3, 0);
    Atomics.add(ctl, 0, 1);
    Atomics.notify(ctl, 0);
    for (;;) {
      const i = Atomics.add(ctl, 2, 1);
      if (i >= n) break;
      runTask!(task, ctx, i);
    }
    for (let k = 0, done; (done = Atomics.load(ctl, 3)) < helperCount; k++) {
      if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
    }
  };

  const mod = await WebAssembly.compile(mtWasm as BufferSource);
  const inst = await WebAssembly.instantiate(mod, { env: { memory, now, parallel_for } });
  const x = inst.exports as Exports;
  runTask = x.tinyasr_web_task;
  if (!runTask) throw new Error('not a threaded build');

  const helpers: Worker[] = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let up = 0;
      timeout = setTimeout(() => reject(new Error('helper startup timed out')), 10000);
      for (let k = 1; k < threads; k++) {
        const w = spawnHelper();
        helpers.push(w);
        w.onerror = (e) => {
          e.preventDefault();
          reject(new Error('helper failed: ' + e.message));
        };
        w.onmessage = () => {
          if (++up === threads - 1) resolve();
        };
        w.postMessage({
          mod,
          name: 'tinyasr',
          memory,
          ctl,
          top: x.tinyasr_alloc(STACK) + STACK,
          tls: x.tinyasr_alloc(x.__tls_size.value),
          spin: SPIN,
        });
      }
    });
  } catch (err) {
    helpers.forEach((w) => w.terminate());
    throw err;
  } finally {
    clearTimeout(timeout);
  }
  for (const w of helpers) w.onerror = w.onmessage = null;
  helperCount = helpers.length;
  return TinyAsrEngine.fromParts(x, memory, helpers);
}
