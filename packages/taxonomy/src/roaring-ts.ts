/**
 * Pure TypeScript zero-dependency Segment Trie + two-level Roaring Bitmap engine (Batch 12).
 *
 * Bit-for-bit aligned with `crates/taxonomy-wasm/src/lib.rs` (QPTX v1 binary format, container
 * switch threshold 4096, stateless shared-ancestor deletion with early stop).
 * Zero `node:*` dependencies — safe in browsers, Web Workers, Service Workers, and Bun/Node.
 */

export const QPTX_MAGIC = new Uint8Array([0x51, 0x50, 0x54, 0x58]); // "QPTX"
export const QPTX_FORMAT_VERSION = 1;
export const ROARING_ARRAY_MAX_CARD = 4096;
const BITSET_U32_WORDS = 2048; // 2048 * 32 = 65536 bits = 8192 bytes (identical LE layout to [u64; 1024])
const NO_ID = 0xffffffff;

const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;
const MAX_DOCS = 1_000_000;
const MAX_NODES = 200_000;
const MAX_SEGS = 200_000;
const MAX_STRING_BYTES = 1024;
const MAX_BATCH_ITEMS = 500_000;
const MAX_QUERY_TERMS = 4096;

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
const TAXONOMY_TRIM_RE = /^[\s\u0085\uFEFF]+|[\s\u0085\uFEFF]+$/g;

function trimTaxonomySegment(s: string): string {
  return s.replace(TAXONOMY_TRIM_RE, "");
}

/** Branchless SWAR popcount for 32-bit integers (zero BigInt allocation). */
export function popcnt32(v: number): number {
  let x = v >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return (Math.imul(x, 0x01010101) >>> 24) | 0;
}

/** Count trailing zero bits of a non-zero 32-bit integer. */
function ctz32(v: number): number {
  return 31 - Math.clz32(v & -v);
}

/** Split a stored slash-delimited taxonomy path identically to the Rust engine. */
export function splitRoaringPath(path: string): string[] {
  const out: string[] = [];
  for (const raw of path.split("/")) {
    const trimmed = trimTaxonomySegment(raw);
    if (trimmed.length > 0) out.push(trimmed);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Growable Little-Endian Binary Writer & Strict Reader
// ---------------------------------------------------------------------------

class BinWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number): void {
    const need = this.pos + extra;
    if (need <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < need) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  writeU8(v: number): void {
    this.ensure(1);
    this.buf[this.pos++] = v & 0xff;
  }

  writeU16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.pos, v & 0xffff, true);
    this.pos += 2;
  }

  writeU32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }

  writeBytes(bytes: Uint8Array): void {
    this.ensure(bytes.byteLength);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.byteLength;
  }

  writeStrU32(str: string): void {
    const encoded = utf8Encoder.encode(str);
    if (encoded.byteLength > MAX_STRING_BYTES) {
      throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
    }
    this.writeU32(encoded.byteLength);
    this.writeBytes(encoded);
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

class BinReader {
  private view: DataView;
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  remaining(): number {
    return Math.max(0, this.buf.byteLength - this.pos);
  }

  readU8(): number {
    if (this.remaining() < 1) throw new Error("QPTX truncated u8");
    return this.buf[this.pos++]!;
  }

  readU16(): number {
    if (this.remaining() < 2) throw new Error("QPTX truncated u16");
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  readU32(): number {
    if (this.remaining() < 4) throw new Error("QPTX truncated u32");
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  readBytes(len: number): Uint8Array {
    if (this.remaining() < len) throw new Error("QPTX truncated bytes");
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  readStrU32(): string {
    const len = this.readU32();
    if (len > MAX_STRING_BYTES) throw new Error("QPTX string exceeds limit");
    return utf8Decoder.decode(this.readBytes(len));
  }
}

// ---------------------------------------------------------------------------
// Roaring Containers (ArrayContainer <= 4096 <-> BitsetContainer > 4096)
// ---------------------------------------------------------------------------

interface ArrayContainer {
  kind: 0;
  vals: number[]; // strictly ascending u16
}

interface BitsetContainer {
  kind: 1;
  words: Uint32Array; // length 2048
  card: number; // 4097..=65536
}

type RoaringContainer = ArrayContainer | BitsetContainer;

function containerCard(c: RoaringContainer): number {
  return c.kind === 0 ? c.vals.length : c.card;
}

function binarySearch(arr: ReadonlyArray<number>, target: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = arr[mid]!;
    if (v === target) return mid;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return ~lo;
}

function cloneContainer(c: RoaringContainer): RoaringContainer {
  if (c.kind === 0) return { kind: 0, vals: c.vals.slice() };
  return { kind: 1, words: c.words.slice(), card: c.card };
}

function arrayToBitset(vals: ReadonlyArray<number>): BitsetContainer {
  const words = new Uint32Array(BITSET_U32_WORDS);
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i]!;
    words[v >>> 5]! |= 1 << (v & 31);
  }
  return { kind: 1, words, card: vals.length };
}

function bitsetToArray(words: Uint32Array): ArrayContainer {
  const vals: number[] = [];
  for (let wi = 0; wi < BITSET_U32_WORDS; wi++) {
    let w = words[wi]!;
    const base = wi << 5;
    while (w !== 0) {
      const tz = ctz32(w);
      vals.push(base + tz);
      w &= w - 1;
    }
  }
  return { kind: 0, vals };
}

function containerContains(c: RoaringContainer, low: number): boolean {
  if (c.kind === 0) return binarySearch(c.vals, low) >= 0;
  return ((c.words[low >>> 5]! >>> (low & 31)) & 1) === 1;
}

function containerAdd(c: RoaringContainer, low: number): { next: RoaringContainer; added: boolean } {
  if (c.kind === 0) {
    const idx = binarySearch(c.vals, low);
    if (idx >= 0) return { next: c, added: false };
    if (c.vals.length >= ROARING_ARRAY_MAX_CARD) {
      const bs = arrayToBitset(c.vals);
      bs.words[low >>> 5]! |= 1 << (low & 31);
      bs.card += 1;
      return { next: bs, added: true };
    }
    c.vals.splice(~idx, 0, low);
    return { next: c, added: true };
  }
  const wi = low >>> 5;
  const mask = 1 << (low & 31);
  if ((c.words[wi]! & mask) !== 0) return { next: c, added: false };
  c.words[wi]! |= mask;
  c.card += 1;
  return { next: c, added: true };
}

function containerRemove(
  c: RoaringContainer,
  low: number,
): { next: RoaringContainer | null; removed: boolean } {
  if (c.kind === 0) {
    const idx = binarySearch(c.vals, low);
    if (idx < 0) return { next: c, removed: false };
    c.vals.splice(idx, 1);
    return { next: c.vals.length === 0 ? null : c, removed: true };
  }
  const wi = low >>> 5;
  const mask = 1 << (low & 31);
  if ((c.words[wi]! & mask) === 0) return { next: c, removed: false };
  c.words[wi]! &= ~mask;
  c.card -= 1;
  if (c.card <= ROARING_ARRAY_MAX_CARD) {
    return { next: bitsetToArray(c.words), removed: true };
  }
  return { next: c, removed: true };
}

function containerAnd(a: RoaringContainer, b: RoaringContainer): RoaringContainer | null {
  if (a.kind === 0 && b.kind === 0) {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.vals.length && j < b.vals.length) {
      const av = a.vals[i]!;
      const bv = b.vals[j]!;
      if (av < bv) i++;
      else if (av > bv) j++;
      else {
        out.push(av);
        i++;
        j++;
      }
    }
    return out.length === 0 ? null : { kind: 0, vals: out };
  }
  if (a.kind === 0 || b.kind === 0) {
    const arr = a.kind === 0 ? a.vals : (b as ArrayContainer).vals;
    const words = a.kind === 1 ? a.words : (b as BitsetContainer).words;
    const out: number[] = [];
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i]!;
      if (((words[v >>> 5]! >>> (v & 31)) & 1) === 1) out.push(v);
    }
    return out.length === 0 ? null : { kind: 0, vals: out };
  }
  const words = new Uint32Array(BITSET_U32_WORDS);
  let card = 0;
  for (let i = 0; i < BITSET_U32_WORDS; i++) {
    const w = a.words[i]! & b.words[i]!;
    words[i] = w;
    if (w !== 0) card += popcnt32(w);
  }
  if (card === 0) return null;
  if (card <= ROARING_ARRAY_MAX_CARD) return bitsetToArray(words);
  return { kind: 1, words, card };
}

