/** The voice worker reports its WebAssembly memory here, in bytes. Numbers only: never text or sound. */
export const MEMORY_CHANNEL = 'vervoz-voice-memory';

export interface MemoryReport {
  bytes: number;
}
