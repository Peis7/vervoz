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
| D15 | Voice identification and model fine-tuning are not in stage 1. |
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
- **P45** The app shows "Speech recognition by TinyASR", linked to an About page. That page links to TinyASR and its Apache 2.0 license, credits Silero VAD (MIT) and the YODAS v3 training data (CC BY 3.0), and says Vervoz is independent and not made or endorsed by Telegram.

### Accessibility

- **P50** Meets [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/), including contrast and keyboard use.

## Not in stage 1

Voice identification and fine-tuning (decided). Also proposed as out of scope: translation, event word lists, a separate operator screen, live corrections, captions over slides, captions on phones, saved transcripts, captions for online videos, and mid-talk language switching.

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
