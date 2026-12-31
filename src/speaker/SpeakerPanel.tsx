import { useEffect, useRef, useState } from 'react';
import { APP_LANGS, format, useI18n, type MessageKey } from '../i18n';
import type { CaptionLang } from '../tinyasr/protocol';
import type { EnrollFailure } from './enrollment';
import type { FromSpeaker, ToSpeaker } from './protocol';
import { MAX_VOICES, type WindowDecision } from './speaker-core';

type State =
  | { kind: 'off' }
  | { kind: 'loading'; loaded: number; total: number }
  | { kind: 'ready' }
  | { kind: 'error'; key: MessageKey; file?: string };

type Enroll =
  | { step: 'consent' }
  | { step: 'mode' }
  | { step: 'speaking'; mode: 'phrases' | 'free'; phrase: number; speech: number; target: number }
  | { step: 'working' }
  | { step: 'done'; number: number }
  | { step: 'failed'; reason: EnrollFailure; closeTo?: number };

export interface MicSettings {
  raw: boolean;
  noiseSuppression: boolean;
}

interface Voice {
  number: number;
  /** The microphone settings when the voice was added: they change how a voice sounds to the model. */
  settings: MicSettings;
}

const HOP_MS = 750;
const PHRASE_LANG: Record<CaptionLang, keyof typeof APP_LANGS> = { es: 'es', en: 'en', pt: 'pt-BR' };
const PHRASES = ['enroll.phrase1', 'enroll.phrase2', 'enroll.phrase3'] as const;

/**
 * The operator's controls for speaker names: the switch that loads the voice model in its own worker, adding a voice
 * (agreement, phrases or free talk, about 8 s of speech), the list of voices, and ending the event. Turning the switch
 * off ends the worker, which erases every voiceprint with it.
 */
