# Vervoz: translated voice requirements

How Vervoz reads the translated captions aloud, on the device, with Pocket TTS. It covers the recorded voice, the model's own voices, downloads, playback and licenses.

The captions stay the main product. This voice is for hearing people who do not understand the speaker's language. It depends on `TRANSLATION.md`, which must work first.

## Decided by the project owner

| ID | Requirement |
| --- | --- |
| D35 | For now, translations are spoken in a voice made from a **recorded voice sample**. The owner's recorded voice is the default. |
| D36 | The **model's own voices** stay available as an option. |
| D37 | **Pocket TTS**, running in the browser with **`phonon-tts` pinned at exactly 0.10.2** (decided 2027-01-01). |
| D38 | Spanish, English and Portuguese only (decided 2027-01-01). |
| D39 | One person listens, with headphones, at the laptop running Vervoz (decided 2027-01-01; this was the assumption under "Interface"). |
| D40 | Generated speech is never saved, exported or logged, and the app has no recorder. The owner's recording never goes into the app, the repository or the hosting. `lola` and `rafael` are for local testing only (decided 2027-01-01). |

D35 and D36 were numbered D22 and D23 in the first version of this file. `REQUIREMENTS.md` already used D22 and D23 (the level gate) and D24 to D34 (speaker names and translation), so they were renumbered.

The owner accepted everything else here as **starting defaults** on 2027-01-01. They can still change, and each build step reports any that conflict with the existing code.

MOSS-TTS-Nano (Apache 2.0, about 673 MB) was the backup. It is not used unless the owner decides so after seeing evidence that Pocket TTS fails.

## Rules this step must keep

- **No audio is ever stored (D10).** The app has no recorder. The sample is recorded once, outside the app, and the recording never goes into the app, the code repository or the hosting.
- Generated speech is audio too. Play it from memory and discard it. Never save, export or log it.
- Translated text never leaves the device. There is no cloud voice, not even as a fallback, and no browser `speechSynthesis` voice: the good ones are online, and the owner rejected the rest.
- The voice never delays captions, speaker names or translations.
- No engine, model or voice file is used unless its SHA-256 matches the app's own list (D11, P34).
- Never make a voice from someone who has not agreed in writing. This is also Kyutai's condition for using the model.

## The recorded voice

### How it works

The browser cannot turn a recording into a voice, and it does not need to. Pocket TTS has a command that turns a recording into a small **voice file** (`.safetensors`). Someone runs it once on their own computer. The app downloads only the voice file.

```
recording.wav  →  pocket-tts export-voice  →  vervoz-es.safetensors  →  hosted with the model
(stays private)     (owner's computer)          (ships with the app)
```

- **V1** Each language has its own model, so each needs its own voice file: Spanish, English and Portuguese. One recording can be exported for all three.
- **V2** Start with one recording, in Spanish, exported for all three languages. Listen to the English and Portuguese results. If the accent is distracting, record a native speaker for that language. Kyutai's tool accepts any recording with any language model, and Kyutai ships its English voices this way for Spanish and Portuguese. In our test the words stayed clear, but nobody has judged the accent.
- **V3** A voice file works only with the exact model version that made it. Update the two together, and give them the same version in the model list.

### Making the recording

- **V4** Record about 30 seconds of natural speech. The tool uses only the first 30 seconds.
- **V5** Use a quiet room with soft furniture, a close microphone, one speaker, no music, and WAV format. The model copies background noise and echo along with the voice, so quality here decides quality everywhere.
- **V6** Speak in the calm, clear tone that listeners should hear. The model copies the style too.

Suggested text, about 30 seconds:

> **Spanish:** Hola, bienvenidos. Hoy vamos a conversar con calma sobre un tema que nos interesa a todos. Primero escucharemos una breve historia, y después habrá tiempo para preguntas. ¿Alguien quiere empezar? Recuerden que pueden levantar la mano en cualquier momento. Me alegra mucho verlos aquí, y espero que esta reunión les resulte útil y agradable.

