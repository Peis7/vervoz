// Putting names on caption words (SPEAKER-PIPELINE.md section 4), on the page. Window decisions come from the speaker
// worker; words carry their times on the shared clock. Numbers only: no sound or voiceprint is involved here.
import type { Word } from '../tinyasr/engine';
import { RATE, type Label } from './matching';

export interface Decision {
  /** Centre of the window, as a sample number. */
  center: number;
  label: Label | null;
}

/** A word takes the decision of the window whose centre is closest to its middle, if one is this close. */
export const MAX_DISTANCE = 1.5 * RATE;
/** A word with no decision after this long gets no name. */
export const GIVE_UP = 2.5 * RATE;

export type WordLabel = Label | null | undefined;

const middle = (w: Word) => ((w.startSample ?? 0) + (w.endSample ?? w.startSample ?? 0)) / 2;

/** The closest decision to sample `mid`, by binary search on decisions sorted by centre. */
export function nearest(decisions: Decision[], mid: number): Decision | null {
  let lo = 0;
  let hi = decisions.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (decisions[m].center < mid) lo = m + 1;
    else hi = m;
  }
  let best: Decision | null = null;
  for (const i of [lo - 1, lo]) {
    const d = decisions[i];
    if (d && Math.abs(d.center - mid) <= MAX_DISTANCE && (!best || Math.abs(d.center - mid) < Math.abs(best.center - mid)))
      best = d;
  }
  return best;
}

/** A provisional name for an open word (not kept). Undefined while no decision is close. */
export function provisional(w: Word, decisions: Decision[]): WordLabel {
  if (w.startSample === undefined) return null;
  const d = nearest(decisions, middle(w));
  return d ? d.label : undefined;
}

/**
 * Fills in the names of committed words that have none yet (`speaker` undefined). A name is filled in once and then
 * never changes. A word is settled when a decision after its middle exists (so the closest one is known) and the next
 * word, if any, has a candidate too (for the neighbour rule), or when it has waited too long. A single word that differs from
 * both neighbours takes their name. Returns null when nothing changed.
 */
export function labelCommitted(words: Word[], decisions: Decision[], now: number): Word[] | null {
  const lastCenter = decisions.length ? decisions[decisions.length - 1].center : -Infinity;
  const cand: WordLabel[] = words.map((w) => (w.speaker !== undefined ? w.speaker : provisional(w, decisions)));
  let changed = false;
  const out = words.slice();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.speaker !== undefined) continue;
    if (w.startSample === undefined) {
      out[i] = { ...w, speaker: null };
      changed = true;
      continue;
    }
    const mid = middle(w);
    const timedOut = now - mid > GIVE_UP;
    const next = cand[i + 1];
    // The last word has no next one to wait for: a decision after its middle is enough.
    const ready = (lastCenter >= mid && (i + 1 >= words.length || next !== undefined)) || timedOut;
    if (!ready) break; // later words wait for this one, so names fill in left to right
    let label = cand[i] ?? null;
    const prev = i > 0 ? (out[i - 1].speaker ?? cand[i - 1]) : undefined;
    if (prev !== undefined && prev !== null && prev === next && label !== prev) label = prev;
    out[i] = { ...w, speaker: label };
    cand[i] = label;
    changed = true;
  }
  return changed ? out : null;
}
