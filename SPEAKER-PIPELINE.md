# Vervoz: speaker identification pipeline

How Vervoz puts a name on each caption, using TinyASR for words and CAM++ for voices. Both run on the laptop.

**Decided by the project owner:** identify speakers, with the model `campplus_sv_zh_en_16k-common_advanced`.
**Also decided:** the app suggests short phrases for enrolling a voice, and each person is called "Speaker" plus the next number.
**On 2026-12-31 the owner approved the numbers here as starting points** (D24 to D30 and P26 in `REQUIREMENTS.md`), and decided that names are never typed. The "Only enrolled voices" switch is still a proposal and is not built. Confirmed facts are listed at the end.

## What it does and does not do

- It compares each stretch of speech with the voices enrolled for this event, and labels the caption with a name or "Unknown".
- It can hide captions from voices that are not enrolled, such as a TV or people in the background.
- It does **not** separate voices. If the speaker and the TV talk at the same moment, TinyASR hears the mix and the words can be wrong. A microphone close to the speaker is still the best fix.

## The flow

```
Microphone (one stream)
   |
AudioWorklet: resample once to 16 kHz mono, number every sample
   |                                   |
   v                                   v
Caption worker (TinyASR)          Speaker worker (CAM++)
words with start/end times        ring buffer, then a voice match per window
   |                                   |
   +---------------+-------------------+
                   v
        Matcher: joins words and voices by time
                   v
        Caption with a name, "Unknown", or no name yet
```

### 1. One audio clock

- Open the microphone once. The worklet sends each chunk to both workers with `firstSample`, a counter that never resets during an event.
- A transferred buffer can go to only one worker, so send the second worker a copy.
- TinyASR times start at 0 for each session, and it counts only the samples it receives. For every session, store `sessionStartSample`, the number of the first sample pushed into it. Event time is `sessionStartSample / 16000 + word.start`.
- If the app has a volume gate that ignores quiet sound, replace that sound with silence. Never drop samples, or the two clocks drift apart.
- Keep the browser's microphone settings (`autoGainControl`, `noiseSuppression`, `echoCancellation`) the same while enrolling and while captioning, because they change how a voice sounds to the model.
- Start a new session after a pause or a language change. If buffered sound is replayed into it, `sessionStartSample` is the first **replayed** sample.

### 2. Words from TinyASR

- Every word in `commit` and `partial` events has `start` and `end` in seconds. Times move in steps of 40 ms.
- Use `commit` words for the final label. `open` words can have a provisional label. `tail` words are the least certain, so do not label them.
- TinyASR runs Silero VAD inside, but its live API does not report the result. Do **not** add a second detector at first: a stretch of words with gaps under 0.5 s already marks where speech is.

### 3. Voice windows from CAM++

- The speaker worker keeps at most the last 30 seconds of sound in memory.
- The main thread sends it speech stretches, built from the word times. The worker cuts them into 1.5 s windows, moving 0.75 s at a time.
- For each window: 80 mel features, subtract the mean of each feature over the window, run the model, and scale the 192 numbers to length 1.
- Compare with each enrolled voice using cosine similarity (a dot product, since both have length 1).
- A stretch shorter than 1 s of speech gets no match.

### 4. Choosing a name

A window gets a name only when both are true:

1. The best score reaches the threshold. Start at **0.55**.
2. The best score beats the second best by a margin. Start at **0.10**.

Otherwise it is "Unknown". These numbers are starting points for testing, not measured values for real rooms.

- To change from one speaker to another, need two windows in a row that agree. This stops names from flickering.
- A word takes the result of the window whose center is closest to the word's middle. A single word that differs from both neighbors takes their name.
- One TinyASR sentence can contain two speakers. Split the caption where the name changes.
- A committed caption's name can be filled in once. After that it does not change, so the audience never sees names swap.

### 5. Showing it without slowing captions

- Captions never wait for a name. The name appears when it is ready, in space that is already reserved, so the text does not jump.
- Speaker work has lower priority. If its queue passes 2 seconds, drop the oldest windows and show no name for them.
- If CAM++ fails to load, fails its integrity check or falls behind, captions continue without names.

### 6. "Only enrolled voices" switch

Off by default. When it is on, captions marked "Unknown" are hidden.

- **The trade-off:** a voice must be heard before it can be judged. With the switch on, captions at the start of each new turn wait about 1.5 seconds. Without that wait, TV words would flash on screen and vanish. This is an exception to the rule that the app adds no noticeable delay, so the owner must accept it.
- While the same enrolled voice keeps talking, captions appear at once.
- If no decision arrives within 2.5 seconds, show the text as "Unknown". Hiding real speech from deaf readers is worse than showing a stray line.
- Show a small "Other voices hidden" sign, so a quiet screen is never mistaken for silence.
- The operator can turn the switch off with one key.

