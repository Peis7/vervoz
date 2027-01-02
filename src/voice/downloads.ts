// Voice downloads (VOICE.md build step 3, V50 to V52), with the translation download code and its checks: only what is
// missing, size and SHA-256 checked before saving, retries, one more download after a mismatch, a free space check,
// cancel, and a lock between tabs. There is no way to skip a check.
//
// Packages: the engine (the two .wasm builds this browser loads), one per language (model and tokenizer; the config
// is our own code), and one per language and voice (the voice file, downloaded when chosen, V15). Only the language
// the voice speaks is downloaded (V52). The files are saved in their own cache, never in translation's, and read back
// with `readChecked`, which checks them again.
import { createDownloadManager } from '../translation/browser-downloads';
import { ENGINE_PACKAGE, type DownloadManager, type DownloadStatus, type PackageSpec } from '../translation/downloads';
import { CacheFileStore, readChecked, type FileStore } from '../translation/file-store';
import { engineFiles, hasRelaxedSimd, VOICE_FILES, VOICE_LANGS, VOICE_MODELS, VOICE_NAMES, type VoiceLang, type VoiceName } from './manifest';

export const VOICE_CACHE = 'vervoz-voice-v1';
const VOICE_PREFIX = '/vervoz-saved/voice/';

export const voiceStore = (): FileStore => new CacheFileStore(VOICE_CACHE, VOICE_PREFIX);

/** The package of one voice in one language. */
export const voicePackage = (lang: VoiceLang, voice: VoiceName) => `${lang}-${voice}`;

/** Every voice package this browser can use. */
export function voicePackages(relaxed: boolean): PackageSpec[] {
  const e = engineFiles(relaxed);
  const out: PackageSpec[] = [{ id: ENGINE_PACKAGE, files: [{ name: e.threaded }, { name: e.single }] }];
  for (const lang of VOICE_LANGS) {
    const m = VOICE_MODELS[lang];
    out.push({ id: lang, files: [{ name: m.model }, { name: m.tokenizer }] });
  }
  for (const lang of VOICE_LANGS) {
    for (const v of VOICE_NAMES) {
      const f = VOICE_MODELS[lang].voices[v];
      if (f) out.push({ id: voicePackage(lang, v), files: [{ name: f }] });
    }
  }
  return out;
}

/** What one language and voice need (the engine is added by the manager). */
export const voiceChoice = (lang: VoiceLang, voice: VoiceName): string[] => [lang, voicePackage(lang, voice)];

export function createVoiceDownloadManager(baseUrl: string, onChange: (s: DownloadStatus) => void): DownloadManager {
  return createDownloadManager(baseUrl, onChange, {
    store: voiceStore(),
    packages: voicePackages(hasRelaxedSimd()),
    table: VOICE_FILES,
    lockPrefix: 'vervoz-voice-',
  });
}

/** Reads a saved voice file and checks it again; a file that no longer matches is deleted and never used. */
export const readSavedVoiceFile = (store: FileStore) => (name: string) => readChecked(store, name, VOICE_FILES);
