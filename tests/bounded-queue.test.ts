import { describe, expect, it } from 'vitest';
import { BoundedAudioQueue } from '../src/audio/bounded-queue';

const chunk = (n: number, v: number) => new Float32Array(n).fill(v);

describe('BoundedAudioQueue', () => {
  it('never holds more than its limit, dropping the oldest audio', () => {
    const q = new BoundedAudioQueue(1000);
    for (let i = 0; i < 100; i++) {
      q.push(chunk(64, i));
      expect(q.samples).toBeLessThanOrEqual(1000);
    }
    expect(q.samples).toBe(1000);
    expect(q.dropped).toBe(100 * 64 - 1000);
    const out = q.takeAll();
    expect(out.length).toBe(1000);
    // The newest audio is kept: the last sample is from the last chunk.
    expect(out[999]).toBe(99);
    expect(out[0]).toBe(99 - Math.floor(999 / 64));
    expect(q.samples).toBe(0);
  });

  it('trims a single chunk larger than the limit to its newest part', () => {
    const q = new BoundedAudioQueue(10);
    const big = Float32Array.from({ length: 25 }, (_, i) => i + 1);
    q.push(big);
    expect(q.samples).toBe(10);
    expect(Array.from(q.takeAll())).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    // The caller's buffer is wiped.
    expect(big.every((v) => v === 0)).toBe(true);
  });

  it('zero-fills dropped and cleared audio', () => {
    const q = new BoundedAudioQueue(100);
    const a = chunk(80, 0.5);
    const b = chunk(80, 0.25);
    q.push(a);
    q.push(b); // 60 samples of `a` are dropped
    expect(Array.from(a.subarray(0, 60)).every((v) => v === 0)).toBe(true);
    q.clear();
    expect(q.samples).toBe(0);
    expect(a.every((v) => v === 0) && b.every((v) => v === 0)).toBe(true);
  });

  it('wipes merged chunks when taking them', () => {
    const q = new BoundedAudioQueue(100);
    const a = chunk(10, 1);
    const b = chunk(10, 2);
    q.push(a);
    q.push(b);
    expect(q.takeAll().length).toBe(20);
    expect(a.every((v) => v === 0) && b.every((v) => v === 0)).toBe(true);
  });
});
