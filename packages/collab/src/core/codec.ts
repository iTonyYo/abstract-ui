/**
 * GPCR v1 wire payload codecs (ADR 0006 §3).
 *
 * Every payload is wrapped in the 6-byte `GPCR` header (`magic | version | kind`) defined
 * in `../protocol.ts`. Layouts (all integers unsigned LEB128 varints unless noted):
 *
 * state / checkpoint payload:
 *   svCount,  (actor, clock) * svCount            # state vector (contiguous insert frontier)
 *   runCount, run * runCount                      # doc-order runs
 *     run := actor, startClock, flags(u8; bit0=deleted), originActor, originClock, byteLen, utf8
 *            (kind=checkpoint compact tombstone: flags=1 + byteLen=0 is followed by a
 *             code-point `len` varint instead of UTF-8 bytes; deletes are still a union and
 *             canonical state encodes deleted text as an "x" per code point placeholder)
 *   pendingDeleteCount, (actor, startClock, endClock) * pendingDeleteCount   # inclusive
 *   pendingInsertCount, run * pendingInsertCount  # out-of-order inserts (flags may be deleted)
 *
 * delta payload:
 *   insertCount, run * insertCount                # flags must be 0; byteLen > 0
 *   deleteCount, (actor, startClock, endClock) * deleteCount                 # inclusive
 *
 * Run text byte limits are per payload kind: state/checkpoint <= maxDocumentBytes (1 MiB),
 * delta inserts <= maxUpdateBytes (256 KiB). Compact tombstone len <= 1,048,576 cp.
 *
 * state-vector payload:
 *   count, (actor, clock) * count                 # actor strictly ascending, clock > 0
 *
 * `originActor = originClock = 0` encodes a null origin. Actor 0 is reserved (never valid).
 */

import {
  COLLAB_FORMAT_VERSION,
  COLLAB_LIMITS,
  type CollabEnvelopeKind,
} from "../types.ts";
import { decodeCollabEnvelopeHeader, wrapCollabEnvelope } from "../protocol.ts";
import { badInput, limitError } from "./errors.ts";
import {
  ByteReader,
  ByteWriter,
  decodeUtf8,
  encodeUtf8,
  MAX_PENDING,
  MAX_RUNS,
  MAX_SV_BYTES,
  MAX_U32,
} from "./varint.ts";

export interface CollabId {
  actor: number;
  clock: number;
}

export interface WireRun {
  actor: number;
  startClock: number;
  origin: CollabId | null;
  text: string;
  /** Optional code-point length for compact/deleted runs where `text` is kept empty. */
  len?: number;
  deleted: boolean;
}

export interface DeleteRange {
  actor: number;
  startClock: number;
  /** Inclusive. */
  endClock: number;
}

export interface StatePayload {
  sv: Array<[number, number]>;
  runs: WireRun[];
  pendingDeletes: DeleteRange[];
  pendingInserts: WireRun[];
}

export interface DeltaPayload {
  inserts: WireRun[];
  deletes: DeleteRange[];
}

export function cpLength(text: string): number {
  let n = 0;
  for (const _ of text) {
    void _;
    n += 1;
  }
  return n;
}

function writeId(w: ByteWriter, id: CollabId | null): void {
  if (!id) {
    w.writeVarint(0);
    return;
  }
  w.writeVarint(id.actor);
  w.writeVarint(id.clock);
}

function readId(r: ByteReader): CollabId | null {
  const actor = r.readVarint();
  if (actor === 0) return null;
  const clock = r.readVarint();
  if (clock === 0) throw badInput("origin clock must be >= 1");
  return { actor, clock };
}

export const MAX_COMPACT_TOMBSTONE_LEN = 1_048_576;

export function wireRunLen(run: WireRun): number {
  return run.deleted && run.len !== undefined ? run.len : cpLength(run.text);
}

