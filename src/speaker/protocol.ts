import type { FileErrorKind } from '../tinyasr/integrity';

export type ToSpeaker =
  | { type: 'init'; baseUrl: string }
  /**
   * Speed check: while on, the worker computes one voiceprint of generated noise (never microphone sound) every
   * 0.75 s, the pace speaker names will need, and reports how long each takes.
   */
  | { type: 'bench'; on: boolean };

export type FromSpeaker =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  /** Average milliseconds per 1.5 s window over the last few windows. */
  | { type: 'speed'; ms: number }
  | { type: 'error'; kind: FileErrorKind | 'engine'; file?: string; detail: string };
