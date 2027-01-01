# Vervoz: caption translation requirements

How Vervoz translates live captions on the device with Bergamot, the open source engine behind Firefox's translations. It covers the interface, the downloads, and how translation fits beside captions and speaker names.

Text to voice is not part of this file.

## Decided by the project owner

| ID | Requirement |
| --- | --- |
| D31 | Captions are translated with Bergamot. |
| D32 | The interface lets the user choose from the available translation languages, and turn translation on and off. |
| D33 | With translation on, show the original and the translation. On a small device, show only the translation. |
| D34 | Start with Spanish, English and Portuguese only (decided 2027-01-01). |

These were numbered D19–D21 when this file was written; `REQUIREMENTS.md` already used those numbers, so they are D31–D33 now (2027-01-01).

**The owner accepted everything else here as starting defaults on 2027-01-01**, including every number. They are not measured values: change them when a test shows a better one, and record the change here.

## Rules this step must keep

- Translation never delays, blocks or changes the original captions (D8).
- Caption text is never sent anywhere. There is no cloud translation, not even as a fallback.
- Original and translated text stay in memory only, and are cleared when the event ends (P30). Do not log them.
- No engine or model file is used unless its SHA-256 matches the app's own list (D11, P34).
- Once the files are saved, translation works with the internet off (D6).

## How languages work

Every Bergamot model goes **to or from English**. That decides what has to be downloaded.

| Spoken | Translated to | Models used | Download |
| --- | --- | --- | --- |
| Spanish | English | es→en | 26.2 MB |
| Spanish | Portuguese | es→en, then en→pt | 52.1 MB |
| Portuguese | English | pt→en | 25.6 MB |
| Portuguese | Spanish | pt→en, then en→es | 51.0 MB |
| English | Spanish | en→es | 25.4 MB |
| English | Portuguese | en→pt | 25.9 MB |

All four models together are 103 MB. Going through English adds time and can add mistakes, because the second model translates the first one's output.

- **T1** Treat each direction (such as `es-en`) as one package, shared between language pairs. If `es-en` is saved for English, choosing Portuguese downloads only `en-pt`.
- **T2** A target language is available when the app's list has every direction the pair needs.
- **T3** TinyASR recognizes some languages that have no released model into English, such as Armenian, Kazakh, Uzbek and Cantonese. Say "Translation is not available for this language" and keep captioning.
- **T4** Serbian, Croatian and Bosnian share one model into English, `hbs-en`, which has no published score. Test it before offering it.

## Interface

### Choosing a language

- **T10** A "Translation" control sits with the operator controls, with an on/off switch and a "Translate to" list. It is off the first time. It works from the keyboard, like the other controls (P15).
- **T11** The list is built from the app's model list, never written by hand in the interface. Each language appears in its own name and in the app's language, such as "Português (Portuguese)". The list can be searched.
- **T12** Each language shows one state: **Ready**, **Download 52 MB** (only what is still missing), **Downloading 40%**, **Not available for this spoken language**, or **Failed, try again**.
- **T13** The spoken language is not offered as a target. If the speech turns out to be in the chosen target language, show one caption and the note "Already in Spanish". Do not show the same text twice.
- **T14** If the spoken language is not known yet, let the user choose a target anyway. Show the download size once the language is detected.
- **T15** One target language at a time.
- **T16** Remember the chosen target and the on/off switch on the device. These are settings, not caption text.
- **T17** App language, caption language and translation language are three separate settings.

### Showing captions (how D33 works)

| Screen | Shown |
| --- | --- |
| Large | Original **and** translation |
| Small | Translation only |

- **T20** "Small" means a window narrower than 768 CSS pixels or shorter than 500. That covers phones held either way. Use the window size, not the device type, and react when it changes.
- **T21** A "Show" setting offers **Automatic** (the rule above), **Both** and **Translation only**. It is needed because a projector with high browser zoom can look like a small screen.
- **T22** On a large screen, use two fixed areas: the original above, the translation below. Each has a label with its language. Each keeps two steady lines (P10), and one area never pushes the other.
- **T23** The translation uses the same font settings (D5). Give each text its `lang` attribute, and `dir="rtl"` for Arabic, Hebrew, Persian, Urdu and Uyghur. If the chosen font lacks the script, use a fallback font saved with the app.
- **T24** Speaker names appear on the original and the translation. Never send a name to the translator. "Speaker 1" and "Unknown" follow the app's language (P37).
- **T25** On a small screen, a reader must never face a blank screen while someone talks. If there is no translation because it is off, downloading, failed, unavailable or too far behind, show the **original** with a short note such as "Original: translation downloading".
- **T26** While a small screen waits for a sentence to end, show a small "Translating…" sign.
- **T27** Show an "Automatic translation" label. The terms page says translations can contain mistakes, as P42 does for captions.

