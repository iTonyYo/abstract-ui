/**
 * Unified `MermaidCoreEngine` strategy adapter:
 * - Frame 0 runs synchronously on `tsMermaidCoreEngine` (0ms blocking).
 * - In the background, `ensureMermaidCoreEngine()` fetches `/wasm/mermaid_core.wasm`,
 *   fail-closed verifies sibling `.sha256` via WebCrypto, runs a deterministic self-test,
 *   and seamlessly upgrades the active synchronous engine to `WasmMermaidCoreEngine`.
 * - Any fetch/SRI/instantiation failure or runtime trap sticky-falls back to TS cleanly.
 */

import {
  tsMermaidCoreEngine,
  type MermaidCoreEngine,
  type MermaidDiagnostic,
  type MermaidFingerprint,
} from './mermaid-core.ts';

export const MERMAID_WASM_ABI_VERSION = 1;

interface MermaidWasmExports {
  memory: WebAssembly.Memory;
  abi_version(): number;
  last_error_code(): number;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  op_tokenize(ptr: number, len: number): number;
  op_prevalidate(ptr: number, len: number): number;
  op_fingerprint(ptr: number, len: number): number;
  op_extract_search_terms(ptr: number, len: number): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bindExports(instance: WebAssembly.Instance): MermaidWasmExports {
  const ex = instance.exports as unknown as MermaidWasmExports;
  if (!ex.memory || typeof ex.abi_version !== 'function' || ex.abi_version() !== MERMAID_WASM_ABI_VERSION) {
    throw new Error('mermaid-core-wasm ABI version mismatch');
  }
  return ex;
}

class MermaidWasmLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MermaidWasmLimitError';
  }
}

function invokeBytes(
  ex: MermaidWasmExports,
  fn: (ptr: number, len: number) => number,
  source: string,
): Uint8Array {
  const bytes = encoder.encode(source);
  const len = bytes.byteLength;
  if (len > 4 * 1024 * 1024) {
    throw new MermaidWasmLimitError('mermaid-core-wasm input exceeds 4 MiB limit');
  }
  const ptr = len > 0 ? ex.alloc(len) : 0;
  if (len > 0 && ptr === 0) {
    const code = ex.last_error_code();
    if (code === 2 || code === 0) {
      throw new MermaidWasmLimitError(`mermaid-core-wasm alloc limit/OOM (code=${code})`);
    }
    throw new Error(`mermaid-core-wasm alloc failed (code=${code})`);
  }
  try {
    if (len > 0) {
      new Uint8Array(ex.memory.buffer, ptr, len).set(bytes);
    }
    const rc = fn(ptr, len);
    if (rc === 2) {
      throw new MermaidWasmLimitError('mermaid-core-wasm ERR_LIMIT');
    }
    if (rc !== 0) {
      throw new Error(`mermaid-core-wasm op failed (rc=${rc})`);
    }
    const oPtr = ex.out_ptr();
    const oLen = ex.out_len();
    if (oLen === 0) return new Uint8Array(0);
    return new Uint8Array(ex.memory.buffer, oPtr, oLen).slice();
  } finally {
    if (len > 0 && ptr !== 0) {
      try {
        ex.dealloc(ptr, len);
      } catch {
        // preserve original trap/error
      }
    }
  }
}

