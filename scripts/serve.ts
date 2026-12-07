import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

const STATIC_DIR = resolve(import.meta.dirname, '..', 'storybook-static');
const INDEX_FILE = join(STATIC_DIR, 'index.html');
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '127.0.0.1';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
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

function resolveSafePath(pathname: string): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const relativePath = decodedPath.replace(/^\/+/, '');
  const candidate = resolve(STATIC_DIR, relativePath || 'index.html');
  if (
    candidate !== STATIC_DIR &&
    !candidate.startsWith(`${STATIC_DIR}${sep}`)
  ) {
    return null;
  }
  return candidate;
}

async function ensureBuilt(): Promise<void> {
  if (typeof Bun !== 'undefined') {
    const exists = await Bun.file(INDEX_FILE).exists();
    if (!exists) {
      console.error(
        `未找到构建产物 ${INDEX_FILE}，请先执行 "bun run build" 构建 Storybook 静态站点。`,
      );
      process.exit(1);
    }
    return;
  }

  try {
    await stat(INDEX_FILE);
  } catch {
    console.error(
      `未找到构建产物 ${INDEX_FILE}，请先执行 "bun run build" 构建 Storybook 静态站点。`,
    );
    process.exit(1);
  }
}

async function resolveStaticFile(pathname: string): Promise<string | null> {
  const safePath = resolveSafePath(pathname);
  if (!safePath) return null;

  try {
    const info = await stat(safePath);
    if (info.isFile()) return safePath;
    if (info.isDirectory()) {
      const nestedIndex = join(safePath, 'index.html');
      const nestedInfo = await stat(nestedIndex);
      if (nestedInfo.isFile()) return nestedIndex;
    }
  } catch {
    // 静态文件不存在时回退至 SPA 入口 index.html
  }

  return INDEX_FILE;
}

await ensureBuilt();

if (typeof Bun !== 'undefined') {
  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    async fetch(req) {
      const url = new URL(req.url);
      const target = await resolveStaticFile(url.pathname);
      if (!target) {
        return new Response('Bad Request', { status: 400 });
      }
      return new Response(Bun.file(target));
    },
  });

  console.log(
    `[abstract-ui] Bun 静态预览服务已启动: http://${server.hostname}:${server.port}`,
  );
} else {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
    const target = await resolveStaticFile(url.pathname);
    if (!target) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    try {
      const content = await readFile(target);
      const contentType =
        MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `[abstract-ui] Node 静态预览服务已启动: http://${HOST}:${PORT}`,
    );
  });
}
