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

export function minimalMarkdownEdit(
  prev: string,
  next: string,
): MarkdownSpliceEdit | null {
  if (prev === next) return null;
  const a = Array.from(prev);
  const b = Array.from(next);
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    index: prefix,
    deleteCount: a.length - prefix - suffix,
    text: b.slice(prefix, b.length - suffix).join(''),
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
