import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FileError, fetchApproved } from '../src/tinyasr/integrity';
import approved from '../src/voice/approved-files.json';
import { engineFiles, POCKET_CONFIG, VOICE_FILES, VOICE_MODELS } from '../src/voice/manifest';
import { VOICE_SENTENCES } from '../src/voice/test/sentences';
import { CSP } from '../vite.config';

const DIR = 'public/voice/';
const have = (name: string) => existsSync(DIR + name);
const serve = (body: Uint8Array) => async () => new Response(body as BodyInit);
const doc = readFileSync('VOICE.md', 'utf8');
/** `sha256  path` lines in VOICE.md. */
const listed = new Map([...doc.matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map((m) => [m[2], m[1]]));

describe('voice manifest', () => {
  it('matches the engine fingerprints in VOICE.md, for the package files it names', () => {
    for (const [name, entry] of Object.entries(approved.files)) {
      if (!('npm' in entry)) continue;
      const path = entry.npm.replace(/^phonon-tts\//, '');
      expect(listed.get(path), name).toBe(entry.sha256);
    }
  });

  it('matches the model fingerprints in VOICE.md, at the revisions it names', () => {
    const upstream: Record<string, string> = {
      'pocket-es-model.safetensors': 'spanish/model.safetensors',
      'pocket-es-tokenizer.json': 'spanish/tokenizer.json',
      'pocket-es-alba.safetensors': 'spanish/embeddings/alba.safetensors',
    };
    for (const [name, path] of Object.entries(upstream)) {
      const entry = approved.files[name as keyof typeof approved.files] as { url: string; sha256: string };
      expect(listed.get(path), name).toBe(entry.sha256);
      expect(entry.url).toContain(`/languages/${path}`);
    }
    // The revisions VOICE.md gives for the Spanish files, and no "main" that could change.
    expect(approved.files['pocket-es-model.safetensors'].url).toContain('/1e08e6a23401048648a9fdcfde2f89348215c2a7/');
    expect(approved.files['pocket-es-tokenizer.json'].url).toContain('/4e1e0a3e611c51c0b4ed8174fc10f32a54644303/');
    expect(approved.files['pocket-es-alba.safetensors'].url).toContain('/0fc18535ef60b43603130f82832a2b6dbbe6b04b/');
    for (const e of Object.values(approved.files)) if ('url' in e) expect(e.url).toContain('kyutai/pocket-tts-without-voice-cloning/resolve/');
  });

  it('uses the tested config.json from VOICE.md, unchanged', () => {
    const block = /`config\.json`, used for all three languages:\s*```json\s*([\s\S]*?)```/.exec(doc);
    expect(block).not.toBeNull();
    expect(POCKET_CONFIG).toEqual(JSON.parse(block![1]));
  });

  it('names files that are on the list, and picks the build the package would pick', () => {
    for (const m of Object.values(VOICE_MODELS)) {
      for (const f of [m.model, m.tokenizer, ...Object.values(m.voices)]) expect(VOICE_FILES[f], f).toBeDefined();
    }
    expect(engineFiles(true)).toEqual({ threaded: 'phonon_tts_threads_bg.wasm', single: 'phonon_tts_bg.wasm' });
    expect(engineFiles(false)).toEqual({ threaded: 'phonon_tts_threads_simd_bg.wasm', single: 'phonon_tts_simd_bg.wasm' });
    for (const f of [...Object.values(engineFiles(true)), ...Object.values(engineFiles(false))]) expect(VOICE_FILES[f]).toBeDefined();
  });

  it('offers no test-only voice: lola and rafael stay out of the list (V14)', () => {
    const all = JSON.stringify(approved).toLowerCase();
    for (const v of ['lola', 'rafael', 'cosette', 'jean']) expect(all).not.toContain(v);
  });
});

describe('voice files are checked', () => {
  for (const name of ['pocket-es-tokenizer.json', 'pocket-es-alba.safetensors', 'phonon_tts_threads_bg.wasm', 'pocket-es-model.safetensors']) {
    it.skipIf(!have(name))(`refuses ${name} with one changed byte`, async () => {
      const bytes = new Uint8Array(readFileSync(DIR + name));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(VOICE_FILES[name].sha256);
      const ok = await fetchApproved('/voice/', name, undefined, serve(bytes), VOICE_FILES);
      expect(ok.length).toBe(VOICE_FILES[name].bytes);
      const altered = bytes.slice();
      altered[altered.length >> 1] ^= 0x01;
      const err = await fetchApproved('/voice/', name, undefined, serve(altered), VOICE_FILES).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FileError);
      expect((err as FileError).kind).toBe('integrity');
    });
  }

  it('refuses a file that is not on the list', async () => {
    const err = await fetchApproved('/voice/', 'pocket-es-lola.safetensors', undefined, serve(new Uint8Array(4)), VOICE_FILES).catch(
      (e: unknown) => e,
    );
    expect((err as FileError).kind).toBe('unapproved');
  });
});

describe('voice rules', () => {
  it('lets the engine read blob: URLs and nothing outside the site', () => {
    const connect = CSP.split('; ').find((d) => d.startsWith('connect-src'));
    expect(connect).toBe("connect-src 'self' blob:");
    expect(CSP).not.toContain('huggingface');
    expect(CSP).not.toContain("'unsafe-eval'");
  });

  it('has 10 test sentences with every number written out as words (V38)', () => {
    expect(VOICE_SENTENCES).toHaveLength(10);
    for (const s of VOICE_SENTENCES) expect(s).not.toMatch(/\d/);
  });

  it('never uses synthWav, MediaRecorder or the browser voices in the voice code', () => {
    for (const f of ['src/voice/engine.ts', 'src/voice/player.ts', 'src/voice/voice.worker.ts', 'src/voice/test/VoiceTestPage.tsx']) {
      const code = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/synthWav|synth\(|encodeWav|MediaRecorder|speechSynthesis|caches\.open|localStorage|indexedDB/);
    }
    expect(readFileSync('src/voice/engine.ts', 'utf8')).toMatch(/cache: false/);
  });
});