## Download logic

### Where the files come from

- **T30** Host our own copies in the same storage as the TinyASR models (P4). Browsers cannot load them straight from Mozilla's storage: on the files checked, it sends no CORS header, so a page on another site is refused. Our own copies also protect us when Mozilla replaces a model.
- **T31** Keep a **model list** in the app's code, called a manifest. The app never reads Mozilla's registry while running. An update is a reviewed change (P35).

One manifest entry, with real values:

```json
{
  "id": "es-en",
  "from": "es",
  "to": "en",
  "version": "2027-01-01",
  "source": "models/es-en/retrain_hr_HbNjJ60BTwmVTbhfFxuduA/exported/",
  "files": [
    { "role": "model", "name": "model.esen.intgemm.alphas.bin.gz", "bytes": 23288494,
      "sha256": "54247f1e057180bca1d404dfd5c12836f65bc96cef7af98e59e55acb8bd093b1" },
    { "role": "lex", "name": "lex.50.50.esen.s2t.bin.gz", "bytes": 2543246,
      "sha256": "3d7856bfa3b12804bdc80f12fd828fd9062c462113ab73fbf87c5c3b68420813" },
    { "role": "vocab", "name": "vocab.esen.spm.gz", "bytes": 409312,
      "sha256": "1658b529b8858cf2e1e8cef2c4e2d69654d77b5f714ac52205864b336dfeb3ee" }
  ]
}
```

- **T32** Write a small script that builds the manifest. It reads Mozilla's registry, takes only released models (`Release` or `Release Android`, which is the smaller build where there are two), downloads the files, and records size and SHA-256 of the `.gz` bytes. It must also check the unpacked model against the registry's `uncompressedHash`. The registry has no hash for the `lex` and `vocab` files, so ours is the only check on them.
- **T33** Most packages have three files. Chinese, Japanese and Korean as targets, and Traditional Chinese in both directions, have four, with separate `srcvocab` and `trgvocab`. Support both forms.

### When a download starts

- **T40** Turning translation on, or choosing a target, downloads what is missing. The size is visible before the choice, so there is no extra confirmation.
- **T41** If the spoken language changes during an event while translation is on, download the missing direction automatically, as D7 does for captions. Show progress without covering the captions.
- **T42** Order: the TinyASR caption model first, then translation, then CAM++. Translation must not slow a caption model that is still downloading.
- **T43** "Prepare languages" (P24) also offers translation. The user picks spoken languages and a target, sees the total size, and gets "Ready for offline use" only when every file is saved and checked.
- **T44** The engine itself (about 1.8 MB compressed) downloads with the first translation language, not when the app opens.

### Steps for each package

1. Work out the directions needed, and skip those already saved and checked.
2. Compare the missing size with the free space from `navigator.storage.estimate()`. If it does not fit, say how much is needed and offer to remove saved languages.
3. Ask for persistent storage with `navigator.storage.persist()`.
4. Download the files, showing progress by bytes across the whole choice, not per file.
5. Check the size and SHA-256 of the `.gz` bytes **before** saving. Discard a file that does not match and never load it.
6. Save the file. Mark the package "Ready" only after all its files are saved.
7. Load it in the translation worker: check the hash again, unpack with `DecompressionStream`, then build the model.

### When something goes wrong

| Case | What happens |
| --- | --- |
| Connection drops | Keep finished files. Retry after 2, 5 and 15 seconds, then show "Try again". Also retry when the browser is back online. |
| No internet and files missing | "Connect to the internet to download Portuguese." List the targets that are ready. Original captions continue. |
| Hash does not match | Discard and download once more. If it fails again, refuse the package and show an error. There is no way to skip this. |
| Not enough space | Nothing is saved for that package. Show the size needed. |
| User cancels | Stop the request and remove the unfinished package. |
| User picks another target during a download | Cancel only the directions the new choice does not need. |
| Browser deleted saved files | Detected at start. Show "Download" again. |
| App opened in two tabs | Use the Web Locks API so a file downloads once. |
| New version in the manifest | Keep using the old version if the running app still lists its hash. Otherwise download the new one, then delete the old. Never switch during an event. |
| User removes a language | Delete a direction only if no other saved pair needs it. |

