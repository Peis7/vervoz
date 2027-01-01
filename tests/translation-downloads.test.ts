import { describe, expect, it } from 'vitest';
import { FileError, sha256Hex, type ApprovedEntry } from '../src/tinyasr/integrity';
import { MemoryFileStore, prune, readChecked, storeKey } from '../src/translation/file-store';
import {
  DownloadManager,
  RETRY_DELAYS_MS,
  directionsToDelete,
  type DownloadDeps,
  type DownloadStatus,
  type PackageSpec,
} from '../src/translation/downloads';
import { gzipSync } from 'node:zlib';

// Small made-up packages: the engine and two directions of two files each.
const CONTENT: Record<string, Uint8Array> = {};
const mk = (name: string, size: number) => {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + name.length) & 0xff;
  CONTENT[name] = name.endsWith('.gz') ? new Uint8Array(gzipSync(b)) : b;
};
mk('engine.wasm', 3000);
mk('model.esen.gz', 9000);
mk('vocab.esen.gz', 2000);
mk('model.enpt.gz', 8000);
mk('vocab.enpt.gz', 2000);

const PACKAGES: PackageSpec[] = [
  { id: 'engine', files: [{ name: 'engine.wasm' }] },
  { id: 'es-en', files: [{ name: 'model.esen.gz' }, { name: 'vocab.esen.gz' }] },
  { id: 'en-pt', files: [{ name: 'model.enpt.gz' }, { name: 'vocab.enpt.gz' }] },
];

async function table(): Promise<Record<string, ApprovedEntry>> {
  const t: Record<string, ApprovedEntry> = {};
  for (const [n, b] of Object.entries(CONTENT)) t[n] = { sha256: await sha256Hex(b), bytes: b.length };
  return t;
}

type Behaviour = (name: string, attempt: number) => 'ok' | 'fail' | 'drop' | 'corrupt' | 'http';

/** A fake server: serves CONTENT in 1000-byte chunks, or fails as `behaviour` says. */
function server(behaviour: Behaviour = () => 'ok') {
  const attempts: Record<string, number> = {};
  const requests: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const name = String(input).split('/').pop()!;
    requests.push(name);
    const n = (attempts[name] = (attempts[name] ?? 0) + 1);
    const b = behaviour(name, n);
    if (b === 'fail') throw new TypeError('network down');
    if (b === 'http') return new Response(null, { status: 404 });
    const body = CONTENT[name].slice();
    if (b === 'corrupt') body[body.length >> 1] ^= 1;
    const signal = init?.signal;
    let i = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (signal?.aborted) return c.error(new DOMException('cancelled', 'AbortError'));
        if (b === 'drop' && i >= body.length / 2) return c.error(new TypeError('connection reset'));
        if (i >= body.length) return c.close();
        c.enqueue(body.slice(i, i + 1000));
        i += 1000;
      },
    });
    return new Response(stream);
  }) as typeof fetch;
  return { fetchImpl, requests, attempts };
}

async function setup(opts: { behaviour?: Behaviour; free?: number | null; online?: boolean; store?: MemoryFileStore; lock?: DownloadDeps['lock'] } = {}) {
  const srv = server(opts.behaviour);
  const sleeps: number[] = [];
  const store = opts.store ?? new MemoryFileStore();
  const statuses: DownloadStatus[] = [];
  const deps: DownloadDeps = {
    store,
    packages: PACKAGES,
    table: await table(),
    baseUrl: '/translation/',
    fetch: srv.fetchImpl,
    freeBytes: async () => (opts.free === undefined ? 1e9 : opts.free),
    persist: async () => true,
    online: () => opts.online ?? true,
    sleep: async (ms, signal) => {
      sleeps.push(ms);
      if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
    },
    lock: opts.lock ?? ((_n, fn) => fn()),
  };
  const m = new DownloadManager(deps, (s) => statuses.push(s));
  await m.refresh();
  return { m, srv, sleeps, store, statuses, deps };
}

const sizeOf = (...names: string[]) => names.reduce((n, x) => n + CONTENT[x].length, 0);