export function createWasmMermaidCoreEngine(
  instance: WebAssembly.Instance,
  opts?: { fallbackOnError?: boolean },
): MermaidCoreEngine {
  const ex = bindExports(instance);
  const fallbackOnError = opts?.fallbackOnError !== false;
  const wrap = <T>(run: () => T, fallback: () => T): T => {
    try {
      return run();
    } catch (err) {
      if (!fallbackOnError) throw err;
      if (!(err instanceof MermaidWasmLimitError)) {
        setMermaidCoreWasmDisabled(true);
      }
      return fallback();
    }
  };
  return {
    backend: 'wasm',
    tokenize(source: string): Uint32Array {
      return wrap(() => {
        const raw = invokeBytes(ex, (p, l) => ex.op_tokenize(p, l), source);
        const count = raw.byteLength >>> 2;
        const out = new Uint32Array(count);
        const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        for (let i = 0; i < count; i += 1) out[i] = dv.getUint32(i * 4, true);
        return out;
      }, () => tsMermaidCoreEngine.tokenize(source));
    },
    prevalidate(source: string): MermaidDiagnostic[] {
      return wrap(() => {
        const raw = invokeBytes(ex, (p, l) => ex.op_prevalidate(p, l), source);
        return JSON.parse(decoder.decode(raw)) as MermaidDiagnostic[];
      }, () => tsMermaidCoreEngine.prevalidate(source));
    },
    fingerprint(source: string): MermaidFingerprint {
      return wrap(() => {
        const raw = invokeBytes(ex, (p, l) => ex.op_fingerprint(p, l), source);
        return JSON.parse(decoder.decode(raw)) as MermaidFingerprint;
      }, () => tsMermaidCoreEngine.fingerprint(source));
    },
    extractSearchTerms(source: string): string {
      return wrap(() => {
        const raw = invokeBytes(ex, (p, l) => ex.op_extract_search_terms(p, l), source);
        return decoder.decode(raw);
      }, () => tsMermaidCoreEngine.extractSearchTerms(source));
    },
  };
}

function runSelfTest(engine: MermaidCoreEngine): void {
  const samples = [
    'flowchart LR\n  %% note\n  A["🚀 网关"] --> B["核心服务"]',
    '%%{init: {"theme": "dark"}}%%\r\nsequenceDiagram\r\n  Alice->>Bob: "hi"',
    'erDiagram\n  USER ||--o{ ORDER : places',
    '',
  ];
  for (const sample of samples) {
    const expectedFp = tsMermaidCoreEngine.fingerprint(sample);
    const actualFp = engine.fingerprint(sample);
    if (actualFp.seed !== expectedFp.seed || actualFp.fp !== expectedFp.fp) {
      throw new Error('mermaid-core-wasm self-test fingerprint mismatch');
    }
    const expTok = tsMermaidCoreEngine.tokenize(sample);
    const actTok = engine.tokenize(sample);
    if (actTok.length !== expTok.length) {
      throw new Error('mermaid-core-wasm self-test token count mismatch');
    }
    for (let i = 0; i < expTok.length; i += 1) {
      if (actTok[i] !== expTok[i]) {
        throw new Error('mermaid-core-wasm self-test token mismatch');
      }
    }
    const expDiag = tsMermaidCoreEngine.prevalidate(sample);
    const actDiag = engine.prevalidate(sample);
    if (JSON.stringify(actDiag) !== JSON.stringify(expDiag)) {
      throw new Error('mermaid-core-wasm self-test prevalidate mismatch');
    }
    const expTerms = tsMermaidCoreEngine.extractSearchTerms(sample);
    const actTerms = engine.extractSearchTerms(sample);
    if (actTerms !== expTerms) {
      throw new Error('mermaid-core-wasm self-test search terms mismatch');
    }
  }
}

async function verifyWasmSha256(url: string, bytes: Uint8Array): Promise<void> {
  if (!globalThis.crypto?.subtle?.digest) {
    throw new Error('WebCrypto subtle.digest unavailable');
  }
  const hashRes = await fetch(`${url}.sha256`, { cache: 'no-cache' });
  if (!hashRes.ok) throw new Error(`HTTP ${hashRes.status} fetching ${url}.sha256`);
  const expected = (await hashRes.text()).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    throw new Error(`invalid sha256 digest at ${url}.sha256`);
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if (actual !== expected) {
    throw new Error(`mermaid-core-wasm integrity mismatch`);
  }
}

