import { describe, expect, it } from 'vitest';
import type { AsrEvent, Word } from '../src/tinyasr/engine';
import { LiveTranslator, MAX_WAITING_SECONDS, KEEP_SENTENCES, type LiveView } from '../src/translation/live';
import type { FromTranslation, ToTranslation } from '../src/translation/protocol';
import { MAX_WORDS, SentenceSplitter, hasWords, sentenceText } from '../src/translation/sentences';

let clock = 0;
const w = (text: string, gap = 0.3, extra: Partial<Word> = {}): Word => {
  clock += gap;
  return { text, start: clock, startSample: Math.round(clock * 16000), ...extra };
};
const commit = (...words: Word[]): AsrEvent => ({ type: 'commit', words });
const texts = (s: Word[][]) => s.map(sentenceText);

describe('finished sentences', () => {
  it('end at sentence punctuation in committed words, and at eou', () => {
    const sp = new SentenceSplitter();
    expect(texts(sp.push([commit(w('Hola'), w('a'), w('todos.'), w('¿Cómo'))]))).toEqual(['Hola a todos.']);
    expect(sp.pending).toBe(1);
    expect(texts(sp.push([commit(w('están?'))]))).toEqual(['¿Cómo están?']);
    expect(texts(sp.push([commit(w('bueno'), w('pues')), { type: 'eou', at: clock, p: 0.9 }]))).toEqual(['bueno pues']);
    expect(sp.push([{ type: 'eou', at: clock, p: 0.9 }])).toEqual([]);
  });

  it('never use words that can still change', () => {
    const sp = new SentenceSplitter();
    const out = sp.push([{ type: 'partial', open: [w('Esto'), w('cambia.')], tail: [w('aún')] }, { type: 'eou', at: 1, p: 1 }]);
    expect(out).toEqual([]);
    expect(sp.pending).toBe(0);
  });

  it(`cut a run of ${MAX_WORDS} words at its longest pause between word starts`, () => {
    const sp = new SentenceSplitter();
    const words = Array.from({ length: MAX_WORDS }, (_, i) => w(`p${i}`, i === 14 ? 1.5 : 0.3));
    const out = sp.push([commit(...words)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(14);
    expect(sp.pending).toBe(MAX_WORDS - 14);
  });

  it('end where the settled speaker name changes, and translate before a name is known', () => {
    const sp = new SentenceSplitter();
    const a = [w('yo'), w('digo'), w('que')];
    const b = [w('no'), w('creo')];
    sp.push([commit(...a, ...b)]);
    // Names are settled later, on the caption state's words.
    const labelled = [...a.map((x) => ({ ...x, speaker: 1 })), ...b.map((x) => ({ ...x, speaker: 2 }))];
    expect(texts(sp.relabel(labelled))).toEqual(['yo digo que']);
    expect(texts(sp.flush())).toEqual(['no creo']);
  });

  it('drop unfinished words when the paragraph model replaces the text, and skip line breaks', () => {
    const sp = new SentenceSplitter();
    sp.push([commit(w('uno'), w('\n'), w('dos'))]);
    sp.push([{ type: 'replace', words: [] }]);
    expect(sp.pending).toBe(0);
  });

  it('text with only symbols has nothing to translate', () => {
    expect(hasWords('… ¿?')).toBe(false);
    expect(hasWords('¿Sí?')).toBe(true);
    expect(hasWords('15')).toBe(true);
  });
});

/** A fake translation worker: answers `init` and `load` at once, and translations when `answer` is called. */
function fakeWorkers() {
  const workers: { sent: ToTranslation[]; reply: (m: FromTranslation) => void; crash: () => void; terminated: boolean }[] = [];
  const factory = (onMessage: (m: FromTranslation) => void, onCrash: () => void) => {
    const rec = { sent: [] as ToTranslation[], reply: onMessage, crash: onCrash, terminated: false };
    workers.push(rec);
    return {
      post(m: ToTranslation) {
        rec.sent.push(m);
        if (m.type === 'init') queueMicrotask(() => onMessage({ type: 'ready', engine: { readMs: 1, buildMs: 1, bytes: 1 } }));
        if (m.type === 'load') queueMicrotask(() => onMessage({ type: 'loaded', route: m.route, timings: {} }));
      },
      terminate() {
        rec.terminated = true;
      },
    };
  };
  const last = () => workers[workers.length - 1];
  const translating = () => last().sent.filter((m): m is Extract<ToTranslation, { type: 'translate' }> => m.type === 'translate');
  return { factory, workers, last, translating };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const sentence = (text: string, seconds = 2): Word[] => {
  const parts = text.split(' ');
  return parts.map((p, i) => w(p, i === 0 ? 1 : seconds / Math.max(1, parts.length - 1)));
};

describe('live translation', () => {
  async function started() {
    const fw = fakeWorkers();
    let view!: LiveView;
    const lt = new LiveTranslator(fw.factory, (v) => (view = v));
    lt.start(['es-en']);
    await settle();
    return { fw, lt, view: () => view };
  }

  it('translates one sentence at a time and keeps each translation with its sentence', async () => {
    const { fw, lt, view } = await started();
    expect(view().status).toBe('ready');
    lt.add(sentence('Hola a todos.'));
    lt.add(sentence('Gracias.'));
    expect(fw.translating().map((m) => m.text)).toEqual(['Hola a todos.']);
    const [first] = fw.translating();
    fw.last().reply({ type: 'result', id: first.id, text: 'Hello everyone.', ms: 30 });
    expect(fw.translating().map((m) => m.text)).toEqual(['Hola a todos.', 'Gracias.']);
    fw.last().reply({ type: 'result', id: fw.translating()[1].id, text: 'Thank you.', ms: 20 });
    expect(view().sentences.map((s) => [s.text, s.state, s.translation])).toEqual([
      ['Hola a todos.', 'done', 'Hello everyone.'],
      ['Gracias.', 'done', 'Thank you.'],
    ]);
  });

  it('does not translate symbols only', async () => {
    const { fw, lt, view } = await started();
    lt.add([w('…')]);
    expect(view().sentences[0].state).toBe('none');
    expect(fw.translating()).toEqual([]);
  });

  it(`skips the oldest waiting sentences past ${MAX_WAITING_SECONDS} s of speech, and marks them`, async () => {
    const { fw, lt, view } = await started();
    for (let i = 0; i < 6; i++) lt.add(sentence(`frase número ${i}.`, 3));
    const states = view().sentences.map((s) => s.state);
    expect(states[0]).toBe('translating');
    expect(states.filter((s) => s === 'skipped').length).toBeGreaterThan(0);
    const waitingSeconds = view()
      .sentences.filter((s) => s.state === 'waiting')
      .reduce((n, s) => n + s.seconds, 0);
    expect(waitingSeconds).toBeLessThanOrEqual(MAX_WAITING_SECONDS);
    // Skipped ones are the oldest.
    expect(states.slice(1, 1 + states.filter((s) => s === 'skipped').length).every((s) => s === 'skipped')).toBe(true);
    expect(fw.translating()).toHaveLength(1);
  });

  it('a late translation for a sentence that left the screen is dropped', async () => {
    const { fw, lt, view } = await started();
    lt.add(sentence('primera.'));
    const id = fw.translating()[0].id;
    lt.clear();
    fw.last().reply({ type: 'result', id, text: 'first.', ms: 1 });
    expect(view().sentences).toEqual([]);
    for (let i = 0; i < KEEP_SENTENCES + 5; i++) lt.add([w('…')]);
    expect(view().sentences).toHaveLength(KEEP_SENTENCES);
  });

  it('a new target restarts the worker and forgets the waiting sentences', async () => {
    const { fw, lt, view } = await started();
    lt.add(sentence('uno.'));
    fw.last().reply({ type: 'result', id: fw.translating()[0].id, text: 'one.', ms: 1 });
    lt.add(sentence('dos.'));
    lt.add(sentence('tres.'));
    const before = fw.last();
    lt.start(['es-en', 'en-pt']);
    expect(before.terminated).toBe(true);
    expect(view().sentences.map((s) => [s.text, s.route])).toEqual([['uno.', 'es-en']]);
    await settle();
    expect(fw.last().sent.find((m) => m.type === 'load')).toEqual({ type: 'load', route: ['es-en', 'en-pt'] });
    lt.add(sentence('cuatro.'));
    expect(fw.translating().map((m) => m.text)).toEqual(['cuatro.']);
    expect(view().sentences.at(-1)!.route).toBe('es-en+en-pt');
  });

  it('restarts a crashed worker once and carries on; a second crash turns translation off', async () => {
    const { fw, lt, view } = await started();
    lt.add(sentence('uno.'));
    fw.last().crash();
    expect(fw.workers).toHaveLength(2);
    await settle();
    // The sentence that was in translation is sent again to the new worker.
    expect(fw.translating().map((m) => m.text)).toEqual(['uno.']);
    fw.last().reply({ type: 'error', kind: 'translate', id: fw.translating()[0].id, detail: 'Error' });
    expect(view().status).toBe('failed');
    expect(view().problem).toEqual({ kind: 'crashed' });
    expect(fw.last().terminated).toBe(true);
    lt.add(sentence('dos.'));
    expect(view().sentences.map((s) => s.state)).toEqual(['failed']);
  });

  it('a refused or missing file stops translation without a restart', async () => {
    const fw = fakeWorkers();
    let view!: LiveView;
    const lt = new LiveTranslator(fw.factory, (v) => (view = v));
    lt.start(['es-en']);
    fw.last().reply({ type: 'error', kind: 'missing', file: 'model.esen.intgemm.alphas.bin.gz', detail: 'x' });
    expect(fw.workers).toHaveLength(1);
    expect(view.status).toBe('failed');
    expect(view.problem).toEqual({ kind: 'missing', file: 'model.esen.intgemm.alphas.bin.gz' });
  });

  it('messages from a replaced worker are ignored', async () => {
    const { fw, lt, view } = await started();
    lt.add(sentence('uno.'));
    const old = fw.last();
    const id = fw.translating()[0].id;
    lt.start(['es-en']);
    old.reply({ type: 'result', id, text: 'stale', ms: 1 });
    expect(view().sentences.every((s) => s.translation !== 'stale')).toBe(true);
  });
});
