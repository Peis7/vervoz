// Live translation for the app: when it is on, downloads what the pair needs (T40), starts the translation worker on
// the saved files, and turns committed caption words into finished sentences for it. The caption path does not wait
// for any of this: the page hands over events after it has updated the captions, and translation runs in its own
// worker. Translations stay in memory only.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AsrEvent, Word } from '../tinyasr/engine';
import { createDownloadManager } from './browser-downloads';
import type { DownloadManager, DownloadStatus } from './downloads';
import { LiveTranslator, type LiveView, type WorkerFactory } from './live';
import { route } from './manifest';
import { SentenceSplitter } from './sentences';

const workerFactory: WorkerFactory = (onMessage, onCrash) => {
  const w = new Worker(new URL('./translation.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e) => onMessage(e.data);
  w.onerror = (e) => {
    e.preventDefault();
    onCrash();
  };
  w.onmessageerror = () => onCrash();
  return { post: (m) => w.postMessage(m), terminate: () => w.terminate() };
};

export type TranslationPhase = 'off' | 'unavailable' | 'sameLanguage' | 'downloading' | 'download-failed' | 'loading' | 'ready' | 'failed';

export interface LiveTranslation {
  on: boolean;
  setOn: (on: boolean) => void;
  target: string;
  setTarget: (t: string) => void;
  phase: TranslationPhase;
  view: LiveView;
  /** The route of the current pair, as sentences carry it. */
  routeKey: string;
  downloads: DownloadStatus | null;
  retryDownload: () => void;
  /** Caption events, after the captions were updated. Words that can still change are ignored. */
  feed: (events: readonly AsrEvent[]) => void;
  /** The caption state's committed words, once their speaker names are filled in. */
  relabel: (committed: readonly Word[]) => void;
  /** Captions stopped: the last words make one more sentence. */
  flush: () => void;
  /** Captions cleared: translations go too. */
  clear: () => void;
}

const OFF_VIEW: LiveView = { status: 'off', sentences: [], problem: null };

export function useLiveTranslation(spoken: string): LiveTranslation {
  const [on, setOn] = useState(false);
  const [target, setTarget] = useState(spoken === 'en' ? 'es' : 'en');
  const [view, setView] = useState<LiveView>(OFF_VIEW);
  const [downloads, setDownloads] = useState<DownloadStatus | null>(null);
  const splitter = useRef(new SentenceSplitter());
  const translator = useRef<LiveTranslator | null>(null);
  if (!translator.current) translator.current = new LiveTranslator(workerFactory, setView);
  const manager = useRef<DownloadManager | null>(null);
  if (!manager.current) manager.current = createDownloadManager(`${import.meta.env.BASE_URL}translation/`, setDownloads);

  const dirs = route(spoken, target)?.map((d) => d.id) ?? null;
  const routeKey = dirs?.join('+') ?? '';

  // On, or a new pair: download what is missing, then (re)start the worker on the saved files.
  useEffect(() => {
    const lt = translator.current!;
    splitter.current.reset();
    if (!on || !dirs) {
      lt.stop();
      return;
    }
    let live = true;
    const m = manager.current!;
    void m.refresh().then(async () => {
      await m.want(dirs);
      if (!live) return;
      const st = m.status();
      if (['engine', ...dirs].every((id) => st.packages[id]?.kind === 'saved')) lt.start(dirs);
    });
    return () => {
      live = false;
    };
    // routeKey stands for dirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, routeKey]);

  // A saved file refused or missing at load: show it as missing again.
  useEffect(() => {
    if (view.problem && view.problem.kind !== 'crashed') void manager.current!.refresh();
  }, [view.problem]);

  const active = () => on && !!dirs && translator.current!.view().status !== 'off';

  const feed = useCallback(
    (events: readonly AsrEvent[]) => {
      if (!active()) return;
      for (const s of splitter.current.push(events)) translator.current!.add(s);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [on, routeKey],
  );
  const relabel = useCallback(
    (committed: readonly Word[]) => {
      if (!active()) return;
      for (const s of splitter.current.relabel(committed)) translator.current!.add(s);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [on, routeKey],
  );
  const flush = useCallback(() => {
    if (!active()) return;
    for (const s of splitter.current.flush()) translator.current!.add(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, routeKey]);
  const clear = useCallback(() => {
    splitter.current.reset();
    translator.current!.clear();
  }, []);

  useEffect(() => () => translator.current?.stop(), []);

  let phase: TranslationPhase;
  if (!on) phase = 'off';
  else if (spoken === target) phase = 'sameLanguage';
  else if (!dirs) phase = 'unavailable';
  else if (view.status === 'failed') phase = 'failed';
  else if (downloads?.progress) phase = 'downloading';
  else if (downloads?.error && view.status === 'off') phase = 'download-failed';
  else if (view.status === 'ready') phase = 'ready';
  else phase = 'loading';

  return {
    on,
    setOn,
    target,
    setTarget,
    phase,
    view,
    routeKey,
    downloads,
    retryDownload: () => void manager.current!.retry().then(() => {
      const st = manager.current!.status();
      if (dirs && ['engine', ...dirs].every((id) => st.packages[id]?.kind === 'saved')) translator.current!.start(dirs);
    }),
    feed,
    relabel,
    flush,
    clear,
  };
}
