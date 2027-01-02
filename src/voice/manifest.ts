// The approved voice files (VOICE.md, D11, P34): the phonon-tts engine .wasm builds, and per language the Pocket TTS
// model, its tokenizer and the voice files. File names are unique, so they are served flat from /voice/.
import type { ApprovedEntry } from '../tinyasr/integrity';
import approved from './approved-files.json';
import pocketConfig from './pocket-config.json';

export const VOICE_FILES: Record<string, ApprovedEntry> = approved.files;

/** The engine settings that worked for all three languages ("Tested engine settings" in VOICE.md). Our own file. */
export const POCKET_CONFIG = pocketConfig;

export const VOICE_LANGS = ['es', 'en', 'pt'] as const;
export type VoiceLang = (typeof VOICE_LANGS)[number];

/** The Vervoz voice (the recorded one, first, V11) and the model voices offered. */
export const VOICE_NAMES = ['vervoz', 'alba'] as const;
export type VoiceName = (typeof VOICE_NAMES)[number];

export interface VoiceModel {
  model: string;
  tokenizer: string;
  /** Voice → file, for the voices on the approved list. */
  voices: Partial<Record<VoiceName, string>>;
}

/**
 * The Vervoz voice is listed only once its files are on the approved list, which happens after the speaker's written
 * permission is confirmed (V9). Until then it is absent, and the page says so instead of switching voices (V12).
 */
export function voiceModel(lang: VoiceLang, files: Record<string, unknown> = VOICE_FILES): VoiceModel {
  const voices: Partial<Record<VoiceName, string>> = {};
  for (const v of VOICE_NAMES) {
    const name = v === 'vervoz' ? `vervoz-${lang}.safetensors` : `pocket-${lang}-${v}.safetensors`;
    if (name in files) voices[v] = name;
  }
  return { model: `pocket-${lang}-model.safetensors`, tokenizer: `pocket-${lang}-tokenizer.json`, voices };
}

export const VOICE_MODELS: Record<VoiceLang, VoiceModel> = {
  es: voiceModel('es'),
  en: voiceModel('en'),
  pt: voiceModel('pt'),
};

/**
 * A module using one Relaxed SIMD instruction, the same probe phonon-tts uses to pick its build (simd.js in the
 * package, MIT OR Apache-2.0). Asking the same question gives the same answer, so we check the build it will load.
 */
const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 61, 1, 59, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 253, 133, 2, 11,
]);

export function hasRelaxedSimd(): boolean {
  try {
    return WebAssembly.validate(RELAXED_SIMD_PROBE);
  } catch {
    return false;
  }
}

/**
 * The two engine builds this browser loads: the threaded one, and the single-threaded one the package falls back to
 * if threads fail to start. With Relaxed SIMD it picks the `_bg` builds, otherwise the `_simd_bg` ones.
 */
export function engineFiles(relaxed: boolean): { threaded: string; single: string } {
  return relaxed
    ? { threaded: 'phonon_tts_threads_bg.wasm', single: 'phonon_tts_bg.wasm' }
    : { threaded: 'phonon_tts_threads_simd_bg.wasm', single: 'phonon_tts_simd_bg.wasm' };
}
