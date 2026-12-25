/**
 * CRDT collaboration pre-embedding types (ADR-0006 / PM #1032).
 *
 * Phase 0 (Batch 6a): pure types/constants/validators only — zero third-party
 * dependencies (no yjs/lib0), no network I/O, no runtime write-path changes,
 * not exported from `@guide/kernel/client`.
 * Batch 7 (Phase 1) implements the self-built RGA + LWW core behind a
 * WASM-ready engine interface, with `COLLAB_MODE=shadow` first.
 */

export const COLLAB_SCHEMA_VERSION = 1 as const;
/** Binary envelope format version for self-built state/delta/checkpoint payloads. */
export const COLLAB_FORMAT_VERSION = 1 as const;
/** ASCII magic "GPCR" — Guide qipao CRDT envelope. */
export const COLLAB_ENVELOPE_MAGIC = "GPCR" as const;

export type CollabEnvelopeKind = "state" | "delta" | "state-vector" | "checkpoint";

export interface CollabEnvelopeHeader {
  magic: typeof COLLAB_ENVELOPE_MAGIC;
  formatVersion: number;
  kind: CollabEnvelopeKind;
}

export const COLLAB_DOC_ID_PREFIX = "ws:";

export const COLLAB_MODES = ["off", "shadow", "phase1", "phase2"] as const;
export type CollabMode = (typeof COLLAB_MODES)[number];

/** Runtime WASM engine preference (Batch 7 dual TS/WASM implementation; parsed only in 6a). */
export const COLLAB_WASM_MODES = ["auto", "on", "off"] as const;
export type CollabWasmMode = (typeof COLLAB_WASM_MODES)[number];

/**
 * Parse a `COLLAB_WASM` value (`auto` default). Unknown/empty values fall back
 * to `auto`; parsing is pure so it can be tested without touching env/process.
 */
export function parseCollabWasmMode(raw: unknown): CollabWasmMode {
  if (typeof raw !== "string") return "auto";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "on" || normalized === "off" || normalized === "auto") {
    return normalized;
  }
  return "auto";
}

/**
 * Conservative protocol limits for the future collaborative channel.
 * Phase 1 local writes are still capped by `MAX_WORKSPACE_MARKDOWN_LENGTH`
 * (200k code points ≈ ≤800 KB UTF-8); these bounds keep room for snapshot
 * framing and awareness frames.
 */
export const COLLAB_LIMITS = {
  maxDocIdLength: 200,
  maxUpdateBytes: 256 * 1024,
  maxStateVectorBytes: 8 * 1024,
  maxAwarenessBytes: 16 * 1024,
  maxMessageBytes: 384 * 1024,
  maxDocumentBytes: 1024 * 1024,
  maxIncrementalUpdates: 500,
  awarenessTtlMs: 30_000,
  roomLockTtlMs: 15_000,
} as const;

/** Opaque CRDT update bytes (self-built `GPCR` envelope, see ADR-0006). */
export type CollabUpdate = Uint8Array;
/** Opaque CRDT state vector bytes (`GPCR` envelope kind `state-vector`). */
export type CollabStateVector = Uint8Array;

/** Optional persisted workspace fields reserved for future CRDT metadata. */
export type CollabDocVersion = 1 | 2;

export interface CollabWorkspaceMeta {
  schemaVersion: number;
  docId?: string;
  lastSeq?: number;
}

export type CollabErrorCode =
  | "AUTH"
  | "FORBIDDEN"
  | "DOC_NOT_FOUND"
  | "BAD_INPUT"
  | "UPDATE_TOO_LARGE"
  | "MESSAGE_TOO_LARGE"
  | "RATE_LIMITED"
  | "SEQUENCE_GAP"
  | "REVISION_CONFLICT"
  | "UNKNOWN";

export interface CollabErrorPayload {
  code: CollabErrorCode;
  error: string;
  retryable: boolean;
  retryAfter?: number;
}

export interface CollabUpdateLogEntry {
  workspaceId: string;
  seq: number;
  update: CollabUpdate;
  actorId: string;
  createdAt: string;
}

export interface CollabSnapshotRecord {
  workspaceId: string;
  schemaVersion: typeof COLLAB_SCHEMA_VERSION;
  snapshot: CollabUpdate;
  stateVector: CollabStateVector;
  seq: number;
  updatedAt: string;
}

/**
 * Provisional JSON protocol (base64 for opaque bytes) for the future room
 * endpoint (`/api/collab/rooms/<docId>`). No endpoint is exposed in Batch 6a.
 */
export interface CollabSyncStep1Message {
  type: "sync-step-1";
  docId: string;
  stateVector?: string;
}

export interface CollabSyncStep2Message {
  type: "sync-step-2";
  docId: string;
  update: string;
  seq?: number;
}

export interface CollabUpdateMessage {
  type: "update";
  docId: string;
  update: string;
  clientSeq?: number;
}

export interface CollabServerUpdateMessage {
  type: "update";
  docId: string;
  update: string;
  seq: number;
  actorId?: string;
}

export interface CollabAckMessage {
  type: "ack";
  docId: string;
  seq: number;
}

export interface CollabAwarenessMessage {
  type: "awareness";
  docId: string;
  payload: unknown;
}

export interface CollabErrorMessage extends CollabErrorPayload {
  type: "error";
  docId?: string;
}

export interface CollabPingMessage {
  type: "ping";
}

export interface CollabPongMessage {
  type: "pong";
}

export type CollabClientMessage =
  | CollabSyncStep1Message
  | CollabUpdateMessage
  | CollabAwarenessMessage
  | CollabPingMessage;

export type CollabServerMessage =
  | CollabSyncStep2Message
  | CollabServerUpdateMessage
  | CollabAckMessage
  | CollabAwarenessMessage
  | CollabErrorMessage
  | CollabPongMessage;

export type CollabMessage = CollabClientMessage | CollabServerMessage;
