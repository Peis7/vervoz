import approved from './approved-files.json';

export type ApprovedName = keyof typeof approved.files;

export interface ApprovedEntry {
  sha256: string;
  bytes: number;
}

export const APPROVED_FILES: Record<ApprovedName, ApprovedEntry> = approved.files;

/** Why a file could not be used. Each kind has its own message in the translation files. */
export type FileErrorKind = 'integrity' | 'network' | 'http' | 'unapproved' | 'missing';

export class FileError extends Error {
  constructor(
    readonly kind: FileErrorKind,
    readonly file: string,
    detail: string,
  ) {
    super(`${file}: ${detail}`);
    this.name = 'FileError';
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Throws unless `bytes` match the approved fingerprint of `name`. The bytes checked are the exact bytes of the
 * approved file: for a `.gz` file, the compressed bytes. There is deliberately no way to skip this.
 */
export async function assertApproved(
  name: string,
  bytes: Uint8Array,
  table: Record<string, ApprovedEntry | undefined> = APPROVED_FILES,
): Promise<void> {
  const entry = table[name];
  if (!entry) throw new FileError('unapproved', name, 'not in the list of approved files');
  const got = await sha256Hex(bytes);
  if (got !== entry.sha256) {
    throw new FileError('integrity', name, `fingerprint ${got} does not match the approved ${entry.sha256}`);
  }
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export type Progress = (loaded: number, total: number) => void;

/**
 * Downloads an approved file, checks its fingerprint, and returns its contents (unpacked when the name ends in .gz).
 * A host that adds `Content-Encoding: gzip` makes the browser unpack the file first; the fingerprint then fails, and
 * the file is refused, which is the safe outcome.
 */
export async function fetchApproved(
  baseUrl: string,
  name: string,
  onProgress?: Progress,
  fetchImpl: typeof fetch = fetch,
  table: Record<string, ApprovedEntry | undefined> = APPROVED_FILES,
): Promise<Uint8Array> {
  const entry = table[name];
  if (!entry) throw new FileError('unapproved', name, 'not in the list of approved files');
  const url = baseUrl + name;
  let res: Response;
  try {
    res = await fetchImpl(url);
  } catch (err) {
    throw new FileError('network', name, String(err));
  }
  if (!res.ok) throw new FileError('http', name, `HTTP ${res.status}`);

  const total = entry.bytes;
  let bytes: Uint8Array;
  try {
    if (res.body && onProgress) {
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let loaded = 0;
      onProgress(0, total);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.length;
        onProgress(loaded, total);
      }
      bytes = concat(parts, loaded);
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
    }
  } catch (err) {
    throw new FileError('network', name, String(err));
  }

  await assertApproved(name, bytes, table);
  return name.endsWith('.gz') ? gunzip(bytes) : bytes;
}

function concat(parts: Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
