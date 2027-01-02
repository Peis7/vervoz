// The queue of translated sentences waiting to be spoken (VOICE.md V30 to V38). Pure logic, tested in Node; the page
// gives it a speaker that plays from memory.
//
// - Finished translated sentences only, in order, one at a time (V30, V31). The page adds only sentences in state
//   "done" with a translation: never the original shown as a fallback, never a sentence still being translated (V34).
// - More than two sentences or 10 s of speech waiting: the oldest waiting ones are skipped, and the state is "behind"
//   until it catches up (V32). The one being spoken is never cut (V33).
// - A sentence is spoken at most once, even if it is translated again (V35).
// - Numbers are written out for the voice; a sentence whose numbers cannot be read safely is skipped and marked (V38).
// - `stop()` stops at once and empties the queue (V37).
// Nothing here is saved, sent or logged.
import { forVoice, type NumberLang } from './numbers';

export interface Speaker {
  /** Speaks one sentence; resolves when it has been heard or stopped. Rejects if the engine failed. */
  speak(text: string): Promise<void>;
  /** Stops the sentence being spoken, at once. */
  stop(): void;
}

export type QueueState = 'idle' | 'speaking' | 'behind';

export interface QueueView {
  state: QueueState;
  /** The key of the sentence being spoken. */
  speaking: string | null;
  /** Keys of sentences skipped because the voice fell behind (recent ones). */
  skipped: readonly string[];
  /** Keys of sentences not spoken because a number could not be read safely (recent ones). */
  unspeakable: readonly string[];
}

export const MAX_WAITING = 2;
export const MAX_WAITING_SECONDS = 10;
/** About 150 words a minute. */
export const WORDS_PER_SECOND = 2.5;
const KEEP_KEYS = 200;

const secondsOf = (text: string) => text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND;

interface Item {
  key: string;
  text: string;
}

export class VoiceQueue {
  private waiting: Item[] = [];
  private current: Item | null = null;
  private behind = false;
  private seen = new Set<string>();
  private skipped: string[] = [];
  private unspeakable: string[] = [];
  private running = false;
  /** Bumped by stop(), so a loop from before it ends quietly. */
  private generation = 0;

  constructor(
    private speaker: Speaker,
    private lang: NumberLang,
    private onChange: (v: QueueView) => void = () => {},
    private onError: (err: unknown) => void = () => {},
  ) {}

  view(): QueueView {
    return {
      state: this.current || this.waiting.length ? (this.behind ? 'behind' : 'speaking') : 'idle',
      speaking: this.current?.key ?? null,
      skipped: this.skipped,
      unspeakable: this.unspeakable,
    };
  }

  /** Marks sentences as already handled, so they are never spoken (those on screen when the voice is turned on). */
  ignore(keys: Iterable<string>): void {
    for (const k of keys) this.remember(k);
  }

  /** A finished translated sentence. Ignored if this key was seen before. */
  add(key: string, translation: string): void {
    if (this.seen.has(key)) return;
    this.remember(key);
    const text = forVoice(translation, this.lang);
    if (text === null || !/\p{L}/u.test(text)) {
      if (text === null) this.unspeakable = [...this.unspeakable, key].slice(-KEEP_KEYS);
      this.emit();
      return;
    }
    this.waiting.push({ key, text });
    this.trim();
    this.emit();
    void this.pump();
  }

  /** Stops at once and empties the queue. What was seen stays seen. */
  stop(): void {
    this.generation++;
    this.waiting = [];
    this.current = null;
    this.behind = false;
    this.running = false;
    this.speaker.stop();
    this.emit();
  }

  private remember(key: string): void {
    this.seen.add(key);
    if (this.seen.size > KEEP_KEYS * 2) {
      const old = [...this.seen].slice(0, KEEP_KEYS);
      for (const k of old) this.seen.delete(k);
    }
  }

  /** Skips the oldest waiting sentences while too much is waiting; the newest always stays. */
  private trim(): void {
    while (this.waiting.length > 1) {
      const secs = this.waiting.reduce((n, w) => n + secondsOf(w.text), 0);
      if (this.waiting.length <= MAX_WAITING && secs <= MAX_WAITING_SECONDS) break;
      const dropped = this.waiting.shift()!;
      this.skipped = [...this.skipped, dropped.key].slice(-KEEP_KEYS);
      this.behind = true;
    }
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const gen = this.generation;
    try {
      while (gen === this.generation) {
        const next = this.waiting.shift();
        if (!next) break;
        this.current = next;
        this.emit();
        await this.speaker.speak(next.text);
        if (gen !== this.generation) return;
        this.current = null;
        if (!this.waiting.length) this.behind = false;
        this.emit();
      }
    } catch (err) {
      if (gen !== this.generation) return;
      this.current = null;
      this.waiting = [];
      this.behind = false;
      this.emit();
      this.onError(err);
    } finally {
      if (gen === this.generation) this.running = false;
    }
  }

  private emit(): void {
    this.onChange(this.view());
  }
}
