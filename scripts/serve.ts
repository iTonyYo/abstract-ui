import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';

const STATIC_DIR = resolve(import.meta.dirname, '..', 'dist');
const INDEX_FILE = join(STATIC_DIR, 'index.html');
const PORT_RAW = process.env.PORT ?? '8080';
const PORT = Number(PORT_RAW);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`非法 PORT: ${JSON.stringify(PORT_RAW)}（需为 1-65535 整数）`);
  process.exit(1);
}
const HOST = process.env.HOST ?? '127.0.0.1';

if (process.argv.includes('--healthcheck')) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/healthz`);
    process.exit(res.ok ? 0 : 1);
  } catch {
    process.exit(1);
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const INLINE_SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

const LANDING_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function extractInlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(INLINE_SCRIPT_RE)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (/\bsrc\s*=/.test(attrs) || body.length === 0) {
      continue;
    }
    if (/\btype\s*=\s*["']application\/(?:ld\+)?json["']/i.test(attrs)) {
      continue;
    }
    const digest = createHash('sha256').update(body, 'utf8').digest('base64');
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

function buildStorybookCsp(inlineScriptHashes: string[]): string {
  const scriptSrc = ["'self'", ...inlineScriptHashes].join(' ');
  return [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://picsum.photos https://fastly.picsum.photos",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const IMMUTABLE_ASSET_RE =
  /^(?:\/landing-[a-f0-9]{8}\.css$|\/storybook\/assets\/|\/storybook\/(?:sb-manager|sb-addons)-[a-f0-9]{8}\/|\/storybook\/vite-inject-mocker-entry-[a-f0-9]{8}\.js$)/i;
const STATIC_ICON_PATHS = new Set([
  '/brand.svg',
  '/favicon.svg',
  '/storybook/brand.svg',
  '/storybook/favicon.svg',
]);

const ROBOTS_BODY = new TextEncoder().encode('User-agent: *\nAllow: /\n');

function toOwnedBytes(buf: Buffer): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(buf.byteLength);
  bytes.set(buf);
  return bytes;
}

function contentHashHex(bytes: Uint8Array, length = 16): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, length);
}

interface EncodedVariant {
  body: Uint8Array<ArrayBuffer>;
  etag: string;
  encoding?: 'br' | 'gzip';
}

interface CachedAsset {
  urlPath: string;
  contentType: string;
  cacheControl: string;
  lastModified: string;
  isHtml: boolean;
  frameOptions: 'DENY' | 'SAMEORIGIN';
  csp?: string;
  preloadLink?: string;
  compressible: boolean;
  raw: EncodedVariant;
  br?: EncodedVariant;
  gz?: EncodedVariant;
}

function getCacheControl(urlPath: string, ext: string): string {
  if (
    ext === '.html' ||
    urlPath.endsWith('/index.json') ||
    urlPath.endsWith('/project.json')
  ) {
    return 'no-cache';
  }
  if (IMMUTABLE_ASSET_RE.test(urlPath)) {
    return 'public, max-age=31536000, immutable';
  }
  if (
    urlPath.startsWith('/storybook/sb-common-assets/') ||
    ext === '.woff2' ||
    STATIC_ICON_PATHS.has(urlPath)
  ) {
    return 'public, max-age=2592000, immutable';
  }
  return 'public, max-age=3600, stale-while-revalidate=86400';
}

function extractLandingPreloadLink(landingHtml: string): string | undefined {
  const cssMatch = landingHtml.match(/href="(\/landing-[a-f0-9]{8}\.css)"/i);
  return cssMatch?.[1] ? `<${cssMatch[1]}>; rel=preload; as=style` : undefined;
}

function extractStorybookPreloadLink(indexHtml: string): string {
  const seen = new Set<string>();
  const links: string[] = [];
  const pushModule = (href: string) => {
    const abs = href.startsWith('/storybook/') ? href : `/storybook${href}`;
    if (!seen.has(abs)) {
      seen.add(abs);
      links.push(`<${abs}>; rel=modulepreload`);
    }
  };

  for (const m of indexHtml.matchAll(
    /['"]\.?(\/sb-manager(?:-[a-f0-9]{8})?\/(?:runtime|globals-runtime)\.js)['"]/gi,
  )) {
    if (m[1]) pushModule(m[1]);
  }

  links.push(
    '</storybook/index.json>; rel=preload; as=fetch; crossorigin=anonymous',
    '</brand.svg>; rel=preload; as=image',
  );
  return links.join(', ');
}

function extractIframePreloadLink(iframeHtml: string): string | undefined {
  const seen = new Set<string>();
  const links: string[] = [];
  const push = (href: string, entry: string) => {
    if (!seen.has(href)) {
      seen.add(href);
      links.push(entry);
    }
  };

  for (const m of iframeHtml.matchAll(
    /<script[^>]*\bsrc="\.?(\/[^"]+\.js)"/gi,
  )) {
    if (m[1]) {
      const abs = `/storybook${m[1]}`;
      push(abs, `<${abs}>; rel=modulepreload`);
    }
  }
  for (const m of iframeHtml.matchAll(
    /<link[^>]*\brel="modulepreload"[^>]*\bhref="\.?(\/assets\/[^"]+\.js)"/gi,
  )) {
    if (m[1]) {
      const abs = `/storybook${m[1]}`;
      push(abs, `<${abs}>; rel=modulepreload`);
    }
  }
  for (const m of iframeHtml.matchAll(
    /<link[^>]*\brel="stylesheet"[^>]*\bhref="\.?(\/assets\/[^"]+\.css)"/gi,
  )) {
    if (m[1]) {
      const abs = `/storybook${m[1]}`;
      push(abs, `<${abs}>; rel=preload; as=style`);
    }
  }

  return links.length > 0 ? links.join(', ') : undefined;
}

async function walkFiles(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

async function preloadStaticAssets(): Promise<{
  map: Map<string, CachedAsset>;
  siteVersion: string;
}> {
  const map = new Map<string, CachedAsset>();
  const allFiles = await walkFiles(STATIC_DIR);
  const fileSet = new Set(allFiles);

  for (const fullPath of allFiles) {
    if (fullPath.endsWith('.br') || fullPath.endsWith('.gz')) {
      continue;
    }

    const rel = relative(STATIC_DIR, fullPath).split(sep).join('/');
    const urlPath = `/${rel}`;
    const ext = extname(fullPath).toLowerCase();
    const info = await stat(fullPath);
    const rawBuf = toOwnedBytes(await readFile(fullPath));
    const hash = contentHashHex(rawBuf, 16);

    const isHtml = ext === '.html';
    const isStorybookPath = urlPath.startsWith('/storybook/');
    let csp: string | undefined;
    let preloadLink: string | undefined;

    if (isHtml) {
      const htmlText = new TextDecoder().decode(rawBuf);
      if (urlPath === '/index.html') {
        csp = LANDING_CSP;
        preloadLink = extractLandingPreloadLink(htmlText);
      } else {
        csp = buildStorybookCsp(extractInlineScriptHashes(htmlText));
        if (urlPath === '/storybook/index.html') {
          preloadLink = extractStorybookPreloadLink(htmlText);
        } else if (urlPath === '/storybook/iframe.html') {
          preloadLink = extractIframePreloadLink(htmlText);
        }
      }
    }

    const asset: CachedAsset = {
      urlPath,
      contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
      cacheControl: getCacheControl(urlPath, ext),
      lastModified: info.mtime.toUTCString(),
      isHtml,
      frameOptions: isStorybookPath ? 'SAMEORIGIN' : 'DENY',
      csp,
      preloadLink,
      compressible: false,
      raw: {
        body: rawBuf,
        etag: `"${hash}-raw"`,
      },
    };

    const brPath = `${fullPath}.br`;
    if (fileSet.has(brPath)) {
      const brBuf = toOwnedBytes(await readFile(brPath));
      asset.br = {
        body: brBuf,
        etag: `"${hash}-br"`,
        encoding: 'br',
      };
      asset.compressible = true;
    }

    const gzPath = `${fullPath}.gz`;
    if (fileSet.has(gzPath)) {
      const gzBuf = toOwnedBytes(await readFile(gzPath));
      asset.gz = {
        body: gzBuf,
        etag: `"${hash}-gz"`,
        encoding: 'gzip',
      };
      asset.compressible = true;
    }

    map.set(urlPath, asset);
  }

  const versionHash = createHash('sha256');
  for (const key of [
    '/index.html',
    '/storybook/index.html',
    '/storybook/iframe.html',
    '/storybook/index.json',
  ]) {
    const item = map.get(key);
    if (item) versionHash.update(item.raw.body);
  }
  const siteVersion =
    process.env.SITE_VERSION ?? versionHash.digest('hex').slice(0, 8);

  return { map, siteVersion };
}

function normalizePathname(rawPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }

  const normalized = resolve('/', decoded);
  if (!normalized.startsWith('/')) {
    return null;
  }
  return normalized;
}

function parseEncodingQuality(
  acceptEncoding: string,
  target: 'br' | 'gzip',
): number {
  let matched = false;
  let maxQ = 0;
  for (const part of acceptEncoding.split(',')) {
    const [rawName, ...params] = part.trim().split(';');
    const name = rawName?.trim().toLowerCase();
    if (name !== target) continue;
    matched = true;
    let q = 1;
    for (const param of params) {
      const [key, val] = param.split('=');
      if (key?.trim().toLowerCase() === 'q' && val !== undefined) {
        const parsed = Number(val.trim());
        q = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (q > maxQ) maxQ = q;
  }
  return matched ? maxQ : 0;
}

function selectVariant(
  asset: CachedAsset,
  acceptEncoding: string | null,
): EncodedVariant {
  if (!acceptEncoding || !asset.compressible) {
    return asset.raw;
  }
  if (asset.br && parseEncodingQuality(acceptEncoding, 'br') > 0) {
    return asset.br;
  }
  if (asset.gz && parseEncodingQuality(acceptEncoding, 'gzip') > 0) {
    return asset.gz;
  }
  return asset.raw;
}

function isNotModified(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === '*') return true;
  return ifNoneMatch
    .split(',')
    .some((tag) => tag.trim().replace(/^W\//, '') === etag);
}

function parseRequestUrl(rawUrl: string, base?: string): URL | null {
  try {
    return base ? new URL(rawUrl, base) : new URL(rawUrl);
  } catch {
    return null;
  }
}

function buildAssetHeaders(
  asset: CachedAsset,
  variant: EncodedVariant,
  siteVersion: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...BASE_SECURITY_HEADERS,
    'X-Frame-Options': asset.frameOptions,
    'Content-Type': asset.contentType,
    'Content-Length': String(variant.body.byteLength),
    'Cache-Control': asset.cacheControl,
    ETag: variant.etag,
    'Last-Modified': asset.lastModified,
  };

  if (asset.compressible) {
    headers.Vary = 'Accept-Encoding';
  }
  if (variant.encoding) {
    headers['Content-Encoding'] = variant.encoding;
  }
  if (asset.isHtml) {
    if (asset.csp) {
      headers['Content-Security-Policy'] = asset.csp;
    }
    headers['X-Site-Version'] = siteVersion;
  }
  if (asset.preloadLink) {
    headers.Link = asset.preloadLink;
  }

  return headers;
}

async function ensureBuilt(): Promise<void> {
  try {
    await stat(INDEX_FILE);
  } catch {
    console.error(
      `未找到构建产物 ${INDEX_FILE}，请先执行 "bun run build" 构建站点与 Storybook 静态产物。`,
    );
    process.exit(1);
  }
}

function registerGracefulShutdown(close: () => void | Promise<void>): void {
  let shuttingDown = false;
  const handleSignal = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void Promise.resolve(close()).finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', handleSignal);
  process.once('SIGINT', handleSignal);
}

await ensureBuilt();
const { map: assets, siteVersion } = await preloadStaticAssets();
const rootIndexAsset = assets.get('/index.html');
const storybookIndexAsset = assets.get('/storybook/index.html');
if (!rootIndexAsset || !storybookIndexAsset) {
  console.error(
    '静态产物缺少 /index.html 或 /storybook/index.html，服务无法启动。',
  );
  process.exit(1);
}

function resolveAsset(pathname: string): CachedAsset | null {
  const safePath = normalizePathname(pathname);
  if (!safePath) return null;

  if (safePath === '/') {
    return rootIndexAsset ?? null;
  }

  const direct = assets.get(safePath);
  if (direct) return direct;

  const nestedIndex = assets.get(
    safePath.endsWith('/') ? `${safePath}index.html` : `${safePath}/index.html`,
  );
  if (nestedIndex) return nestedIndex;

  // 带扩展名的未知静态资产直接返回 404，避免误回退 HTML
  if (extname(safePath) !== '') {
    return null;
  }

  // Storybook 子路径下无扩展名路由回退至 /storybook/index.html，其余路径规范返回 404
  if (safePath.startsWith('/storybook/')) {
    return storybookIndexAsset ?? null;
  }

  return null;
}

const startupNote = `已预加载 ${assets.size} 个内存静态资产，版本 ${siteVersion}（/ 首页 + /storybook/，br/gzip 零拷贝 + 内容指纹 ETag）`;

if (typeof Bun !== 'undefined') {
  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    fetch(req) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return new Response('Method Not Allowed', {
          status: 405,
          headers: {
            Allow: 'GET, HEAD',
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
          },
        });
      }

      const url = parseRequestUrl(req.url);
      if (!url) {
        return new Response('Bad Request', {
          status: 400,
          headers: {
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }
      if (url.pathname === '/healthz') {
        return new Response(req.method === 'HEAD' ? null : 'ok', {
          status: 200,
          headers: {
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      if (url.pathname === '/robots.txt') {
        return new Response(req.method === 'HEAD' ? null : ROBOTS_BODY, {
          status: 200,
          headers: {
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': String(ROBOTS_BODY.byteLength),
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }

      if (url.pathname === '/favicon.ico') {
        return new Response(null, {
          status: 204,
          headers: {
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }

      if (url.pathname === '/storybook') {
        return new Response(null, {
          status: 301,
          headers: {
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
            Location: `/storybook/${url.search}`,
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }

      const asset = resolveAsset(url.pathname);
      if (!asset) {
        return new Response('Not Found', {
          status: 404,
          headers: {
            ...BASE_SECURITY_HEADERS,
            'X-Frame-Options': 'DENY',
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      const variant = selectVariant(asset, req.headers.get('accept-encoding'));
      const headers = buildAssetHeaders(asset, variant, siteVersion);

      if (isNotModified(req.headers.get('if-none-match'), variant.etag)) {
        delete headers['Content-Length'];
        return new Response(null, { status: 304, headers });
      }

      return new Response(req.method === 'HEAD' ? null : variant.body, {
        status: 200,
        headers,
      });
    },
  });

  registerGracefulShutdown(() => server.stop(true));

  console.log(
    `[abstract-ui] Bun 静态服务已启动: http://${server.hostname}:${server.port} (${startupNote})`,
  );
} else {
  const server = createServer((req, res) => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, {
        Allow: 'GET, HEAD',
        'Content-Type': 'text/plain; charset=utf-8',
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
      });
      res.end('Method Not Allowed');
      return;
    }

    const url = parseRequestUrl(req.url ?? '/', `http://${HOST}:${PORT}`);
    if (!url) {
      res.writeHead(400, {
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end('Bad Request');
      return;
    }
    if (url.pathname === '/healthz') {
      res.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : 'ok');
      return;
    }

    if (url.pathname === '/robots.txt') {
      res.writeHead(200, {
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': String(ROBOTS_BODY.byteLength),
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(method === 'HEAD' ? undefined : ROBOTS_BODY);
      return;
    }

    if (url.pathname === '/favicon.ico') {
      res.writeHead(204, {
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
        'Cache-Control': 'public, max-age=86400',
      });
      res.end();
      return;
    }

    if (url.pathname === '/storybook') {
      res.writeHead(301, {
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
        Location: `/storybook/${url.search}`,
        'Cache-Control': 'public, max-age=86400',
      });
      res.end();
      return;
    }

    const asset = resolveAsset(url.pathname);
    if (!asset) {
      res.writeHead(404, {
        ...BASE_SECURITY_HEADERS,
        'X-Frame-Options': 'DENY',
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end('Not Found');
      return;
    }

    const acceptEncoding =
      typeof req.headers['accept-encoding'] === 'string'
        ? req.headers['accept-encoding']
        : null;
    const ifNoneMatch =
      typeof req.headers['if-none-match'] === 'string'
        ? req.headers['if-none-match']
        : null;

    const variant = selectVariant(asset, acceptEncoding);
    const headers = buildAssetHeaders(asset, variant, siteVersion);

    if (isNotModified(ifNoneMatch, variant.etag)) {
      delete headers['Content-Length'];
      res.writeHead(304, headers);
      res.end();
      return;
    }

    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : variant.body);
  });

  registerGracefulShutdown(
    () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  );

  server.listen(PORT, HOST, () => {
    console.log(
      `[abstract-ui] Node 静态服务已启动: http://${HOST}:${PORT} (${startupNote})`,
    );
  });
}
