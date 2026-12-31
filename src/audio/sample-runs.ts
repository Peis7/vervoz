// The shared event clock (D25). The AudioWorklet numbers every 16 kHz sample with a counter that never goes back
// during an event, and both workers receive the same numbered chunks. Numbers can jump forward (the microphone was
// reopened, or sound was dropped), so the clock is kept as runs of consecutive sample numbers, never as sound.

export const CLOCK_RATE = 16000;

/** `length` consecutive samples numbered from `start`. */
export interface Run {
  start: number;
  length: number;
}

/**
 * The sample numbers of the sound inside a first-in, first-out stage (the level gate, the audio queue). Push the
 * numbers when sound goes in, take as many as come out. Holds numbers only.
 */
export class SampleRuns {
  private runs: Run[] = [];
  private total = 0;

  get size(): number {
    return this.total;
  }

  push(start: number, length: number): void {
    if (length <= 0) return;
    const last = this.runs[this.runs.length - 1];
    if (last && last.start + last.length === start) last.length += length;
    else this.runs.push({ start, length });
    this.total += length;
  }

  pushRuns(runs: Run[]): void {
    for (const r of runs) this.push(r.start, r.length);
  }

  /** Removes and returns the numbers of the next `n` samples (fewer if fewer are held). */
  take(n: number): Run[] {
    const out: Run[] = [];
    while (n > 0 && this.runs.length) {
      const r = this.runs[0];
      if (r.length <= n) {
        out.push(this.runs.shift()!);
        n -= r.length;
        this.total -= r.length;
      } else {
        out.push({ start: r.start, length: n });
        r.start += n;
        r.length -= n;
        this.total -= n;
        n = 0;
      }
    }
    return out;
  }

  clear(): void {
    this.runs = [];
    this.total = 0;
  }
}

/**
 * Maps TinyASR's session time to the event clock. TinyASR counts only the samples pushed into the session, from 0;
 * record the numbers of those samples here, in push order. `startSample` is the number of the first one.
 */
export class SessionClock {
  /** Session sample offset at the start of each run, and the run. */
  private offsets: number[] = [];
  private runs: Run[] = [];
  private pushed = 0;

  get startSample(): number | null {
    return this.runs.length ? this.runs[0].start : null;
  }

  /** Samples pushed into the session so far. */
  get length(): number {
    return this.pushed;
  }

  append(runs: Run[]): void {
    for (const r of runs) {
      if (r.length <= 0) continue;
      const last = this.runs[this.runs.length - 1];
      if (last && last.start + last.length === r.start) last.length += r.length;
      else {
        this.offsets.push(this.pushed);
        this.runs.push({ ...r });
      }
      this.pushed += r.length;
    }
  }

  /**
   * The event sample number of session sample `s`. Times past the end (TinyASR can report an end a step ahead)
   * continue the last run; times before the first sample give the first sample.
   */
  toEvent(s: number): number {
    const n = this.runs.length;
    if (n === 0) return Math.max(0, Math.round(s));
    s = Math.max(0, Math.round(s));
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.offsets[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return this.runs[lo].start + (s - this.offsets[lo]);
  }

  /** The event sample number of a TinyASR time in seconds. */
  secondsToEvent(sec: number): number {
    return this.toEvent(sec * CLOCK_RATE);
  }
}
