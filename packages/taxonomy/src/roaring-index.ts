/**
 * Isomorphic unified `RoaringTaxonomyIndex` facade + browser-safe WASM instantiator (Batch 12).
 *
 * Zero `node:*` dependencies — safe to import from `@guide/kernel/client`, browsers, Web Workers,
 * and Bun/Node. Node-only file loading & SHA-256 verification live in `./wasm/loader.ts`.
 */
import {
  buildPersonalDataTrie,
  type BuildPersonalDataTrieInput,
} from "./personal-trie.ts";
import { splitTagPath } from "./paths.ts";
import {
  splitRoaringPath,
  tsTaxonomyBitmapEngine,
  type RawFacetQuery,
  type TaxonomyBitmapEngine,
  type TaxonomyBitmapEngineHandle,
} from "./roaring-ts.ts";
import type { TaxonomyTrie } from "./trie.ts";

export const TAXONOMY_WASM_ABI_VERSION = 1;
export const TAXONOMY_WASM_FORMAT_VERSION = 1;
const NO_ID = 0xffffffff;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const utf8LossyDecoder = new TextDecoder("utf-8", { ignoreBOM: true });

function normalizeUtf8String(s: string): string {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return utf8LossyDecoder.decode(utf8Encoder.encode(s));
    }
    if (c >= 0xdc00 && c <= 0xdfff) {
      return utf8LossyDecoder.decode(utf8Encoder.encode(s));
    }
  }
  return s;
}

export type FacetQuery = RawFacetQuery;

export interface FacetQueryResult {
  total: number;
  handles: string[];
}

export interface RoaringTaxonomyIndexOptions {
  /** Override backing engine (defaults to pure TS `tsTaxonomyBitmapEngine`). */
  engine?: TaxonomyBitmapEngine;
}

/** Browser-safe WASM export surface matching `crates/taxonomy-wasm/src/lib.rs` ABI v1. */
interface TaxonomyWasmExports {
  memory: WebAssembly.Memory;
  abi_version: () => number;
  format_version: () => number;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  out_ptr: () => number;
  out_len: () => number;
  clear_out?: () => void;
  last_error_code: () => number;
  idx_create: () => number;
  idx_free: (h: number) => void;
  idx_export_snapshot: (h: number) => number;
  idx_import_snapshot: (ptr: number, len: number) => number;
  idx_ensure_paths: (h: number, ptr: number, len: number) => number;
  idx_bind_batch: (h: number, ptr: number, len: number) => number;
  idx_doc_id: (h: number, ptr: number, len: number) => number;
  idx_unbind: (h: number, docId: number, ptr: number, len: number) => number;
  idx_count_node: (h: number, ptr: number, len: number) => number;
  idx_query_node: (h: number, ptr: number, len: number) => number;
  idx_doc_tags: (h: number, docId: number) => number;
  idx_query_facet: (h: number, ptr: number, len: number) => number;
  idx_facet_counts: (h: number, ptr: number, len: number) => number;
}

export type TaxonomyErrorCode = "BAD_INPUT" | "LIMIT" | "FREED" | "INTERNAL";

export interface TaxonomyError extends Error {
  taxonomyErrorCode?: TaxonomyErrorCode;
}

function createTaxonomyError(message: string, code: TaxonomyErrorCode): TaxonomyError {
  const err: TaxonomyError = new Error(message);
  err.taxonomyErrorCode = code;
  return err;
}

export function isTaxonomyCallerInputError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { taxonomyErrorCode?: unknown }).taxonomyErrorCode;
  return code === "BAD_INPUT" || code === "LIMIT" || code === "FREED";
}

function encodeStringList(chunks: Uint8Array[], list: ReadonlyArray<string>): number {
  const countBuf = new Uint8Array(4);
  new DataView(countBuf.buffer).setUint32(0, list.length, true);
  chunks.push(countBuf);
  let total = 4;
  for (const raw of list) {
    const encoded = utf8Encoder.encode(raw);
    if (encoded.byteLength > 0xffff) {
      throw createTaxonomyError("Taxonomy query string too long", "LIMIT");
    }
    const lenBuf = new Uint8Array(2);
    new DataView(lenBuf.buffer).setUint16(0, encoded.byteLength, true);
    chunks.push(lenBuf, encoded);
    total += 2 + encoded.byteLength;
  }
  return total;
}

