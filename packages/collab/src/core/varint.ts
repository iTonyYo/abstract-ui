/**
 * Canonical little-endian LEB128 varint + byte reader/writer primitives for GPCR
 * payloads (ADR 0006). Rejects overlong encodings so TS and Rust produce/accept
 * byte-identical payloads.
 */

import { badInput, limitError } from "./errors.ts";

export const MAX_U32 = 0xffffffff;
export const MAX_STATE_BYTES = 1024 * 1024;
export const MAX_DELTA_BYTES = 256 * 1024;
export const MAX_SV_BYTES = 8 * 1024;
export const MAX_RUNS = 400_000;
export const MAX_PENDING = 200_000;
export const MAX_STRING_CP = 1_000_000;

export class ByteWriter {
  private buf: Uint8Array;
  private view: DataView;
  private len = 0;

  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(Math.max(16, initialCapacity));
    this.view = new DataView(this.buf.buffer);
  }

  get length(): number {
    return this.len;
  }

  private ensure(extra: number): void {
    const need = this.len + extra;
    if (need <= this.buf.length) return;
    let next = this.buf.length * 2;
    while (next < need) next *= 2;
    if (next > MAX_STATE_BYTES * 2) {
      // Allow callers to surface a structured limit error.
      if (need > MAX_STATE_BYTES * 2) throw limitError("encoded payload exceeds hard limit");
      next = MAX_STATE_BYTES * 2;
    }
    const grown = new Uint8Array(next);
    grown.set(this.buf.subarray(0, this.len));
    this.buf = grown;
    this.view = new DataView(this.buf.buffer);
  }

  writeU8(value: number): void {
    this.ensure(1);
    this.buf[this.len++] = value & 0xff;
  }

  writeU32LE(value: number): void {
    this.ensure(4);
    this.view.setUint32(this.len, value >>> 0, true);
    this.len += 4;
  }

  writeVarint(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > MAX_U32) {
      throw badInput(`varint out of u32 range: ${String(value)}`);
    }
    let v = value >>> 0;
    this.ensure(5);
    while (v >= 0x80) {
      this.buf[this.len++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    this.buf[this.len++] = v;
  }

  writeBytes(bytes: Uint8Array): void {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.len);
    this.len += bytes.length;
  }

  writeLenPrefixedUtf8(bytes: Uint8Array): void {
    this.writeVarint(bytes.length);
    this.writeBytes(bytes);
  }

  /** Finish writing and return an exact-length copy. */
  finish(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

export class ByteReader {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  pos = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.pos;
  }

  readU8(): number {
    if (this.pos >= this.bytes.length) throw badInput("unexpected end of payload");
    return this.bytes[this.pos++]!;
  }

  readU32LE(): number {
    if (this.remaining < 4) throw badInput("unexpected end of payload");
    const value = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return value;
  }

  readVarint(): number {
    let result = 0;
    let shift = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = this.readU8();
      if (i === 4 && (byte & 0xf0) !== 0) throw badInput("varint exceeds u32");
      result = (result | ((byte & 0x7f) << shift)) >>> 0;
      if ((byte & 0x80) === 0) {
        if (i > 0 && byte === 0) throw badInput("non-canonical varint (overlong)");
        return result;
      }
      shift += 7;
    }
    throw badInput("varint exceeds 5 bytes");
  }

  readBytes(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0) throw badInput("invalid byte length");
    if (length > this.remaining) throw badInput("unexpected end of payload");
    const out = this.bytes.subarray(this.pos, this.pos + length);
    this.pos += length;
    return out;
  }

  expectEnd(): void {
    if (this.pos !== this.bytes.length) throw badInput("trailing bytes after GPCR payload");
  }
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Encode a JS string as strict UTF-8 (rejects lone surrogates). */
export function encodeUtf8(text: string): Uint8Array {
  // TextEncoder replaces lone surrogates with U+FFFD; reject them explicitly so TS and
  // Rust (which only ever sees valid UTF-8) stay byte-identical.
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) throw badInput("text contains lone UTF-16 surrogate");
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw badInput("text contains lone UTF-16 surrogate");
    }
  }
  return utf8Encoder.encode(text);
}

/** Decode strict UTF-8 into a JS string; invalid sequences raise BAD_INPUT. */
export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    throw badInput("invalid UTF-8 in GPCR payload");
  }
}
