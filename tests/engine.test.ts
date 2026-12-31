// End to end on the real TinyASR files (single-thread build), with speech synthesized by espeak-ng and resampled by
// ffmpeg. Skipped when the files or those tools are missing. Synthetic speech is robotic, so the test checks that
// recognition produces mostly the right words, not an exact transcript.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { TinyAsrEngine, type AsrEvent } from '../src/tinyasr/engine';
import { assertApproved } from '../src/tinyasr/integrity';

const dir = new URL('../public/tinyasr/', import.meta.url);
const file = (n: string) => new Uint8Array(readFileSync(new URL(n, dir)));
const haveFiles = ['tinyasr.wasm', 'en-es-it-pt.tzf.gz', 'silero_vad.onnx.gz'].every((n) => existsSync(new URL(n, dir)));
const haveTools = spawnSync('espeak-ng', ['--version']).status === 0 && spawnSync('ffmpeg', ['-version']).status === 0;

function speech(voice: string, text: string): Float32Array {
  const wav = spawnSync('espeak-ng', ['-v', voice, '-s', '140', '--stdout', text]).stdout;
  const raw = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], {
    input: wav,
    maxBuffer: 64 << 20,
  }).stdout as Buffer;
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

function transcribe(engine: TinyAsrEngine, lang: string, pcm: Float32Array): { text: string; events: AsrEvent[] } {
  engine.startSession(lang);
  const events: AsrEvent[] = [];
  const withSilence = new Float32Array(pcm.length + 16000 * 2);
  withSilence.set(pcm, 8000);
  for (let o = 0; o < withSilence.length; o += 640) events.push(...engine.push(withSilence.slice(o, o + 640)));
  events.push(...engine.finish());
  const words = events.flatMap((e) => (e.type === 'commit' ? e.words : []));
  return { text: words.map((w) => w.text).join(' '), events };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

function overlap(expected: string, got: string): number {
  const g = new Set(norm(got));
  const e = norm(expected);
  return e.filter((w) => g.has(w)).length / e.length;
}

describe.skipIf(!haveFiles)('TinyASR engine (real files)', () => {
  let engine: TinyAsrEngine;

  it('loads the approved model and lists its languages', async () => {
    for (const n of ['tinyasr.wasm', 'en-es-it-pt.tzf.gz', 'silero_vad.onnx.gz']) await assertApproved(n, file(n));
    engine = await TinyAsrEngine.create({ wasm: file('tinyasr.wasm') });
    engine.loadModel(gunzipSync(file('en-es-it-pt.tzf.gz')), gunzipSync(file('silero_vad.onnx.gz')));
    expect(engine.langs()).toEqual(expect.arrayContaining(['en', 'es', 'pt']));
  });

  it('refuses a language the model does not have', () => {
    expect(() => engine.startSession('de')).toThrow(/language/);
    expect(engine.hasSession).toBe(false);
  });

  it('produces no words from silence', () => {
    const { text } = transcribe(engine, 'es', new Float32Array(16000 * 2));
    expect(text).toBe('');
  });

  const samples: [string, string, string][] = [
    ['es', 'es', 'Buenos días a todos. Gracias por venir a la reunión de esta tarde.'],
    ['en', 'en-us', 'Good morning everyone. Thank you for coming to the meeting this afternoon.'],
    ['pt', 'pt-br', 'Bom dia a todos. Obrigado por virem à reunião desta tarde.'],
  ];
  it.skipIf(!haveTools).each(samples)('recognizes synthetic speech in %s', (lang, voice, sentence) => {
    const pcm = speech(voice, sentence);
    const t0 = performance.now();
    const { text, events } = transcribe(engine, lang, pcm);
    const rtf = (performance.now() - t0) / 1000 / (pcm.length / 16000);
    console.log(`[${lang}] rtf ${rtf.toFixed(2)} | ${text}`);
    expect(events.some((e) => e.type === 'partial')).toBe(true);
    expect(overlap(sentence, text)).toBeGreaterThan(0.5);
  });
});
