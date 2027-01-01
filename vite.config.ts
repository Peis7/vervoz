import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import approved from './src/tinyasr/approved-files.json';
import speakerApproved from './src/speaker/approved-files.json';
import { TRANSLATION_FILES } from './src/translation/manifest';
import voiceApproved from './src/voice/approved-files.json';

// Cross-origin isolation lets TinyASR use threads (SharedArrayBuffer). These are real headers here; the production
// host must send the same ones (see README). Without them the app falls back to one thread.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// Connections only to the app's own origin. WebAssembly needs 'wasm-unsafe-eval' (never 'unsafe-eval'). The voice
// engine reads the checked files through blob: URLs (VOICE.md, traps), so connect-src allows blob: too. Anything else,
// huggingface.co included, is blocked.
// Applied to the production build only: the dev server injects inline scripts for hot reload.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self' blob:",
  "img-src 'self' data:",
  "style-src 'self'",
  "font-src 'self'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const cspMeta = (): Plugin => ({
  name: 'vervoz-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
  ],
});

// The model files (TinyASR, CAM++ for speaker names, Bergamot for translation, Pocket TTS for the voice) must reach the browser byte for byte, because their fingerprints are of the exact bytes. Vite's
// static server sends .gz files with `Content-Encoding: gzip`, which makes the browser unpack them first (and the
// check then refuses them). This serves only the approved files, as plain binary data. The production host must do
// the same (see README).
const MODEL_DIRS: Record<string, object> = {
  tinyasr: approved.files,
  speaker: speakerApproved.files,
  translation: TRANSLATION_FILES,
  voice: voiceApproved.files,
};

const modelFiles = (): Plugin => {
  const handler =
    (dir: string) =>
    (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const m = /^\/(tinyasr|speaker|translation|voice)\/([^/?#]+)(?:[?#].*)?$/.exec(req.url ?? '');
      if (!m) return next();
      const name = decodeURIComponent(m[2]);
      if (!Object.hasOwn(MODEL_DIRS[m[1]], name)) {
        res.statusCode = 404;
        return res.end();
      }
      const path = fileURLToPath(new URL(`${dir}/${m[1]}/${name}`, import.meta.url));
      let size: number;
      try {
        size = statSync(path).size;
      } catch {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      res.setHeader('Content-Length', String(size));
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
      createReadStream(path).pipe(res);
    };
  return {
    name: 'vervoz-model-files',
    configureServer: (server) => void server.middlewares.use(handler('./public')),
    configurePreviewServer: (server) => void server.middlewares.use(handler('./dist')),
  };
};

// onnxruntime-web points to its .wasm with `new URL('ort-wasm-simd-threaded.wasm', import.meta.url)`, so Vite would
// copy a second, unchecked 15 MB .wasm into dist/assets. The app never loads it: the speaker worker downloads the
// approved copy from /speaker/, checks its fingerprint and passes the bytes in (env.wasm.wasmBinary). Point those
// references nowhere so the copy is not emitted, and fail the build if the package changes shape.
const ORT_WASM_URL = 'new URL("ort-wasm-simd-threaded.wasm",import.meta.url).href';
const ortNoWasmCopy = (): Plugin => ({
  name: 'vervoz-ort-no-wasm-copy',
  apply: 'build',
  transform(code, id) {
    if (!/onnxruntime-web[\\/]dist[\\/]ort\.wasm\.bundle\.min\.mjs$/.test(id)) return null;
    const count = code.split(ORT_WASM_URL).length - 1;
    if (count !== 2) this.error(`expected 2 references to the onnxruntime-web .wasm, found ${count}; review this plugin`);
    return { code: code.replaceAll(ORT_WASM_URL, '"about:invalid#vervoz-passes-checked-bytes"'), map: null };
  },
});

// phonon-tts (the voice engine) points to its four .wasm builds with `new URL(..., import.meta.url)`, so Vite would
// copy them into dist/assets unchecked, and the package would load one if it was not given a URL. The voice engine
// always passes blob: URLs of the checked copies from /voice/ (src/voice/engine.ts). Point the package's own
// references nowhere, in dev and in the build, and fail if the package changes shape.
const PHONON_WASM_URLS: Record<string, string[]> = {
  'worker.js': [
    "new URL('./wasm-threads/phonon_tts_simd_bg.wasm', import.meta.url)",
    "new URL('./wasm/phonon_tts_simd_bg.wasm', import.meta.url)",
  ],
  'wasm/phonon_tts.js': ["new URL('phonon_tts_bg.wasm', import.meta.url)"],
  'wasm-threads/phonon_tts.js': ["new URL('phonon_tts_bg.wasm', import.meta.url)"],
};
const phononNoWasmCopy = (): Plugin => ({
  name: 'vervoz-phonon-no-wasm-copy',
  enforce: 'pre',
  transform(code, id) {
    const m = /[\\/]node_modules[\\/]phonon-tts[\\/](worker\.js|wasm[\\/]phonon_tts\.js|wasm-threads[\\/]phonon_tts\.js)(?:\?.*)?$/.exec(id);
    if (!m) return null;
    const refs = PHONON_WASM_URLS[m[1].replaceAll('\\', '/')];
    let out = code;
    for (const ref of refs) {
      const count = out.split(ref).length - 1;
      if (count !== 1) this.error(`expected 1 reference "${ref}" in phonon-tts/${m[1]}, found ${count}; review this plugin`);
      out = out.replace(ref, '"about:invalid#vervoz-passes-checked-bytes"');
    }
    return { code: out, map: null };
  },
});

export default defineConfig({
  plugins: [react(), cspMeta(), modelFiles(), phononNoWasmCopy()],
  server: { headers: isolation },
  preview: { headers: { ...isolation, 'Content-Security-Policy': CSP } },
  worker: { format: 'es', plugins: () => [ortNoWasmCopy(), phononNoWasmCopy()] },
  // Optimize them up front, so the dev server does not reload the page the first time a worker imports one.
  // phonon-tts is left out: it finds its worker with `new URL('./worker.js', import.meta.url)`, which pre-bundling breaks.
  optimizeDeps: { include: ['onnxruntime-web/wasm', '@anylang/bergamot-wasm'], exclude: ['phonon-tts'] },
  // Never inline assets as data: URLs: the CSP only allows scripts (the audio worklet) from the app's own origin.
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    // translate-test.html: the Bergamot speed test (TRANSLATION.md build step 1). voice-test.html: the voice test
    // (VOICE.md build step 1). Neither is linked from the app.
    rollupOptions: { input: { main: 'index.html', translateTest: 'translate-test.html', voiceTest: 'voice-test.html' } },
  },
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    testTimeout: 120_000,
  },
});