function writeRun(
  w: ByteWriter,
  run: WireRun,
  compressDeleted = false,
  maxTextBytes: number = COLLAB_LIMITS.maxUpdateBytes,
): void {
  if (!Number.isInteger(run.actor) || run.actor < 1 || run.actor > MAX_U32) {
    throw badInput("run actor must be in 1..2^32-1");
  }
  if (!Number.isInteger(run.startClock) || run.startClock < 1 || run.startClock > MAX_U32) {
    throw badInput("run startClock must be in 1..2^32-1");
  }
  const len = wireRunLen(run);
  if (len < 1) throw badInput("run text must contain at least one code point");
  if (run.startClock + len - 1 > MAX_U32) throw limitError("run clock range overflows u32");
  if (run.origin) {
    if (
      !Number.isInteger(run.origin.actor) ||
      run.origin.actor < 1 ||
      run.origin.actor > MAX_U32 ||
      !Number.isInteger(run.origin.clock) ||
      run.origin.clock < 1 ||
      run.origin.clock > MAX_U32
    ) {
      throw badInput("run origin id out of range");
    }
  }
  w.writeVarint(run.actor);
  w.writeVarint(run.startClock);
  w.writeU8(run.deleted ? 1 : 0);
  writeId(w, run.origin);
  if (compressDeleted && run.deleted) {
    // GC checkpoint compact tombstone: deleted text is never projected, so encode only the
    // code-point length (`byteLen = 0` signals the compact form; only valid with flag=deleted).
    if (len > MAX_COMPACT_TOMBSTONE_LEN) throw limitError("compact tombstone length too large");
    w.writeVarint(0);
    w.writeVarint(len);
    return;
  }
  if (run.deleted) {
    if (len > maxTextBytes) {
      throw limitError("run text exceeds max run bytes for payload kind");
    }
    const fill = new Uint8Array(len);
    fill.fill(0x78);
    w.writeLenPrefixedUtf8(fill);
    return;
  }
  const textBytes = encodeUtf8(run.text);
  if (textBytes.length > maxTextBytes) {
    throw limitError("run text exceeds max run bytes for payload kind");
  }
  w.writeLenPrefixedUtf8(textBytes);
}

function readRun(
  r: ByteReader,
  allowDeletedFlag: boolean,
  allowCompactTombstone: boolean,
  compactBudget: { remaining: number },
): WireRun {
  const actor = r.readVarint();
  if (actor === 0) throw badInput("run actor must be >= 1");
  const startClock = r.readVarint();
  if (startClock === 0) throw badInput("run startClock must be >= 1");
  const flags = r.readU8();
  if (flags > 1) throw badInput(`unsupported run flags: ${flags}`);
  if (!allowDeletedFlag && flags !== 0) throw badInput("delta inserts must not carry deleted flag");
  const origin = readId(r);
  const byteLen = r.readVarint();
  if (byteLen === 0) {
    if (!allowCompactTombstone || flags !== 1) throw badInput("empty run text is only valid for compact tombstones");
    const len = r.readVarint();
    if (len < 1) throw badInput("run text must contain at least one code point");
    if (len > compactBudget.remaining) throw limitError("compact tombstone length too large");
    compactBudget.remaining -= len;
    if (startClock + len - 1 > MAX_U32) throw badInput("run clock range overflows u32");
    return { actor, startClock, origin, text: "", len, deleted: true };
  }
  const text = decodeUtf8(r.readBytes(byteLen));
  const len = cpLength(text);
  if (len < 1) throw badInput("run text must contain at least one code point");
  if (startClock + len - 1 > MAX_U32) throw badInput("run clock range overflows u32");
  const deleted = flags === 1;
  return { actor, startClock, origin, text: deleted ? "" : text, len, deleted };
}

function writeRange(w: ByteWriter, range: DeleteRange): void {
  if (!Number.isInteger(range.actor) || range.actor < 1 || range.actor > MAX_U32) {
    throw badInput("delete range actor must be >= 1");
  }
  if (
    !Number.isInteger(range.startClock) ||
    range.startClock < 1 ||
    !Number.isInteger(range.endClock) ||
    range.endClock < range.startClock ||
    range.endClock > MAX_U32
  ) {
    throw badInput("invalid delete range clock bounds");
  }
  w.writeVarint(range.actor);
  w.writeVarint(range.startClock);
  w.writeVarint(range.endClock);
}

