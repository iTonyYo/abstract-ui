/**
 * Provisional JSON protocol codec/validator for the future collaboration room
 * channel (ADR-0006). Pure and browser-safe; no endpoint is exposed in Phase 0.
 *
 * Binary CRDT updates / state vectors travel base64-encoded inside JSON so the
 * provisional protocol can be unit-tested without WebSocket deps. Every binary
 * payload is prefixed with a 6-byte self-built `GPCR` envelope header
 * (`magic[4] | formatVersion(1) | kind(1)`) so storage/wire format stays
 * independent of the TS or future WASM implementation.
 */

import {
  COLLAB_ENVELOPE_MAGIC,
  COLLAB_FORMAT_VERSION,
  COLLAB_LIMITS,
  type CollabAwarenessMessage,
  type CollabClientMessage,
  type CollabEnvelopeHeader,
  type CollabEnvelopeKind,
  type CollabErrorCode,
  type CollabErrorPayload,
  type CollabMessage,
  type CollabServerMessage,
} from "./types.ts";
import { isValidCollabDocId } from "./doc-id.ts";

/** 4-byte ASCII magic + 1-byte formatVersion + 1-byte kind. */
export const COLLAB_ENVELOPE_HEADER_BYTES = 6;

const KIND_TO_CODE: Record<CollabEnvelopeKind, number> = {
  state: 1,
  delta: 2,
  "state-vector": 3,
  checkpoint: 4,
};
const CODE_TO_KIND: Record<number, CollabEnvelopeKind> = {
  1: "state",
  2: "delta",
  3: "state-vector",
  4: "checkpoint",
};

/** Encode the deterministic `GPCR` envelope header for a payload kind. */
export function encodeCollabEnvelopeHeader(
  kind: CollabEnvelopeKind,
  formatVersion: number = COLLAB_FORMAT_VERSION,
): Uint8Array {
  const code = KIND_TO_CODE[kind];
  if (!code) throw new RangeError(`Unknown collab envelope kind: ${String(kind)}`);
  if (!Number.isInteger(formatVersion) || formatVersion < 1 || formatVersion > 255) {
    throw new RangeError(`Invalid collab formatVersion: ${String(formatVersion)}`);
  }
  const out = new Uint8Array(COLLAB_ENVELOPE_HEADER_BYTES);
  for (let i = 0; i < 4; i += 1) out[i] = COLLAB_ENVELOPE_MAGIC.charCodeAt(i);
  out[4] = formatVersion;
  out[5] = code;
  return out;
}

/** Prefix a payload with its `GPCR` header. */
export function wrapCollabEnvelope(
  kind: CollabEnvelopeKind,
  payload: Uint8Array,
  formatVersion: number = COLLAB_FORMAT_VERSION,
): Uint8Array {
  const header = encodeCollabEnvelopeHeader(kind, formatVersion);
  const out = new Uint8Array(header.length + payload.length);
  out.set(header, 0);
  out.set(payload, header.length);
  return out;
}

/** Validate the `GPCR` header of a binary payload; payload may be empty after header. */
export function decodeCollabEnvelopeHeader(
  bytes: Uint8Array | null | undefined,
): { ok: true; header: CollabEnvelopeHeader; payload: Uint8Array } | { ok: false; error: CollabErrorPayload } {
  if (!bytes || bytes.length < COLLAB_ENVELOPE_HEADER_BYTES) {
    return fail("BAD_INPUT", "payload missing GPCR envelope header");
  }
  let magic = "";
  for (let i = 0; i < 4; i += 1) magic += String.fromCharCode(bytes[i]!);
  if (magic !== COLLAB_ENVELOPE_MAGIC) {
    return fail("BAD_INPUT", "payload has invalid magic (expected GPCR)");
  }
  const formatVersion = bytes[4]!;
  if (formatVersion !== COLLAB_FORMAT_VERSION) {
    return fail("BAD_INPUT", `unsupported collab formatVersion ${formatVersion}`);
  }
  const kind = CODE_TO_KIND[bytes[5]!];
  if (!kind) return fail("BAD_INPUT", `unsupported collab envelope kind ${bytes[5]}`);
  return {
    ok: true,
    header: { magic: COLLAB_ENVELOPE_MAGIC, formatVersion, kind },
    payload: bytes.subarray(COLLAB_ENVELOPE_HEADER_BYTES),
  };
}

