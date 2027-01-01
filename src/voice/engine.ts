// Our own small interface around the voice engine (VOICE.md V47: load, speak, stop, dispose), so it can be replaced.
//
// The package gets only files we have checked. Each file is downloaded from our own site and its SHA-256 checked
// before the package sees it: the model, tokenizer and engine builds as blob: URLs of the checked bytes, the config
// from our own code, and the voice as bytes. Its own cache is off (it would save files without checking them), its
// fallback .wasm paths point nowhere (see vite.config.ts), and without a `model` it would download from Hugging Face,
// so one is always passed. It runs in its own worker, on the CPU, on the threads asked for.
//
// Sound is handed to the caller chunk by chunk (`stream()`, never `synthWav()`), to be played from memory and
// dropped. Nothing here saves, sends or logs text or sound.
import { PhononTTS } from 'phonon-tts';
import { fetchApproved } from '../tinyasr/integrity';
import { engineFiles, hasRelaxedSimd, POCKET_CONFIG, VOICE_FILES, VOICE_MODELS, type VoiceLang } from './manifest';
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
  voice: string;
  threads: number;
  baseUrl: string;
  onFile?: (t: FileTiming) => void;
}

export class VoiceEngine {
  private current: { cancel(): void } | null = null;

  private constructor(
    private tts: PhononTTS | null,
    private readonly voice: string,
    readonly info: LoadInfo,
  ) {}

  static async load(opts: LoadOptions): Promise<VoiceEngine> {
    const spec = VOICE_MODELS[opts.lang];
    const voiceFile = spec.voices[opts.voice];
    if (!voiceFile) throw new Error(`no voice ${opts.voice} for ${opts.lang}`);
    const relaxed = hasRelaxedSimd();
    const builds = engineFiles(relaxed);
    const files: FileTiming[] = [];
    const urls: string[] = [];

    const checked = async (name: string): Promise<Uint8Array> => {
      const t0 = performance.now();
      const bytes = await fetchApproved(opts.baseUrl, name, undefined, fetch, VOICE_FILES);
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
      const voiceBytes = await checked(voiceFile);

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
      await tts.addVoice(opts.voice, voiceBytes);
      const info: LoadInfo = {
        files,
        startMs: performance.now() - t0,
        threads: tts.threads,
        threadsReason: tts.threadsReason,
        sampleRate: tts.sampleRate,
        relaxedSimd: relaxed,
      };
      return new VoiceEngine(tts, opts.voice, info);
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
  async speak(text: string, onSound: (pcm: Float32Array) => void): Promise<SpeakResult> {
    if (!this.tts) throw new Error('disposed');
    const t0 = performance.now();
    const stream = this.tts.stream(text, { voice: this.voice });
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
