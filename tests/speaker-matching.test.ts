import { describe, expect, it } from 'vitest';
import { toTurns, type TurnWord } from '../src/captions/turns';
import { normalize } from '../src/speaker/campplus';
import { finishEnrollment } from '../src/speaker/enrollment';
import { decide, HOP, RATE, Smoother, StretchTracker, WINDOW } from '../src/speaker/matching';
import { SpeakerCore, type CoreEvent, type Embedder } from '../src/speaker/speaker-core';
import { labelCommitted, type Decision } from '../src/speaker/word-labels';
import type { Word } from '../src/tinyasr/engine';

const s = (sec: number) => Math.round(sec * RATE);

describe('decide: a name only with a clear, high enough score', () => {
  it('needs 0.55 and a 0.10 margin over the second best', () => {
    expect(decide([{ number: 1, score: 0.7 }, { number: 2, score: 0.4 }]).label).toBe(1);
    expect(decide([{ number: 1, score: 0.54 }, { number: 2, score: 0.1 }]).label).toBe('unknown');
    expect(decide([{ number: 1, score: 0.7 }, { number: 2, score: 0.65 }]).label).toBe('unknown');
    expect(decide([{ number: 3, score: 0.56 }]).label).toBe(3);
    expect(decide([]).label).toBe('unknown');
  });
});

describe('Smoother: the speaker changes only after two windows agree', () => {
  const run = (raws: (number | 'unknown')[]) => {
    const sm = new Smoother<number>();
    const out: (number | 'unknown')[] = [];
    raws.forEach((r, i) => sm.push(i, r).forEach((o) => (out[o.item] = o.label)));
    sm.flush().forEach((o) => (out[o.item] = o.label));
    return out;
  };
  it('ignores a single different window', () => {
    expect(run([1, 1, 2, 1, 1])).toEqual([1, 1, 1, 1, 1]);
  });
  it('switches when two windows agree, and both get the new name', () => {
    expect(run([1, 1, 2, 2, 2])).toEqual([1, 1, 2, 2, 2]);
    expect(run([1, 'unknown', 'unknown', 1])).toEqual([1, 'unknown', 'unknown', 'unknown']);
  });
  it('a lone window at the end cannot change the speaker', () => {
    expect(run([1, 1, 2])).toEqual([1, 1, 1]);
  });
});

describe('StretchTracker: speech from word times, cut into windows', () => {
  it('makes 1.5 s windows every 0.75 s, and a last one reaching the end', () => {
    const t = new StretchTracker();
    const wins = [...t.add({ start: s(1), end: s(2) }).windows, ...t.add({ start: s(2.3), end: s(4.6) }).windows];
    expect(wins).toEqual([
      { start: s(1), end: s(1) + WINDOW },
      { start: s(1) + HOP, end: s(1) + HOP + WINDOW },
      { start: s(1) + 2 * HOP, end: s(1) + 2 * HOP + WINDOW },
    ]);
    // A word 0.5 s or more later starts a new stretch, which closes the old one: its last window ends at 4.6 s,
    // because more than 0.375 s after the last full window was not covered.
    const next = t.add({ start: s(5.2), end: s(5.6) });
    expect(next.ended).toBe(true);
    expect(next.windows).toEqual([{ start: s(4.6) - WINDOW, end: s(4.6) }]);
    expect(t.close()).toEqual([]); // 0.4 s: under 1 s, no match
    expect(t.speechSamples).toBe(s(3.6) + s(0.4));
  });
  it('counts each word as at least 0.3 s, because TinyASR word ends come early', () => {
    const t = new StretchTracker();
    // Word ends 40 ms after their starts, starts 0.6 s apart: one stretch, not five pieces under 1 s.
    const wins = [];
    for (let i = 0; i < 5; i++) wins.push(...t.add({ start: s(1 + 0.6 * i), end: s(1.04 + 0.6 * i) }).windows);
    wins.push(...t.close());
    // 1.0 s to 3.7 s (the last word's start plus 0.3 s): two full windows and one reaching the end.
    expect(wins).toEqual([
      { start: s(1), end: s(1) + WINDOW },
      { start: s(1) + HOP, end: s(1) + HOP + WINDOW },
      { start: s(3.7) - WINDOW, end: s(3.7) },
    ]);
  });

  it('gives a 1 to 1.5 s stretch one window of its own length', () => {
    const t = new StretchTracker();
    t.add({ start: s(10), end: s(11.2) });
    expect(t.close()).toEqual([{ start: s(10), end: s(11.2) }]);
  });
});

