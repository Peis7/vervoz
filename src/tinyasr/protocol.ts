import type { GateSettings } from '../audio/gate';
import type { AsrEvent } from './engine';
import type { FileErrorKind } from './integrity';

/** The caption languages of stage 1, all in the en-es-it-pt model. */
export const CAPTION_LANGS = ['es', 'en', 'pt'] as const;
export type CaptionLang = (typeof CAPTION_LANGS)[number];

export type ToWorker =
  | { type: 'init'; baseUrl: string; threads: number }
  /** The port the audio worklet sends numbered 16 kHz chunks to (NumberedChunk). Replaces any earlier port. */
  | { type: 'audio-port'; port: MessagePort }
  | { type: 'start'; lang: CaptionLang }
  /** Level gate settings; they stay in force across sessions. */
  | { type: 'gate'; settings: Partial<GateSettings> }
  | { type: 'stop' };

export type LoadStage = 'engine' | 'model';

export type WorkerErrorKind = FileErrorKind | 'engine' | 'session';

export type FromWorker =
  | { type: 'progress'; stage: LoadStage; loaded: number; total: number }
  | { type: 'ready'; threads: number; langs: string[] }
  | { type: 'started'; lang: CaptionLang }
  | { type: 'events'; events: AsrEvent[] }
  /** Recognition speed: seconds of processing per second of audio, over the last few seconds. */
  | { type: 'speed'; rtf: number }
  /** The recognizer fell behind and audio was dropped so memory stays bounded. */
  | { type: 'dropped'; seconds: number }
  | { type: 'stopped' }
  /** Per 40 ms chunk: the level of each 10 ms frame (dBFS, before the gate) and whether the gate is open. Numbers only. */
  | { type: 'level'; frames: number[]; open: boolean }
  | { type: 'error'; kind: WorkerErrorKind; file?: string; detail: string };
