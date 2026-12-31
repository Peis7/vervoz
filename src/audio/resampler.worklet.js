// Microphone at the device's own rate, resampled to 16 kHz (linear interpolation over a 3-tap average), in 40 ms
// chunks. From TinyASR's demo. Chunks go to the recognition worker through the port it is given; only a loudness
// level (one number) goes back to the page. Nothing is kept here beyond the current chunk.
class Resampler16k extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.out = new Float32Array(640);
    this.n = 0;
    this.peak = 0;
    this.sink = null;
    this.port.onmessage = (ev) => {
      if (ev.data && ev.data.sink) this.sink = ev.data.sink;
    };
  }

  emit(v) {
    this.out[this.n++] = v;
    const a = v < 0 ? -v : v;
    if (a > this.peak) this.peak = a;
    if (this.n === this.out.length) {
      const chunk = this.out;
      this.out = new Float32Array(640);
      this.n = 0;
      if (this.sink) this.sink.postMessage(chunk, [chunk.buffer]);
      this.port.postMessage({ peak: this.peak });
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