function concatChunks(chunks: ReadonlyArray<Uint8Array>, totalLen: number): Uint8Array {
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

function encodeFacetQueryHeader(chunks: Uint8Array[], query: RawFacetQuery): number {
  let total = 0;
  total += encodeStringList(chunks, query.allOf ?? []);
  total += encodeStringList(chunks, query.anyOf ?? []);
  total += encodeStringList(chunks, query.exclude ?? []);
  return total;
}

function createWasmEngineFromExports(exports: TaxonomyWasmExports): TaxonomyBitmapEngine {
  function withInput<T>(bytes: Uint8Array, fn: (ptr: number, len: number) => T): T {
    if (bytes.byteLength === 0) return fn(0, 0);
    const ptr = exports.alloc(bytes.byteLength) >>> 0;
    if (ptr === 0) throw new Error("taxonomy wasm alloc failed");
    try {
      new Uint8Array(exports.memory.buffer, ptr, bytes.byteLength).set(bytes);
      return fn(ptr, bytes.byteLength);
    } finally {
      exports.dealloc(ptr, bytes.byteLength);
    }
  }

  function readOut(): Uint8Array {
    try {
      const ptr = exports.out_ptr() >>> 0;
      const len = exports.out_len() >>> 0;
      if (len === 0) return new Uint8Array(0);
      return new Uint8Array(exports.memory.buffer.slice(ptr, ptr + len));
    } finally {
      exports.clear_out?.();
    }
  }

  function wrapError(op: string): Error {
    const code = exports.last_error_code() >>> 0;
    const tag: TaxonomyErrorCode = code === 1 ? "BAD_INPUT" : code === 2 ? "LIMIT" : "INTERNAL";
    return createTaxonomyError(`taxonomy wasm ${op} failed (code=${code})`, tag);
  }

  function wrapHandle(handleId: number, initialDocs?: string[]): TaxonomyBitmapEngineHandle {
    let freed = false;
    const docs: string[] = initialDocs ? initialDocs.slice() : [];
    const docSet = new Set(docs);

    const ensureOpen = () => {
      if (freed) throw createTaxonomyError("RoaringTaxonomyIndex handle already freed", "FREED");
    };

    return {
      backend: "wasm",
      free() {
        if (!freed) {
          freed = true;
          exports.idx_free(handleId);
        }
      },
      getDocs() {
        return docs.slice();
      },
      ensurePaths(paths) {
        ensureOpen();
        if (paths.length === 0) return;
        const chunks: Uint8Array[] = [];
        const total = encodeStringList(chunks, paths);
        const payload = concatChunks(chunks, total);
        const ok = withInput(payload, (ptr, len) => exports.idx_ensure_paths(handleId, ptr, len));
        if (ok !== 1) throw wrapError("idx_ensure_paths");
      },
      bindBatch(bindings) {
        ensureOpen();
        if (bindings.length === 0) return 0;
        let buf = new Uint8Array(Math.max(256, bindings.length * 48));
        const ensureCap = (need: number) => {
          if (need <= buf.length) return;
          let nextCap = buf.length * 2;
          while (nextCap < need) nextCap *= 2;
          const next = new Uint8Array(nextCap);
          next.set(buf);
          buf = next;
        };
        const len = bindings.length;
        buf[0] = len & 0xff;
        buf[1] = (len >>> 8) & 0xff;
        buf[2] = (len >>> 16) & 0xff;
        buf[3] = (len >>> 24) & 0xff;
        let pos = 4;

        const pathCache = new Map<string, { bytes: Uint8Array; hasPath: boolean }>();
        let lastHandle = "";
        let lastNormHandle = "";
        let lastHandleBytes: Uint8Array | null = null;
        const internCandidates: string[] = [];
        let lastCandidateHandle = "";

        for (let i = 0; i < len; i++) {
          const item = bindings[i]!;
          let normHandle: string;
          let hBytes: Uint8Array;
          if (lastHandleBytes !== null && item.handle === lastHandle) {
            normHandle = lastNormHandle;
            hBytes = lastHandleBytes;
          } else {
            normHandle = normalizeUtf8String(item.handle);
            hBytes = utf8Encoder.encode(normHandle);
            lastHandle = item.handle;
            lastNormHandle = normHandle;
            lastHandleBytes = hBytes;
          }
          let pEntry = pathCache.get(item.path);
          if (pEntry === undefined) {
            pEntry = {
              bytes: utf8Encoder.encode(item.path),
              hasPath: splitRoaringPath(item.path).length > 0,
            };
            pathCache.set(item.path, pEntry);
          }
          const pBytes = pEntry.bytes;
          if (hBytes.byteLength > 1024 || pBytes.byteLength > 1024) {
            throw createTaxonomyError("Taxonomy binding string too long", "LIMIT");
          }
          ensureCap(pos + 4 + hBytes.byteLength + pBytes.byteLength);
          buf[pos] = hBytes.byteLength & 0xff;
          buf[pos + 1] = (hBytes.byteLength >>> 8) & 0xff;
          pos += 2;
          buf.set(hBytes, pos);
          pos += hBytes.byteLength;
          buf[pos] = pBytes.byteLength & 0xff;
          buf[pos + 1] = (pBytes.byteLength >>> 8) & 0xff;
          pos += 2;
          buf.set(pBytes, pos);
          pos += pBytes.byteLength;

          if (normHandle && pEntry.hasPath && normHandle !== lastCandidateHandle) {
            lastCandidateHandle = normHandle;
            internCandidates.push(normHandle);
          }
        }
        const payload = buf.subarray(0, pos);
        const ok = withInput(payload, (ptr, byteLen) =>
          exports.idx_bind_batch(handleId, ptr, byteLen),
        );
        if (ok !== 1) throw wrapError("idx_bind_batch");
        // Track interning order identically to Rust (first non-empty bind interns handle).
        for (let i = 0; i < internCandidates.length; i++) {
          const h = internCandidates[i]!;
          if (!docSet.has(h)) {
            docSet.add(h);
            docs.push(h);
          }
        }
        const out = readOut();
        return new DataView(out.buffer, out.byteOffset, out.byteLength).getUint32(0, true);
      },
      getDocId(handle) {
        ensureOpen();
        const bytes = utf8Encoder.encode(handle);
        const id = withInput(bytes, (ptr, len) => exports.idx_doc_id(handleId, ptr, len)) >>> 0;
        return id === NO_ID ? -1 : id;
      },
      unbindByDocId(docId, path) {
        ensureOpen();
        if (!Number.isInteger(docId) || docId < 0 || docId >= 0xffffffff) return false;
        const pBytes = utf8Encoder.encode(path);
        const ok = withInput(pBytes, (ptr, len) =>
          exports.idx_unbind(handleId, docId >>> 0, ptr, len),
        );
        if (ok !== 1) throw wrapError("idx_unbind");
        const out = readOut();
        return out[0] === 1;
      },
      countNode(path) {
        ensureOpen();
        const pBytes = utf8Encoder.encode(path);
        return (
          withInput(pBytes, (ptr, len) => exports.idx_count_node(handleId, ptr, len)) >>> 0
        );
      },
      queryNode(path) {
        ensureOpen();
        const pBytes = utf8Encoder.encode(path);
        const ok = withInput(pBytes, (ptr, len) => exports.idx_query_node(handleId, ptr, len));
        if (ok !== 1) throw wrapError("idx_query_node");
        const out = readOut();
        const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
        const count = view.getUint32(0, true);
        const ids: number[] = [];
        for (let i = 0; i < count; i++) ids.push(view.getUint32(4 + i * 4, true));
        return ids;
      },
      docTags(docId) {
        ensureOpen();
        if (!Number.isInteger(docId) || docId < 0 || docId >= 0xffffffff) return [];
        const ok = exports.idx_doc_tags(handleId, docId >>> 0);
        if (ok !== 1) throw wrapError("idx_doc_tags");
        const out = readOut();
        const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
        const count = view.getUint32(0, true);
        const paths: string[] = [];
        let pos = 4;
        for (let i = 0; i < count; i++) {
          const len = view.getUint16(pos, true);
          pos += 2;
          paths.push(utf8Decoder.decode(out.subarray(pos, pos + len)));
          pos += len;
        }
        return paths;
      },
      queryFacet(query) {
        ensureOpen();
        const chunks: Uint8Array[] = [];
        let total = encodeFacetQueryHeader(chunks, query);
        const tail = new Uint8Array(8);
        const tailView = new DataView(tail.buffer);
        const rawOffset = query.offset ?? 0;
        const normOffset =
          Number.isNaN(rawOffset) || rawOffset <= 0
            ? 0
            : rawOffset === Infinity
              ? NO_ID
              : Math.min(NO_ID, Math.floor(rawOffset));
        tailView.setUint32(0, normOffset, true);
        const lim =
          query.limit === undefined || query.limit < 0 || query.limit === Infinity
            ? NO_ID
            : Number.isNaN(query.limit)
              ? 0
              : Math.min(NO_ID, Math.floor(query.limit));
        tailView.setUint32(4, lim, true);
        chunks.push(tail);
        total += 8;

        const payload = concatChunks(chunks, total);
        const ok = withInput(payload, (ptr, len) => exports.idx_query_facet(handleId, ptr, len));
        if (ok !== 1) throw wrapError("idx_query_facet");
        const out = readOut();
        const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
        const matchedTotal = view.getUint32(0, true);
        const retCount = view.getUint32(4, true);
        const docIds: number[] = [];
        for (let i = 0; i < retCount; i++) docIds.push(view.getUint32(8 + i * 4, true));
        return { total: matchedTotal, docIds };
      },
      facetCounts(baseQuery, candidates) {
        ensureOpen();
        const chunks: Uint8Array[] = [];
        let total = encodeFacetQueryHeader(chunks, baseQuery);
        total += encodeStringList(chunks, candidates);
        const payload = concatChunks(chunks, total);
        const ok = withInput(payload, (ptr, len) => exports.idx_facet_counts(handleId, ptr, len));
        if (ok !== 1) throw wrapError("idx_facet_counts");
        const out = readOut();
        const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
        const count = view.getUint32(0, true);
        const counts: number[] = [];
        for (let i = 0; i < count; i++) counts.push(view.getUint32(4 + i * 4, true));
        return counts;
      },
      exportSnapshot() {
        ensureOpen();
        const ok = exports.idx_export_snapshot(handleId);
        if (ok !== 1) throw wrapError("idx_export_snapshot");
        return readOut();
      },
    };
  }

  function extractSnapshotDocs(bytes: Uint8Array): string[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength < 20) throw createTaxonomyError("QPTX snapshot truncated", "BAD_INPUT");
    const docCount = view.getUint32(8, true);
    let pos = 20;
    const docs: string[] = [];
    for (let i = 0; i < docCount; i++) {
      const len = view.getUint32(pos, true);
      pos += 4;
      docs.push(utf8Decoder.decode(bytes.subarray(pos, pos + len)));
      pos += len;
    }
    return docs;
  }

  return {
    backend: "wasm",
    create() {
      const h = exports.idx_create() >>> 0;
      if (h === 0) throw wrapError("idx_create");
      return wrapHandle(h);
    },
    importSnapshot(bytes) {
      const h = withInput(bytes, (ptr, len) => exports.idx_import_snapshot(ptr, len)) >>> 0;
      if (h === 0) throw wrapError("idx_import_snapshot");
      return wrapHandle(h, extractSnapshotDocs(bytes));
    },
  };
}