function containerAndCardinality(a: RoaringContainer, b: RoaringContainer): number {
  if (a.kind === 0 && b.kind === 0) {
    let count = 0;
    let i = 0;
    let j = 0;
    while (i < a.vals.length && j < b.vals.length) {
      const av = a.vals[i]!;
      const bv = b.vals[j]!;
      if (av < bv) i++;
      else if (av > bv) j++;
      else {
        count++;
        i++;
        j++;
      }
    }
    return count;
  }
  if (a.kind === 0 || b.kind === 0) {
    const arr = a.kind === 0 ? a.vals : (b as ArrayContainer).vals;
    const words = a.kind === 1 ? a.words : (b as BitsetContainer).words;
    let count = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i]!;
      if (((words[v >>> 5]! >>> (v & 31)) & 1) === 1) count++;
    }
    return count;
  }
  let count = 0;
  for (let i = 0; i < BITSET_U32_WORDS; i++) {
    const w = a.words[i]! & b.words[i]!;
    if (w !== 0) count += popcnt32(w);
  }
  return count;
}

function containerOr(a: RoaringContainer, b: RoaringContainer): RoaringContainer {
  if (a.kind === 0 && b.kind === 0) {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.vals.length && j < b.vals.length) {
      const av = a.vals[i]!;
      const bv = b.vals[j]!;
      if (av < bv) {
        out.push(av);
        i++;
      } else if (av > bv) {
        out.push(bv);
        j++;
      } else {
        out.push(av);
        i++;
        j++;
      }
    }
    while (i < a.vals.length) out.push(a.vals[i++]!);
    while (j < b.vals.length) out.push(b.vals[j++]!);
    return out.length > ROARING_ARRAY_MAX_CARD ? arrayToBitset(out) : { kind: 0, vals: out };
  }
  if (a.kind === 0 || b.kind === 0) {
    const arr = a.kind === 0 ? a.vals : (b as ArrayContainer).vals;
    const bs = a.kind === 1 ? a : (b as BitsetContainer);
    const words = bs.words.slice();
    let card = bs.card;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i]!;
      const wi = v >>> 5;
      const mask = 1 << (v & 31);
      if ((words[wi]! & mask) === 0) {
        words[wi]! |= mask;
        card++;
      }
    }
    return { kind: 1, words, card };
  }
  const words = new Uint32Array(BITSET_U32_WORDS);
  let card = 0;
  for (let i = 0; i < BITSET_U32_WORDS; i++) {
    const w = a.words[i]! | b.words[i]!;
    words[i] = w;
    if (w !== 0) card += popcnt32(w);
  }
  return { kind: 1, words, card };
}