let activeEngine: MermaidCoreEngine = tsMermaidCoreEngine;
let activeVerified = false;
let activeEngineUrl: string | null = null;
let forceDisabled = false;
let disableEpoch = 0;
const initPromisesByUrl = new Map<string, Promise<MermaidCoreEngine>>();
const integrityFailedUrls = new Set<string>();

export function setMermaidCoreWasmDisabled(disabled: boolean): void {
  forceDisabled = disabled;
  if (disabled) {
    disableEpoch += 1;
    activeVerified = false;
    activeEngine = tsMermaidCoreEngine;
    activeEngineUrl = null;
    initPromisesByUrl.clear();
  } else {
    integrityFailedUrls.clear();
  }
}

export function getMermaidCoreEngine(): MermaidCoreEngine {
  return forceDisabled ? tsMermaidCoreEngine : activeEngine;
}

export async function instantiateMermaidCoreFromBytes(bytes: Uint8Array): Promise<MermaidCoreEngine> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const mod = await WebAssembly.compile(copy);
  const instance = await WebAssembly.instantiate(mod, {});
  const strictEngine = createWasmMermaidCoreEngine(instance, { fallbackOnError: false });
  runSelfTest(strictEngine);
  return createWasmMermaidCoreEngine(instance, { fallbackOnError: true });
}

export async function ensureMermaidCoreEngine(opts?: {
  wasmUrl?: string;
  verifyIntegrity?: boolean;
}): Promise<MermaidCoreEngine> {
  if (forceDisabled) return tsMermaidCoreEngine;
  const wantVerify = opts?.verifyIntegrity !== false;
  const url = opts?.wasmUrl ?? '/wasm/mermaid_core.wasm';
  if (integrityFailedUrls.has(url)) return tsMermaidCoreEngine;
  if (activeEngine.backend === 'wasm' && activeEngineUrl === url && (!wantVerify || activeVerified)) {
    return activeEngine;
  }
  const cacheKey = `${url}|${wantVerify ? '1' : '0'}`;
  const existing = initPromisesByUrl.get(cacheKey);
  if (existing) return existing;
  const myEpoch = disableEpoch;
  let loader!: Promise<MermaidCoreEngine>;
  loader = (async () => {
    let integrityOrVerifyFailure = false;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (wantVerify) {
        integrityOrVerifyFailure = true;
        await verifyWasmSha256(url, bytes);
      }
      const engine = await instantiateMermaidCoreFromBytes(bytes);
      integrityOrVerifyFailure = false;
      if (!forceDisabled && myEpoch === disableEpoch && !integrityFailedUrls.has(url)) {
        // Never allow an unverified load to clobber an already SHA-256 verified engine.
        if (wantVerify || !activeVerified) {
          activeEngine = engine;
          activeVerified = wantVerify ? true : activeVerified;
          activeEngineUrl = url;
        }
      }
      if (initPromisesByUrl.get(cacheKey) === loader) initPromisesByUrl.delete(cacheKey);
      return getMermaidCoreEngine();
    } catch (err) {
      if (initPromisesByUrl.get(cacheKey) === loader) initPromisesByUrl.delete(cacheKey);
      const isShaFetchTransient =
        err instanceof TypeError ||
        (err instanceof Error && /^HTTP (?:408|429|5\d\d) fetching /.test(err.message));
      if (wantVerify && integrityOrVerifyFailure && !isShaFetchTransient) {
        integrityFailedUrls.add(url);
        if (activeEngineUrl === url) {
          disableEpoch += 1;
          activeVerified = false;
          activeEngine = tsMermaidCoreEngine;
          activeEngineUrl = null;
        }
      }
      return getMermaidCoreEngine();
    } finally {
      if (initPromisesByUrl.get(cacheKey) === loader) initPromisesByUrl.delete(cacheKey);
    }
  })();
  initPromisesByUrl.set(cacheKey, loader);
  return loader;
}
