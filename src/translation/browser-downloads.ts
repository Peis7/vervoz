// The browser's parts of the download logic: storage estimate and persistence, online state, and the Web Locks API
// (so two tabs of the app download a package once).
import { CacheFileStore } from './file-store';
import { DownloadManager, type DownloadDeps, type DownloadStatus, type PackageSpec } from './downloads';
import type { FileStore } from './file-store';
import type { ApprovedEntry } from '../tinyasr/integrity';
import { PACKAGES, TRANSLATION_FILES } from './manifest';

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('cancelled', 'AbortError'));
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), reject(new DOMException('cancelled', 'AbortError'))), {
      once: true,
    });
  });

export async function freeBytes(): Promise<number | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e && typeof e.quota === 'number' ? Math.max(0, e.quota - (e.usage ?? 0)) : null;
  } catch {
    return null;
  }
}

/** What a part of the app downloads. Translation's by default; the voice passes its own (src/voice/downloads.ts). */
export interface DownloadParts {
  store: FileStore;
  packages: readonly PackageSpec[];
  table: Record<string, ApprovedEntry>;
  lockPrefix: string;
}

const translationParts = (): DownloadParts => ({
  store: new CacheFileStore(),
  packages: PACKAGES,
  table: TRANSLATION_FILES,
  lockPrefix: 'vervoz-translation-',
});

export function browserDownloadDeps(baseUrl: string, parts: DownloadParts = translationParts()): DownloadDeps {
  return {
    ...parts,
    baseUrl,
    fetch: (input, init) => fetch(input, init),
    freeBytes,
    persist: () => navigator.storage?.persist?.() ?? Promise.resolve(false),
    online: () => navigator.onLine,
    sleep,
    lock: <T,>(name: string, fn: () => Promise<T>) =>
      navigator.locks ? (navigator.locks.request(name, fn) as Promise<T>) : fn(),
  };
}

export function createDownloadManager(
  baseUrl: string,
  onChange: (s: DownloadStatus) => void,
  parts?: DownloadParts,
): DownloadManager {
  return new DownloadManager(browserDownloadDeps(baseUrl, parts), onChange);
}
