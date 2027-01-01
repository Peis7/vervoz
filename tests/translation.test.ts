import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FileError, fetchApproved } from '../src/tinyasr/integrity';
import { BergamotEngine } from '../src/translation/bergamot';
import { DIRECTIONS, ENGINE_FILE, TRANSLATION_FILES, packageBytes, route } from '../src/translation/manifest';
import { SPANISH_SENTENCES } from '../src/translation/test/sentences';
import { mean, meanBetween, median } from '../src/translation/test/stats';

const DIR = 'public/translation/';
const have = (name: string) => existsSync(DIR + name);
const serve = (body: Uint8Array) => async () => new Response(body as BodyInit);

describe('translation manifest', () => {
  it('matches every fingerprint recorded in TRANSLATION.md', () => {
    const doc = readFileSync('TRANSLATION.md', 'utf8');
    const listed = new Set([...doc.matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map((m) => `${m[1]} ${m[2]}`));
    const ours = new Set(DIRECTIONS.flatMap((d) => d.files.map((f) => `${f.sha256} ${d.id}/${f.name}`)));
    expect(ours).toEqual(listed);
    expect(doc).toContain(TRANSLATION_FILES[ENGINE_FILE].sha256);
  });

  it('has unique file names, and the three files of each stage-1 direction', () => {
    const names = DIRECTIONS.flatMap((d) => d.files.map((f) => f.name));
    expect(new Set(names).size).toBe(names.length);
    expect(DIRECTIONS.map((d) => d.id).sort()).toEqual(['en-es', 'en-pt', 'es-en', 'pt-en']);
    for (const d of DIRECTIONS) {
      expect(d.files.map((f) => f.role).sort()).toEqual(['lex', 'model', 'vocab']);
      expect(d.files.find((f) => f.role === 'model')?.unpackedSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(Math.round(packageBytes(DIRECTIONS.find((d) => d.id === 'es-en')!) / 1e5) / 10).toBe(26.2);
  });

  it('routes a pair directly or through English, and refuses what the list lacks', () => {
    expect(route('es', 'en')?.map((d) => d.id)).toEqual(['es-en']);
    expect(route('es', 'pt')?.map((d) => d.id)).toEqual(['es-en', 'en-pt']);
    expect(route('pt', 'es')?.map((d) => d.id)).toEqual(['pt-en', 'en-es']);
    expect(route('es', 'es')).toBeNull();
    expect(route('es', 'de')).toBeNull();
    expect(route('hy', 'en')).toBeNull();
  });
});

describe('translation files are checked', () => {
  for (const role of ['model', 'lex', 'vocab'] as const) {
    const file = DIRECTIONS[0].files.find((f) => f.role === role)!;
    it.skipIf(!have(file.name))(`refuses a ${role} file with one changed byte`, async () => {
      const bytes = new Uint8Array(readFileSync(DIR + file.name));
      const ok = await fetchApproved('/translation/', file.name, undefined, serve(bytes), TRANSLATION_FILES);
      expect(ok.length).toBeGreaterThan(bytes.length);
      const altered = bytes.slice();
      altered[altered.length >> 1] ^= 0x01;
      const err = await fetchApproved('/translation/', file.name, undefined, serve(altered), TRANSLATION_FILES).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(FileError);
      expect((err as FileError).kind).toBe('integrity');
    });
  }

  it('refuses a file that is not on the list', async () => {
    const err = await fetchApproved('/translation/', 'model.esde.intgemm.alphas.bin.gz', undefined, serve(new Uint8Array(4)), TRANSLATION_FILES).catch(
      (e: unknown) => e,
    );
    expect((err as FileError).kind).toBe('unapproved');
  });
});

const needed = [ENGINE_FILE, ...DIRECTIONS.filter((d) => d.id === 'es-en' || d.id === 'en-pt').flatMap((d) => d.files.map((f) => f.name))];

describe.skipIf(!needed.every(have))('Bergamot engine with the real files', () => {
  const files = (id: string) => {
    const d = DIRECTIONS.find((x) => x.id === id)!;
    const get = (role: string) => new Uint8Array(gunzipSync(readFileSync(DIR + d.files.find((f) => f.role === role)!.name)));
    return { model: get('model'), lex: get('lex'), vocabs: [get('vocab')] };
  };

  it('translates Spanish to English, and to Portuguese through English', async () => {
    const engine = await BergamotEngine.create(new Uint8Array(readFileSync(DIR + ENGINE_FILE)));
    try {
      engine.load('es-en', files('es-en'));
      engine.load('en-pt', files('en-pt'));
      expect(engine.loaded().sort()).toEqual(['en-pt', 'es-en']);

      const s = 'Mi hermano Jorge trajo quince cajas de fruta.';
      const en = engine.translate(['es-en'], s);
      expect(en).toMatch(/brother/i);
      expect(en).toMatch(/fifteen/i);
      const pt = engine.translate(['es-en', 'en-pt'], s);
      expect(pt).toMatch(/irmão/i);
      expect(pt).toMatch(/quinze/i);

      const times: number[] = [];
      for (const x of SPANISH_SENTENCES) {
        const t0 = performance.now();
        const out = engine.translate(['es-en', 'en-pt'], x.text);
        times.push(performance.now() - t0);
        expect(out.trim().length).toBeGreaterThan(0);
      }
      console.log(
        `Bergamot in Node, es→pt through English: median ${median(times).toFixed(0)} ms, slowest ${Math.max(...times).toFixed(0)} ms, engine memory ${(engine.heapBytes() / 1048576).toFixed(0)} MiB`,
      );

      engine.unload('en-pt');
      expect(engine.loaded()).toEqual(['es-en']);
      expect(() => engine.translate(['es-en', 'en-pt'], s)).toThrow(/not loaded/);
    } finally {
      engine.dispose();
    }
    expect(engine.loaded()).toEqual([]);
  });
});

describe('test page statistics', () => {
  it('median, mean, and mean over a time range', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
    expect(mean([1, 2, 3])).toBe(2);
    const s = [
      { at: 0, value: 1 },
      { at: 10, value: 3 },
      { at: 20, value: 5 },
    ];
    expect(meanBetween(s, 5, 25)).toBe(4);
    expect(meanBetween(s, 30, 40)).toBeNaN();
  });
});