function containerOrInPlace(target: RoaringContainer, other: RoaringContainer): RoaringContainer {
  if (target.kind === 1 && other.kind === 1) {
    let card = 0;
    for (let i = 0; i < BITSET_U32_WORDS; i++) {
      const w = (target.words[i]! | other.words[i]!) >>> 0;
      target.words[i] = w;
      if (w !== 0) card += popcnt32(w);
    }
    target.card = card;
    return target;
  }
  if (target.kind === 1 && other.kind === 0) {
    let card = target.card;
    for (let i = 0; i < other.vals.length; i++) {
      const v = other.vals[i]!;
      const wi = v >>> 5;
      const mask = 1 << (v & 31);
      if ((target.words[wi]! & mask) === 0) {
        target.words[wi]! |= mask;
        card++;
      }
    }
    target.card = card;
    return target;
  }
  return containerOr(target, other);
}

function containerAndNot(a: RoaringContainer, b: RoaringContainer): RoaringContainer | null {
  if (a.kind === 0 && b.kind === 0) {
    const out: number[] = [];
    let i = 0;
    let j = 0;
    while (i < a.vals.length && j < b.vals.length) {
      const av = a.vals[i]!;
      const bv = b.vals[j]!;
      if (av < bv) {
        out.push(av);
        i++;
      } else if (av > bv) {
        j++;
      } else {
        i++;
        j++;
      }
    }
    while (i < a.vals.length) out.push(a.vals[i++]!);
    return out.length === 0 ? null : { kind: 0, vals: out };
  }
  if (a.kind === 0 && b.kind === 1) {
    const out: number[] = [];
    for (let i = 0; i < a.vals.length; i++) {
      const v = a.vals[i]!;
      if (((b.words[v >>> 5]! >>> (v & 31)) & 1) === 0) out.push(v);
    }
    return out.length === 0 ? null : { kind: 0, vals: out };
  }
  if (a.kind === 1 && b.kind === 0) {
    const words = a.words.slice();
    let card = a.card;
    for (let i = 0; i < b.vals.length; i++) {
      const v = b.vals[i]!;
      const wi = v >>> 5;
      const mask = 1 << (v & 31);
      if ((words[wi]! & mask) !== 0) {
        words[wi]! &= ~mask;
        card--;
      }
    }
    if (card === 0) return null;
    if (card <= ROARING_ARRAY_MAX_CARD) return bitsetToArray(words);
    return { kind: 1, words, card };
  }
  const ab = a as BitsetContainer;
  const bb = b as BitsetContainer;
  const words = new Uint32Array(BITSET_U32_WORDS);
  let card = 0;
  for (let i = 0; i < BITSET_U32_WORDS; i++) {
    const w = ab.words[i]! & ~bb.words[i]!;
    words[i] = w;
    if (w !== 0) card += popcnt32(w);
  }
  if (card === 0) return null;
  if (card <= ROARING_ARRAY_MAX_CARD) return bitsetToArray(words);
  return { kind: 1, words, card };
}

function encodeContainer(w: BinWriter, c: RoaringContainer): void {
  if (c.kind === 0) {
    w.writeU8(0);
    w.writeU8(0);
    w.writeU16(c.vals.length);
    for (let i = 0; i < c.vals.length; i++) w.writeU16(c.vals[i]!);
  } else {
    w.writeU8(1);
    w.writeU8(0);
    w.writeU32(c.card);
    for (let i = 0; i < BITSET_U32_WORDS; i++) w.writeU32(c.words[i]!);
  }
}

function decodeContainer(r: BinReader): RoaringContainer {
  const kind = r.readU8();
  r.readU8(); // reserved
  if (kind === 0) {
    const card = r.readU16();
    if (card === 0 || card > ROARING_ARRAY_MAX_CARD || r.remaining() < card * 2) {
      throw new Error("QPTX invalid array container cardinality");
    }
    const vals: number[] = [];
    let prev = -1;
    for (let i = 0; i < card; i++) {
      const v = r.readU16();
      if (v <= prev) throw new Error("QPTX array container values not strictly ascending");
      prev = v;
      vals.push(v);
    }
    return { kind: 0, vals };
  }
  if (kind === 1) {
    const declaredCard = r.readU32();
    if (declaredCard <= ROARING_ARRAY_MAX_CARD || declaredCard > 65536) {
      throw new Error("QPTX invalid bitset container cardinality");
    }
    const raw = r.readBytes(BITSET_U32_WORDS * 4);
    const words = new Uint32Array(BITSET_U32_WORDS);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    let actualCard = 0;
    for (let i = 0; i < BITSET_U32_WORDS; i++) {
      const w = view.getUint32(i * 4, true);
      words[i] = w;
      if (w !== 0) actualCard += popcnt32(w);
    }
    if (actualCard !== declaredCard) {
      throw new Error("QPTX bitset cardinality mismatch");
    }
    return { kind: 1, words, card: actualCard };
  }
  throw new Error(`QPTX unknown container kind: ${kind}`);
}

// ---------------------------------------------------------------------------
// Public Pure-TS RoaringBitmap Class
// ---------------------------------------------------------------------------

export class RoaringBitmap {
  private keys: number[] = [];
  private containers: RoaringContainer[] = [];

  get isEmpty(): boolean {
    return this.keys.length === 0;
  }

  cardinality(): number {
    let sum = 0;
    for (let i = 0; i < this.containers.length; i++) {
      sum += containerCard(this.containers[i]!);
    }
    return sum;
  }

  /** Inspection helper for tests (returns "array" | "bitset" | null for high-16-bit container key). */
  containerKind(highKey: number): "array" | "bitset" | null {
    const idx = binarySearch(this.keys, highKey & 0xffff);
    if (idx < 0) return null;
    return this.containers[idx]!.kind === 0 ? "array" : "bitset";
  }

