// The speaker worker's sound: at most the last `capacity` samples (30 s, D26), addressed by their numbers on the
// shared event clock. Older sound is overwritten as new sound arrives; clear() wipes it. Memory only.

export class SampleRing {
  private readonly buf: Float32Array;
  /** Number after the newest sample held, or null when empty. */
  private endSample: number | null = null;
  /** Number of the first sample written since the ring was created or cleared. */
  private firstSample = 0;

  constructor(readonly capacity: number) {
    this.buf = new Float32Array(capacity);
  }

  /** The range of sample numbers currently held: [start, end). */
  get span(): { start: number; end: number } | null {
    if (this.endSample === null) return null;
    return { start: Math.max(this.firstSample, this.endSample - this.capacity), end: this.endSample };
  }

  /** Adds a numbered chunk. Numbers that go back are ignored; a jump forward is held as silence. */
  write(first: number, pcm: Float32Array): void {
    let from = 0;
    if (this.endSample !== null) {
      if (first + pcm.length <= this.endSample) return;
      if (first < this.endSample) from = this.endSample - first;
      else if (first > this.endSample) this.fillZero(this.endSample, Math.min(first - this.endSample, this.capacity));
    } else {
      this.firstSample = first;
    }
    for (let i = from; i < pcm.length; i++) this.buf[(first + i) % this.capacity] = pcm[i];
    this.endSample = first + pcm.length;
  }

  private fillZero(start: number, n: number): void {
    for (let i = 0; i < n; i++) this.buf[(start + i) % this.capacity] = 0;
  }

  /** Whether all of [start, end) is held. */
  has(start: number, end: number): boolean {
    const s = this.span;
    return s !== null && start >= s.start && end <= s.end && start < end;
  }

  /** A copy of [start, end), or null when not all of it is held. The caller must zero it after use. */
  read(start: number, end: number): Float32Array | null {
    if (!this.has(start, end)) return null;
    const out = new Float32Array(end - start);
    for (let i = 0; i < out.length; i++) out[i] = this.buf[(start + i) % this.capacity];
    return out;
  }

  /** Level of [start, end) in dBFS (no copy), or null when not all of it is held. */
  levelDb(start: number, end: number): number | null {
    if (!this.has(start, end)) return null;
    let e = 0;
    for (let i = start; i < end; i++) {
      const v = this.buf[i % this.capacity];
      e += v * v;
    }
    return 10 * Math.log10(e / (end - start) + 1e-12);
  }

  clear(): void {
    this.buf.fill(0);
    this.endSample = null;
  }
}
