import { describe, expect, it } from 'vitest';
import { applyEvents, emptyCaptions, wordsToText } from '../src/captions/caption-state';

const w = (text: string, extra = {}) => ({ text, start: 0, ...extra });

describe('captions', () => {
  it('partials replace each other; commits append and clear the partial', () => {
    let s = applyEvents(emptyCaptions, [{ type: 'partial', open: [w('Hola')], tail: [w('mun')] }]);
    s = applyEvents(s, [{ type: 'partial', open: [w('Hola')], tail: [w('mundo')] }]);
    expect(wordsToText(s.open)).toBe('Hola');
    expect(wordsToText(s.tail)).toBe('mundo');
    s = applyEvents(s, [{ type: 'commit', words: [w('Hola'), w('mundo.')] }]);
    expect(wordsToText(s.committed)).toBe('Hola mundo.');
    expect(s.open).toEqual([]);
    expect(s.announce).toBe('Hola mundo.');
    s = applyEvents(s, [{ type: 'partial', open: [w('Otra')], tail: [] }]);
    expect(s.announce).toBe('');
  });

  it('keeps only the most recent words', () => {
    const words = Array.from({ length: 50 }, (_, i) => w(`w${i}`));
    const s = applyEvents(emptyCaptions, [{ type: 'commit', words }], 20);
    expect(s.committed.length).toBe(20);
    expect(s.committed[0].text).toBe('w30');
  });

  it('joins words marked join and keeps line breaks', () => {
    expect(wordsToText([w('a'), w('b', { join: true }), w('\n'), w('c')])).toBe('ab\nc');
  });
});