## Translating live speech

- **T50** Translate **finished sentences only**. Translating words that can still change makes the text rewrite itself on screen, which is hard to read.
- **T51** A sentence is finished at the first of these: TinyASR's `eou` event; sentence punctuation inside `commit` words; a change of speaker; or about 25 committed words, cut at the longest recent pause. Use `commit` words only, never `partial`.
- **T52** Number every sentence, and keep its original, translation and speaker together. A translation that arrives late goes to its own sentence, or is dropped if that sentence has left the screen.
- **T53** If the sentence has no name yet, translate it anyway and add the name later. Do not translate captions hidden by "Only enrolled voices" (P28).
- **T54** If a `replace` event changes a sentence already translated, translate it again only if it is still on screen.
- **T55** Do not translate empty text, or text with only symbols.
- **T56** When the target changes, clear the waiting sentences. New sentences use the new target, and old ones are not translated again.
- **T57** If more than 10 seconds of speech is waiting, skip the oldest sentences, keep their original, and mark them "Not translated". Never drop one silently.

### The translation worker

- **T60** Run Bergamot in its own Web Worker, separate from TinyASR and CAM++. Its translate call is synchronous and would freeze the page.
- **T61** For two-step pairs use the engine's own `translateViaPivoting(first, second, …)`.
- **T62** Keep loaded only the models for the current pair. Call `.delete()` on every engine object, because its memory is not freed automatically. To change language, restart the worker so its memory is returned.
- **T63** If the worker crashes, restart it once. If it fails again, turn translation off with a clear message. Captions continue.
- **T64** Messages: `load`, `translate {id, text}`, `cancel`, and back `ready`, `result {id, text, ms}`, `error`. Keep caption text out of error reports.

### Which engine build

