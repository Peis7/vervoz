// Translation speed test (TRANSLATION.md build step 1), and the downloads of step 2. The speed test downloads es-en
// and en-pt if they are not saved yet, loads them from the saved files in the translation worker,
// translates 20 fixed Spanish sentences to English and to Portuguese (through English), and shows the times and the
// memory used. Live captions can run at the same time, with the app's own worklet and TinyASR worker, to see whether
// they slow down. Caption text stays on this page only while it is shown: it is never sent to the translator, copied
// into the results, saved or logged.
import { useEffect, useRef, useState } from 'react';
import { openMic, type Mic } from '../../audio/capture';
import { applyEvents, emptyCaptions, wordsToText, type CaptionState } from '../../captions/caption-state';
import { APP_LANG_NAMES, APP_LANGS, useI18n, type AppLang, type MessageKey } from '../../i18n';
import type { FromWorker, ToWorker } from '../../tinyasr/protocol';
import { createDownloadManager } from '../browser-downloads';
import { DownloadsPanel } from '../DownloadsPanel';
import type { DownloadManager, DownloadStatus } from '../downloads';
import type { FromTranslation, LoadTiming, ToTranslation } from '../protocol';
import { SPANISH_SENTENCES, type SentenceNote } from './sentences';
import { meanBetween, median, type TimedSample } from './stats';

const EN_ROUTE = ['es-en'];
const PT_ROUTE = ['es-en', 'en-pt'];
const MB = 1e6;
const MIB = 1048576;
const NOTE_KEYS: Record<SentenceNote, MessageKey> = {
  noPunctuation: 'ttest.noteNoPunctuation',
  noAccents: 'ttest.noteNoAccents',
};

type Phase = 'idle' | 'download' | 'engine' | 'models' | 'ready' | 'running' | 'error';
type AsrPhase = 'off' | 'loading' | 'ready' | 'listening';

interface PairStats {
  first?: number;
  times: number[];
}

interface Run {
  n: number;
  captionsOn: boolean;
  rounds: number;
  en: PairStats;
  pt: PairStats;
  asrBefore: number;
  asrDuring: number;
  droppedSec: number;
  maxPauseMs: number;
  heapMiB: number;
}

interface Problem {
  key: MessageKey;
  vars?: Record<string, string | number>;
}

const fmtMs = (ms: number | undefined) => (ms === undefined || Number.isNaN(ms) ? '–' : String(Math.round(ms)));
const pct = (rtf: number) => Math.round(rtf * 100);

