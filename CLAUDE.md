# Vervoz

Open source React web app that shows large live captions at in-person events for deaf people. Speech recognition runs in the browser with TinyASR (WebAssembly).

Read `REQUIREMENTS.md` before planning or building a feature. It marks each item as **Decided** or **Proposed**.

## Working agreement

- Decided items are fixed. Raise a conflict with the owner, and do not work around it.
- Proposed items are not approved. Before the first build step, list the proposals that step depends on and ask about them together. Record each answer in `REQUIREMENTS.md`.
- Hosting, domain and license are the owner's choices. Do not create accounts, buy anything, deploy or publish without being asked.
- Follow the build order in `REQUIREMENTS.md`, one step at a time. End each step with something the owner can try.

## Rules that must never break

1. Never send audio over the network.
2. Never write audio or video to any storage: files, IndexedDB, Cache API, OPFS, localStorage or logs. Do not add a recording or audio export feature, or use `MediaRecorder`.
3. Never load a model that fails its integrity check, and never offer a way to skip the check.
4. Do not add a server, API or cloud service that handles audio or captions. Do not use the browser's `SpeechRecognition` API, which may send audio to a server.
5. Do not imply that Telegram makes or endorses Vervoz.

## TinyASR facts

Read from https://github.com/dkaraush/tinyasr at commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (29 December 2026). Check them again if the version changes.

- `web/index.html` is a working browser demo with live microphone captions and language detection. Study it first. `include/tinyasr.h` and `include/tinylid.h` document the API.
- Input is mono float audio at 16 kHz. The demo captures it with an `AudioWorklet` and runs recognition in a Web Worker. Keep recognition off the main thread.
- A session takes exactly one language code. To change language, start a new session.
- Live events: `commit` holds final words. `partial` holds words that can still change, and replaces the previous partial. `eou` marks a pause where a sentence may end. `replace`, sent at finish when the optional paragraph model is loaded, replaces all committed words.
- `models/en-es-it-pt.tzf.gz` (about 32 MB) covers English, Spanish, Italian and Portuguese. There are 38 language model files of about 30 to 40 MB, using around 120 MiB of RAM each according to the project.
- `tinylid.bin.gz` (about 4 MB) detects the language, and `silero_vad.onnx.gz` finds speech. Both run in the same WebAssembly build.
- The demo does not auto-select Arabic, Thai, Lao, Burmese, Amharic, Belarusian or Cantonese, although it has models for them.

### Traps