### 7. Enrolling a voice

1. Explain what is about to happen, and get the speaker's agreement.
2. The person gets the next number: "Speaker 1", "Speaker 2" and so on. Names are never typed.
3. The speaker reads three short phrases aloud, shown one at a time, or talks freely, using the event's microphone, seat and language. The app counts seconds of actual speech, not silence, and needs about 8 in total.
4. The app makes windows as above and averages them into one voiceprint. It asks for another try if there is too little speech, the sound is weak or noisy, the windows do not match each other, or if the voice is too close to one already enrolled.
5. The sound is discarded. Only the 192 numbers and the speaker's number stay, in memory.

#### Suggested phrases (proposed wording)

Show one phrase at a time, in large text, in the language the person will speak at the event. The goal is a natural voice and a mix of sounds, including a question. The app does not need the exact words, so mistakes while reading do not matter.

| | Spanish | English | Portuguese |
| --- | --- | --- | --- |
| 1 | Buenos días, me alegra mucho estar aquí. | Good morning, I'm very happy to be here. | Bom dia, estou muito feliz por estar aqui. |
| 2 | Mi hermano Jorge trajo quince cajas de fruta. | My brother George brought fifteen boxes of fruit. | Meu irmão João trouxe quinze caixas de frutas. |
| 3 | ¿Quieres un café caliente antes del viaje? | Would you like some hot coffee before the journey? | Você quer um café quente antes da viagem? |

- **Free speech:** "Introduce yourself and say what you will talk about." Use this for any other language, or for someone who prefers not to read.

If there is less than 8 seconds of speech after the third phrase, ask the person to repeat a phrase or keep talking. When tuning with real people, compare the phrases with free speech, because reading aloud can sound different from talking.

#### Names (decided)

- The number counts people in the order they enroll.
- The word follows the app's language: "Hablante 1", "Speaker 1", "Falante 1". Keep it in the translation files, and store the number, not the finished text.
- A number is not used again during the event, even if that person is removed.
- A voice that is not enrolled stays "Unknown" and never gets a number.

Up to about 6 voices per event. Closing or reloading the page erases them, so speakers must enroll again.

### 8. Privacy

- A voiceprint can count as biometric data under privacy laws. Get agreement before enrolling, and have the lawyer review this part.
- Voiceprints are never saved, sent, exported or logged. They are erased at the end of the event, and an operator can delete one at any time.
- Do not compute or keep voiceprints for people who are not enrolled beyond the single comparison.

## Running CAM++ in the browser

Use `onnxruntime-web` (MIT), imported from `onnxruntime-web/wasm`, in its own Web Worker with one thread.

- **Why not sherpa-onnx:** its WebAssembly build brings a second full speech toolkit. We need only one model and about 100 lines for the features.
- Serve the runtime's `.wasm` file from our own site, never from a CDN. It is about 15 MB before compression.
- The model is 28.3 MB (27 MiB), over Cloudflare Pages' 25 MiB limit per file. Host it with the TinyASR models.
- Download it only when speaker names are turned on, and include it in "Prepare languages" for offline use.
- Compute features the way the model expects: Kaldi-style, 80 mel bins, 25 ms frames every 10 ms, no dither. **Test this first.** Compare the browser's result with a Python reference (`kaldi-native-fbank` and `onnxruntime`) on the same recording. The cosine similarity should be above 0.99. A small difference here ruins accuracy without any error message.

## Build and test order

If the app already shows captions, keep its caption path as it is. First check how it captures and numbers sound, then add the speaker worker beside it.

1. Features and model in a worker, checked against the Python reference.
2. The shared clock, with a test that covers a pause, a language change and a replay.
3. Enrollment, matching and names on captions.
4. The "Only enrolled voices" switch.
5. Tuning with real people: 3 or 4 Spanish speakers and at least 2 Portuguese speakers, plus a TV, in a real room. Compare enrolling with 8 and with 15 seconds of speech, because the effect of the shorter sample on accuracy is untested. If 8 is clearly worse, ask the owner about adding a phrase. Record only scores and correct or wrong counts, never sound.

Before calling it ready, agree on targets with the owner for: enrolled speech labeled correctly, enrolled speech given the **wrong** name (the worst mistake), and TV speech shown as an enrolled person.

## Confirmed facts

**The model file**