describe('labelCommitted: names on words', () => {
  const word = (text: string, a: number, b: number): Word => ({ text, start: 0, startSample: s(a), endSample: s(b) });
  const dec = (center: number, label: Decision['label']): Decision => ({ center: s(center), label });

  it('takes the closest window, fills names in once, left to right', () => {
    const words = [word('uno', 1.0, 1.3), word('dos', 1.4, 1.7), word('tres', 2.6, 3.0)];
    let out = labelCommitted(words, [dec(1.75, 1)], s(3))!;
    // "tres" waits: no window after its middle yet.
    expect(out.map((w) => w.speaker)).toEqual([1, 1, undefined]);
    out = labelCommitted(out, [dec(1.75, 1), dec(2.5, 2), dec(3.25, 2)], s(4))!;
    expect(out.map((w) => w.speaker)).toEqual([1, 1, 2]);
    // Settled names never change.
    expect(labelCommitted(out, [dec(1.75, 2), dec(2.5, 2), dec(3.25, 2)], s(9))).toBeNull();
  });

  it('a single word that differs from both neighbours takes their name', () => {
    const words = [word('a', 1, 1.2), word('b', 1.75, 1.9), word('c', 2.4, 2.6), word('d', 3.2, 3.4)];
    const out = labelCommitted(words, [dec(1.1, 1), dec(1.8, 2), dec(2.5, 1), dec(3.3, 1), dec(4, 1)], s(5))!;
    expect(out.map((w) => w.speaker)).toEqual([1, 1, 1, 1]);
  });

  it('gives no name when no decision arrives in time', () => {
    const out = labelCommitted([word('hola', 1, 1.4)], [], s(4))!;
    expect(out[0].speaker).toBeNull();
  });
});

describe('toTurns: a new line after a pause or where the name changes', () => {
  const tw = (text: string, a: number, b: number, label: TurnWord['label']): TurnWord => ({
    word: { text, start: 0, startSample: s(a), endSample: s(b) },
    part: 'committed',
    label,
  });
  it('splits on a 1 s pause and on a settled name change', () => {
    const turns = toTurns([tw('a', 0, 0.3, 1), tw('b', 0.4, 0.6, 1), tw('c', 0.7, 0.9, 2), tw('d', 2.0, 2.2, undefined)]);
    expect(turns.map((t) => [t.label, t.words.map((w) => w.word.text).join(' ')])).toEqual([
      [1, 'a b'],
      [2, 'c'],
      [undefined, 'd'],
    ]);
  });
});

describe('finishEnrollment', () => {
  const unit = (v: number[]) => normalize(Float32Array.from(v));
  it('averages consistent windows into one voiceprint', () => {
    const ws = [unit([1, 0.1, 0]), unit([1, 0, 0.1]), unit([1, 0.05, 0.05]), unit([0.9, 0.1, 0.1])];
    const r = finishEnrollment(ws, [-20, -22, -21, -25], []);
    expect(r.ok).toBe(true);
    // The windows themselves are wiped.
    expect(ws.every((w) => w.every((x) => x === 0))).toBe(true);
  });
  it('asks for another try when short, weak, mixed or too close to an enrolled voice', () => {
    expect(finishEnrollment([unit([1, 0, 0])], [-20], [])).toMatchObject({ ok: false, reason: 'short' });
    const four = () => [unit([1, 0, 0]), unit([1, 0.1, 0]), unit([1, 0, 0.1]), unit([1, 0.1, 0.1])];
    expect(finishEnrollment(four(), [-50, -52, -49, -60], [])).toMatchObject({ ok: false, reason: 'weak' });
    const mixed = [unit([1, 0, 0]), unit([0, 1, 0]), unit([0, 0, 1]), unit([-1, 0, 0])];
    expect(finishEnrollment(mixed, [-20, -20, -20, -20], [])).toMatchObject({ ok: false, reason: 'inconsistent' });
    expect(finishEnrollment(four(), [-20, -20, -20, -20], [{ number: 4, print: unit([1, 0.05, 0.05]) }])).toMatchObject({
      ok: false,
      reason: 'tooClose',
      closeTo: 4,
    });
  });
});

