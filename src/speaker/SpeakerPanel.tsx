import { useEffect, useRef, useState } from 'react';
import { useI18n, type MessageKey } from '../i18n';
import type { FromSpeaker, ToSpeaker } from './protocol';

type State =
  | { kind: 'off' }
  | { kind: 'loading'; loaded: number; total: number }
  | { kind: 'ready' }
  | { kind: 'error'; key: MessageKey; file?: string };

const HOP_MS = 750;
const RATE = 16000;

/** A committed phrase, as sample numbers on the shared event clock. */
export interface Phrase {
  startSample: number;
  endSample: number;
}

interface Check {
  startSample: number;
  endSample: number;
  db: number | null;
  beforeDb: number | null;
}

/**
 * "Speaker names" switch. Speaker build steps 1 and 2: turning it on downloads and checks the voice model in its own
 * worker; while captions run, it measures how long one voiceprint takes, and checks the shared clock by asking the
 * speaker worker for the sound level where the last phrase was heard. Names on captions come later.
 * Turning it off ends the worker and frees its memory. `onWorker` gets the worker once it is ready (and null when it
 * ends), so the page can send it the microphone's sound.
 */
export function SpeakerPanel({
  listening,
  lastPhrase,
  onWorker,
}: {
  listening: boolean;
  lastPhrase: Phrase | null;
  onWorker: (w: Worker | null) => void;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ kind: 'off' });
  const [ms, setMs] = useState<number | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const send = (m: ToSpeaker) => workerRef.current?.postMessage(m);

  const turnOn = () => {
    const w = new Worker(new URL('./speaker.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    setState({ kind: 'loading', loaded: 0, total: 1 });
    w.onmessage = (ev: MessageEvent<FromSpeaker>) => {
      const m = ev.data;
      if (workerRef.current !== w) return;
      if (m.type === 'progress') setState({ kind: 'loading', loaded: m.loaded, total: m.total });
      else if (m.type === 'ready') {
        setState({ kind: 'ready' });
        onWorker(w);
      } else if (m.type === 'speed') setMs(m.ms);
      else if (m.type === 'check') setCheck(m);
      else if (m.type === 'error') {
        console.error('vervoz speaker worker:', m.detail);
        setState({ kind: 'error', key: `error.${m.kind}` as MessageKey, file: m.file });
        onWorker(null);
        w.terminate();
        workerRef.current = null;
      }
    };
    w.postMessage({ type: 'init', baseUrl: `${import.meta.env.BASE_URL}speaker/` } satisfies ToSpeaker);
  };

  const turnOff = () => {
    onWorker(null);
    workerRef.current?.terminate();
    workerRef.current = null;
    setState({ kind: 'off' });
    setMs(null);
    setCheck(null);
  };

  useEffect(() => () => workerRef.current?.terminate(), []);

  // The speed check runs only while captions run, so it measures the real load next to TinyASR.
  const ready = state.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    send({ type: 'bench', on: listening });
    if (!listening) {
      setMs(null);
      setCheck(null);
      send({ type: 'clear' });
    }
  }, [ready, listening]);

  useEffect(() => {
    if (ready && listening && lastPhrase) send({ type: 'check', ...lastPhrase });
  }, [ready, listening, lastPhrase]);

  const on = state.kind !== 'off' && state.kind !== 'error';

  let status = '';
  if (state.kind === 'loading')
    status = t('speaker.loading', {
      loaded: (state.loaded / 1e6).toFixed(1),
      total: (state.total / 1e6).toFixed(1),
    });
  else if (state.kind === 'ready')
    status =
      ms === null
        ? t('speaker.ready')
        : t('speaker.speed', { ms: Math.round(ms), percent: Math.round((ms / HOP_MS) * 100) });

  return (
    <section className="speaker" aria-labelledby="speaker-title">
      <h2 id="speaker-title" className="sr-only">
        {t('speaker.title')}
      </h2>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? turnOn() : turnOff())} />
        {t('speaker.enable')}
      </label>
      {state.kind === 'loading' && <progress value={state.loaded} max={state.total} aria-hidden="true" />}
      {status && (
        <p className="speaker-status" role="status">
          {status}
        </p>
      )}
      {check && (
        <p className="speaker-status">
          {check.db === null
            ? t('speaker.clockMissing')
            : t('speaker.clock', {
                from: (check.startSample / RATE).toFixed(2),
                to: (check.endSample / RATE).toFixed(2),
                db: Math.round(check.db),
                before: check.beforeDb === null ? '–' : Math.round(check.beforeDb),
              })}
        </p>
      )}
      {state.kind === 'error' && (
        <p className="problem" role="alert">
          {t(state.key, { file: state.file ?? '' })} {t('speaker.captionsContinue')}
        </p>
      )}
    </section>
  );
}
