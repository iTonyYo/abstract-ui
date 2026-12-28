/**
 * Generic CRDT document lifecycle & shadow-mode converter (zero business deps).
 */

import { COLLAB_SCHEMA_VERSION, type CollabStateVector, type CollabUpdate } from './types.ts';
import { tsCollabEngine, type CollabTextEngine } from './core/engine.ts';
import { encodeDeltaEnvelope } from './core/codec.ts';
import { CollabCoreError } from './core/errors.ts';

function normalizeLf(raw: string): string {
  return (raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

export interface MarkdownSpliceEdit {
  index: number;
  deleteCount: number;
  text: string;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function countCodePoints(text: string, start: number, end: number): number {
  let cp = 0;
  let i = start;
  while (i < end) {
    const code = text.charCodeAt(i);
    if (
      isHighSurrogate(code) &&
      i + 1 < end &&
      isLowSurrogate(text.charCodeAt(i + 1))
    ) {
      i += 2;
    } else {
      i += 1;
    }
    cp += 1;
  }
  return cp;
}

export interface Utf16SpliceHint {
  utf16Index: number;
  utf16DeleteCount: number;
  insertText: string;
}

/**
 * Convert an exact UTF-16 splice directly into a code-point CRDT splice without scanning
 * or allocating arrays for the entire document suffix.
 */
export function spliceHintToMarkdownEdit(
  prev: string,
  hint: Utf16SpliceHint,
): MarkdownSpliceEdit | null {
  if (
    !Number.isInteger(hint.utf16Index) ||
    !Number.isInteger(hint.utf16DeleteCount) ||
    hint.utf16Index < 0 ||
    hint.utf16DeleteCount < 0
  ) {
    return null;
  }
  const utf16Start = Math.min(hint.utf16Index, prev.length);
  const utf16End = Math.min(utf16Start + hint.utf16DeleteCount, prev.length);
  if (utf16Start === utf16End && hint.insertText.length === 0) return null;
  // Reject splice boundaries that cut inside a UTF-16 surrogate pair in `prev`
  // instead of splicing `insertText` between halves and fabricating lone surrogates.
  if (
    utf16Start > 0 &&
    utf16Start < prev.length &&
    isHighSurrogate(prev.charCodeAt(utf16Start - 1)) &&
    isLowSurrogate(prev.charCodeAt(utf16Start))
  ) {
    return null;
  }
  if (
    utf16End > 0 &&
    utf16End < prev.length &&
    isHighSurrogate(prev.charCodeAt(utf16End - 1)) &&
    isLowSurrogate(prev.charCodeAt(utf16End))
  ) {
    return null;
  }
  const index = countCodePoints(prev, 0, utf16Start);
  const deleteCount = countCodePoints(prev, utf16Start, utf16End);
  return {
    index,
    deleteCount,
    text: hint.insertText,
  };
}

/**
 * Compute minimal code-point splice edit by trimming matching prefix/suffix in UTF-16 first
 * (zero full-document array allocations), snapping cleanly to surrogate-pair boundaries.
 */
export function minimalMarkdownEdit(
  prev: string,
  next: string,
): MarkdownSpliceEdit | null {
  if (prev === next) return null;
  const prevLen = prev.length;
  const nextLen = next.length;
  const minLen = Math.min(prevLen, nextLen);
  let prefix = 0;
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  // Never split a surrogate pair across the prefix boundary.
  if (
    prefix > 0 &&
    isHighSurrogate(prev.charCodeAt(prefix - 1)) &&
    ((prefix < prevLen && isLowSurrogate(prev.charCodeAt(prefix))) ||
      (prefix < nextLen && isLowSurrogate(next.charCodeAt(prefix))))
  ) {
    prefix -= 1;
  }
  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    prev.charCodeAt(prevLen - 1 - suffix) === next.charCodeAt(nextLen - 1 - suffix)
  ) {
    suffix += 1;
  }
  // Never split a surrogate pair across the suffix boundary.
  if (
    suffix > 0 &&
    isLowSurrogate(prev.charCodeAt(prevLen - suffix)) &&
    ((prevLen - suffix > prefix && isHighSurrogate(prev.charCodeAt(prevLen - suffix - 1))) ||
      (nextLen - suffix > prefix && isHighSurrogate(next.charCodeAt(nextLen - suffix - 1))))
  ) {
    suffix -= 1;
  }
  const prevEnd = prevLen - suffix;
  const nextEnd = nextLen - suffix;
  return {
    index: countCodePoints(prev, 0, prefix),
    deleteCount: countCodePoints(prev, prefix, prevEnd),
    text: next.slice(prefix, nextEnd),
  };
}

export function seedCollabState(
  markdown: string,
  engine: CollabTextEngine = tsCollabEngine,
  actor = 1,
): { state: Uint8Array; delta: CollabUpdate; schemaVersion: typeof COLLAB_SCHEMA_VERSION } {
  const normalized = normalizeLf(markdown);
  const empty = engine.createState();
  const res = engine.localEdits(empty, actor, [
    { index: 0, deleteCount: 0, text: normalized },
  ]);
  return {
    state: res.state,
    delta: res.delta,
    schemaVersion: COLLAB_SCHEMA_VERSION,
  };
}

export type ConvertShadowWriteResult =
  | {
      ok: true;
      state: Uint8Array;
      delta: CollabUpdate;
      stateVector: CollabStateVector;
      prevMarkdown: string;
      nextMarkdown: string;
      created: boolean;
      noop: boolean;
    }
  | {
      ok: false;
      reason: 'projection_mismatch' | 'engine_error';
      error: string;
      expected?: string;
      actual?: string;
    };

export function convertShadowWrite(input: {
  prevMarkdown: string;
  nextMarkdown: string;
  prevState?: Uint8Array | null;
  engine?: CollabTextEngine;
  actor?: number;
  verifyDelta?: boolean;
}): ConvertShadowWriteResult {
  const prevMarkdown = normalizeLf(input.prevMarkdown);
  const nextMarkdown = normalizeLf(input.nextMarkdown);
  const engine = input.engine ?? tsCollabEngine;
  const actor = input.actor ?? 1;
  if (!Number.isInteger(actor) || actor < 1) {
    return {
      ok: false,
      reason: 'engine_error',
      error: 'actor must be a positive integer',
    };
  }
  try {
    const hasPrev = Boolean(input.prevState && input.prevState.length > 0);
    const baseState = hasPrev
      ? input.prevState!
      : seedCollabState(prevMarkdown, engine, actor).state;
    const edit = minimalMarkdownEdit(prevMarkdown, nextMarkdown);
    const res =
      edit === null
        ? {
            state: engine.encodeState(baseState),
            delta: encodeDeltaEnvelope({ inserts: [], deletes: [] }),
          }
        : engine.localEdits(baseState, actor, [edit]);
    const actual = engine.projectText(res.state);
    if (actual !== nextMarkdown) {
      return {
        ok: false,
        reason: 'projection_mismatch',
        error: 'CRDT projection does not match nextMarkdown',
        expected: nextMarkdown,
        actual,
      };
    }
    if (input.verifyDelta !== false && edit !== null) {
      const replayed = engine.encodeState(engine.applyUpdate(baseState, res.delta));
      const canonical = engine.encodeState(res.state);
      if (replayed.length !== canonical.length) {
        return {
          ok: false,
          reason: 'projection_mismatch',
          error: 'applying delta to prevState did not reproduce new state',
        };
      }
      for (let i = 0; i < replayed.length; i += 1) {
        if (replayed[i] !== canonical[i]) {
          return {
            ok: false,
            reason: 'projection_mismatch',
            error: 'applying delta to prevState did not reproduce new state',
          };
        }
      }
    }
    return {
      ok: true,
      state: res.state,
      delta: res.delta,
      stateVector: engine.stateVector(res.state),
      prevMarkdown,
      nextMarkdown,
      created: !hasPrev,
      noop: edit === null,
    };
  } catch (err) {
    if (err instanceof CollabCoreError) {
      return { ok: false, reason: 'engine_error', error: `${err.code}: ${err.message}` };
    }
    return {
      ok: false,
      reason: 'engine_error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (t === 'undefined' || t === 'function' || t === 'symbol') return 'undefined';
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => {
        const s = stableStringify(item);
        return s === 'undefined' ? 'null' : s;
      })
      .join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const serialized = stableStringify(obj[key]);
    if (serialized === 'undefined') continue;
    parts.push(`${JSON.stringify(key)}:${serialized}`);
  }
  return `{${parts.join(',')}}`;
}
