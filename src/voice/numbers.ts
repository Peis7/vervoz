// Writes numbers, times, dates, prices, percentages and ordinals out as words, for the voice only (VOICE.md V38). The
// captions keep their digits. In our test the voice turned Spanish and Portuguese digits into nonsense, and its own
// number options did not fix it.
//
// A wrong number is worse than silence. When a number cannot be read safely (an ambiguous separator such as "1.250" in
// English or "1,250" in Spanish, a date that could be day/month or month/day, a value out of range), `forVoice` returns
// null and the sentence is skipped and marked. Anything with a digit left at the end is refused the same way.
//
// Known limits: Spanish and Portuguese numbers use the masculine forms ("veintiún personas", "dois pessoas"): the
// gender may be wrong, the number never is. Portuguese is Brazilian (D17).

export type NumberLang = 'es' | 'en' | 'pt';

/** A number that could mean two different things. */
class Unsafe extends Error {}

// ---------- Cardinals ----------

const EN_UNITS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function en99(n: number): string {
  if (n < 20) return EN_UNITS[n];
  return EN_TENS[Math.floor(n / 10)] + (n % 10 ? `-${EN_UNITS[n % 10]}` : '');
}
function en999(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${EN_UNITS[h]} hundred` : '', r ? en99(r) : ''].filter(Boolean).join(' ');
}

const ES_UNITS = [
  'cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
  'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós',
  'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const ES_TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const ES_HUNDREDS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos',
  'novecientos',
];

/** "uno" shortens before a noun, "mil" or "millones": "un", "veintiún", "treinta y un". */
const esShort = (w: string) => w.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');

function es999(n: number, short: boolean): string {
  if (n === 100) return 'cien';
  const h = Math.floor(n / 100);
  const r = n % 100;
  let rest = '';
  if (r) rest = r < 30 ? ES_UNITS[r] : ES_TENS[Math.floor(r / 10)] + (r % 10 ? ` y ${ES_UNITS[r % 10]}` : '');
  if (short) rest = esShort(rest);
  return [h ? ES_HUNDREDS[h] : '', rest].filter(Boolean).join(' ');
}
function esBelowMillion(n: number, short: boolean): string {
  const t = Math.floor(n / 1000);
  const r = n % 1000;
  return [t ? (t === 1 ? 'mil' : `${es999(t, true)} mil`) : '', r ? es999(r, short) : ''].filter(Boolean).join(' ');
}

const PT_UNITS = [
  'zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze',
  'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove',
];
const PT_TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const PT_HUNDREDS = [
  '', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos',
  'novecentos',
];

function pt999(n: number): string {
  if (n === 100) return 'cem';
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(PT_HUNDREDS[h]);
  if (r) parts.push(r < 20 ? PT_UNITS[r] : PT_TENS[Math.floor(r / 10)] + (r % 10 ? ` e ${PT_UNITS[r % 10]}` : ''));
  return parts.join(' e ');
}

/** Whole numbers from 0 to 999 999 999 999. */
export function cardinal(n: number, lang: NumberLang, short = false): string {
  if (!Number.isInteger(n) || n < 0 || n >= 1e12) throw new Unsafe();
  if (n === 0) return lang === 'es' ? 'cero' : lang === 'pt' ? 'zero' : 'zero';
  const b = Math.floor(n / 1e9);
  const m = Math.floor((n % 1e9) / 1e6);
  const t = Math.floor((n % 1e6) / 1e3);
  const r = n % 1e3;
  if (lang === 'en') {
    return [b && `${en999(b)} billion`, m && `${en999(m)} million`, t && `${en999(t)} thousand`, r && en999(r)]
      .filter(Boolean)
      .join(' ');
  }
  if (lang === 'es') {
    // Spanish counts millions up to "mil millones"; a billion (billón) is 10^12.
    const millions = Math.floor(n / 1e6);
    const head = millions ? (millions === 1 ? 'un millón' : `${esBelowMillion(millions, true)} millones`) : '';
    return [head, esBelowMillion(n % 1e6, short)].filter(Boolean).join(' ');
  }
  // Portuguese (Brazil): "e" goes before the last group when it is under 100 or a round hundred.
  const groups: [number, string][] = [];
  if (b) groups.push([b, b === 1 ? 'um bilhão' : `${pt999(b)} bilhões`]);
  if (m) groups.push([m, m === 1 ? 'um milhão' : `${pt999(m)} milhões`]);
  if (t) groups.push([t, t === 1 ? 'mil' : `${pt999(t)} mil`]);
  if (r) groups.push([r, pt999(r)]);
  return groups
    .map(([v, w], i) => (i > 0 && i === groups.length - 1 && (v < 100 || v % 100 === 0) ? `e ${w}` : w))
    .join(' ');
}

/** Each digit on its own, for codes and long numbers: "cero cero siete". */
const digitByDigit = (s: string, lang: NumberLang) =>
  [...s].map((d) => cardinal(Number(d), lang)).join(' ');

// ---------- Ordinals ----------

export function ordinal(n: number, lang: NumberLang, feminine = false, short = false): string {
  if (!Number.isInteger(n) || n < 1) throw new Unsafe();
  if (lang === 'en') {
    if (n >= 1e12) throw new Unsafe();
    const words = cardinal(n, 'en');
    const m = /(.*?)([a-z]+)$/.exec(words)!;
    const irregular: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
    const last = m[2];
    const ord = irregular[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
    return m[1] + ord;
  }
  if (n > 99) throw new Unsafe();
  const es = lang === 'es';
  const units = es
    ? ['', 'primero', 'segundo', 'tercero', 'cuarto', 'quinto', 'sexto', 'séptimo', 'octavo', 'noveno']
    : ['', 'primeiro', 'segundo', 'terceiro', 'quarto', 'quinto', 'sexto', 'sétimo', 'oitavo', 'nono'];
  const tens = es
    ? ['', 'décimo', 'vigésimo', 'trigésimo', 'cuadragésimo', 'quincuagésimo', 'sexagésimo', 'septuagésimo', 'octogésimo', 'nonagésimo']
    : ['', 'décimo', 'vigésimo', 'trigésimo', 'quadragésimo', 'quinquagésimo', 'sexagésimo', 'septuagésimo', 'octogésimo', 'nonagésimo'];
  let words: string;
  const tn = Math.floor(n / 10);
  const u = n % 10;
  if (es && n === 11) words = 'undécimo';
  else if (es && n === 12) words = 'duodécimo';
  else words = [tens[tn], units[u]].filter(Boolean).join(' ');
  if (feminine) words = words.replace(/o\b/g, 'a');
  else if (es && short) words = words.replace(/(primer|tercer)o$/, '$1');
  return words;
}

// ---------- Numbers as written in each language ----------

/**
 * A written number: English groups thousands with commas and uses a decimal point; Spanish and Portuguese group with
 * points and use a decimal comma. "1.250" in English and "1,250" in Spanish could be either, so they are refused.
 */
const NUM: Record<NumberLang, string> = {
  en: String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`,
  es: String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?`,
  pt: String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?`,
};
const DECIMAL_WORD: Record<NumberLang, string> = { en: 'point', es: 'coma', pt: 'vírgula' };