  contains(value: number): boolean {
    const v = value >>> 0;
    const idx = binarySearch(this.keys, v >>> 16);
    if (idx < 0) return false;
    return containerContains(this.containers[idx]!, v & 0xffff);
  }

  add(value: number): boolean {
    const v = value >>> 0;
    const key = v >>> 16;
    const low = v & 0xffff;
    const idx = binarySearch(this.keys, key);
    if (idx >= 0) {
      const res = containerAdd(this.containers[idx]!, low);
      this.containers[idx] = res.next;
      return res.added;
    }
    const ins = ~idx;
    this.keys.splice(ins, 0, key);
    this.containers.splice(ins, 0, { kind: 0, vals: [low] });
    return true;
  }

  remove(value: number): boolean {
    const v = value >>> 0;
    const key = v >>> 16;
    const low = v & 0xffff;
    const idx = binarySearch(this.keys, key);
    if (idx < 0) return false;
    const res = containerRemove(this.containers[idx]!, low);
    if (!res.removed) return false;
    if (res.next === null) {
      this.keys.splice(idx, 1);
      this.containers.splice(idx, 1);
    } else {
      this.containers[idx] = res.next;
    }
    return true;
  }

  clone(): RoaringBitmap {
    const out = new RoaringBitmap();
    out.keys = this.keys.slice();
    out.containers = this.containers.map(cloneContainer);
    return out;
  }

  static and(a: RoaringBitmap, b: RoaringBitmap): RoaringBitmap {
    const out = new RoaringBitmap();
    let i = 0;
    let j = 0;
    while (i < a.keys.length && j < b.keys.length) {
      const ak = a.keys[i]!;
      const bk = b.keys[j]!;
      if (ak < bk) i++;
      else if (ak > bk) j++;
      else {
        const c = containerAnd(a.containers[i]!, b.containers[j]!);
        if (c !== null) {
          out.keys.push(ak);
          out.containers.push(c);
        }
        i++;
        j++;
      }
    }
    return out;
  }

  static andCardinality(a: RoaringBitmap, b: RoaringBitmap): number {
    let count = 0;
    let i = 0;
    let j = 0;
    while (i < a.keys.length && j < b.keys.length) {
      const ak = a.keys[i]!;
      const bk = b.keys[j]!;
      if (ak < bk) i++;
      else if (ak > bk) j++;
      else {
        count += containerAndCardinality(a.containers[i]!, b.containers[j]!);
        i++;
        j++;
      }
    }
    return count;
  }

  static or(a: RoaringBitmap, b: RoaringBitmap): RoaringBitmap {
    const out = new RoaringBitmap();
    let i = 0;
    let j = 0;
    while (i < a.keys.length && j < b.keys.length) {
      const ak = a.keys[i]!;
      const bk = b.keys[j]!;
      if (ak < bk) {
        out.keys.push(ak);
        out.containers.push(cloneContainer(a.containers[i]!));
        i++;
      } else if (ak > bk) {
        out.keys.push(bk);
        out.containers.push(cloneContainer(b.containers[j]!));
        j++;
      } else {
        out.keys.push(ak);
        out.containers.push(containerOr(a.containers[i]!, b.containers[j]!));
        i++;
        j++;
      }
    }
    while (i < a.keys.length) {
      out.keys.push(a.keys[i]!);
      out.containers.push(cloneContainer(a.containers[i]!));
      i++;
    }
    while (j < b.keys.length) {
      out.keys.push(b.keys[j]!);
      out.containers.push(cloneContainer(b.containers[j]!));
      j++;
    }
    return out;
  }

  orInPlace(other: RoaringBitmap): void {
    let hint = 0;
    for (let j = 0; j < other.keys.length; j++) {
      const ok = other.keys[j]!;
      const oc = other.containers[j]!;
      while (hint < this.keys.length && this.keys[hint]! < ok) hint++;
      if (hint < this.keys.length && this.keys[hint]! === ok) {
        this.containers[hint] = containerOrInPlace(this.containers[hint]!, oc);
        hint++;
      } else {
        let lo = hint;
        let hi = this.keys.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (this.keys[mid]! < ok) lo = mid + 1;
          else hi = mid;
        }
        if (lo < this.keys.length && this.keys[lo]! === ok) {
          this.containers[lo] = containerOrInPlace(this.containers[lo]!, oc);
        } else {
          this.keys.splice(lo, 0, ok);
          this.containers.splice(lo, 0, cloneContainer(oc));
        }
        hint = lo + 1;
      }
    }
  }

  static andNot(a: RoaringBitmap, b: RoaringBitmap): RoaringBitmap {
    const out = new RoaringBitmap();
    let i = 0;
    let j = 0;
    while (i < a.keys.length && j < b.keys.length) {
      const ak = a.keys[i]!;
      const bk = b.keys[j]!;
      if (ak < bk) {
        out.keys.push(ak);
        out.containers.push(cloneContainer(a.containers[i]!));
        i++;
      } else if (ak > bk) {
        j++;
      } else {
        const c = containerAndNot(a.containers[i]!, b.containers[j]!);
        if (c !== null) {
          out.keys.push(ak);
          out.containers.push(c);
        }
        i++;
        j++;
      }
    }
    while (i < a.keys.length) {
      out.keys.push(a.keys[i]!);
      out.containers.push(cloneContainer(a.containers[i]!));
      i++;
    }
    return out;
  }

  forEach(cb: (value: number) => void): void {
    for (let idx = 0; idx < this.keys.length; idx++) {
      const high = (this.keys[idx]! << 16) >>> 0;
      const c = this.containers[idx]!;
      if (c.kind === 0) {
        for (let i = 0; i < c.vals.length; i++) cb((high | c.vals[i]!) >>> 0);
      } else {
        for (let wi = 0; wi < BITSET_U32_WORDS; wi++) {
          let w = c.words[wi]!;
          const base = wi << 5;
          while (w !== 0) {
            const tz = ctz32(w);
            cb((high | (base + tz)) >>> 0);
            w &= w - 1;
          }
        }
      }
    }
  }

  toArray(): number[] {
    const out: number[] = [];
    this.forEach((v) => out.push(v));
    return out;
  }

  encode(w: BinWriter): void {
    w.writeU32(this.keys.length);
    for (let i = 0; i < this.keys.length; i++) {
      w.writeU16(this.keys[i]!);
      encodeContainer(w, this.containers[i]!);
    }
  }

  static decode(r: BinReader): RoaringBitmap {
    const count = r.readU32();
    if (count > 65536 || count > Math.floor(r.remaining() / 5)) {
      throw new Error("QPTX container count exceeds limit");
    }
    const bm = new RoaringBitmap();
    let prev = -1;
    for (let i = 0; i < count; i++) {
      const key = r.readU16();
      if (key <= prev) throw new Error("QPTX container keys not strictly ascending");
      prev = key;
      bm.keys.push(key);
      bm.containers.push(decodeContainer(r));
    }
    return bm;
  }
}

