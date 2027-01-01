import { spawn } from 'bun';
import { resolve } from 'node:path';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const REMOTE_HOST = process.env.DEPLOY_HOST ?? 'woz';
const REMOTE_DIR = process.env.DEPLOY_DIR ?? '~/srv/stacks/abstract-ui';
const HOST_BIND = process.env.HOST_BIND ?? '0.0.0.0';
const PORT = process.env.PORT ?? '8089';

const HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9._@-]*$/;
const REMOTE_DIR_RE = /^(?:~\/|\/)[a-zA-Z0-9._/-]+$/;
const HOST_BIND_IPV4_OR_HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/;
const HOST_BIND_IPV6_RE = /^(?=.*:)[0-9a-fA-F:.]+$/;
const PORT_RE = /^[1-9]\d{0,4}$/;

function assertValidEnv(): number {
  if (!HOST_RE.test(REMOTE_HOST)) {
    throw new Error(`非法 DEPLOY_HOST: ${JSON.stringify(REMOTE_HOST)}`);
  }
  if (!REMOTE_DIR_RE.test(REMOTE_DIR) || REMOTE_DIR.split('/').includes('..')) {
    throw new Error(`非法 DEPLOY_DIR: ${JSON.stringify(REMOTE_DIR)}`);
  }
  if (
    !HOST_BIND_IPV4_OR_HOST_RE.test(HOST_BIND) &&
    !HOST_BIND_IPV6_RE.test(HOST_BIND)
  ) {
    throw new Error(`非法 HOST_BIND: ${JSON.stringify(HOST_BIND)}`);
  }
  if (!PORT_RE.test(PORT)) {
    throw new Error(`非法 PORT: ${JSON.stringify(PORT)}`);
  }
  const portNum = Number(PORT);
  if (portNum < 1 || portNum > 65535) {
    throw new Error(`PORT 超出有效范围 (1-65535): ${PORT}`);
  }
  return portNum;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function quoteRemotePath(path: string, suffix = ''): string {
  if (path.startsWith('~/')) {
    return `"$HOME/"${shellQuote(`${path.slice(2)}${suffix}`)}`;
  }
  return shellQuote(`${path}${suffix}`);
}

const validatedPort = assertValidEnv();
const remoteDirQuoted = quoteRemotePath(REMOTE_DIR);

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
  '--',
  REMOTE_HOST,
  `mkdir -p ${quoteRemotePath(REMOTE_DIR, '/scripts')} ${quoteRemotePath(REMOTE_DIR, '/dist')} && rm -rf ${quoteRemotePath(REMOTE_DIR, '/storybook-static')}`,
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

console.log(
  `[deploy] 3/4 在 ${REMOTE_HOST} 上持久化 .env 并通过 Podman 重建启动容器...`,
);
const hostBindCompose = HOST_BIND.includes(':') ? `[${HOST_BIND}]` : HOST_BIND;
const envLines = [
  `HOST_BIND=${HOST_BIND}`,
  `HOST_BIND_COMPOSE=${hostBindCompose}`,
  `PORT=${validatedPort}`,
  'CONTAINER_TARGET=prebuilt',
];
const remoteCmd = [
  'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"',
  `cd ${remoteDirQuoted}`,
  `printf '%s\\n' ${envLines.map(shellQuote).join(' ')} > .env`,
  'podman build --format docker --target prebuilt -f Containerfile -t localhost/abstract-ui:latest .',
  'podman-compose -f compose.yaml up -d --force-recreate --no-build abstract-ui',
].join(' && ');
await run(['ssh', '--', REMOTE_HOST, remoteCmd]);

console.log(`[deploy] 4/4 验证 ${REMOTE_HOST} 源站端口绑定与健康状态...`);
const healthHost =
  HOST_BIND === '0.0.0.0'
    ? '127.0.0.1'
    : HOST_BIND === '::'
      ? '[::1]'
      : hostBindCompose;
const healthUrl = shellQuote(`http://${healthHost}:${validatedPort}/healthz`);
await run([
  'ssh',
  '--',
  REMOTE_HOST,
  [
    'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"',
    `for i in 1 2 3 4 5 6 7 8 9 10; do curl -fsS ${healthUrl} && echo " OK" && break; sleep 0.5; done`,
    `curl -fsS ${healthUrl} >/dev/null`,
    `podman port abstract-ui 8080/tcp | grep -Fx ${shellQuote(`${HOST_BIND.includes(':') ? `[${HOST_BIND}]` : HOST_BIND}:${validatedPort}`)}`,
  ].join(' && '),
]);

console.log(
  `[deploy] 部署完成: ${REMOTE_HOST} 已在 ${HOST_BIND}:${validatedPort} 稳定运行。`,
);