- Name: `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`, 28,281,165 bytes
- SHA-256: `53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b`
- The copies on [sherpa-onnx's GitHub release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models) and [Hugging Face](https://huggingface.co/csukuangfj/speaker-embedding-models) have this same hash. They come from the sherpa-onnx side, so this shows the file was not altered between them. It does not prove the conversion matches the original.
- The original is on [ModelScope](https://www.modelscope.cn/models/iic/speech_campplus_sv_zh_en_16k-common_advanced), from the 3D-Speaker project, under Apache 2.0. **Before launch**, convert the original ourselves or compare its output with this file.
- Input `x`: `[N, T, 80]` floats, from 16 kHz audio. Output `embedding`: `[N, 192]`. The output is not scaled to length 1. The file's own data says `feature_normalize_type: global-mean` and samples in the range -1 to 1.

**Accuracy**

- The model card reports a 1.16% equal error rate on VoxCeleb-O and 5.98% on CN-Celeb. Those tests compare whole recordings, not 1.5 s windows.
- The model was trained on Chinese and English. No published Spanish or Portuguese results were found.
- The card's example uses a threshold of 0.33. In a very small check with clean recordings of 3 Chinese speakers, all 7 windows of 1.5 s matched the right person. Scores were 0.70 or higher for the same person and at most 0.50 for different people, so 0.33 would have accepted wrong voices. That is why the starting threshold is 0.55.

**Speed**

- One 1.5 s window took about 76 ms with `onnxruntime-web` 1.31.1 on one thread, measured in Node on a server, not in a browser. At one window every 0.75 s, that is about 10% of one processor core. Measure it again on an ordinary laptop while TinyASR is running.
- 2026-12-31, on the build machine (Intel i7-1165G7, Firefox 162, production build, TinyASR on 4 threads at the same time): 86 to 94 ms per window, including the features (about 3 ms), so 12 to 13% of one core. TinyASR used 50 to 65% of real time with and without it. Still to measure on an ordinary laptop, in Chrome or Edge.

**Enrollment and matching** (2026-12-31, synthetic espeak voices only)

- Node, real CAM++ (`tests/speaker-names.test.ts`): two voices enrolled with the three Spanish phrases (window consistency 0.86 and 0.86). In a five-turn conversation, all 18 windows of the enrolled voices got the right name (scores 0.77 to 0.86), and none got the wrong one. Enrolling the first voice again was refused as too close.
- Firefox, production build, through the real interface: same result. All 11 windows of a three-turn conversation were named right (0.78 to 0.89, against 0.32 to 0.43 for the other voice). The big screen showed only "Adding a voice" during enrollment.
- **Not shown yet:** a voice that is not enrolled being called Unknown. espeak's voices all come from one synthesizer, and an English espeak voice scored 0.59 to 0.81 against an enrolled Spanish one, so it was named. Real people may differ much more (the earlier check found at most 0.50 between different people), but this is the TV risk, and step 4 must measure it.
- TinyASR's word `end` is often only 40 ms after `start`. Measured from it, ordinary gaps between words looked like pauses and cut speech into pieces too short to match. Each word now counts as at least 0.3 s for finding speech.
- Matching took 80 to 89 ms per window in the browser, about 12% of one core.

**The shared clock** (2026-12-31, `tests/shared-clock.test.ts`, real TinyASR in Node, synthetic speech)

- The worklet numbers samples from 0 at the first microphone of the event. A reopened microphone (after a pause, or a change of noise suppression) starts 30 s past the last number the page saw, because the page learns the count slightly late. The gap is not sound; both workers skip it.
- Inside the caption worker, the numbers travel with the sound through the level gate and the 30 s queue, so dropped sound also drops its numbers. Each session's clock starts at the first sample pushed into it. Vervoz never replays sound into a session.
- Across a pause, a microphone reopened mid-session, a language change, the level gate and dropped sound, each phrase's first word started within 0.06 s of the speech, and its last word ended within 0.23 s. With the dropped-sound accounting turned off, the test fails.
- In Firefox, the speaker worker's buffer had sound (about -21 dB) at the times of the committed words, after a reopen, a language change and a pause.

**Browser features against the Python reference** (2026-12-31, `tests/campplus-reference.test.ts`)

- 135 comparisons on synthetic voices in Spanish, English and Portuguese, clean, noisy and quiet, whole recordings and 1.5 s windows: the lowest cosine similarity was 1.000000 (target: above 0.99). The largest difference in any feature was 0.0008.
- The test catches real mistakes: leaving out the mean subtraction gives 0.88, and using the int16 sample scale gives 0.83.
- Synthetic voices only. The reference uses `kaldi-native-fbank` with the 3D-Speaker settings, not sherpa-onnx's own feature code.

**TinyASR** (commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`)

- `include/tinyasr.h` documents the word times. `src/session.rs` shows the 40 ms steps, and that times count from the samples pushed into that session.
