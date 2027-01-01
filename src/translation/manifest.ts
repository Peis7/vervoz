// The app's own list of translation packages (T31): read at build time, never fetched from Mozilla while running.
// Each direction (such as es-en) is one package of three or four files, shared between language pairs (T1).
import type { ApprovedEntry } from '../tinyasr/integrity';
import approved from './approved-files.json';

export type FileRole = 'model' | 'lex' | 'vocab' | 'srcvocab' | 'trgvocab';

export interface PackageFile {
  role: FileRole;
  name: string;
  bytes: number;
  /** Of the .gz bytes, as served. */
  sha256: string;
  /** The registry's hash of the unpacked model, where it has one. */
  unpackedSha256?: string;
  unpackedBytes?: number;
}

export interface Direction {
  id: string;
  from: string;
  to: string;
  version: string;
  source: string;
  files: PackageFile[];
}

export const ENGINE_FILE = 'bergamot-translator-worker.wasm';
export const PIVOT = 'en';

export const DIRECTIONS: readonly Direction[] = approved.directions as Direction[];

/** Every approved file by name (names are unique: they carry the pair, such as model.esen...). */
export const TRANSLATION_FILES: Record<string, ApprovedEntry> = Object.fromEntries([
  ...Object.entries(approved.engine),
  ...DIRECTIONS.flatMap((d) => d.files.map((f) => [f.name, { sha256: f.sha256, bytes: f.bytes }] as const)),
]);

export function direction(from: string, to: string): Direction | undefined {
  return DIRECTIONS.find((d) => d.from === from && d.to === to);
}

/**
 * The directions a pair needs, in order: one when either side is English, otherwise two through English. Null when
 * the list lacks one of them (T2), or when both sides are the same language.
 */
export function route(from: string, to: string): Direction[] | null {
  if (from === to) return null;
  const direct = direction(from, to);
  if (direct) return [direct];
  if (from === PIVOT || to === PIVOT) return null;
  const a = direction(from, PIVOT);
  const b = direction(PIVOT, to);
  return a && b ? [a, b] : null;
}

export const packageBytes = (d: Direction): number => d.files.reduce((n, f) => n + f.bytes, 0);

/** Everything that can be downloaded: the engine (needed by every pair) and each direction. */
export const PACKAGES: readonly { id: string; files: { name: string }[] }[] = [
  { id: 'engine', files: [{ name: ENGINE_FILE }] },
  ...DIRECTIONS,
];
