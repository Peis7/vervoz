// Voice test (VOICE.md build steps 1 and 2). Loads Pocket TTS in Spanish, English or Portuguese with phonon-tts, with
// the "alba" voice and, once approved, the Vervoz voice, from checked files only. It speaks ten fixed sentences, or one
// sentence in each voice to compare them, and shows the time to first sound, the speed against real time and the
// memory used. TinyASR captions, CAM++ speaker names and Bergamot translation can run at the same time, with the
// app's own workers, to see whether they slow down.
//
// Nothing is saved or sent: the voice files are read from our own site and checked each time, the sound is played
// from memory and dropped, and caption text stays on this page only while it is shown. It is never copied into the
// results, saved or logged.
import { useEffect, useRef, useState } from 'react';
import { openMic, type Mic } from '../../audio/capture';
import { applyEvents, emptyCaptions, wordsToText, type CaptionState } from '../../captions/caption-state';
import { APP_LANG_NAMES, APP_LANGS, useI18n, type AppLang, type MessageKey } from '../../i18n';
import type { FromSpeaker, ToSpeaker } from '../../speaker/protocol';
import type { FromWorker, ToWorker } from '../../tinyasr/protocol';
import { createDownloadManager } from '../../translation/browser-downloads';
import { ENGINE_PACKAGE, type DownloadManager, type DownloadStatus } from '../../translation/downloads';
import type { FromTranslation, ToTranslation } from '../../translation/protocol';
import { SPANISH_SENTENCES } from '../../translation/test/sentences';
import { meanBetween, median, type TimedSample } from '../../translation/test/stats';
import { VoiceEngine, type FileTiming, type LoadInfo } from '../engine';
import { VOICE_LANGS, VOICE_MODELS, VOICE_NAMES, type VoiceLang, type VoiceName } from '../manifest';
import { createVoiceDownloadManager, readSavedVoiceFile, voiceChoice, voicePackage, voiceStore } from '../downloads';
import { VoicePlayer } from '../player';
import { VoiceDownloadsPanel } from '../VoiceDownloadsPanel';
import { MEMORY_CHANNEL, type MemoryReport } from '../protocol';
import { VOICE_SENTENCES_BY_LANG } from './sentences';

const MB = 1e6;
const MIB = 1048576;
const THREADS = 2;
const MT_ROUTE = ['es-en'];
/** How often the translation load sends a sentence: a fast talk, about one finished sentence a second. */
const MT_EVERY_MS = 1000;

type Phase = 'idle' | 'download' | 'loading' | 'ready' | 'speaking' | 'error';
type Side = 'off' | 'loading' | 'on';

interface SentenceResult {
  firstSoundMs: number | null;
  totalMs: number;
  audioSeconds: number;
}

interface Run {
  n: number;
  lang: VoiceLang;
  voice: VoiceName;
  asr: boolean;
  speaker: boolean;
  translation: boolean;
  sentences: SentenceResult[];
  gaps: number;
  stopped: boolean;
  maxPauseMs: number;
  asrBefore: number;
  asrDuring: number;
  droppedSec: number;
  camBefore: number;
  camDuring: number;
  mtBefore: number;
  mtDuring: number;
  voiceMiB: number | null;
  mtMiB: number | null;
}

interface Problem {
  key: MessageKey;
  vars?: Record<string, string | number>;
}

const fmt = (ms: number | null | undefined) => (ms === null || ms === undefined || Number.isNaN(ms) ? '–' : String(Math.round(ms)));
const pct = (x: number) => Math.round(x * 100);
const speedOf = (s: SentenceResult) => (s.totalMs > 0 ? s.audioSeconds / (s.totalMs / 1000) : NaN);
const fixed1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–');

