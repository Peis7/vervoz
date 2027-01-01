// Finished sentences for translation (TRANSLATION.md T50, T51). Only committed words are used, never partial ones,
// so a translated sentence never has to change. A sentence ends at the first of:
//   - TinyASR's `eou` (a pause where a sentence may end);
//   - a committed word ending in sentence punctuation;
//   - a change of speaker, once the words' names are settled;
//   - MAX_WORDS committed words, cut at the longest recent pause.
// Pauses are measured between word starts: TinyASR's word `end` comes too early to use (see CLAUDE.md).
import type { AsrEvent, Word } from '../tinyasr/engine';

export const MAX_WORDS = 25;
/** When cutting a long run, the first sentence keeps at least this many words. */
export const MIN_CUT_WORDS = 8;

const SENTENCE_END = /[.!?…。？！]["'»”’)\]]*$/;

/** A word's place on the event clock, to find it again after its speaker name is filled in. */
export const wordKey = (w: Word): number => w.startSample ?? Math.round(w.start * 16000);

const named = (w: Word) => w.speaker !== undefined && w.speaker !== null;

export class SentenceSplitter {
  private open: Word[] = [];

  /** Feeds caption events; returns the sentences they finished, oldest first. */
  push(events: readonly AsrEvent[]): Word[][] {
    const out: Word[][] = [];
    for (const e of events) {
      if (e.type === 'commit') {
        for (const w of e.words) {
          if (w.text === '\n' || w.text === '\n\n') continue;
          this.open.push(w);
          if (SENTENCE_END.test(w.text)) out.push(this.take(this.open.length));
          else if (this.open.length >= MAX_WORDS) out.push(this.take(this.cutPoint()));
        }
      } else if (e.type === 'eou') {
        if (this.open.length) out.push(this.take(this.open.length));
      } else if (e.type === 'replace') {
        // The optional paragraph model rewrote the committed words (Vervoz does not load it). Words not yet in a
        // sentence are dropped rather than mixed with the rewritten text.
        this.open = [];
      }
    }
    return out;
  }

  /**
   * Gives the open words their settled speaker names (from the caption state, matched by time), and ends the sentence
   * where the name changes.
   */
  relabel(committed: readonly Word[]): Word[][] {
    if (!this.open.length) return [];
    const byKey = new Map(committed.filter(named).map((w) => [wordKey(w), w.speaker]));
    this.open = this.open.map((w) => (byKey.has(wordKey(w)) ? { ...w, speaker: byKey.get(wordKey(w)) } : w));
    const out: Word[][] = [];
    for (;;) {
      const first = this.open.findIndex(named);
      if (first < 0) break;
      const change = this.open.findIndex((w, i) => i > first && named(w) && w.speaker !== this.open[first].speaker);
      if (change < 0) break;
      out.push(this.take(change));
    }
    return out;
  }

  /** The words not in a sentence yet, as one last sentence (when captions stop). */
  flush(): Word[][] {
    return this.open.length ? [this.take(this.open.length)] : [];
  }

  reset(): void {
    this.open = [];
  }

  get pending(): number {
    return this.open.length;
  }

  private take(n: number): Word[] {
    return this.open.splice(0, n);
  }

  /** After the longest pause between word starts, keeping at least MIN_CUT_WORDS words in the first part. */
  private cutPoint(): number {
    let best = this.open.length;
    let gap = -1;
    for (let i = MIN_CUT_WORDS; i < this.open.length; i++) {
      const g = this.open[i].start - this.open[i - 1].start;
      if (g >= gap) {
        gap = g;
        best = i;
      }
    }
    return best;
  }
}

/** Sentence text as captions show it. */
export function sentenceText(words: readonly Word[]): string {
  let s = '';
  for (const w of words) s += (s && !w.join ? ' ' : '') + w.text;
  return s;
}

/** Text with something to translate: at least one letter or digit (T55). */
export const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
