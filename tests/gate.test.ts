import { describe, expect, it } from 'vitest';
import { FRAME, LevelGate, SAMPLE_RATE, calibrate, levelDb, speechOnsetDb } from '../src/audio/gate';

const ms = (n: number) => (n * SAMPLE_RATE) / 1000;
/** A tone at about `db` dBFS (RMS), tagged so each sample's origin can be traced. */
function tone(samples: number, db: number): Float32Array {
  const a = Math.SQRT2 * 10 ** (db / 20);
  return Float32Array.from({ length: samples }, (_, i) => a * Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE));
}
function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
/** Feeds `x` in 40 ms chunks, as the worklet does, and returns everything that came out. */
function run(gate: LevelGate, x: Float32Array, chunk = 640) {
  const outs: Float32Array[] = [];
  const opens: boolean[] = [];
  for (let o = 0; o < x.length; o += chunk) {
    const r = gate.process(x.slice(o, o + chunk));
    outs.push(r.pcm);
    opens.push(r.open);
  }
  return { pcm: concat(...outs), opens };
}
const gateAt = (openDb: number, extra = {}) => {
  const g = new LevelGate();
  g.configure({ enabled: true, openDb, ...extra });
  return g;
};
const isZero = (x: Float32Array) => x.every((v) => v === 0);

describe('LevelGate', () => {
  it('passes audio unchanged when disabled', () => {
    const g = new LevelGate();
    const x = tone(ms(400), -60);
    expect(Array.from(run(g, x).pcm)).toEqual(Array.from(x));
  });

  it('turns room sound into silence, with exactly as many samples as went in', () => {
    const g = gateAt(-40);
    const room = tone(ms(2000), -55);
    const { pcm } = run(g, room);
    // The newest pre-roll is still held back; everything else came out as zeros.
    expect(pcm.length + g.heldSamples).toBe(room.length);
    expect(g.heldSamples).toBe(ms(300));
    expect(isZero(pcm)).toBe(true);
  });

  it('keeps the 300 ms before speech and catches up to live when it opens', () => {
    const g = gateAt(-40);
    const room = tone(ms(1000), -55);
    const speech = tone(ms(800), -20);
    const x = concat(room, speech);
    const { pcm } = run(g, x);
    expect(pcm.length + g.heldSamples).toBe(x.length);
    expect(g.heldSamples).toBe(0); // open: no hold-back, so no added delay
    // The pre-roll counts back 300 ms from the frame that opens the gate (the second loud frame, as the attack time
    // is 20 ms), so it starts 290 ms before the onset.
    const start = room.length + ms(20) - FRAME - ms(300);
    expect(isZero(pcm.subarray(0, start))).toBe(true);
    // The pre-roll and the speech come out unchanged, in place.
    expect(Array.from(pcm.subarray(start))).toEqual(Array.from(x.subarray(start)));
  });

  it('holds open 500 ms after the level falls, then closes', () => {
    const g = gateAt(-40, { holdMs: 500 }); // the test sets its own hold
    const speech = tone(ms(400), -20);
    const after = tone(ms(2000), -60);
    const x = concat(speech, after);
    const { pcm, opens } = run(g, x);
    expect(pcm.length + g.heldSamples).toBe(x.length);
    // Open through the hold: real audio for ~500 ms after speech, then silence.
    const holdEnd = speech.length + ms(500);
    expect(isZero(pcm.subarray(speech.length, holdEnd - FRAME))).toBe(false);
    expect(Array.from(pcm.subarray(speech.length, holdEnd - FRAME))).toEqual(
      Array.from(x.subarray(speech.length, holdEnd - FRAME)),
    );
    expect(isZero(pcm.subarray(holdEnd + FRAME))).toBe(true);
    expect(opens.at(-1)).toBe(false);
  });

  it('does not open on a click shorter than the attack time', () => {
    const g = gateAt(-40, { attackMs: 20 });
    const x = concat(tone(ms(500), -60), tone(FRAME, -10), tone(ms(1000), -60));
    const { pcm, opens } = run(g, x);
    expect(opens.every((o) => !o)).toBe(true);
    expect(isZero(pcm)).toBe(true);
  });

  it('never holds more than the pre-roll, however long it runs', () => {
    const g = gateAt(-40, { preRollMs: 300 });
    for (let k = 0; k < 2000; k++) {
      g.process(tone(640, k % 50 < 10 ? -20 : -60));
      expect(g.heldSamples).toBeLessThanOrEqual(ms(300));
    }
  });

  it('handles chunks that are not whole frames', () => {
    const g = gateAt(-40);
    const x = concat(tone(ms(700), -60), tone(ms(700), -20));
    const { pcm } = run(g, x, 333);
    expect(pcm.length + g.heldSamples + (x.length % FRAME)).toBe(x.length);
  });

  it('reset wipes the held audio', () => {
    const g = gateAt(-40);
    run(g, tone(ms(1000), -55));
    g.reset();
    expect(g.heldSamples).toBe(0);
  });
});

describe('calibrate', () => {
  it('puts the threshold halfway between room and speaker', () => {
    const room = Array.from({ length: 300 }, (_, i) => -60 + (i % 10)); // -60 .. -51
    const speech = Array.from({ length: 300 }, (_, i) => (i % 3 === 0 ? -58 : -22)); // speech with pauses
    const c = calibrate(room, speech);
    expect(c.roomDb).toBe(-52);
    expect(c.speechDb).toBe(-22);
    expect(c.thresholdDb).toBeCloseTo(-37);
    expect(c.hysteresisDb).toBe(3);
    expect(c.separated).toBe(true);
  });

  it('warns when the speaker is not clearly louder than the room', () => {
    expect(calibrate([-30, -31, -29], [-28, -27, -29]).separated).toBe(false);
  });

  it('keeps the closing level above the room when the two are close', () => {
    const c = calibrate([-26, -25, -25], [-20, -20, -20]);
    expect(c.thresholdDb - c.hysteresisDb).toBeGreaterThan(c.roomDb);
  });

  it('step 2 waits for a frame clearly louder than the room', () => {
    expect(speechOnsetDb([-40, -35, -30, -32])).toBe(-24);
  });

  it('measures levels in dBFS', () => {
    expect(levelDb(tone(1600, -20))).toBeCloseTo(-20, 0);
  });
});
