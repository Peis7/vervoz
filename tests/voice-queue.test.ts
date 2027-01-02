import { describe, expect, it } from 'vitest';
import { VoiceQueue, type QueueView, type Speaker } from '../src/voice/queue';

/** A speaker that finishes a sentence only when told to. */
function fakeSpeaker() {
  const spoken: string[] = [];
  let finish: (() => void) | null = null;
  let fail: ((e: Error) => void) | null = null;
  let stops = 0;
  const speaker: Speaker = {
    speak: (text) =>
      new Promise<void>((resolve, reject) => {
        spoken.push(text);
        finish = resolve;
        fail = reject;
      }),
    stop: () => {
      stops++;
      finish?.();
    },
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return {
    speaker,
    spoken,
    stops: () => stops,
    end: async () => {
      const f = finish;
      finish = null;
      f?.();
      await tick();
    },
    crash: async () => {
      fail?.(new Error('engine'));
      await tick();
    },
    tick,
  };
}

const short = (n: number) => `Sentence number ${['one', 'two', 'three', 'four', 'five', 'six'][n - 1]}.`;

describe('voice queue', () => {
  it('speaks finished sentences in order, one at a time', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'en');
    q.add('a', short(1));
    q.add('b', short(2));
    await f.tick();
    expect(f.spoken).toEqual([short(1)]);
    await f.end();
    expect(f.spoken).toEqual([short(1), short(2)]);
    await f.end();
    expect(q.view().state).toBe('idle');
  });

  it('skips the oldest waiting sentences when more than two wait, and never cuts the one being spoken', async () => {
    const f = fakeSpeaker();
    const views: QueueView[] = [];
    const q = new VoiceQueue(f.speaker, 'en', (v) => views.push(v));
    q.add('1', short(1)); // speaking
    await f.tick();
    for (const k of ['2', '3', '4', '5']) q.add(k, short(Number(k)));
    expect(q.view().skipped).toEqual(['2', '3']);
    expect(q.view().state).toBe('behind');
    expect(f.stops()).toBe(0);
    await f.end();
    await f.end();
    await f.end();
    expect(f.spoken).toEqual([short(1), short(4), short(5)]);
    expect(q.view().state).toBe('idle');
    expect(views.some((v) => v.state === 'behind')).toBe(true);
  });

  it('skips when more than 10 seconds of speech wait, keeping the newest', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'en');
    q.add('now', short(1));
    await f.tick();
    const long = Array.from({ length: 20 }, () => 'word').join(' ') + '.'; // 8 s
    q.add('a', long);
    q.add('b', long); // 16 s waiting: 'a' goes
    expect(q.view().skipped).toEqual(['a']);
    const veryLong = Array.from({ length: 40 }, () => 'word').join(' ') + '.'; // 16 s alone
    q.add('c', veryLong);
    expect(q.view().skipped).toEqual(['a', 'b']);
    await f.end();
    expect(f.spoken[1]).toBe(veryLong);
  });

  it('speaks a sentence only once, even if it comes again (V35)', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'en');
    q.add('s1', short(1));
    q.add('s1', 'A corrected translation.');
    await f.end();
    await f.end();
    expect(f.spoken).toEqual([short(1)]);
  });

  it('never speaks the sentences it was told to ignore', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'en');
    q.ignore(['old1', 'old2']);
    q.add('old1', short(1));
    q.add('new', short(2));
    await f.end();
    expect(f.spoken).toEqual([short(2)]);
  });

  it('writes numbers out for the voice only, and skips a sentence whose number is unclear (V38)', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'es');
    q.add('price', 'La entrada cuesta 25 dólares.');
    await f.tick();
    expect(f.spoken).toEqual(['La entrada cuesta veinticinco dólares.']);
    q.add('unclear', 'Reunimos 1,250 euros.');
    expect(q.view().unspeakable).toEqual(['unclear']);
    await f.end();
    expect(f.spoken).toHaveLength(1);
  });

  it('stops at once and empties the queue (V37)', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'en');
    q.add('1', short(1));
    q.add('2', short(2));
    await f.tick();
    q.stop();
    expect(f.stops()).toBe(1);
    expect(q.view()).toMatchObject({ state: 'idle', speaking: null });
    await f.tick();
    expect(f.spoken).toEqual([short(1)]);
    // It starts again with new sentences; old ones stay spoken.
    q.add('1', short(1));
    q.add('3', short(3));
    await f.tick();
    expect(f.spoken).toEqual([short(1), short(3)]);
  });

  it('reports an engine failure and empties the queue', async () => {
    const f = fakeSpeaker();
    const errors: unknown[] = [];
    const q = new VoiceQueue(f.speaker, 'en', () => {}, (e) => errors.push(e));
    q.add('1', short(1));
    q.add('2', short(2));
    await f.tick();
    await f.crash();
    expect(errors).toHaveLength(1);
    expect(q.view().state).toBe('idle');
  });

  it('ignores a sentence with nothing to say', async () => {
    const f = fakeSpeaker();
    const q = new VoiceQueue(f.speaker, 'en');
    q.add('x', '…');
    await f.tick();
    expect(f.spoken).toEqual([]);
  });
});
