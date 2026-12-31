// Kaldi-style log mel filter bank features, as CAM++ (3D-Speaker) was trained on: the defaults of
// torchaudio.compliance.kaldi.fbank and kaldi-native-fbank with 80 bins and no dither.
//
//   16 kHz, 25 ms frames (400 samples) every 10 ms (160), snip_edges (only whole frames), remove DC offset,
//   pre-emphasis 0.97, Povey window, 512-point FFT, power spectrum, 80 triangular mel bins from 20 Hz to 8 kHz,
//   natural log floored at float32 epsilon. Samples are floats in -1..1 (the model's normalize_samples = 1).
//
// tests/campplus-reference.test.ts compares this with kaldi-native-fbank on the same recordings.

export const SAMPLE_RATE = 16000;
export const FRAME_LENGTH = 400;
export const FRAME_SHIFT = 160;
export const NUM_BINS = 80;
const FFT_SIZE = 512;
const PREEMPH = 0.97;
const LOW_FREQ = 20;
const HIGH_FREQ = SAMPLE_RATE / 2;
const LOG_FLOOR = 1.1920928955078125e-7; // float32 epsilon, as Kaldi

/** Number of whole frames in `n` samples (snip_edges). */
export function frameCount(n: number): number {
  return n < FRAME_LENGTH ? 0 : 1 + Math.floor((n - FRAME_LENGTH) / FRAME_SHIFT);
}

const mel = (f: number) => 1127 * Math.log(1 + f / 700);

const POVEY = (() => {
  const w = new Float64Array(FRAME_LENGTH);
  const a = (2 * Math.PI) / (FRAME_LENGTH - 1);
  for (let i = 0; i < FRAME_LENGTH; i++) w[i] = Math.pow(0.5 - 0.5 * Math.cos(a * i), 0.85);
  return w;
})();

/** For each mel bin: the first FFT bin it covers and its weights (Kaldi's MelBanks, not HTK-compatible). */
const MEL_BANKS = (() => {
  const half = FFT_SIZE / 2; // Kaldi uses bins 0..255; the Nyquist bin is left out
  const binWidth = SAMPLE_RATE / FFT_SIZE;
  const lo = mel(LOW_FREQ);
  const delta = (mel(HIGH_FREQ) - lo) / (NUM_BINS + 1);
  const banks: { first: number; weights: Float64Array }[] = [];
  for (let b = 0; b < NUM_BINS; b++) {
    const left = lo + b * delta;
    const center = left + delta;
    const right = center + delta;
    let first = -1;
    let last = -1;
    const w = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      const m = mel(binWidth * i);
      if (m > left && m < right) {
        w[i] = m <= center ? (m - left) / (center - left) : (right - m) / (right - center);
        if (first < 0) first = i;
        last = i;
      }
    }
    banks.push({ first, weights: w.slice(first, last + 1) });
  }
  return banks;
})();

// Radix-2 FFT tables for FFT_SIZE.
const BITREV = (() => {
  const r = new Uint16Array(FFT_SIZE);
  const bits = Math.log2(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    let x = i;
    let y = 0;
    for (let b = 0; b < bits; b++) {
      y = (y << 1) | (x & 1);
      x >>= 1;
    }
    r[i] = y;
  }
  return r;
})();
const COS = new Float64Array(FFT_SIZE / 2).map((_, i) => Math.cos((-2 * Math.PI * i) / FFT_SIZE));
const SIN = new Float64Array(FFT_SIZE / 2).map((_, i) => Math.sin((-2 * Math.PI * i) / FFT_SIZE));

function fftInPlace(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = BITREV[i];
    if (j > i) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let start = 0; start < FFT_SIZE; start += size) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step];
        const s = SIN[k * step];
        const a = start + k;
        const b = a + half;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Features of `samples` as a row-major [frames x 80] array. Work buffers are reused and zeroed; no sound is kept.
 */
export function fbank(samples: Float32Array): { data: Float32Array; frames: number } {
  const frames = frameCount(samples.length);
  const data = new Float32Array(frames * NUM_BINS);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const frame = new Float64Array(FRAME_LENGTH);
  const power = new Float64Array(FFT_SIZE / 2);

  for (let f = 0; f < frames; f++) {
    const off = f * FRAME_SHIFT;
    let mean = 0;
    for (let i = 0; i < FRAME_LENGTH; i++) mean += (frame[i] = samples[off + i]);
    mean /= FRAME_LENGTH;
    for (let i = 0; i < FRAME_LENGTH; i++) frame[i] -= mean;
    for (let i = FRAME_LENGTH - 1; i > 0; i--) frame[i] -= PREEMPH * frame[i - 1];
    frame[0] -= PREEMPH * frame[0];
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FRAME_LENGTH; i++) re[i] = frame[i] * POVEY[i];
    fftInPlace(re, im);
    for (let i = 0; i < FFT_SIZE / 2; i++) power[i] = re[i] * re[i] + im[i] * im[i];
    const row = f * NUM_BINS;
    for (let b = 0; b < NUM_BINS; b++) {
      const { first, weights } = MEL_BANKS[b];
      let e = 0;
      for (let i = 0; i < weights.length; i++) e += weights[i] * power[first + i];
      data[row + b] = Math.log(Math.max(e, LOG_FLOOR));
    }
  }
  frame.fill(0);
  re.fill(0);
  im.fill(0);
  return { data, frames };
}

/** Subtracts the mean of each bin over all frames (the model's feature_normalize_type = global-mean). */
export function subtractMean(data: Float32Array, frames: number): void {
  if (frames === 0) return;
  for (let b = 0; b < NUM_BINS; b++) {
    let m = 0;
    for (let f = 0; f < frames; f++) m += data[f * NUM_BINS + b];
    m /= frames;
    for (let f = 0; f < frames; f++) data[f * NUM_BINS + b] -= m;
  }
}