- **T65** Start with the npm package `@anylang/bergamot-wasm` **1.0.0**, pinned. It was published on 23 December 2026, has TypeScript types, and its README names Mozilla's current registry as the default for its sister package. The older `@browsermt/bergamot-translator` 0.4.9 dates from 2022.
- **T66** It is a small third party's build of a compiled file, which matters for D11. Before launch, build the engine ourselves from a pinned source version and compare results. Mozilla's source, [mozilla/translations](https://github.com/mozilla/translations) (`inference/`, v0.6.0), is the newer option.
- **T67** Serve the `.wasm` file from our own site and check its hash. Never load it from a CDN, although the package's README shows that.
- **T68** Put our own small interface around the engine (`load`, `translate`, `dispose`), so it can be replaced without touching the screens.

## Languages at launch

- **T70** Build and test with Spanish, English and Portuguese, which are also the app's languages.
- **T71** Then add other languages by adding manifest entries, with no interface changes. Before adding one, a person who speaks it reads about 20 translated captions.
- **T72** Mozilla currently has 58 released target languages besides English. Hosting every released direction takes about 2.5 GB (113 packages of 14 to 38 MB). Quality varies: on Mozilla's own test, English to Portuguese scores 0.889 and English to Hindi 0.790 (COMET, higher is better).
- **T73** The registry says only "pt". Check with a Brazilian reader whether the result suits P7.

## Credits and legal

- **T80** Add Bergamot and Mozilla's translation models to the About page. Both use MPL 2.0, which can sit beside our Apache 2.0 code. Keep the license text, and link to the source code of the exact engine build we ship. The lawyer reviews this with the rest (P44).
- **T81** Do not imply that Mozilla or Firefox makes or endorses Vervoz.
- **T82** The privacy page says translation happens on the device, and that the hosting company can see which language files were downloaded (P43).

## Build order

1. **Engine test page.** Load `es-en` and `en-pt` in Chrome, translate 20 real caption sentences, and record time and memory with TinyASR running. **Show the owner these numbers before going on.** *(Built 2027-01-01 as `translate-test.html`; measured in Node and Firefox, see "Step 1 results". Waiting for the owner's Chrome and Edge results.)*
2. **Model list and downloads**, with the checks and failure cases. *(Built 2027-01-01: `src/translation/downloads.ts`, tried on the test page. See "Step 2 results". Waiting for the owner.)*
3. **Sentences and worker**, connected to live captions. *(Built 2027-01-01 with a temporary "Translation (preview)" switch and one translation line; see "Step 3 results". Waiting for the owner.)*
4. **Interface**: language list, two areas, small-screen rule.
5. **Offline and "Prepare languages".**
6. **Trial** with people who read only the translation.

## Ready when

- [ ] With the internet off, Spanish speech shows in English and in Portuguese for one hour, without freezing and without memory growing steadily.
- [ ] Original captions are as fast with translation on as with it off, measured on an ordinary laptop.
- [ ] Choosing Portuguese after English downloads only the missing direction.
- [ ] An altered model file, including `lex` and `vocab`, is refused.
- [ ] Losing the connection halfway through recovers without starting over.
- [ ] A large window shows both texts and a phone-sized window shows only the translation. With translation unavailable, the small window shows the original with a note.
- [ ] Network traffic and browser storage contain no caption text.
- [ ] People who read only the translation say they could follow the talk.

## Not included

Text to voice, several target languages at once, translating words before the sentence ends, edited translations, word lists, and saved transcripts.

## What was checked, and what was not

Checked on 1 January 2027:

- Mozilla's [model registry](https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json): languages, status, sizes and scores. It changes over time.
- The four Spanish, English and Portuguese packages were downloaded. Their unpacked models match the registry's hashes. Sizes above are the compressed downloads.
- [Mozilla's README](https://github.com/mozilla/translations) says the model files are under MPL 2.0.

**Not tested. Step 1 of the build order exists to answer these:**

- **No translation was run.** That the engine package works with these exact models rests on its README, not on our own test.
- **Speed.** Firefox has a built-in fast path for this engine. Mozilla's code falls back to a slower one in other browsers, and we target Chrome and Edge. Firefox's speed is therefore no guide.
- **Memory** with TinyASR, CAM++ and two translation models loaded together.
- **Quality on speech.** The published scores are for written text, and for one direction at a time. Live captions have recognition mistakes, and two-step pairs have no published score.
- The four-file packages with this engine build.

If step 1 shows Bergamot is too slow or does not load, bring the numbers to the owner before choosing anything else. OPUS-MT was mentioned earlier as a backup, and the owner has not agreed to it.

### Step 1 results (2027-01-01)

Measured on the development machine, which was short of memory and had other programs running, so times vary between runs. Chrome and Edge are not installed there: **these are not yet Chrome or Edge numbers.**

- **The engine works with these exact models.** `@anylang/bergamot-wasm` 1.0.0 loads all four packages and translates. Its `.wasm` has the fingerprint above. It needs no outside files, fetches nothing when given the bytes, uses one thread, has the int8 matrix code built in (no `wasm_gemm` import, so no browser-specific fast path in any browser), and does not generate code at runtime, so it runs under the app's Content Security Policy.
- **Speed, per sentence, 20 sentences** (warm engine; the first sentence after loading is slower, 400–680 ms):

  | Where | Spanish → English, typical / slowest | Spanish → Portuguese through English, typical / slowest |
  | --- | --- | --- |
  | Node 18 | 57–66 ms / – | 117 ms / 309 ms |
  | Firefox 162 headless, production build | 82–105 ms / 214–391 ms | 167–196 ms / 455–598 ms |
  | Firefox 162 headless, dev server | 45–47 ms / 112–138 ms | 78–85 ms / 216–252 ms |
| **Owner's machine**, Firefox 162, 8 threads, captions on, 10× the sentences | 27 ms / 87 ms | 50 ms / 161 ms |

- **Loading:** engine 55–85 ms to download and check plus 100–170 ms to start; each package 0.5–1.4 s to download (from the local server), check and unpack, plus 110–230 ms to build.
- **Memory: about 1 GB.** The engine's memory is 16 MB at start and 93 MB with both models loaded, but it grows by about 460 MB the first time each model translates: 981 MB after one sentence through both. It never shrinks. The Marian settings `workspace`, `max-length-break` and `alignment` did not change this. The operating system counted about 700 MB really used (Node). This is the largest risk for an ordinary laptop, with TinyASR and CAM++ also loaded.
- **The page did not freeze**: its longest pause during a run was 21–36 ms, because translation runs in its own worker.
- **Captions at the same time** (owner's run, Firefox 162, 8 threads, 10× the sentences): no sound was skipped and the page's longest freeze was 22 ms. Recognition took 35% of the speech's length before the test and 12% during it. That doesn't mean translation sped captions up: the 20 s before the test included the start of captions, and recognition time depends on how much speech arrives. Recognition kept up. Chrome and Edge are not measured yet, and neither is the whole page's memory (Firefox cannot measure it).
- **Checks:** an altered `vocab` file was refused in the browser with the translated message; an altered file in `public/translation/` was replaced by `npm run fetch-models`; each unpacked model matched the registry's `uncompressedHash`. Network: only the app's own address was contacted. Storage: 0 bytes used, nothing in localStorage, sessionStorage, IndexedDB or the Cache API.
- **Quality notes, for a native reader to judge** (the full output is on the test page):
  - Recognition mistakes go through: "Sin en bargo" became "Without a swept", "Haber, déjenme ver" became "There, let me see", and the filler "eh bueno" became "I'm good". Missing accents did no harm.
  - The Portuguese is partly European, not Brazilian (T73): "miúdos", "peço-lhe", "até à próxima", "irá distribuí-los".
  - Through English, some words change meaning: "parlantes" (loudspeakers) became "oradores" (speakers, as in people).

### Step 2 results (2027-01-01)

- **Where files are saved:** the browser's Cache API, cache `vervoz-translation-v1`, readable from the page and from the translation worker. Each entry's key is the file name plus its SHA-256, so a new version never overwrites the old one in place; files no longer on the approved list are removed after a download finishes. Only approved model and engine files are saved, never caption text or sound. (This is the first thing Vervoz saves on the device; TinyASR still downloads at every start until the main build step 2.)
- **The worker reads only saved files:** it checks every fingerprint again, then unpacks. A saved file that fails is deleted, refused with the usual message, and shown as "Download" again. It never uses the network.
- **Tested in Node** (15 tests on small made-up packages): only missing directions are downloaded; progress counts bytes across the whole choice; retries after 2, 5 and 15 s keep finished files; a wrong fingerprint is downloaded once more and refused the second time; not enough space saves nothing and says how much is needed; no internet downloads nothing and keeps saved pairs usable; cancelling removes the unfinished package; changing the target mid-download cancels only what the new choice does not need; two tabs download a package once (Web Locks); files the browser deleted are noticed at start, and only those are offered again.
- **Tested in Firefox 162** (headless, production build): es→en offered 31.4 MB (engine + es-en); then es→pt offered only 25.9 MB (en-pt), and only en-pt was requested; cancel removed it; pt→es offered 51.0 MB; en→pt showed "Ready" from the saved en-pt. With the model files gone from the server, the speed test loaded and translated from saved files with no translation requests. A saved `lex` file altered on the device was refused, deleted, and offered again at 2.5 MB. Stopping the server at 90% showed "trying again in 2 s", then 5 s; after it came back the download finished without downloading the finished files again. Storage held only the one cache (55 MB); localStorage, sessionStorage and IndexedDB stayed empty.
- **Found:** Firefox answers `navigator.storage.persist()` by asking the user, so the promise can stay pending. Downloads ask for it but never wait for the answer. In headless Firefox it stayed "not persisted".
- **Not tested:** Chrome and Edge; a real internet outage (the test stopped the local server); a full disk (space is only compared with `navigator.storage.estimate()`); two real tabs at once (the lock is tested in Node); and the check of added packages' space when the choice changes mid-download (space is checked when a download starts).
- **Still for later steps:** remembering which pairs the user kept, so removing a pair deletes only directions no kept pair needs (`directionsToDelete` is written and tested; the test page removes one package at a time). Downloads start from the test page's button, not yet from the translation switch (step 4).

### Step 3 results (2027-01-01)

- **Sentences** (`src/translation/sentences.ts`): committed words only. A sentence ends at `eou`, at a committed word ending in `. ? ! …`, where the settled speaker name changes, or after 25 words, cut at the longest pause between word starts (keeping at least 8 words in the first part). Line breaks are skipped; a `replace` event drops the unfinished words (Vervoz does not load the paragraph model, so it does not happen today, and T54's re-translation is not built).
- **Live translation** (`src/translation/live.ts`): sentences are numbered and keep their text, translation, place in the captions and route together. One is in the worker at a time, so waiting ones can be skipped: past 10 s of waiting speech the oldest are marked "Not translated" (T57). Symbols only are not sent (T55). A new target restarts the worker and forgets waiting sentences; earlier translations are not shown under the new target (T56, T62). A crash restarts the worker once; a second one turns translation off with a message, and captions continue (T63). A missing or refused file stops translation without a restart and shows the file as missing again. A translation for a sentence no longer kept (40 are kept) or cleared is dropped (T52).
- **Captions never wait:** the page hands events to translation after it has updated the captions; the work there is a few comparisons and one message.
- **Tested in Node:** 14 tests for the sentence rules and the live rules, with a fake worker.
- **Tested in the app, Firefox 162 headless, production build**, with espeak Spanish through a fake microphone:
  - Turning translation on downloaded es→en (the engine and three files) and was ready in under a second from the local server.
  - "Mi hermano trajo quince cajas…" and "Nos vemos el próximo jueves." showed as "My brother brought five boxes of fruit to sell. See you next Thursday." ("cinco" was a recognition mistake on synthetic speech.) Engine time: 239 ms for the first sentence, 16 ms for the next.
  - Switching to Portuguese downloaded only en→pt, and the line then showed only Portuguese: "O meu irmão trouxe cinco caixas de fruta para vender."
  - Time from a caption event to the caption on screen: median 0.58–0.68 ms and at most 0.96–2.4 ms with translation off; median 0.66–0.76 ms and at most 1.1–1.3 ms with it on. No delay was added.
  - "Clear captions" cleared the translations. Only the app's own address was contacted; storage held only the translation cache (55 MB); localStorage, sessionStorage and IndexedDB stayed empty.
- **Not tested in a browser:** speaker names on translated sentences (needs enrolled voices; the rule is unit-tested), a worker crash, the 10 s skip under real load, a caption language change mid-event, and Chrome or Edge.
- **Not built yet (step 4):** the real interface, remembering the switch and target (T16), two areas, the small-screen rule, the "Translating…" sign on small screens, and screen reader announcements for translations (the preview line is not announced).

### SHA-256 of the first four packages

Of the `.gz` files as downloaded from Mozilla's storage.

```
54247f1e057180bca1d404dfd5c12836f65bc96cef7af98e59e55acb8bd093b1  es-en/model.esen.intgemm.alphas.bin.gz
3d7856bfa3b12804bdc80f12fd828fd9062c462113ab73fbf87c5c3b68420813  es-en/lex.50.50.esen.s2t.bin.gz
1658b529b8858cf2e1e8cef2c4e2d69654d77b5f714ac52205864b336dfeb3ee  es-en/vocab.esen.spm.gz
fe4025fde24a4d5f80533cfb7acd53d0eb7f194dfc2d8f427f0d4563cfb6ac06  en-es/model.enes.intgemm.alphas.bin.gz
37a067966f28ff0ba430fddb7412bc5b07afa2cd2fd5a46d9ad74045a1a06380  en-es/lex.50.50.enes.s2t.bin.gz
ae2760c04bc6eb5362b16e5c2f145c376bb04bac421c33ba3c0766805e6f03b3  en-es/vocab.enes.spm.gz
f2d2bb46d452cef561d35504bd198fa6c6ffc47187ee987406a2ac05d9c3935f  pt-en/model.pten.intgemm.alphas.bin.gz
b31185389533a97177cbf68ea756b78bfbaa24d31a865d72c6ed203fa414b2f6  pt-en/lex.50.50.pten.s2t.bin.gz
28c9eb4fb13f8eb661f6bb098560a1bf368d25ff890275028ea9d4f3f97b0416  pt-en/vocab.pten.spm.gz
afb5ae08a2e40b622cd191584cca1df00721fea43de85cec74191fc180370f08  en-pt/model.enpt.intgemm.alphas.bin.gz
265cff4ca31d3fc95628181de98cf668868b44903d69680284dc456aa4191545  en-pt/lex.50.50.enpt.s2t.bin.gz
c2fbaf26f10563c77fa95cca465ad3666f61dd08bfaef5bb170abd582901f389  en-pt/vocab.enpt.spm.gz
```

Engine file `bergamot-translator-worker.wasm` from `@anylang/bergamot-wasm` 1.0.0:
`68eda6d8db77adc1ea1bcd0c3efcf42254620f344b350a00179daa24a06b023a`