/**
 * Browser-safe synchronous instantiation of the self-built `taxonomy_core.wasm` module from bytes.
 * Verifies zero host imports, ABI v1, and QPTX format v1.
 */
export function instantiateTaxonomyWasmFromBytes(bytes: Uint8Array): TaxonomyBitmapEngine {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const mod = new WebAssembly.Module(buf);
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length !== 0) {
    throw new Error(`taxonomy wasm must have 0 host imports, got ${imports.length}`);
  }
  const instance = new WebAssembly.Instance(mod, {});
  const exports = instance.exports as unknown as Partial<TaxonomyWasmExports>;
  for (const name of [
    "memory",
    "abi_version",
    "format_version",
    "alloc",
    "dealloc",
    "out_ptr",
    "out_len",
    "last_error_code",
    "idx_create",
    "idx_free",
    "idx_export_snapshot",
    "idx_import_snapshot",
    "idx_ensure_paths",
    "idx_bind_batch",
    "idx_doc_id",
    "idx_unbind",
    "idx_count_node",
    "idx_query_node",
    "idx_doc_tags",
    "idx_query_facet",
    "idx_facet_counts",
  ] as const) {
    if (!(name in exports)) {
      throw new Error(`taxonomy wasm missing export: ${name}`);
    }
  }
  const abi = exports.abi_version!();
  if (abi !== TAXONOMY_WASM_ABI_VERSION) {
    throw new Error(`taxonomy wasm abi_version mismatch: ${abi}`);
  }
  const fmt = exports.format_version!();
  if (fmt !== TAXONOMY_WASM_FORMAT_VERSION) {
    throw new Error(`taxonomy wasm format_version mismatch: ${fmt}`);
  }
  return createWasmEngineFromExports(exports as TaxonomyWasmExports);
}

