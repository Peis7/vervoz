// A level gate that passes only sound louder than a threshold (the closest speaker), and replaces everything else with
// silence. It keeps the stream's timing exact: every input sample comes out exactly once, as itself or as zero.
//
// Pre-roll without added delay: while closed, the newest `preRollMs` of audio is held back (and older audio leaves as
// zeros). When the gate opens, the held audio is sent at once, so the first syllables reach the recognizer and the
// stream catches up to live; while open there is no delay. After it closes, the hold-back is rebuilt.
//
// The only audio kept is that fixed ring of `preRollMs`, zero-filled as it is reused.

export interface GateSettings {
  /** Off: audio passes unchanged. */
  enabled: boolean;
  /** Opens when the level reaches this (dBFS). */
  openDb: number;
  /** While open, stays open as long as the level is at least openDb - hysteresisDb. */
  hysteresisDb: number;
  /** Audio kept from before the gate opens. */
  preRollMs: number;
  /** Time the gate stays open after the level falls. */
  holdMs: number;
  /** Time the level must stay above openDb before the gate opens (ignores clicks). */
  attackMs: number;
}

export const DEFAULT_GATE: GateSettings = {
  enabled: false,
  openDb: -40,
  hysteresisDb: 3,
  preRollMs: 300,
  holdMs: 400,
  attackMs: 20,
};

export const SAMPLE_RATE = 16000;
/** Levels are measured over 10 ms frames. */
export const FRAME = 160;
export const MAX_PRE_ROLL_MS = 1000;

export function levelDb(x: Float32Array, from = 0, to = x.length): number {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i] * x[i];
  return 10 * Math.log10(e / Math.max(1, to - from) + 1e-12);
}

export interface GateOutput {
  /** Audio for the recognizer: as many samples as went in (give or take a partial frame carried to the next call). */
  pcm: Float32Array;
  /** Level of each complete 10 ms frame of the input, in dBFS, measured before the gate. */
  frames: number[];
  open: boolean;
}

export class LevelGate {
  private s: GateSettings = { ...DEFAULT_GATE };
  private readonly cap = (MAX_PRE_ROLL_MS * SAMPLE_RATE) / 1000 + FRAME;
  private readonly ring = new Float32Array(this.cap);
  private head = 0; // index of the oldest held sample
  private held = 0;
  private readonly carry = new Float32Array(FRAME);
  private carried = 0;
  private isOpen = false;
  private above = 0; // consecutive samples above openDb while closed
  private holdLeft = 0;

  get settings(): GateSettings {
    return this.s;
  }

  get open(): boolean {
    return this.isOpen;
  }

  /** Samples currently held back (at most the pre-roll). */
  get heldSamples(): number {
    return this.held;
  }

  configure(next: Partial<GateSettings>): void {
    const s = { ...this.s, ...next };
    s.preRollMs = Math.min(MAX_PRE_ROLL_MS, Math.max(0, s.preRollMs));
    this.s = s;
  }

  /** Forgets all state and wipes the held audio. Settings stay. */
  reset(): void {
    this.ring.fill(0);
    this.carry.fill(0);
    this.head = this.held = this.carried = 0;
    this.isOpen = false;
    this.above = this.holdLeft = 0;
  }

  process(input: Float32Array): GateOutput {
    const out = new Float32Array(this.held + this.carried + input.length);
    let o = 0;
    const frames: number[] = [];
    const frame = new Float32Array(FRAME);
    let i = 0;
    while (i < input.length) {
      const take = Math.min(FRAME - this.carried, input.length - i);
      this.carry.set(input.subarray(i, i + take), this.carried);
      this.carried += take;
      i += take;
      if (this.carried < FRAME) break;
      frame.set(this.carry);
      this.carry.fill(0);
      this.carried = 0;
      const db = levelDb(frame);
      frames.push(db);
      o = this.step(frame, db, out, o);
    }
    frame.fill(0);
    if (o === out.length) return { pcm: out, frames, open: this.isOpen };
    const pcm = out.slice(0, o);
    out.fill(0);
    return { pcm, frames, open: this.isOpen };
  }

