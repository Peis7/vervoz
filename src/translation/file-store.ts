// Saved translation files. Only approved model and engine files are saved here, never caption text or sound (P31).
// A file is saved only after its fingerprint matched (TRANSLATION.md, "Steps for each package" 5), and it is checked
// again each time it is read (step 7). Keys carry the fingerprint, so a new model version never replaces the old one
// in place: files no longer on the approved list are removed with `prune`.
import { assertApproved, FileError, gunzip, type ApprovedEntry } from '../tinyasr/integrity';

export interface FileStore {
  get(key: string): Promise<Uint8Array | null>;
  has(key: string): Promise<boolean>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** The key of one approved file: its name and fingerprint. */
export const storeKey = (name: string, entry: ApprovedEntry): string => `${name}@${entry.sha256}`;

/**
 * The browser's Cache API, usable from the page and from workers. Keys become same-origin URLs. Each part of the app
 * has its own cache and path: translation by default, the voice its own (src/voice/downloads.ts), so one never sees or
 * prunes the other's files.
 */
export class CacheFileStore implements FileStore {
  static readonly CACHE = 'vervoz-translation-v1';
  private static readonly PREFIX = '/vervoz-saved/translation/';

  constructor(
    private readonly cacheName: string = CacheFileStore.CACHE,
    private readonly prefix: string = CacheFileStore.PREFIX,
  ) {}

  private cache(): Promise<Cache> {
    return caches.open(this.cacheName);
  }
  private url(key: string): string {
    return new URL(this.prefix + encodeURIComponent(key), self.location.origin).href;
  }

  async get(key: string): Promise<Uint8Array | null> {
    const r = await (await this.cache()).match(this.url(key));
    return r ? new Uint8Array(await r.arrayBuffer()) : null;
  }
  async has(key: string): Promise<boolean> {
    return (await (await this.cache()).match(this.url(key))) !== undefined;
  }
  async put(key: string, bytes: Uint8Array): Promise<void> {
    const body = new Blob([bytes as Uint8Array<ArrayBuffer>]);
    await (await this.cache()).put(this.url(key), new Response(body, { headers: { 'Content-Type': 'application/octet-stream' } }));
  }
  async delete(key: string): Promise<void> {
    await (await this.cache()).delete(this.url(key));
  }
  async keys(): Promise<string[]> {
    const reqs = await (await this.cache()).keys();
    return reqs
      .map((r) => new URL(r.url).pathname)
      .filter((p) => p.startsWith(this.prefix))
      .map((p) => decodeURIComponent(p.slice(this.prefix.length)));
  }
}

/** For tests. */
export class MemoryFileStore implements FileStore {
  readonly files = new Map<string, Uint8Array>();
  async get(key: string) {
    return this.files.get(key)?.slice() ?? null;
  }
  async has(key: string) {
    return this.files.has(key);
  }
  async put(key: string, bytes: Uint8Array) {
    this.files.set(key, bytes.slice());
  }
  async delete(key: string) {
    this.files.delete(key);
  }
  async keys() {
    return [...this.files.keys()];
  }
}

/**
 * Reads a saved file, checks its fingerprint again and unpacks it. A file that no longer matches is deleted, so it
 * shows as "Download" again, and is never used.
 */
export async function readChecked(
  store: FileStore,
  name: string,
  table: Record<string, ApprovedEntry | undefined>,
): Promise<Uint8Array> {
  const entry = table[name];
  if (!entry) throw new FileError('unapproved', name, 'not in the list of approved files');
  const key = storeKey(name, entry);
  const bytes = await store.get(key);
  if (!bytes) throw new FileError('missing', name, 'not saved on this device');
  try {
    await assertApproved(name, bytes, table);
  } catch (err) {
    await store.delete(key);
    throw err;
  }
  return name.endsWith('.gz') ? gunzip(bytes) : bytes;
}

/** Removes saved files that are no longer on the approved list (an old version, or a file that was never approved). */
export async function prune(store: FileStore, table: Record<string, ApprovedEntry>): Promise<string[]> {
  const wanted = new Set(Object.entries(table).map(([name, e]) => storeKey(name, e)));
  const removed: string[] = [];
  for (const k of await store.keys()) {
    if (!wanted.has(k)) {
      await store.delete(k);
      removed.push(k);
    }
  }
  return removed;
}
