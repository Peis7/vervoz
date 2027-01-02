# Vervoz: stage 1 requirements

Vervoz is an open source web app that shows large live captions at in-person events, so deaf people can follow what is said. It runs in the browser on a laptop connected to a projector or TV. Speech becomes text on that laptop, using [TinyASR](https://github.com/dkaraush/tinyasr), and no audio leaves it.

Two people matter: the **audience**, who read the big screen, and the **operator**, who runs the laptop.

## How to read this file

- **Decided**: the project owner has confirmed it.
- **Proposed**: a suggestion the owner has not confirmed. Ask before building on it, then change its status here.

## Decided

| ID | Requirement |
| --- | --- |
| D1 | The product is called Vervoz. |
| D2 | It is a web app, frontend only, built with React. There is no server of our own that handles audio or captions. |
| D3 | It is open source. |
| D4 | It shows captions on a big screen at in-person events. |
| D5 | The caption font can be customized. |
| D6 | It works offline, with the model saved on the device. |
| D7 | It detects the spoken language automatically at the start. If that language's model is not on the device, it downloads it automatically. |
| D8 | Captions appear as fast as the model produces them. There is no fixed delay target, and the app adds no noticeable delay of its own. |
| D9 | Audio never leaves the device. |
| D10 | No audio or video file is ever stored, anywhere. |
| D11 | The model comes from a verified source, and a malicious replacement must not be loaded. |
| D12 | The app has terms of use and a privacy page, in more than one language. They explain that no audio leaves the device. |
| D13 | The app launches in Spanish, English and Portuguese. |
| D14 | TinyASR is credited in the app. |
| D15 | Speaker identification with CAM++ is in stage 1; model fine-tuning is not (changed by the owner 2026-12-31; it used to keep voice identification out of stage 1). See "Speaker names" below and `SPEAKER-PIPELINE.md`. |
| D16 | TypeScript, built with Vite (was P1; confirmed 2026-12-30). |
| D17 | Brazilian Portuguese first, for the app's own text (was P7; confirmed 2026-12-30). |
| D18 | The build order below (confirmed 2026-12-30). |
| D19 | Chrome and Edge first; Firefox and Safari are tested later (was P3; confirmed 2026-12-30). |
| D20 | The app uses the microphone only and never asks for the camera (was P18; confirmed 2026-12-30). |
| D21 | Audio is kept only in a small buffer with a fixed limit, never the whole recording (the audio part of P30; confirmed 2026-12-30). |
| D22 | A sound level meter, showing whether the level gate is open (the meter part of P14; requested by the owner 2026-12-31). |
| D23 | Caption only the closest speaker: microphone with automatic gain control off, browser noise suppression as an on/off setting, and a level gate calibrated from a few seconds of room sound and a few seconds of the speaker, with a sensitivity slider. While closed it sends silence; it keeps about 300 ms before speech and holds about 400 ms after. Requested by the owner 2026-12-31 and built as an addition to step 1, ahead of the build order. These settings are not saved on the device: each room is calibrated again. |

## Proposed: technology and launch

| ID | Proposal | Notes |
| --- | --- | --- |
| ~~P1~~ | Now D16 | |
| P2 | Installable from the browser (PWA) | Opens like a normal program |
| ~~P3~~ | Now D19 | Step 1 was tested only in Firefox 162, the only browser on the build machine; it still needs a Chrome or Edge test |
| P4 | Cloudflare Pages for the site and Cloudflare R2 for the models | Pages allows [25 MiB per file](https://developers.cloudflare.com/pages/platform/limits/), and most models are larger. Public R2 use [needs our own domain](https://developers.cloudflare.com/r2/buckets/public-buckets/) |
| P5 | The domain vervoz.org | Availability not checked, and no trademark search done |
| P6 | Apache 2.0 license | Same as TinyASR |
| ~~P7~~ | Now D17 | |
| P8 | Taglines: "Vervoz: mira lo que se dice" / "Vervoz: see what's being said" / "Vervoz: veja o que está sendo dito" | |

## Proposed: behavior

### Caption screen

- **P10** Two or three steady lines of large text. Lines do not jump when recent words are corrected.
- **P11** Font, size, colors and spacing can be changed, and are remembered on the device.
- **P12** A soft highlight on the newest words, which can be turned off.
- **P13** The screen always shows the detected language and a status: Listening, Paused or No sound.

### Operator controls

- **P14** Choose the microphone, see a sound level meter, and get a warning when the sound is weak. *(The meter is now D22. Choosing the microphone and the weak-sound warning are still proposed.)*
- **P15** Start, pause, language and full screen all work from the keyboard.
- **P16** If the microphone is unplugged, show a clear message and recover when it returns.
- **P17** Keep the laptop screen on during an event.
- ~~**P18**~~ Now D20.

### Language detection and downloads (how D7 works)

- **P20** Show "Detecting language" until the detector is confident. Start from the checkpoints in TinyASR's demo: 1, 2, 5, 10 and 20 seconds of speech.
- **P21** The operator can change or lock the language at any time.
- **P22** During a download, show progress and keep at most the last 30 seconds of sound in memory. Caption it when the model is ready, then discard it.
- **P23** With no internet and no saved model, name the detected language, say its model is missing, and let the operator pick a saved language with one key. Never caption in the wrong language automatically.
- **P24** A "Prepare languages" screen downloads languages before an event, and shows "Ready for offline use" once they are saved and checked.
- **P25** Languages the detector has not been tested on can be chosen by hand.

One session uses one language. Following a speaker who switches languages mid-talk is out of scope.

### Privacy and security (how D9 to D11 work)

- **P30** Caption text is cleared when the event ends.
  *The audio part is now D21 (2026-12-30): a small buffer, not audio kept until reload. Today audio waits for the recognizer in a queue capped at 30 seconds (normally under one second) and is zero-filled once used. This caption-text part is still proposed.*
- **P31** Only the app, the models and the display settings are saved on the device.
- **P32** No analytics or tracking. A Content Security Policy blocks connections to anything except the app's own site and the model storage.
- **P33** Host our own copy of one reviewed TinyASR version, taken from the [official Telegram page](https://huggingface.co/TelegramMessenger/TinyASR) and compared with the code repository.
  *Comparison done 2026-12-30* (GitHub commit `c2e03f2`, Hugging Face revision `0b8ad96`): `en-es-it-pt.tzf.gz` and `silero_vad.onnx.gz` are the same bytes on both. `tinylid.bin.gz` differs only in its gzip header (GitHub stores the name `tinylid_v16.bin` and a timestamp); the unpacked contents are identical. The `.wasm` builds are only on GitHub, so they cannot be compared with Hugging Face.
- **P34** The app carries a SHA-256 fingerprint of every approved file. It checks each download, and each saved model at every start, and refuses a file that does not match.
- **P35** Few outside packages, all at fixed versions. A model update is a reviewed change, never automatic.

### App languages, legal pages and credit (how D12 to D14 work)

- **P40** App text follows the browser's language, with a manual switch. If there is no translation, use English. This is separate from the caption language.
- **P41** All app text sits in translation files, so contributors can add languages.
- **P42** The terms say that captions can contain mistakes and should not be relied on for medical, legal or emergency information.
- **P43** The privacy page says the hosting company can see ordinary connection details, such as the IP address and which language file was downloaded.
- **P44** Legal pages are readable offline. A lawyer reviews every language version before a public launch.
- **P45** *(Partly built 2026-12-31: an About page with TinyASR, Silero VAD, CAM++ and ONNX Runtime Web credits and the Telegram statement; the YODAS v3 credit and license links are not added yet.)* The app shows "Speech recognition by TinyASR", linked to an About page. That page links to TinyASR and its Apache 2.0 license, credits Silero VAD (MIT) and the YODAS v3 training data (CC BY 3.0), and says Vervoz is independent and not made or endorsed by Telegram.

### Accessibility

- **P50** Meets [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/), including contrast and keyboard use.

## Speaker names (how D15 works)

The owner decided these on 2026-12-31. The numbers are starting points for testing, not measured values for real rooms. Details are in `SPEAKER-PIPELINE.md`.

| ID | Requirement |
| --- | --- |
| D24 | Model `campplus_sv_zh_en_16k-common_advanced` (CAM++, 3D-Speaker, Apache 2.0), run with `onnxruntime-web/wasm` on one thread in its own worker. The runtime `.wasm` and the model are served from our own site and checked against their SHA-256 before loading. |
| D25 | One microphone stream and one AudioWorklet. Every sample is numbered, and both workers get the same numbered sound. TinyASR times are converted to that shared clock using the first sample of each session. |
| D26 | Speech is found from TinyASR word times (gaps under 0.5 s). It is cut into 1.5 s windows every 0.75 s; a stretch under 1 s gets no match. The speaker worker keeps at most the last 30 s of sound, and drops the oldest windows when its queue passes 2 s. |
| D27 | A name is given only when the best cosine similarity is at least 0.55 and beats the second best by 0.10; otherwise "Unknown". The speaker changes only after two windows in a row agree. |
| D28 | Captions never wait for a name. If CAM++ fails, fails its check or falls behind, captions continue without names. |
| D29 | Up to about 6 voices per event. Voiceprints stay only in memory, are never saved, sent, exported or logged, and are erased when the event ends. The sound used for enrollment is discarded. |
| D30 | No typed names: "Speaker 1", "Speaker 2" and so on ("Hablante 1", "Falante 1"), following the app language. Numbers are not reused during an event. Voices not enrolled stay "Unknown". |

- **P26** *(now Decided, 2026-12-31)* Enrollment: ask for the speaker's agreement first, then show three short phrases one at a time in the language they will speak (free talking is also allowed), and collect about **8 s** of real speech. If it is short or noisy, ask them to repeat a phrase or keep talking.
  - ES: "Buenos días, me alegra mucho estar aquí." / "Mi hermano Jorge trajo quince cajas de fruta." / "¿Quieres un café caliente antes del viaje?"
  - EN: "Good morning, I'm very happy to be here." / "My brother George brought fifteen boxes of fruit." / "Would you like some hot coffee before the journey?"
  - PT: "Bom dia, estou muito feliz por estar aqui." / "Meu irmão João trouxe quinze caixas de frutas." / "Você quer um café quente antes da viagem?"
- **P27** *(proposed, not built)* The "Only enrolled voices" switch from `SPEAKER-PIPELINE.md`.
- **P28** *(proposed: starting values chosen while building step 3, 2026-12-31; not approved)* Details that `SPEAKER-PIPELINE.md` leaves open:
  - Enrollment asks for another try with fewer than 4 windows, windows matching their average below 0.60 on average (noise or mixed voices), median window level under -45 dBFS (too weak), or a voiceprint 0.75 or more similar to an enrolled voice (maybe the same person).
  - A word takes the closest window within 1.5 s; with no window after 2.5 s it gets no name.
  - For finding speech, a word lasts at least 0.3 s, because TinyASR's word end times come early.
  - With voices added, each turn starts a new caption line, after a pause of 1 s or more or where the name changes. The name's place is reserved at the start of the line.
  - "Queue passes 2 seconds" is measured as waiting work: queued windows times the measured time per window.
  - With one voice enrolled there is no second best, so the margin is measured against 0.
  - When an enrollment ends, captions restart with a fresh TinyASR session, so none of the enrollment's words reach the big screen. Phrases are shown only on the operator panel (owner's choice, 2026-12-31).
  - Turning "Speaker names" off erases all voices; numbering continues until "End event".

Speaker build order (decided 2026-12-31, ahead of step 2 like D23; stop after each):

1. CAM++ in a worker, checked against a Python reference on the same recording: similarity above 0.99. *(Built 2026-12-31: lowest similarity 1.000000 on 135 comparisons; waiting for the owner's laptop test.)*
2. The shared clock, tested with a pause and a language change. *(Built 2026-12-31: also tested with the microphone reopened mid-session, the level gate on, and sound dropped when recognition falls behind. Word times land within 0.3 s of the speech; waiting for the owner's test.)*
3. Enrollment, matching and names on captions. *(Built 2026-12-31, with the Privacy and About pages; tested on synthetic voices only, see `SPEAKER-PIPELINE.md`. Waiting for the owner's test.)*
4. Live test with real speakers and a TV, comparing 8 s and 15 s samples. Save only scores, never sound.

## Translation

The owner decided on 2027-01-01 to add on-device caption translation with Bergamot. Details, proposals and the build order are in `TRANSLATION.md`; its decisions are D31 to D34, and the owner accepted its other proposals as starting defaults.

| ID | Requirement |
| --- | --- |
| D31 | Captions are translated with Bergamot, on the device. Caption text is never sent, saved or logged. |
| D32 | The user can turn translation on and choose from the available languages. |
| D33 | With translation on, show the original and the translation. On a small screen, show only the translation. |
| D34 | Start with Spanish, English and Portuguese only. |

Translation build order (decided 2027-01-01; stop after each): 1. speed test page, 2. model list and downloads, 3. finished sentences to the worker, 4. interface, 5. "Prepare languages" and offline. *(Step 1 built 2027-01-01 and tried by the owner in Firefox 162. Step 2 built 2027-01-01. Step 3 built 2027-01-01 with a temporary preview switch; results in `TRANSLATION.md`.)*

## Spoken translation (voice)

The owner decided on 2027-01-01 to read translated captions aloud on the device, following `VOICE.md`. Its decisions are D35 to D40 (renumbered there from D22 and D23, which clashed with the level gate IDs above), and the owner accepted its other proposals as starting defaults.

| ID | Requirement |
| --- | --- |
| D35 | For now, translations are spoken in a voice made from a recorded voice sample: the owner's recorded voice is the default (was VOICE.md D22). |
| D36 | The model's own voices stay available as an option (was VOICE.md D23). |
| D37 | Pocket TTS, running in the browser with `phonon-tts` pinned at exactly 0.10.2. |
| D38 | Spanish, English and Portuguese only. |
| D39 | One person listens, with headphones, at the laptop running Vervoz. |
| D40 | Generated speech is audio: it is never saved, exported or logged, and the app has no recorder. The owner's recording never goes into the app, the repository or the hosting. `lola` and `rafael` are for local testing only. |

Voice build order (decided 2027-01-01; stop after each): 1. voice test page, 2. recorded voice, 3. model list and downloads, 4. finished translations to the voice, 5. interface, 6. one hour with the internet off. *(Step 1 built 2027-01-01; results in `VOICE.md`. Step 2 prepared 2027-01-01; the owner chose to test with the model voice `alba` for now, without a recording. Step 3 built 2027-01-01. Step 4 built 2027-01-01 with a temporary preview switch.)*

## Not in stage 1

Fine-tuning (decided). Translation is in stage 1 (decided 2027-01-01, D31), and so is its spoken voice (D35). Also proposed as out of scope: event word lists, a separate operator screen, live corrections, captions over slides, captions on phones, saved transcripts, captions for online videos, and mid-talk language switching.

## Build order (decided, D18)

1. **Captions from a microphone:** TinyASR in a React page, in Spanish, English and Portuguese, which share one model file. Test on an ordinary laptop. *(Built 2026-12-30; waiting for the owner's laptop test.)*
2. **Language detection and downloads:** automatic choice, fingerprint checks, saved models, and the no-internet path.
3. **Caption screen and operator controls.**
4. **Offline and installable:** the "Prepare languages" screen and recovery from interruptions.
5. **Legal pages, credits and accessibility.**
6. **Trial event:** a real one-hour event with deaf people in the audience.

## Proposed: stage 1 is ready when

- [ ] It captions a full one-hour event with the internet off, without freezing.
- [ ] A missing language downloads and starts by itself when there is internet.
- [ ] An altered model file is refused.
- [ ] Checking network traffic and browser storage confirms that no audio is sent or saved.
- [ ] A few deaf people who attended say they could follow the event.