interface Parsed {
  int: string;
  frac: string | null;
}

function parse(s: string, lang: NumberLang): Parsed {
  const group = lang === 'en' ? ',' : '.';
  const dec = lang === 'en' ? '.' : ',';
  const [intPart, frac = null] = s.split(dec);
  // "1.250" (en) or "1,250" (es, pt): thousands in the other style, or a decimal? Either could be meant.
  const other = lang === 'en' ? '.' : ',';
  if (!s.includes(group) && s.includes(other)) {
    const [a, b] = s.split(other);
    if (b.length === 3 && a.length <= 3 && a[0] !== '0') throw new Unsafe();
  }
  return { int: intPart.split(group).join(''), frac };
}

/** A written number as words. */
function numberWords(s: string, lang: NumberLang, short = false): string {
  const { int, frac } = parse(s, lang);
  let words: string;
  if (int.length > 1 && int[0] === '0' && frac === null) words = digitByDigit(int, lang);
  else if (int.length > 12) words = digitByDigit(int, lang);
  else words = cardinal(Number(int), lang, short && frac === null);
  if (frac !== null) {
    const f =
      lang === 'en' || frac.length > 2 || (frac[0] === '0' && frac.length > 1) ? digitByDigit(frac, lang) : cardinal(Number(frac), lang);
    words += ` ${DECIMAL_WORD[lang]} ${f}`;
  }
  return words;
}

