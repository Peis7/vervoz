// A helper thread of the threaded TinyASR build: the same module on the shared memory, with its own stack and
// thread-local storage. It runs its share of every parallel step (see parallel_for in engine.ts). From the demo.
interface HelperInit {
  mod: WebAssembly.Module;
  name: string;
  memory: WebAssembly.Memory;
  ctl: Int32Array;
  top: number;
  tls: number;
  spin: number;
}

self.onmessage = (ev: MessageEvent<HelperInit>) => {
  const w = ev.data;
  const e = new WebAssembly.Instance(w.mod, {
    env: {
      memory: w.memory,
      now: () => performance.now() / 1000,
      parallel_for: () => {
        throw new Error('nested parallel step');
      },
    },
  }).exports as Record<string, any>;
  e.__stack_pointer.value = w.top;
  e.__wasm_init_tls(w.tls);
  self.postMessage('up');
  const ctl = w.ctl;
  const runTask = e[w.name + '_web_task'];
  let seen = 0;
  for (;;) {
    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen);
    seen = Atomics.load(ctl, 0);
    const n = ctl[1];
    const task = ctl[4];
    const ctx = ctl[5];
    for (;;) {
      const i = Atomics.add(ctl, 2, 1);
      if (i >= n) break;
      runTask(task, ctx, i);
    }
    Atomics.add(ctl, 3, 1);
    Atomics.notify(ctl, 3);
  }
};