export function VoiceTestPage() {
  const { t, lang: appLang, setLang } = useI18n();
  const [phase, setPhase] = useState<Phase>('idle');
  const [files, setFiles] = useState<FileTiming[]>([]);
  const [info, setInfo] = useState<LoadInfo | null>(null);
  const [voiceMiB, setVoiceMiB] = useState<number | null>(null);
  const [pageMemory, setPageMemory] = useState<number | 'measuring' | 'unavailable' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [playSound, setPlaySound] = useState(true);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('es');
  const [loadedLang, setLoadedLang] = useState<VoiceLang | null>(null);
  // The Vervoz voice first (V11), when it is on the approved list; otherwise the page says it is missing (V12).
  const [voice, setVoice] = useState<VoiceName>(VOICE_MODELS.es.voices.vervoz ? 'vervoz' : 'alba');
  const [playing, setPlaying] = useState<string | null>(null);
  const [volume, setVolume] = useState(0.8);
  const [step, setStep] = useState(0);
  const [runs, setRuns] = useState<Run[]>([]);
  const [copied, setCopied] = useState(false);

  const engineRef = useRef<VoiceEngine | null>(null);
  const playerRef = useRef<VoicePlayer | null>(null);
  const stopRef = useRef(false);
  const voiceBytes = useRef<number | null>(null);

  // Captions (TinyASR), speaker names (CAM++) and translation (Bergamot), as in the app.
  const [asr, setAsr] = useState<Side>('off');
  const [asrLoad, setAsrLoad] = useState({ loaded: 0, total: 1 });
  const [rtf, setRtf] = useState<number | null>(null);
  const [dropped, setDropped] = useState(0);
  const [captions, setCaptions] = useState<CaptionState>(emptyCaptions);
  const [speaker, setSpeaker] = useState<Side>('off');
  const [camMs, setCamMs] = useState<number | null>(null);
  const [mt, setMt] = useState<Side>('off');
  const [mtMs, setMtMs] = useState<number | null>(null);
  const [mtMiB, setMtMiB] = useState<number | null>(null);
  const asrRef = useRef<Worker | null>(null);
  const micRef = useRef<Mic | null>(null);
  const speakerRef = useRef<Worker | null>(null);
  const mtRef = useRef<Worker | null>(null);
  const mtTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const mtBusy = useRef(false);
  const mtNext = useRef(0);
  const managerRef = useRef<DownloadManager | null>(null);

  // Voice downloads: saved in their own cache, only the chosen language (VOICE.md step 3).
  const [vdl, setVdl] = useState<DownloadStatus | null>(null);
  const vmanagerRef = useRef<DownloadManager | null>(null);
  if (!vmanagerRef.current) vmanagerRef.current = createVoiceDownloadManager(`${import.meta.env.BASE_URL}voice/`, setVdl);
  const vmanager = vmanagerRef.current;
  useEffect(() => {
    // The browser may have deleted saved files since the last visit.
    void vmanager.refresh();
  }, [vmanager]);
  const rtfSamples = useRef<TimedSample[]>([]);
  const droppedSamples = useRef<TimedSample[]>([]);
  const camSamples = useRef<TimedSample[]>([]);
  const mtSamples = useRef<TimedSample[]>([]);

  useEffect(() => {
    const ch = new BroadcastChannel(MEMORY_CHANNEL);
    ch.onmessage = (ev: MessageEvent<MemoryReport>) => {
      voiceBytes.current = ev.data.bytes;
      setVoiceMiB(ev.data.bytes / MIB);
    };
    return () => {
      ch.close();
      engineRef.current?.dispose();
      playerRef.current?.close();
      micRef.current?.close();
      asrRef.current?.terminate();
      speakerRef.current?.terminate();
      mtRef.current?.terminate();
      if (mtTimer.current) clearInterval(mtTimer.current);
    };
  }, []);

  useEffect(() => {
    if (playerRef.current) playerRef.current.volume = volume;
  }, [volume]);

  // --- The voice ---

  const loadVoice = async () => {
    setProblem(null);
    const lang = voiceLang;
    // Only what is missing for this language and voice is downloaded; with everything saved this needs no network.
    setPhase('download');
    await vmanager.want(voiceChoice(lang, voice));
    const st = vmanager.status();
    if (![ENGINE_PACKAGE, ...voiceChoice(lang, voice)].every((id) => st.packages[id]?.kind === 'saved')) {
      setPhase('idle');
      return;
    }
    setPhase('loading');
    setFiles([]);
    setInfo(null);
    engineRef.current?.dispose();
    engineRef.current = null;
    voiceBytes.current = null;
    setVoiceMiB(null);
    setLoadedLang(null);
    // The chosen voice first, then the other voices of this language that are already saved.
    const voices = [voice, ...VOICE_NAMES.filter((v) => v !== voice && st.packages[voicePackage(lang, v)]?.kind === 'saved')];
    try {
      const engine = await VoiceEngine.load({
        lang,
        voices,
        read: readSavedVoiceFile(voiceStore()),
        threads: THREADS,
        baseUrl: `${import.meta.env.BASE_URL}voice/`,
        onFile: (f) => setFiles((fs) => [...fs, f]),
      });
      engineRef.current = engine;
      setInfo(engine.info);
      setLoadedLang(lang);
      setPhase('ready');
    } catch (err) {
      const kind = (err as { kind?: string }).kind;
      const file = (err as { file?: string }).file ?? '';
      setProblem(
        // Loading handles no caption text, so the engine's own message is safe to show.
        kind ? { key: `error.${kind}` as MessageKey, vars: { file } } : { key: 'vtest.errorEngine', vars: { detail: err instanceof Error ? err.message.slice(0, 300) : 'Error' } },
      );
      setPhase('error');
      // A saved file that failed its check again was deleted: show it as missing.
      void vmanager.refresh();
    }
  };

  const unloadVoice = () => {
    engineRef.current?.dispose();
    engineRef.current = null;
    playerRef.current?.close();
    playerRef.current = null;
    voiceBytes.current = null;
    setVoiceMiB(null);
    setInfo(null);
    setLoadedLang(null);
    setPhase('idle');
  };

  /** Speaks one sentence in one voice, to compare voices by ear. */
  const playOne = async (text: string, v: VoiceName, key: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    setProblem(null);
    setPhase('speaking');
    setPlaying(key);
    stopRef.current = false;
    if (!playerRef.current) playerRef.current = new VoicePlayer(engine.info.sampleRate);
    const player = playerRef.current;
    player.volume = volume;
    await player.resume();
    try {
      player.startSentence();
      await engine.speak(text, (pcm) => player.play(pcm), v);
      await player.drained();
    } catch (err) {
      setProblem({ key: 'vtest.errorSpeak', vars: { detail: errName(err) } });
    }
    setPlaying(null);
    setPhase(engineRef.current ? 'ready' : 'idle');
  };

  const run = async () => {
    const engine = engineRef.current;
    if (!engine || !loadedLang) return;
    const lang = loadedLang;
    const v = voice;
    setProblem(null);
    setCopied(false);
    setPhase('speaking');
    stopRef.current = false;
    if (!playerRef.current) playerRef.current = new VoicePlayer(engine.info.sampleRate);
    const player = playerRef.current;
    player.volume = volume;
    player.gaps = 0;
    await player.resume();
    const flags = { asr: asr === 'on', speaker: speaker === 'on', translation: mt === 'on' };
    const out: SentenceResult[] = [];
    let last = performance.now();
    let maxPause = 0;
    const ticker = setInterval(() => {
      const now = performance.now();
      maxPause = Math.max(maxPause, now - last);
      last = now;
    }, 20);
    const start = performance.now();
    try {
      for (const [i, text] of VOICE_SENTENCES_BY_LANG[lang].entries()) {
        if (stopRef.current) break;
        setStep(i + 1);
        player.startSentence();
        const r = await engine.speak(text, (pcm) => (playSound ? player.play(pcm) : pcm.fill(0)), v);
        if (r.cancelled) break;
        out.push(r);
        // One sentence at a time, as in the app: the next starts when this one has been heard.
        if (playSound) await player.drained();
      }
    } catch (err) {
      setProblem({ key: 'vtest.errorSpeak', vars: { detail: errName(err) } });
    }
    clearInterval(ticker);
    const end = performance.now();
    const before = (s: TimedSample[]) => meanBetween(s, start - 20000, start);
    const during = (s: TimedSample[]) => meanBetween(s, start, end + 2500);
    const mtHeap = mtRef.current ? await translationMemory() : null;
    setRuns((rs) => [
      ...rs,
      {
        n: rs.length + 1,
        lang,
        voice: v,
        ...flags,
        sentences: out,
        gaps: player.gaps,
        stopped: stopRef.current,
        maxPauseMs: maxPause,
        asrBefore: before(rtfSamples.current),
        asrDuring: during(rtfSamples.current),
        droppedSec: droppedSamples.current.filter((d) => d.at >= start && d.at < end + 2500).reduce((n, d) => n + d.value, 0),
        camBefore: before(camSamples.current),
        camDuring: during(camSamples.current),
        mtBefore: median(mtSamples.current.filter((s) => s.at < start && s.at > start - 30000).map((s) => s.value)),
        mtDuring: median(mtSamples.current.filter((s) => s.at >= start && s.at <= end).map((s) => s.value)),
        voiceMiB: voiceBytes.current === null ? null : voiceBytes.current / MIB,
        mtMiB: mtHeap,
      },
    ]);
    setPhase(engineRef.current ? 'ready' : 'idle');
  };

  const stop = () => {
    stopRef.current = true;
    engineRef.current?.stop();
    playerRef.current?.stop();
  };

  const measurePage = async () => {
    const perf = performance as Performance & { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> };
    if (!self.crossOriginIsolated || typeof perf.measureUserAgentSpecificMemory !== 'function') {
      setPageMemory('unavailable');
      return;
    }
    setPageMemory('measuring');
    try {
      const r = await perf.measureUserAgentSpecificMemory();
      setPageMemory(r.bytes / MIB);
    } catch {
      setPageMemory('unavailable');
    }
  };

  // --- Captions (TinyASR) ---

  const sendAsr = (m: ToWorker, transfer: Transferable[] = []) => asrRef.current?.postMessage(m, transfer);

  const startCaptions = async () => {
    setProblem(null);
    if (!asrRef.current) {
      setAsr('loading');
      const w = new Worker(new URL('../../tinyasr/asr.worker.ts', import.meta.url), { type: 'module' });
      asrRef.current = w;
      const ok = await new Promise<boolean>((resolve) => {
        w.onmessage = (ev: MessageEvent<FromWorker>) => {
          const m = ev.data;
          switch (m.type) {
            case 'progress':
              setAsrLoad({ loaded: m.loaded, total: m.total });
              break;
            case 'ready':
              resolve(true);
              break;
            case 'events': {
              // Where the speech is, for the speaker worker: times of committed and open words, as in the app.
              const spans = m.events.flatMap((e) =>
                (e.type === 'commit' ? e.words : e.type === 'partial' ? e.open : []).flatMap((x) =>
                  x.startSample !== undefined && x.endSample !== undefined ? [{ start: x.startSample, end: x.endSample }] : [],
                ),
              );
              if (spans.length) speakerRef.current?.postMessage({ type: 'words', spans } satisfies ToSpeaker);
              setCaptions((c) => applyEvents(c, m.events));
              break;
            }
            case 'speed':
              setRtf(m.rtf);
              rtfSamples.current.push({ at: performance.now(), value: m.rtf });
              if (rtfSamples.current.length > 2000) rtfSamples.current.splice(0, 1000);
              break;
            case 'dropped':
              setDropped((d) => d + m.seconds);
              droppedSamples.current.push({ at: performance.now(), value: m.seconds });
              break;
            case 'error':
              setProblem(
                m.kind === 'engine' || m.kind === 'session'
                  ? { key: `error.${m.kind}` as MessageKey }
                  : { key: `error.${m.kind}` as MessageKey, vars: { file: m.file ?? '' } },
              );
              resolve(false);
              stopCaptions();
              break;
          }
        };
        const threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
        sendAsr({ type: 'init', baseUrl: `${import.meta.env.BASE_URL}tinyasr/`, threads });
      });
      if (!ok) return;
    }
    try {
      const ch = new MessageChannel();
      sendAsr({ type: 'audio-port', port: ch.port2 }, [ch.port2]);
      // The browser's own processing on: this page only needs steady speech for the load, not the app's level gate.
      micRef.current = await openMic({ raw: false, noiseSuppression: false }, 0, { asr: ch.port1 }, () => {});
      sendAsr({ type: 'start', lang: 'es' });
      setAsr('on');
    } catch {
      setProblem({ key: 'error.mic' });
      setAsr('off');
    }
  };

  const stopCaptions = () => {
    stopSpeaker();
    micRef.current?.close();
    micRef.current = null;
    sendAsr({ type: 'stop' });
    setCaptions(emptyCaptions);
    setRtf(null);
    setAsr('off');
  };

  // --- Speaker names (CAM++): the app's worker, fed the same numbered sound and the caption word times. ---

  const startSpeaker = () => {
    const mic = micRef.current;
    if (!mic) return;
    setProblem(null);
    setSpeaker('loading');
    const w = new Worker(new URL('../../speaker/speaker.worker.ts', import.meta.url), { type: 'module' });
    speakerRef.current = w;
    w.onmessage = (ev: MessageEvent<FromSpeaker>) => {
      const m = ev.data;
      if (m.type === 'ready') {
        const ch = new MessageChannel();
        w.postMessage({ type: 'audio-port', port: ch.port2 } satisfies ToSpeaker, [ch.port2]);
        micRef.current?.addSink('speaker', ch.port1);
        setSpeaker('on');
      } else if (m.type === 'speed') {
        setCamMs(m.ms);
        camSamples.current.push({ at: performance.now(), value: m.ms });
        if (camSamples.current.length > 4000) camSamples.current.splice(0, 2000);
      } else if (m.type === 'error') {
        setProblem(m.kind === 'engine' ? { key: 'error.engine' } : { key: `error.${m.kind}` as MessageKey, vars: { file: m.file ?? '' } });
        stopSpeaker();
      }
    };
    w.postMessage({ type: 'init', baseUrl: `${import.meta.env.BASE_URL}speaker/`, firstNumber: 1 } satisfies ToSpeaker);
  };

  const stopSpeaker = () => {
    micRef.current?.removeSink('speaker');
    speakerRef.current?.terminate();
    speakerRef.current = null;
    setCamMs(null);
    setSpeaker('off');
  };

  // --- Translation (Bergamot): es→en loaded from saved files, one fixed sentence a second. ---

  const postMt = (m: ToTranslation) => mtRef.current?.postMessage(m);

  const translationMemory = () =>
    new Promise<number | null>((resolve) => {
      const w = mtRef.current;
      if (!w) return resolve(null);
      const on = (ev: MessageEvent<FromTranslation>) => {
        if (ev.data.type !== 'memory') return;
        w.removeEventListener('message', on);
        setMtMiB(ev.data.heapBytes / MIB);
        resolve(ev.data.heapBytes / MIB);
      };
      w.addEventListener('message', on);
      postMt({ type: 'memory' });
    });

  const startTranslation = async () => {
    setProblem(null);
    setMt('loading');
    managerRef.current ??= createDownloadManager(`${import.meta.env.BASE_URL}translation/`, () => {});
    const manager = managerRef.current;
    await manager.refresh();
    // Only what is missing is downloaded; with es→en saved this needs no network.
    await manager.want(MT_ROUTE);
    const st = manager.status();
    if (!['engine', ...MT_ROUTE].every((id) => st.packages[id]?.kind === 'saved')) {
      setProblem({ key: 'vtest.mtDownloadFailed' });
      setMt('off');
      return;
    }
    const w = new Worker(new URL('../../translation/translation.worker.ts', import.meta.url), { type: 'module' });
    mtRef.current = w;
    const sent = new Map<number, number>();
    w.onmessage = (ev: MessageEvent<FromTranslation>) => {
      const m = ev.data;
      switch (m.type) {
        case 'ready':
          postMt({ type: 'load', route: MT_ROUTE });
          break;
        case 'loaded':
          setMt('on');
          mtTimer.current = setInterval(() => {
            if (mtBusy.current) return;
            mtBusy.current = true;
            const id = mtNext.current++;
            sent.set(id, performance.now());
            postMt({ type: 'translate', id, route: MT_ROUTE, text: SPANISH_SENTENCES[id % SPANISH_SENTENCES.length].text });
          }, MT_EVERY_MS);
          break;
        case 'result':
          mtBusy.current = false;
          // The first translation after loading is slow (CLAUDE.md); it is not counted.
          if (m.id > 0) {
            mtSamples.current.push({ at: performance.now(), value: m.ms });
            if (mtSamples.current.length > 4000) mtSamples.current.splice(0, 2000);
            setMtMs(m.ms);
          }
          break;
        case 'error':
          mtBusy.current = false;
          setProblem({ key: 'vtest.mtFailed', vars: { detail: m.kind } });
          stopTranslation();
          break;
      }
    };
    w.onerror = () => {
      setProblem({ key: 'vtest.mtFailed', vars: { detail: 'worker' } });
      stopTranslation();
    };
    postMt({ type: 'init' });
  };

  const stopTranslation = () => {
    if (mtTimer.current) clearInterval(mtTimer.current);
    mtTimer.current = null;
    mtRef.current?.terminate();
    mtRef.current = null;
    mtBusy.current = false;
    mtNext.current = 0;
    setMtMs(null);
    setMtMiB(null);
    setMt('off');
  };

  // --- Results as text, for the owner to share. Never includes caption text. ---

  const withText = (r: Run) => {
    const parts = [r.asr && t('vtest.withAsr'), r.speaker && t('vtest.withSpeaker'), r.translation && t('vtest.withMt')].filter(Boolean);
    const what = { n: r.n, lang: t(`lang.${r.lang}` as MessageKey), voice: voiceLabel(r.voice) };
    return parts.length ? t('vtest.runWith', { ...what, parts: parts.join(', ') }) : t('vtest.runAlone', what);
  };

  const summary = (r: Run) => {
    const firsts = r.sentences.map((s) => s.firstSoundMs).filter((x): x is number => x !== null);
    const speeds = r.sentences.map(speedOf).filter(Number.isFinite);
    return {
      firstTypical: median(firsts),
      firstSlowest: firsts.length ? Math.max(...firsts) : NaN,
      speedTypical: median(speeds),
      speedSlowest: speeds.length ? Math.min(...speeds) : NaN,
    };
  };

  const sideLines = (r: Run): string[] => {
    const lines: string[] = [];
    if (r.asr) {
      lines.push(
        Number.isNaN(r.asrDuring)
          ? t('ttest.asrNone')
          : [
              !Number.isNaN(r.asrBefore) && t('ttest.asrBefore', { percent: pct(r.asrBefore) }),
              t('vtest.asrDuring', { percent: pct(r.asrDuring) }),
              t('vtest.droppedDuring', { seconds: r.droppedSec.toFixed(1) }),
            ]
              .filter(Boolean)
              .join(' · '),
      );
    }
    if (r.speaker) lines.push(t('vtest.camLine', { before: fmt(r.camBefore), during: fmt(r.camDuring) }));
    if (r.translation) lines.push(t('vtest.mtLine', { before: fmt(r.mtBefore), during: fmt(r.mtDuring) }));
    return lines;
  };

  const resultsText = (): string => {
    const lines = [t('vtest.title'), t('ttest.browser', { ua: navigator.userAgent, cores: navigator.hardwareConcurrency || 0 }), ''];
    if (info) {
      lines.push(t('vtest.engineLine', { threads: info.threads, reason: info.threadsReason, simd: info.relaxedSimd ? t('vtest.relaxed') : t('vtest.plainSimd') }));
      for (const f of info.files) lines.push(`${f.name}: ${(f.bytes / MB).toFixed(1)} MB, ${t('vtest.colCheck')} ${fmt(f.ms)} ms`);
      lines.push(t('vtest.startLine', { ms: fmt(info.startMs) }));
    }
    if (typeof pageMemory === 'number') lines.push(t('ttest.pageMemory', { mb: Math.round(pageMemory) }));
    lines.push('');
    for (const r of runs) {
      const s = summary(r);
      lines.push(withText(r) + (r.stopped ? ` (${t('vtest.stoppedEarly')})` : ''));
      lines.push(`  ${t('vtest.firstLine', { typical: fmt(s.firstTypical), slowest: fmt(s.firstSlowest) })}`);
      lines.push(`  ${t('vtest.speedLine', { typical: fixed1(s.speedTypical), slowest: fixed1(s.speedSlowest) })}`);
      lines.push(`  ${t('vtest.gaps', { n: r.gaps })} · ${t('ttest.pause', { ms: Math.round(r.maxPauseMs) })}`);
      if (r.voiceMiB !== null) lines.push(`  ${t('vtest.voiceMemory', { mb: Math.round(r.voiceMiB) })}`);
      if (r.mtMiB !== null) lines.push(`  ${t('ttest.engineMemory', { mb: Math.round(r.mtMiB) })}`);
      for (const l of sideLines(r)) lines.push(`  ${l}`);
      r.sentences.forEach((x, i) =>
        lines.push(`  ${i + 1}. ${t('vtest.sentenceLine', { first: fmt(x.firstSoundMs), audio: x.audioSeconds.toFixed(1), speed: fixed1(speedOf(x)) })}`),
      );
      lines.push('');
    }
    return lines.join('\n').trim();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(resultsText());
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const voiceLabel = (v: VoiceName) => (v === 'vervoz' ? t('vtest.voiceVervoz') : t('vtest.voiceModel', { name: v }));
  const busy = phase === 'download' || phase === 'loading' || phase === 'speaking';
  const shownLang = loadedLang ?? voiceLang;
  const sentences = VOICE_SENTENCES_BY_LANG[shownLang];
  const loadedVoices = engineRef.current?.voices ?? [];
  const captionText = wordsToText(captions.committed.slice(-24));
  const loadedFileMB = files.reduce((n, f) => n + f.bytes, 0) / MB;

  return (
    <div className="app ttest">
      <header className="bar">
        <h1 className="brand">{t('vtest.title')}</h1>
        <div className="controls">
          <label className="field">
            <span>{t('appLang.label')}</span>
            <select value={appLang} onChange={(e) => setLang(e.target.value as AppLang)}>
              {(Object.keys(APP_LANGS) as AppLang[]).map((l) => (
                <option key={l} value={l}>
                  {APP_LANG_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <main className="ttest-main">
        <p>{t('vtest.intro')}</p>
        <p className="vtest-warning">{t('vtest.headphones')}</p>
        {problem && (
          <p className="problem" role="alert">
            {t(problem.key, problem.vars)}
          </p>
        )}

        <section aria-labelledby="vt-load">
          <h2 id="vt-load">{t('vtest.loadTitle')}</h2>
          <label className="field">
            <span>{t('vtest.language')}</span>
            <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value as VoiceLang)} disabled={busy || engineRef.current !== null}>
              {VOICE_LANGS.map((l) => (
                <option key={l} value={l}>
                  {t(`lang.${l}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('vtest.voice')}</span>
            <select value={voice} onChange={(e) => setVoice(e.target.value as VoiceName)} disabled={busy || engineRef.current !== null}>
              {VOICE_NAMES.map((v) => (
                <option key={v} value={v} disabled={!VOICE_MODELS[voiceLang].voices[v]}>
                  {VOICE_MODELS[voiceLang].voices[v] ? voiceLabel(v) : t('vtest.voiceNotAdded', { voice: voiceLabel(v) })}
                </option>
              ))}
            </select>
          </label>
          {!VOICE_MODELS[voiceLang].voices.vervoz && <p className="vtest-warning">{t('vtest.vervozMissing')}</p>}
          <VoiceDownloadsPanel manager={vmanager} status={vdl} lang={voiceLang} voice={voice} voiceLabel={voiceLabel} disabled={busy || engineRef.current !== null} />
          {engineRef.current ? (
            <button type="button" onClick={unloadVoice} disabled={busy}>
              {t('vtest.unload')}
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => void loadVoice()} disabled={busy}>
              {t('vtest.load', { lang: t(`lang.${voiceLang}` as MessageKey) })}
            </button>
          )}
          <p role="status">
            {phase === 'download' && t('ttest.downloading')}
            {phase === 'loading' && t('vtest.loading', { mb: loadedFileMB.toFixed(1) })}
            {phase !== 'loading' && info && t('vtest.loaded')}
          </p>
          {files.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('vtest.colFile')}</th>
                  <th scope="col">{t('ttest.colSize')}</th>
                  <th scope="col">{t('vtest.colCheck')}</th>
                </tr>
              </thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.name}>
                    <th scope="row">{f.name}</th>
                    <td>{(f.bytes / MB).toFixed(1)} MB</td>
                    <td>{t('ttest.ms', { ms: fmt(f.ms) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {info && (
            <>
              <p>{t('vtest.startLine', { ms: fmt(info.startMs) })}</p>
              <p>
                {t('vtest.engineLine', {
                  threads: info.threads,
                  reason: info.threadsReason,
                  simd: info.relaxedSimd ? t('vtest.relaxed') : t('vtest.plainSimd'),
                })}
              </p>
            </>
          )}
          <h3>{t('ttest.memoryTitle')}</h3>
          <p>{voiceMiB === null ? t('vtest.voiceMemoryNone') : t('vtest.voiceMemory', { mb: Math.round(voiceMiB) })}</p>
          {mtMiB !== null && <p>{t('ttest.engineMemory', { mb: Math.round(mtMiB) })}</p>}
          <p>
            <button type="button" onClick={measurePage} disabled={pageMemory === 'measuring'}>
              {t('ttest.measure')}
            </button>{' '}
            <span role="status">
              {pageMemory === 'measuring' && t('ttest.measuring')}
              {pageMemory === 'unavailable' && t('ttest.pageMemoryNA')}
              {typeof pageMemory === 'number' && t('vtest.pageMemory', { mb: Math.round(pageMemory) })}
            </span>
          </p>
        </section>

        <section aria-labelledby="vt-others">
          <h2 id="vt-others">{t('vtest.othersTitle')}</h2>
          <p>{t('vtest.othersHelp')}</p>
          <div className="vtest-side">
            <h3>{t('vtest.asrTitle')}</h3>
            {asr === 'on' ? (
              <button type="button" className="on" onClick={stopCaptions}>
                {t('ttest.captionsStop')}
              </button>
            ) : (
              <button type="button" onClick={() => void startCaptions()} disabled={asr === 'loading'}>
                {t('ttest.captionsStart')}
              </button>
            )}
            <p role="status">
              {asr === 'loading' &&
                t('ttest.captionsLoading', { loaded: (asrLoad.loaded / MB).toFixed(1), total: (asrLoad.total / MB).toFixed(1) })}
              {asr === 'on' && rtf !== null && t('ttest.captionsSpeed', { percent: pct(rtf) })}
              {asr === 'on' && dropped > 0 && ` · ${t('ttest.captionsDropped', { seconds: dropped.toFixed(1) })}`}
            </p>
            {asr === 'on' && (
              <p className="ttest-captions" lang="es" aria-label={t('ttest.liveCaptions')}>
                {captionText || <span className="placeholder">{t('captions.placeholder')}</span>}
              </p>
            )}
          </div>
          <div className="vtest-side">
            <h3>{t('vtest.speakerTitle')}</h3>
            {speaker === 'on' ? (
              <button type="button" className="on" onClick={stopSpeaker}>
                {t('vtest.speakerStop')}
              </button>
            ) : (
              <button type="button" onClick={startSpeaker} disabled={asr !== 'on' || speaker === 'loading'}>
                {t('vtest.speakerStart')}
              </button>
            )}
            <p role="status">
              {asr !== 'on' && speaker === 'off' && t('vtest.speakerNeedsAsr')}
              {speaker === 'loading' && t('vtest.starting')}
              {speaker === 'on' && (camMs === null ? t('vtest.speakerWaiting') : t('vtest.speakerSpeed', { ms: fmt(camMs) }))}
            </p>
          </div>
          <div className="vtest-side">
            <h3>{t('vtest.mtTitle')}</h3>
            {mt === 'on' ? (
              <button type="button" className="on" onClick={stopTranslation}>
                {t('vtest.mtStop')}
              </button>
            ) : (
              <button type="button" onClick={() => void startTranslation()} disabled={mt === 'loading'}>
                {t('vtest.mtStart')}
              </button>
            )}
            <p role="status">
              {mt === 'loading' && t('vtest.starting')}
              {mt === 'on' && (mtMs === null ? t('vtest.mtWaiting') : t('vtest.mtSpeed', { ms: fmt(mtMs) }))}
            </p>
          </div>
        </section>

        <section aria-labelledby="vt-run">
          <h2 id="vt-run">{t('vtest.runTitle')}</h2>
          <label className="check">
            <input type="checkbox" checked={playSound} onChange={(e) => setPlaySound(e.target.checked)} disabled={busy} />
            <span>{t('vtest.playSound')}</span>
          </label>{' '}
          <label className="field">
            <span>{t('vtest.volume')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-valuetext={`${Math.round(volume * 100)}%`}
            />
          </label>
          <p>
            <button type="button" className="primary" onClick={() => void run()} disabled={phase !== 'ready'}>
              {t('vtest.run')}
            </button>{' '}
            <button type="button" onClick={stop} disabled={phase !== 'speaking'}>
              {t('vtest.stop')}
            </button>
          </p>
          <p role="status">
            {phase === 'speaking' && playing === null && t('vtest.speaking', { n: step, total: sentences.length })}
            {phase === 'speaking' && <span className="translation-badge">{t('vtest.aiVoice')}</span>}
          </p>
          <p>{t('vtest.compareHelp')}</p>
          <ol className="vtest-sentences" lang={shownLang}>
            {sentences.map((s, i) => (
              <li key={i} aria-current={phase === 'speaking' && (playing === null ? step === i + 1 : playing.startsWith(`${i}:`)) ? 'step' : undefined}>
                {s}{' '}
                {loadedVoices.map((v) => (
                  <button
                    key={v}
                    type="button"
                    className="vtest-play"
                    lang={appLang}
                    onClick={() => void playOne(s, v, `${i}:${v}`)}
                    disabled={phase !== 'ready'}
                    aria-label={t('vtest.playOneLabel', { n: i + 1, voice: voiceLabel(v) })}
                  >
                    {t('vtest.playOne', { voice: voiceLabel(v) })}
                  </button>
                ))}
              </li>
            ))}
          </ol>
        </section>

        {runs.length > 0 && (
          <section aria-labelledby="vt-results">
            <h2 id="vt-results">{t('ttest.resultsTitle')}</h2>
            <button type="button" onClick={copy}>
              {t('ttest.copy')}
            </button>{' '}
            <span role="status">{copied && t('ttest.copied')}</span>
            {runs.map((r) => {
              const s = summary(r);
              return (
                <div key={r.n} className="ttest-run">
                  <h3>
                    {withText(r)}
                    {r.stopped && ` (${t('vtest.stoppedEarly')})`}
                  </h3>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{t('vtest.colMeasure')}</th>
                        <th scope="col">{t('ttest.colTypical')}</th>
                        <th scope="col">{t('vtest.colWorst')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row">{t('vtest.colFirstSound')}</th>
                        <td>{t('ttest.ms', { ms: fmt(s.firstTypical) })}</td>
                        <td>{t('ttest.ms', { ms: fmt(s.firstSlowest) })}</td>
                      </tr>
                      <tr>
                        <th scope="row">{t('vtest.colSpeed')}</th>
                        <td>{t('vtest.times', { x: fixed1(s.speedTypical) })}</td>
                        <td>{t('vtest.times', { x: fixed1(s.speedSlowest) })}</td>
                      </tr>
                    </tbody>
                  </table>
                  <p>
                    {t('vtest.gaps', { n: r.gaps })} · {t('ttest.pause', { ms: Math.round(r.maxPauseMs) })}
                  </p>
                  {r.voiceMiB !== null && <p>{t('vtest.voiceMemory', { mb: Math.round(r.voiceMiB) })}</p>}
                  {r.mtMiB !== null && <p>{t('ttest.engineMemory', { mb: Math.round(r.mtMiB) })}</p>}
                  {sideLines(r).map((l, i) => (
                    <p key={i}>{l}</p>
                  ))}
                  <details>
                    <summary>{t('vtest.perSentence')}</summary>
                    <ol>
                      {r.sentences.map((x, i) => (
                        <li key={i}>
                          {t('vtest.sentenceLine', { first: fmt(x.firstSoundMs), audio: x.audioSeconds.toFixed(1), speed: fixed1(speedOf(x)) })}
                        </li>
                      ))}
                    </ol>
                  </details>
                </div>
              );
            })}
          </section>
        )}
      </main>
    </div>
  );
}

/** An error's name only: a message could carry text. */
function errName(err: unknown): string {
  return err instanceof Error ? err.name || 'Error' : 'Error';
}