describe('translation downloads', () => {
  it('downloads only the missing directions, with progress across the whole choice', async () => {
    const { m, srv, statuses } = await setup();
    await m.want(['es-en']);
    expect(m.status().packages['es-en'].kind).toBe('saved');
    expect(m.status().packages.engine.kind).toBe('saved');
    expect(m.status().packages['en-pt'].kind).toBe('missing');
    srv.requests.length = 0;
    statuses.length = 0;

    // Portuguese after English: only en-pt is downloaded.
    await m.want(['es-en', 'en-pt']);
    expect(srv.requests).toEqual(['model.enpt.gz', 'vocab.enpt.gz']);
    const progress = statuses.flatMap((s) => (s.progress ? [s.progress] : []));
    expect(progress[0].total).toBe(sizeOf('model.enpt.gz', 'vocab.enpt.gz'));
    expect(progress.at(-1)!.loaded).toBe(progress[0].total);
    for (let i = 1; i < progress.length; i++) expect(progress[i].loaded).toBeGreaterThanOrEqual(progress[i - 1].loaded);
    expect(m.status().progress).toBeNull();
  });

  it('retries after 2, 5 and 15 s, keeping finished files, then asks to try again', async () => {
    const down = new Set(['vocab.esen.gz']);
    const { m, srv, sleeps } = await setup({ behaviour: (n) => (down.has(n) ? 'drop' : 'ok') });
    await m.want(['es-en']);
    expect(sleeps).toEqual([...RETRY_DELAYS_MS]);
    expect(m.status().error).toEqual({ reason: 'network', file: 'vocab.esen.gz', needed: undefined });
    expect(m.status().packages['es-en']).toEqual({ kind: 'failed', reason: 'network' });
    expect(m.status().packages.engine.kind).toBe('saved');

    // Back online: finished files are not downloaded again.
    down.clear();
    srv.requests.length = 0;
    await m.retry();
    expect(srv.requests).toEqual(['vocab.esen.gz']);
    expect(m.status().packages['es-en'].kind).toBe('saved');
    expect(m.status().error).toBeNull();
  });

  it('recovers from a connection drop without starting over', async () => {
    const { m, srv, sleeps } = await setup({ behaviour: (n, a) => (n === 'model.esen.gz' && a === 1 ? 'drop' : 'ok') });
    await m.want(['es-en']);
    expect(sleeps).toEqual([2000]);
    expect(srv.requests.filter((r) => r === 'engine.wasm')).toHaveLength(1);
    expect(m.status().packages['es-en'].kind).toBe('saved');
  });

  it('downloads a file with a wrong fingerprint once more, and refuses it the second time', async () => {
    const once = await setup({ behaviour: (n, a) => (n === 'vocab.esen.gz' && a === 1 ? 'corrupt' : 'ok') });
    await once.m.want(['es-en']);
    expect(once.m.status().packages['es-en'].kind).toBe('saved');

    const twice = await setup({ behaviour: (n) => (n === 'model.enpt.gz' ? 'corrupt' : 'ok') });
    await twice.m.want(['en-pt']);
    expect(twice.srv.attempts['model.enpt.gz']).toBe(2);
    expect(twice.m.status().error?.reason).toBe('integrity');
    expect(twice.m.status().packages['en-pt']).toEqual({ kind: 'failed', reason: 'integrity' });
    // Nothing unverified was saved.
    const keys = await twice.store.keys();
    expect(keys.some((k) => k.startsWith('model.enpt.gz'))).toBe(false);
  });

  it('saves nothing when there is not enough space, and says how much is needed', async () => {
    const { m, srv, store } = await setup({ free: 1000 });
    await m.want(['es-en']);
    expect(m.status().error).toEqual({ reason: 'space', file: undefined, needed: sizeOf('engine.wasm', 'model.esen.gz', 'vocab.esen.gz') });
    expect(srv.requests).toEqual([]);
    expect(await store.keys()).toEqual([]);
  });

  it('with no internet, downloads nothing and keeps saved packages usable', async () => {
    const store = new MemoryFileStore();
    const first = await setup({ store });
    await first.m.want(['es-en']);
    const off = await setup({ store, online: false });
    await off.m.want(['es-en']);
    expect(off.m.status().packages['es-en'].kind).toBe('saved');
    expect(off.srv.requests).toEqual([]);
    await off.m.want(['en-pt']);
    expect(off.m.status().error?.reason).toBe('offline');
    expect(off.srv.requests).toEqual([]);
  });

  it('cancel stops the request and removes the unfinished package; finished packages stay', async () => {
    let m!: DownloadManager;
    const { m: mm, store } = await setup({
      behaviour: (n) => {
        if (n === 'vocab.enpt.gz') void m.cancel();
        return 'ok';
      },
    });
    m = mm;
    await m.want(['es-en', 'en-pt']);
    expect(m.status().packages['es-en'].kind).toBe('saved');
    expect(m.status().packages['en-pt'].kind).toBe('missing');
    const keys = await store.keys();
    expect(keys.some((k) => k.includes('enpt'))).toBe(false);
  });

  it('picking another target during a download cancels only the directions the new choice does not need', async () => {
    let m!: DownloadManager;
    const { m: mm, srv } = await setup({
      behaviour: (n) => {
        if (n === 'model.enpt.gz') void m.want(['es-en']);
        return 'ok';
      },
    });
    m = mm;
    await m.want(['en-pt', 'es-en']);
    expect(m.status().packages['en-pt'].kind).toBe('missing');
    expect(m.status().packages['es-en'].kind).toBe('saved');
    expect(srv.requests).toContain('model.esen.gz');
  });

  it('two tabs download a package once (shared lock)', async () => {
    const store = new MemoryFileStore();
    const held = new Map<string, Promise<unknown>>();
    const lock: DownloadDeps['lock'] = async (name, fn) => {
      while (held.has(name)) await held.get(name);
      const p = fn();
      held.set(name, p.catch(() => {}));
      try {
        return await p;
      } finally {
        held.delete(name);
      }
    };
    const a = await setup({ store, lock });
    const b = await setup({ store, lock });
    await Promise.all([a.m.want(['es-en']), b.m.want(['es-en'])]);
    const all = [...a.srv.requests, ...b.srv.requests];
    expect(all.filter((r) => r === 'model.esen.gz')).toHaveLength(1);
    expect(b.m.status().packages['es-en'].kind).toBe('saved');
  });

  it('notices at start when the browser deleted saved files', async () => {
    const { m, store, deps } = await setup();
    await m.want(['es-en']);
    await store.delete(storeKey('vocab.esen.gz', deps.table['vocab.esen.gz']));
    const again = new DownloadManager(deps);
    // Only the deleted file is offered for download.
    expect((await again.refresh()).packages['es-en']).toEqual({ kind: 'missing', bytes: sizeOf('vocab.esen.gz') });
  });

  it('a server error is reported as such, not retried', async () => {
    const { m, sleeps } = await setup({ behaviour: (n) => (n === 'engine.wasm' ? 'http' : 'ok') });
    await m.want(['es-en']);
    expect(m.status().error).toMatchObject({ reason: 'http', file: 'engine.wasm' });
    expect(sleeps).toEqual([]);
  });
});

