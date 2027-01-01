import type { FileErrorKind } from '../tinyasr/integrity';

export type ToTranslation =
  /** Reads the saved engine file. Files are read only from this device's saved files, never downloaded here. */
  | { type: 'init' }
  /**
   * Keep loaded exactly the directions of this route (one, or two through English), in order. Directions not in it
   * are freed (T62).
   */
  | { type: 'load'; route: string[] }
  /** `route` picks loaded directions (the speed test uses es-en alone and es-en + en-pt); default: the loaded route. */
  | { type: 'translate'; id: number; text: string; route?: string[] }
  /** Forget the translations that are still waiting. */
  | { type: 'cancel' }
  | { type: 'memory' };

export interface LoadTiming {
  /** Reading the saved files, checking their fingerprints again and unpacking. */
  readMs: number;
  /** Building the engine object from the unpacked bytes. */
  buildMs: number;
  bytes: number;
}

export type FromTranslation =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; engine: LoadTiming }
  | { type: 'loaded'; route: string[]; timings: Record<string, LoadTiming> }
  | { type: 'result'; id: number; text: string; ms: number }
  | { type: 'memory'; heapBytes: number }
  /** `detail` never contains caption text. `id` is set when one translation failed. */
  | { type: 'error'; kind: FileErrorKind | 'engine' | 'translate'; file?: string; id?: number; detail: string };
