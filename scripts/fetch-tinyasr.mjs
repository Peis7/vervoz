// Downloads the approved TinyASR files into public/tinyasr/ and refuses any file whose SHA-256 does not match
// src/tinyasr/approved-files.json. There is no option to skip the check.
//
//   npm run fetch-tinyasr                      download from GitHub at the pinned commit
//   npm run fetch-tinyasr -- --from <dir>      copy from a local checkout of that commit instead
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const approved = JSON.parse(await readFile(join(root, 'src/tinyasr/approved-files.json'), 'utf8'));
const outDir = join(root, 'public/tinyasr');
const fromIdx = process.argv.indexOf('--from');
const fromDir = fromIdx > 0 ? resolve(process.argv[fromIdx + 1]) : null;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function getBytes(entry) {
  if (fromDir) return readFile(join(fromDir, entry.upstream));
  const url = `https://raw.githubusercontent.com/dkaraush/tinyasr/${approved.source.commit}/${entry.upstream}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

await mkdir(outDir, { recursive: true });
let failed = 0;
for (const [name, entry] of Object.entries(approved.files)) {
  const target = join(outDir, name);
  try {
    const existing = await readFile(target);
    if (sha256(existing) === entry.sha256) {
      console.log(`ok       ${name} (already present)`);
      continue;
    }
    await rm(target);
    console.log(`removed  ${name}: it did not match its approved fingerprint`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  process.stdout.write(`fetching ${name} ... `);
  const bytes = await getBytes(entry);
  const got = sha256(bytes);
  if (got !== entry.sha256) {
    failed++;
    console.log(`REFUSED\n  expected ${entry.sha256}\n  got      ${got}`);
    continue;
  }
  const tmp = `${target}.partial`;
  await writeFile(tmp, bytes);
  await rename(tmp, target);
  console.log(`ok (${(bytes.length / 1e6).toFixed(1)} MB, fingerprint matches)`);
}
if (failed) {
  console.error(`\n${failed} file(s) refused. Nothing unverified was written.`);
  process.exit(1);
}