describe('saved translation files', () => {
  it('are checked again when read, and a file that no longer matches is deleted', async () => {
    const { m, store, deps } = await setup();
    await m.want(['es-en']);
    const out = await readChecked(store, 'vocab.esen.gz', deps.table);
    expect(out.length).toBe(2000);
    const key = storeKey('vocab.esen.gz', deps.table['vocab.esen.gz']);
    const bad = (await store.get(key))!;
    bad[10] ^= 1;
    await store.put(key, bad);
    const err = await readChecked(store, 'vocab.esen.gz', deps.table).catch((e: unknown) => e);
    expect((err as FileError).kind).toBe('integrity');
    expect(await store.has(key)).toBe(false);
    expect(((await readChecked(store, 'vocab.esen.gz', deps.table).catch((e: unknown) => e)) as FileError).kind).toBe('missing');
    // Only the deleted file is offered for download.
    expect((await new DownloadManager(deps).refresh()).packages['es-en']).toEqual({ kind: 'missing', bytes: sizeOf('vocab.esen.gz') });
  });

  it('prune removes files of versions no longer approved', async () => {
    const { m, store, deps } = await setup();
    await m.want(['es-en']);
    await store.put('model.esen.gz@' + '0'.repeat(64), new Uint8Array(3));
    expect(await prune(store, deps.table)).toEqual(['model.esen.gz@' + '0'.repeat(64)]);
    expect((await store.keys()).length).toBe(3);
  });

  it('a direction is removed only if no kept pair needs it', () => {
    // Keep es→en, remove es→pt: es-en stays, en-pt goes.
    expect(directionsToDelete([['es-en', 'en-pt']], [['es-en']])).toEqual(['en-pt']);
    expect(directionsToDelete([['es-en', 'en-pt']], [['pt-en', 'en-pt'], ['es-en']])).toEqual([]);
  });
});

describe('persistent storage', () => {
  it('asks for it, but a question the user never answers does not hold up the download', async () => {
    const { m, deps } = await setup();
    let asked = 0;
    deps.persist = () => {
      asked++;
      return new Promise(() => {});
    };
    await m.want(['es-en']);
    expect(asked).toBe(1);
    expect(m.status().packages['es-en'].kind).toBe('saved');
  });
});
