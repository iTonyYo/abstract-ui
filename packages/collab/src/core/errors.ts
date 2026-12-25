/**
 * Structured errors + numeric codes shared by the TS reference engine and the WASM ABI
 * (Batch 7 / ADR 0006). Numeric codes are stable across TS and Rust.
 */

import type { CollabErrorCode } from "../types.ts";

export const COLLAB_CORE_ERROR_NUM = {
  OK: 0,
  BAD_INPUT: 1,
  LIMIT: 2,
  INTERNAL: 3,
} as const;

export type CollabCoreErrorNumber =
  (typeof COLLAB_CORE_ERROR_NUM)[keyof typeof COLLAB_CORE_ERROR_NUM];

export class CollabCoreError extends Error {
  readonly code: CollabErrorCode;
  readonly num: CollabCoreErrorNumber;

  constructor(code: CollabErrorCode, message: string) {
    super(message);
    this.name = "CollabCoreError";
    this.code = code;
    this.num =
      code === "BAD_INPUT" ? 1 : code === "UPDATE_TOO_LARGE" || code === "MESSAGE_TOO_LARGE" ? 2 : 3;
  }
}

export function badInput(message: string): CollabCoreError {
  return new CollabCoreError("BAD_INPUT", message);
}

export function limitError(message: string): CollabCoreError {
  return new CollabCoreError("UPDATE_TOO_LARGE", message);
}

export function isCollabCoreError(err: unknown): err is CollabCoreError {
  return err instanceof CollabCoreError;
}

/** Decode a WASM numeric error code into the shared error taxonomy. */
export function collabCoreErrorFromNumber(
  num: number,
  fallbackMessage = "collab wasm operation failed",
): CollabCoreError {
  if (num === 1) return new CollabCoreError("BAD_INPUT", fallbackMessage);
  if (num === 2) return new CollabCoreError("UPDATE_TOO_LARGE", fallbackMessage);
  return new CollabCoreError("UNKNOWN", fallbackMessage);
}
