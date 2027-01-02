import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FileError, fetchApproved } from '../src/tinyasr/integrity';
import approved from '../src/voice/approved-files.json';
import { engineFiles, POCKET_CONFIG, VOICE_FILES, VOICE_LANGS, VOICE_MODELS, voiceModel } from '../src/voice/manifest';
import { VOICE_SENTENCES_BY_LANG } from '../src/voice/test/sentences';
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
    const folder = { es: 'spanish', en: 'english', pt: 'portuguese' } as const;
    const upstream: Record<string, string> = {};
    for (const l of VOICE_LANGS) {
      upstream[`pocket-${l}-model.safetensors`] = `${folder[l]}/model.safetensors`;
      upstream[`pocket-${l}-tokenizer.json`] = `${folder[l]}/tokenizer.json`;
      upstream[`pocket-${l}-alba.safetensors`] = `${folder[l]}/embeddings/alba.safetensors`;
    }
    for (const [name, path] of Object.entries(upstream)) {
      const entry = approved.files[name as keyof typeof approved.files] as { url: string; sha256: string };
      expect(listed.get(path), name).toBe(entry.sha256);
      expect(entry.url).toContain(`/languages/${path}`);
    }
    // The revisions VOICE.md gives, and no "main" that could change.
    const files = approved.files as Record<string, { url?: string }>;
    const rev = (name: string) => files[name].url!.split('/resolve/')[1].split('/')[0];
    for (const l of ['es', 'pt']) expect(rev(`pocket-${l}-model.safetensors`)).toBe('1e08e6a23401048648a9fdcfde2f89348215c2a7');
    expect(rev('pocket-en-model.safetensors')).toBe('a7056f505a4a8ca72d8b5fb1440071d6f1a35739');
    for (const l of ['es', 'pt']) expect(rev(`pocket-${l}-tokenizer.json`)).toBe('4e1e0a3e611c51c0b4ed8174fc10f32a54644303');
    expect(rev('pocket-en-tokenizer.json')).toBe('00eac05ed3d16bdc3f6b5d598874019c34a89214');
    for (const l of VOICE_LANGS) expect(rev(`pocket-${l}-alba.safetensors`)).toBe('0fc18535ef60b43603130f82832a2b6dbbe6b04b');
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

  it('lists the Vervoz voice only when its file is on the approved list, and first (V11, V12)', () => {
    expect(voiceModel('en', { 'pocket-en-alba.safetensors': {} }).voices).toEqual({ alba: 'pocket-en-alba.safetensors' });
    const both = voiceModel('pt', { 'pocket-pt-alba.safetensors': {}, 'vervoz-pt.safetensors': {} });
    expect(Object.keys(both.voices)).toEqual(['vervoz', 'alba']);
    expect(both.voices.vervoz).toBe('vervoz-pt.safetensors');
    // A Vervoz voice file is listed by fingerprint only: no public URL (V9), copied from the owner's folder.
    for (const [name, e] of Object.entries(approved.files as Record<string, { url?: string; local?: string }>)) {
      if (name.startsWith('vervoz-')) {
        expect(e.url).toBeUndefined();
        expect(e.local).toBe(name);
      }
    }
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

  it('has the same 10 test sentences in each language, with every number written out as words (V38)', () => {
    for (const l of VOICE_LANGS) {
      expect(VOICE_SENTENCES_BY_LANG[l]).toHaveLength(10);
      for (const s of VOICE_SENTENCES_BY_LANG[l]) expect(s).not.toMatch(/\d/);
    }
  });

  it('keeps recordings and voice files out of git (V8)', () => {
    const ignore = readFileSync('.gitignore', 'utf8').split('\n');
    for (const p of ['*.wav', '*.mp3', '*.m4a', '*.flac', '*.safetensors']) expect(ignore).toContain(p);
  });

  it('never uses synthWav, MediaRecorder or the browser voices in the voice code', () => {
    for (const f of ['src/voice/engine.ts', 'src/voice/player.ts', 'src/voice/voice.worker.ts', 'src/voice/test/VoiceTestPage.tsx']) {
      const code = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/synthWav|synth\(|encodeWav|MediaRecorder|speechSynthesis|caches\.open|localStorage|indexedDB/);
    }
    expect(readFileSync('src/voice/engine.ts', 'utf8')).toMatch(/cache: false/);
  });
});
