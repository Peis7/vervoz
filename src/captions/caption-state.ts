import type { AsrEvent, Word } from '../tinyasr/engine';

export interface CaptionState {
  /** Final words, newest last. Only the most recent are kept: the screen shows a few lines, and no transcript is saved. */
  committed: Word[];
  /** Words that may still change (replaced by each partial). */
  open: Word[];
  tail: Word[];
  /** Committed words not yet given to screen readers. */
  announce: string;
}

export const MAX_KEPT_WORDS = 300;

export const emptyCaptions: CaptionState = { committed: [], open: [], tail: [], announce: '' };

export function applyEvents(state: CaptionState, events: AsrEvent[], maxWords = MAX_KEPT_WORDS): CaptionState {
  let { committed, open, tail } = state;
  let announce = '';
  for (const e of events) {
    if (e.type === 'commit') {
      committed = committed.concat(e.words);
      announce += (announce ? ' ' : '') + wordsToText(e.words);
      open = [];
      tail = [];
    } else if (e.type === 'replace') {
      committed = e.words.slice();
      open = [];
      tail = [];
    } else if (e.type === 'partial') {
      open = e.open;
      tail = e.tail;
    }
  }
  if (committed.length > maxWords) committed = committed.slice(committed.length - maxWords);
  return { committed, open, tail, announce };
}

/** Words as text: a space before each, unless it is joined to the previous one; line breaks as given. */
export function wordsToText(words: Word[], joinFirst = true): string {
  let s = '';
  words.forEach((w, i) => {
    if (w.text === '\n' || w.text === '\n\n') {
      s += w.text;
      return;
    }
    const needsSpace = (i > 0 || !joinFirst) && !w.join && s !== '' && !s.endsWith('\n');
    s += (needsSpace ? ' ' : '') + w.text;
  });
  return s;
}
