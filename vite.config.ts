import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import approved from './src/tinyasr/approved-files.json';
import speakerApproved from './src/speaker/approved-files.json';
import { TRANSLATION_FILES } from './src/translation/manifest';

// Cross-origin isolation lets TinyASR use threads (SharedArrayBuffer). These are real headers here; the production
// host must send the same ones (see README). Without them the app falls back to one thread.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// Connections only to the app's own origin. WebAssembly needs 'wasm-unsafe-eval' (never 'unsafe-eval').
// Applied to the production build only: the dev server injects inline scripts for hot reload.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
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

// The model files (TinyASR, CAM++ for speaker names, Bergamot for translation) must reach the browser byte for byte, because their fingerprints are of the exact bytes. Vite's
// static server sends .gz files with `Content-Encoding: gzip`, which makes the browser unpack them first (and the
// check then refuses them). This serves only the approved files, as plain binary data. The production host must do
// the same (see README).
const MODEL_DIRS: Record<string, object> = {
  tinyasr: approved.files,
  speaker: speakerApproved.files,
  translation: TRANSLATION_FILES,
};

const modelFiles = (): Plugin => {
  const handler =
    (dir: string) =>
    (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const m = /^\/(tinyasr|speaker|translation)\/([^/?#]+)(?:[?#].*)?$/.exec(req.url ?? '');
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

export default defineConfig({
  plugins: [react(), cspMeta(), modelFiles()],
  server: { headers: isolation },
  preview: { headers: { ...isolation, 'Content-Security-Policy': CSP } },
  worker: { format: 'es', plugins: () => [ortNoWasmCopy()] },
  // Optimize them up front, so the dev server does not reload the page the first time a worker imports one.
  optimizeDeps: { include: ['onnxruntime-web/wasm', '@anylang/bergamot-wasm'] },
  // Never inline assets as data: URLs: the CSP only allows scripts (the audio worklet) from the app's own origin.
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    // translate-test.html: the Bergamot speed test (TRANSLATION.md build step 1). It is not linked from the app.
    rollupOptions: { input: { main: 'index.html', translateTest: 'translate-test.html' } },
  },
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    testTimeout: 120_000,
  },
});
