// Compares the app's CAM++ path (TypeScript features + onnxruntime-web) with the Python reference
// (kaldi-native-fbank + onnxruntime) on the same synthetic recordings. A small feature mismatch ruins accuracy with no
// error, so voiceprints must agree with cosine similarity above 0.99.
//
// Skipped unless the model is in public/speaker/, espeak-ng and ffmpeg are installed, and a Python with
// kaldi-native-fbank and onnxruntime is available (set VERVOZ_PYTHON to its path). Sound only passes through pipes;
// nothing is written to disk.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CamPlus, cosine, normalize } from '../src/speaker/campplus';
import { NUM_BINS } from '../src/speaker/fbank';

const dir = new URL('../public/speaker/', import.meta.url);
const MODEL = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx';
const WASM = 'ort-wasm-simd-threaded.wasm';
const haveFiles = [MODEL, WASM].every((n) => existsSync(new URL(n, dir)));
const python = process.env.VERVOZ_PYTHON ?? 'python3';
const havePython = spawnSync(python, ['-c', 'import kaldi_native_fbank, onnxruntime, numpy']).status === 0;
const haveTools = spawnSync('espeak-ng', ['--version']).status === 0 && spawnSync('ffmpeg', ['-version']).status === 0;

function speech(voice: string, text: string): Float32Array {
  const wav = spawnSync('espeak-ng', ['-v', voice, '-s', '150', '--stdout', text]).stdout;
  const raw = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], {
    input: wav,
    maxBuffer: 64 << 20,
  }).stdout as Buffer;
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

/** Deterministic noise, so the recordings are not all clean. */
function addNoise(x: Float32Array, level: number): Float32Array {
  let s = 12345;
  return x.map((v) => {
    s = (s * 1103515245 + 12345) >>> 0;
    return v + level * (s / 2 ** 32 - 0.5);
  });
}

interface Ref {
  frames: number;
  features: number[];
  embedding: number[];
}

function reference(samples: Float32Array, windows: [number, number][]): Ref[] {
  const res = spawnSync(python, ['-I', fileURLToPath(new URL('../scripts/campplus_reference.py', import.meta.url)), fileURLToPath(new URL(MODEL, dir)), JSON.stringify(windows)], {
    input: Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength),
    maxBuffer: 512 << 20,
  });
  if (res.status !== 0) throw new Error(res.stderr.toString());
  return JSON.parse(res.stdout.toString());
}

const RECORDINGS: [string, string, string][] = [
  ['es', 'es', 'Buenos días, me alegra mucho estar aquí. Mi hermano Jorge trajo quince cajas de fruta.'],
  ['es female', 'es+f3', '¿Quieres un café caliente antes del viaje? Hoy hablaremos de la comunidad.'],
  ['en', 'en-us', "Good morning, I'm very happy to be here. My brother George brought fifteen boxes of fruit."],
  ['en male', 'en+m3', 'Would you like some hot coffee before the journey? Thank you all for coming.'],
  ['pt', 'pt-br', 'Bom dia, estou muito feliz por estar aqui. Meu irmão João trouxe quinze caixas de frutas.'],
  ['pt female', 'pt-br+f2', 'Você quer um café quente antes da viagem? Obrigado a todos pela presença.'],
];

describe.skipIf(!haveFiles || !havePython || !haveTools)('CAM++ matches the Python reference', () => {
  it('features and voiceprints agree on whole recordings and 1.5 s windows', async () => {
    const cam = await CamPlus.create(new Uint8Array(readFileSync(new URL(WASM, dir))), new Uint8Array(readFileSync(new URL(MODEL, dir))));
    let minCos = 1;
    let maxFeatDiff = 0;
    let count = 0;
    const rows: string[] = [];
    for (const [label, voice, text] of RECORDINGS) {
      const clean = speech(voice, text);
      for (const [variant, samples] of [
        ['clean', clean],
        ['noisy', addNoise(clean, 0.02)],
        ['quiet', clean.map((v) => v * 0.05)],
      ] as const) {
        const windows: [number, number][] = [[0, samples.length]];
        for (let s = 0; s + 24000 <= samples.length; s += 12000) windows.push([s, 24000]);
        const ref = reference(samples, windows);
        let worst = 1;
        for (let w = 0; w < windows.length; w++) {
          const [start, len] = windows[w];
          const f = CamPlus.features(samples.subarray(start, start + len));
          expect(f.frames).toBe(ref[w].frames);
          for (let i = 0; i < f.data.length; i++) maxFeatDiff = Math.max(maxFeatDiff, Math.abs(f.data[i] - ref[w].features[i]));
          const ours = normalize(await cam.embedFeatures(f.data, f.frames));
          const theirs = normalize(Float32Array.from(ref[w].embedding));
          worst = Math.min(worst, cosine(ours, theirs));
          count++;
        }
        minCos = Math.min(minCos, worst);
        rows.push(`${label.padEnd(10)} ${variant.padEnd(6)} ${windows.length} windows, lowest similarity ${worst.toFixed(6)} (1 - s = ${(1 - worst).toExponential(1)})`);
      }
    }
    await cam.dispose();
    console.log(`${rows.join('\n')}\n${count} comparisons: lowest similarity ${minCos.toFixed(6)} (1 - s = ${(1 - minCos).toExponential(1)}), largest feature difference ${maxFeatDiff.toExponential(2)} (of ${NUM_BINS} log-mel bins)`);
    expect(minCos).toBeGreaterThan(0.99);
  });
});
