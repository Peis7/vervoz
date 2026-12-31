import type { FileErrorKind } from '../tinyasr/integrity';

export type ToSpeaker =
  | { type: 'init'; baseUrl: string }
  /** The port the audio worklet sends numbered chunks to (a copy of what the caption worker gets). */
  | { type: 'audio-port'; port: MessagePort }
  /** Captions stopped: wipe the held sound. */
  | { type: 'clear' }
  /**
   * Speed check: while on, the worker computes one voiceprint of generated noise (never microphone sound) every
   * 0.75 s, the pace speaker names will need, and reports how long each takes.
   */
  | { type: 'bench'; on: boolean }
  /** Shared clock check: the sound level of a phrase's span, and of the half second before it. Numbers only. */
  | { type: 'check'; startSample: number; endSample: number };

export type FromSpeaker =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  /** Average milliseconds per 1.5 s window over the last few windows. */
  | { type: 'speed'; ms: number }
  | { type: 'check'; startSample: number; endSample: number; db: number | null; beforeDb: number | null }
  | { type: 'error'; kind: FileErrorKind | 'engine'; file?: string; detail: string };
