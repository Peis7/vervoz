// Turning an enrollment's windows into one voiceprint, with the checks that ask for another try (SPEAKER-PIPELINE.md
// section 7). The voiceprint is the average of the windows' length-1 vectors, scaled to length 1.
import { cosine, normalize } from './campplus';

/** Seconds of real speech to collect (P26). */
export const ENROLL_TARGET_SECONDS = 8;
/** Fewer windows than this cannot make a reliable voiceprint. */
export const MIN_WINDOWS = 4;
/** The windows must match their own average this well on average, or the sound was noisy or mixed voices. */
export const MIN_CONSISTENCY = 0.6;
/** A new voice this close to an enrolled one may be the same person. */
export const TOO_CLOSE = 0.75;
/** Speech quieter than this (median window level, dBFS) is too weak. */
export const WEAK_DB = -45;

export type EnrollFailure = 'short' | 'weak' | 'inconsistent' | 'tooClose';

export type EnrollResult =
  | { ok: true; print: Float32Array; consistency: number }
  | { ok: false; reason: EnrollFailure; closeTo?: number; consistency?: number };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : -Infinity;
};

/** `windows` are length-1 voiceprints of the enrollment's windows; they are zeroed here. */
export function finishEnrollment(
  windows: Float32Array[],
  levelsDb: number[],
  voices: { number: number; print: Float32Array }[],
): EnrollResult {
  try {
    if (windows.length < MIN_WINDOWS) return { ok: false, reason: 'short' };
    if (median(levelsDb) < WEAK_DB) return { ok: false, reason: 'weak' };
    const print = new Float32Array(windows[0].length);
    for (const w of windows) for (let i = 0; i < w.length; i++) print[i] += w[i];
    normalize(print);
    const consistency = windows.reduce((a, w) => a + cosine(w, print), 0) / windows.length;
    if (consistency < MIN_CONSISTENCY) {
      print.fill(0);
      return { ok: false, reason: 'inconsistent', consistency };
    }
    let closest: { number: number; score: number } | null = null;
    for (const v of voices) {
      const score = cosine(v.print, print);
      if (!closest || score > closest.score) closest = { number: v.number, score };
    }
    if (closest && closest.score >= TOO_CLOSE) {
      print.fill(0);
      return { ok: false, reason: 'tooClose', closeTo: closest.number, consistency };
    }
    return { ok: true, print, consistency };
  } finally {
    for (const w of windows) w.fill(0);
  }
}