export function TestPage() {
  const { t, lang: appLang, setLang } = useI18n();
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState({ loaded: 0, total: 1 });
  const [timings, setTimings] = useState<Record<string, LoadTiming>>({});
  const [heapMiB, setHeapMiB] = useState<number | null>(null);
  const [pageMemory, setPageMemory] = useState<number | 'measuring' | 'unavailable' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [rounds, setRounds] = useState(1);
  const [step, setStep] = useState(0);
  const [runs, setRuns] = useState<Run[]>([]);
  const [translations, setTranslations] = useState<{ en: string[]; pt: string[] }>({ en: [], pt: [] });
  const [copied, setCopied] = useState(false);

  const [asrPhase, setAsrPhase] = useState<AsrPhase>('off');
  const [asrLoad, setAsrLoad] = useState({ loaded: 0, total: 1 });
  const [rtf, setRtf] = useState<number | null>(null);
  const [dropped, setDropped] = useState(0);
  const [captions, setCaptions] = useState<CaptionState>(emptyCaptions);

  const workerRef = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, { resolve: (r: { text: string; ms: number }) => void; reject: () => void }>());
  const nextId = useRef(1);
  const warmed = useRef(new Set<string>());
  const asrRef = useRef<Worker | null>(null);
  const micRef = useRef<Mic | null>(null);
  const rtfSamples = useRef<TimedSample[]>([]);
  const droppedSamples = useRef<TimedSample[]>([]);
  const asrOn = useRef(false);

  const [dl, setDl] = useState<DownloadStatus | null>(null);
  const managerRef = useRef<DownloadManager | null>(null);
  if (!managerRef.current) managerRef.current = createDownloadManager(`${import.meta.env.BASE_URL}translation/`, setDl);
  const manager = managerRef.current;
  useEffect(() => {
    // The browser may have deleted saved files since the last visit.
    void manager.refresh();
  }, [manager]);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      micRef.current?.close();
      asrRef.current?.terminate();
    },
    [],
  );

  // --- Translation worker ---

  const post = (m: ToTranslation) => workerRef.current?.postMessage(m);

  const loadModels = async () => {
    setProblem(null);
    setPhase('download');
    // Only what is missing is downloaded; with everything saved this needs no network.
    await manager.want(PT_ROUTE);
    const st = manager.status();
    if (!['engine', ...PT_ROUTE].every((id) => st.packages[id].kind === 'saved')) {
      setPhase('idle');
      return;
    }
    setPhase('engine');
    warmed.current.clear();
    workerRef.current?.terminate();
    const w = new Worker(new URL('../translation.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    w.onmessage = (ev: MessageEvent<FromTranslation>) => {
      const m = ev.data;
      switch (m.type) {
        case 'ready':
          setTimings({ engine: m.engine });
          setPhase('models');
          post({ type: 'load', route: PT_ROUTE });
          break;
        case 'progress':
          setProgress({ loaded: m.loaded, total: m.total });
          break;
        case 'loaded':
          setTimings((x) => ({ ...x, ...m.timings }));
          setPhase('ready');
          post({ type: 'memory' });
          break;
        case 'memory':
          setHeapMiB(m.heapBytes / MIB);
          break;
        case 'result': {
          const p = pending.current.get(m.id);
          pending.current.delete(m.id);
          p?.resolve({ text: m.text, ms: m.ms });
          break;
        }
        case 'error':
          if (m.id !== undefined) {
            const p = pending.current.get(m.id);
            pending.current.delete(m.id);
            p?.reject();
            setProblem({ key: 'ttest.errorTranslate' });
          } else if (m.kind === 'engine' || m.kind === 'translate') {
            setProblem({ key: 'ttest.errorEngine', vars: { detail: m.detail } });
            setPhase('error');
          } else {
            setProblem({ key: `error.${m.kind}` as MessageKey, vars: { file: m.file ?? '' } });
            setPhase('error');
            // A saved file that failed its check was deleted by the worker: show it as missing again.
            void manager.refresh();
          }
          break;
      }
    };
    w.onerror = () => {
      setProblem({ key: 'ttest.errorEngine', vars: { detail: 'worker' } });
      setPhase('error');
    };
    post({ type: 'init' });
  };

  const translate = (text: string, route: string[]) =>
    new Promise<{ text: string; ms: number }>((resolve, reject) => {
      const id = nextId.current++;
      pending.current.set(id, { resolve, reject });
      post({ type: 'translate', id, text, route });
    });

  const memoryOf = () =>
    new Promise<number>((resolve) => {
      const w = workerRef.current;
      if (!w) return resolve(0);
      const on = (ev: MessageEvent<FromTranslation>) => {
        if (ev.data.type !== 'memory') return;
        w.removeEventListener('message', on);
        resolve(ev.data.heapBytes / MIB);
      };
      w.addEventListener('message', on);
      post({ type: 'memory' });
    });

  const runTest = async () => {
    setProblem(null);
    setPhase('running');
    setCopied(false);
    const start = performance.now();
    const en: PairStats = { times: [] };
    const pt: PairStats = { times: [] };
    const outEn: string[] = [];
    const outPt: string[] = [];
    // The longest gap between timer ticks shows whether the page itself froze.
    let last = performance.now();
    let maxPause = 0;
    const ticker = setInterval(() => {
      const now = performance.now();
      maxPause = Math.max(maxPause, now - last);
      last = now;
    }, 20);
    const record = (stats: PairStats, route: string[], ms: number) => {
      const key = route.join('+');
      if (!warmed.current.has(key)) {
        warmed.current.add(key);
        stats.first = ms;
      } else stats.times.push(ms);
    };
    try {
      for (let r = 0; r < rounds; r++) {
        for (const [i, s] of SPANISH_SENTENCES.entries()) {
          setStep(r * SPANISH_SENTENCES.length + i + 1);
          const a = await translate(s.text, EN_ROUTE);
          record(en, EN_ROUTE, a.ms);
          const b = await translate(s.text, PT_ROUTE);
          record(pt, PT_ROUTE, b.ms);
          if (r === 0) {
            outEn.push(a.text);
            outPt.push(b.text);
          }
        }
      }
    } catch {
      clearInterval(ticker);
      setPhase('ready');
      return;
    }
    clearInterval(ticker);
    const end = performance.now();
    // Speed reports cover the 2 s of sound before them, so include the report that follows the end.
    const asrDuring = meanBetween(rtfSamples.current, start, end + 2500);
    const asrBefore = meanBetween(rtfSamples.current, start - 20000, start);
    const droppedSec = droppedSamples.current
      .filter((d) => d.at >= start && d.at < end + 2500)
      .reduce((n, d) => n + d.value, 0);
    const heap = await memoryOf();
    setHeapMiB(heap);
    setTranslations({ en: outEn, pt: outPt });
    setRuns((rs) => [
      ...rs,
      {
        n: rs.length + 1,
        captionsOn: asrOn.current,
        rounds,
        en,
        pt,
        asrBefore,
        asrDuring,
        droppedSec,
        maxPauseMs: maxPause,
        heapMiB: heap,
      },
    ]);
    setPhase('ready');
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

  // --- Captions (TinyASR), as in the app ---

  const sendAsr = (m: ToWorker, transfer: Transferable[] = []) => asrRef.current?.postMessage(m, transfer);

  const startCaptions = async () => {
    setProblem(null);
    if (!asrRef.current) {
      setAsrPhase('loading');
      const w = new Worker(new URL('../../tinyasr/asr.worker.ts', import.meta.url), { type: 'module' });
      asrRef.current = w;
      await new Promise<void>((resolve) => {
        w.onmessage = (ev: MessageEvent<FromWorker>) => {
          const m = ev.data;
          switch (m.type) {
            case 'progress':
              setAsrLoad({ loaded: m.loaded, total: m.total });
              break;
            case 'ready':
              resolve();
              break;
            case 'events':
              setCaptions((c) => applyEvents(c, m.events));
              break;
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
              stopCaptions();
              break;
          }
        };
        const threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
        sendAsr({ type: 'init', baseUrl: `${import.meta.env.BASE_URL}tinyasr/`, threads });
      });
    }
    setAsrPhase('ready');
    try {
      const ch = new MessageChannel();
      sendAsr({ type: 'audio-port', port: ch.port2 }, [ch.port2]);
      // The browser's own processing on: this page only needs steady speech for the load, not the app's level gate.
      micRef.current = await openMic({ raw: false, noiseSuppression: false }, 0, { asr: ch.port1 }, () => {});
      sendAsr({ type: 'start', lang: 'es' });
      asrOn.current = true;
      setAsrPhase('listening');
    } catch {
      setProblem({ key: 'error.mic' });
      setAsrPhase('ready');
    }
  };

  const stopCaptions = () => {
    asrOn.current = false;
    micRef.current?.close();
    micRef.current = null;
    sendAsr({ type: 'stop' });
    setCaptions(emptyCaptions);
    setRtf(null);
    setAsrPhase(asrRef.current ? 'ready' : 'off');
  };

  // --- Results as text, for the owner to share. Never includes caption text. ---

  const resultsText = (): string => {
    const lines = [
      t('ttest.title'),
      t('ttest.browser', { ua: navigator.userAgent, cores: navigator.hardwareConcurrency || 0 }),
      '',
      ...Object.entries(timings).map(
        ([k, v]) => `${k === 'engine' ? t('ttest.engine') : k}: ${t('ttest.colDownload')} ${fmtMs(v.readMs)} ms, ${t('ttest.colBuild')} ${fmtMs(v.buildMs)} ms, ${(v.bytes / MB).toFixed(1)} MB`,
      ),
      heapMiB !== null ? t('ttest.engineMemory', { mb: Math.round(heapMiB) }) : '',
      typeof pageMemory === 'number' ? t('ttest.pageMemory', { mb: Math.round(pageMemory) }) : '',
      '',
    ];
    for (const r of runs) {
      lines.push(t(r.captionsOn ? 'ttest.runOn' : 'ttest.runOff', { n: r.n, rounds: r.rounds }));
      for (const [label, s] of [
        [t('ttest.pairEn'), r.en],
        [t('ttest.pairPt'), r.pt],
      ] as const) {
        lines.push(
          `  ${label}: ${t('ttest.colFirst')} ${fmtMs(s.first)} ms, ${t('ttest.colTypical')} ${fmtMs(median(s.times))} ms, ${t('ttest.colSlowest')} ${fmtMs(s.times.length ? Math.max(...s.times) : NaN)} ms`,
        );
      }
      lines.push(`  ${asrLine(r)}`, `  ${t('ttest.pause', { ms: Math.round(r.maxPauseMs) })}`);
      lines.push(`  ${t('ttest.engineMemory', { mb: Math.round(r.heapMiB) })}`, '');
    }
    if (translations.en.length) {
      lines.push(t('ttest.translationsTitle'));
      SPANISH_SENTENCES.forEach((s, i) => {
        lines.push(`${i + 1}. ES: ${s.text}`, `   EN: ${translations.en[i]}`, `   PT: ${translations.pt[i]}`);
      });
    }
    return lines.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  };

  const asrLine = (r: Run): string => {
    if (Number.isNaN(r.asrDuring)) return t('ttest.asrNone');
    const parts = [t('ttest.asrDuring', { percent: pct(r.asrDuring) })];
    if (!Number.isNaN(r.asrBefore)) parts.unshift(t('ttest.asrBefore', { percent: pct(r.asrBefore) }));
    parts.push(t('ttest.droppedDuring', { seconds: r.droppedSec.toFixed(1) }));
    return parts.join(' · ');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(resultsText());
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const busy = phase === 'download' || phase === 'engine' || phase === 'models' || phase === 'running';
  const captionText = wordsToText(captions.committed.slice(-24));

  return (
    <div className="app ttest">
      <header className="bar">
        <h1 className="brand">{t('ttest.title')}</h1>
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
        <p>{t('ttest.intro')}</p>
        {problem && (
          <p className="problem" role="alert">
            {t(problem.key, problem.vars)}
          </p>
        )}

        <DownloadsPanel manager={manager} status={dl} />

        <section aria-labelledby="tt-load">
          <h2 id="tt-load">{t('ttest.loadTitle')}</h2>
          <button type="button" className="primary" onClick={() => void loadModels()} disabled={busy}>
            {t('ttest.load')}
          </button>
          <p role="status">
            {phase === 'download' && t('ttest.downloading')}
            {phase === 'engine' && t('ttest.loadingEngine')}
            {phase === 'models' &&
              t('ttest.loading', { loaded: (progress.loaded / MB).toFixed(1), total: (progress.total / MB).toFixed(1) })}
          </p>
          {Object.keys(timings).length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('ttest.colPart')}</th>
                  <th scope="col">{t('ttest.colSize')}</th>
                  <th scope="col">{t('ttest.colDownload')}</th>
                  <th scope="col">{t('ttest.colBuild')}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(timings).map(([k, v]) => (
                  <tr key={k}>
                    <th scope="row">{k === 'engine' ? t('ttest.engine') : k}</th>
                    <td>{(v.bytes / MB).toFixed(1)} MB</td>
                    <td>{t('ttest.ms', { ms: fmtMs(v.readMs) })}</td>
                    <td>{t('ttest.ms', { ms: fmtMs(v.buildMs) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>{t('ttest.memoryTitle')}</h3>
          {heapMiB !== null && <p>{t('ttest.engineMemory', { mb: Math.round(heapMiB) })}</p>}
          <p>
            <button type="button" onClick={measurePage} disabled={pageMemory === 'measuring'}>
              {t('ttest.measure')}
            </button>{' '}
            <span role="status">
              {pageMemory === 'measuring' && t('ttest.measuring')}
              {pageMemory === 'unavailable' && t('ttest.pageMemoryNA')}
              {typeof pageMemory === 'number' && t('ttest.pageMemory', { mb: Math.round(pageMemory) })}
            </span>
          </p>
        </section>

        <section aria-labelledby="tt-asr">
          <h2 id="tt-asr">{t('ttest.captionsTitle')}</h2>
          <p>{t('ttest.captionsHelp')}</p>
          {asrPhase === 'listening' ? (
            <button type="button" className="primary on" onClick={stopCaptions}>
              {t('ttest.captionsStop')}
            </button>
          ) : (
            <button type="button" className="primary" onClick={startCaptions} disabled={asrPhase === 'loading'}>
              {t('ttest.captionsStart')}
            </button>
          )}
          <p role="status">
            {asrPhase === 'loading' &&
              t('ttest.captionsLoading', {
                loaded: (asrLoad.loaded / MB).toFixed(1),
                total: (asrLoad.total / MB).toFixed(1),
              })}
            {asrPhase === 'listening' && rtf !== null && t('ttest.captionsSpeed', { percent: pct(rtf) })}
            {asrPhase === 'listening' && dropped > 0 && ` · ${t('ttest.captionsDropped', { seconds: dropped.toFixed(1) })}`}
          </p>
          {asrPhase === 'listening' && (
            <p className="ttest-captions" lang="es" aria-label={t('ttest.liveCaptions')}>
              {captionText || <span className="placeholder">{t('captions.placeholder')}</span>}
            </p>
          )}
        </section>

        <section aria-labelledby="tt-run">
          <h2 id="tt-run">{t('ttest.runTitle')}</h2>
          <label className="field">
            <span>{t('ttest.rounds')}</span>
            <select value={rounds} onChange={(e) => setRounds(Number(e.target.value))} disabled={busy}>
              {[1, 3, 10].map((n) => (
                <option key={n} value={n}>
                  {t('ttest.roundsN', { n, sentences: n * SPANISH_SENTENCES.length })}
                </option>
              ))}
            </select>
          </label>{' '}
          <button type="button" className="primary" onClick={runTest} disabled={phase !== 'ready'}>
            {t('ttest.run')}
          </button>
          <p role="status">
            {phase === 'running' && t('ttest.running', { n: step, total: rounds * SPANISH_SENTENCES.length })}
          </p>
        </section>

        {runs.length > 0 && (
          <section aria-labelledby="tt-results">
            <h2 id="tt-results">{t('ttest.resultsTitle')}</h2>
            <button type="button" onClick={copy}>
              {t('ttest.copy')}
            </button>{' '}
            <span role="status">{copied && t('ttest.copied')}</span>
            {runs.map((r) => (
              <div key={r.n} className="ttest-run">
                <h3>{t(r.captionsOn ? 'ttest.runOn' : 'ttest.runOff', { n: r.n, rounds: r.rounds })}</h3>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('ttest.colPair')}</th>
                      <th scope="col">{t('ttest.colFirst')}</th>
                      <th scope="col">{t('ttest.colTypical')}</th>
                      <th scope="col">{t('ttest.colSlowest')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        ['ttest.pairEn', r.en],
                        ['ttest.pairPt', r.pt],
                      ] as const
                    ).map(([key, s]) => (
                      <tr key={key}>
                        <th scope="row">{t(key)}</th>
                        <td>{s.first === undefined ? '–' : t('ttest.ms', { ms: fmtMs(s.first) })}</td>
                        <td>{t('ttest.ms', { ms: fmtMs(median(s.times)) })}</td>
                        <td>{t('ttest.ms', { ms: fmtMs(s.times.length ? Math.max(...s.times) : NaN) })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>{asrLine(r)}</p>
                <p>
                  {t('ttest.pause', { ms: Math.round(r.maxPauseMs) })} ·{' '}
                  {t('ttest.engineMemory', { mb: Math.round(r.heapMiB) })}
                </p>
              </div>
            ))}
          </section>
        )}

        {translations.en.length > 0 && (
          <section aria-labelledby="tt-out">
            <h2 id="tt-out">{t('ttest.translationsTitle')}</h2>
            <table className="ttest-out">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{t('lang.es')}</th>
                  <th scope="col">{t('lang.en')}</th>
                  <th scope="col">{t('lang.pt')}</th>
                </tr>
              </thead>
              <tbody>
                {SPANISH_SENTENCES.map((s, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td lang="es">
                      {s.text}
                      {s.meant && <small className="ttest-meant">{t('ttest.meant', { meant: s.meant })}</small>}
                      {s.note && <small className="ttest-meant">{t(NOTE_KEYS[s.note])}</small>}
                    </td>
                    <td lang="en">{translations.en[i]}</td>
                    <td lang="pt">{translations.pt[i]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </main>
    </div>
  );
}
