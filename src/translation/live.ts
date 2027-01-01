// Live translation of finished sentences (TRANSLATION.md T52–T57, T62–T64). Each sentence is numbered and keeps its
// original text, its translation and its place in the captions together. Sentences go to the translation worker one
// at a time, so the waiting ones can still be skipped. Nothing here is saved, sent over the network or logged.
import type { Word } from '../tinyasr/engine';
import type { FileErrorKind } from '../tinyasr/integrity';
import type { FromTranslation, ToTranslation } from './protocol';
import { hasWords, sentenceText, wordKey } from './sentences';

export type SentenceState = 'waiting' | 'translating' | 'done' | 'skipped' | 'none' | 'failed';

export interface LiveSentence {
  id: number;
  /** Event-clock key of the first and last word, to place the sentence beside the captions and find its speaker. */
  firstKey: number;
  lastKey: number;
  text: string;
  /** Seconds of speech, from word starts. */
  seconds: number;
  state: SentenceState;
  /** The route it is translated through (such as "es-en+en-pt"): a new target does not translate old sentences. */
  route: string;
  translation?: string;
  ms?: number;
}

export type LiveStatus = 'off' | 'loading' | 'ready' | 'failed';

export interface LiveView {
  status: LiveStatus;
  sentences: readonly LiveSentence[];
  /** Why translation stopped: a file problem (with its file), or the worker failed twice. */
  problem: { kind: FileErrorKind | 'crashed'; file?: string } | null;
}

export interface TranslatorPort {
  post(m: ToTranslation): void;
  terminate(): void;
}

/** Creates a worker; `onMessage` gets its messages, `onCrash` its uncaught errors. */
export type WorkerFactory = (onMessage: (m: FromTranslation) => void, onCrash: () => void) => TranslatorPort;

/** T57: at most this much speech may wait; older waiting sentences are skipped and marked "Not translated". */
export const MAX_WAITING_SECONDS = 10;
/** Sentences kept for the screen; a translation arriving for an older one is dropped (T52). */
export const KEEP_SENTENCES = 40;
/** The length a sentence's last word is counted as, since word ends come early. */
const LAST_WORD_SECONDS = 0.5;
/** T63: restart the worker once; a second failure turns translation off. */
const MAX_RESTARTS = 1;

export class LiveTranslator {
  private port: TranslatorPort | null = null;
  private route: string[] = [];
  private sentences: LiveSentence[] = [];
  private status: LiveStatus = 'off';
  private problem: LiveView['problem'] = null;
  private nextId = 1;
  private inFlight: number | null = null;
  private restarts = 0;
  /** Each worker gets a number, so messages from a replaced one are ignored. */
  private generation = 0;

  constructor(
    private factory: WorkerFactory,
    private onChange: (v: LiveView) => void = () => {},
  ) {}

  /** The current route, as sentences carry it. */
  routeKey(): string {
    return this.route.join('+');
  }

  view(): LiveView {
    return { status: this.status, sentences: this.sentences, problem: this.problem };
  }

  /**
   * Starts translating through `route` (one direction, or two through English). A new route restarts the worker, so
   * the old models' memory is returned (T62), and forgets the waiting sentences (T56).
   */
  start(route: readonly string[]): void {
    this.route = [...route];
    this.restarts = 0;
    this.problem = null;
    this.sentences = this.sentences.filter((s) => s.state !== 'waiting' && s.state !== 'translating');
    this.spawn();
  }

  /** Stops translating and forgets every sentence (translation off, or the event ends). */
  stop(): void {
    this.kill();
    this.status = 'off';
    this.problem = null;
    this.sentences = [];
    this.emit();
  }

  /** Forgets every sentence, as when captions are cleared. The worker stays. */
  clear(): void {
    if (this.inFlight !== null) this.port?.post({ type: 'cancel' });
    this.sentences = [];
    this.inFlight = null;
    this.emit();
  }

  /** A finished sentence (committed words only). */
  add(words: readonly Word[]): void {
    if (!words.length || this.status === 'off' || this.status === 'failed') return;
    const text = sentenceText(words);
    const seconds = words[words.length - 1].start - words[0].start + LAST_WORD_SECONDS;
    this.sentences.push({
      id: this.nextId++,
      firstKey: wordKey(words[0]),
      lastKey: wordKey(words[words.length - 1]),
      text,
      seconds,
      // T55: nothing to translate in empty text or symbols.
      state: hasWords(text) ? 'waiting' : 'none',
      route: this.route.join('+'),
    });
    this.trim();
    this.pump();
    this.emit();
  }

  private spawn(): void {
    this.kill();
    const gen = ++this.generation;
    this.status = 'loading';
    this.port = this.factory(
      (m) => {
        if (gen === this.generation) this.onMessage(m);
      },
      () => {
        if (gen === this.generation) this.crashed();
      },
    );
    this.port.post({ type: 'init' });
    this.emit();
  }

  private kill(): void {
    this.generation++;
    this.port?.terminate();
    this.port = null;
    if (this.inFlight !== null) {
      const s = this.find(this.inFlight);
      if (s && s.state === 'translating') s.state = 'waiting';
    }
    this.inFlight = null;
  }

  private onMessage(m: FromTranslation): void {
    switch (m.type) {
      case 'ready':
        this.port?.post({ type: 'load', route: this.route });
        break;
      case 'loaded':
        this.status = 'ready';
        this.pump();
        this.emit();
        break;
      case 'result': {
        const s = this.find(m.id);
        if (m.id === this.inFlight) this.inFlight = null;
        if (s && s.state === 'translating') {
          s.state = 'done';
          s.translation = m.text;
          s.ms = m.ms;
        }
        this.pump();
        this.emit();
        break;
      }
      case 'error':
        if (m.kind === 'engine' || m.kind === 'translate') this.crashed();
        else {
          // A missing or refused file: restarting would not help.
          this.kill();
          this.status = 'failed';
          this.problem = { kind: m.kind, file: m.file };
          this.emit();
        }
        break;
      case 'progress':
      case 'memory':
        break;
    }
  }

  private crashed(): void {
    if (this.restarts < MAX_RESTARTS) {
      this.restarts++;
      this.spawn();
      return;
    }
    this.kill();
    this.status = 'failed';
    this.problem = { kind: 'crashed' };
    for (const s of this.sentences) if (s.state === 'waiting') s.state = 'failed';
    this.emit();
  }

  private pump(): void {
    // T57: never let more than MAX_WAITING_SECONDS of speech wait; skip the oldest, and say so.
    const waiting = this.sentences.filter((s) => s.state === 'waiting');
    let total = waiting.reduce((n, s) => n + s.seconds, 0);
    for (const s of waiting) {
      if (total <= MAX_WAITING_SECONDS) break;
      s.state = 'skipped';
      total -= s.seconds;
    }
    if (this.status !== 'ready' || this.inFlight !== null || !this.port) return;
    const next = this.sentences.find((s) => s.state === 'waiting');
    if (!next) return;
    next.state = 'translating';
    this.inFlight = next.id;
    this.port.post({ type: 'translate', id: next.id, text: next.text });
  }

  private trim(): void {
    // A sentence in translation stays counted in `inFlight`: its result is dropped when it arrives (T52).
    if (this.sentences.length > KEEP_SENTENCES) this.sentences.splice(0, this.sentences.length - KEEP_SENTENCES);
  }

  private find(id: number): LiveSentence | undefined {
    return this.sentences.find((s) => s.id === id);
  }

  private emit(): void {
    this.onChange({ status: this.status, sentences: [...this.sentences], problem: this.problem });
  }
}