describe('SpeakerCore with a stand-in model', () => {
  // A fake "voice": the sign of the first sample decides which of two directions the voiceprint points to.
  const fake: Embedder = {
    async embed(x) {
      const v = x[0] > 0 ? [1, 0.1, 0] : [0.1, 1, 0];
      return normalize(Float32Array.from(v));
    },
  };
  const feed = (core: SpeakerCore, from: number, sec: number, value: number) => {
    for (let o = 0; o < s(sec); o += 640) core.audio(from + o, new Float32Array(640).fill(value));
    return from + s(sec);
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('enrolls from about 8 s of speech, then names that voice and calls others Unknown', async () => {
    const events: CoreEvent[] = [];
    const core = new SpeakerCore(fake, (e) => events.push(e));
    let t = feed(core, 0, 10, 0.1);
    core.enrollStart(8);
    core.words([{ start: s(0.5), end: s(9) }]);
    await settle();
    for (let i = 0; i < 20 && core.isEnrolling; i++) await settle();
    expect(events.find((e) => e.type === 'enroll-done')).toMatchObject({ ok: true, number: 1 });
    expect(core.voiceNumbers).toEqual([1]);

    // The same "voice", then another one.
    const a = t;
    t = feed(core, t, 4, 0.1);
    const b = t;
    t = feed(core, t, 4, -0.1);
    core.words([{ start: a, end: a + s(3.8) }]);
    core.words([{ start: b + s(0.6), end: b + s(3.8) }]);
    feed(core, t, 3, 0);
    for (let i = 0; i < 40; i++) await settle();
    const decisions = events.flatMap((e) => (e.type === 'decisions' ? e.decisions : []));
    const at = (from: number, to: number) => decisions.filter((d) => d.start >= from && d.end <= to).map((d) => d.label);
    expect(at(a, b)).toEqual(expect.arrayContaining([1]));
    expect(at(a, b).every((l) => l === 1)).toBe(true);
    // The other voice: Unknown once two windows agree (the first is held, then gets the new name too).
    expect(at(b, t).length).toBeGreaterThanOrEqual(2);
    expect(at(b, t).every((l) => l === 'unknown')).toBe(true);
  });

  it('drops the oldest windows, with no name, only when waiting work passes 2 s', async () => {
    const slow: Embedder = { embed: async () => normalize(Float32Array.from([1, 0, 0])) };
    const events: CoreEvent[] = [];
    const core = new SpeakerCore(slow, (e) => events.push(e));
    feed(core, 0, 25, 0.1);
    core.words([{ start: s(0.5), end: s(24) }]); // about 30 windows at once, at the assumed 100 ms each
    for (let i = 0; i < 80; i++) await settle();
    const decisions = events.flatMap((e) => (e.type === 'decisions' ? e.decisions : []));
    const dropped = decisions.filter((d) => d.label === null);
    expect(dropped.length).toBeGreaterThan(0);
    expect(decisions.length - dropped.length).toBeLessThanOrEqual(21);
    expect(Math.max(...dropped.map((d) => d.start))).toBeLessThan(Math.min(...decisions.filter((d) => d.label !== null).map((d) => d.start)));
  });

  it('erases voiceprints and restarts the numbering when the event ends', async () => {
    const events: CoreEvent[] = [];
    const core = new SpeakerCore(fake, (e) => events.push(e));
    feed(core, 0, 10, 0.1);
    core.enrollStart(8);
    core.words([{ start: s(0.5), end: s(9) }]);
    for (let i = 0; i < 20 && core.isEnrolling; i++) await settle();
    core.clearVoices();
    expect(core.voiceNumbers).toEqual([]);
    feed(core, s(10), 10, -0.1);
    core.enrollStart(8);
    core.words([{ start: s(10.5), end: s(19) }]);
    for (let i = 0; i < 20 && core.isEnrolling; i++) await settle();
    expect(core.voiceNumbers).toEqual([1]);
  });
});
