// The caption path inside the recognition worker, without the messaging: level gate, then a bounded queue, then
// TinyASR, with every sample's number on the shared event clock carried alongside (D25). Words leave with their
// times on that clock, so the speaker worker can find the same sound. Separate from the worker so it can be tested
// on the real engine in Node.
import { BoundedAudioQueue } from '../audio/bounded-queue';
import { LevelGate, type GateOutput } from '../audio/gate';
import { SampleRuns, SessionClock } from '../audio/sample-runs';
import type { AsrEvent, Word } from './engine';

/** The part of TinyAsrEngine the pipeline uses. */
export interface SessionEngine {
  readonly hasSession: boolean;
  startSession(lang: string): void;
  push(pcm: Float32Array): AsrEvent[];
  finish(): AsrEvent[];
}

export class CaptionPipeline {
  readonly gate = new LevelGate();
  private readonly gateRuns = new SampleRuns();
  private readonly queue: BoundedAudioQueue;
  private readonly queueRuns = new SampleRuns();
  private clock = new SessionClock();
  private seenDrops = 0;
  /** The next sample number expected from the worklet. Numbers never go back during an event. */
  private next: number | null = null;

  constructor(
    private readonly engine: SessionEngine,
    maxQueuedSamples: number,
  ) {
    this.queue = new BoundedAudioQueue(maxQueuedSamples);
  }

  /** Samples waiting for the recognizer. */
  get queued(): number {
    return this.queue.samples;
  }

  /** Samples dropped in this session because the recognizer fell behind. */
  get dropped(): number {
    return this.queue.dropped;
  }

  /** Event sample number of the first sample pushed into the current session (null before any). */
  get sessionStartSample(): number | null {
    return this.clock.startSample;
  }

  /**
   * A chunk from the worklet; `first` is the number of its first sample. The chunk is zeroed. Returns the gate's
   * levels, or null when no session runs (the sound is then discarded).
   */
  audio(first: number, chunk: Float32Array): GateOutput | null {
    if (!this.engine.hasSession || (this.next !== null && first < this.next)) {
      chunk.fill(0);
      return null;
    }
    this.next = first + chunk.length;
    this.gateRuns.push(first, chunk.length);
    const g = this.gate.process(chunk);
    chunk.fill(0);
    this.queueRuns.pushRuns(this.gateRuns.take(g.pcm.length));
    if (g.pcm.length) this.queue.push(g.pcm);
    const dropped = this.queue.dropped - this.seenDrops;
    if (dropped > 0) {
      // The oldest sound is gone, so are its numbers: the clock skips them.
      this.queueRuns.take(dropped);
      this.seenDrops = this.queue.dropped;
    }
    return g;
  }

  /** Pushes everything queued into TinyASR and returns its events, with times on the event clock. */
  drain(): AsrEvent[] {
    if (!this.engine.hasSession || this.queue.samples === 0) return [];
    const pcm = this.queue.takeAll();
    this.clock.append(this.queueRuns.take(pcm.length));
    try {
      return this.withEventTimes(this.engine.push(pcm));
    } finally {
      pcm.fill(0);
    }
  }

  /**
   * Starts a session in `lang`. A running session (a language change) is drained and finished first; its last
   * events are returned. The new session's clock starts at the next sample pushed into it.
   */
  start(lang: string): AsrEvent[] {
    const last = this.finish();
    this.engine.startSession(lang);
    return last;
  }

  /** Finishes the session, if any, and returns its last events. */
  stop(): AsrEvent[] {
    return this.finish();
  }

  private finish(): AsrEvent[] {
    let events: AsrEvent[] = [];
    if (this.engine.hasSession) events = [...this.drain(), ...this.withEventTimes(this.engine.finish())];
    this.gate.reset();
    this.gateRuns.clear();
    this.queue.clear();
    this.queueRuns.clear();
    this.seenDrops = 0;
    this.clock = new SessionClock();
    return events;
  }

  private withEventTimes(events: AsrEvent[]): AsrEvent[] {
    const c = this.clock;
    const word = (w: Word): Word => ({
      ...w,
      startSample: c.secondsToEvent(w.start),
      ...(w.end !== undefined ? { endSample: c.secondsToEvent(w.end) } : {}),
    });
    return events.map((e) => {
      switch (e.type) {
        case 'commit':
        case 'replace':
          return { ...e, words: e.words.map(word) };
        case 'partial':
          return { ...e, open: e.open.map(word), tail: e.tail.map(word) };
        case 'eou':
          return { ...e, atSample: c.secondsToEvent(e.at) };
      }
    });
  }
}
