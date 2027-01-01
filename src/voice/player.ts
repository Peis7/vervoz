// Plays the voice's sound from memory as it arrives, one piece after another, and drops each piece once played.
// Nothing is recorded, saved or exported (D10): there is no MediaRecorder, no file and no copy kept.
export class VoicePlayer {
  private readonly ctx: AudioContext;
  private readonly gain: GainNode;
  private readonly sources = new Set<AudioBufferSourceNode>();
  /** When the last scheduled piece ends, on the audio clock. */
  private next = 0;
  private sentenceStarted = false;
  /** Times the sound ran out in the middle of a sentence (a piece arrived after the previous one had finished). */
  gaps = 0;

  constructor(sampleRate: number) {
    this.ctx = new AudioContext({ sampleRate, latencyHint: 'interactive' });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
  }

  async resume(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  set volume(v: number) {
    this.gain.gain.value = v;
  }

  /** The next piece starts a new sentence: a wait before it is not a gap. */
  startSentence(): void {
    this.sentenceStarted = false;
  }

  play(pcm: Float32Array): void {
    const buffer = this.ctx.createBuffer(1, pcm.length, this.ctx.sampleRate);
    buffer.getChannelData(0).set(pcm);
    pcm.fill(0);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain);
    const now = this.ctx.currentTime;
    if (this.sentenceStarted && this.next < now) this.gaps++;
    // A small lead, so the first piece is not cut.
    const at = Math.max(this.next, now + 0.03);
    src.start(at);
    this.next = at + buffer.duration;
    this.sentenceStarted = true;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      src.disconnect();
    };
  }

  /** Seconds of sound scheduled but not yet heard. */
  get pending(): number {
    return Math.max(0, this.next - this.ctx.currentTime);
  }

  /** Resolves when everything scheduled has been heard. */
  async drained(): Promise<void> {
    while (this.pending > 0.01) await new Promise((r) => setTimeout(r, Math.min(200, this.pending * 1000)));
  }

  /** Stops at once and forgets everything scheduled. */
  stop(): void {
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        // Not started yet.
      }
      s.disconnect();
    }
    this.sources.clear();
    this.next = 0;
  }

  close(): void {
    this.stop();
    void this.ctx.close();
  }
}
