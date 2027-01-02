// Downloads the translation packages a language pair needs, following TRANSLATION.md "Download logic":
// only the missing directions, progress by bytes across the whole choice, size and fingerprint checked before saving,
// retries after 2, 5 and 15 s, one more download after a fingerprint mismatch, a free space check first, cancel, and a
// lock so two tabs do not download the same package. There is no way to skip a check.
//
// The engine file counts as one more package ("engine"), needed by every pair (T44).
import { FileError, sha256Hex, type ApprovedEntry } from '../tinyasr/integrity';
import { prune, storeKey, type FileStore } from './file-store';

export interface PackageSpec {
  id: string;
  files: { name: string }[];
}

export const ENGINE_PACKAGE = 'engine';

export type FailReason = 'network' | 'offline' | 'http' | 'integrity' | 'space';

export type PackageState =
  | { kind: 'saved' }
  | { kind: 'missing'; bytes: number }
  | { kind: 'downloading'; loaded: number; total: number }
  | { kind: 'failed'; reason: FailReason };

export interface DownloadStatus {
  packages: Record<string, PackageState>;
  /** The packages of the current choice, in download order. */
  wanted: string[];
  /** Bytes across the whole choice: what was missing when it started, and how much of that has arrived. */
  progress: { loaded: number; total: number } | null;
  error: { reason: FailReason; file?: string; needed?: number } | null;
  /** Seconds until the next try after a dropped connection. */
  retryIn: number | null;
}

export interface DownloadDeps {
  store: FileStore;
  packages: readonly PackageSpec[];
  table: Record<string, ApprovedEntry>;
  baseUrl: string;
  fetch: typeof fetch;
  /** Free space for this site, in bytes; null when the browser does not say. */
  freeBytes: () => Promise<number | null>;
  persist: () => Promise<unknown>;
  online: () => boolean;
  /** Resolves after `ms`, or rejects when `signal` aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Runs `fn` while holding a lock shared with other tabs. */
  lock: <T>(name: string, fn: () => Promise<T>) => Promise<T>;
  /** Start of the lock names, so each part of the app locks its own packages. Translation's by default. */
  lockPrefix?: string;
}

/** Waits before the 2nd, 3rd and 4th try after a dropped connection; then the user is asked to try again. */
export const RETRY_DELAYS_MS = [2000, 5000, 15000] as const;

class Stop extends Error {
  constructor(
    readonly reason: FailReason,
    readonly file?: string,
    readonly needed?: number,
  ) {
    super(reason);
  }
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

export class DownloadManager {
  private saved = new Set<string>();
  /** Bytes still missing per package, when some of its files are saved (after a dropped connection, or a deleted file). */
  private unsaved = new Map<string, number>();
  private failed = new Map<string, FailReason>();
  private wanted: string[] = [];
  private current: { id: string; ctrl: AbortController; loaded: number; total: number } | null = null;
  private progress: { loaded: number; total: number } | null = null;
  private error: DownloadStatus['error'] = null;
  private retryIn: number | null = null;
  private running: Promise<void> | null = null;
  private doneBytes = 0;

  constructor(
    private deps: DownloadDeps,
    private onChange: (s: DownloadStatus) => void = () => {},
  ) {}

  private spec(id: string): PackageSpec {
    const p = this.deps.packages.find((x) => x.id === id);
    if (!p) throw new Error(`unknown package ${id}`);
    return p;
  }
  private entry(name: string): ApprovedEntry {
    const e = this.deps.table[name];
    if (!e) throw new FileError('unapproved', name, 'not in the list of approved files');
    return e;
  }
  private bytesOf(id: string): number {
    return this.spec(id).files.reduce((n, f) => n + this.entry(f.name).bytes, 0);
  }
  private async fileSaved(name: string): Promise<boolean> {
    return this.deps.store.has(storeKey(name, this.entry(name)));
  }
  private async packageSaved(id: string): Promise<boolean> {
    for (const f of this.spec(id).files) if (!(await this.fileSaved(f.name))) return false;
    return true;
  }
  /** Bytes of the files of `id` that are not saved yet. */
  private async missingBytes(id: string): Promise<number> {
    let n = 0;
    for (const f of this.spec(id).files) if (!(await this.fileSaved(f.name))) n += this.entry(f.name).bytes;
    return n;
  }

  /** Looks at what is saved. Call at start: the browser may have deleted saved files since the last visit. */
  async refresh(): Promise<DownloadStatus> {
    this.saved.clear();
    for (const p of this.deps.packages) await this.recount(p.id);
    return this.emit();
  }

