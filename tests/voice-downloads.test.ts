import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FileError } from '../src/tinyasr/integrity';
import { CacheFileStore, MemoryFileStore, storeKey } from '../src/translation/file-store';
import { DownloadManager, ENGINE_PACKAGE, type DownloadDeps } from '../src/translation/downloads';
import { readSavedVoiceFile, VOICE_CACHE, voiceChoice, voicePackage, voicePackages } from '../src/voice/downloads';
import { engineFiles, VOICE_FILES, VOICE_LANGS } from '../src/voice/manifest';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** Small stand-in bytes for every approved voice file, under the real names, and a table of their fingerprints. */
function fixtures() {
  const bytes: Record<string, Uint8Array> = {};
  const table: Record<string, { sha256: string; bytes: number }> = {};
  for (const [i, name] of Object.keys(VOICE_FILES).entries()) {
    const b = new Uint8Array(200 + i).map((_, j) => (j * 7 + i) & 0xff);
    bytes[name] = b;
    table[name] = { sha256: sha(b), bytes: b.length };
  }
  return { bytes, table };
}

function setup(relaxed = true, online = true) {
  const { bytes, table } = fixtures();
  const store = new MemoryFileStore();
  const requested: string[] = [];
  const deps: DownloadDeps = {
    store,
    packages: voicePackages(relaxed),
    table,
    baseUrl: '/voice/',
    fetch: async (input) => {
      const name = String(input).slice('/voice/'.length);
      requested.push(name);
      const b = bytes[name];
      return b ? new Response(b.slice() as BodyInit) : new Response(null, { status: 404 });
    },
    freeBytes: async () => 1e9,
    persist: async () => false,
    online: () => online,
    sleep: async () => {},
    lock: (_n, fn) => fn(),
    lockPrefix: 'vervoz-voice-',
  };
  return { deps, store, requested, table, bytes, manager: new DownloadManager(deps) };
}

describe('voice packages', () => {
  it('has the engine, one package per language and one per language and voice', () => {
    const ids = voicePackages(true).map((p) => p.id);
    expect(ids).toEqual([ENGINE_PACKAGE, 'es', 'en', 'pt', 'es-alba', 'en-alba', 'pt-alba']);
    const es = voicePackages(true).find((p) => p.id === 'es')!;
    expect(es.files.map((f) => f.name)).toEqual(['pocket-es-model.safetensors', 'pocket-es-tokenizer.json']);
    expect(voicePackage('pt', 'alba')).toBe('pt-alba');
    expect(voiceChoice('en', 'alba')).toEqual(['en', 'en-alba']);
  });

  it('downloads only the two engine builds this browser loads', () => {
    for (const relaxed of [true, false]) {
      const engine = voicePackages(relaxed).find((p) => p.id === ENGINE_PACKAGE)!;
      expect(engine.files.map((f) => f.name).sort()).toEqual(Object.values(engineFiles(relaxed)).sort());
    }
  });

  it('keeps the voice files in their own cache, apart from translation', () => {
    expect(VOICE_CACHE).not.toBe(CacheFileStore.CACHE);
  });
});

describe('voice downloads', () => {
  it('downloads only the language the voice speaks, and its chosen voice', async () => {
    const { manager, requested } = setup();
    await manager.refresh();
    await manager.want(voiceChoice('pt', 'alba'));
    expect(requested.sort()).toEqual(
      ['phonon_tts_bg.wasm', 'phonon_tts_threads_bg.wasm', 'pocket-pt-alba.safetensors', 'pocket-pt-model.safetensors', 'pocket-pt-tokenizer.json'].sort(),
    );
    const st = manager.status();
    for (const id of [ENGINE_PACKAGE, 'pt', 'pt-alba']) expect(st.packages[id].kind).toBe('saved');
    for (const id of ['es', 'en', 'es-alba', 'en-alba']) expect(st.packages[id].kind).toBe('missing');
  });

  it('then adds another language without downloading the engine again', async () => {
    const { manager, requested } = setup();
    await manager.want(voiceChoice('es', 'alba'));
    requested.length = 0;
    await manager.want(voiceChoice('en', 'alba'));
    expect(requested.sort()).toEqual(['pocket-en-alba.safetensors', 'pocket-en-model.safetensors', 'pocket-en-tokenizer.json']);
  });

  it('works offline once saved: no request, and the files read back checked', async () => {
    const first = setup();
    await first.manager.want(voiceChoice('es', 'alba'));
    const offline = new DownloadManager({ ...first.deps, online: () => false });
    first.requested.length = 0;
    await offline.refresh();
    await offline.want(voiceChoice('es', 'alba'));
    expect(first.requested).toEqual([]);
    expect(offline.status().error).toBeNull();
    expect(await first.store.has(storeKey('pocket-es-alba.safetensors', first.table['pocket-es-alba.safetensors']))).toBe(true);
    // Reading back checks against the real list: a saved file that does not match is refused and deleted.
    const read = readSavedVoiceFile(first.store);
    await first.store.put(storeKey('pocket-es-alba.safetensors', VOICE_FILES['pocket-es-alba.safetensors']), new Uint8Array(10));
    const err = await read('pocket-es-alba.safetensors').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FileError);
    expect((err as FileError).kind).toBe('integrity');
    expect(await first.store.has(storeKey('pocket-es-alba.safetensors', VOICE_FILES['pocket-es-alba.safetensors']))).toBe(false);
    const missing = await read('pocket-en-alba.safetensors').catch((e: unknown) => e);
    expect((missing as FileError).kind).toBe('missing');
  });

  it('says it is offline instead of trying, when nothing is saved', async () => {
    const { manager, requested } = setup(true, false);
    await manager.want(voiceChoice('es', 'alba'));
    expect(requested).toEqual([]);
    expect(manager.status().error?.reason).toBe('offline');
  });

  it('refuses a file that fails its check twice, and saves none of it', async () => {
    const { manager, bytes, store } = setup();
    bytes['pocket-es-tokenizer.json'] = new Uint8Array(bytes['pocket-es-tokenizer.json'].length);
    await manager.want(voiceChoice('es', 'alba'));
    const st = manager.status();
    expect(st.error).toMatchObject({ reason: 'integrity', file: 'pocket-es-tokenizer.json' });
    expect(st.packages.es.kind).toBe('failed');
    expect((await store.keys()).some((k) => k.startsWith('pocket-es-tokenizer.json@'))).toBe(false);
  });

  it('checks the free space for the whole choice first', async () => {
    const s = setup();
    const manager = new DownloadManager({ ...s.deps, freeBytes: async () => 100 });
    await manager.want(voiceChoice('es', 'alba'));
    expect(manager.status().error?.reason).toBe('space');
    expect(s.requested).toEqual([]);
  });

  it('locks its own packages under its own names', async () => {
    const s = setup();
    const locks: string[] = [];
    const manager = new DownloadManager({ ...s.deps, lock: (n, fn) => (locks.push(n), fn()) });
    await manager.want(voiceChoice('es', 'alba'));
    expect(locks).toEqual(['vervoz-voice-engine', 'vervoz-voice-es', 'vervoz-voice-es-alba']);
  });

  it('lists every language of VOICE.md', () => {
    expect([...VOICE_LANGS]).toEqual(['es', 'en', 'pt']);
  });
});
