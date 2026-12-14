import { spawn } from 'bun';
import { resolve } from 'node:path';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const REMOTE_HOST = process.env.DEPLOY_HOST ?? 'woz';
const REMOTE_DIR = process.env.DEPLOY_DIR ?? '~/srv/stacks/abstract-ui';
const HOST_BIND = process.env.HOST_BIND ?? '0.0.0.0';
const PORT = process.env.PORT ?? '8089';

async function run(cmd: string[], cwd = ROOT_DIR): Promise<void> {
  const proc = spawn(cmd, {
    cwd,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`命令执行失败 (${code}): ${cmd.join(' ')}`);
  }
}

console.log('[deploy] 1/4 本地构建并预压缩站点与 Storybook 静态产物...');
await run(['bun', 'run', 'build']);

console.log(
  `[deploy] 2/4 同步构建产物与部署编排至 ${REMOTE_HOST}:${REMOTE_DIR}...`,
);
await run([
  'ssh',
  REMOTE_HOST,
  `mkdir -p ${REMOTE_DIR}/scripts ${REMOTE_DIR}/dist && rm -rf ${REMOTE_DIR}/storybook-static`,
]);
await run([
  'rsync',
  '-az',
  '--delete',
  'dist/',
  `${REMOTE_HOST}:${REMOTE_DIR}/dist/`,
]);
await run([
  'rsync',
  '-az',
  'scripts/serve.ts',
  `${REMOTE_HOST}:${REMOTE_DIR}/scripts/serve.ts`,
]);
await run([
  'rsync',
  '-az',
  'Containerfile',
  'compose.yaml',
  `${REMOTE_HOST}:${REMOTE_DIR}/`,
]);

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

console.log(
  `[deploy] 3/4 在 ${REMOTE_HOST} 上持久化 .env 并通过 Podman 重建启动容器...`,
);
const envLines = [
  `HOST_BIND=${HOST_BIND}`,
  `PORT=${PORT}`,
  'CONTAINER_TARGET=prebuilt',
];
const remoteCmd = [
  'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"',
  `cd ${REMOTE_DIR}`,
  `printf '%s\\n' ${envLines.map(shellQuote).join(' ')} > .env`,
  'podman build --format docker --target prebuilt -f Containerfile -t localhost/abstract-ui:latest .',
  'podman-compose -f compose.yaml up -d --force-recreate --no-build abstract-ui',
].join(' && ');
await run(['ssh', REMOTE_HOST, remoteCmd]);

console.log(`[deploy] 4/4 验证 ${REMOTE_HOST} 源站端口绑定与健康状态...`);
await run([
  'ssh',
  REMOTE_HOST,
  [
    'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"',
    `for i in 1 2 3 4 5 6 7 8 9 10; do curl -fsS http://127.0.0.1:${PORT}/healthz && echo " OK" && break; sleep 0.5; done`,
    `curl -fsS http://127.0.0.1:${PORT}/healthz >/dev/null`,
    `podman port abstract-ui 8080/tcp | grep -Fx ${shellQuote(`${HOST_BIND}:${PORT}`)}`,
  ].join(' && '),
]);

console.log(
  `[deploy] 部署完成: ${REMOTE_HOST} 已在 ${HOST_BIND}:${PORT} 稳定运行。`,
);
