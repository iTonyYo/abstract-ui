import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { $ } from 'bun';

const rootDir = resolve(import.meta.dirname, '..');

const cleanTargets = [
  'storybook-static',
  'dist',
  'coverage',
  '.cache',
  'node_modules',
];

for (const target of cleanTargets) {
  const fullPath = resolve(rootDir, target);
  await rm(fullPath, { recursive: true, force: true });
}

await $`bun install`.cwd(rootDir);