- **The demo keeps the whole recording in memory** so it can replay it after a language change. Do not copy that. Use a buffer with a fixed limit, and empty it when it is no longer needed.
- **Threads need cross-origin isolation** (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`). Set these as real server headers. The demo uses a service worker only because GitHub Pages cannot set them. Models on another origin then need CORS headers. Keep the single-thread build as a fallback.
- **A Content Security Policy must allow WebAssembly** (`'wasm-unsafe-eval'`). Do not use `'unsafe-eval'`.
- **Hash the compressed `.gz` bytes**, then unpack them with `DecompressionStream`. If the host adds `Content-Encoding: gzip`, the browser unpacks the file first and the hash will not match.
- **Browsers can delete saved models.** Call `navigator.storage.persist()`, and handle a missing model at every start.
- **Not yet tested:** a one-hour live session, and speed on an ordinary laptop. Watch memory use over time.

### SHA-256 of the files at that commit

These are the GitHub copies. Compared with the official Hugging Face files (https://huggingface.co/TelegramMessenger/TinyASR) on 2026-12-30: see P33 in `REQUIREMENTS.md` for the result. The approved list the app checks is `src/tinyasr/approved-files.json`.

```
7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20  models/en-es-it-pt.tzf.gz
3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79  models/tinylid.bin.gz
4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13  models/silero_vad.onnx.gz
a129bb4e1eb5beabd3bdf544fc0491c7d3231d2f01aad5d1273eeb960dc4923f  web/tinyasr-mt-relaxed.wasm
80207fee72bef4b7302531f47707c33529e33c2d49f2e6cb9b9f227e8c91676e  web/tinyasr-mt.wasm
02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d  web/tinyasr-relaxed.wasm
feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7  web/tinyasr.wasm
```

## Speaker names (CAM++) facts and traps

See `SPEAKER-PIPELINE.md`. The approved list is `src/speaker/approved-files.json`.

- **Vite copies onnxruntime-web's `.wasm` into `dist/assets`** because the package refers to it with `new URL(..., import.meta.url)`. That copy would be unchecked. The speaker worker downloads the approved copy from `/speaker/`, checks it, and passes the bytes in (`env.wasm.wasmBinary`). A plugin in `vite.config.ts` removes the reference. Worker bundles use `worker.plugins`, not the top-level `plugins`.
- **Feature mistakes fail silently.** Samples must be floats in -1 to 1, and the mean of each mel bin must be subtracted over the window. Getting either wrong still produces voiceprints, but only 0.83 to 0.88 similar to the right ones. The features follow the 3D-Speaker original (torchaudio/kaldi defaults: whole frames only, mel bins up to 8 kHz, no dither). Run the Python reference test after any change to `src/speaker/fbank.ts`.
- **TinyASR's word `end` is not where the word's sound stops.** It is often only 40 ms after `start`. Do not measure pauses from it: the speaker worker counts each word as lasting at least 0.3 s (`MIN_WORD` in `src/speaker/matching.ts`).
- **TinyASR's audio queue drops the oldest sound when recognition falls behind** (`MAX_QUEUED_SECONDS`). The pipeline (`src/tinyasr/pipeline.ts`) drops their sample numbers too; without that, word times drift from the voice windows. `tests/shared-clock.test.ts` covers it.
- **The shared clock goes forward only.** Each new microphone gets a new worklet, so `openMic` takes a start number: 30 s past the last one the page saw. Workers ignore numbers that go back.
- **A transferred buffer reaches one receiver.** The worklet sends the last sink the original chunk and the others copies; every receiver zeroes its chunk after use.
- **A wiped ring buffer holds nothing before its next write.** It must not claim 30 s of zeros as held sound, or checks read silence as if it were there.

## Translation (Bergamot) facts and traps

See `TRANSLATION.md`. The approved list is `src/translation/approved-files.json`: packages by direction, plus the engine `.wasm`. File names are unique across directions, so they are served flat from `/translation/`.

- **The engine's memory grows to about 1 GB** with two models, about 460 MB the first time each model translates, and it never shrinks. Loading the models alone takes under 100 MB. The Marian settings tried did not change it. Free memory by ending the worker, not by `.delete()`.
- **The first translation after loading a model is slow** (400–700 ms); later ones take tens of milliseconds. Do not judge speed from the first sentence.
- **Pass the checked engine bytes in (`wasmBinary`).** Then the glue fetches nothing. Never load it from a CDN, although the package README shows that.
- **Saved translation files are in the Cache API** (`vervoz-translation-v1`), keyed by name and SHA-256. The worker reads only saved files and checks them again (`readChecked`); the page downloads them (`DownloadManager`). Never save anything else there.
- **Live translation takes committed words only** (`SentenceSplitter`), and the page feeds it after updating the captions. Never make the caption path wait for translation, and never send `partial` words.
- **Never wait for `navigator.storage.persist()`.** Firefox asks the user, and the promise may not settle.
- **Every `ResponseOptions` field must be present** (`alignment`, `html`, `qualityScores`), or the call throws.
- **A page that imports anything from a file that imports `onnxruntime-web` pulls the runtime and a copy of its `.wasm` into the page bundle**, even if it only uses a small helper. Keep such helpers in files without that import (`src/speaker/vectors.ts`), and check `dist/assets` after a build: it should hold no `.wasm`.

## Voice (Pocket TTS) facts and traps

See `VOICE.md`. The approved list is `src/voice/approved-files.json`; the engine config is `src/voice/pocket-config.json` (the tested one in `VOICE.md`). Files are served flat from `/voice/`.

- **The package must only get checked bytes.** `src/voice/engine.ts` checks each file, then hands the package `blob:` URLs of the checked bytes (the voice as bytes), with `cache: false` and always a `model`. Without a `model` it downloads from Hugging Face; with its cache on it saves files without checking them.
- **phonon-tts finds its `.wasm` with `new URL(..., import.meta.url)`.** A plugin in `vite.config.ts` points those references nowhere, in dev and in the build (both `plugins` and `worker.plugins`), so an unchecked copy is never emitted or loaded. It fails the build if the package changes shape. Pass all the `.wasm` URLs the browser needs (`engineFiles`).
- **Keep phonon-tts out of `optimizeDeps`**: pre-bundling breaks its `new URL('./worker.js', import.meta.url)`.
- **Use `stream()`, never `synth()` or `synthWav()`**, and play each piece from memory (`src/voice/player.ts`). Generated speech is audio: never save, export or log it.
- **The engine's memory** is about 400 MB of WebAssembly with one language and one voice. Loading briefly holds the 219 MB model about three times. End the worker (`dispose()`) to free it.
- **The engine stops with "unreachable" in Node 18**; it is tested in the browser only.
- **Saved voice files are in their own cache** (`vervoz-voice-v1`, via `voiceStore()`), never in translation's: `prune` removes whatever is not on the store's own list. Downloads reuse `DownloadManager` with the voice's `DownloadParts`; the engine reads only saved files through `readSavedVoiceFile`, which checks them again.
- **Numbers go to the voice as words** (`forVoice` in `src/voice/numbers.ts`); the screen keeps digits. It returns null when a number could be read two ways, and the sentence is then skipped and marked, never guessed. Add a test in `tests/voice-numbers.test.ts` for every rule you change.
- **The voice reads translations after they are on screen** (`useLiveVoice`), one sentence at a time through `VoiceQueue`. It must never be fed from the caption path or make it wait.
- **The production CSP allows `blob:` in `connect-src`** for the voice. Do not add any other origin.
- **A voice file works only with the model version that made it (V3).** Export English voices with `--language english_2026-10`, never the `english` alias. Never ask the owner for a Hugging Face password or token, and never put a recording in the project.

## Code conventions

- Put every visible string in the translation files (Spanish, English, Portuguese). No hard-coded text in components.
- Keep the app language and the caption language as separate settings.
- Every control works from the keyboard, has a visible focus state and a label for screen readers.
- Do not make screen readers announce every partial word.
- Add a package only when it saves real work, and pin its exact version.
- Test the integrity check, the no-internet path and the audio buffer limit automatically.
- When a change touches audio or storage, check network requests and browser storage, and say what you checked.

## Commands

Node 18.18 or newer.

- `npm install`: install the pinned packages.
- `npm run fetch-models`: put the approved model files in place and check every fingerprint: TinyASR into `public/tinyasr/`, CAM++ plus the onnxruntime-web `.wasm` into `public/speaker/`, the Bergamot packages plus its `.wasm` into `public/translation/`, and Pocket TTS (model, tokenizer and `alba` voice for Spanish, English and Portuguese) plus the phonon-tts `.wasm` builds into `public/voice/` (all git-ignored). Add `-- --voice-from <dir>` to copy the Vervoz voice files from a folder on this computer; they are listed by fingerprint only, with no URL, after the speaker's written permission (VOICE.md V9). Each translation model is also checked unpacked against Mozilla's registry hash. Add `-- --from <dir>` to copy TinyASR from a local checkout of the pinned commit instead.
- `npm run dev`: dev server at http://localhost:5173 with the cross-origin isolation headers.
- `npm test`: unit tests, plus end-to-end recognition on the real files when they are present and `espeak-ng` and `ffmpeg` are installed.
- CAM++ check against the Python reference (part of `npm test`, skipped without the Python tools): `python3 -m venv .venv-ref && .venv-ref/bin/pip install -r scripts/requirements-reference.txt`, then `VERVOZ_PYTHON=.venv-ref/bin/python npm test`.
- Translation speed test: `npm run dev`, then http://localhost:5173/translate-test.html.
- Voice test: `npm run dev`, then http://localhost:5173/voice-test.html (headphones).
- `npm run typecheck`, `npm run build`, `npm run preview`: production build in `dist/`, served with the production CSP at http://localhost:4173.
