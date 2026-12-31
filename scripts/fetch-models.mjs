// Puts the approved model files in place and refuses any file whose SHA-256 does not match its approved list.
// There is no option to skip the check.
//
//   public/tinyasr/  TinyASR, from src/tinyasr/approved-files.json (GitHub at the pinned commit)
//   public/speaker/  CAM++ and the onnxruntime-web .wasm, from src/speaker/approved-files.json (the model from the
//                    sherpa-onnx release, the .wasm from the pinned package in node_modules)
//
//   npm run fetch-models                       download
//   npm run fetch-models -- --from <dir>       copy TinyASR from a local checkout of the pinned commit instead
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (p) => JSON.parse(await readFile(join(root, p), 'utf8'));
const tinyasr = await readJson('src/tinyasr/approved-files.json');
const speaker = await readJson('src/speaker/approved-files.json');
const fromIdx = process.argv.indexOf('--from');
const fromDir = fromIdx > 0 ? resolve(process.argv[fromIdx + 1]) : null;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function getBytes(entry) {
  if (entry.npm) return readFile(join(root, 'node_modules', entry.npm));
  if (entry.url) return download(entry.url);
  if (fromDir) return readFile(join(fromDir, entry.upstream));
  return download(`https://raw.githubusercontent.com/dkaraush/tinyasr/${tinyasr.source.commit}/${entry.upstream}`);
}

let failed = 0;
for (const [dir, list] of [['tinyasr', tinyasr], ['speaker', speaker]]) {
  const outDir = join(root, 'public', dir);
  await mkdir(outDir, { recursive: true });
  for (const [name, entry] of Object.entries(list.files)) {
    const target = join(outDir, name);
    try {
      const existing = await readFile(target);
      if (sha256(existing) === entry.sha256) {
        console.log(`ok       ${dir}/${name} (already present)`);
        continue;
      }
      await rm(target);
      console.log(`removed  ${dir}/${name}: it did not match its approved fingerprint`);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    process.stdout.write(`fetching ${dir}/${name} ... `);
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
}
if (failed) {
  console.error(`\n${failed} file(s) refused. Nothing unverified was written.`);
  process.exit(1);
}
