// A temporary way to try live translation (TRANSLATION.md build step 3): an operator switch with a target list, and
// one line of the latest translated sentences under the captions. Build step 4 replaces both with the real interface
// (the language list with sizes and states, two caption areas, and the small-screen rule).
import { useI18n, type MessageKey } from '../i18n';
import { CAPTION_LANGS } from '../tinyasr/protocol';
import type { Word } from '../tinyasr/engine';
import type { LiveSentence } from './live';
import { wordKey } from './sentences';
import type { LiveTranslation } from './useLiveTranslation';

/** How many finished sentences the preview line shows. */
const SHOWN = 2;

export function TranslationControl({ tr, spoken }: { tr: LiveTranslation; spoken: string }) {
  const { t } = useI18n();
  const langName = (l: string) => t(`lang.${l}` as MessageKey);
  const targets = CAPTION_LANGS.filter((l) => l !== spoken);
  let note = '';
  switch (tr.phase) {
    case 'sameLanguage':
      note = t('translation.phase.sameLanguage', { lang: langName(spoken) });
      break;
    case 'unavailable':
      note = t('translation.status.notAvailable');
      break;
    case 'downloading':
      note = t('translation.status.downloading', {
        percent: Math.floor((100 * tr.downloads!.progress!.loaded) / Math.max(1, tr.downloads!.progress!.total)),
      });
      break;
    case 'download-failed': {
      const e = tr.downloads!.error!;
      note = t(`translation.error.${e.reason}` as MessageKey, {
        file: e.file ?? '',
        lang: langName(tr.target),
        mb: ((e.needed ?? 0) / 1e6).toFixed(1),
      });
      break;
    }
    case 'loading':
      note = t('translation.phase.loading');
      break;
    case 'ready':
      note = t('translation.phase.ready');
      break;
    case 'failed': {
      const p = tr.view.problem;
      note =
        p?.kind === 'crashed'
          ? t('translation.phase.crashed')
          : `${t(`error.${p?.kind ?? 'engine'}` as MessageKey, { file: p?.file ?? '' })} ${t('translation.phase.failed')}`;
      break;
    }
  }
  return (
    <div className="translation-control">
      <label className="check">
        <input type="checkbox" checked={tr.on} onChange={(e) => tr.setOn(e.target.checked)} />
        {t('translation.switch')}
      </label>
      {tr.on && (
        <>
          <label className="field">
            <span>{t('translation.target')}</span>
            <select value={tr.target} onChange={(e) => tr.setTarget(e.target.value)}>
              {targets.map((l) => (
                <option key={l} value={l}>
                  {langName(l)}
                </option>
              ))}
            </select>
          </label>
          <span className={tr.phase === 'failed' || tr.phase === 'download-failed' ? 'problem' : 'speaker-status'} role="status">
            {note}
          </span>
          {tr.phase === 'download-failed' && (
            <button type="button" onClick={tr.retryDownload}>
              {t('action.retry')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** The latest translated sentences, with the speaker's name when the captions have one. */
export function TranslationLine({
  tr,
  committed,
  nameOf,
  notSpoken,
}: {
  tr: LiveTranslation;
  committed: readonly Word[];
  nameOf: (w: Word) => string;
  /** The spoken voice's note for a sentence it did not read aloud (VOICE.md V38), if any. */
  notSpoken?: (s: LiveSentence) => string | null;
}) {
  const { t } = useI18n();
  if (!tr.on || tr.phase !== 'ready') return null;
  // Only sentences for the current target: older ones stay in their language and are not shown under a new one.
  const current = tr.view.sentences.filter((s) => s.route === tr.routeKey);
  const sentences = current.filter((s) => s.state !== 'none').slice(-SHOWN);
  const waiting = current.some((s) => s.state === 'waiting' || s.state === 'translating');
  const byKey = new Map(committed.map((w) => [wordKey(w), w]));
  const label = (s: LiveSentence) => {
    const first = byKey.get(s.firstKey);
    return first ? nameOf(first) : '';
  };
  return (
    <section className="translation-line" aria-label={t('translation.areaLabel', { lang: t(`lang.${tr.target}` as MessageKey) })}>
      <p className="translation-badge">{t('translation.automatic')}</p>
      <p className="translation-text" lang={tr.target}>
        {sentences.map((s) => {
          const who = label(s);
          return (
            <span key={s.id} className="translation-sentence">
              {who && <span className="who">{who}</span>}
              {s.state === 'done' ? (
                <>
                  {s.translation}
                  {notSpoken?.(s) && <span className="muted"> ({notSpoken(s)})</span>}
                </>
              ) : s.state === 'skipped' || s.state === 'failed' ? (
                <span className="muted">{t('translation.notTranslated')}</span>
              ) : null}{' '}
            </span>
          );
        })}
        {waiting && <span className="muted translating">{t('translation.translating')}</span>}
      </p>
    </section>
  );
}
