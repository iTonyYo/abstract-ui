/**
 * UTF-16 code-unit <-> Unicode scalar value (code point) offset converters.
 * Bridges JS DOM/selection offsets (UTF-16) and the GPCR CRDT engine (code points).
 * Zero dependencies, browser-safe.
 */

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Count Unicode code points in `text`. */
export function codePointLength(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      isHighSurrogate(code) &&
      i + 1 < text.length &&
      isLowSurrogate(text.charCodeAt(i + 1))
    ) {
      i += 1;
    }
    count += 1;
  }
  return count;
}

/** Convert a UTF-16 index into a Unicode code-point index (clamped safely). */
export function utf16OffsetToCp(text: string, utf16Offset: number): number {
  const limit = Math.max(0, Math.min(utf16Offset, text.length));
  let cp = 0;
  let i = 0;
  while (i < limit) {
    const code = text.charCodeAt(i);
    if (
      isHighSurrogate(code) &&
      i + 1 < text.length &&
      isLowSurrogate(text.charCodeAt(i + 1))
    ) {
      // If utf16Offset landed mid-surrogate, snap to the start of the pair.
      if (i + 1 >= limit) break;
      i += 2;
    } else {
      i += 1;
    }
    cp += 1;
  }
  return cp;
}

/** Convert a Unicode code-point index into a UTF-16 index (clamped safely). */
export function cpOffsetToUtf16(text: string, cpOffset: number): number {
  if (cpOffset <= 0) return 0;
  let cp = 0;
  let i = 0;
  while (i < text.length && cp < cpOffset) {
    const code = text.charCodeAt(i);
    if (
      isHighSurrogate(code) &&
      i + 1 < text.length &&
      isLowSurrogate(text.charCodeAt(i + 1))
    ) {
      i += 2;
    } else {
      i += 1;
    }
    cp += 1;
  }
  return i;
}

/** Build a minimal code-point splice edit from a UTF-16 replacement range. */
export function utf16SpliceToCpEdit(
  prev: string,
  utf16Start: number,
  utf16End: number,
  insertedText: string,
): { index: number; deleteCount: number; text: string } {
  const s = Math.max(0, Math.min(Math.min(utf16Start, utf16End), prev.length));
  const e = Math.max(s, Math.min(Math.max(utf16Start, utf16End), prev.length));
  const cpStart = utf16OffsetToCp(prev, s);
  const cpEnd = utf16OffsetToCp(prev, e);
  return { index: cpStart, deleteCount: cpEnd - cpStart, text: insertedText };
}
