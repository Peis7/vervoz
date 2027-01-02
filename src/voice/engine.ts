// Our own small interface around the voice engine (VOICE.md V47: load, speak, stop, dispose), so it can be replaced.
//
// The package gets only files we have checked. Each file is read from the saved files (or downloaded from our own
// site) and its SHA-256 checked before the package sees it: the model, tokenizer and engine builds as blob: URLs of the checked bytes, the config
// from our own code, and the voice as bytes. Its own cache is off (it would save files without checking them), its
// fallback .wasm paths point nowhere (see vite.config.ts), and without a `model` it would download from Hugging Face,
// so one is always passed. It runs in its own worker, on the CPU, on the threads asked for.
//
// Sound is handed to the caller chunk by chunk (`stream()`, never `synthWav()`), to be played from memory and
// dropped. Nothing here saves, sends or logs text or sound.
import { PhononTTS } from 'phonon-tts';
import { fetchApproved } from '../tinyasr/integrity';
import { engineFiles, hasRelaxedSimd, POCKET_CONFIG, VOICE_FILES, VOICE_MODELS, type VoiceLang, type VoiceName } from './manifest';
import workerUrl from './voice.worker.ts?worker&url';

export interface FileTiming {
  name: string;
  bytes: number;
  /** Download from our site and fingerprint check. */
  ms: number;
}

export interface LoadInfo {
  files: FileTiming[];
  /** Starting the engine: worker, .wasm, model and voice. */
  startMs: number;
  threads: number;
  threadsReason: string;
  sampleRate: number;
  relaxedSimd: boolean;
}

export interface SpeakResult {
  /** From the request to the first piece of sound. */
  firstSoundMs: number | null;
  /** From the request to the last piece of sound. */
  totalMs: number;
  /** Length of the sound made. */
  audioSeconds: number;
  cancelled: boolean;
}

export interface LoadOptions {
  lang: VoiceLang;
  /** Voices to load; the first is the default for `speak`. */
  voices: VoiceName[];
  threads: number;
  /**
   * Where the checked bytes come from: saved files read back and checked again (the app, VOICE.md step 3), or, by
   * default, a download from `baseUrl` checked in memory and not saved (the step 1 test).
   */
  read?: (name: string) => Promise<Uint8Array>;
  baseUrl?: string;
  onFile?: (t: FileTiming) => void;
}

export class VoiceEngine {
  private current: { cancel(): void } | null = null;

  private constructor(
    private tts: PhononTTS | null,
    readonly voices: VoiceName[],
    readonly info: LoadInfo,
  ) {}

  static async load(opts: LoadOptions): Promise<VoiceEngine> {
    const spec = VOICE_MODELS[opts.lang];
    const voiceFiles = opts.voices.map((v) => {
      const f = spec.voices[v];
      if (!f) throw new Error(`no voice ${v} for ${opts.lang}`);
      return [v, f] as const;
    });
    const relaxed = hasRelaxedSimd();
    const builds = engineFiles(relaxed);
    const files: FileTiming[] = [];
    const urls: string[] = [];

    const checked = async (name: string): Promise<Uint8Array> => {
      const t0 = performance.now();
      const bytes = opts.read
        ? await opts.read(name)
        : await fetchApproved(opts.baseUrl ?? '/voice/', name, undefined, fetch, VOICE_FILES);
      const t = { name, bytes: bytes.length, ms: performance.now() - t0 };
      files.push(t);
      opts.onFile?.(t);
      return bytes;
    };
    const blobUrl = (bytes: Uint8Array | string, type: string) => {
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
      urls.push(url);
      return url;
    };

    let tts: PhononTTS | null = null;
    try {
      const threaded = blobUrl(await checked(builds.threaded), 'application/wasm');
      const single = blobUrl(await checked(builds.single), 'application/wasm');
      const tokenizer = blobUrl(await checked(spec.tokenizer), 'application/json');
      const config = blobUrl(JSON.stringify(POCKET_CONFIG), 'application/json');
      const weights = blobUrl(await checked(spec.model), 'application/octet-stream');
      const voiceBytes: (readonly [VoiceName, Uint8Array])[] = [];
      for (const [v, f] of voiceFiles) voiceBytes.push([v, await checked(f)]);

      const t0 = performance.now();
      tts = await PhononTTS.load({
        // Numbers, times and prices are written out by our own code (V38), so the engine rewrites nothing.
        lang: opts.lang,
        rewrites: 'none',
        quant: 'q8',
        device: 'cpu',
        threads: opts.threads,
        cache: false,
        workerUrl,
        model: { weights: { q8: weights }, tokenizer, config, voices: {} },
        voices: [],
        ...(relaxed ? { wasmUrl: single, threadsWasmUrl: threaded } : { simdWasmUrl: single, threadsSimdWasmUrl: threaded }),
      });
      for (const [v, bytes] of voiceBytes) await tts.addVoice(v, bytes);
      const info: LoadInfo = {
        files,
        startMs: performance.now() - t0,
        threads: tts.threads,
        threadsReason: tts.threadsReason,
        sampleRate: tts.sampleRate,
        relaxedSimd: relaxed,
      };
      return new VoiceEngine(tts, opts.voices, info);
    } catch (err) {
      tts?.dispose();
      throw err;
    } finally {
      // The worker has its own copies now.
      for (const u of urls) URL.revokeObjectURL(u);
    }
  }

  /**
   * Speaks one sentence. `onSound` gets each piece of sound (mono, at `info.sampleRate`) as soon as it is made; the
   * caller plays it from memory. Resolves when the sentence is done or stopped.
   */
  async speak(text: string, onSound: (pcm: Float32Array) => void, voice: VoiceName = this.voices[0]): Promise<SpeakResult> {
    if (!this.tts) throw new Error('disposed');
    if (!this.voices.includes(voice)) throw new Error('voice not loaded');
    const t0 = performance.now();
    const stream = this.tts.stream(text, { voice });
    let cancelled = false;
    this.current = { cancel: () => ((cancelled = true), stream.cancel()) };
    let first: number | null = null;
    let samples = 0;
    let last = t0;
    try {
      for await (const pcm of stream) {
        last = performance.now();
        first ??= last - t0;
        samples += pcm.length;
        onSound(pcm);
      }
      await stream.done.catch(() => undefined);
    } finally {
      this.current = null;
    }
    return { firstSoundMs: first, totalMs: last - t0, audioSeconds: samples / this.info.sampleRate, cancelled };
  }

  /** Stops the sentence being made. Sound already handed out is the player's to stop. */
  stop(): void {
    this.current?.cancel();
  }

  /** Ends the worker, which returns all its memory. */
  dispose(): void {
    this.stop();
    this.tts?.dispose();
    this.tts = null;
  }
}
