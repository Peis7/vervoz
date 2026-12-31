import { createReadStream, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import approved from './src/tinyasr/approved-files.json';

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

// The TinyASR files must reach the browser byte for byte, because their fingerprints are of the exact bytes. Vite's
// static server sends .gz files with `Content-Encoding: gzip`, which makes the browser unpack them first (and the
// check then refuses them). This serves only the approved files, as plain binary data. The production host must do
// the same (see README).
const tinyasrFiles = (): Plugin => {
  const handler =
    (dir: string) =>
    (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const m = /^\/tinyasr\/([^/?#]+)(?:[?#].*)?$/.exec(req.url ?? '');
      if (!m) return next();
      const name = decodeURIComponent(m[1]);
      if (!Object.hasOwn(approved.files, name)) {
        res.statusCode = 404;
        return res.end();
      }
      const path = fileURLToPath(new URL(`${dir}/tinyasr/${name}`, import.meta.url));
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
    name: 'vervoz-tinyasr-files',
    configureServer: (server) => void server.middlewares.use(handler('./public')),
    configurePreviewServer: (server) => void server.middlewares.use(handler('./dist')),
  };
};

export default defineConfig({
  plugins: [react(), cspMeta(), tinyasrFiles()],
  server: { headers: isolation },
  preview: { headers: { ...isolation, 'Content-Security-Policy': CSP } },
  worker: { format: 'es' },
  // Never inline assets as data: URLs: the CSP only allows scripts (the audio worklet) from the app's own origin.
  build: { target: 'es2022', assetsInlineLimit: 0 },
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    testTimeout: 120_000,
  },
});
