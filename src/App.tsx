import { useCallback, useEffect, useRef, useState } from 'react';
import { nextStartSample, openMic, type Mic } from './audio/capture';
import { GatePanel } from './gate/GatePanel';
import { InfoPage, type InfoKind } from './pages/InfoPage';
import { SpeakerPanel, type MicSettings } from './speaker/SpeakerPanel';
import type { WindowDecision } from './speaker/speaker-core';
import { labelCommitted, provisional, type Decision, type WordLabel } from './speaker/word-labels';
import { toTurns, type Turn, type TurnWord } from './captions/turns';
import { applyEvents, emptyCaptions, wordsToText, type CaptionState } from './captions/caption-state';
import { APP_LANG_NAMES, APP_LANGS, useI18n, type AppLang, type MessageKey } from './i18n';
import { CAPTION_LANGS, type CaptionLang, type FromWorker, type ToWorker } from './tinyasr/protocol';
import { TranslationControl, TranslationLine } from './translation/TranslationPreview';
import { useLiveTranslation, type LiveTranslation } from './translation/useLiveTranslation';
import { sentenceKey, useLiveVoice } from './voice/useLiveVoice';
import { VoicePreviewControl } from './voice/VoicePreview';

type Phase = 'loading' | 'ready' | 'starting' | 'listening' | 'error';

interface Problem {
  key: MessageKey;
  file?: string;
  /** The engine itself failed: retrying means reloading the page. */
  fatal: boolean;
}

/** The worklet reports a peak level per 40 ms chunk. */
const CHUNKS_PER_SECOND = 25;
/** Below this peak (about -60 dBFS) a chunk counts as no sound at all. */
const SILENT_PEAK = 0.001;
/** A raw microphone that is silent for its first seconds is reopened with the browser's echo cancellation. */
const START_CHECK_SECONDS = 2;
/** Continuous silence before warning that no sound arrives. */
const NO_SOUND_SECONDS = 10;

let workerSingleton: Worker | null = null;
function getWorker(): Worker {
  if (!workerSingleton) {
    workerSingleton = new Worker(new URL('./tinyasr/asr.worker.ts', import.meta.url), { type: 'module' });
    const threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    send(workerSingleton, { type: 'init', baseUrl: `${import.meta.env.BASE_URL}tinyasr/`, threads });
  }
  return workerSingleton;
}
function send(w: Worker, m: ToWorker, transfer: Transferable[] = []) {
  w.postMessage(m, transfer);
}

