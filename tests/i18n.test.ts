import { describe, expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import es from '../src/i18n/es.json';
import pt from '../src/i18n/pt-BR.json';
import { format, pickAppLang } from '../src/i18n';

describe('translations', () => {
  it('every language has exactly the same keys, all non-empty', () => {
    const keys = Object.keys(en).sort();
    for (const m of [es, pt]) {
      expect(Object.keys(m).sort()).toEqual(keys);
      expect(Object.values(m).every((v) => typeof v === 'string' && v.trim() !== '')).toBe(true);
    }
  });

  it('placeholders match across languages', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(ph(es[k]), k).toBe(ph(en[k]));
      expect(ph(pt[k]), k).toBe(ph(en[k]));
    }
  });

  it('picks the app language from the browser, falling back to English', () => {
    expect(pickAppLang(['pt-PT', 'en'])).toBe('pt-BR');
    expect(pickAppLang(['es-MX'])).toBe('es');
    expect(pickAppLang(['de-DE', 'fr'])).toBe('en');
    expect(format('{a} of {b}', { a: 1, b: 2 })).toBe('1 of 2');
  });
});
