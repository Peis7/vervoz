// The voice worker: phonon-tts's own worker, unchanged, plus a report of how much WebAssembly memory it holds.
// The report is a number of bytes, sent on a BroadcastChannel because the package keeps its worker private. It never
// carries text or sound.
//
// The package instantiates its .wasm when it receives `init`, long after this module has run, so wrapping the two
// instantiate functions here sees every memory it creates (an exported one in the single-threaded build, an imported
// shared one in the threaded build).
import 'phonon-tts/worker.js';
import { MEMORY_CHANNEL, type MemoryReport } from './protocol';

const memories = new Set<WebAssembly.Memory>();

function collect(value: unknown): void {
  if (value instanceof WebAssembly.Memory) return void memories.add(value);
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (v instanceof WebAssembly.Memory) memories.add(v);
      else if (v && typeof v === 'object' && !(v instanceof WebAssembly.Module)) {
        for (const w of Object.values(v as Record<string, unknown>)) if (w instanceof WebAssembly.Memory) memories.add(w);
      }
    }
  }
}

type Instantiated = WebAssembly.WebAssemblyInstantiatedSource | WebAssembly.Instance;

function seen(result: Instantiated, imports: unknown): Instantiated {
  collect(imports);
  collect('instance' in result ? result.instance.exports : result.exports);
  return result;
}

const wasm = WebAssembly as unknown as {
  instantiate: (...a: unknown[]) => Promise<Instantiated>;
  instantiateStreaming?: (...a: unknown[]) => Promise<Instantiated>;
};
const instantiate = wasm.instantiate.bind(WebAssembly);
wasm.instantiate = async (source: unknown, imports?: unknown) => seen(await instantiate(source, imports), imports);
const streaming = wasm.instantiateStreaming?.bind(WebAssembly);
if (streaming) {
  wasm.instantiateStreaming = async (source: unknown, imports?: unknown) =>
    seen(await streaming(source, imports), imports);
}

const channel = new BroadcastChannel(MEMORY_CHANNEL);
setInterval(() => {
  let bytes = 0;
  for (const m of memories) bytes += m.buffer.byteLength;
  if (bytes > 0) channel.postMessage({ bytes } satisfies MemoryReport);
}, 1000);
