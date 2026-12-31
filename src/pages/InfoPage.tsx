import { useEffect, useRef } from 'react';
import { useI18n, type MessageKey } from '../i18n';

export type InfoKind = 'privacy' | 'about';

interface Section {
  title?: MessageKey;
  paragraphs: { key: MessageKey; href?: string }[];
}

const PAGES: Record<InfoKind, { title: MessageKey; sections: Section[] }> = {
  privacy: {
    title: 'privacy.title',
    sections: [
      { title: 'privacy.soundTitle', paragraphs: [{ key: 'privacy.sound1' }, { key: 'privacy.sound2' }] },
      { title: 'privacy.captionsTitle', paragraphs: [{ key: 'privacy.captions1' }] },
      {
        title: 'privacy.voiceTitle',
        paragraphs: [{ key: 'privacy.voice1' }, { key: 'privacy.voice2' }, { key: 'privacy.voice3' }, { key: 'privacy.voice4' }],
      },
      { title: 'privacy.downloadsTitle', paragraphs: [{ key: 'privacy.downloads1' }] },
    ],
  },
  about: {
    title: 'about.title',
    sections: [
      { paragraphs: [{ key: 'about.intro' }] },
      {
        title: 'about.creditsTitle',
        paragraphs: [
          { key: 'about.tinyasr', href: 'https://github.com/dkaraush/tinyasr' },
          { key: 'about.silero', href: 'https://github.com/snakers4/silero-vad' },
          { key: 'about.campplus', href: 'https://github.com/modelscope/3D-Speaker' },
          { key: 'about.ort', href: 'https://github.com/microsoft/onnxruntime' },
        ],
      },
      { paragraphs: [{ key: 'about.independent' }] },
    ],
  },
};

/** The privacy and About pages, over the app. Escape or Close returns to it. Everything is in the translation files. */
export function InfoPage({ kind, onClose }: { kind: InfoKind; onClose: () => void }) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const page = PAGES[kind];

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      back?.focus();
    };
  }, [kind, onClose]);

  return (
    <div className="info-backdrop">
      <section className="info" role="dialog" aria-modal="true" aria-labelledby="info-title">
        <h2 id="info-title" ref={heading} tabIndex={-1}>
          {t(page.title)}
        </h2>
        {page.sections.map((s, i) => (
          <div key={i}>
            {s.title && <h3>{t(s.title)}</h3>}
            {s.paragraphs.map((p) => (
              <p key={p.key}>
                {p.href ? (
                  <a href={p.href} target="_blank" rel="noreferrer">
                    {t(p.key)}
                  </a>
                ) : (
                  t(p.key)
                )}
              </p>
            ))}
          </div>
        ))}
        <button type="button" className="primary" onClick={onClose}>
          {t('action.close')}
        </button>
      </section>
    </div>
  );
}
