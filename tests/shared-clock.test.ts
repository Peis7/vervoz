// The shared event clock on the real TinyASR engine (D25). A simulated worklet numbers every sample and sends the
// same chunks to the caption pipeline and to the speaker worker's ring buffer. Word times converted to the event
// clock must point at the sound of those words, across a pause (stop, then start with a reopened microphone), a
// language change, a microphone reopened in the middle of a session, the level gate, and sound dropped because the
// recognizer fell behind. Synthetic speech from espeak-ng; nothing is written to disk.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { nextStartSample } from '../src/audio/capture';
import type { AsrEvent, Word } from '../src/tinyasr/engine';
import { TinyAsrEngine } from '../src/tinyasr/engine';
import { CaptionPipeline } from '../src/tinyasr/pipeline';
import { SampleRing } from '../src/speaker/sample-ring';

const SR = 16000;
const dir = new URL('../public/tinyasr/', import.meta.url);
const file = (n: string) => new Uint8Array(readFileSync(new URL(n, dir)));
const haveFiles = ['tinyasr.wasm', 'en-es-it-pt.tzf.gz', 'silero_vad.onnx.gz'].every((n) => existsSync(new URL(n, dir)));
const haveTools = spawnSync('espeak-ng', ['--version']).status === 0 && spawnSync('ffmpeg', ['-version']).status === 0;

function speech(voice: string, text: string): Float32Array {
  const wav = spawnSync('espeak-ng', ['-v', voice, '-s', '150', '--stdout', text]).stdout;
  const raw = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], {
    input: wav,
    maxBuffer: 64 << 20,
  }).stdout as Buffer;
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

/** First and last sample above a small level: where the speech really is inside a synthesized phrase. */
function speechBounds(x: Float32Array): [number, number] {
  let a = 0;
  while (a < x.length && Math.abs(x[a]) < 0.01) a++;
  let b = x.length - 1;
  while (b > a && Math.abs(x[b]) < 0.01) b--;
  return [a, b + 1];
}

let seed = 7;
const quiet = (n: number) =>
  Float32Array.from({ length: n }, () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 2e-4;
  });

interface Heard {
  label: string;
  /** Where the speech is, on the event clock. */
  start: number;
  end: number;
}

/** A simulated microphone: numbers samples from `next` and sends 40 ms chunks to the pipeline and the ring. */
class Feed {
  heard: Heard[] = [];
  events: AsrEvent[] = [];
  constructor(
    public next: number,
    private pipeline: CaptionPipeline,
    private ring: SampleRing,
    private drainEachChunk = true,
  ) {}

  play(x: Float32Array): void {
    for (let o = 0; o + 640 <= x.length; o += 640) {
      const chunk = x.slice(o, o + 640);
      this.ring.write(this.next, chunk.slice()); // the speaker worker's copy
      this.pipeline.audio(this.next, chunk);
      this.next += 640;
      if (this.drainEachChunk) this.events.push(...this.pipeline.drain());
    }
  }

  silence(sec: number): void {
    this.play(quiet(Math.round(sec * SR / 640) * 640));
  }

  say(label: string, x: Float32Array): void {
    const padded = new Float32Array(Math.ceil(x.length / 640) * 640);
    padded.set(x);
    const [a, b] = speechBounds(padded);
    this.heard.push({ label, start: this.next + a, end: this.next + b });
    this.play(padded);
  }
}

const committed = (events: AsrEvent[]): Word[] => events.flatMap((e) => (e.type === 'commit' ? e.words : []));

/** Each word lands inside one phrase; each phrase's first and last word are close to where its speech starts and ends. */
function checkWords(words: Word[], heard: Heard[], ring: SampleRing | null) {
  const tol = 0.3 * SR;
  const byPhrase = new Map<string, Word[]>();
  for (const w of words) {
    expect(w.startSample).toBeTypeOf('number');
    const p = heard.find((h) => w.startSample! >= h.start - tol && w.startSample! <= h.end + tol);
    expect(p, `word "${w.text}" at ${(w.startSample! / SR).toFixed(2)} s is not inside any phrase`).toBeDefined();
    byPhrase.set(p!.label, [...(byPhrase.get(p!.label) ?? []), w]);
  }
  const report: string[] = [];
  for (const h of heard) {
    const ws = byPhrase.get(h.label) ?? [];
    expect(ws.length, `phrase ${h.label} got no words`).toBeGreaterThanOrEqual(3);
    const first = ws[0].startSample!;
    const last = ws[ws.length - 1].endSample ?? ws[ws.length - 1].startSample!;
    const startErr = (first - h.start) / SR;
    const endErr = (last - h.end) / SR;
    report.push(`${h.label}: ${ws.length} words, start ${startErr >= 0 ? '+' : ''}${startErr.toFixed(2)} s, end ${endErr >= 0 ? '+' : ''}${endErr.toFixed(2)} s`);
    expect(Math.abs(startErr)).toBeLessThan(0.3);
    expect(Math.abs(endErr)).toBeLessThan(0.5);
    if (ring && ring.has(first, last)) {
      // The speaker worker finds speech at those numbers, and silence just before.
      expect(ring.levelDb(first, last)!).toBeGreaterThan(-35);
      if (ring.has(h.start - 0.4 * SR, h.start - 0.1 * SR)) expect(ring.levelDb(h.start - 0.4 * SR, h.start - 0.1 * SR)!).toBeLessThan(-60);
    }
  }
  return report;
}

