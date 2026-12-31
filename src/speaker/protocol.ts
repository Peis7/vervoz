import type { FileErrorKind } from '../tinyasr/integrity';
import type { Span } from './matching';
import type { CoreEvent } from './speaker-core';

export type ToSpeaker =
  /** `firstNumber`: the next speaker number of this event, so numbers are not reused if the worker restarts. */
  | { type: 'init'; baseUrl: string; firstNumber: number }
  /** The port the audio worklet sends numbered chunks to (a copy of what the caption worker gets). */
  | { type: 'audio-port'; port: MessagePort }
  /** Times of committed and open words, on the shared clock: where the speech is. */
  | { type: 'words'; spans: Span[] }
  | { type: 'enroll-start'; targetSeconds?: number }
  | { type: 'enroll-cancel' }
  | { type: 'delete-voice'; number: number }
  /** The event ended: erase every voiceprint and restart the numbering. */
  | { type: 'clear-voices' }
  /** Captions stopped: wipe the held sound. */
  | { type: 'stop' };

export type FromSpeaker =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | CoreEvent
  | { type: 'error'; kind: FileErrorKind | 'engine'; file?: string; detail: string };