// ---------------------------------------------------------------------------
// Pure-TS Segment Trie Engine Handle (matches Rust ABI semantics 1:1)
// ---------------------------------------------------------------------------

export interface RawFacetQuery {
  allOf?: ReadonlyArray<string>;
  anyOf?: ReadonlyArray<string>;
  exclude?: ReadonlyArray<string>;
  offset?: number;
  limit?: number;
}

export interface RawFacetResult {
  total: number;
  docIds: number[];
}

export interface TaxonomyBitmapEngineHandle {
  readonly backend: "ts" | "wasm";
  free(): void;
  ensurePaths(paths: ReadonlyArray<string>): void;
  bindBatch(bindings: ReadonlyArray<{ handle: string; path: string }>): number;
  getDocId(handle: string): number;
  unbindByDocId(docId: number, path: string): boolean;
  countNode(path: string): number;
  queryNode(path: string): number[];
  docTags(docId: number): string[];
  queryFacet(query: RawFacetQuery): RawFacetResult;
  facetCounts(baseQuery: RawFacetQuery, candidates: ReadonlyArray<string>): number[];
  exportSnapshot(): Uint8Array;
  getDocs(): string[];
}

export interface TaxonomyBitmapEngine {
  readonly backend: "ts" | "wasm";
  create(): TaxonomyBitmapEngineHandle;
  importSnapshot(bytes: Uint8Array): TaxonomyBitmapEngineHandle;
}

interface TsTrieNode {
  parent: number;
  segId: number;
  fullPath: string;
  children: Map<number, number>;
  direct: RoaringBitmap;
  subtree: RoaringBitmap;
}

