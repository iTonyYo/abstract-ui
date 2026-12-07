import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from 'node:zlib';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const SITE_SRC_DIR = join(ROOT_DIR, 'site');
const PUBLIC_DIR = join(ROOT_DIR, 'public');
const DIST_DIR = join(ROOT_DIR, 'dist');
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

async function buildLandingAssets(): Promise<string> {
  await mkdir(DIST_DIR, { recursive: true });

  // 清理旧版根路径指纹 CSS，防止多次构建产生孤儿文件
  const topEntries = await readdir(DIST_DIR, { withFileTypes: true });
  for (const entry of topEntries) {
    if (
      entry.isFile() &&
      /^landing-[a-f0-9]{8}\.css(?:\.(?:br|gz))?$/.test(entry.name)
    ) {
      await rm(join(DIST_DIR, entry.name), { force: true });
    }
  }

  const cssSrcPath = join(SITE_SRC_DIR, 'landing.css');
  let cssBytes: Uint8Array;
  if (typeof Bun !== 'undefined') {
    const res = await Bun.build({
      entrypoints: [cssSrcPath],
      minify: true,
    });
    if (res.success && res.outputs[0]) {
      cssBytes = new Uint8Array(await res.outputs[0].arrayBuffer());
    } else {
      cssBytes = new Uint8Array(await readFile(cssSrcPath));
    }
  } else {
    cssBytes = new Uint8Array(await readFile(cssSrcPath));
  }

  const cssHash = createHash('sha256')
    .update(cssBytes)
    .digest('hex')
    .slice(0, 8);
  const cssFileName = `landing-${cssHash}.css`;
  await writeFile(join(DIST_DIR, cssFileName), cssBytes);

  const htmlSrc = await readFile(join(SITE_SRC_DIR, 'index.html'), 'utf8');
  const htmlOut = htmlSrc.replaceAll('./landing.css', `/${cssFileName}`);
  await writeFile(join(DIST_DIR, 'index.html'), htmlOut, 'utf8');

  for (const assetName of ['brand.svg', 'favicon.svg']) {
    await copyFile(join(PUBLIC_DIR, assetName), join(DIST_DIR, assetName));
  }

  return cssFileName;
}

const startedAt = performance.now();
const toKB = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

const landingCss = await buildLandingAssets();
const files = await walk(DIST_DIR);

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
console.log(
  `[precompress] 首页 ${landingCss} + 完成 ${brCount} 个 .br / ${gzCount} 个 .gz (${toKB(rawBytesTotal)} -> br ${toKB(brBytesTotal)}, gz ${toKB(gzBytesTotal)}) [${elapsedMs}ms]`,
);
