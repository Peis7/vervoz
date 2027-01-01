// Our own small interface around the Bergamot engine (TRANSLATION.md T68), so the engine can be replaced without
// touching the screens. It runs wherever it is created; the app creates it only inside the translation worker,
// because a translation call is synchronous (T60).
//
// Every engine object lives in WebAssembly memory, outside the JavaScript heap, and is freed only by .delete() (T62).
// The engine's own output (print/printErr) is discarded, so no text reaches the console.
import createBergamotModule, {
  type BergamotBlockingService,
  type BergamotEmscriptenModule,
  type BergamotWasmTranslationModel,
} from '@anylang/bergamot-wasm';

/**
 * Marian settings: the known-good set from the package README (greedy search, int8 models). `workspace` did not change
 * memory use in our test (TRANSLATION.md, step 1 results).
 */
export const MARIAN_CONFIG = `beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;

/** Unpacked files of one direction. `vocabs` has one shared vocabulary, or [source, target] (T33). */
export interface DirectionFiles {
  model: Uint8Array;
  lex: Uint8Array;
  vocabs: Uint8Array[];
}

const MODEL_ALIGN = 256;
const OTHER_ALIGN = 64;

export class BergamotEngine {
  private models = new Map<string, BergamotWasmTranslationModel>();
  private service: BergamotBlockingService;

  private constructor(private mod: BergamotEmscriptenModule) {
    this.service = new mod.BlockingService({ cacheSize: 0 });
  }

  /** `wasm` must be the checked bytes of the engine file: the engine then never fetches anything itself. */
  static async create(wasm: Uint8Array): Promise<BergamotEngine> {
    const mod = await createBergamotModule({ wasmBinary: wasm, print: () => {}, printErr: () => {} });
    return new BergamotEngine(mod);
  }

  /** Builds the model of one direction. The byte arrays are copied into engine memory and can be dropped after. */
  load(id: string, files: DirectionFiles): void {
    this.unload(id);
    if (files.vocabs.length < 1 || files.vocabs.length > 2) throw new Error(`${id}: expected 1 or 2 vocabularies`);
    const vocabs = new this.mod.AlignedMemoryList();
    try {
      for (const v of files.vocabs) vocabs.push_back(this.memory(v, OTHER_ALIGN));
      const model = new this.mod.TranslationModel(
        MARIAN_CONFIG,
        this.memory(files.model, MODEL_ALIGN),
        this.memory(files.lex, OTHER_ALIGN),
        vocabs,
        null,
      );
      this.models.set(id, model);
    } finally {
      vocabs.delete();
    }
  }

  unload(id: string): void {
    this.models.get(id)?.delete();
    this.models.delete(id);
  }

  loaded(): string[] {
    return [...this.models.keys()];
  }

  /** Translates through one direction, or two (through English) with the engine's own pivoting (T61). */
  translate(route: readonly string[], text: string): string {
    const models = route.map((id) => {
      const m = this.models.get(id);
      if (!m) throw new Error(`direction ${id} is not loaded`);
      return m;
    });
    if (models.length < 1 || models.length > 2) throw new Error('a route has one or two directions');
    const input = new this.mod.VectorString();
    const options = new this.mod.VectorResponseOptions();
    let responses: ReturnType<BergamotBlockingService['translate']> | null = null;
    try {
      input.push_back(text);
      // Every registered option must be present, even when off.
      options.push_back({ alignment: false, html: false, qualityScores: false });
      responses =
        models.length === 1
          ? this.service.translate(models[0], input, options)
          : this.service.translateViaPivoting(models[0], models[1], input, options);
      const response = responses.get(0);
      try {
        return response.getTranslatedText();
      } finally {
        response.delete();
      }
    } finally {
      responses?.delete();
      options.delete();
      input.delete();
    }
  }

  /** Size of the engine's WebAssembly memory. It grows when needed and never shrinks. */
  heapBytes(): number {
    const heap = this.mod.HEAP8 as Int8Array | undefined;
    return heap?.buffer.byteLength ?? 0;
  }

  dispose(): void {
    for (const id of [...this.models.keys()]) this.unload(id);
    this.service.delete();
  }

  private memory(bytes: Uint8Array, align: number) {
    const m = new this.mod.AlignedMemory(bytes.byteLength, align);
    m.getByteArrayView().set(bytes);
    return m;
  }
}
