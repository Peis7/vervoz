// The approved voice files (VOICE.md, D11, P34): the phonon-tts engine .wasm builds, and per language the Pocket TTS
// model, its tokenizer and the voice files. File names are unique, so they are served flat from /voice/.
import type { ApprovedEntry } from '../tinyasr/integrity';
import approved from './approved-files.json';
import pocketConfig from './pocket-config.json';

export const VOICE_FILES: Record<string, ApprovedEntry> = approved.files;

/** The engine settings that worked for all three languages ("Tested engine settings" in VOICE.md). Our own file. */
export const POCKET_CONFIG = pocketConfig;

export type VoiceLang = 'es';

export interface VoiceModel {
  model: string;
  tokenizer: string;
  /** Voice name → file. */
  voices: Record<string, string>;
}

export const VOICE_MODELS: Record<VoiceLang, VoiceModel> = {
  es: {
    model: 'pocket-es-model.safetensors',
    tokenizer: 'pocket-es-tokenizer.json',
    voices: { alba: 'pocket-es-alba.safetensors' },
  },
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