  status(): DownloadStatus {
    const packages: Record<string, PackageState> = {};
    for (const p of this.deps.packages) {
      if (this.saved.has(p.id)) packages[p.id] = { kind: 'saved' };
      else if (this.current?.id === p.id) packages[p.id] = { kind: 'downloading', loaded: this.current.loaded, total: this.current.total };
      else if (this.failed.has(p.id)) packages[p.id] = { kind: 'failed', reason: this.failed.get(p.id)! };
      else packages[p.id] = { kind: 'missing', bytes: this.unsaved.get(p.id) ?? this.bytesOf(p.id) };
    }
    return { packages, wanted: [...this.wanted], progress: this.progress, error: this.error, retryIn: this.retryIn };
  }

  private emit(): DownloadStatus {
    const s = this.status();
    this.onChange(s);
    return s;
  }

  /**
   * Makes `ids` (plus the engine) the current choice and downloads what is missing. A package being downloaded that
   * the new choice does not need is cancelled and its unfinished files removed; one it needs continues. Resolves when
   * the choice is saved, failed or replaced.
   */
  want(ids: readonly string[]): Promise<void> {
    const next = [ENGINE_PACKAGE, ...ids.filter((id) => id !== ENGINE_PACKAGE)].filter((id, i, a) => a.indexOf(id) === i);
    for (const id of next) this.spec(id);
    this.wanted = next;
    this.error = null;
    for (const id of next) this.failed.delete(id);
    if (this.current && !next.includes(this.current.id)) this.current.ctrl.abort();
    this.emit();
    if (!this.running) {
      this.running = this.run().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  /** Stops the download and removes the unfinished package. Saved packages stay. */
  cancel(): Promise<void> {
    this.wanted = [];
    this.current?.ctrl.abort();
    this.error = null;
    this.emit();
    return this.running ?? Promise.resolve();
  }

  /** After a failure: tries the same choice again. Finished files are not downloaded again. */
  retry(): Promise<void> {
    return this.want(this.wanted.filter((id) => id !== ENGINE_PACKAGE));
  }

  /** Deletes a saved package. The caller decides that no kept pair needs it (see `directionsToDelete`). */
  async remove(id: string): Promise<void> {
    if (this.wanted.includes(id)) this.wanted = this.wanted.filter((x) => x !== id);
    if (this.current?.id === id) this.current.ctrl.abort();
    for (const f of this.spec(id).files) await this.deps.store.delete(storeKey(f.name, this.entry(f.name)));
    this.saved.delete(id);
    this.unsaved.delete(id);
    this.emit();
  }

  private async recount(id: string): Promise<void> {
    const missing = await this.missingBytes(id);
    if (missing === 0) this.saved.add(id);
    else this.saved.delete(id);
    this.unsaved.set(id, missing);
  }

  private async run(): Promise<void> {
    try {
      // What is missing when the job starts, for progress across the whole choice and the space check.
      let total = 0;
      for (const id of this.wanted) total += await this.missingBytes(id);
      if (total === 0) {
        for (const id of this.wanted) this.saved.add(id);
        this.progress = null;
        this.emit();
        return;
      }
      if (!this.deps.online()) throw new Stop('offline');
      const free = await this.deps.freeBytes();
      if (free !== null && free < total) throw new Stop('space', undefined, total);
      // Ask to keep saved files (step 3), but do not wait: Firefox asks the user, and the answer may never come.
      void this.deps.persist().catch(() => {});
      this.doneBytes = 0;
      this.progress = { loaded: 0, total };
      this.emit();

      for (;;) {
        const id = await this.nextMissing();
        if (!id) break;
        // The choice may have changed since the start: the total follows it.
        let remaining = 0;
        for (const w of this.wanted) if (!this.saved.has(w)) remaining += await this.missingBytes(w);
        this.progress = { loaded: this.doneBytes, total: this.doneBytes + remaining };
        await this.downloadPackage(id);
      }
      this.progress = null;
      // A finished choice is a good moment to drop files of older versions.
      if (this.wanted.length && this.wanted.every((id) => this.saved.has(id))) await prune(this.deps.store, this.deps.table);
      this.emit();
    } catch (err) {
      const stop = err instanceof Stop ? err : new Stop('network');
      this.error = { reason: stop.reason, file: stop.file, needed: stop.needed };
      if (this.current) this.failed.set(this.current.id, stop.reason);
      else if (stop.reason !== 'space' && stop.reason !== 'offline') for (const id of this.wanted) if (!this.saved.has(id)) this.failed.set(id, stop.reason);
      const stopped = this.current?.id;
      this.current = null;
      this.progress = null;
      this.retryIn = null;
      if (stopped) await this.recount(stopped).catch(() => {});
      this.emit();
    }
  }

  private async nextMissing(): Promise<string | null> {
    for (const id of this.wanted) {
      if (this.saved.has(id)) continue;
      if (await this.packageSaved(id)) {
        this.saved.add(id);
        continue;
      }
      return id;
    }
    return null;
  }

  private async downloadPackage(id: string): Promise<void> {
    const spec = this.spec(id);
    const ctrl = new AbortController();
    this.current = { id, ctrl, loaded: 0, total: this.bytesOf(id) };
    try {
      // Another tab may be downloading this package: wait for it, then skip what it saved.
      await this.deps.lock(`${this.deps.lockPrefix ?? 'vervoz-translation-'}${id}`, async () => {
        for (const f of spec.files) {
          if (ctrl.signal.aborted) throw new DOMException('cancelled', 'AbortError');
          const entry = this.entry(f.name);
          if (await this.fileSaved(f.name)) {
            this.current!.loaded += entry.bytes;
            this.addProgress(entry.bytes);
            continue;
          }
          const bytes = await this.fetchChecked(f.name, entry, ctrl.signal);
          if (ctrl.signal.aborted) throw new DOMException('cancelled', 'AbortError');
          await this.deps.store.put(storeKey(f.name, entry), bytes);
        }
      });
      // "Ready" only once every file of the package is saved (step 6).
      this.saved.add(id);
      this.current = null;
      this.emit();
    } catch (err) {
      if (isAbort(err) || ctrl.signal.aborted) {
        // Cancelled, or no longer needed: remove the unfinished package, keep everything else.
        for (const f of spec.files) await this.deps.store.delete(storeKey(f.name, this.entry(f.name)));
        this.doneBytes -= this.current?.loaded ?? 0;
        this.unsaved.delete(id);
        this.current = null;
        this.emit();
        return;
      }
      throw err;
    }
  }

  private addProgress(n: number): void {
    this.doneBytes += n;
    if (this.progress) this.progress = { ...this.progress, loaded: Math.min(this.progress.total, this.doneBytes) };
  }

  /**
   * Downloads one file, with retries after a dropped connection, and checks its size and fingerprint before it is
   * returned. A mismatch is downloaded once more; a second mismatch refuses the package.
   */
  private async fetchChecked(name: string, entry: ApprovedEntry, signal: AbortSignal): Promise<Uint8Array> {
    let mismatches = 0;
    let netFailures = 0;
    for (;;) {
      const before = this.doneBytes;
      const current = this.current!;
      const currentBefore = current.loaded;
      try {
        const bytes = await this.fetchOnce(name, entry, signal);
        const ok = bytes.length === entry.bytes && (await sha256Hex(bytes)) === entry.sha256;
        if (ok) return bytes;
        bytes.fill(0);
        if (++mismatches >= 2) throw new Stop('integrity', name);
      } catch (err) {
        if (err instanceof Stop || isAbort(err) || signal.aborted) throw err;
        if (err instanceof FileError && err.kind === 'http') throw new Stop('http', name);
        if (netFailures >= RETRY_DELAYS_MS.length) throw new Stop('network', name);
        const wait = RETRY_DELAYS_MS[netFailures++];
        this.rewind(before, current, currentBefore);
        this.retryIn = wait / 1000;
        this.emit();
        await this.deps.sleep(wait, signal);
        this.retryIn = null;
        continue;
      }
      this.rewind(before, current, currentBefore);
    }
  }

  private rewind(before: number, current: NonNullable<typeof this.current>, currentBefore: number): void {
    this.doneBytes = before;
    current.loaded = currentBefore;
    if (this.progress) this.progress = { ...this.progress, loaded: before };
    this.emit();
  }

  private async fetchOnce(name: string, entry: ApprovedEntry, signal: AbortSignal): Promise<Uint8Array> {
    let res: Response;
    try {
      res = await this.deps.fetch(this.deps.baseUrl + name, { signal, cache: 'no-store' });
    } catch (err) {
      if (isAbort(err)) throw err;
      throw new FileError('network', name, 'request failed');
    }
    if (!res.ok) throw new FileError('http', name, `HTTP ${res.status}`);
    const out = new Uint8Array(entry.bytes);
    let n = 0;
    const reader = res.body?.getReader();
    if (!reader) throw new FileError('network', name, 'no body');
    const current = this.current!;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > out.length) {
        // Longer than approved: it cannot match. Read no further.
        await reader.cancel();
        return new Uint8Array(0);
      }
      out.set(value, n);
      n += value.length;
      current.loaded += value.length;
      this.addProgress(value.length);
      this.emit();
    }
    return n === out.length ? out : out.subarray(0, n);
  }
}

/**
 * Which saved directions to delete when `removed` pairs are removed and `kept` pairs stay: only those no kept pair
 * needs. Pairs are given as their routes (lists of direction ids).
 */
export function directionsToDelete(removed: readonly (readonly string[])[], kept: readonly (readonly string[])[]): string[] {
  const needed = new Set(kept.flat());
  return [...new Set(removed.flat())].filter((id) => !needed.has(id));
}
