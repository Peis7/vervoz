// The spoken translation in the app (VOICE.md build step 4): when switched on, downloads the voice for the
// translation language (V22, V52), loads it from the saved files (V45), and speaks each finished translated sentence
// through the queue (V30 to V38). It never touches the caption path: it reads the translations after they are on
// screen, and the voice runs in its own worker. Switched off, the engine is disposed and its memory returned.
//
// The switch is off every time the app opens (V20); nothing here is saved. Sound is played from memory and dropped.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DownloadManager, DownloadStatus } from '../translation/downloads';
import { ENGINE_PACKAGE } from '../translation/downloads';
import type { LiveTranslation } from '../translation/useLiveTranslation';
import { createVoiceDownloadManager, readSavedVoiceFile, voiceChoice, voiceStore } from './downloads';
import { VoiceEngine } from './engine';
import { VOICE_LANGS, VOICE_MODELS, VOICE_NAMES, type VoiceLang, type VoiceName } from './manifest';
import { VoicePlayer } from './player';
import { VoiceQueue, type QueueView } from './queue';

export type VoicePhase =
  | 'off'
  | 'needsTranslation'
  | 'unavailable'
  | 'downloading'
  | 'download-failed'
  | 'loading'
  | 'ready'
  | 'speaking'
  | 'behind'
  | 'failed';

export interface LiveVoice {
  on: boolean;
  setOn: (on: boolean) => void;
  phase: VoicePhase;
  lang: VoiceLang | null;
  voice: VoiceName | null;
  downloads: DownloadStatus | null;
  queue: QueueView;
  /** Why it stopped: a file problem, or the engine failed twice. */
  problem: { kind: string; file?: string } | null;
  retry: () => void;
  /** Pause, the end of the event, or captions cleared: stop at once and empty the queue (V37). */
  stop: () => void;
}

const EMPTY: QueueView = { state: 'idle', speaking: null, skipped: [], unspeakable: [] };
/** V46: restart the engine once; a second failure turns the voice off. */
const MAX_RESTARTS = 1;
const THREADS = 2;
const VOLUME = 0.8;

export const sentenceKey = (route: string, id: number) => `${route}#${id}`;

export function useLiveVoice(translation: LiveTranslation): LiveVoice {
  const [on, setOnState] = useState(false);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed' | 'off'>('off');
  const [queue, setQueue] = useState<QueueView>(EMPTY);
  const [downloads, setDownloads] = useState<DownloadStatus | null>(null);
  const [problem, setProblem] = useState<LiveVoice['problem']>(null);
  const [attempt, setAttempt] = useState(0);
  const manager = useRef<DownloadManager | null>(null);
  if (!manager.current) manager.current = createVoiceDownloadManager(`${import.meta.env.BASE_URL}voice/`, setDownloads);
  const engine = useRef<VoiceEngine | null>(null);
  const player = useRef<VoicePlayer | null>(null);
  const q = useRef<VoiceQueue | null>(null);
  const restarts = useRef(0);

  const lang = (VOICE_LANGS as readonly string[]).includes(translation.target) ? (translation.target as VoiceLang) : null;
  // The Vervoz voice first (V11); while it is not added, the model voice, and the interface says so (V12).
  const voice = lang ? (VOICE_NAMES.find((v) => VOICE_MODELS[lang].voices[v]) ?? null) : null;
  const translating = translation.on && translation.phase === 'ready';

  const teardown = useCallback(() => {
    q.current?.stop();
    q.current = null;
    engine.current?.dispose();
    engine.current = null;
    player.current?.close();
    player.current = null;
    setQueue(EMPTY);
  }, []);

  // On, with translation ready: download the language's voice, load it, and start the queue. A new language or
  // voice starts again from nothing (V37).
  useEffect(() => {
    teardown();
    if (!on || !translating || !lang || !voice) {
      setPhase('off');
      return;
    }
    let live = true;
    setProblem(null);
    setPhase('loading');
    const m = manager.current!;
    const choice = voiceChoice(lang, voice);
    void (async () => {
      await m.refresh();
      await m.want(choice);
      if (!live) return;
      const st = m.status();
      if (![ENGINE_PACKAGE, ...choice].every((id) => st.packages[id]?.kind === 'saved')) {
        setPhase('off');
        return;
      }
      try {
        const e = await VoiceEngine.load({ lang, voices: [voice], threads: THREADS, read: readSavedVoiceFile(voiceStore()) });
        if (!live) return e.dispose();
        engine.current = e;
        const p = new VoicePlayer(e.info.sampleRate);
        p.volume = VOLUME;
        player.current = p;
        const queueNow = new VoiceQueue(
          {
            speak: async (text) => {
              await p.resume();
              p.startSentence();
              await e.speak(text, (pcm) => p.play(pcm));
              await p.drained();
            },
            stop: () => {
              e.stop();
              p.stop();
            },
          },
          lang,
          setQueue,
          () => {
            // The engine failed mid-sentence: restart once, then turn the voice off with a message (V46).
            if (restarts.current < MAX_RESTARTS) {
              restarts.current++;
              setAttempt((a) => a + 1);
            } else {
              setProblem({ kind: 'crashed' });
              setPhase('failed');
              teardown();
            }
          },
        );
        // Sentences already on screen when the voice starts are not read out.
        queueNow.ignore(
          translation.view.sentences.filter((s) => s.route === translation.routeKey).map((s) => sentenceKey(s.route, s.id)),
        );
        q.current = queueNow;
        setPhase('ready');
      } catch (err) {
        if (!live) return;
        const kind = (err as { kind?: string }).kind;
        setProblem(kind ? { kind, file: (err as { file?: string }).file } : { kind: 'engine' });
        setPhase('failed');
        // A saved file that failed its check again was deleted: show it as missing.
        void m.refresh();
      }
    })();
    return () => {
      live = false;
    };
    // translation.view is read once at start on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, translating, lang, voice, attempt, teardown]);

  useEffect(() => () => teardown(), [teardown]);

  // Each finished translation of the current route goes to the queue once, after it is on screen.
  useEffect(() => {
    const queueNow = q.current;
    if (!queueNow) return;
    for (const s of translation.view.sentences) {
      if (s.state === 'done' && s.translation && s.route === translation.routeKey) {
        queueNow.add(sentenceKey(s.route, s.id), s.translation);
      }
    }
  }, [translation.view.sentences, translation.routeKey, phase]);

  const setOn = useCallback((v: boolean) => {
    restarts.current = 0;
    setProblem(null);
    setOnState(v);
  }, []);

  const stop = useCallback(() => q.current?.stop(), []);

  let shown: VoicePhase;
  if (!on) shown = 'off';
  else if (!translating) shown = 'needsTranslation';
  else if (!lang || !voice) shown = 'unavailable';
  else if (phase === 'failed') shown = 'failed';
  else if (downloads?.progress) shown = 'downloading';
  else if (downloads?.error && !engine.current) shown = 'download-failed';
  else if (phase === 'ready') shown = queue.state === 'behind' ? 'behind' : queue.state === 'speaking' ? 'speaking' : 'ready';
  else shown = 'loading';

  return {
    on,
    setOn,
    phase: shown,
    lang,
    voice,
    downloads,
    queue,
    problem,
    retry: () => {
      restarts.current = 0;
      setProblem(null);
      setAttempt((a) => a + 1);
    },
    stop,
  };
}
