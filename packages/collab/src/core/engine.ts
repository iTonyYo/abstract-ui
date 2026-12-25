/**
 * Byte-oriented CRDT engine interface shared by the TS reference implementation and
 * the WASM hot-path implementation (ADR 0006 §4/§7). All methods are pure functions
 * over GPCR envelopes: no I/O, no hidden state, identical bytes on both engines.
 */

import { createEmptyDoc, RgaDoc, type LocalTextEdit } from "./rga.ts";
import { decodeStateVectorEnvelope, encodeStateVectorEnvelope } from "./codec.ts";
import { stateVectorEntries } from "./rga.ts";

export interface CollabLocalEditsOut {
  state: Uint8Array;
  delta: Uint8Array;
}

export interface CollabTextEngine {
  readonly name: "ts" | "wasm";
  readonly version: string;
  /** Empty state envelope (kind `state`). */
  createState(): Uint8Array;
  /** Merge a delta / state / checkpoint envelope into state; returns new state envelope. */
  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array;
  /** Current live text (UTF-8 code points; JS string). */
  projectText(state: Uint8Array): string;
  /** State vector envelope (kind `state-vector`). */
  stateVector(state: Uint8Array): Uint8Array;
  /** Delta envelope containing only clocks the remote state vector is missing. */
  encodeDeltaSince(state: Uint8Array, stateVector: Uint8Array): Uint8Array;
  /** Canonical normalized state envelope (history-independent merging of runs). */
  encodeState(state: Uint8Array): Uint8Array;
  /** Compact GC checkpoint envelope (live runs only, origins remapped). */
  compact(state: Uint8Array): Uint8Array;
  /** Apply a batch of splice edits for one actor; returns new state + delta envelopes. */
  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut;
}

/** Pure TypeScript reference engine (oracle + graceful fallback). */
export class TsCollabEngine implements CollabTextEngine {
  readonly name = "ts" as const;
  readonly version = "1.0.0";

  createState(): Uint8Array {
    return createEmptyDoc().encodeState();
  }

  applyUpdate(state: Uint8Array, update: Uint8Array): Uint8Array {
    const doc = RgaDoc.fromStateBytes(state);
    doc.applyUpdate(update);
    return doc.encodeState();
  }

  projectText(state: Uint8Array): string {
    return RgaDoc.fromStateBytes(state).projectText();
  }

  stateVector(state: Uint8Array): Uint8Array {
    const doc = RgaDoc.fromStateBytes(state);
    return encodeStateVectorEnvelope(stateVectorEntries(doc));
  }

  encodeDeltaSince(state: Uint8Array, svBytes: Uint8Array): Uint8Array {
    const doc = RgaDoc.fromStateBytes(state);
    const sv = decodeStateVectorEnvelope(svBytes);
    return doc.encodeDeltaSince(sv);
  }

  encodeState(state: Uint8Array): Uint8Array {
    return RgaDoc.fromStateBytes(state).encodeState();
  }

  compact(state: Uint8Array): Uint8Array {
    return RgaDoc.fromStateBytes(state).encodeCheckpoint();
  }

  localEdits(
    state: Uint8Array,
    actor: number,
    edits: ReadonlyArray<LocalTextEdit>,
  ): CollabLocalEditsOut {
    const doc = RgaDoc.fromStateBytes(state);
    return doc.localEdits(actor, edits);
  }
}

export const tsCollabEngine: CollabTextEngine = new TsCollabEngine();