function readRange(r: ByteReader): DeleteRange {
  const actor = r.readVarint();
  if (actor === 0) throw badInput("delete range actor must be >= 1");
  const startClock = r.readVarint();
  const endClock = r.readVarint();
  if (startClock === 0 || endClock < startClock) throw badInput("invalid delete range");
  return { actor, startClock, endClock };
}

function writeSv(w: ByteWriter, sv: ReadonlyArray<readonly [number, number]>): void {
  if (sv.length > 65536) throw limitError("too many state-vector entries");
  w.writeVarint(sv.length);
  let prevActor = 0;
  for (const [actor, clock] of sv) {
    if (!Number.isInteger(actor) || actor <= prevActor || actor > MAX_U32) {
      throw badInput("state vector actors must be strictly ascending u32");
    }
    if (!Number.isInteger(clock) || clock < 1 || clock > MAX_U32) {
      throw badInput("state vector clocks must be in 1..2^32-1");
    }
    prevActor = actor;
    w.writeVarint(actor);
    w.writeVarint(clock);
  }
}

function readSv(r: ByteReader): Array<[number, number]> {
  const count = r.readVarint();
  if (count > 65536) throw limitError("too many state-vector entries");
  const out: Array<[number, number]> = [];
  let prevActor = 0;
  for (let i = 0; i < count; i += 1) {
    const actor = r.readVarint();
    const clock = r.readVarint();
    if (actor <= prevActor) throw badInput("state vector actors must be strictly ascending");
    if (clock === 0) throw badInput("state vector clock must be >= 1");
    prevActor = actor;
    out.push([actor, clock]);
  }
  return out;
}

/** Encode a state-vector envelope (kind 3). `entries` must be sorted by actor ascending. */
export function encodeStateVectorEnvelope(entries: ReadonlyArray<readonly [number, number]>): Uint8Array {
  const w = new ByteWriter(32);
  writeSv(w, entries);
  const payload = w.finish();
  if (payload.length + 6 > MAX_SV_BYTES) throw limitError("state vector exceeds max bytes");
  return wrapCollabEnvelope("state-vector", payload);
}

export function decodeStateVectorEnvelope(bytes: Uint8Array): Array<[number, number]> {
  if (bytes.length > MAX_SV_BYTES) throw limitError("state vector exceeds max bytes");
  const env = decodeCollabEnvelopeHeader(bytes);
  if (!env.ok) throw badInput(env.error.error);
  if (env.header.kind !== "state-vector") throw badInput("expected state-vector envelope");
  const r = new ByteReader(env.payload);
  const sv = readSv(r);
  r.expectEnd();
  return sv;
}

function encodeStateLike(kind: "state" | "checkpoint", payload: StatePayload): Uint8Array {
  if (payload.runs.length > MAX_RUNS) throw limitError("too many runs");
  if (payload.pendingInserts.length > MAX_PENDING) throw limitError("too many pending inserts");
  if (payload.pendingDeletes.length > MAX_PENDING) throw limitError("too many pending deletes");
  const compressDeleted = kind === "checkpoint";
  const maxRunTextBytes = COLLAB_LIMITS.maxDocumentBytes;
  const w = new ByteWriter(256);
  writeSv(w, payload.sv);
  w.writeVarint(payload.runs.length);
  for (const run of payload.runs) writeRun(w, run, compressDeleted, maxRunTextBytes);
  w.writeVarint(payload.pendingDeletes.length);
  for (const range of payload.pendingDeletes) writeRange(w, range);
  w.writeVarint(payload.pendingInserts.length);
  for (const run of payload.pendingInserts) writeRun(w, run, false);
  const body = w.finish();
  if (body.length + 6 > COLLAB_LIMITS.maxDocumentBytes) throw limitError("state exceeds max document bytes");
  return wrapCollabEnvelope(kind, body);
}

export function encodeStateEnvelope(payload: StatePayload): Uint8Array {
  return encodeStateLike("state", payload);
}

export function encodeCheckpointEnvelope(payload: StatePayload): Uint8Array {
  return encodeStateLike("checkpoint", payload);
}