describe.skipIf(!haveFiles || !haveTools)('shared clock on the real engine', () => {
  let engine: TinyAsrEngine;
  const phrase: Record<string, Float32Array> = {};

  beforeAll(async () => {
    engine = await TinyAsrEngine.create({ wasm: file('tinyasr.wasm') });
    engine.loadModel(gunzipSync(file('en-es-it-pt.tzf.gz')), gunzipSync(file('silero_vad.onnx.gz')));
    phrase.a = speech('es', 'Buenos días, me alegra mucho estar aquí.');
    phrase.b = speech('es', 'Mi hermano Jorge trajo quince cajas de fruta.');
    phrase.b2 = speech('es', 'Hoy hablaremos de la biblioteca municipal.');
    phrase.c = speech('en-us', 'Would you like some hot coffee before the journey?');
    phrase.d = speech('es', '¿Quieres un café caliente antes del viaje?');
  });

  it('a pause, a microphone reopened mid-session and a language change', () => {
    const pipeline = new CaptionPipeline(engine, 30 * SR);
    const ring = new SampleRing(30 * SR);
    const feed = new Feed(0, pipeline, ring);

    // Session 1, Spanish, from sample 0.
    feed.events.push(...pipeline.start('es'));
    feed.silence(1);
    expect(pipeline.sessionStartSample).toBe(0);
    feed.say('A (es)', phrase.a);
    feed.silence(1);
    // Pause: captions stop and the microphone closes. Starting again opens a new microphone, numbered past the old one.
    feed.events.push(...pipeline.stop());
    feed.next = nextStartSample(feed.next);
    const session2 = feed.next;

    // Session 2, Spanish.
    feed.events.push(...pipeline.start('es'));
    feed.silence(0.6);
    expect(pipeline.sessionStartSample).toBe(session2);
    feed.say('B (es)', phrase.b);
    feed.silence(0.8);
    // Noise suppression toggled: the microphone reopens and the numbers jump, but the session goes on.
    feed.next = nextStartSample(feed.next);
    feed.silence(0.6);
    feed.say('B2 (es, after reopen)', phrase.b2);
    feed.silence(1);

    // Language change: the Spanish session finishes, an English one starts on the same microphone.
    const beforeChange = feed.next;
    feed.events.push(...pipeline.start('en'));
    feed.silence(0.6);
    expect(pipeline.sessionStartSample).toBe(beforeChange);
    feed.say('C (en)', phrase.c);
    feed.silence(1.5);
    feed.events.push(...pipeline.stop());

    const words = committed(feed.events);
    // Session time alone would put session 2 and 3 words near the start of the event: the clock must have moved them.
    expect(words.some((w) => w.start < 3 && w.startSample! > session2)).toBe(true);
    const report = checkWords(words, feed.heard, ring);
    console.log(`pause, reopen, language change:\n  ${report.join('\n  ')}`);
  });

  it('with the level gate on (it holds sound back, but every number stays with its sample)', () => {
    const pipeline = new CaptionPipeline(engine, 30 * SR);
    pipeline.gate.configure({ enabled: true, openDb: -45, hysteresisDb: 3, preRollMs: 300, holdMs: 400 });
    const ring = new SampleRing(30 * SR);
    const feed = new Feed(12_345 * 640, pipeline, ring);
    feed.events.push(...pipeline.start('es'));
    feed.silence(1);
    feed.say('B (es, gated)', phrase.b);
    feed.silence(1.2);
    feed.say('D (es, gated)', phrase.d);
    feed.silence(1.5);
    feed.events.push(...pipeline.stop());
    console.log(`gate on:\n  ${checkWords(committed(feed.events), feed.heard, ring).join('\n  ')}`);
  });

  it('sound dropped because the recognizer fell behind', () => {
    // A 4 s queue, and nothing taken until 6.5 s of sound has arrived: the first 2.5 s are dropped.
    const pipeline = new CaptionPipeline(engine, 4 * SR);
    const ring = new SampleRing(30 * SR);
    const feed = new Feed(0, pipeline, ring, false);
    feed.events.push(...pipeline.start('es'));
    feed.silence(3.5);
    feed.say('D (es, after a drop)', phrase.d.subarray(0, Math.min(phrase.d.length, 2.9 * SR)));
    const queuedBeforeDrain = feed.next - pipeline.dropped;
    expect(pipeline.dropped).toBeGreaterThan(2 * SR);
    feed.events.push(...pipeline.drain());
    feed.silence(1.5);
    feed.events.push(...pipeline.drain(), ...pipeline.stop());
    // The session started at the first sample that was not dropped.
    expect(queuedBeforeDrain).toBe(4 * SR);
    const words = committed(feed.events);
    console.log(`drop:\n  ${checkWords(words, feed.heard, ring).join('\n  ')}`);
  });
});