// ---------- Money, percent, degrees ----------

type Currency = 'dollar' | 'euro' | 'pound' | 'real';
const CURRENCY_WORDS: Record<Currency, Record<NumberLang, [string, string]>> = {
  dollar: { en: ['dollar', 'dollars'], es: ['dólar', 'dólares'], pt: ['dólar', 'dólares'] },
  euro: { en: ['euro', 'euros'], es: ['euro', 'euros'], pt: ['euro', 'euros'] },
  pound: { en: ['pound', 'pounds'], es: ['libra', 'libras'], pt: ['libra', 'libras'] },
  real: { en: ['real', 'reais'], es: ['real', 'reales'], pt: ['real', 'reais'] },
};
const CENTS: Record<NumberLang, [string, string]> = { en: ['cent', 'cents'], es: ['centavo', 'centavos'], pt: ['centavo', 'centavos'] };
const AND: Record<NumberLang, string> = { en: 'and', es: 'con', pt: 'e' };

const SYMBOL: Record<string, Currency> = { US$: 'dollar', $: 'dollar', '€': 'euro', '£': 'pound', R$: 'real', USD: 'dollar', EUR: 'euro', GBP: 'pound', BRL: 'real' };
const SYMBOLS = String.raw`US\$|R\$|\$|€|£`;
const CODES = 'USD|EUR|GBP|BRL';
const SCALE = String.raw`million|millions|billion|billions|millón|millones|mil millones|milhão|milhões|bilhão|bilhões`;

function money(amount: string, cur: Currency, lang: NumberLang): string {
  const { int, frac } = parse(amount, lang);
  const [one, many] = CURRENCY_WORDS[cur][lang];
  const n = Number(int);
  const whole = `${lang === 'en' ? cardinal(n, lang) : cardinal(n, lang, true)} ${n === 1 ? one : many}`;
  if (frac === null) return whole;
  if (frac.length !== 2) throw new Unsafe();
  const c = Number(frac);
  if (c === 0) return whole;
  const cents = `${lang === 'en' ? cardinal(c, lang) : cardinal(c, lang, true)} ${c === 1 ? CENTS[lang][0] : CENTS[lang][1]}`;
  return `${whole} ${AND[lang]} ${cents}`;
}

/** "1,2 millones de dólares", "1.2 million dollars". */
function moneyScale(amount: string, scale: string, cur: Currency, lang: NumberLang): string {
  const many = CURRENCY_WORDS[cur][lang][1];
  return `${numberWords(amount, lang, true)} ${scale} ${lang === 'en' ? '' : 'de '}${many}`;
}

const PERCENT: Record<NumberLang, string> = { en: 'percent', es: 'por ciento', pt: 'por cento' };
const DEGREES: Record<NumberLang, [string, string]> = { en: ['degree', 'degrees'], es: ['grado', 'grados'], pt: ['grau', 'graus'] };

// ---------- Times and dates ----------