  private step(frame: Float32Array, db: number, out: Float32Array, o: number): number {
    const s = this.s;
    if (!s.enabled) {
      o = this.flush(out, o);
      out.set(frame, o);
      return o + FRAME;
    }
    const attack = (s.attackMs * SAMPLE_RATE) / 1000;
    const hold = (s.holdMs * SAMPLE_RATE) / 1000;
    if (this.isOpen) {
      if (db >= s.openDb - s.hysteresisDb) this.holdLeft = hold;
      else if ((this.holdLeft -= FRAME) <= 0) this.isOpen = false;
    } else if (db >= s.openDb) {
      this.above += FRAME;
      if (this.above >= attack) {
        this.isOpen = true;
        this.holdLeft = hold;
      }
    } else {
      this.above = 0;
    }
    if (this.isOpen) this.above = 0;

    if (this.isOpen) {
      o = this.flush(out, o);
      out.set(frame, o);
      return o + FRAME;
    }
    // Closed: hold the frame back; what is older than the pre-roll leaves as silence.
    this.hold(frame);
    const keep = (s.preRollMs * SAMPLE_RATE) / 1000;
    while (this.held > keep) {
      const n = Math.min(this.held - keep, this.cap - this.head);
      this.ring.fill(0, this.head, this.head + n); // zeros are already in `out`
      this.head = (this.head + n) % this.cap;
      this.held -= n;
      o += n;
    }
    return o;
  }

  private hold(frame: Float32Array): void {
    let w = (this.head + this.held) % this.cap;
    for (let k = 0; k < frame.length; k++) {
      this.ring[w] = frame[k];
      w = w + 1 === this.cap ? 0 : w + 1;
    }
    this.held += frame.length;
  }

  /** Sends all held audio. */
  private flush(out: Float32Array, o: number): number {
    while (this.held > 0) {
      const n = Math.min(this.held, this.cap - this.head);
      out.set(this.ring.subarray(this.head, this.head + n), o);
      this.ring.fill(0, this.head, this.head + n);
      this.head = (this.head + n) % this.cap;
      this.held -= n;
      o += n;
    }
    this.head = 0;
    return o;
  }
}

export interface Calibration {
  roomDb: number;
  speechDb: number;
  thresholdDb: number;
  /** Closing margin below the threshold, capped so the gate always closes above the room level. */
  hysteresisDb: number;
  /** The speaker is clearly (at least 6 dB) louder than the room. */
  separated: boolean;
}

export const MIN_SEPARATION_DB = 6;
/** Step 2 of calibration waits this long at most for the speaker to start. */
export const SPEECH_WAIT_SECONDS = 10;

/** Step 2 starts measuring at the first frame this loud: clearly above the room. */
export function speechOnsetDb(roomFrames: number[]): number {
  return percentile(roomFrames, 0.9) + MIN_SEPARATION_DB;
}

function percentile(values: number[], p: number): number {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return -120;
  return v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))];
}

/**
 * Room level: the 90th percentile of the room frames (its louder moments). Speaker level: the 75th percentile of the
 * speaker frames (the middle of their speech, ignoring pauses). The threshold sits halfway between, in dB. The gate
 * closes at most halfway from the threshold down to the room level, so the room alone can never hold it open.
 */
export function calibrate(roomFrames: number[], speechFrames: number[]): Calibration {
  const roomDb = percentile(roomFrames, 0.9);
  const speechDb = percentile(speechFrames, 0.75);
  const thresholdDb = (roomDb + speechDb) / 2;
  return {
    roomDb,
    speechDb,
    thresholdDb,
    hysteresisDb: Math.min(DEFAULT_GATE.hysteresisDb, Math.max(0, (thresholdDb - roomDb) / 2)),
    separated: speechDb - roomDb >= MIN_SEPARATION_DB,
  };
}
