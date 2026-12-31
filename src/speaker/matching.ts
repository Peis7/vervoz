// Speaker matching rules (D26, D27), as pure functions and small state machines so they can be tested without the
// model. All times are sample numbers on the shared event clock (16 kHz).

export const RATE = 16000;
/** 1.5 s windows every 0.75 s. */
export const WINDOW = 1.5 * RATE;
export const HOP = 0.75 * RATE;
/** A stretch of speech shorter than this gets no match. */
export const MIN_STRETCH = 1 * RATE;
/** Words closer than this belong to the same stretch of speech. */
export const JOIN_GAP = 0.5 * RATE;
/**
 * For finding speech, a word lasts at least this long. TinyASR's word `end` is often only 40 ms after its `start`
 * (it marks where the word was decided, not where its sound stops), so gaps measured from it look like pauses
 * between ordinary words and would cut speech into pieces too short to match.
 */
export const MIN_WORD = 0.3 * RATE;
/** A name needs at least this cosine similarity... */
export const THRESHOLD = 0.55;
/** ...and must beat the second best by this much. */
export const MARGIN = 0.1;
/** Speaker work waiting may pass this many seconds; beyond it the oldest windows are dropped and get no name. */
export const MAX_QUEUE_SECONDS = 2;

/** A speaker number, or 'unknown' for a voice that is not enrolled. */
export type Label = number | 'unknown';

export interface Scored {
  label: Label;
  best: number;
  second: number;
}

/** Picks a name from the similarities to each enrolled voice: only with a clear, high enough best score. */
export function decide(scores: { number: number; score: number }[]): Scored {
  let best = -1;
  let second = -1;
  let who: number | null = null;
  for (const s of scores) {
    if (s.score > best) {
      second = best;
      best = s.score;
      who = s.number;
    } else if (s.score > second) second = s.score;
  }
  // With one voice enrolled there is no second best: the margin is measured against 0.
  const runnerUp = Math.max(second, 0);
  const label: Label = who !== null && best >= THRESHOLD && best - runnerUp >= MARGIN ? who : 'unknown';
  return { label, best, second };
}

/**
 * The speaker changes only after two windows in a row agree. Results are released in order; a window that differs
 * from the current speaker is held until the next one shows whether it was a change (both get the new name) or a
 * flicker (it gets the current name). Before the first speaker, the first window decides.
 */
export class Smoother<T> {
  private current: Label | null = null;
  private pending: { item: T; raw: Label } | null = null;

  get speaker(): Label | null {
    return this.current;
  }

  push(item: T, raw: Label): { item: T; label: Label }[] {
    const out: { item: T; label: Label }[] = [];
    if (this.current === null) {
      this.current = raw;
      out.push({ item, label: raw });
      return out;
    }
    if (raw === this.current) {
      if (this.pending) out.push({ item: this.pending.item, label: this.current });
      this.pending = null;
      out.push({ item, label: raw });
    } else if (this.pending && this.pending.raw === raw) {
      this.current = raw;
      out.push({ item: this.pending.item, label: raw }, { item, label: raw });
      this.pending = null;
    } else {
      if (this.pending) out.push({ item: this.pending.item, label: this.current });
      this.pending = { item, raw };
    }
    return out;
  }

  /** Releases a held window with the current name (a single window cannot change the speaker). */
  flush(): { item: T; label: Label }[] {
    if (!this.pending || this.current === null) return [];
    const out = [{ item: this.pending.item, label: this.current }];
    this.pending = null;
    return out;
  }

  reset(): void {
    this.current = null;
    this.pending = null;
  }
}

export interface Span {
  start: number;
  end: number;
}

/**
 * Builds stretches of speech from word times (words less than 0.5 s apart) and cuts them into windows: 1.5 s every
 * 0.75 s while the stretch grows, then, when it ends, one last window reaching its end. A stretch of 1 to 1.5 s gets
 * one window of its own length; a shorter one gets none.
 */
export class StretchTracker {
  private cur: Span | null = null;
  private nextStart = 0;
  private lastWindowEnd = -1;
  /** Everything before this has been handled. */
  private doneUntil = -Infinity;
  /** Speech in stretches that have ended, and in the current one. */
  private closedSpeech = 0;

  get speechSamples(): number {
    return this.closedSpeech + (this.cur ? this.cur.end - this.cur.start : 0);
  }

  get currentEnd(): number | null {
    return this.cur?.end ?? null;
  }

  /** Adds a word's time. Returns windows that are now complete, and whether a stretch ended before it. */
  add(word: Span): { windows: Span[]; ended: boolean } {
    const span = { start: word.start, end: Math.max(word.end, word.start + MIN_WORD) };
    const windows: Span[] = [];
    let ended = false;
    if (span.end <= span.start || span.end <= this.doneUntil) return { windows, ended };
    const start = Math.max(span.start, this.doneUntil);
    if (this.cur && start > this.cur.end + JOIN_GAP) {
      windows.push(...this.close());
      ended = true;
    }
    if (!this.cur) {
      this.cur = { start, end: span.end };
      this.nextStart = start;
      this.lastWindowEnd = -1;
    } else {
      this.cur.end = Math.max(this.cur.end, span.end);
    }
    while (this.nextStart + WINDOW <= this.cur.end) {
      windows.push({ start: this.nextStart, end: this.nextStart + WINDOW });
      this.lastWindowEnd = this.nextStart + WINDOW;
      this.nextStart += HOP;
    }
    return { windows, ended };
  }

  /** Ends the current stretch (a pause, or enrollment finishing) and returns its last window, if any. */
  close(): Span[] {
    const c = this.cur;
    if (!c) return [];
    this.cur = null;
    this.doneUntil = c.end;
    this.closedSpeech += c.end - c.start;
    const len = c.end - c.start;
    if (len < MIN_STRETCH) return [];
    if (this.lastWindowEnd < 0) return [{ start: c.start, end: c.end }];
    if (this.lastWindowEnd < c.end - HOP / 2) return [{ start: c.end - WINDOW, end: c.end }];
    return [];
  }

  reset(): void {
    this.cur = null;
    this.lastWindowEnd = -1;
    this.doneUntil = -Infinity;
    this.closedSpeech = 0;
  }
}