const ERROR_CODES = new Set<CollabErrorCode>([
  "AUTH",
  "FORBIDDEN",
  "DOC_NOT_FOUND",
  "BAD_INPUT",
  "UPDATE_TOO_LARGE",
  "MESSAGE_TOO_LARGE",
  "RATE_LIMITED",
  "SEQUENCE_GAP",
  "REVISION_CONFLICT",
  "UNKNOWN",
]);

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function bytesToBinaryString(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

function binaryStringToBytes(binary: string): Uint8Array {
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** Base64-encode opaque bytes (browser + Bun/Node 18+ global btoa). */
export function encodeCollabBase64(bytes: Uint8Array): string {
  return btoa(bytesToBinaryString(bytes));
}

/** Decode base64 into bytes; returns null for malformed input. */
export function decodeCollabBase64(raw: string): Uint8Array | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  if (raw.length % 4 !== 0) return null;
  if (!BASE64_RE.test(raw)) return null;
  try {
    return binaryStringToBytes(atob(raw));
  } catch {
    return null;
  }
}

function fail(code: CollabErrorCode, error: string, retryable = false): { ok: false; error: CollabErrorPayload } {
  return { ok: false, error: { code, error, retryable } };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Serialize a collaboration protocol message to a JSON string. */
export function encodeCollabMessage(message: CollabMessage): string {
  const raw = JSON.stringify(message);
  if (utf8ByteLength(raw) > COLLAB_LIMITS.maxMessageBytes) {
    throw new RangeError("Collab message exceeds COLLAB_LIMITS.maxMessageBytes");
  }
  return raw;
}

function validateUpdateField(
  value: unknown,
  maxBytes: number,
  allowedKinds: ReadonlyArray<CollabEnvelopeKind>,
): { ok: true; bytes: Uint8Array } | { ok: false; error: CollabErrorPayload } {
  if (typeof value !== "string" || value.length === 0) {
    return fail("BAD_INPUT", "binary field must be a non-empty base64 string");
  }
  const bytes = decodeCollabBase64(value);
  if (!bytes) return fail("BAD_INPUT", "binary field is not valid base64");
  if (bytes.length > maxBytes) {
    return fail("UPDATE_TOO_LARGE", `binary field exceeds ${maxBytes} bytes`);
  }
  const header = decodeCollabEnvelopeHeader(bytes);
  if (!header.ok) return header;
  if (!allowedKinds.includes(header.header.kind)) {
    return fail("BAD_INPUT", `unexpected envelope kind: ${header.header.kind}`);
  }
  return { ok: true, bytes };
}

function validateErrorPayload(rec: Record<string, unknown>): { ok: true; payload: CollabErrorPayload } | { ok: false; error: CollabErrorPayload } {
  const code = rec.code;
  if (typeof code !== "string" || !ERROR_CODES.has(code as CollabErrorCode)) {
    return fail("BAD_INPUT", "unknown error code");
  }
  if (typeof rec.error !== "string" || rec.error.trim().length === 0) {
    return fail("BAD_INPUT", "error message required");
  }
  const retryable = rec.retryable === true;
  const payload: CollabErrorPayload = {
    code: code as CollabErrorCode,
    error: rec.error,
    retryable,
  };
  if (typeof rec.retryAfter === "number" && Number.isFinite(rec.retryAfter) && rec.retryAfter >= 0) {
    payload.retryAfter = Math.ceil(rec.retryAfter);
  }
  return { ok: true, payload };
}

export type DecodeCollabMessageResult =
  | { ok: true; message: CollabMessage }
  | { ok: false; error: CollabErrorPayload };

/**
 * Parse and validate a collaboration protocol JSON frame.
 * Never throws; returns a structured `CollabErrorPayload` instead.
 */
export function decodeCollabMessage(raw: string): DecodeCollabMessageResult {
  if (typeof raw !== "string") return fail("BAD_INPUT", "message must be a string");
  const byteLen = utf8ByteLength(raw);
  if (byteLen > COLLAB_LIMITS.maxMessageBytes) {
    return fail("MESSAGE_TOO_LARGE", `message exceeds ${COLLAB_LIMITS.maxMessageBytes} bytes`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail("BAD_INPUT", "message is not valid JSON");
  }
  if (!isPlainObject(parsed)) return fail("BAD_INPUT", "message must be a JSON object");
  const type = parsed.type;
  if (typeof type !== "string") return fail("BAD_INPUT", "missing message type");

  if (type === "ping") return { ok: true, message: { type: "ping" } };
  if (type === "pong") return { ok: true, message: { type: "pong" } };

  if (type === "error") {
    const errRes = validateErrorPayload(parsed);
    if (!errRes.ok) return errRes;
    if (parsed.docId !== undefined && !isValidCollabDocId(parsed.docId)) {
      return fail("BAD_INPUT", "invalid docId");
    }
    const msg: CollabServerMessage = {
      type: "error",
      ...(parsed.docId !== undefined ? { docId: parsed.docId as string } : {}),
      ...errRes.payload,
    };
    return { ok: true, message: msg };
  }

  if (!isValidCollabDocId(parsed.docId)) return fail("BAD_INPUT", "invalid docId");
  const docId = parsed.docId;

  if (type === "sync-step-1") {
    if (parsed.stateVector !== undefined) {
      if (typeof parsed.stateVector !== "string") return fail("BAD_INPUT", "stateVector must be base64");
      const sv = validateUpdateField(parsed.stateVector, COLLAB_LIMITS.maxStateVectorBytes, [
        "state-vector",
      ]);
      if (!sv.ok) return sv;
    }
    const msg: CollabClientMessage = {
      type: "sync-step-1",
      docId,
      ...(parsed.stateVector !== undefined ? { stateVector: parsed.stateVector as string } : {}),
    };
    return { ok: true, message: msg };
  }

  if (type === "sync-step-2") {
    const upd = validateUpdateField(parsed.update, COLLAB_LIMITS.maxUpdateBytes, [
      "delta",
      "state",
      "checkpoint",
    ]);
    if (!upd.ok) return upd;
    if (
      parsed.seq !== undefined &&
      (typeof parsed.seq !== "number" || !Number.isInteger(parsed.seq) || parsed.seq < 0)
    ) {
      return fail("BAD_INPUT", "seq must be a non-negative integer");
    }
    const msg: CollabServerMessage = {
      type: "sync-step-2",
      docId,
      update: parsed.update as string,
      ...(parsed.seq !== undefined ? { seq: parsed.seq as number } : {}),
    };
    return { ok: true, message: msg };
  }

  if (type === "update") {
    const upd = validateUpdateField(parsed.update, COLLAB_LIMITS.maxUpdateBytes, ["delta"]);
    if (!upd.ok) return upd;
    if (parsed.seq !== undefined) {
      if (typeof parsed.seq !== "number" || !Number.isInteger(parsed.seq) || parsed.seq < 0) {
        return fail("BAD_INPUT", "seq must be a non-negative integer");
      }
      const msg: CollabServerMessage = {
        type: "update",
        docId,
        update: parsed.update as string,
        seq: parsed.seq as number,
        ...(typeof parsed.actorId === "string" && parsed.actorId.trim()
          ? { actorId: parsed.actorId.trim().slice(0, 120) }
          : {}),
      };
      return { ok: true, message: msg };
    }
    if (
      parsed.clientSeq !== undefined &&
      (typeof parsed.clientSeq !== "number" || !Number.isInteger(parsed.clientSeq) || parsed.clientSeq < 0)
    ) {
      return fail("BAD_INPUT", "clientSeq must be a non-negative integer");
    }
    const msg: CollabClientMessage = {
      type: "update",
      docId,
      update: parsed.update as string,
      ...(parsed.clientSeq !== undefined ? { clientSeq: parsed.clientSeq as number } : {}),
    };
    return { ok: true, message: msg };
  }

  if (type === "ack") {
    if (typeof parsed.seq !== "number" || !Number.isInteger(parsed.seq) || parsed.seq < 0) {
      return fail("BAD_INPUT", "ack.seq must be a non-negative integer");
    }
    const msg: CollabServerMessage = { type: "ack", docId, seq: parsed.seq };
    return { ok: true, message: msg };
  }

  if (type === "awareness") {
    const payloadRaw = JSON.stringify(parsed.payload ?? null);
    if (utf8ByteLength(payloadRaw) > COLLAB_LIMITS.maxAwarenessBytes) {
      return fail("MESSAGE_TOO_LARGE", `awareness payload exceeds ${COLLAB_LIMITS.maxAwarenessBytes} bytes`);
    }
    const msg: CollabAwarenessMessage = {
      type: "awareness",
      docId,
      payload: parsed.payload ?? null,
    };
    return { ok: true, message: msg };
  }

  return fail("BAD_INPUT", `unsupported message type: ${type}`);
}
