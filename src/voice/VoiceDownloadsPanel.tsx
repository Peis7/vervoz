// Voice downloads on the voice test page (VOICE.md build step 3): for the chosen language and voice, what is missing
// and its size, download with progress, cancel or try again, the free space, and the saved packages with Remove.
// Only the chosen language is downloaded. Step 5 builds the real interface on the same parts.
import { useEffect, useState } from 'react';
import { useI18n, type MessageKey } from '../i18n';
import { freeBytes } from '../translation/browser-downloads';
import { ENGINE_PACKAGE, type DownloadManager, type DownloadStatus, type FailReason } from '../translation/downloads';
import { voiceChoice, voicePackages } from './downloads';
import { hasRelaxedSimd, VOICE_FILES, VOICE_LANGS, VOICE_NAMES, type VoiceLang, type VoiceName } from './manifest';

const MB = 1e6;
const mb = (bytes: number) => (bytes / MB).toFixed(1);

const FAIL_KEYS: Record<FailReason, MessageKey> = {
  network: 'translation.error.network',
  offline: 'translation.error.offline',
  http: 'translation.error.http',
  integrity: 'translation.error.integrity',
  space: 'translation.error.space',
};

const PACKAGES = voicePackages(hasRelaxedSimd());
const sizeOf = (id: string) =>
  (PACKAGES.find((p) => p.id === id)?.files ?? []).reduce((n, f) => n + (VOICE_FILES[f.name]?.bytes ?? 0), 0);

interface Props {
  manager: DownloadManager;
  status: DownloadStatus | null;
  lang: VoiceLang;
  voice: VoiceName;
  voiceLabel: (v: VoiceName) => string;
  disabled?: boolean;
}

export function VoiceDownloadsPanel({ manager, status, lang, voice, voiceLabel, disabled }: Props) {
  const { t } = useI18n();
  const [free, setFree] = useState<number | null>(null);

  // Try again by itself when the browser is back online.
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
  const choice = voiceChoice(lang, voice);
  const ids = [ENGINE_PACKAGE, ...choice];
  const known = ids.every((id) => status.packages[id]);
  const states = known ? ids.map((id) => status.packages[id]) : [];
  // A package still stopping after Cancel counts as missing, at its full size.
  const missing = states.reduce((n, s) => n + (s.kind === 'missing' ? s.bytes : s.kind === 'downloading' ? s.total : 0), 0);
  const isCurrent = ids.every((id) => status.wanted.includes(id));
  const downloading = isCurrent && status.progress !== null;
  const failed = isCurrent && status.error !== null;

  let state: string;
  if (!known) state = t('translation.status.notAvailable');
  else if (states.every((s) => s.kind === 'saved')) state = t('translation.status.ready');
  else if (downloading)
    state = t('translation.status.downloading', {
      percent: Math.floor((100 * status.progress!.loaded) / Math.max(1, status.progress!.total)),
    });
  else if (failed || states.some((s) => s.kind === 'failed')) state = t('translation.status.failed');
  else state = t('translation.status.download', { mb: Math.max(0.1, missing / MB).toFixed(1) });

  const packageName = (id: string) => {
    if (id === ENGINE_PACKAGE) return t('vtest.packageEngine');
    const [l, v] = id.split('-') as [VoiceLang, VoiceName | undefined];
    return v ? t('vtest.packageVoice', { voice: voiceLabel(v), lang: langName(l) }) : t('vtest.packageModel', { lang: langName(l) });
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
  // The engine is shared by every language: it is removed only when no language is saved.
  const canRemove = (id: string) =>
    id !== ENGINE_PACKAGE || !VOICE_LANGS.some((l) => status.packages[l]?.kind === 'saved');
  const remove = async (id: string) => {
    await manager.remove(id);
    // A language without its model has no use for its voices.
    if ((VOICE_LANGS as readonly string[]).includes(id)) {
      for (const v of VOICE_NAMES) {
        const vid = `${id}-${v}`;
        if (status.packages[vid]?.kind === 'saved') await manager.remove(vid);
      }
    }
  };

  const error = status.error;
  const errorText = error
    ? t(FAIL_KEYS[error.reason], { file: error.file ?? '', lang: langName(lang), mb: mb(error.needed ?? 0) })
    : null;

  return (
    <section className="downloads" aria-labelledby="vdl-title">
      <h2 id="vdl-title">{t('vtest.downloadsTitle')}</h2>
      <p>
        {t('vtest.choice', { lang: langName(lang), voice: voiceLabel(voice) })}: <strong>{state}</strong>
      </p>
      {downloading && <progress max={status.progress!.total} value={status.progress!.loaded} aria-label={state} />}
      <p className="downloads-actions">
        {known && !downloading && missing > 0 && (
          <button
            type="button"
            className="primary"
            disabled={busy || disabled}
            onClick={() => void (failed ? manager.retry() : manager.want(choice))}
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
        <caption>{t('vtest.savedTitle')}</caption>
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
              <td>{mb(sizeOf(p.id))} MB</td>
              <td>{packageState(p.id)}</td>
              <td>
                {status.packages[p.id]?.kind === 'saved' && canRemove(p.id) && (
                  <button
                    type="button"
                    disabled={busy || disabled}
                    onClick={() => void remove(p.id)}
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
