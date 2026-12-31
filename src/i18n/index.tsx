import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import en from './en.json';
import es from './es.json';
import ptBR from './pt-BR.json';

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;

export const APP_LANGS = { es, en, 'pt-BR': ptBR } as const satisfies Record<string, Messages>;
export type AppLang = keyof typeof APP_LANGS;

/** Each app language's name in that language, for the switcher. */
export const APP_LANG_NAMES: Record<AppLang, string> = { es: 'Español', en: 'English', 'pt-BR': 'Português (Brasil)' };

/** The first browser language we have, matching by base language (pt-PT gets pt-BR); else English. */
export function pickAppLang(preferred: readonly string[]): AppLang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'es') return 'es';
    if (base === 'en') return 'en';
    if (base === 'pt') return 'pt-BR';
  }
  return 'en';
}

export function format(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

const I18nContext = createContext<{ lang: AppLang; setLang: (l: AppLang) => void; t: T } | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<AppLang>(() => pickAppLang(navigator.languages ?? [navigator.language]));
  const value = useMemo(() => {
    const messages: Messages = APP_LANGS[lang];
    const t: T = (key, vars) => format(messages[key] ?? en[key], vars);
    document.documentElement.lang = lang;
    return { lang, setLang, t };
  }, [lang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const v = useContext(I18nContext);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}
