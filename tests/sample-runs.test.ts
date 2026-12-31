import { describe, expect, it } from 'vitest';
import { BoundedAudioQueue } from '../src/audio/bounded-queue';
import { SampleRuns, SessionClock } from '../src/audio/sample-runs';
import { SampleRing } from '../src/speaker/sample-ring';

describe('SampleRuns', () => {
  it('merges consecutive numbers and hands them out in order', () => {
    const r = new SampleRuns();
    r.push(0, 640);
    r.push(640, 640);
    r.push(100_000, 640); // the microphone was reopened
    expect(r.size).toBe(1920);
    expect(r.take(1000)).toEqual([{ start: 0, length: 1000 }]);
    expect(r.take(500)).toEqual([
      { start: 1000, length: 280 },
      { start: 100_000, length: 220 },
    ]);
    expect(r.size).toBe(420);
    expect(r.take(10_000)).toEqual([{ start: 100_220, length: 420 }]);
    expect(r.size).toBe(0);
  });
});

describe('SessionClock', () => {
  it('maps session time to the event clock across a jump', () => {
    const c = new SessionClock();
    expect(c.startSample).toBeNull();
    c.append([{ start: 32_000, length: 16_000 }]);
    c.append([{ start: 48_000, length: 8_000 }]); // consecutive: one run
    c.append([{ start: 600_000, length: 16_000 }]);
    expect(c.startSample).toBe(32_000);
    expect(c.length).toBe(40_000);
    expect(c.secondsToEvent(0)).toBe(32_000);
    expect(c.secondsToEvent(1.25)).toBe(52_000);
    expect(c.toEvent(23_999)).toBe(55_999);
    expect(c.toEvent(24_000)).toBe(600_000);
    expect(c.secondsToEvent(2.5)).toBe(616_000); // past the end continues the last run
    expect(c.secondsToEvent(-1)).toBe(32_000);
  });
});

describe('BoundedAudioQueue drop count', () => {
  it('counts what was queued when a single chunk is larger than the limit', () => {
    const q = new BoundedAudioQueue(1000);
    q.push(new Float32Array(600));
    q.push(new Float32Array(1500));
    expect(q.dropped).toBe(600 + 500);
    expect(q.samples).toBe(1000);
  });
});

describe('SampleRing (speaker worker sound, 30 s at most)', () => {
  const ramp = (first: number, n: number) => Float32Array.from({ length: n }, (_, i) => ((first + i) % 1000) / 1000);

  it('holds at most its capacity and reads by sample number', () => {
    const r = new SampleRing(4000);
    for (let s = 0; s < 10_000; s += 640) r.write(s, ramp(s, 640));
    expect(r.span).toEqual({ start: 10_240 - 4000, end: 10_240 });
    expect(r.has(6000, 7000)).toBe(false);
    const x = r.read(7000, 7010)!;
    expect(Array.from(x)).toEqual(Array.from(ramp(7000, 10)));
  });

  it('keeps a jump forward as silence and ignores numbers that go back', () => {
    const r = new SampleRing(4000);
    r.write(0, ramp(0, 640));
    r.write(2000, ramp(2000, 640)); // jump: 640..2000 is silence
    expect(r.levelDb(700, 1900)).toBeLessThan(-100);
    r.write(100, new Float32Array(640).fill(0.9)); // goes back: ignored
    expect(Array.from(r.read(100, 105)!)).toEqual(Array.from(ramp(100, 5)));
    r.write(1_000_000, ramp(0, 640)); // jump past the capacity: everything older is gone
    expect(r.span).toEqual({ start: 1_000_640 - 4000, end: 1_000_640 });
    expect(r.levelDb(1_000_640 - 4000, 1_000_000)).toBeLessThan(-100);
  });

  it('clear() wipes the sound', () => {
    const r = new SampleRing(1000);
    r.write(0, new Float32Array(640).fill(0.5));
    r.clear();
    expect(r.span).toBeNull();
    r.write(5000, new Float32Array(10));
    expect(r.levelDb(5000, 5010)).toBeLessThan(-100);
    // Only what arrived since the wipe is held, not a full capacity of zeros before it.
    expect(r.span).toEqual({ start: 5000, end: 5010 });
    expect(r.has(4500, 5005)).toBe(false);
  });
});
