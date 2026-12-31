// Operator controls for the level gate: calibration, an on/off switch, a sensitivity slider and a level meter.
// It receives only numbers from the worker (frame levels and the gate state), never audio. Nothing is saved: a new
// room is calibrated again.
import { useEffect, useRef, useState } from 'react';
import { SPEECH_WAIT_SECONDS, calibrate, speechOnsetDb, type Calibration } from '../audio/gate';
import { useI18n } from '../i18n';
import type { FromWorker, ToWorker } from '../tinyasr/protocol';

const CAL_SECONDS = 3;
const FRAMES_PER_SECOND = 100;
const METER_MIN_DB = -80;
const SENSITIVITY_RANGE = 12;

type CalStep =
  | { step: 'room'; frames: number[] }
  /** onsetDb: measuring starts at the first frame this loud; waited: frames heard before that. */
  | { step: 'speech'; frames: number[]; onsetDb: number; waited: number }
  | null;

interface Props {
  worker: Worker;
  listening: boolean;
}

export function GatePanel({ worker, listening }: Props) {
  const { t } = useI18n();
  const [cal, setCal] = useState<Calibration | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [sensitivity, setSensitivity] = useState(0);
  const [calStep, setCalStep] = useState<'room' | 'waiting' | 'speech' | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [level, setLevel] = useState<{ db: number; open: boolean }>({ db: METER_MIN_DB, open: false });

  const calRef = useRef<CalStep>(null);
  const roomRef = useRef<number[]>([]);
  const latest = useRef({ db: METER_MIN_DB, open: false, fresh: false });

  // Levels from the worker: the meter redraws at most once per animation frame.
  useEffect(() => {
    let raf = 0;
    const onMessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type !== 'level') return;
      const c = calRef.current;
      if (c) collect(c, m.frames);
      const db = m.frames.length ? Math.max(...m.frames) : METER_MIN_DB;
      latest.current = { db, open: m.open, fresh: true };
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (latest.current.fresh) {
            latest.current.fresh = false;
            setLevel({ db: latest.current.db, open: latest.current.open });
          }
        });
      }
    };
    worker.addEventListener('message', onMessage);
    return () => {
      worker.removeEventListener('message', onMessage);
      cancelAnimationFrame(raf);
    };
  }, [worker]);

  const collect = (c: NonNullable<CalStep>, frames: number[]) => {
    const need = CAL_SECONDS * FRAMES_PER_SECOND;
    if (c.step === 'speech' && c.frames.length === 0) {
      // Wait for the speaker to start: the countdown begins at their first clearly louder frame.
      const at = frames.findIndex((db) => db >= c.onsetDb);
      if (at < 0 && (c.waited += frames.length) < SPEECH_WAIT_SECONDS * FRAMES_PER_SECOND) return;
      frames = at < 0 ? frames : frames.slice(at);
      setCalStep('speech');
    }
    c.frames.push(...frames);
    setSecondsLeft(Math.max(1, Math.ceil((need - c.frames.length) / FRAMES_PER_SECOND)));
    if (c.frames.length < need) return;
    if (c.step === 'room') {
      roomRef.current = c.frames;
      calRef.current = { step: 'speech', frames: [], onsetDb: speechOnsetDb(c.frames), waited: 0 };
      setCalStep('waiting');
      setSecondsLeft(CAL_SECONDS);
    } else {
      const result = calibrate(roomRef.current, c.frames);
      roomRef.current = [];
      calRef.current = null;
      setCalStep(null);
      setCal(result);
      // Turned on only when the speaker is clearly louder than the room; otherwise the operator decides.
      setEnabled(result.separated);
    }
  };

  // The gate's settings follow the calibration, the switch and the slider.
  useEffect(() => {
    const msg: ToWorker = cal
      ? {
          type: 'gate',
          settings: { enabled, openDb: cal.thresholdDb - sensitivity, hysteresisDb: cal.hysteresisDb },
        }
      : { type: 'gate', settings: { enabled: false } };
    worker.postMessage(msg);
  }, [worker, cal, enabled, sensitivity]);

  // Calibration needs the microphone: stopping cancels it.
  useEffect(() => {
    if (!listening) cancelCalibration();
  }, [listening]);

  const startCalibration = () => {
    roomRef.current = [];
    calRef.current = { step: 'room', frames: [] };
    setCalStep('room');
    setSecondsLeft(CAL_SECONDS);
  };
  const cancelCalibration = () => {
    roomRef.current = [];
    calRef.current = null;
    setCalStep(null);
  };

  const thresholdDb = cal ? cal.thresholdDb - sensitivity : null;
  const pct = (db: number) => `${Math.min(100, Math.max(0, ((db - METER_MIN_DB) / -METER_MIN_DB) * 100))}%`;
  const gateOn = !!cal && enabled;
  const fmt = (db: number) => db.toFixed(0);
  const gateWord = !gateOn ? t('gate.off') : level.open ? t('gate.open') : t('gate.closed');

  return (
    <section className="gate" aria-labelledby="gate-title">
      <h2 id="gate-title" className="gate-title">
        {t('gate.title')}
      </h2>

      <div className="gate-row">
        {calStep ? (
          <button type="button" onClick={cancelCalibration}>
            {t('action.cancel')}
          </button>
        ) : (
          <button type="button" onClick={startCalibration} disabled={!listening}>
            {t('gate.calibrate')}
          </button>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!cal}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          {t('gate.enable')}
        </label>
        <label className="field slider">
          <span>{t('gate.sensitivity')}</span>
          <input
            type="range"
            min={-SENSITIVITY_RANGE}
            max={SENSITIVITY_RANGE}
            step={1}
            value={sensitivity}
            disabled={!cal}
            aria-valuetext={thresholdDb !== null ? t('gate.threshold', { db: fmt(thresholdDb) }) : undefined}
            onChange={(e) => setSensitivity(Number(e.target.value))}
          />
        </label>
      </div>

      <div className="meter-row">
        <div className="meter" aria-hidden="true">
          <div className={`meter-fill${gateOn && level.open ? ' open' : ''}`} style={{ width: pct(level.db) }} />
          {thresholdDb !== null && gateOn && <div className="meter-mark" style={{ left: pct(thresholdDb) }} />}
        </div>
        <span className={`gate-state${gateOn ? (level.open ? ' open' : ' closed') : ''}`}>
          <span className="gate-dot" aria-hidden="true" />
          {gateWord}
        </span>
        <span className="meter-text">
          {listening ? t('meter.level', { db: fmt(Math.max(level.db, METER_MIN_DB)) }) : ''}
          {thresholdDb !== null && gateOn ? ` · ${t('gate.threshold', { db: fmt(thresholdDb) })}` : ''}
        </span>
      </div>

      <p className="gate-help" role="status">
        {calStep === 'room'
          ? t('gate.calRoom', { seconds: secondsLeft })
          : calStep === 'waiting'
            ? t('gate.calWaiting')
            : calStep === 'speech'
              ? t('gate.calSpeech', { seconds: secondsLeft })
            : cal
              ? t('gate.calDone', { room: fmt(cal.roomDb), speech: fmt(cal.speechDb), threshold: fmt(cal.thresholdDb) })
              : listening
                ? t('gate.notCalibrated')
                : t('gate.needsListening')}
      </p>
      {cal && !cal.separated && !calStep && (
        <p className="warning" role="alert">
          {t('gate.calWeak')}
        </p>
      )}
    </section>
  );
}