export function decodeStateLikeEnvelope(
  bytes: Uint8Array,
  allowedKinds: ReadonlyArray<"state" | "checkpoint"> = ["state", "checkpoint"],
): { kind: "state" | "checkpoint"; payload: StatePayload } {
  if (bytes.length > COLLAB_LIMITS.maxDocumentBytes) throw limitError("state exceeds max document bytes");
  const env = decodeCollabEnvelopeHeader(bytes);
  if (!env.ok) throw badInput(env.error.error);
  if (env.header.kind !== "state" && env.header.kind !== "checkpoint") {
    throw badInput("expected state or checkpoint envelope");
  }
  if (!allowedKinds.includes(env.header.kind)) {
    throw badInput(`unexpected envelope kind: ${env.header.kind}`);
  }
  const r = new ByteReader(env.payload);
  const sv = readSv(r);
  const runCount = r.readVarint();
  if (runCount > MAX_RUNS) throw limitError("too many runs");
  const compactBudget = { remaining: MAX_COMPACT_TOMBSTONE_LEN };
  const allowCompactRuns = env.header.kind === "checkpoint";
  const runs: WireRun[] = [];
  for (let i = 0; i < runCount; i += 1) {
    const run = readRun(r, true, allowCompactRuns, compactBudget);
    runs.push(run);
  }
  const pendingDeleteCount = r.readVarint();
  if (pendingDeleteCount > MAX_PENDING) throw limitError("too many pending deletes");
  const pendingDeletes: DeleteRange[] = [];
  for (let i = 0; i < pendingDeleteCount; i += 1) pendingDeletes.push(readRange(r));
  const pendingInsertCount = r.readVarint();
  if (pendingInsertCount > MAX_PENDING) throw limitError("too many pending inserts");
  const pendingInserts: WireRun[] = [];
  for (let i = 0; i < pendingInsertCount; i += 1) pendingInserts.push(readRun(r, true, false, compactBudget));
  r.expectEnd();
  return { kind: env.header.kind, payload: { sv, runs, pendingDeletes, pendingInserts } };
}

/** Encode a delta envelope (kind 2). Caller supplies canonical sorted arrays. */
export function encodeDeltaEnvelope(payload: DeltaPayload): Uint8Array {
  if (payload.inserts.length > MAX_RUNS) throw limitError("too many delta inserts");
  if (payload.deletes.length > MAX_PENDING) throw limitError("too many delta deletes");
  const w = new ByteWriter(64);
  w.writeVarint(payload.inserts.length);
  for (const run of payload.inserts) writeRun(w, run);
  w.writeVarint(payload.deletes.length);
  for (const range of payload.deletes) writeRange(w, range);
  const body = w.finish();
  if (body.length + 6 > COLLAB_LIMITS.maxUpdateBytes) throw limitError("delta exceeds max update bytes");
  return wrapCollabEnvelope("delta", body);
}

export function decodeDeltaEnvelope(bytes: Uint8Array): DeltaPayload {
  if (bytes.length > COLLAB_LIMITS.maxUpdateBytes) throw limitError("delta exceeds max update bytes");
  const env = decodeCollabEnvelopeHeader(bytes);
  if (!env.ok) throw badInput(env.error.error);
  if (env.header.kind !== "delta") throw badInput("expected delta envelope");
  const r = new ByteReader(env.payload);
  const insertCount = r.readVarint();
  if (insertCount > MAX_RUNS) throw limitError("too many delta inserts");
  const inserts: WireRun[] = [];
  const noCompact = { remaining: 0 };
  for (let i = 0; i < insertCount; i += 1) inserts.push(readRun(r, false, false, noCompact));
  const deleteCount = r.readVarint();
  if (deleteCount > MAX_PENDING) throw limitError("too many delta deletes");
  const deletes: DeleteRange[] = [];
  for (let i = 0; i < deleteCount; i += 1) deletes.push(readRange(r));
  r.expectEnd();
  return { inserts, deletes };
}

export function envelopeKindOf(bytes: Uint8Array): CollabEnvelopeKind {
  const env = decodeCollabEnvelopeHeader(bytes);
  if (!env.ok) throw badInput(env.error.error);
  return env.header.kind;
}

export const GPCR_FORMAT_VERSION = COLLAB_FORMAT_VERSION;