// ---------------------------------------------------------------------------
// Unified Public Facade: RoaringTaxonomyIndex
// ---------------------------------------------------------------------------

export class RoaringTaxonomyIndex {
  private readonly inner: TaxonomyBitmapEngineHandle;
  private docHandles: string[];

  private constructor(inner: TaxonomyBitmapEngineHandle) {
    this.inner = inner;
    this.docHandles = inner.getDocs();
  }

  get backend(): "ts" | "wasm" {
    return this.inner.backend;
  }

  static create(options?: RoaringTaxonomyIndexOptions): RoaringTaxonomyIndex {
    const engine = options?.engine ?? tsTaxonomyBitmapEngine;
    return new RoaringTaxonomyIndex(engine.create());
  }

  static fromTrie(
    trie: TaxonomyTrie,
    options?: RoaringTaxonomyIndexOptions,
  ): RoaringTaxonomyIndex {
    const index = RoaringTaxonomyIndex.create(options);
    try {
      const paths: string[] = [];
      const collectPaths = (node: TaxonomyTrie["root"]) => {
        if (node.children.size === 0) return;
        if (node.children.size === 1) {
          for (const child of node.children.values()) {
            paths.push(child.path);
            collectPaths(child);
          }
          return;
        }
        const children = Array.from(node.children.values()).sort((a, b) =>
          a.label < b.label ? -1 : a.label > b.label ? 1 : 0,
        );
        for (let i = 0; i < children.length; i++) {
          const child = children[i]!;
          paths.push(child.path);
          collectPaths(child);
        }
      };
      collectPaths(trie.root);
      if (paths.length > 0) {
        index.inner.ensurePaths(paths);
      }
      const bindings: Array<{ handle: string; path: string }> = [];
      for (const [resourceId, resPaths] of trie.resourcePaths.entries()) {
        for (const path of resPaths) {
          bindings.push({ handle: resourceId, path });
        }
      }
      if (bindings.length > 0) {
        index.inner.bindBatch(bindings);
        index.docHandles = index.inner.getDocs();
      }
      return index;
    } catch (err) {
      index.dispose();
      throw err;
    }
  }

