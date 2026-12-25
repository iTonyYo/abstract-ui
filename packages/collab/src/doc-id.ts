/**
 * Deterministic CRDT document identifiers (ADR-0006).
 *
 * A workspace maps 1:1 to a single CRDT document `ws:<workspaceId>` so the
 * document identity can be derived anywhere without a lookup table.
 */

import { COLLAB_DOC_ID_PREFIX, COLLAB_LIMITS } from "./types.ts";

/** TextEncoder-free length helper (code points), matching the rest of the kernel. */
function charLength(value: string): number {
  return Array.from(value).length;
}

/** Validate a raw workspace id before embedding it in a collab doc id. */
export function isValidCollabWorkspaceId(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  if (raw.length === 0 || raw !== raw.trim()) return false;
  if (charLength(raw) > COLLAB_LIMITS.maxDocIdLength) return false;
  // Reject control chars and whitespace so doc ids stay URL/log safe.
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return false;
  }
  if (raw.startsWith(COLLAB_DOC_ID_PREFIX)) return false;
  return true;
}

/** Deterministic CRDT doc id for a workspace (`ws:<workspaceId>`). */
export function collabDocId(workspaceId: string): string {
  if (!isValidCollabWorkspaceId(workspaceId)) {
    throw new RangeError(`Invalid workspace id for collab doc: ${String(workspaceId)}`);
  }
  return `${COLLAB_DOC_ID_PREFIX}${workspaceId}`;
}

/** Extract the workspace id from a collab doc id, or null when invalid. */
export function workspaceIdFromCollabDocId(docId: string): string | null {
  if (!isValidCollabDocId(docId)) return null;
  return docId.slice(COLLAB_DOC_ID_PREFIX.length);
}

/** True when `docId` is a well-formed `ws:<workspaceId>` identifier. */
export function isValidCollabDocId(docId: unknown): docId is string {
  if (typeof docId !== "string") return false;
  if (!docId.startsWith(COLLAB_DOC_ID_PREFIX)) return false;
  if (charLength(docId) > COLLAB_LIMITS.maxDocIdLength + COLLAB_DOC_ID_PREFIX.length) {
    return false;
  }
  const workspaceId = docId.slice(COLLAB_DOC_ID_PREFIX.length);
  return isValidCollabWorkspaceId(workspaceId);
}
