// Voiceprint arithmetic, apart from campplus.ts: that file imports onnxruntime-web, and anything the page imports
// from it would pull the runtime (and a copy of its .wasm) into the page bundle. Only the speaker worker loads CAM++.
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