function time(h: number, m: number, lang: NumberLang, suffix: string | undefined): string {
  if (h > 24 || m > 59) throw new Unsafe();
  if (lang === 'en') {
    const hour = cardinal(h, 'en');
    const mins = m === 0 ? (suffix ? '' : " o'clock") : m < 10 ? ` oh ${cardinal(m, 'en')}` : ` ${cardinal(m, 'en')}`;
    const s = suffix ? ` ${suffix.toLowerCase().startsWith('a') ? 'A M' : 'P M'}` : '';
    return `${hour}${mins}${s}`;
  }
  if (lang === 'es') {
    // "la una", "las veintiuna"
    const hour = h === 1 ? 'una' : h === 21 ? 'veintiuna' : cardinal(h, 'es');
    const mins = m === 0 ? ' en punto' : m === 15 ? ' y cuarto' : m === 30 ? ' y media' : ` y ${cardinal(m, 'es')}`;
    return hour + mins;
  }
  const hour = h === 1 ? 'uma' : h === 2 ? 'duas' : h === 21 ? 'vinte e uma' : h === 22 ? 'vinte e duas' : cardinal(h, 'pt');
  const mins = m === 0 ? ' em ponto' : m === 30 ? ' e meia' : ` e ${cardinal(m, 'pt')}`;
  return hour + mins;
}

const MONTHS: Record<NumberLang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
};

/** An English year as people say it: "nineteen ninety-five", "twenty twenty-seven". */
function enYear(y: number): string {
  if (y >= 1100 && y <= 1999) {
    const hi = Math.floor(y / 100);
    const lo = y % 100;
    return `${en99(hi)} ${lo === 0 ? 'hundred' : lo < 10 ? `oh ${EN_UNITS[lo]}` : en99(lo)}`;
  }
  if (y >= 2010 && y <= 2099) return `twenty ${en99(y % 100)}`;
  return cardinal(y, 'en');
}

const year = (y: number, lang: NumberLang) => (lang === 'en' ? enYear(y) : cardinal(y, lang));

function date(d: number, mo: number, y: number | null, lang: NumberLang): string {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) throw new Unsafe();
  const month = MONTHS[lang][mo - 1];
  if (lang === 'en') return `${month} ${ordinal(d, 'en')}${y !== null ? `, ${enYear(y)}` : ''}`;
  const day = lang === 'pt' && d === 1 ? 'primeiro' : cardinal(d, lang);
  return `${day} de ${month}${y !== null ? ` de ${cardinal(y, lang)}` : ''}`;
}

/** A two-digit year means nothing safe to say. */
const fullYear = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  if (s.length !== 4) throw new Unsafe();
  return Number(s);
};

// ---------- The whole sentence ----------

/** Pads a replacement with spaces where it touches a letter, so "5G" becomes "cinco G". */
function pad(words: string, text: string, offset: number, length: number): string {
  const before = text[offset - 1];
  const after = text[offset + length];
  return `${before && /\p{L}/u.test(before) ? ' ' : ''}${words}${after && /\p{L}/u.test(after) ? ' ' : ''}`;
}

/**
 * The sentence with every number written out as words, for the voice only; null when a number cannot be read safely,
 * so the sentence is skipped rather than spoken wrong.
 */
