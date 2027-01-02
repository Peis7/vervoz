// A temporary way to try the spoken translation (VOICE.md build step 4): a switch under the translation control, off
// every time the app opens, with one status line. Build step 5 replaces it with the real interface (voice choice,
// volume, stop button, output choice).
import { useI18n, type MessageKey } from '../i18n';
import type { LiveVoice } from './useLiveVoice';

export function VoicePreviewControl({ voice }: { voice: LiveVoice }) {
  const { t } = useI18n();
  const langName = voice.lang ? t(`lang.${voice.lang}` as MessageKey) : '';
  const voiceName = voice.voice === 'vervoz' ? t('vtest.voiceVervoz') : voice.voice ? t('vtest.voiceModel', { name: voice.voice }) : '';
  let note = '';
  switch (voice.phase) {
    case 'needsTranslation':
      note = t('voice.phase.needsTranslation');
      break;
    case 'unavailable':
      note = t('voice.phase.unavailable', { lang: langName });
      break;
    case 'downloading':
      note = t('translation.status.downloading', {
        percent: Math.floor((100 * voice.downloads!.progress!.loaded) / Math.max(1, voice.downloads!.progress!.total)),
      });
      break;
    case 'download-failed': {
      const e = voice.downloads!.error!;
      note = t(`translation.error.${e.reason}` as MessageKey, { file: e.file ?? '', lang: langName, mb: ((e.needed ?? 0) / 1e6).toFixed(1) });
      break;
    }
    case 'loading':
      note = t('voice.phase.loading');
      break;
    case 'ready':
      note = t('voice.phase.ready', { voice: voiceName, lang: langName });
      break;
    case 'speaking':
      note = t('voice.phase.speaking');
      break;
    case 'behind':
      note = t('voice.phase.behind');
      break;
    case 'failed':
      note =
        voice.problem?.kind === 'crashed'
          ? t('voice.phase.crashed')
          : voice.problem?.kind === 'engine'
            ? t('voice.phase.engine')
            : t(`error.${voice.problem?.kind ?? 'engine'}` as MessageKey, { file: voice.problem?.file ?? '' });
      break;
  }
  const failed = voice.phase === 'failed' || voice.phase === 'download-failed';
  const speaking = voice.phase === 'speaking' || voice.phase === 'behind';
  return (
    <div className="translation-control">
      <label className="check">
        <input type="checkbox" checked={voice.on} onChange={(e) => voice.setOn(e.target.checked)} />
        {t('voice.switch')}
      </label>
      {voice.on && (
        <>
          <span className={failed ? 'problem' : 'speaker-status'} role="status">
            {note}
          </span>
          {speaking && <span className="translation-badge">{t('vtest.aiVoice')}</span>}
          {failed && (
            <button type="button" onClick={voice.retry}>
              {t('action.retry')}
            </button>
          )}
          {voice.voice === 'alba' && voice.phase !== 'needsTranslation' && <span className="speaker-status">{t('voice.vervozMissing')}</span>}
          <p className="vtest-warning">{t('vtest.headphones')}</p>
        </>
      )}
    </div>
  );
}
