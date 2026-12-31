// Enrollment and matching with the real CAM++ model, on synthetic voices (espeak-ng): enroll two voices with the
// suggested phrases, then check the names given to each voice in a short conversation, and to a voice that was never
// enrolled. Speech positions come from the sound itself here (TinyASR word times are tested in shared-clock.test.ts).
// Synthetic voices are not real people: this checks the plumbing and prints the scores; tuning needs real speakers.
// espeak's voices all come from one synthesizer, so a voice that was not enrolled can score like an enrolled one
// (0.60 to 0.82 here). That is printed, not asserted: telling strangers and the TV apart is measured in step 4.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CamPlus } from '../src/speaker/campplus';
import { RATE } from '../src/speaker/matching';
import { SpeakerCore, type CoreEvent } from '../src/speaker/speaker-core';
import es from '../src/i18n/es.json';

const dir = new URL('../public/speaker/', import.meta.url);
const MODEL = '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx';
const WASM = 'ort-wasm-simd-threaded.wasm';
const haveFiles = [MODEL, WASM].every((n) => existsSync(new URL(n, dir)));
const haveTools = spawnSync('espeak-ng', ['--version']).status === 0 && spawnSync('ffmpeg', ['-version']).status === 0;

function speech(voice: string, text: string): Float32Array {
  const wav = spawnSync('espeak-ng', ['-v', voice, '-s', '150', '--stdout', text]).stdout;
  const raw = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], {
    input: wav,
    maxBuffer: 64 << 20,
  }).stdout as Buffer;
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

/** Speech stretches (as word-like spans) found from the sound: runs above a small level, joined across short gaps. */
function spans(x: Float32Array, offset: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const frame = 160;
  for (let f = 0; f * frame < x.length; f++) {
    let e = 0;
    for (let i = f * frame; i < Math.min(x.length, (f + 1) * frame); i++) e += x[i] * x[i];
    if (e / frame > 1e-5) out.push({ start: offset + f * frame, end: offset + (f + 1) * frame });
  }
  return out;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe.skipIf(!haveFiles || !haveTools)('speaker names with the real model (synthetic voices)', () => {
  it('enrolls two voices and names them in a conversation', async () => {
    const cam = await CamPlus.create(new Uint8Array(readFileSync(new URL(WASM, dir))), new Uint8Array(readFileSync(new URL(MODEL, dir))));
    const events: CoreEvent[] = [];
    const core = new SpeakerCore(cam, (e) => events.push(e));
    let t = 0;
    const play = async (x: Float32Array, words = true) => {
      const from = t;
      const padded = new Float32Array(Math.ceil((x.length + RATE * 0.6) / 640) * 640);
      padded.set(x);
      for (let o = 0; o < padded.length; o += 640) {
        core.audio(t, padded.slice(o, o + 640));
        t += 640;
        // Words reach the speaker worker about a second after their sound, as from TinyASR.
        if (words && o >= RATE) core.words(spans(padded.subarray(o - RATE, o - RATE + 640), from + o - RATE));
        await settle();
      }
      if (words) core.words(spans(padded.subarray(padded.length - RATE), from + padded.length - RATE));
      for (let i = 0; i < 30; i++) await settle();
      return { from, to: t };
    };
    const phrases = [es['enroll.phrase1'], es['enroll.phrase2'], es['enroll.phrase3']];
    const enroll = async (voice: string) => {
      core.enrollStart();
      for (const p of [...phrases, ...phrases]) {
        if (!core.isEnrolling) break;
        await play(speech(voice, p));
      }
      for (let i = 0; i < 50 && core.isEnrolling; i++) await play(new Float32Array(RATE * 0.5), false);
      return events.filter((e) => e.type === 'enroll-done').at(-1);
    };

    const a = await enroll('es');
    const b = await enroll('es+f3');
    console.log('enrollment:', JSON.stringify([a, b]));
    expect(a).toMatchObject({ ok: true, number: 1 });
    expect(b).toMatchObject({ ok: true, number: 2 });
    const tooClose = await enroll('es');
    console.log('same voice again:', JSON.stringify(tooClose));
    expect(tooClose).toMatchObject({ ok: false, reason: 'tooClose', closeTo: 1 });

    const turns: [string, string, string][] = [
      ['es', 'Hoy hablaremos de la biblioteca municipal y de sus nuevos horarios.', '1'],
      ['es+f3', 'Gracias. Yo quiero hablar del presupuesto para el próximo año.', '2'],
      ['es', 'Muy bien, empecemos entonces por las obras del edificio.', '1'],
      ['en-us+m3', 'And now the weather: sunny in the north, with rain in the south tonight.', 'not enrolled'],
      ['es+f3', 'Las obras terminarán en marzo si todo sale como esperamos.', '2'],
    ];
    const report: string[] = [];
    let correct = 0;
    let wrongName = 0;
    let total = 0;
    for (const [voice, text, expected] of turns) {
      const before = events.length;
      const { from, to } = await play(speech(voice, text));
      for (let i = 0; i < 60; i++) await play(new Float32Array(640 * 5), false);
      const decided = events
        .slice(before)
        .flatMap((e) => (e.type === 'decisions' ? e.decisions : []))
        .filter((d) => d.start >= from && d.end <= to);
      const labels = decided.map((d) => String(d.label));
      if (expected !== 'not enrolled') {
        total += labels.length;
        correct += labels.filter((l) => l === expected).length;
        wrongName += labels.filter((l) => l !== expected && l !== 'unknown' && l !== 'null').length;
      }
      report.push(`${voice.padEnd(9)} expected ${expected.padEnd(12)} got ${labels.join(' ')} | best ${decided.map((d) => d.best?.toFixed(2)).join(' ')}`);
    }
    console.log(report.join('\n'));
    console.log(`enrolled voices: ${correct} of ${total} windows right, ${wrongName} given the wrong enrolled name`);
    await cam.dispose();
    expect(wrongName).toBe(0);
    expect(correct / total).toBeGreaterThan(0.8);
  });
});
