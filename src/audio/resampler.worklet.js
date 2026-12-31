// Microphone at the device's own rate, resampled to 16 kHz (linear interpolation over a 3-tap average), in 40 ms
// chunks. From TinyASR's demo. Every 16 kHz sample is numbered on the shared event clock (D25), starting at
// processorOptions.startSample: each chunk goes out as { first, pcm }, where `first` is its first sample's number.
// Chunks go to the workers through the ports they are given (the caption worker's, and the speaker worker's when
// speaker names are on, which gets a copy). Only a loudness level and the next sample number go back to the page.
// Nothing is kept here beyond the current chunk.
class Resampler16k extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.next = (options && options.processorOptions && options.processorOptions.startSample) || 0;
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.out = new Float32Array(640);
    this.n = 0;
    this.peak = 0;
    /** name -> MessagePort */
    this.sinks = new Map();
    this.port.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.sink && m.name) {
        const old = this.sinks.get(m.name);
        if (old) old.close();
        this.sinks.set(m.name, m.sink);
      } else if (m.unsink) {
        const old = this.sinks.get(m.unsink);
        if (old) old.close();
        this.sinks.delete(m.unsink);
      }
    };
  }

  emit(v) {
    this.out[this.n++] = v;
    const a = v < 0 ? -v : v;
    if (a > this.peak) this.peak = a;
    if (this.n === this.out.length) {
      const chunk = this.out;
      const first = this.next;
      this.next += chunk.length;
      this.out = new Float32Array(640);
      this.n = 0;
      let i = 0;
      const last = this.sinks.size - 1;
      for (const sink of this.sinks.values()) {
        // A transferred buffer reaches one receiver only: the others get copies.
        const pcm = i++ === last ? chunk : chunk.slice();
        sink.postMessage({ first, pcm }, [pcm.buffer]);
      }
      if (last < 0) chunk.fill(0);
      this.port.postMessage({ peak: this.peak, next: this.next });
      this.peak = 0;
    }
  }

  process(inputs) {
    const c = inputs[0] && inputs[0][0];
    if (!c) return true;
    const r = this.r;
    const n = c.length;
    const x = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? c[j - 1] : this.p;
      const b = c[j];
      const d = j + 1 < n ? c[j + 1] : c[j];
      x[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t);
      const f = t - k;
      const a = k < 0 ? this.q : x[k];
      this.emit(a + (x[k + 1] - a) * f);
      t += r;
    }
    this.t = t - n;
    this.p = c[n - 1];
    this.q = x[n - 1];
    return true;
  }
}

registerProcessor('vervoz-resampler-16k', Resampler16k);
