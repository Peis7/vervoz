// Caption text split into turns, each with a reserved place for the speaker's name, when speaker names are in use.
// A new turn starts after a pause, or where a settled name changes.
import type { Word } from '../tinyasr/engine';
import type { WordLabel } from '../speaker/word-labels';

/** A pause this long starts a new turn (a new line on screen). */
export const TURN_GAP = 1.0 * 16000;

export type Part = 'committed' | 'open' | 'tail';

export interface TurnWord {
  word: Word;
  part: Part;
  label: WordLabel;
}

export interface Turn {
  /** The turn's name: undefined while not known yet, null for no name. */
  label: WordLabel;
  words: TurnWord[];
}

export function toTurns(words: TurnWord[]): Turn[] {
  const turns: Turn[] = [];
  let prevEnd: number | null = null;
  for (const tw of words) {
    const w = tw.word;
    const cur = turns[turns.length - 1];
    const gap = prevEnd !== null && w.startSample !== undefined && w.startSample - prevEnd >= TURN_GAP;
    const named = (l: WordLabel) => l !== undefined && l !== null;
    const nameChanges = cur && named(tw.label) && named(cur.label) && tw.label !== cur.label;
    if (!cur || gap || nameChanges) turns.push({ label: named(tw.label) ? tw.label : undefined, words: [tw] });
    else {
      cur.words.push(tw);
      if (cur.label === undefined && tw.label !== undefined) cur.label = tw.label;
    }
    const last = turns[turns.length - 1];
    if (last.label === undefined && tw.label !== undefined) last.label = tw.label;
    prevEnd = w.endSample ?? w.startSample ?? prevEnd;
  }
  return turns;
}
