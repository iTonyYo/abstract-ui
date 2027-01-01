import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const rootDir = join(import.meta.dir, '..');
const crateDir = join(rootDir, 'crates', 'mermaid-core-wasm');
const artifactDir = join(rootDir, 'packages', 'element-sdk', 'wasm');
const targetDir = resolve(process.env.CARGO_TARGET_DIR?.trim() || join(crateDir, 'target'));
const builtWasm = join(targetDir, 'wasm32-unknown-unknown', 'release', 'mermaid_core_wasm.wasm');
const outWasm = join(artifactDir, 'mermaid_core.wasm');
const outChecksum = join(artifactDir, 'mermaid_core.wasm.sha256');

const rustFlags = `${process.env.RUSTFLAGS ?? ''} -C link-arg=--no-entry`.trim();
const cargoArgs = ['build', '--release', '--locked', '--offline', '--target', 'wasm32-unknown-unknown'];
const proc = Bun.spawn(['cargo', ...cargoArgs], {
  cwd: crateDir,
  env: {
    ...process.env,
    RUSTFLAGS: rustFlags,
    SOURCE_DATE_EPOCH: process.env.SOURCE_DATE_EPOCH ?? '0',
    CARGO_TARGET_DIR: targetDir,
  },
  stdout: 'inherit',
  stderr: 'inherit',
});
const exitCode = await proc.exited;
if (exitCode !== 0) {
  throw new Error(`mermaid-core-wasm cargo build failed with exit code ${exitCode}`);
}

await mkdir(artifactDir, { recursive: true });
await copyFile(builtWasm, outWasm);
const bytes = new Uint8Array(await Bun.file(outWasm).arrayBuffer());
const hash = createHash('sha256').update(bytes).digest('hex');
await Bun.write(outChecksum, `${hash}  mermaid_core.wasm\n`);
process.stdout.write(`built ${outWasm} (${bytes.byteLength} bytes, sha256 ${hash})\n`);
