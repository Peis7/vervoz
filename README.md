# Vervoz

Large live captions for in-person events, so deaf people can follow what is said. It runs in the browser on the
laptop connected to the projector. Speech recognition happens on that laptop with
[TinyASR](https://github.com/dkaraush/tinyasr) (WebAssembly), and no audio ever leaves it.

Stage 1, step 1: live captions from the microphone in Spanish, English or Portuguese, chosen by hand. Speaker names
can be shown: turn on **Speaker names**, start captions, and use **Add a voice** for each speaker who agrees (see
`SPEAKER-PIPELINE.md`).

## Run it

Needs Node 18.18 or newer.

```sh
npm install
npm run fetch-models   # downloads ~37 MB of TinyASR files, ~28 MB for speaker names, ~103 MB of translation
                       # models and ~700 MB for the voice in three languages, and checks each fingerprint
npm run dev            # http://localhost:5173
```

Open the page, wait for "Ready", choose the caption language, and press **Start captions**. The browser asks for
the microphone. Use Chrome, Edge or Firefox on a laptop.

Translation is being built (see `TRANSLATION.md`). Its speed test is at http://localhost:5173/translate-test.html;
it is not linked from the app and does not change the live captions.

A spoken voice for translations is being built (see `VOICE.md`). Its test page is at
http://localhost:5173/voice-test.html; it is not linked from the app. Use headphones: otherwise the microphone hears the
voice and captions it.

`npm test` runs the tests. `npm run build` and then `npm run preview` serve the production build with its Content
Security Policy at http://localhost:4173.

## How it keeps audio private

- The microphone feeds an AudioWorklet that resamples to 16 kHz and sends the audio straight to a Web Worker over a
  MessageChannel. Audio does not pass through the page.
- A level gate in the worker (optional, set up with **Calibrate**) turns everything quieter than the closest speaker
  into silence. It holds back at most 300 ms of audio, in a fixed buffer, so first syllables are not cut. The page
  only receives loudness numbers from it.
- The worker holds audio only in a queue capped at 30 seconds (normally under a second) until the recognizer takes
  it. Used and dropped audio is overwritten with zeros. Nothing is written to any storage.
- The production build's Content Security Policy only allows connections to the app's own origin (and to `blob:`
  URLs the page makes itself from files it has checked, which the voice engine reads).
- Every TinyASR file is checked against the SHA-256 fingerprints in `src/tinyasr/approved-files.json`, and refused if
  it does not match. The same applies to the voice model and its runtime (`src/speaker/approved-files.json`). There
  is no way to skip the check.
- The voice model for speaker names runs in its own worker and is downloaded only when **Speaker names** is turned
  on. Only then does that worker get a copy of the sound, straight from the AudioWorklet. It holds at most the last 30
  seconds in a fixed buffer, wiped when captions stop and gone when the switch is turned off.
- A voiceprint (192 numbers) is made only for a speaker who agrees to add their voice. It stays in that worker's
  memory, is never saved, sent or logged, and is erased by **End event**, by deleting the voice, by turning the switch
  off, or by closing the page. Other voices are compared once per 1.5 s window and nothing is kept. The page only
  receives speaker numbers and scores.
- Translation files (the engine and the language packages) are saved in the browser's Cache API after their
  fingerprints match, and checked again each time they are read. Nothing else is saved there: no captions, no sound.
- The voice test speaks from checked files only (`src/voice/approved-files.json`). They are saved in the browser's Cache API (`vervoz-voice-v1`, separate from translation) after their fingerprints match, only for the language chosen, and checked again each time they are read. Its sound is played from memory and
  dropped: it is never recorded, saved, exported or logged, and the voice engine's own cache is off.
- The Privacy page in the app explains this in Spanish, English and Portuguese.

## What a host must do

Hosting is not chosen yet. Whatever serves `dist/` must:

1. Send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on every
   response, as real headers. Without them recognition falls back to one thread, which is much slower.
2. Send the Content-Security-Policy from `vite.config.ts` as a header too (the build also puts it in a meta tag).
3. Serve the files in `tinyasr/`, `speaker/`, `translation/` and `voice/` byte for byte: **no `Content-Encoding: gzip` on the `.gz` files**. Otherwise the
   browser unpacks them before the fingerprint check, and the app refuses them. The Vite dev server has this
   problem, which is why `vite.config.ts` serves those files itself.

## Credits

Speech recognition by [TinyASR](https://github.com/dkaraush/tinyasr) (Apache 2.0). Speaker voiceprints by CAM++ from
[3D-Speaker](https://github.com/modelscope/3D-Speaker) (Apache 2.0), run with
[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT). Translation by
[Bergamot](https://github.com/browsermt/bergamot-translator), in the build of
[`@anylang/bergamot-wasm`](https://github.com/translate-tools/core/tree/master/packages/bergamot-wasm), with
[Mozilla's translation models](https://github.com/mozilla/translations) (all MPL 2.0). Voice by
[Pocket TTS](https://github.com/kyutai-labs/pocket-tts), by Kyutai (model CC BY 4.0, code MIT), run with
[`phonon-tts`](https://github.com/gradium-ai/xn-ptts) (MIT or Apache 2.0; its `THIRD_PARTY_LICENSES.md` is kept with
the package); the test voice `alba` is CC BY 4.0, crediting Alba MacKenna. The voice test uses our own copy of the
model files, unchanged. Vervoz is an independent project and is not made or endorsed by Telegram, Mozilla, Kyutai or
Gradium.
