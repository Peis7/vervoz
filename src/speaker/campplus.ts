// CAM++ speaker embeddings with onnxruntime-web (WebAssembly, one thread, no proxy worker). The runtime's .wasm and
// the model are passed in as bytes that the caller has already checked against their approved fingerprints, so the
// runtime never fetches anything by itself.
import * as ort from 'onnxruntime-web/wasm';
import { fbank, NUM_BINS, subtractMean } from './fbank';

export const EMBEDDING_DIM = 192;

/** Scales `v` to length 1 in place and returns it. */
export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n);
  if (n > 0) for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

/** Cosine similarity: the dot product of two length-1 vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
}

export class CamPlus {
  private constructor(private session: ort.InferenceSession) {}

  static async create(wasmBinary: Uint8Array, model: Uint8Array): Promise<CamPlus> {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmBinary = wasmBinary as Uint8Array<ArrayBuffer>;
    ort.env.logLevel = 'error';
    const session = await ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return new CamPlus(session);
  }

  /** Features as the model expects them: fbank with the mean of each bin over `samples` removed. */
  static features(samples: Float32Array): { data: Float32Array; frames: number } {
    const f = fbank(samples);
    subtractMean(f.data, f.frames);
    return f;
  }

  /** The raw model output for precomputed features (not scaled). */
  async embedFeatures(data: Float32Array, frames: number): Promise<Float32Array> {
    const x = new ort.Tensor('float32', data, [1, frames, NUM_BINS]);
    const out = await this.session.run({ x });
    const e = out.embedding;
    const v = new Float32Array(e.data as Float32Array);
    e.dispose();
    x.dispose();
    return v;
  }

  /** A length-1 voiceprint of `samples` (16 kHz, -1..1). The features are zeroed afterwards. */
  async embed(samples: Float32Array): Promise<Float32Array> {
    const f = CamPlus.features(samples);
    try {
      return normalize(await this.embedFeatures(f.data, f.frames));
    } finally {
      f.data.fill(0);
    }
  }

  async dispose(): Promise<void> {
    await this.session.release();
  }
}
