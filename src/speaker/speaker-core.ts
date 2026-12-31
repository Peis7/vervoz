// What the speaker worker does, without the messaging, so it can be tested in Node with the real model.
//
// Sound: numbered chunks from the worklet go into a 30 s ring buffer (D26). Speech: word times from TinyASR (on the
// same clock) become stretches and 1.5 s windows. Each window is turned into a voiceprint and then:
//  - while matching, compared with the enrolled voices and discarded at once (D27, section 8: no voiceprint is kept
//    for anyone who is not enrolled);
//  - while enrolling, kept until the enrollment finishes and averaged into the new voice's voiceprint.
// Voiceprints live only in memory and are erased by clearVoices() or when the worker ends (D29).
import { cosine } from './campplus';
import { ENROLL_TARGET_SECONDS, finishEnrollment, type EnrollFailure } from './enrollment';
import { decide, MAX_QUEUE_SECONDS, RATE, Smoother, StretchTracker, type Label, type Span } from './matching';
import { SampleRing } from './sample-ring';

export const RING_SECONDS = 30;
/** About 6 voices per event (D29). */
export const MAX_VOICES = 6;
/** Without new words for this long after a stretch's end, the stretch has ended (TinyASR's words come late). */
const IDLE_CLOSE = 2 * RATE;

export interface Embedder {
  embed(samples: Float32Array): Promise<Float32Array>;
}

/** A window's result for the page: where it was, and the name after the two-window rule (null: no name). */
export interface WindowDecision {
  start: number;
  end: number;
  label: Label | null;
  /** Best and second-best similarity (for testing and tuning; numbers only). */
  best: number | null;
  second: number | null;
}

export type CoreEvent =
  | { type: 'decisions'; decisions: WindowDecision[] }
  | { type: 'enroll-progress'; speechSeconds: number; target: number }
  | { type: 'enroll-done'; ok: true; number: number; consistency: number }
  | { type: 'enroll-done'; ok: false; reason: EnrollFailure; closeTo?: number }
  | { type: 'voices'; numbers: number[] }
  | { type: 'speed'; ms: number };

interface Queued extends Span {
  enroll: boolean;
}

export class SpeakerCore {
  readonly ring = new SampleRing(RING_SECONDS * RATE);
  private readonly tracker = new StretchTracker();
  private readonly smoother = new Smoother<{ start: number; end: number; best: number | null; second: number | null }>();
  private queue: Queued[] = [];
  private voices: { number: number; print: Float32Array }[] = [];
  private nextNumber = 1;
  private enrolling: { target: number; windows: Float32Array[]; levels: number[]; finishing: boolean } | null = null;
  private busy = false;
  private recentMs: number[] = [];

  constructor(
    private readonly model: Embedder,
    private readonly emit: (e: CoreEvent) => void,
    firstNumber = 1,
  ) {
    this.nextNumber = firstNumber;
  }

  get voiceNumbers(): number[] {
    return this.voices.map((v) => v.number);
  }

  get isEnrolling(): boolean {
    return this.enrolling !== null;
  }

  audio(first: number, pcm: Float32Array): void {
    this.ring.write(first, pcm);
    pcm.fill(0);
    const end = this.tracker.currentEnd;
    if (end !== null && this.ring.span && this.ring.span.end > end + IDLE_CLOSE) this.endStretch();
    else if (this.queue.length) void this.pump();
  }

  /** Word times (start and end sample) from committed and open words. */
  words(spans: Span[]): void {
    if (this.enrolling?.finishing) return;
    for (const s of [...spans].sort((a, b) => a.start - b.start)) {
      const { windows, ended } = this.tracker.add(s);
      if (ended && !this.enrolling) this.release(this.smoother.flush());
      this.enqueue(windows);
    }
    if (this.enrolling && !this.enrolling.finishing) {
      const speech = this.tracker.speechSamples / RATE;
      this.emit({ type: 'enroll-progress', speechSeconds: speech, target: this.enrolling.target });
      if (speech >= this.enrolling.target) {
        this.enrolling.finishing = true;
        this.enqueue(this.tracker.close());
      }
    }
    void this.pump();
  }

  private endStretch(): void {
    this.enqueue(this.tracker.close());
    if (!this.enrolling) this.release(this.smoother.flush());
    void this.pump();
  }

  private enqueue(windows: Span[]): void {
    for (const w of windows) this.queue.push({ ...w, enroll: this.enrolling !== null });
  }

  private release(out: { item: { start: number; end: number; best: number | null; second: number | null }; label: Label }[]) {
    if (out.length) this.emit({ type: 'decisions', decisions: out.map((o) => ({ ...o.item, label: o.label })) });
  }

