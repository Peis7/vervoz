// Translation downloads (TRANSLATION.md build step 2): choose a spoken language and a target, see what is missing and
// its size, download it with progress, cancel or try again, see the free space, and remove saved packages. Only what
// the pair still needs is downloaded. Step 4 builds the real interface on the same parts.
import { useEffect, useState } from 'react';
import { useI18n, type MessageKey } from '../i18n';
import { CAPTION_LANGS, type CaptionLang } from '../tinyasr/protocol';
import { freeBytes } from './browser-downloads';
import { ENGINE_PACKAGE, type DownloadManager, type DownloadStatus, type FailReason } from './downloads';
import { PACKAGES, TRANSLATION_FILES, route } from './manifest';

const MB = 1e6;
const mb = (bytes: number) => (bytes / MB).toFixed(1);

const FAIL_KEYS: Record<FailReason, MessageKey> = {
  network: 'translation.error.network',
  offline: 'translation.error.offline',
  http: 'translation.error.http',
  integrity: 'translation.error.integrity',
  space: 'translation.error.space',
};

/** The directions a pair needs, or null when the list lacks one. */
export const pairRoute = (from: string, to: string): string[] | null => route(from, to)?.map((d) => d.id) ?? null;

export function DownloadsPanel({ manager, status }: { manager: DownloadManager; status: DownloadStatus | null }) {
  const { t } = useI18n();
  const [spoken, setSpoken] = useState<CaptionLang>('es');
  const [target, setTarget] = useState<CaptionLang>('en');
  const [free, setFree] = useState<number | null>(null);

  // Retry by itself when the browser is back online.
  useEffect(() => {
    const onOnline = () => {
      const r = manager.status().error?.reason;
      if (r === 'network' || r === 'offline') void manager.retry();
    };
    addEventListener('online', onOnline);
    return () => removeEventListener('online', onOnline);
  }, [manager]);

  const savedCount = status ? Object.values(status.packages).filter((p) => p.kind === 'saved').length : 0;
  const busy = !!status?.progress;
  useEffect(() => {
    if (!busy) void freeBytes().then(setFree);
  }, [savedCount, busy]);

  if (!status) return null;

  const langName = (l: string) => t(`lang.${l}` as MessageKey);
  const targets = CAPTION_LANGS.filter((l) => l !== spoken);
  const chosenTarget = targets.includes(target) ? target : targets[0];
  const dirs = pairRoute(spoken, chosenTarget);
  const ids = dirs ? [ENGINE_PACKAGE, ...dirs] : [];
  const states = ids.map((id) => status.packages[id]);
  // A package still stopping after Cancel counts as missing, at its full size.
  const missing = states.reduce((n, s) => n + (s.kind === 'missing' ? s.bytes : s.kind === 'downloading' ? s.total : 0), 0);
  const isCurrent = dirs !== null && ids.every((id) => status.wanted.includes(id));
  const downloading = isCurrent && status.progress !== null;
  const failed = isCurrent && status.error !== null;

  let pairState: string;
  if (!dirs) pairState = t('translation.status.notAvailable');
  else if (states.every((s) => s.kind === 'saved')) pairState = t('translation.status.ready');
  else if (downloading)
    pairState = t('translation.status.downloading', {
      percent: Math.floor((100 * status.progress!.loaded) / Math.max(1, status.progress!.total)),
    });
  else if (failed || states.some((s) => s.kind === 'failed')) pairState = t('translation.status.failed');
  else pairState = t('translation.status.download', { mb: Math.max(0.1, missing / MB).toFixed(1) });

  const packageName = (id: string) => {
    if (id === ENGINE_PACKAGE) return t('translation.engine');
    const [from, to] = id.split('-');
    return `${langName(from)} → ${langName(to)}`;
  };
  const packageState = (id: string) => {
    const s = status.packages[id];
    switch (s.kind) {
      case 'saved':
        return t('translation.saved');
      case 'missing':
        return t('translation.notSaved');
      case 'downloading':
        return t('translation.status.downloading', { percent: Math.floor((100 * s.loaded) / Math.max(1, s.total)) });
      case 'failed':
        return t('translation.status.failed');
    }
  };

  const error = status.error;
  const errorText = error
    ? t(FAIL_KEYS[error.reason], {
        file: error.file ?? '',
        lang: langName(chosenTarget),
        mb: mb(error.needed ?? 0),
      })
    : null;

  return (
    <section className="downloads" aria-labelledby="dl-title">
      <h2 id="dl-title">{t('translation.downloadsTitle')}</h2>
      <div className="controls">
        <label className="field">
          <span>{t('translation.spoken')}</span>
          <select value={spoken} onChange={(e) => setSpoken(e.target.value as CaptionLang)} disabled={busy}>
            {CAPTION_LANGS.map((l) => (
              <option key={l} value={l}>
                {langName(l)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t('translation.target')}</span>
          <select value={chosenTarget} onChange={(e) => setTarget(e.target.value as CaptionLang)} disabled={busy}>
            {targets.map((l) => (
              <option key={l} value={l}>
                {langName(l)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        <strong>{pairState}</strong>
        {dirs && dirs.length === 2 && ` · ${t('translation.throughEnglish')}`}
      </p>
      {downloading && (
        <progress max={status.progress!.total} value={status.progress!.loaded} aria-label={pairState} />
      )}
      <p className="downloads-actions">
        {dirs && !downloading && missing > 0 && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void (failed ? manager.retry() : manager.want(dirs))}
          >
            {failed ? t('action.retry') : t('translation.status.download', { mb: Math.max(0.1, missing / MB).toFixed(1) })}
          </button>
        )}
        {downloading && (
          <button type="button" onClick={() => void manager.cancel()}>
            {t('translation.cancel')}
          </button>
        )}
      </p>
      <p role="status">{status.retryIn !== null && t('translation.retrying', { seconds: status.retryIn })}</p>
      {errorText && (
        <p className="problem" role="alert">
          {errorText}
        </p>
      )}
      <p>{free === null ? t('translation.freeUnknown') : t('translation.free', { mb: mb(free) })}</p>
      <table>
        <caption>{t('translation.savedTitle')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('translation.package')}</th>
            <th scope="col">{t('ttest.colSize')}</th>
            <th scope="col">{t('translation.state')}</th>
            <th scope="col">
              <span className="sr-only">{t('translation.remove')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {PACKAGES.map((p) => (
            <tr key={p.id}>
              <th scope="row">{packageName(p.id)}</th>
              <td>{mb(totalBytes(p.id))} MB</td>
              <td>{packageState(p.id)}</td>
              <td>
                {status.packages[p.id].kind === 'saved' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void manager.remove(p.id)}
                    aria-label={t('translation.removeNamed', { name: packageName(p.id) })}
                  >
                    {t('translation.remove')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The size of a package, from the approved list. */
const totalBytes = (id: string): number =>
  (PACKAGES.find((p) => p.id === id)?.files ?? []).reduce((n, f) => n + (TRANSLATION_FILES[f.name]?.bytes ?? 0), 0);
