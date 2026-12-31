import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  APPROVED_FILES,
  FileError,
  assertApproved,
  fetchApproved,
  sha256Hex,
  type ApprovedEntry,
  type ApprovedName,
} from '../src/tinyasr/integrity';

const NAME = 'test-model.tzf.gz' as ApprovedName;
const plain = new TextEncoder().encode('pretend this is a speech model');
const gz = new Uint8Array(gzipSync(plain));

async function tableFor(bytes: Uint8Array): Promise<Record<string, ApprovedEntry>> {
  return { [NAME]: { sha256: await sha256Hex(bytes), bytes: bytes.length } };
}

const serve =
  (body: Uint8Array | null, init: ResponseInit = {}) =>
  async () =>
    new Response(body as BodyInit | null, init);

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'accepted';
  } catch (err) {
    expect(err).toBeInstanceOf(FileError);
    return (err as FileError).kind;
  }
}

describe('fetchApproved', () => {
  it('accepts a file that matches its fingerprint and unpacks it', async () => {
    const table = await tableFor(gz);
    const progress: number[] = [];
    const out = await fetchApproved('/m/', NAME, (l) => progress.push(l), serve(gz), table);
    expect(new TextDecoder().decode(out)).toBe('pretend this is a speech model');
    expect(progress.at(-1)).toBe(gz.length);
  });

  it('refuses a file with a single changed byte', async () => {
    const table = await tableFor(gz);
    const altered = gz.slice();
    altered[altered.length - 5] ^= 0x01;
    expect(await kindOf(fetchApproved('/m/', NAME, undefined, serve(altered), table))).toBe('integrity');
  });

  it('refuses a file the host already unpacked (Content-Encoding: gzip)', async () => {
    // The browser hands over the unpacked bytes; the fingerprint is of the compressed file, so it must fail.
    const table = await tableFor(gz);
    expect(await kindOf(fetchApproved('/m/', NAME, undefined, serve(plain), table))).toBe('integrity');
  });

  it('refuses a file that is not in the approved list', async () => {
    expect(await kindOf(fetchApproved('/m/', 'other.bin' as ApprovedName, undefined, serve(gz), {}))).toBe(
      'unapproved',
    );
  });

  it('reports a network failure (no internet) as a network error, not a crash', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await kindOf(fetchApproved('/m/', NAME, undefined, offline, await tableFor(gz)))).toBe('network');
  });

  it('reports a missing file as an HTTP error', async () => {
    expect(await kindOf(fetchApproved('/m/', NAME, undefined, serve(null, { status: 404 }), await tableFor(gz)))).toBe(
      'http',
    );
  });
});

// The real TinyASR files, when `npm run fetch-tinyasr` has put them in public/tinyasr/.
const dir = new URL('../public/tinyasr/', import.meta.url);
const haveFiles = Object.keys(APPROVED_FILES).every((n) => existsSync(new URL(n, dir)));

describe.skipIf(!haveFiles)('the downloaded TinyASR files', () => {
  it.each(Object.keys(APPROVED_FILES))('%s matches its approved fingerprint', async (name) => {
    await assertApproved(name, new Uint8Array(readFileSync(new URL(name, dir))));
  });

  it('a real wasm file with one flipped bit is refused', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('tinyasr.wasm', dir)));
    bytes[1000] ^= 0x80;
    expect(await kindOf(assertApproved('tinyasr.wasm', bytes))).toBe('integrity');
  });
});