  static fromPersonalData(
    input: BuildPersonalDataTrieInput,
    options?: RoaringTaxonomyIndexOptions,
  ): RoaringTaxonomyIndex {
    const trie = buildPersonalDataTrie(input);
    return RoaringTaxonomyIndex.fromTrie(trie, options);
  }

  static importSnapshot(
    bytes: Uint8Array,
    options?: RoaringTaxonomyIndexOptions,
  ): RoaringTaxonomyIndex {
    const engine = options?.engine ?? tsTaxonomyBitmapEngine;
    return new RoaringTaxonomyIndex(engine.importSnapshot(bytes));
  }

  /** Free underlying WASM arena slot (safe no-op on TS backend). */
  dispose(): void {
    this.inner.free();
  }

  ensurePath(path: string): void {
    if (splitTagPath(path).length === 0) return;
    this.inner.ensurePaths([path]);
  }

  bindBatch(bindings: ReadonlyArray<{ handle: string; path: string }>): number {
    const added = this.inner.bindBatch(bindings);
    this.docHandles = this.inner.getDocs();
    return added;
  }

  addResource(handle: string, path: string): boolean {
    if (!handle || splitRoaringPath(path).length === 0) return false;
    const added = this.inner.bindBatch([{ handle, path }]);
    if (added > 0) {
      this.docHandles = this.inner.getDocs();
      return true;
    }
    return false;
  }

  removeResource(handle: string, path: string): boolean {
    const docId = this.inner.getDocId(handle);
    if (docId < 0) return false;
    return this.inner.unbindByDocId(docId, path);
  }

  countNode(path: string): number {
    return this.inner.countNode(path);
  }

  queryNode(path: string): string[] {
    const ids = this.inner.queryNode(path);
    return ids.map((id) => this.docHandles[id]!);
  }

  listResourceTags(handle: string): string[] {
    const docId = this.inner.getDocId(handle);
    if (docId < 0) return [];
    return this.inner.docTags(docId);
  }

  queryFacet(query: FacetQuery): FacetQueryResult {
    const res = this.inner.queryFacet(query);
    const handles = res.docIds.map((id) => this.docHandles[id]!);
    return { total: res.total, handles };
  }

  computeFacetCounts(
    baseQuery: FacetQuery,
    candidatePaths: ReadonlyArray<string>,
  ): Record<string, number> {
    const counts = this.inner.facetCounts(baseQuery, candidatePaths);
    const out: Record<string, number> = {};
    for (let i = 0; i < candidatePaths.length; i++) {
      Object.defineProperty(out, candidatePaths[i]!, {
        value: counts[i]!,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }

  exportSnapshot(): Uint8Array {
    return this.inner.exportSnapshot();
  }
}