function compareCodePoints(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const ca = a.codePointAt(i)!;
    const cb = b.codePointAt(j)!;
    if (ca !== cb) return ca < cb ? -1 : 1;
    i += ca > 0xffff ? 2 : 1;
    j += cb > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

class TsTaxonomyHandle implements TaxonomyBitmapEngineHandle {
  readonly backend = "ts" as const;
  private docs: string[] = [];
  private docToId = new Map<string, number>();
  private segs: string[] = [];
  private segToId = new Map<string, number>();
  private nodes: TsTrieNode[] = [
    {
      parent: NO_ID,
      segId: NO_ID,
      fullPath: "",
      children: new Map(),
      direct: new RoaringBitmap(),
      subtree: new RoaringBitmap(),
    },
  ];
  private docDirectNodes: Array<Set<number>> = [];

  free(): void {
    // Garbage-collected automatically in TS.
  }

  getDocs(): string[] {
    return this.docs.slice();
  }

  private internDoc(handle: string): number {
    const existing = this.docToId.get(handle);
    if (existing !== undefined) return existing;
    if (this.docs.length >= MAX_DOCS) throw new Error("QPTX doc limit exceeded");
    const id = this.docs.length;
    this.docs.push(handle);
    this.docToId.set(handle, id);
    this.docDirectNodes.push(new Set());
    return id;
  }

  private internSeg(seg: string): number {
    const existing = this.segToId.get(seg);
    if (existing !== undefined) return existing;
    if (this.segs.length >= MAX_SEGS) throw new Error("QPTX segment limit exceeded");
    const id = this.segs.length;
    this.segs.push(seg);
    this.segToId.set(seg, id);
    return id;
  }

  private ensureOnePath(rawPath: string): number | null {
    const parts = splitRoaringPath(normalizeUtf8String(rawPath));
    if (parts.length === 0) return null;
    let curr = 0;
    for (const part of parts) {
      const segId = this.internSeg(part);
      const currNode = this.nodes[curr]!;
      let childId = currNode.children.get(segId);
      if (childId === undefined) {
        if (this.nodes.length >= MAX_NODES) throw new Error("QPTX node limit exceeded");
        childId = this.nodes.length;
        const fullPath = curr === 0 ? part : `${currNode.fullPath}/${part}`;
        this.nodes.push({
          parent: curr,
          segId,
          fullPath,
          children: new Map(),
          direct: new RoaringBitmap(),
          subtree: new RoaringBitmap(),
        });
        currNode.children.set(segId, childId);
      }
      curr = childId;
    }
    return curr;
  }

  private navigate(rawPath: string): number | null {
    const parts = splitRoaringPath(normalizeUtf8String(rawPath));
    if (parts.length === 0) return 0;
    let curr = 0;
    for (const part of parts) {
      const segId = this.segToId.get(part);
      if (segId === undefined) return null;
      const childId = this.nodes[curr]!.children.get(segId);
      if (childId === undefined) return null;
      curr = childId;
    }
    return curr;
  }

  private validatePathsBudget(
    paths: ReadonlyArray<string>,
    docsToCheck?: ReadonlyArray<string>,
  ): void {
    const newDocs = new Set<string>();
    const newSegs = new Map<string, number>();
    const newNodes = new Map<string, number>();
    for (let idx = 0; idx < paths.length; idx += 1) {
      const handle = docsToCheck ? docsToCheck[idx]! : '';
      if (docsToCheck && !handle) continue;
      const p = paths[idx]!;
      const parts = splitRoaringPath(p);
      if (parts.length === 0) continue;
      let curr = 0; // >=0 existing node id, <0 virtual node id (-1 - vnid)
      for (const part of parts) {
        let segKey: number;
        const existingSid = this.segToId.get(part);
        if (existingSid !== undefined) {
          segKey = existingSid;
        } else {
          const vSid = newSegs.get(part);
          if (vSid !== undefined) {
            segKey = -1 - vSid;
          } else {
            const nextVsid = newSegs.size;
            if (this.segs.length + nextVsid >= MAX_SEGS) {
              throw new Error('QPTX segment limit exceeded');
            }
            newSegs.set(part, nextVsid);
            segKey = -1 - nextVsid;
          }
        }
        const existingChild =
          curr >= 0 && segKey >= 0 ? this.nodes[curr]!.children.get(segKey) : undefined;
        if (existingChild !== undefined) {
          curr = existingChild;
        } else {
          const nKey = `${curr}:${segKey}`;
          const vNid = newNodes.get(nKey);
          if (vNid !== undefined) {
            curr = -1 - vNid;
          } else {
            const nextVnid = newNodes.size;
            if (this.nodes.length + nextVnid >= MAX_NODES) {
              throw new Error('QPTX node limit exceeded');
            }
            newNodes.set(nKey, nextVnid);
            curr = -1 - nextVnid;
          }
        }
      }
      if (docsToCheck && !this.docToId.has(handle)) {
        if (this.docs.length + newDocs.size >= MAX_DOCS && !newDocs.has(handle)) {
          throw new Error('QPTX document limit exceeded');
        }
        newDocs.add(handle);
      }
    }
  }

  ensurePaths(paths: ReadonlyArray<string>): void {
    if (paths.length > MAX_BATCH_ITEMS) {
      throw new Error(`QPTX batch exceeds ${MAX_BATCH_ITEMS} items`);
    }
    const normPaths: string[] = [];
    for (const rawPath of paths) {
      const p = normalizeUtf8String(rawPath);
      if (utf8Encoder.encode(p).byteLength > MAX_STRING_BYTES) {
        throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
      }
      for (const seg of splitRoaringPath(p)) {
        if (utf8Encoder.encode(seg).byteLength > MAX_STRING_BYTES) {
          throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
        }
      }
      normPaths.push(p);
    }
    this.validatePathsBudget(normPaths);
    for (const p of normPaths) {
      this.ensureOnePath(p);
    }
  }

  bindBatch(bindings: ReadonlyArray<{ handle: string; path: string }>): number {
    if (bindings.length > MAX_BATCH_ITEMS) {
      throw new Error(`QPTX batch exceeds ${MAX_BATCH_ITEMS} items`);
    }
    const handles: string[] = [];
    const paths: string[] = [];
    for (let i = 0; i < bindings.length; i += 1) {
      const { handle: rawHandle, path: rawPath } = bindings[i]!;
      const handle = normalizeUtf8String(rawHandle);
      const path = normalizeUtf8String(rawPath);
      if (utf8Encoder.encode(handle).byteLength > MAX_STRING_BYTES) {
        throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
      }
      if (utf8Encoder.encode(path).byteLength > MAX_STRING_BYTES) {
        throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
      }
      for (const seg of splitRoaringPath(path)) {
        if (utf8Encoder.encode(seg).byteLength > MAX_STRING_BYTES) {
          throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
        }
      }
      handles.push(handle);
      paths.push(path);
    }
    this.validatePathsBudget(paths, handles);
    let added = 0;
    for (let i = 0; i < bindings.length; i += 1) {
      const handle = handles[i]!;
      const path = paths[i]!;
      if (!handle) continue;
      const target = this.ensureOnePath(path);
      if (target === null) continue;
      const docId = this.internDoc(handle);
      if (!this.nodes[target]!.direct.add(docId)) continue;
      this.docDirectNodes[docId]!.add(target);
      let curr = target;
      while (true) {
        this.nodes[curr]!.subtree.add(docId);
        if (curr === 0) break;
        curr = this.nodes[curr]!.parent;
      }
      added++;
    }
    return added;
  }

  getDocId(handle: string): number {
    return this.docToId.get(normalizeUtf8String(handle)) ?? -1;
  }

  unbindByDocId(docId: number, path: string): boolean {
    if (!Number.isInteger(docId) || docId < 0 || docId >= this.docs.length) return false;
    const target = this.navigate(path);
    if (target === null || target === 0) return false;
    if (!this.nodes[target]!.direct.remove(docId)) return false;
    this.docDirectNodes[docId]!.delete(target);

    let curr = target;
    while (true) {
      const node = this.nodes[curr]!;
      let stillPresent = node.direct.contains(docId);
      if (!stillPresent) {
        for (const childId of node.children.values()) {
          if (this.nodes[childId]!.subtree.contains(docId)) {
            stillPresent = true;
            break;
          }
        }
      }
      if (stillPresent) break;
      node.subtree.remove(docId);
      if (curr === 0) break;
      curr = node.parent;
    }
    return true;
  }

  countNode(path: string): number {
    const nid = this.navigate(path);
    if (nid === null) return 0;
    return this.nodes[nid]!.subtree.cardinality();
  }

  queryNode(path: string): number[] {
    const nid = this.navigate(path);
    if (nid === null) return [];
    return this.nodes[nid]!.subtree.toArray();
  }

  docTags(docId: number): string[] {
    if (!Number.isInteger(docId) || docId < 0 || docId >= this.docDirectNodes.length) return [];
    const set = this.docDirectNodes[docId]!;
    if (set.size === 0) return [];
    const out: string[] = [];
    for (const nid of set) out.push(this.nodes[nid]!.fullPath);
    out.sort(compareCodePoints);
    return out;
  }

  private evalFacetBitmap(query: RawFacetQuery): RoaringBitmap {
    const allOf = query.allOf ?? [];
    const anyOf = query.anyOf ?? [];
    const exclude = query.exclude ?? [];
    if (
      allOf.length > MAX_QUERY_TERMS ||
      anyOf.length > MAX_QUERY_TERMS ||
      exclude.length > MAX_QUERY_TERMS
    ) {
      throw new Error(`QPTX query exceeds ${MAX_QUERY_TERMS} terms`);
    }
    for (const p of allOf) this.validateQueryString(p);
    for (const p of anyOf) this.validateQueryString(p);
    for (const p of exclude) this.validateQueryString(p);

    if (allOf.length === 0 && anyOf.length === 0) {
      let base = this.nodes[0]!.subtree.clone();
      for (const p of exclude) {
        const nid = this.navigate(p);
        if (nid !== null) {
          base = RoaringBitmap.andNot(base, this.nodes[nid]!.subtree);
          if (base.isEmpty) return base;
        }
      }
      return base;
    }

    let base: RoaringBitmap | null = null;

    if (allOf.length > 0) {
      const candidates: Array<{ card: number; nid: number }> = [];
      for (const p of allOf) {
        const nid = this.navigate(p);
        if (nid === null) return new RoaringBitmap();
        const card = this.nodes[nid]!.subtree.cardinality();
        if (card === 0) return new RoaringBitmap();
        candidates.push({ card, nid });
      }
      candidates.sort((a, b) => a.card - b.card);
      let acc = this.nodes[candidates[0]!.nid]!.subtree.clone();
      for (let i = 1; i < candidates.length; i++) {
        acc = RoaringBitmap.and(acc, this.nodes[candidates[i]!.nid]!.subtree);
        if (acc.isEmpty) return acc;
      }
      base = acc;
    }

    if (anyOf.length > 0) {
      let union = new RoaringBitmap();
      for (const p of anyOf) {
        const nid = this.navigate(p);
        if (nid !== null) {
          union = union.isEmpty
            ? this.nodes[nid]!.subtree.clone()
            : RoaringBitmap.or(union, this.nodes[nid]!.subtree);
        }
      }
      if (union.isEmpty) return union;
      base = base === null ? union : RoaringBitmap.and(base, union);
    }

    let resolved = base ?? new RoaringBitmap();
    if (resolved.isEmpty) return resolved;

    for (const p of exclude) {
      const nid = this.navigate(p);
      if (nid !== null) {
        resolved = RoaringBitmap.andNot(resolved, this.nodes[nid]!.subtree);
        if (resolved.isEmpty) return resolved;
      }
    }
    return resolved;
  }

  private validateQueryString(s: string): void {
    if (utf8Encoder.encode(s).byteLength > MAX_STRING_BYTES) {
      throw new Error(`QPTX string exceeds ${MAX_STRING_BYTES} bytes`);
    }
  }

  queryFacet(query: RawFacetQuery): RawFacetResult {
    const bm = this.evalFacetBitmap(query);
    const allIds = bm.toArray();
    const total = allIds.length;
    const rawOffset = query.offset ?? 0;
    const normOffset =
      Number.isNaN(rawOffset) || rawOffset <= 0
        ? 0
        : rawOffset === Infinity
          ? NO_ID
          : Math.min(NO_ID, Math.floor(rawOffset));
    const start = Math.min(total, normOffset);
    const normLimit =
      query.limit === undefined || query.limit < 0 || query.limit === Infinity
        ? NO_ID
        : Number.isNaN(query.limit)
          ? 0
          : Math.min(NO_ID, Math.floor(query.limit));
    const end = normLimit === NO_ID ? total : Math.min(total, start + normLimit);
    return { total, docIds: allIds.slice(start, end) };
  }

  facetCounts(baseQuery: RawFacetQuery, candidates: ReadonlyArray<string>): number[] {
    if (candidates.length > MAX_QUERY_TERMS) {
      throw new Error(`QPTX query exceeds ${MAX_QUERY_TERMS} terms`);
    }
    for (const candidate of candidates) {
      this.validateQueryString(candidate);
    }
    const base = this.evalFacetBitmap(baseQuery);
    const out = candidates.map((candidate) => {
      if (base.isEmpty) return 0;
      const nid = this.navigate(candidate);
      return nid === null ? 0 : RoaringBitmap.andCardinality(base, this.nodes[nid]!.subtree);
    });
    return out;
  }

  exportSnapshot(): Uint8Array {
    const w = new BinWriter(256 + this.nodes.length * 32);
    w.writeBytes(QPTX_MAGIC);
    w.writeU8(QPTX_FORMAT_VERSION);
    w.writeU8(0);
    w.writeU16(0);
    w.writeU32(this.docs.length);
    w.writeU32(this.segs.length);
    w.writeU32(this.nodes.length);
    for (const d of this.docs) w.writeStrU32(d);
    for (const s of this.segs) w.writeStrU32(s);
    for (const n of this.nodes) {
      w.writeU32(n.parent);
      w.writeU32(n.segId);
      n.direct.encode(w);
      n.subtree.encode(w);
    }
    const bytes = w.finish();
    if (bytes.byteLength > MAX_SNAPSHOT_BYTES) throw new Error("QPTX snapshot exceeds size limit");
    return bytes;
  }

  static importSnapshot(bytes: Uint8Array): TsTaxonomyHandle {
    if (bytes.byteLength > MAX_SNAPSHOT_BYTES || bytes.byteLength < 20) {
      throw new Error("QPTX invalid snapshot size");
    }
    const r = new BinReader(bytes);
    const magic = r.readBytes(4);
    for (let i = 0; i < 4; i++) {
      if (magic[i] !== QPTX_MAGIC[i]) throw new Error("QPTX invalid magic header");
    }
    const version = r.readU8();
    if (version !== QPTX_FORMAT_VERSION) throw new Error(`QPTX unsupported version: ${version}`);
    r.readU8();
    r.readU16();

    const docCount = r.readU32();
    const segCount = r.readU32();
    const nodeCount = r.readU32();
    if (docCount > MAX_DOCS || segCount > MAX_SEGS || nodeCount === 0 || nodeCount > MAX_NODES) {
      throw new Error("QPTX header counts out of bounds");
    }
    if (docCount > Math.floor(r.remaining() / 4)) {
      throw new Error("QPTX doc count exceeds remaining bytes");
    }

    const docs: string[] = [];
    const docToId = new Map<string, number>();
    for (let i = 0; i < docCount; i++) {
      const s = r.readStrU32();
      if (docToId.has(s)) throw new Error("QPTX duplicate doc handle");
      docToId.set(s, i);
      docs.push(s);
    }

    if (segCount > Math.floor(r.remaining() / 4)) {
      throw new Error("QPTX segment count exceeds remaining bytes");
    }
    const segs: string[] = [];
    const segByteLens: number[] = [];
    const segToId = new Map<string, number>();
    for (let i = 0; i < segCount; i++) {
      const s = r.readStrU32();
      if (!s || trimTaxonomySegment(s) !== s || s.includes("/") || segToId.has(s)) {
        throw new Error("QPTX invalid or duplicate segment");
      }
      segToId.set(s, i);
      segs.push(s);
      segByteLens.push(utf8Encoder.encode(s).byteLength);
    }

    if (nodeCount > Math.floor(r.remaining() / 16)) {
      throw new Error("QPTX node count exceeds remaining bytes");
    }
    const nodes: TsTrieNode[] = [];
    const nodePathByteLens: number[] = [];
    const docDirectNodes: Array<Set<number>> = Array.from({ length: docCount }, () => new Set());

    for (let nid = 0; nid < nodeCount; nid++) {
      const parent = r.readU32();
      const segId = r.readU32();
      const direct = RoaringBitmap.decode(r);
      const subtree = RoaringBitmap.decode(r);

      let fullPath = "";
      let fullByteLen = 0;
      if (nid === 0) {
        if (parent !== NO_ID || segId !== NO_ID) throw new Error("QPTX invalid root node");
      } else {
        if (parent >= nid || segId >= segCount) throw new Error("QPTX invalid node reference");
        const parentNode = nodes[parent]!;
        if (parentNode.children.has(segId)) throw new Error("QPTX duplicate child segment");
        fullByteLen =
          parent === 0
            ? segByteLens[segId]!
            : nodePathByteLens[parent]! + 1 + segByteLens[segId]!;
        if (fullByteLen > MAX_STRING_BYTES) {
          throw new Error("QPTX full_path exceeds MAX_STRING_BYTES");
        }
        parentNode.children.set(segId, nid);
        fullPath = parent === 0 ? segs[segId]! : `${parentNode.fullPath}/${segs[segId]!}`;
      }
      nodePathByteLens.push(fullByteLen);

      if (nid === 0 && !direct.isEmpty) {
        throw new Error("QPTX root node must not have direct docs");
      }
      direct.forEach((did) => {
        if (did >= docCount || !subtree.contains(did)) {
          throw new Error("QPTX direct docId out of bounds or missing from subtree");
        }
        docDirectNodes[did]!.add(nid);
      });
      subtree.forEach((did) => {
        if (did >= docCount || (nid !== 0 && !nodes[parent]!.subtree.contains(did))) {
          throw new Error("QPTX subtree docId out of bounds or missing from parent subtree");
        }
      });

      nodes.push({
        parent,
        segId,
        fullPath,
        children: new Map(),
        direct,
        subtree,
      });
    }

    if (r.remaining() !== 0) throw new Error("QPTX trailing garbage bytes");

    for (let nid = nodeCount - 1; nid >= 0; nid--) {
      const node = nodes[nid]!;
      if (node.children.size === 0) {
        if (node.subtree.cardinality() !== node.direct.cardinality()) {
          throw new Error("QPTX leaf subtree contains phantom docs");
        }
        continue;
      }
      let expected = node.direct.clone();
      for (const cid of node.children.values()) {
        expected.orInPlace(nodes[cid]!.subtree);
      }
      if (expected.cardinality() !== node.subtree.cardinality()) {
        throw new Error("QPTX subtree contains phantom docs");
      }
    }

    const h = new TsTaxonomyHandle();
    h.docs = docs;
    h.docToId = docToId;
    h.segs = segs;
    h.segToId = segToId;
    h.nodes = nodes;
    h.docDirectNodes = docDirectNodes;
    return h;
  }
}

export const tsTaxonomyBitmapEngine: TaxonomyBitmapEngine = {
  backend: "ts",
  create: () => new TsTaxonomyHandle(),
  importSnapshot: (bytes) => TsTaxonomyHandle.importSnapshot(bytes),
};