export default function App() {
  const { t, lang: appLang, setLang: setAppLang } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [load, setLoad] = useState<{ stage: 'engine' | 'model'; loaded: number; total: number }>({
    stage: 'engine',
    loaded: 0,
    total: 1,
  });
  const [problem, setProblem] = useState<Problem | null>(null);
  const [captionLang, setCaptionLang] = useState<CaptionLang>('es');
  const [captions, setCaptions] = useState<CaptionState>(emptyCaptions);
  const [announcement, setAnnouncement] = useState('');
  const [threads, setThreads] = useState(0);
  const [rtf, setRtf] = useState<number | null>(null);
  const [noSound, setNoSound] = useState(false);
  const [droppedSec, setDroppedSec] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [noiseSuppression, setNoiseSuppression] = useState(false);
  const nsRef = useRef(false);
  nsRef.current = noiseSuppression;
  /** Whether the open microphone is the raw one (no echo cancellation). */
  const rawRef = useRef(true);

  const micRef = useRef<Mic | null>(null);
  /** The next sample number the last microphone would have given (the shared clock never goes back). */
  const clockRef = useRef<number | null>(null);
  const speakerRef = useRef<Worker | null>(null);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [voices, setVoices] = useState<number[]>([]);
  /** While a voice is added, its words are kept off the big screen (they still mark the speech for the voice). */
  const [enrolling, setEnrolling] = useState(false);
  const enrollingRef = useRef(false);
  /** After an enrollment, events are ignored until the fresh session has started. */
  const dropEventsRef = useRef(false);
  /** Window decisions from the speaker worker, by centre: numbers only. */
  const decisionsRef = useRef<Decision[]>([]);
  const [micRaw, setMicRaw] = useState(true);
  const [page, setPage] = useState<InfoKind | null>(null);
  const [nameAnnouncement, setNameAnnouncement] = useState('');
  const lastNamedRef = useRef<WordLabel>(undefined);
  const captionLangRef = useRef<CaptionLang>('es');
  const phaseRef = useRef<Phase>('loading');
  phaseRef.current = phase;
  // Translation gets caption events after the captions are updated, and never holds them up.
  const translation = useLiveTranslation(captionLang);
  const translationRef = useRef<LiveTranslation>(translation);
  translationRef.current = translation;
  // The spoken translation reads finished translations after they are on screen; it never holds anything up.
  const voice = useLiveVoice(translation);

  // Worker messages
  useEffect(() => {
    const w = getWorker();
    const onMessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      switch (m.type) {
        case 'progress':
          setLoad({ stage: m.stage, loaded: m.loaded, total: m.total });
          break;
        case 'ready':
          setThreads(m.threads);
          setPhase('ready');
          break;
        case 'started':
          dropEventsRef.current = false;
          setPhase('listening');
          break;
        case 'events': {
          if (dropEventsRef.current) break;
          // Where the speech is, for the speaker worker: times of committed and open words (not the uncertain tail).
          const sw = speakerRef.current;
          if (sw) {
            const spans = m.events.flatMap((e) =>
              (e.type === 'commit' ? e.words : e.type === 'partial' ? e.open : []).flatMap((w) =>
                w.startSample !== undefined && w.endSample !== undefined ? [{ start: w.startSample, end: w.endSample }] : [],
              ),
            );
            if (spans.length) sw.postMessage({ type: 'words', spans });
          }
          if (enrollingRef.current) break;
          setCaptions((c) => {
            const next = relabel(applyEvents(c, m.events));
            if (next.announce) setAnnouncement(next.announce);
            return next;
          });
          translationRef.current.feed(m.events);
          break;
        }
        case 'speed':
          setRtf(m.rtf);
          break;
        case 'dropped':
          setDroppedSec((s) => s + m.seconds);
          break;
        case 'stopped':
          translationRef.current.flush();
          break;
        case 'error': {
          const fatal = phaseRef.current === 'loading';
          setProblem({ key: `error.${m.kind}` as MessageKey, file: m.file, fatal });
          console.error('vervoz worker:', m.detail);
          stopMic();
          setPhase(fatal ? 'error' : 'ready');
          break;
        }
      }
    };
    w.addEventListener('message', onMessage);
    return () => w.removeEventListener('message', onMessage);
  }, []);

  /** Fills in speaker names on committed words, once each; announces a change of speaker to screen readers. */
  const relabel = (c: CaptionState): CaptionState => {
    if (!speakerRef.current || decisionsRef.current.length === 0) return c;
    const now = micRef.current?.nextSample ?? Infinity;
    const out = labelCommitted(c.committed, decisionsRef.current, now);
    if (!out) return c;
    const newest = [...out].reverse().find((w) => w.speaker !== undefined && w.speaker !== null);
    if (newest && newest.speaker !== lastNamedRef.current) {
      lastNamedRef.current = newest.speaker;
      setNameAnnouncement(labelText(newest.speaker));
    }
    return { ...c, committed: out };
  };

  const labelText = (l: WordLabel): string =>
    l === undefined || l === null ? '' : l === 'unknown' ? t('speaker.unknown') : t('speaker.name', { n: l });

  const onDecisions = useCallback((ds: WindowDecision[]) => {
    const list = decisionsRef.current;
    for (const d of ds) {
      const center = (d.start + d.end) / 2;
      let i = list.length;
      while (i > 0 && list[i - 1].center > center) i--;
      list.splice(i, 0, { center, label: d.label });
    }
    // Two minutes of decisions are plenty for the words on screen.
    const newest = list.length ? list[list.length - 1].center : 0;
    while (list.length && list[0].center < newest - 120 * 16000) list.shift();
    setCaptions((c) => relabel(c));
  }, []);

  const onEnrolling = useCallback((on: boolean) => {
    if (enrollingRef.current === on) return;
    enrollingRef.current = on;
    setEnrolling(on);
    if (!on && phaseRef.current === 'listening') {
      // Start a fresh session, so the last words of the enrollment never reach the big screen.
      dropEventsRef.current = true;
      send(getWorker(), { type: 'start', lang: captionLangRef.current });
    }
  }, []);

  const onSpeakerVoices = useCallback((numbers: number[]) => setVoices(numbers), []);

  // A word that gets no window decision in time settles with no name; check for that even when nothing arrives.
  const namesActive = phase === 'listening' && speakerOn && voices.length > 0;
  useEffect(() => {
    if (!namesActive) return;
    const id = setInterval(() => setCaptions((c) => relabel(c)), 500);
    return () => clearInterval(id);
  }, [namesActive]);

  const stopMic = () => {
    const mic = micRef.current;
    if (mic) clockRef.current = mic.nextSample;
    mic?.close();
    micRef.current = null;
  };

  /** Sends a copy of the microphone's numbered sound to the speaker worker. */
  const attachSpeaker = (mic: Mic) => {
    const w = speakerRef.current;
    if (!w) return;
    const ch = new MessageChannel();
    w.postMessage({ type: 'audio-port', port: ch.port2 }, [ch.port2]);
    mic.addSink('speaker', ch.port1);
  };

  const onSpeakerWorker = useCallback((w: Worker | null) => {
    speakerRef.current = w;
    setSpeakerOn(w !== null);
    if (!w) decisionsRef.current = [];
    const mic = micRef.current;
    if (!mic) return;
    if (w) attachSpeaker(mic);
    else mic.removeSink('speaker');
  }, []);

  const connectMic = useCallback(async (raw: boolean): Promise<Mic> => {
    const w = getWorker();
    const channel = new MessageChannel();
    send(w, { type: 'audio-port', port: channel.port2 }, [channel.port2]);
    let opened: Mic | null = null;
    let chunks = 0;
    let loudest = 0;
    let silentChunks = 0;
    let warned = false;
    rawRef.current = raw;
    setMicRaw(raw);
    // The first microphone of the event counts from 0; a reopened one continues past the last number.
    const startSample = clockRef.current === null ? 0 : nextStartSample(clockRef.current);
    const mic = await openMic({ raw, noiseSuppression: nsRef.current }, startSample, { asr: channel.port1 }, (peak) => {
      chunks++;
      loudest = Math.max(loudest, peak);
      // Exact (near) zeros from the very start of a raw microphone: some setups only deliver sound with the browser's
      // own processing, so reopen it that way. Only at the start: later silence is just a pause.
      if (raw && chunks === START_CHECK_SECONDS * CHUNKS_PER_SECOND && loudest < SILENT_PEAK) {
        if (opened && micRef.current === opened) {
          stopMic();
          connectMic(false)
            .then((m) => {
              if (phaseRef.current !== 'listening' && phaseRef.current !== 'starting') {
                m.close();
                micRef.current = null;
              }
            })
            .catch(() => setProblem({ key: 'error.mic', fatal: false }));
        }
        return;
      }
      if (peak >= SILENT_PEAK) {
        silentChunks = 0;
        if (warned) {
          warned = false;
          setNoSound(false);
        }
      } else if (++silentChunks === NO_SOUND_SECONDS * CHUNKS_PER_SECOND) {
        warned = true;
        setNoSound(true);
      }
    });
    opened = mic;
    clockRef.current = startSample;
    attachSpeaker(mic);
    mic.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (micRef.current === mic) {
        setProblem({ key: 'error.mic', fatal: false });
        stop();
      }
    });
    micRef.current = mic;
    return mic;
  }, []);

  const start = async () => {
    setProblem(null);
    setStopped(false);
    setNoSound(false);
    setDroppedSec(0);
    setPhase('starting');
    try {
      await connectMic(true);
      send(getWorker(), { type: 'start', lang: captionLang });
    } catch (err) {
      stopMic();
      const name = (err as DOMException)?.name;
      const key: MessageKey =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'error.micDenied'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'error.micMissing'
            : 'error.mic';
      setProblem({ key, fatal: false });
      setPhase('ready');
    }
  };

  const stop = () => {
    voice.stop();
    stopMic();
    send(getWorker(), { type: 'stop' });
    setNoSound(false);
    setStopped(true);
    setPhase('ready');
  };

  const changeNoiseSuppression = async (on: boolean) => {
    setNoiseSuppression(on);
    nsRef.current = on;
    if (phaseRef.current !== 'listening' || !micRef.current) return;
    // The browser applies it when the microphone opens: reopen it, keeping the session running.
    stopMic();
    try {
      await connectMic(rawRef.current);
    } catch {
      setProblem({ key: 'error.mic', fatal: false });
      stop();
    }
  };

  const changeCaptionLang = (l: CaptionLang) => {
    voice.stop();
    setCaptionLang(l);
    captionLangRef.current = l;
    // One session takes one language: a change starts a new session on the same microphone.
    if (phase === 'listening') send(getWorker(), { type: 'start', lang: l });
  };

  const clear = () => {
    setCaptions(emptyCaptions);
    setAnnouncement('');
    translation.clear();
    voice.stop();
  };

  // Settled speaker names can end a sentence waiting for translation.
  const relabelTranslation = translation.relabel;
  useEffect(() => {
    relabelTranslation(captions.committed);
  }, [captions.committed, relabelTranslation]);

  const listening = phase === 'listening';
  const busy = phase === 'loading' || phase === 'starting' || phase === 'error';

  let status: string;
  if (phase === 'loading') {
    status =
      load.stage === 'model'
        ? t('status.loadingModel', { loaded: (load.loaded / 1e6).toFixed(1), total: (load.total / 1e6).toFixed(1) })
        : t('status.loadingEngine');
  } else if (phase === 'starting') status = t('status.starting');
  else if (phase === 'listening') status = `${t('status.listening')} · ${t(`lang.${captionLang}`)}`;
  else if (phase === 'ready') status = stopped ? t('status.stopped') : t('status.ready');
  else status = '';

  const committedText = wordsToText(captions.committed);
  const openText = wordsToText(captions.open, !committedText);
  const tailText = wordsToText(captions.tail, !committedText && !openText);
  const empty = !committedText && !openText && !tailText;
  const micSettings: MicSettings = { raw: micRaw, noiseSuppression };

  // With voices added, captions are shown as turns, each with a place for the speaker's name reserved from the start.
  const namesOn = speakerOn && voices.length > 0;
  const turns: Turn[] = namesOn
    ? toTurns([
        ...captions.committed.map((w): TurnWord => ({ word: w, part: 'committed', label: w.speaker })),
        ...captions.open.map((w): TurnWord => ({ word: w, part: 'open', label: provisional(w, decisionsRef.current) })),
        ...captions.tail.map((w): TurnWord => ({ word: w, part: 'tail', label: undefined })),
      ]).slice(-12)
    : [];

  const turnText = (turn: Turn) => {
    const parts: { part: TurnWord['part']; text: string }[] = [];
    turn.words.forEach((tw, i) => {
      const last = parts[parts.length - 1];
      const text = (i === 0 || tw.word.join ? '' : ' ') + tw.word.text;
      if (last && last.part === tw.part) last.text += text;
      else parts.push({ part: tw.part, text });
    });
    return parts.map((p, i) => (p.part === 'tail' ? <span key={i} className="tail">{p.text}</span> : <span key={i}>{p.text}</span>));
  };

  return (
    <div className="app">
      <header className="bar">
        <h1 className="brand">{t('app.name')}</h1>
        <div className="controls">
          <label className="field">
            <span>{t('captionLang.label')}</span>
            <select
              value={captionLang}
              onChange={(e) => changeCaptionLang(e.target.value as CaptionLang)}
              disabled={busy}
            >
              {CAPTION_LANGS.map((l) => (
                <option key={l} value={l}>
                  {t(`lang.${l}`)}
                </option>
              ))}
            </select>
          </label>
          {listening ? (
            <button type="button" className="primary on" onClick={stop}>
              {t('action.stop')}
            </button>
          ) : (
            <button type="button" className="primary" onClick={start} disabled={busy}>
              {t('action.start')}
            </button>
          )}
          <button type="button" onClick={clear} disabled={empty}>
            {t('action.clear')}
          </button>
          <label className="field">
            <span>{t('appLang.label')}</span>
            <select value={appLang} onChange={(e) => setAppLang(e.target.value as AppLang)}>
              {(Object.keys(APP_LANGS) as AppLang[]).map((l) => (
                <option key={l} value={l} lang={l}>
                  {APP_LANG_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <div className="operator">
        <label className="check">
          <input
            type="checkbox"
            checked={noiseSuppression}
            disabled={busy}
            onChange={(e) => void changeNoiseSuppression(e.target.checked)}
          />
          {t('mic.noiseSuppression')}
        </label>
        <GatePanel worker={getWorker()} listening={listening} />
        <SpeakerPanel
          listening={listening}
          captionLang={captionLang}
          mic={micSettings}
          onWorker={onSpeakerWorker}
          onDecisions={onDecisions}
          onEnrolling={onEnrolling}
          onVoices={onSpeakerVoices}
        />
        <TranslationControl tr={translation} spoken={captionLang} />
        <VoicePreviewControl voice={voice} />
      </div>

      <div className="status-row">
        <p className="status" role="status">
          {listening && <span className="live-dot" aria-hidden="true" />}
          {status}
          {phase === 'loading' && load.stage === 'model' && (
            <progress value={load.loaded} max={load.total} aria-hidden="true" />
          )}
        </p>
        {problem && (
          <p className="problem" role="alert">
            {t(problem.key, { file: problem.file ?? '' })}
            {problem.fatal && (
              <button type="button" onClick={() => location.reload()}>
                {t('action.retry')}
              </button>
            )}
          </p>
        )}
        {noSound && <p className="warning" role="alert">{t('status.noSound')}</p>}
        {droppedSec > 0 && (
          <p className="warning">{t('status.dropped', { seconds: droppedSec.toFixed(1) })}</p>
        )}
      </div>

      <main className="captions" aria-label={t('captions.label')}>
        <div className="caption-window">
        <p className="caption-text" lang={captionLang}>
          {enrolling ? (
            <span className="placeholder">{t('captions.enrolling')}</span>
          ) : empty ? (
            <span className="placeholder">{t('captions.placeholder')}</span>
          ) : namesOn ? (
            turns.map((turn) => (
              <span className="turn" key={turn.words[0].word.startSample ?? turn.words[0].word.start}>
                {/* Reserved from the start, so the name fills in without moving the text. */}
                <span className={`who${turn.label === undefined ? ' pending' : ''}`}>
                  {turn.label === undefined ? '…' : labelText(turn.label)}
                </span>
                {turnText(turn)}
              </span>
            ))
          ) : (
            <>
              {committedText}
              {openText && (committedText && !captions.open[0]?.join ? ' ' : '') + openText}
              {tailText && (
                <span className="tail">
                  {(committedText || openText) && !captions.tail[0]?.join ? ' ' : ''}
                  {tailText}
                </span>
              )}
            </>
          )}
        </p>
        </div>
        <TranslationLine
          tr={translation}
          committed={captions.committed}
          nameOf={(w) => (namesOn ? labelText(w.speaker) : '')}
          notSpoken={(s) => (voice.on && voice.queue.unspeakable.includes(sentenceKey(s.route, s.id)) ? t('voice.notSpoken') : null)}
        />
      </main>
      {/* Screen readers hear whole committed phrases, never each partial word. */}
      <div className="sr-only" aria-live="polite" lang={captionLang}>
        {announcement}
      </div>
      {/* A change of speaker is announced once, when it is known. */}
      <div className="sr-only" aria-live="polite">
        {nameAnnouncement}
      </div>

      <footer className="footer">
        <span>{t('app.subtitle')}</span>
        <span className="diag">
          {threads > 0 && (threads > 1 ? t('diag.threads', { threads }) : t('diag.oneThread'))}
          {rtf !== null && ` · ${t('diag.speed', { percent: Math.round(rtf * 100) })}`}
        </span>
        <span className="footer-links">
          <button type="button" className="link" onClick={() => setPage('about')}>
            {t('credit.tinyasr')}
          </button>
          <button type="button" className="link" onClick={() => setPage('privacy')}>
            {t('footer.privacy')}
          </button>
          <button type="button" className="link" onClick={() => setPage('about')}>
            {t('footer.about')}
          </button>
        </span>
      </footer>
      {page && <InfoPage kind={page} onClose={() => setPage(null)} />}
    </div>
  );
}