export function SpeakerPanel({
  listening,
  captionLang,
  mic,
  onWorker,
  onDecisions,
  onEnrolling,
  onVoices,
}: {
  listening: boolean;
  captionLang: CaptionLang;
  mic: MicSettings;
  onWorker: (w: Worker | null) => void;
  onDecisions: (d: WindowDecision[]) => void;
  onEnrolling: (on: boolean) => void;
  onVoices: (numbers: number[]) => void;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ kind: 'off' });
  const [ms, setMs] = useState<number | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  /** Numbers are not reused during an event, even if the switch is turned off and on (D30). */
  const nextNumberRef = useRef(1);
  const micRef = useRef(mic);
  micRef.current = mic;
  const enrollSettingsRef = useRef<MicSettings>(mic);
  const cb = useRef({ onWorker, onDecisions, onEnrolling, onVoices });
  cb.current = { onWorker, onDecisions, onEnrolling, onVoices };

  const send = (m: ToSpeaker) => workerRef.current?.postMessage(m);
  const name = (n: number) => t('speaker.name', { n });

  const endEnrolling = () => cb.current.onEnrolling(false);

  const turnOn = () => {
    const w = new Worker(new URL('./speaker.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    setState({ kind: 'loading', loaded: 0, total: 1 });
    w.onmessage = (ev: MessageEvent<FromSpeaker>) => {
      const m = ev.data;
      if (workerRef.current !== w) return;
      switch (m.type) {
        case 'progress':
          setState({ kind: 'loading', loaded: m.loaded, total: m.total });
          break;
        case 'ready':
          setState({ kind: 'ready' });
          cb.current.onWorker(w);
          break;
        case 'speed':
          setMs(m.ms);
          break;
        case 'decisions':
          cb.current.onDecisions(m.decisions);
          break;
        case 'enroll-progress':
          setEnroll((e) => {
            if (e?.step !== 'speaking') return e;
            return m.speechSeconds >= m.target ? { step: 'working' } : { ...e, speech: m.speechSeconds, target: m.target };
          });
          break;
        case 'enroll-done':
          if (m.ok) {
            nextNumberRef.current = Math.max(nextNumberRef.current, m.number + 1);
            setVoices((v) => [...v, { number: m.number, settings: enrollSettingsRef.current }]);
            setEnroll({ step: 'done', number: m.number });
          } else setEnroll({ step: 'failed', reason: m.reason, closeTo: m.closeTo });
          endEnrolling();
          break;
        case 'voices':
          setVoices((v) => v.filter((x) => m.numbers.includes(x.number)));
          cb.current.onVoices(m.numbers);
          break;
        case 'error':
          console.error('vervoz speaker worker:', m.detail);
          setState({ kind: 'error', key: `error.${m.kind}` as MessageKey, file: m.file });
          stopWorker();
          break;
      }
    };
    w.postMessage({ type: 'init', baseUrl: `${import.meta.env.BASE_URL}speaker/`, firstNumber: nextNumberRef.current } satisfies ToSpeaker);
  };

  const stopWorker = () => {
    endEnrolling();
    cb.current.onWorker(null);
    cb.current.onVoices([]);
    workerRef.current?.terminate();
    workerRef.current = null;
    setVoices([]);
    setEnroll(null);
    setMs(null);
  };

  const turnOff = () => {
    stopWorker();
    setState({ kind: 'off' });
  };

  useEffect(() => () => workerRef.current?.terminate(), []);

  const ready = state.kind === 'ready';
  useEffect(() => {
    if (!ready || listening) return;
    // Captions stopped: the worker wipes its sound, and any enrollment in progress ends.
    send({ type: 'stop' });
    setMs(null);
    setEnroll((e) => {
      if (e && (e.step === 'speaking' || e.step === 'working')) {
        endEnrolling();
        return null;
      }
      return e;
    });
  }, [ready, listening]);

  const startSpeaking = (mode: 'phrases' | 'free') => {
    enrollSettingsRef.current = { ...micRef.current };
    cb.current.onEnrolling(true);
    send({ type: 'enroll-start' });
    setEnroll({ step: 'speaking', mode, phrase: 0, speech: 0, target: 8 });
  };

  const cancelEnroll = () => {
    if (enroll?.step === 'speaking' || enroll?.step === 'working') {
      send({ type: 'enroll-cancel' });
      endEnrolling();
    }
    setEnroll(null);
  };

  const deleteVoice = (n: number) => send({ type: 'delete-voice', number: n });

  const endEvent = () => {
    send({ type: 'clear-voices' });
    nextNumberRef.current = 1;
    setConfirmEnd(false);
    setEnroll(null);
  };

  const on = state.kind !== 'off' && state.kind !== 'error';
  const phraseText = (i: number) => {
    const dict = APP_LANGS[PHRASE_LANG[captionLang]];
    return format(dict[PHRASES[i % PHRASES.length]]);
  };
  const changed = voices.filter(
    (v) => v.settings.raw !== mic.raw || v.settings.noiseSuppression !== mic.noiseSuppression,
  );

  return (
    <section className="speaker" aria-labelledby="speaker-title">
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? turnOn() : turnOff())} />
        <span id="speaker-title">{t('speaker.enable')}</span>
      </label>

      {state.kind === 'loading' && (
        <>
          <progress value={state.loaded} max={state.total} aria-hidden="true" />
          <p className="speaker-status" role="status">
            {t('speaker.loading', { loaded: (state.loaded / 1e6).toFixed(1), total: (state.total / 1e6).toFixed(1) })}
          </p>
        </>
      )}
      {state.kind === 'error' && (
        <p className="problem" role="alert">
          {t(state.key, { file: state.file ?? '' })} {t('speaker.captionsContinue')}
        </p>
      )}

      {ready && (
        <>
          <div className="voices">
            <h3 className="speaker-heading">{t('speaker.voices')}</h3>
            {voices.length === 0 ? (
              <p className="speaker-status">{t('speaker.noVoices')}</p>
            ) : (
              <ul className="voice-list">
                {voices.map((v) => (
                  <li key={v.number}>
                    <span className="voice-name">{name(v.number)}</span>
                    <button type="button" onClick={() => deleteVoice(v.number)} aria-label={t('speaker.deleteLabel', { name: name(v.number) })}>
                      {t('speaker.delete')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {changed.length > 0 && (
              <p className="warning" role="alert">
                {t('speaker.settingsChanged', { names: changed.map((v) => name(v.number)).join(', ') })}
              </p>
            )}
          </div>

          {!enroll && (
            <div className="speaker-row">
              <button type="button" onClick={() => setEnroll({ step: 'consent' })} disabled={!listening || voices.length >= MAX_VOICES}>
                {t('speaker.addVoice')}
              </button>
              {!listening && <span className="speaker-status">{t('speaker.needsListening')}</span>}
              {listening && voices.length >= MAX_VOICES && <span className="speaker-status">{t('speaker.maxVoices', { max: MAX_VOICES })}</span>}
            </div>
          )}

          {enroll && (
            <div className="enroll" role="group" aria-labelledby="enroll-title">
              <h3 id="enroll-title" className="speaker-heading">
                {t('speaker.addVoice')}
              </h3>
              {enroll.step === 'consent' && (
                <>
                  <p className="speaker-heading">{t('enroll.consentTitle')}</p>
                  <p>{t('enroll.consent1')}</p>
                  <p>{t('enroll.consent2')}</p>
                  <p>{t('enroll.consent3')}</p>
                  <div className="speaker-row">
                    <button type="button" className="primary" onClick={() => setEnroll({ step: 'mode' })}>
                      {t('enroll.agree')}
                    </button>
                    <button type="button" onClick={cancelEnroll}>
                      {t('action.cancel')}
                    </button>
                  </div>
                </>
              )}
              {enroll.step === 'mode' && (
                <>
                  <p>{t('enroll.chooseMode')}</p>
                  <div className="speaker-row">
                    <button type="button" className="primary" onClick={() => startSpeaking('phrases')}>
                      {t('enroll.modePhrases')}
                    </button>
                    <button type="button" onClick={() => startSpeaking('free')}>
                      {t('enroll.modeFree')}
                    </button>
                    <button type="button" onClick={cancelEnroll}>
                      {t('action.cancel')}
                    </button>
                  </div>
                </>
              )}
              {enroll.step === 'speaking' && (
                <>
                  <p>{enroll.mode === 'phrases' ? t('enroll.readAloud') : t('enroll.sayThis')}</p>
                  <p className="enroll-phrase" lang={captionLang}>
                    {enroll.mode === 'phrases'
                      ? phraseText(enroll.phrase)
                      : format(APP_LANGS[PHRASE_LANG[captionLang]]['enroll.freeSpeech'])}
                  </p>
                  <progress value={enroll.speech} max={enroll.target} aria-hidden="true" />
                  <p className="speaker-status" role="status">
                    {t('enroll.progress', { seconds: enroll.speech.toFixed(1), target: enroll.target })}
                    {enroll.mode === 'phrases' && enroll.phrase >= PHRASES.length - 1 && ` ${t('enroll.keepTalking')}`}
                  </p>
                  <p className="speaker-status">{t('enroll.hidden')}</p>
                  <div className="speaker-row">
                    {enroll.mode === 'phrases' && (
                      <button type="button" onClick={() => setEnroll({ ...enroll, phrase: enroll.phrase + 1 })}>
                        {t('enroll.nextPhrase')}
                      </button>
                    )}
                    <button type="button" onClick={cancelEnroll}>
                      {t('action.cancel')}
                    </button>
                  </div>
                </>
              )}
              {enroll.step === 'working' && (
                <p className="speaker-status" role="status">
                  {t('enroll.working')}
                </p>
              )}
              {enroll.step === 'done' && (
                <>
                  <p role="status">{t('enroll.done', { name: name(enroll.number) })}</p>
                  <div className="speaker-row">
                    <button type="button" onClick={() => setEnroll(voices.length < MAX_VOICES && listening ? { step: 'consent' } : null)} disabled={!listening || voices.length >= MAX_VOICES}>
                      {t('enroll.addAnother')}
                    </button>
                    <button type="button" onClick={() => setEnroll(null)}>
                      {t('action.close')}
                    </button>
                  </div>
                </>
              )}
              {enroll.step === 'failed' && (
                <>
                  <p role="alert">
                    {enroll.reason === 'tooClose' && enroll.closeTo !== undefined
                      ? t('enroll.failTooClose', { name: name(enroll.closeTo) })
                      : t(`enroll.fail${enroll.reason[0].toUpperCase()}${enroll.reason.slice(1)}` as MessageKey)}
                  </p>
                  <div className="speaker-row">
                    <button type="button" className="primary" onClick={() => setEnroll({ step: 'mode' })} disabled={!listening}>
                      {t('enroll.tryAgain')}
                    </button>
                    <button type="button" onClick={() => setEnroll(null)}>
                      {t('action.close')}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="speaker-row">
            {voices.length > 0 &&
              (confirmEnd ? (
                <>
                  <button type="button" className="danger" onClick={endEvent}>
                    {t('speaker.endEventConfirm')}
                  </button>
                  <button type="button" onClick={() => setConfirmEnd(false)}>
                    {t('action.cancel')}
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirmEnd(true)}>
                  {t('speaker.endEvent')}
                </button>
              ))}
          </div>
          <p className="speaker-status">
            {ms === null ? t('speaker.ready') : t('speaker.speed', { ms: Math.round(ms), percent: Math.round((ms / HOP_MS) * 100) })}
          </p>
        </>
      )}
    </section>
  );
}