> **English:** Hello, and welcome. Today we will talk calmly about something that matters to all of us. First we will hear a short story, and then there will be time for questions. Would anyone like to begin? Remember that you can raise your hand at any moment. I am very happy to see you here, and I hope you find this meeting useful and pleasant.

> **Portuguese:** Olá, sejam bem-vindos. Hoje vamos conversar com calma sobre um assunto que interessa a todos nós. Primeiro vamos ouvir uma breve história, e depois haverá tempo para perguntas. Alguém quer começar? Lembrem que podem levantar a mão a qualquer momento. Fico muito feliz em ver vocês aqui, e espero que esta reunião seja útil e agradável.

### Making the voice files

The model version that can copy voices is behind a Hugging Face login. The owner creates an account, accepts the terms at [kyutai/pocket-tts](https://huggingface.co/kyutai/pocket-tts), then runs this on their own computer:

```bash
uvx hf auth login
uvx pocket-tts@4.0.1 export-voice recording.wav vervoz-es.safetensors --language spanish
uvx pocket-tts@4.0.1 export-voice recording.wav vervoz-en.safetensors --language english_2026-10
uvx pocket-tts@4.0.1 export-voice recording.wav vervoz-pt.safetensors --language portuguese
```

`english_2026-10`, not `english`: in 4.0.1 they are the same model, but `english` is an alias that a later version can move (see the traps). Checked in the `pocket-tts` 4.0.1 package on 2027-01-01: its `spanish`, `portuguese` and `english_2026-10` settings point to exactly the model revisions listed at the end of this file, for both the voice-copying model and the one we host.

- **V7** Listen before using a file: `uvx pocket-tts@4.0.1 generate --language spanish --voice vervoz-es.safetensors --text "Hola, bienvenidos."`
- **V8** Add `*.wav`, `*.mp3`, `*.m4a` and `*.flac` to `.gitignore`, so a recording is never committed by accident.

### Permission from the speaker

- **V9** Get written permission before recording, even if the speaker is a friend. Keep it outside the repository. It should say:
  - what the voice is for, and that it will speak words the person never said;
  - that the voice file is **public**. Anyone who opens Vervoz can download it and make it say anything, and copies cannot be recalled;
  - whether others may reuse it, and under which license. Without that, the voice file is not covered by Vervoz's open source license;
  - how to ask for removal, and that removal applies to future versions of Vervoz only.
- **V10** Delete the recording when the voice files are approved, unless the speaker agrees that it is kept to make files for future model versions.

The public voice file is the biggest risk in this design. A speaker who is not comfortable with it should not be the voice.

## The model's own voices

- **V11** The "Voice" setting offers **Vervoz voice** (the recorded one, selected at first) and the **model voices**.
- **V12** If the recorded voice is missing or refused, do not switch to another voice silently. Say so, and let the user choose.
- **V13** Offer **`alba`** first, in all three languages. Its license is clear: CC BY 4.0, crediting Alba MacKenna. Other candidates with a clear license are `marius`, `javert`, `bill_boerst`, `caro_davy`, `peter_yearsley` and `stuart_bell` (CC0). These are English recordings, so listen for the accent in Spanish and Portuguese.
- **V14** `lola` and `rafael` are for **testing only**. Kyutai's [voice license page](https://huggingface.co/kyutai/tts-voices) does not mention them. Show a model voice in a public release only when its license is known and allows it. Do not use `cosette` or `jean`: their recordings are non-commercial.
- **V15** Each model voice needs one file per language, of about 4 to 8 MB. Download it when chosen.

## Interface

- **V20** A "Read translation aloud" switch sits beside the Translation control. It is off every time the app opens, so a room is never surprised by sound.
- **V21** It works only when translation is on. Otherwise it is disabled, with the reason shown.
- **V22** It always speaks the chosen translation language. There is no separate language setting.
- **V23** Next to it: voice choice, volume, and a stop button. All work from the keyboard (P15).
- **V24** Show one state: **Download N MB**, **Downloading 40%**, **Ready**, **Speaking**, **Behind, skipping**, **Not available for this language**, or **Failed, try again**.
- **V25** When switched on, show: "Use headphones. Otherwise the microphone will hear this voice and caption it."
- **V26** If the computer has several audio outputs, let the user choose one where the browser allows it, so sound does not go to the projector by mistake.
- **V27** Show an "AI-generated voice" label while it speaks. Add to the terms that the voice is artificial, can repeat translation mistakes, and is not the speaker's own voice.
- **V28** Remember the voice and the volume on the device. Do not remember the on/off switch (V20).

**Confirmed (D39):** one person listens, with headphones, at the computer running Vervoz. Sending sound to the audience's phones is a different and much larger feature.

## Speaking live translations

- **V30** Speak **finished translated sentences only**, in order. Never speak a partial caption: spoken words cannot be corrected.
- **V31** Generate one sentence at a time. Start playing at the first piece of sound instead of waiting for the whole sentence.
- **V32** If more than two sentences or 10 seconds of speech are waiting, skip the oldest and show "Behind, skipping". The text of skipped sentences stays on screen.
- **V33** Never cut a sentence in the middle to catch up. Do not speed up the voice in this version.
- **V34** Never speak text that was not translated, such as the original shown as a fallback (T25), or a sentence in the target language already (T13).
- **V35** If a sentence is translated again (T54), do not speak it twice.
- **V36** Do not read speaker names aloud in this version. All speakers share one voice.
- **V37** Pause, a language change, a voice change, or the end of the event stops the sound at once and empties the queue.
- **V38** **Write numbers out as words before speaking.** In our test, Spanish and Portuguese turned digits into nonsense: "25 dólares" and "3:30" could not be understood, while "veinticinco dólares" and "tres y treinta" were clear. English was fine. The engine's own number options did not fix it. Convert numbers, times, dates, money, percentages and ordinals for the voice only, and keep the digits on screen. If something cannot be converted safely, skip that sentence and mark it, because a wrong number is worse than silence.

## The voice engine

- **V40** Start with the npm package **`phonon-tts` 0.10.2**, pinned. It runs in a Web Worker and streams sound. Its license is MIT or Apache 2.0, at our choice. It comes from Gradium, and Kyutai's README lists an engine by the same author among its community browser versions. Its README says it loads Pocket TTS models that supply their own config and tokenizer. The browser demo sent to the owner earlier states no license, so do not copy its code.
- **V41** Use only the Pocket TTS models: `spanish`, `english` and `portuguese`, not the larger `_24l` previews.
- **V42** Do **not** use Gradium's own Spanish and Portuguese Phonon models. They are CC BY-NC 4.0, which forbids commercial use.
- **V43** Run on the CPU at first. The package says its WebGPU engine supports only its own models.
- **V44** Start with 2 threads, then measure again beside the other models. The package takes up to 3 by default, and captions come first. More than one thread needs the cross-origin isolation headers already described in `CLAUDE.md`.
- **V45** Load the engine when the switch is turned on. Call `dispose()` when it is turned off, so its memory is returned.
- **V46** If it crashes, restart it once. If it fails again, turn the voice off with a message. Captions and translation continue.
- **V47** Put our own small interface around it (`load`, `speak`, `stop`, `dispose`), so the engine can be replaced.

### Traps

- **Without a `model` option, the package downloads its own English model from Hugging Face.** Always pass our model. The Content Security Policy must block huggingface.co.
- **The package caches files without checking them.** Set `cache: false`. Download, check and save the files with our own code, as `TRANSLATION.md` describes, then hand the package the checked bytes, through `blob:` URLs. That needs `blob:` in the policy's `connect-src`. This worked in our test, and the package saved nothing.
- **Use `stream()`, not `synthWav()`.** The second builds a complete audio file, which is the thing D10 rules out.
- **The engine needs a `config.json`**, and Kyutai describes each model in YAML instead. The one under "Tested engine settings" worked for all three languages. Do not copy Kyutai's own conversion exactly: its `prefix_sinks` setting makes the published package fail to load.
- **The default language differs.** Kyutai's `english` is an alias for a dated model that can change. Pin the exact model version in the list.

## Downloads

- **V50** Use the same model list, checks, retries and failure handling as `TRANSLATION.md` (T30 to T44). Host our own copies.
- **V51** One package per language: model, tokenizer, config and the Vervoz voice file. Model voices are separate small files, downloaded when chosen.
- **V52** Download only the language being spoken. Each language is **about 225 MB**: 219 MB for the model and 4 to 8 MB for the voice. This replaces the 146 MB mentioned earlier. A smaller 8-bit file may be possible and is worth trying in step 1.
- **V53** Order: captions, translation, speaker names, then voice. The voice is always last.
- **V54** "Prepare languages" (P24) offers the voice as an extra, off by default, with its size.
- **V55** Host the version **without voice cloning** ([kyutai/pocket-tts-without-voice-cloning](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning)). The app only needs to speak. It needs no login, and it is the version we tested. Step 2 confirms that our own voice files work with it.

## Licenses

| Part | License | What we must do |
| --- | --- | --- |
| Pocket TTS code | MIT | Keep its copyright and license text if we include any of it |
| Pocket TTS model | CC BY 4.0 | Credit Kyutai, link the license, and say if we changed the files (converting or shrinking counts) |
| `phonon-tts` | MIT or Apache 2.0 | Keep the license text and its `THIRD_PARTY_LICENSES.md` |
| Vervoz voice | The speaker's written permission | See V9 |
| Model voices | Different for each voice | See V14 |

- **V60** Apache 2.0 is still the proposed license for Vervoz's own code. MIT code can be used inside it if its notice is kept. The model and the voices keep their own licenses, so list them separately and never describe everything as "Apache 2.0".
- **V61** Add to the About page: "Voice by Pocket TTS, by Kyutai, CC BY 4.0", with links. Do not imply that Kyutai or Gradium makes or endorses Vervoz.
- **V62** Add to the privacy page: the voice is made on the device, no sound is saved, and the app never copies the voice of anyone at the event.
- **V63** Voiceprints made for speaker names (D29) are never used to create a voice.
- **V64** The lawyer reviews the permission form, the voice licenses and the AI voice label before launch.

## Build order

Do the Bergamot speed test first. If translation is too slow, this step has to wait.

1. **Voice test page.** Load Pocket TTS Spanish with `phonon-tts` and the `alba` voice, which needs no recording. Speak 10 sentences, including numbers written out. Our test already showed that it runs, so the question now is **the owner's own laptop**: time to first sound, speed and memory, alone and then with TinyASR, CAM++ and Bergamot. **Show the owner these numbers and let them listen before going on.** *(Built 2027-01-01: `voice-test.html`; see "Step 1 results". Waiting for the owner.)*
2. **Recorded voice.** The owner records and exports it. Compare it with the model voice in all three languages. *(Prepared 2027-01-01: see "Step 2 status". On 2027-01-01 the owner chose to test without a recorded voice for now: `alba` is used until a recording, its export and the speaker's written permission exist. D35 still stands: the recorded voice becomes the default when it is added.)*
3. **Model list and downloads.** *(Built 2027-01-01; see "Step 3 results". "Download only the language being spoken" is read as the language the voice speaks, which is the translation language (V22); this reading was reported to the owner with step 1.)*
4. **Connect to finished translations**, with the queue and skipping. *(Built 2027-01-01 with a temporary preview switch; see "Step 4 results".)*
5. **Interface and settings.**
6. **Offline test and a trial** with a listener who does not understand the speaker.

## Ready when

- [ ] With the internet off, Spanish speech is heard in English for one hour, without memory growing steadily.
- [ ] Original captions appear as fast with the voice on as with it off, on an ordinary laptop.
- [ ] The recorded voice is selected at first, and a model voice can be chosen instead.
- [ ] An altered model or voice file is refused.
- [ ] The voice stops at once on Stop, Pause and a language change.
- [ ] Numbers, times, dates and prices are spoken correctly in all three languages.
- [ ] When it falls behind, it skips whole sentences and recovers.
- [ ] Browser storage, network traffic and the repository contain no recording and no generated speech.
- [ ] The speaker's written permission exists, and every voice offered has a known license.
- [ ] A listener says they could follow the talk.

## Not included

Recording or copying a voice inside the app, copying the live speaker's voice, a different voice per speaker, sound on the audience's phones, changing the speed, and saving audio.

## What was checked, and what was not

Checked on 1 January 2027:

- [Pocket TTS source](https://github.com/kyutai-labs/pocket-tts) at commit `04646ed0edc57442c3b5bb1d3465c4b8e9e31d17`: MIT license, language models, the 30-second limit, `export-voice`, and the login requirement for copying voices.
- [`phonon-tts` source](https://github.com/gradium-ai/xn-ptts) at commit `06b3876922ee09682e92540ec21bbbce242d0ede`: licenses, no voice copying in the browser, and no check on cached files. Its loader looks for the same data name that Pocket TTS writes in a voice file.

Tested the same day in Chromium, on a 4-core cloud computer, with the Spanish, English and Portuguese models:

| Threads | First sound | Speed against real time |
| --- | --- | --- |
| 1 | 0.2 to 0.3 s | 1.3 times faster |
| 2 | 0.1 to 0.3 s | 2.4 times faster |
| 3 | about 0.1 s | 3 times faster |

- Loading took about 1.3 seconds with the files already on the computer. The browser page reached about 1.2 GB of memory with one language, measured once.
- It worked under a strict Content Security Policy, with no request to any other site.
- TinyASR listened to 15 short clips. It got every sentence without digits right, apart from punctuation. In Spanish and Portuguese, it understood numbers only when they were written as words.

**Not tested. Steps 1 and 2 exist to answer these:**

- The owner's laptop, and four models running together. Memory is the main worry.
- A real recorded voice. Copying one needs a Hugging Face login, so only Kyutai's ready-made voices were tried.
- How it sounds to a person: naturalness, accent, and whether `portuguese` sounds Brazilian (D17 chose Brazilian Portuguese for the app's own text).
- A full hour of use.

If step 1 fails, bring the evidence to the owner before choosing another engine or model.

## Step 1 results

Built 2027-01-01. `npm run fetch-models` downloads the Spanish model, tokenizer and `alba` voice from the revisions below and the four engine builds from the pinned package, checks every SHA-256, and puts them in `public/voice/` (git-ignored). The list the app checks is `src/voice/approved-files.json`; the config is `src/voice/pocket-config.json`, the tested one below. The test page is `voice-test.html` (not linked from the app).

How it loads (`src/voice/engine.ts`): the page downloads each file from our own site and checks its SHA-256 before the package sees it. The model, tokenizer, config and the two engine builds this browser uses reach the package as `blob:` URLs of the checked bytes, and the voice as bytes. `cache: false`, `device: 'cpu'`, `threads: 2`, `quant: 'q8'`, `lang: 'es'` with `rewrites: 'none'` (our own code writes numbers out, V38), and `stream()` only. A Vite plugin points the package's own fallback `.wasm` paths nowhere, in dev and in the build, so `dist/assets` has no unchecked copy. The production policy allows `blob:` in `connect-src` and nothing outside the site. A small wrapper worker (`src/voice/voice.worker.ts`) runs the package's worker unchanged and reports its WebAssembly memory in bytes on a `BroadcastChannel`, because the package keeps its worker private.

Measured on this development machine (8 threads, 16 GB, heavily loaded), headless Firefox 162, production build with the production policy, files from the local server:

| | First sound, typical | First sound, worst | Speed, typical | Speed, worst |
| --- | --- | --- | --- | --- |
| Voice alone | 137–150 ms | 254–329 ms | 3.0× real time | 2.0–2.8× |
| With TinyASR, CAM++ and Bergamot on | 227 ms | 370 ms | 2.5× | 1.8× |

- Reading and checking the files took about 1.2 s (the model 1.0 s); starting the engine, model and voice took 1.3 s. 2 threads, Relaxed SIMD build.
- **Memory:** the voice engine holds 393 MB of WebAssembly memory with the Spanish model and one voice, steady across runs. Bergamot with es→en held 522 MB beside it. Loading briefly needs more: the 219 MB model is in memory about three times at once (the checked bytes, the `blob:` copy and the worker's copy) until the page frees them. Step 3 should read it from storage with less copying.
- **Captions did not slow down.** Recognition time was 56% of the speech's length before the voice and 55% during, with 0 s of sound skipped. CAM++ took 86 ms per voice sample before and 94 ms during (one every 750 ms). Bergamot took 40 ms per sentence before and 39 ms during. No gap in the sound mid-sentence; the longest page freeze was 26 to 38 ms.
- An altered voice file was refused in the browser and the engine never started. Unit tests refuse an altered model, tokenizer, voice and engine build, and an unlisted file.
- Network: only the local server was contacted. Storage: nothing for the voice (the Bergamot files saved by the translation part were the only entry). The console showed only the engine's "loading model with quant=Q8 on cpu".

Not checked: Chrome and Edge (not installed here), the owner's laptop, how it sounds to a person, a full hour, and the engine in Node (it stops with "unreachable" in Node 18, so the engine is tested in the browser only). The four models together use all 8 processor threads of a machine like the owner's (TinyASR up to 4, the voice 2, Bergamot and CAM++ 1 each).

## Step 2 status

Prepared 2027-01-01:

- `.gitignore` ignores `*.wav`, `*.mp3`, `*.m4a` and `*.flac` (V8), and `*.safetensors`, so neither a recording nor a voice file can be committed by accident.
- The English and Portuguese models, tokenizers and `alba` voices are on the approved list and fetched by `npm run fetch-models`, so the voices can be compared in all three languages.
- The voice test page has a language choice, a voice choice (the Vervoz voice first, V11) and a button per sentence and voice to compare them by ear. Until the Vervoz voice is on the approved list, the page says it is missing and offers only `alba` (V12).
- **How the Vervoz voice files get in:** only after the owner confirms the speaker's written permission (V9). Then their SHA-256 and size go into `src/voice/approved-files.json` with no URL, because hosting is not chosen. `npm run fetch-models -- --voice-from <folder>` copies them from a folder on the owner's computer into `public/voice/` (git-ignored), and refuses any file whose fingerprint does not match. The app checks them again before use, like every other file. The recording never enters the project.
- Whether a voice file made with the voice-copying model loads in the model we host (V55) is answered when the first file arrives.

## Step 3 results

Built 2027-01-01, with the translation download code (`DownloadManager`, `readChecked`), made configurable without changing how translation works: its saved store, lock names and package list are now parameters, with translation's as defaults.

- **Packages** (`src/voice/downloads.ts`): `engine` (the two `.wasm` builds this browser loads, 11.0 MB), one per language (model and tokenizer, 219.3 MB), and one per language and voice (6.2 MB for `alba`), downloaded when chosen (V15). The config is our own code. A language and its voice need 225.5 MB, plus the engine once: 236.5 MB for the first language.
- **Only the chosen language** is downloaded (V52). Files are saved in their own cache, `vervoz-voice-v1`, never in translation's, and read back with `readChecked`, which checks each one again before the engine gets it. A file that no longer matches is deleted and offered again.
- Progress, retries after 2, 5 and 15 s, one more download after a mismatch, the free space check, cancel, a lock per package between tabs (`vervoz-voice-…`) and Remove work as in translation. Removing a language removes its voices; the engine can be removed once no language is saved.
- Loading from saved files holds the model about twice for a moment (the checked bytes and the `blob:` copy for the worker), instead of three times in step 1.

Checked on 2027-01-01, headless Firefox 162, production build:

- A fresh browser with Portuguese chosen offered "Download 236.5 MB" and asked the server only for the two engine builds and the Portuguese model, tokenizer and `alba`. Then it spoke. The cache held exactly those five files; nothing else was saved.
- With every voice file removed from the server, Portuguese loaded from the saved files and spoke, with 0 requests for voice files. Spanish, not saved, failed with "The server did not provide…" and a Retry button.
- A saved `alba` file altered inside the browser was refused, deleted, and offered again as "Download 6.2 MB"; the model stayed saved.
- 11 unit tests: only the chosen language and voice are requested, a second language does not fetch the engine again, nothing is requested offline once saved, "offline" is shown when nothing is saved, a file that fails twice is refused and not saved, the free space check, the lock names, and the separate cache.

Not checked: a real internet outage and a full disk in the browser (unit tests only), two tabs at once, Chrome and Edge. The order against the other downloads (V53: the voice last) belongs to the interface, step 5.

## Step 4 results

Built 2027-01-01.

- **Numbers for the voice** (`src/voice/numbers.ts`, V38): cardinals, decimals, money ($, US$, €, £, R$ and the codes USD, EUR, GBP, BRL, with cents and "million"), percentages, degrees, times (3:30, 10:00 p.m., 18h30), dates with a year, English month dates and years, ordinals (3rd; 3.º, 3er, 1.ª; 1º, 3ª), ranges, negative numbers, and codes or phone numbers digit by digit. Spanish says "tres y media", "veintiún kilómetros", "tercer piso"; Portuguese is Brazilian ("dezesseis", "mil duzentos e cinquenta", "duas e quinze"); English years are said as years ("nineteen ninety-five") after words such as "in" or "since". The captions keep their digits.
- **Refused, so the sentence is skipped and marked** ("not read aloud: a number was unclear" beside it): a separator in the other language's style ("1.250" or "2,5" in English; "1,250" or "2.5" in Spanish and Portuguese), a slash date without a year (it could be a fraction), an English slash date whose order is unclear (03/04), impossible times and dates, ordinals over 99, and anything that still has a digit after conversion.
- Known limit: Spanish and Portuguese use the masculine forms ("veintiún personas", "dois pessoas"). The gender may be wrong; the number is not.
- **The queue** (`src/voice/queue.ts`): finished translated sentences of the current language only, in order, one at a time; more than two sentences or 10 s of speech waiting skips the oldest and shows "Behind, skipping" until it catches up; the sentence being spoken is never cut; each sentence is spoken at most once (V35); sentences already on screen when the voice is turned on are not read out; stop empties it at once.
- **In the app** (`src/voice/useLiveVoice.ts`), behind a temporary switch under Translation, off every time the app opens (V20) and usable only while translation is ready (V21): it downloads the voice for the translation language, loads it from the saved files, speaks through the queue, and stops at once on Stop, Clear, a caption language change or a new translation language (V37). A new translation language reloads the voice in that language. Switching off disposes the engine (V45). An engine failure restarts it once, then turns the voice off with a message; captions and translation continue (V46). Speaker names are not read (V36). While the Vervoz voice is not added, it says so and uses `alba` (V12).

Checked on 2027-01-01:

- 72 unit tests of the number rules in the three languages, including the refused cases; 9 of the queue.
- The real app in headless Firefox, production build, synthetic Spanish speech: the voice switch was off at start. With translation to English on, turning the voice on downloaded and loaded it in 8.6 s from the local server. The caption "La entrada cuesta 25 $." was translated "Admission costs $25." and reached the voice as "Admission costs twenty-five dollars."; the screen kept "$25". Caption event to screen: median 1.2 ms with the voice off and 0.88 ms with it on (max 5.4 and 1.7 ms). Stop left it idle. Switching to Portuguese reloaded the voice in Portuguese, which received "…vinte e cinco…". Switching off removed it. Only the local server was contacted; storage held only the translation and voice files.

Not checked: the "behind" skipping and a crash restart in the browser (unit tests only), listening by ear, Chrome and Edge. Bergamot turned "25 $" into "25 dispositivos móveis" in Portuguese: a translation mistake the voice repeats faithfully (V27 warns about this).

### SHA-256 of the engine files

From `phonon-tts` 0.10.2 on npm.

```
dc707e6d8cb749a4361dbc5c793735c4e0d59aa5285bb779744dc0c22e241b48  wasm/phonon_tts_bg.wasm
aa9643e4980e3fa1315966caa3defaee90b02c1e1f2c235c10f44a393f1efd90  wasm/phonon_tts_simd_bg.wasm
cfa305349fa195c2b21edd5d8d50a9de7d4a060d37accda521488affa6295a1d  wasm-threads/phonon_tts_bg.wasm
df51ce0d006e7ef638df12ab78f4f357effc39226f6c428995c4f92849511e91  wasm-threads/phonon_tts_simd_bg.wasm
```

### Tested engine settings

`config.json`, used for all three languages:

```json
{"flow_lm": {"d_model": 1024, "num_heads": 16, "num_layers": 6, "dim_feedforward": 4096, "max_period": 10000.0, "n_bins": 4000, "lut_dim": 1024, "flow_dim": 512, "flow_depth": 6, "ldim": 32, "flow_type": "lsd"}, "mimi": {"channels": 1, "sample_rate": 24000, "frame_rate": 12.5, "dimension": 512, "quantizer_dimension": 32, "quantizer_output_dimension": 512, "n_filters": 64, "n_residual_layers": 1, "ratios": [6, 5, 4], "kernel_size": 7, "last_kernel_size": 3, "residual_kernel_size": 3, "dilation_base": 2, "compress": 2, "transformer_d_model": 512, "transformer_num_heads": 8, "transformer_num_layers": 2, "transformer_layer_scale": 0.01, "transformer_context": 249, "transformer_max_period": 10000.0, "transformer_dim_feedforward": 2048, "downsample_channel_wise": false, "inner_dim": 32}, "lsd_decode_steps": 1, "eos_threshold": -4.0, "model_id": null, "cfg_null_audio_empty": true, "speaker_mimi": null, "conditioners": [], "fuser": null, "voices": [], "prefix_sinks": {}}
```

Loaded with `quant: 'q8'`, `cache: false` and the `model.safetensors` file listed under `weights.q8`.

### SHA-256 of the tested model files

From `kyutai/pocket-tts-without-voice-cloning`, folder `languages/`. Revisions: Spanish and Portuguese models `1e08e6a23401048648a9fdcfde2f89348215c2a7`, English model `a7056f505a4a8ca72d8b5fb1440071d6f1a35739`, voices `0fc18535ef60b43603130f82832a2b6dbbe6b04b`, Spanish and Portuguese tokenizers `4e1e0a3e611c51c0b4ed8174fc10f32a54644303`, English tokenizer `00eac05ed3d16bdc3f6b5d598874019c34a89214`.

```
c4988ff376692f2ab1e85b17350755b08f16e49c0b5f0de8b271efa9abd71de7  spanish/model.safetensors
4c56cbd171c63e8a26ea61f5d48b8a0cd8f3c51f4652c0ab9a19bfcced8c931d  english/model.safetensors
28e20f32515ba8bd0eaec69671f11f8921414fcdc375aa072fa09f46cc1057c5  portuguese/model.safetensors
9ade09bbdc64ab2b59952b90773fa0890b780ece4fd5aef0d36a00c6ad5f0531  spanish/tokenizer.json
f498428e1eafee50492f7be13dc9bfafcfc12e508cd0eb1b01c92ecd5d8c6687  english/tokenizer.json
b33e269f7f042a763080d71ba087d74d2f6759674b238a723c028e436b1a25ab  portuguese/tokenizer.json
3054baa9d54a47667ff333a95f4d3ed9dc7d31ada1fe99cee334d2bb6f1a5029  spanish/embeddings/alba.safetensors
5850f417028fb2bf6de31e5e395e56ee7a21ac0e52ef31aebd4a6a2847d72e9c  english/embeddings/alba.safetensors
494d52b7f3b91ed4ff3dec90b44a7f985194485cf5c46cf903867ae8fdc6d2aa  portuguese/embeddings/alba.safetensors
```
