import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const rootDir = join(import.meta.dir, '..');
const crateDir = join(rootDir, 'crates', 'image-opt-wasm');
const artifactDir = join(rootDir, 'packages', 'editor', 'wasm');
const targetDir = resolve(process.env.CARGO_TARGET_DIR?.trim() || join(crateDir, 'target'));
const builtWasm = join(targetDir, 'wasm32-unknown-unknown', 'release', 'image_opt_wasm.wasm');
const outWasm = join(artifactDir, 'image_opt_core.wasm');
const outChecksum = join(artifactDir, 'image_opt_core.wasm.sha256');

const rustFlags = `${process.env.RUSTFLAGS ?? ''} -C link-arg=--no-entry`.trim();
const proc = Bun.spawn(
  ['cargo', 'build', '--release', '--locked', '--offline', '--target', 'wasm32-unknown-unknown'],
  {
    cwd: crateDir,
    env: {
      ...process.env,
      RUSTFLAGS: rustFlags,
      SOURCE_DATE_EPOCH: process.env.SOURCE_DATE_EPOCH ?? '0',
      CARGO_TARGET_DIR: targetDir,
    },
    stdout: 'inherit',
    stderr: 'inherit',
  },
);
const exitCode = await proc.exited;
if (exitCode !== 0) {
  throw new Error(`image-opt-wasm cargo build failed with exit code ${exitCode}`);
}

await mkdir(artifactDir, { recursive: true });
await copyFile(builtWasm, outWasm);
const bytes = new Uint8Array(await Bun.file(outWasm).arrayBuffer());
const hash = createHash('sha256').update(bytes).digest('hex');
await Bun.write(outChecksum, `${hash}  image_opt_core.wasm\n`);
process.stdout.write(`built ${outWasm} (${bytes.byteLength} bytes, sha256 ${hash})\n`);