  /** Processes queued windows one at a time; speaker work never blocks captions, which run in another worker. */
  async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        this.dropIfBehind();
        const w = this.queue[0];
        if (!w) break;
        const span = this.ring.span;
        if (!span || w.end > span.end) break; // its sound has not arrived yet
        this.queue.shift();
        const x = this.ring.read(w.start, w.end);
        if (!x) {
          // Its sound is no longer held (older than 30 s): no name.
          if (!w.enroll) this.emit({ type: 'decisions', decisions: [{ start: w.start, end: w.end, label: null, best: null, second: null }] });
          continue;
        }
        const level = this.ring.levelDb(w.start, w.end) ?? -Infinity;
        const t0 = performance.now();
        let print: Float32Array;
        try {
          print = await this.model.embed(x);
        } finally {
          x.fill(0);
        }
        this.recentMs.push(performance.now() - t0);
        if (this.recentMs.length > 8) this.recentMs.shift();
        this.emit({ type: 'speed', ms: this.recentMs.reduce((a, b) => a + b, 0) / this.recentMs.length });
        if (w.enroll) {
          if (this.enrolling) {
            this.enrolling.windows.push(print);
            this.enrolling.levels.push(level);
          } else print.fill(0);
        } else {
          const scored = decide(this.voices.map((v) => ({ number: v.number, score: cosine(v.print, print) })));
          print.fill(0);
          this.release(this.smoother.push({ start: w.start, end: w.end, best: scored.best, second: scored.second }, scored.label));
        }
      }
      if (this.enrolling?.finishing && !this.queue.some((q) => q.enroll)) this.completeEnrollment();
    } finally {
      this.busy = false;
    }
  }

  /**
   * If the waiting work passes 2 s (queued windows times the measured time per window), the oldest windows are
   * dropped and get no name. Words arrive in bursts, so a few queued windows are normal.
   */
  private dropIfBehind(): void {
    const msPerWindow = this.recentMs.length ? this.recentMs.reduce((a, b) => a + b, 0) / this.recentMs.length : 100;
    const maxQueued = Math.max(1, Math.floor((MAX_QUEUE_SECONDS * 1000) / msPerWindow));
    const dropped: WindowDecision[] = [];
    while (this.queue.filter((q) => !q.enroll).length > maxQueued) {
      const i = this.queue.findIndex((q) => !q.enroll);
      const [w] = this.queue.splice(i, 1);
      dropped.push({ start: w.start, end: w.end, label: null, best: null, second: null });
    }
    if (dropped.length) this.emit({ type: 'decisions', decisions: dropped });
  }

  enrollStart(target = ENROLL_TARGET_SECONDS): boolean {
    if (this.voices.length >= MAX_VOICES) return false;
    this.resetSpeech();
    this.enrolling = { target, windows: [], levels: [], finishing: false };
    this.emit({ type: 'enroll-progress', speechSeconds: 0, target });
    return true;
  }

  enrollCancel(): void {
    if (!this.enrolling) return;
    for (const w of this.enrolling.windows) w.fill(0);
    this.enrolling = null;
    this.resetSpeech();
  }

  private completeEnrollment(): void {
    const e = this.enrolling!;
    this.enrolling = null;
    this.resetSpeech();
    const result = finishEnrollment(e.windows, e.levels, this.voices);
    if (result.ok) {
      const number = this.nextNumber++;
      this.voices.push({ number, print: result.print });
      this.emit({ type: 'enroll-done', ok: true, number, consistency: result.consistency });
      this.emit({ type: 'voices', numbers: this.voiceNumbers });
    } else {
      this.emit({ type: 'enroll-done', ok: false, reason: result.reason, closeTo: result.closeTo });
    }
  }

  deleteVoice(number: number): void {
    const i = this.voices.findIndex((v) => v.number === number);
    if (i < 0) return;
    this.voices[i].print.fill(0);
    this.voices.splice(i, 1);
    this.emit({ type: 'voices', numbers: this.voiceNumbers });
  }

  /** The event ended: erase every voiceprint and start numbering again. */
  clearVoices(): void {
    for (const v of this.voices) v.print.fill(0);
    this.voices = [];
    this.nextNumber = 1;
    this.enrollCancel();
    this.emit({ type: 'voices', numbers: [] });
  }

  /** Captions stopped: wipe the sound and the speech state. Voices stay until the event ends. */
  stop(): void {
    this.enrollCancel();
    this.resetSpeech();
    this.ring.clear();
  }

  private resetSpeech(): void {
    this.tracker.reset();
    this.smoother.reset();
    this.queue = [];
  }
}