export function forVoice(text: string, lang: NumberLang): string | null {
  const N = NUM[lang];
  try {
    let s = text.replace(/[\u2012\u2013\u2014]/g, '-').replace(/\u00a0|\u202f/g, ' ');

    // A separator in the other language's style could mean either: "2,5" or "1234,5" in English, "2.5" or "1234.5" in
    // Spanish and Portuguese. Times ("3:30") are unaffected.
    const foreign = lang === 'en' ? /\d,\d{1,2}(?!\d)|\d,\d{4,}|\d{4,},\d/ : /\d\.\d{1,2}(?!\d)|\d\.\d{4,}|\d{4,}\.\d/;
    if (foreign.test(s)) return null;

    // Money with a scale: "$1.2 million", "1,2 millones de dólares", "€3 billion".
    s = s.replace(new RegExp(String.raw`(${SYMBOLS})\s?(${N})\s(${SCALE})\b(?:\s(?:de|of)\s(?:dólares|dollars|euros|reais|reales))?`, 'gu'), (_m, sym: string, a: string, sc: string) =>
      moneyScale(a, sc, SYMBOL[sym], lang),
    );
    // Money: "$25", "US$ 25,50", "€1,250", "R$ 30", "25 €", "25 USD".
    s = s.replace(new RegExp(String.raw`(${SYMBOLS})\s?(${N})(?!\d)`, 'gu'), (_m, sym: string, a: string) => money(a, SYMBOL[sym], lang));
    s = s.replace(new RegExp(String.raw`(?<![\d.,])(${N})\s?(€|\$|£|${CODES})(?![\p{L}\d])`, 'gu'), (_m, a: string, sym: string) => money(a, SYMBOL[sym], lang));

    // Percent and degrees.
    s = s.replace(new RegExp(String.raw`(?<![\d.,])(${N})\s?%`, 'gu'), (_m, a: string) => `${numberWords(a, lang)} ${PERCENT[lang]}`);
    s = s.replace(new RegExp(String.raw`(?<![\d.,])(-)?(${N})\s?°\s?([CF])?(?![\p{L}])`, 'gu'), (_m, neg: string | undefined, a: string, scale: string | undefined) => {
      const w = numberWords(a, lang);
      const unit = DEGREES[lang][w === cardinal(1, lang) ? 0 : 1];
      const minus = neg ? `${lang === 'en' ? 'minus' : 'menos'} ` : '';
      return `${minus}${w} ${unit}${scale ? ` ${scale === 'C' ? 'Celsius' : 'Fahrenheit'}` : ''}`;
    });

    // Times: "3:30", "10:00 p.m.", "18h30", "18h".
    /** "p.m." at the end of the sentence also ends it: keep its period. */
    const endDot = (m: string, offset: number, whole: string) => (m.endsWith('.') && offset + m.length === whole.length ? '.' : '');
    s = s.replace(/(?<![\d:.,])(\d{1,2}):(\d{2})(?![\d:])(?:\s?([ap])\.?\s?m\.?(?![\p{L}]))?/giu, (m: string, h: string, mi: string, ap: string | undefined, offset: number, whole: string) =>
      time(Number(h), Number(mi), lang, ap ? `${ap}m` : undefined) + (ap ? endDot(m, offset, whole) : ''),
    );
    if (lang === 'en') {
      s = s.replace(/(?<![\d.,])(\d{1,2})\s?([ap])\.?\s?m\.?(?![\p{L}])/giu, (m: string, h: string, ap: string, offset: number, whole: string) => {
        if (Number(h) > 12 || Number(h) === 0) throw new Unsafe();
        return `${cardinal(Number(h), 'en')} ${ap.toLowerCase() === 'a' ? 'A M' : 'P M'}${endDot(m, offset, whole)}`;
      });
    } else {
      s = s.replace(/(?<![\d.,])(\d{1,2})h(\d{2})?(?![\p{L}\d])/giu, (_m, h: string, m?: string) =>
        m ? time(Number(h), Number(m), lang, undefined) : `${cardinal(Number(h), lang)} ${lang === 'es' ? 'horas' : 'horas'}`,
      );
    }

    // Dates written with slashes: day/month in Spanish and Portuguese; in English only when the order is clear.
    s = s.replace(/(?<![\d/.,])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/gu, (_m, a: string, b: string, y?: string) => {
      const x = Number(a);
      const z = Number(b);
      // Without a year it could also be a fraction ("1/2").
      if (y === undefined) throw new Unsafe();
      const yy = fullYear(y);
      if (lang !== 'en') return date(x, z, yy, lang);
      if (x > 12 && z <= 12) return date(x, z, yy, lang);
      if (z > 12 && x <= 12) return date(z, x, yy, lang);
      if (x === z) return date(x, z, yy, lang);
      throw new Unsafe();
    });

    // Groups joined by hyphens: a range ("10-12", "1990-2000"), or a code or phone number, read digit by digit.
    s = s.replace(/(?<![\d.,-])(\d+)(?:-(\d+))+(?!\d|[.,]\d)/gu, (m) => {
      const parts = m.split('-');
      const [a, b] = parts.map(Number);
      const isYear = (p: string) => p.length === 4 && Number(p) >= 1000 && Number(p) <= 2099;
      const to = lang === 'en' ? 'to' : 'a';
      if (parts.length === 2 && parts.every((p) => p.length <= 2 && p[0] !== '0') && a < b) return `${cardinal(a, lang)} ${to} ${cardinal(b, lang)}`;
      if (parts.length === 2 && parts.every(isYear) && a < b) return `${year(a, lang)} ${to} ${year(b, lang)}`;
      return parts.map((p) => digitByDigit(p, lang)).join(', ');
    });

    if (lang === 'en') {
      const months = MONTHS.en.join('|');
      // "March 15, 2027", "March 15th", "15 March 2027"
      s = s.replace(new RegExp(String.raw`\b(${months})\s(\d{1,2})(?:st|nd|rd|th)?(?:,?\s(\d{4}))?(?!\d)`, 'gu'), (_m, mo: string, d: string, y?: string) =>
        date(Number(d), MONTHS.en.indexOf(mo) + 1, y ? Number(y) : null, 'en'),
      );
      s = s.replace(new RegExp(String.raw`(?<![\d.,])(\d{1,2})(?:st|nd|rd|th)?\s(?:of\s)?(${months})(?:,?\s(\d{4}))?(?!\d)`, 'gu'), (_m, d: string, mo: string, y?: string) =>
        `the ${ordinal(Number(d), 'en')} of ${mo}${y ? `, ${enYear(Number(y))}` : ''}`,
      );
      // A year after "in", "since", "of" and similar words.
      s = s.replace(/\b(in|since|of|by|until|from|year|to|before|after)\s(\d{4})(?!\d|[.,]\d)/giu, (_m, w: string, y: string) => `${w} ${enYear(Number(y))}`);
    }

    // Ordinals: "3rd"; "3.º", "1.ª", "3er", "2do"; "1º", "3ª".
    if (lang === 'en') {
      s = s.replace(/(?<![\d.,])(\d+)(st|nd|rd|th)\b/giu, (_m, n: string) => ordinal(Number(n), 'en'));
    } else {
      s = s.replace(/(?<![\d.,])(\d+)\.?\s?([ºª])/gu, (m: string, n: string, mark: string, offset: number, whole: string) =>
        // "tercer piso": shortened before a noun, as with cardinals.
        ordinal(Number(n), lang, mark === 'ª', lang === 'es' && /^\s+\p{L}/u.test(whole.slice(offset + m.length)) && !/^\s+(de|del|y|o)\b/u.test(whole.slice(offset + m.length))),
      );
      if (lang === 'es') {
        s = s.replace(/(?<![\d.,])(\d+)(er|ro|do|to|vo|no|mo|ra|da|ta|va|na|ma)\b/gu, (_m, n: string, suf: string) =>
          ordinal(Number(n), 'es', suf.endsWith('a'), suf === 'er'),
        );
      }
    }

    // Negative numbers, then every other number.
    s = s.replace(new RegExp(String.raw`(^|[\s(])-(${N})(?![\d])`, 'gu'), (_m, pre: string, a: string) => `${pre}${lang === 'en' ? 'minus' : 'menos'} ${numberWords(a, lang)}`);
    s = s.replace(new RegExp(String.raw`(${N})(?!\d)`, 'gu'), (m: string, a: string, offset: number, whole: string) => {
      // In Spanish, "un" before a noun: "veintiún kilómetros", but "veintiuno de marzo".
      const next = whole.slice(offset + m.length);
      const short = lang === 'es' && /^\s+\p{L}/u.test(next) && !/^\s+(de|del|y|o)\b/u.test(next);
      return pad(numberWords(a, lang, short), whole, offset, m.length);
    });

    if (/\d/.test(s)) return null;
    return s;
  } catch (err) {
    if (err instanceof Unsafe) return null;
    throw err;
  }
}
