import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from 'node:zlib';
import { minifySync } from 'vite';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const SITE_SRC_DIR = join(ROOT_DIR, 'site');
const PUBLIC_DIR = join(ROOT_DIR, 'public');
const DIST_DIR = join(ROOT_DIR, 'dist');
const STORYBOOK_DIR = join(DIST_DIR, 'storybook');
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

function toPosixRel(baseDir: string, fullPath: string): string {
  return relative(baseDir, fullPath).split(sep).join('/');
}

async function hashDirectoryTree(dir: string): Promise<string> {
  const files = (await walk(dir)).sort();
  const hash = createHash('sha256');
  for (const filePath of files) {
    hash.update(relative(dir, filePath).split(sep).join('/'));
    hash.update('\0');
    hash.update(await readFile(filePath));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 8);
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

function shouldMinifyStorybookJs(relPosix: string): boolean {
  if (!relPosix.endsWith('.js')) return false;
  return (
    relPosix.startsWith('sb-manager/') ||
    relPosix.startsWith('sb-addons/') ||
    relPosix === 'vite-inject-mocker-entry.js'
  );
}

async function minifyStorybookRuntimeJs(): Promise<{
  count: number;
  savedBytes: number;
}> {
  const files = await walk(STORYBOOK_DIR);
  let count = 0;
  let savedBytes = 0;

  for (const filePath of files) {
    const rel = toPosixRel(STORYBOOK_DIR, filePath);
    if (!shouldMinifyStorybookJs(rel)) continue;

    const source = await readFile(filePath, 'utf8');
    const result = minifySync(filePath, source, {
      compress: true,
      mangle: true,
      module: true,
    });
    if (result.errors.length === 0 && result.code.length < source.length) {
      await writeFile(filePath, result.code, 'utf8');
      count += 1;
      savedBytes +=
        Buffer.byteLength(source, 'utf8') -
        Buffer.byteLength(result.code, 'utf8');
    }
  }

  return { count, savedBytes };
}

async function fingerprintStorybookAssetTrees(): Promise<number> {
  const indexPath = join(STORYBOOK_DIR, 'index.html');
  const iframePath = join(STORYBOOK_DIR, 'iframe.html');
  let indexHtml = await readFile(indexPath, 'utf8');
  let iframeHtml = await readFile(iframePath, 'utf8');
  let renamed = 0;

  // 移除未使用的 Nunito Sans @font-face（主题已切换至 Apple HIG 原生系统字体）
  indexHtml = indexHtml.replace(
    /\s*<style>\s*@font-face\s*\{[\s\S]*?Nunito Sans[\s\S]*?<\/style>/i,
    '',
  );

  // 目录级内容哈希指纹化：保持内部相对引用不变，杜绝新旧边缘/浏览器强缓存碰撞
  for (const dirName of ['sb-manager', 'sb-addons']) {
    const oldDir = join(STORYBOOK_DIR, dirName);
    try {
      await stat(oldDir);
    } catch {
      continue;
    }
    const hash = await hashDirectoryTree(oldDir);
    const newDirName = `${dirName}-${hash}`;
    await rename(oldDir, join(STORYBOOK_DIR, newDirName));
    indexHtml = indexHtml.replaceAll(`./${dirName}/`, `./${newDirName}/`);
    renamed += 1;
  }

  const mockerPath = join(STORYBOOK_DIR, 'vite-inject-mocker-entry.js');
  try {
    const mockerBuf = await readFile(mockerPath);
    const hash = createHash('sha256')
      .update(mockerBuf)
      .digest('hex')
      .slice(0, 8);
    const newMockerName = `vite-inject-mocker-entry-${hash}.js`;
    await rename(mockerPath, join(STORYBOOK_DIR, newMockerName));
    iframeHtml = iframeHtml.replaceAll(
      './vite-inject-mocker-entry.js',
      `./${newMockerName}`,
    );
    renamed += 1;
  } catch {
    // 跳过不存在或已指纹化的 mocker 入口
  }

  await writeFile(indexPath, indexHtml, 'utf8');
  await writeFile(iframePath, iframeHtml, 'utf8');
  return renamed;
}

const startedAt = performance.now();
const toKB = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

const landingCss = await buildLandingAssets();
const minified = await minifyStorybookRuntimeJs();
const fingerprinted = await fingerprintStorybookAssetTrees();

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
  `[precompress] 首页 ${landingCss} + 二次压缩 ${minified.count} 个 JS 节省 ${toKB(minified.savedBytes)}，指纹化 ${fingerprinted} 个资产树，生成 ${brCount} 个 .br / ${gzCount} 个 .gz (${toKB(rawBytesTotal)} -> br ${toKB(brBytesTotal)}, gz ${toKB(gzBytesTotal)}) [${elapsedMs}ms]`,
);
