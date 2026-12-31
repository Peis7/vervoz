/**
 * Audio waiting to be recognized, with a fixed upper limit. Normally it holds less than a second: chunks are taken as
 * soon as the recognizer is free. If the recognizer falls behind, the oldest audio is dropped so memory never grows.
 * Cleared buffers are zero-filled before release.
 */
export class BoundedAudioQueue {
  private chunks: Float32Array[] = [];
  private size = 0;
  private droppedTotal = 0;

  constructor(readonly maxSamples: number) {
    if (!(maxSamples > 0)) throw new Error('maxSamples must be positive');
  }

  get samples(): number {
    return this.size;
  }

  /** Samples dropped since the queue was created or last cleared. */
  get dropped(): number {
    return this.droppedTotal;
  }

  push(chunk: Float32Array): void {
    if (chunk.length >= this.maxSamples) {
      // Everything queued, and the start of this chunk, are dropped (and counted).
      this.droppedTotal += this.size + chunk.length - this.maxSamples;
      for (const c of this.chunks) c.fill(0);
      this.chunks = [];
      this.chunks.push(chunk.slice(chunk.length - this.maxSamples));
      this.size = this.maxSamples;
      chunk.fill(0);
      return;
    }
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size > this.maxSamples) {
      const over = this.size - this.maxSamples;
      const first = this.chunks[0];
      if (first.length <= over) {
        this.chunks.shift();
        first.fill(0);
        this.size -= first.length;
        this.droppedTotal += first.length;
      } else {
        first.fill(0, 0, over);
        this.chunks[0] = first.subarray(over);
        this.size -= over;
        this.droppedTotal += over;
      }
    }
  }

  /** Removes and returns everything queued, as one buffer (empty when nothing is queued). */
  takeAll(): Float32Array {
    if (this.chunks.length === 1) {
      const only = this.chunks[0];
      this.chunks = [];
      this.size = 0;
      return only;
    }
    const out = new Float32Array(this.size);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
      c.fill(0);
    }
    this.chunks = [];
    this.size = 0;
    return out;
  }

  clear(): void {
    for (const c of this.chunks) c.fill(0);
    this.chunks = [];
    this.size = 0;
    this.droppedTotal = 0;
  }
}
