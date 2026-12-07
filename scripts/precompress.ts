import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from 'node:zlib';

const STATIC_DIR = resolve(import.meta.dirname, '..', 'storybook-static');
const MIN_COMPRESS_BYTES = 256;

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
  '.xml',
  '.map',
  '.webmanifest',
]);

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
  return out;
}

const startedAt = performance.now();
const files = await walk(STATIC_DIR);

let brCount = 0;
let gzCount = 0;
let rawBytesTotal = 0;
let brBytesTotal = 0;
let gzBytesTotal = 0;

for (const filePath of files) {
  const ext = extname(filePath).toLowerCase();
  if (!COMPRESSIBLE_EXTS.has(ext)) continue;

  const info = await stat(filePath);
  if (info.size < MIN_COMPRESS_BYTES) continue;

  const raw = await readFile(filePath);
  rawBytesTotal += raw.byteLength;

  const br = brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
    },
  });

  if (br.byteLength < raw.byteLength) {
    await writeFile(`${filePath}.br`, br);
    brCount += 1;
    brBytesTotal += br.byteLength;
  }

  const gz = gzipSync(raw, { level: 9 });
  if (gz.byteLength < raw.byteLength) {
    await writeFile(`${filePath}.gz`, gz);
    gzCount += 1;
    gzBytesTotal += gz.byteLength;
  }
}

const elapsedMs = Math.round(performance.now() - startedAt);
const toKB = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(
  `[precompress] 完成 ${brCount} 个 .br / ${gzCount} 个 .gz (${toKB(rawBytesTotal)} -> br ${toKB(brBytesTotal)}, gz ${toKB(gzBytesTotal)}) [${elapsedMs}ms]`,
);
