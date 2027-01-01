/**
 * Pure zero-dependency image export & metadata embedding for `@qipao/editor`'s WhiteboardBlock.
 * Supports PNG (iTXt + XMP), JPEG (EXIF APP1 + XMP APP1), WebP (RIFF VP8X + XMP), and AVIF.
 */

export type WhiteboardExportFormat = 'png' | 'webp' | 'jpg' | 'avif';
export type WhiteboardExportBackground = 'theme' | 'light' | 'dark' | 'transparent';

export interface ImageExportMetadata {
  format?: WhiteboardExportFormat;
  scale?: 1 | 2;
  background?: WhiteboardExportBackground;
  title?: string;
  caption?: string;
  alt?: string;
  extendedDesc?: string;
  copyright?: string;
  author?: string;
  filenamePrefix?: string;
  includeTime?: boolean;
  location?: string;
  city?: string;
  province?: string;
  country?: string;
  gps?: string;
}

const textEncoder = new TextEncoder();

function escapeXml(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i]! + value[i + 1]!;
        i += 1;
      }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffe || c === 0xffff) {
      continue;
    }
    if (c === 0x26) out += '&amp;';
    else if (c === 0x3c) out += '&lt;';
    else if (c === 0x3e) out += '&gt;';
    else if (c === 0x22) out += '&quot;';
    else if (c === 0x27) out += '&apos;';
    else out += value[i]!;
  }
  return out;
}

function parseGpsCoords(raw: string | undefined): { lat: number; lon: number } | null {
  if (!raw?.trim()) return null;
  const m = raw.trim().match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

function toXmpGps(deg: number, posRef: 'N' | 'E', negRef: 'S' | 'W'): string {
  const ref = deg >= 0 ? posRef : negRef;
  const abs = Math.abs(deg);
  const whole = Math.floor(abs);
  const mins = ((abs - whole) * 60).toFixed(4);
  return `${whole},${mins}${ref}`;
}

export function hasAnyExportMetadata(meta: ImageExportMetadata | undefined): boolean {
  if (!meta) return false;
  return Boolean(
    meta.title?.trim() ||
      meta.caption?.trim() ||
      meta.alt?.trim() ||
      meta.extendedDesc?.trim() ||
      meta.copyright?.trim() ||
      meta.author?.trim() ||
      meta.location?.trim() ||
      meta.city?.trim() ||
      meta.province?.trim() ||
      meta.country?.trim() ||
      meta.gps?.trim() ||
      meta.includeTime,
  );
}

/** Builds an Adobe XMP RDF packet readable by macOS Finder, Preview, Photos, Lightroom, and ExifTool. */
function buildXmpPacket(meta: ImageExportMetadata, createdIso?: string): string {
  const descAttrs: string[] = [
    'rdf:about=""',
    'xmlns:dc="http://purl.org/dc/elements/1.1/"',
    'xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    'xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"',
    'xmlns:Iptc4xmpCore="http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/"',
    'xmlns:exif="http://ns.adobe.com/exif/1.0/"',
    'xmp:CreatorTool="气泡文床 Whiteboard"',
  ];
  if (meta.city?.trim()) descAttrs.push(`photoshop:City="${escapeXml(meta.city.trim())}"`);
  if (meta.province?.trim()) descAttrs.push(`photoshop:State="${escapeXml(meta.province.trim())}"`);
  if (meta.country?.trim()) descAttrs.push(`photoshop:Country="${escapeXml(meta.country.trim())}"`);
  if (meta.location?.trim()) descAttrs.push(`Iptc4xmpCore:Location="${escapeXml(meta.location.trim())}"`);
  if (meta.includeTime && createdIso) {
    descAttrs.push(`xmp:CreateDate="${escapeXml(createdIso)}"`);
    descAttrs.push(`photoshop:DateCreated="${escapeXml(createdIso)}"`);
  }
  const gps = parseGpsCoords(meta.gps);
  if (gps) {
    descAttrs.push(`exif:GPSLatitude="${toXmpGps(gps.lat, 'N', 'S')}"`);
    descAttrs.push(`exif:GPSLongitude="${toXmpGps(gps.lon, 'E', 'W')}"`);
  }

  const children: string[] = [];
  if (meta.title?.trim()) {
    children.push(
      `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(meta.title.trim())}</rdf:li></rdf:Alt></dc:title>`,
    );
  }
  if (meta.caption?.trim()) {
    children.push(
      `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(meta.caption.trim())}</rdf:li></rdf:Alt></dc:description>`,
    );
  }
  if (meta.copyright?.trim()) {
    children.push(
      `<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(meta.copyright.trim())}</rdf:li></rdf:Alt></dc:rights>`,
    );
  }
  if (meta.author?.trim()) {
    children.push(
      `<dc:creator><rdf:Seq><rdf:li>${escapeXml(meta.author.trim())}</rdf:li></rdf:Seq></dc:creator>`,
    );
  }
  if (meta.alt?.trim()) {
    children.push(
      `<Iptc4xmpCore:AltTextAccessibility><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(meta.alt.trim())}</rdf:li></rdf:Alt></Iptc4xmpCore:AltTextAccessibility>`,
    );
  }
  if (meta.extendedDesc?.trim()) {
    children.push(
      `<Iptc4xmpCore:ExtDescrAccessibility><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(meta.extendedDesc.trim())}</rdf:li></rdf:Alt></Iptc4xmpCore:ExtDescrAccessibility>`,
    );
  }

  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    `<rdf:Description ${descAttrs.join(' ')}>`,
    ...children,
    '</rdf:Description>',
    '</rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('');
}

// ---------------------------------------------------------------------------
// PNG iTXt + XMP injector
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(typeBytes: Uint8Array, data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < typeBytes.length; i += 1) {
    c = CRC_TABLE[(c ^ typeBytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  for (let i = 0; i < data.length; i += 1) {
    c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32BE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function readU32BE(buf: Uint8Array, off: number): number {
  return ((buf[off]! << 24) | (buf[off + 1]! << 16) | (buf[off + 2]! << 8) | buf[off + 3]!) >>> 0;
}

function writeU32LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
  buf[off + 2] = (val >>> 16) & 0xff;
  buf[off + 3] = (val >>> 24) & 0xff;
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (
    buf[off]! |
    (buf[off + 1]! << 8) |
    (buf[off + 2]! << 16) |
    (buf[off + 3]! << 24)
  ) >>> 0;
}

function concatBytes(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function makePngITXtChunk(keyword: string, text: string): Uint8Array {
  const typeBytes = textEncoder.encode('iTXt');
  const kwBytes = textEncoder.encode(keyword);
  const valBytes = textEncoder.encode(text);
  // keyword \0 compressionFlag(0) compressionMethod(0) languageTag("") \0 translatedKeyword("") \0 text
  const payload = new Uint8Array(kwBytes.length + 5 + valBytes.length);
  payload.set(kwBytes, 0);
  // payload[kwBytes.length..kwBytes.length+4] are already 0
  payload.set(valBytes, kwBytes.length + 5);
  const chunk = new Uint8Array(12 + payload.length);
  writeU32BE(chunk, 0, payload.length);
  chunk.set(typeBytes, 4);
  chunk.set(payload, 8);
  writeU32BE(chunk, 8 + payload.length, crc32(typeBytes, payload));
  return chunk;
}

export function injectPngMetadata(
  pngBytes: Uint8Array,
  meta: ImageExportMetadata,
  createdIso: string,
): Uint8Array {
  // Check PNG signature and mandatory 13-byte IHDR chunk header
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (pngBytes.length < 33 || sig.some((b, i) => pngBytes[i] !== b)) return pngBytes;
  const ihdrLen = readU32BE(pngBytes, 8);
  if (ihdrLen !== 13 || asciiTag(pngBytes, 12) !== 'IHDR') return pngBytes;
  const splitAt = 8 + 12 + ihdrLen;
  if (splitAt > pngBytes.length) return pngBytes;

  const chunks: Uint8Array[] = [];
  if (meta.title?.trim()) chunks.push(makePngITXtChunk('Title', meta.title.trim()));
  if (meta.caption?.trim()) chunks.push(makePngITXtChunk('Description', meta.caption.trim()));
  if (meta.author?.trim()) chunks.push(makePngITXtChunk('Author', meta.author.trim()));
  if (meta.copyright?.trim()) chunks.push(makePngITXtChunk('Copyright', meta.copyright.trim()));
  if (meta.includeTime) chunks.push(makePngITXtChunk('Creation Time', createdIso));
  chunks.push(makePngITXtChunk('Software', '气泡文床 Whiteboard'));
  chunks.push(makePngITXtChunk('XML:com.adobe.xmp', buildXmpPacket(meta, createdIso)));

  return concatBytes([pngBytes.subarray(0, splitAt), ...chunks, pngBytes.subarray(splitAt)]);
}

// ---------------------------------------------------------------------------
// JPEG EXIF APP1 + XMP APP1 injector
// ---------------------------------------------------------------------------

function formatExifDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function makeJpegExifApp1(meta: ImageExportMetadata, createdDate: Date): Uint8Array | null {
  const entries: Array<{ tag: number; bytes: Uint8Array }> = [];
  const pushAscii = (tag: number, value: string | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    // Standard EXIF ASCII tags are 7-bit clean; non-ASCII text still lives losslessly in XMP APP1.
    const ascii = trimmed.replace(/[^\x20-\x7E]/g, '').trim();
    if (!ascii) return;
    entries.push({ tag, bytes: textEncoder.encode(`${ascii}\0`) });
  };
  pushAscii(0x010e, meta.caption || meta.title); // ImageDescription
  pushAscii(0x0131, 'Qipao Editor Whiteboard'); // Software
  pushAscii(0x013b, meta.author); // Artist
  pushAscii(0x8298, meta.copyright); // Copyright
  if (meta.includeTime) pushAscii(0x0132, formatExifDate(createdDate)); // DateTime
  if (entries.length === 0) return null;
  entries.sort((a, b) => a.tag - b.tag);

  // Build minimal little-endian TIFF header + IFD0
  const ifdOffset = 8;
  const dirSize = 2 + entries.length * 12 + 4;
  let dataCursor = ifdOffset + dirSize;
  const extraParts: Uint8Array[] = [];
  const tiffHead = new Uint8Array(ifdOffset + dirSize);
  tiffHead[0] = 0x49; // 'I'
  tiffHead[1] = 0x49; // 'I'
  tiffHead[2] = 0x2a;
  tiffHead[3] = 0x00;
  writeU32LE(tiffHead, 4, ifdOffset);
  tiffHead[ifdOffset] = entries.length & 0xff;
  tiffHead[ifdOffset + 1] = (entries.length >>> 8) & 0xff;

  entries.forEach((entry, idx) => {
    const base = ifdOffset + 2 + idx * 12;
    tiffHead[base] = entry.tag & 0xff;
    tiffHead[base + 1] = (entry.tag >>> 8) & 0xff;
    tiffHead[base + 2] = 2; // ASCII
    tiffHead[base + 3] = 0;
    writeU32LE(tiffHead, base + 4, entry.bytes.length);
    if (entry.bytes.length <= 4) {
      tiffHead.set(entry.bytes, base + 8);
    } else {
      writeU32LE(tiffHead, base + 8, dataCursor);
      extraParts.push(entry.bytes);
      dataCursor += entry.bytes.length;
    }
  });
  // Next IFD offset stays 0

  const header = textEncoder.encode('Exif\0\0');
  const body = concatBytes([header, tiffHead, ...extraParts]);
  const segLen = body.length + 2;
  if (segLen > 0xffff) return null;
  const seg = new Uint8Array(2 + segLen);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg[2] = (segLen >>> 8) & 0xff;
  seg[3] = segLen & 0xff;
  seg.set(body, 4);
  return seg;
}

function makeJpegXmpApp1(xmpXml: string): Uint8Array | null {
  const ns = textEncoder.encode('http://ns.adobe.com/xap/1.0/\0');
  const xmlBytes = textEncoder.encode(xmpXml);
  const segLen = 2 + ns.length + xmlBytes.length;
  if (segLen > 0xffff) return null;
  const seg = new Uint8Array(2 + segLen);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg[2] = (segLen >>> 8) & 0xff;
  seg[3] = segLen & 0xff;
  seg.set(ns, 4);
  seg.set(xmlBytes, 4 + ns.length);
  return seg;
}

function injectJpegMetadataDetailed(
  jpegBytes: Uint8Array,
  meta: ImageExportMetadata,
  createdDate: Date,
): { bytes: Uint8Array; xmpEmbedded: boolean } {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return { bytes: jpegBytes, xmpEmbedded: false };
  }
  const segments: Uint8Array[] = [];
  const exifSeg = makeJpegExifApp1(meta, createdDate);
  if (exifSeg) segments.push(exifSeg);
  const xmpSeg = makeJpegXmpApp1(buildXmpPacket(meta, createdDate.toISOString()));
  if (xmpSeg) segments.push(xmpSeg);
  if (segments.length === 0) return { bytes: jpegBytes, xmpEmbedded: false };
  return {
    bytes: concatBytes([jpegBytes.subarray(0, 2), ...segments, jpegBytes.subarray(2)]),
    xmpEmbedded: Boolean(xmpSeg),
  };
}

export function injectJpegMetadata(
  jpegBytes: Uint8Array,
  meta: ImageExportMetadata,
  createdDate: Date,
): Uint8Array {
  return injectJpegMetadataDetailed(jpegBytes, meta, createdDate).bytes;
}

// ---------------------------------------------------------------------------
// WebP RIFF VP8X + XMP injector
// ---------------------------------------------------------------------------

function asciiTag(bytes: Uint8Array, off: number): string {
  return String.fromCharCode(bytes[off]!, bytes[off + 1]!, bytes[off + 2]!, bytes[off + 3]!);
}

export function injectWebpMetadata(
  webpBytes: Uint8Array,
  meta: ImageExportMetadata,
  createdIso: string,
  width: number,
  height: number,
): Uint8Array {
  if (
    webpBytes.length < 20 ||
    asciiTag(webpBytes, 0) !== 'RIFF' ||
    asciiTag(webpBytes, 8) !== 'WEBP'
  ) {
    return webpBytes;
  }
  const riffSize = readU32LE(webpBytes, 4);
  if (riffSize < 12 || 8 + riffSize > webpBytes.length) return webpBytes;
  const riffEnd = 8 + riffSize;

  const chunks: Array<{ tag: string; payloadLen: number; bytes: Uint8Array }> = [];
  let pos = 12;
  while (pos < riffEnd) {
    if (pos + 8 > riffEnd) return webpBytes;
    const tag = asciiTag(webpBytes, pos);
    const chunkLen = readU32LE(webpBytes, pos + 4);
    const dataEnd = pos + 8 + chunkLen;
    if (dataEnd > riffEnd) return webpBytes;
    const padded = chunkLen + (chunkLen % 2);
    const evenChunk = new Uint8Array(8 + padded);
    evenChunk.set(webpBytes.subarray(pos, dataEnd), 0);
    chunks.push({ tag, payloadLen: chunkLen, bytes: evenChunk });
    pos = dataEnd + (chunkLen % 2 === 1 && dataEnd < riffEnd ? 1 : 0);
  }
  if (chunks.length === 0) return webpBytes;

  const xmpPayload = textEncoder.encode(buildXmpPacket(meta, createdIso));
  const paddedLen = xmpPayload.length + (xmpPayload.length % 2);
  const xmpChunk = new Uint8Array(8 + paddedLen);
  xmpChunk.set(textEncoder.encode('XMP '), 0);
  writeU32LE(xmpChunk, 4, xmpPayload.length);
  xmpChunk.set(xmpPayload, 8);

  const first = chunks[0]!;
  let body: Uint8Array;
  if (first.tag === 'VP8X') {
    if (first.payloadLen !== 10) return webpBytes;
    const vp8x = first.bytes.slice();
    vp8x[8] = vp8x[8]! | 0x04; // Set XMP metadata flag bit
    const rest = chunks.slice(1).filter((c) => c.tag !== 'XMP ').map((c) => c.bytes);
    body = concatBytes([vp8x, ...rest, xmpChunk]);
  } else if (first.tag === 'VP8 ' || first.tag === 'VP8L') {
    // Wrap simple VP8 / VP8L payload with minimal VP8X header enabling XMP bit
    const vp8x = new Uint8Array(18);
    vp8x.set(textEncoder.encode('VP8X'), 0);
    writeU32LE(vp8x, 4, 10);
    vp8x[8] = 0x04 | (first.tag === 'VP8L' ? 0x10 : 0x00); // XMP + alpha hint for lossless WebP
    const cw = Math.max(0, Math.min(0xffffff, Math.round(width) - 1));
    const ch = Math.max(0, Math.min(0xffffff, Math.round(height) - 1));
    vp8x[12] = cw & 0xff;
    vp8x[13] = (cw >>> 8) & 0xff;
    vp8x[14] = (cw >>> 16) & 0xff;
    vp8x[15] = ch & 0xff;
    vp8x[16] = (ch >>> 8) & 0xff;
    vp8x[17] = (ch >>> 16) & 0xff;
    const rest = chunks.filter((c) => c.tag !== 'XMP ').map((c) => c.bytes);
    body = concatBytes([vp8x, ...rest, xmpChunk]);
  } else {
    return webpBytes;
  }

  const out = new Uint8Array(12 + body.length);
  out.set(textEncoder.encode('RIFF'), 0);
  writeU32LE(out, 4, 4 + body.length);
  out.set(textEncoder.encode('WEBP'), 8);
  out.set(body, 12);
  return out;
}

function stripUnsafeFilenameChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    const ch = raw[i]!;
    if (code <= 0x1f || '\\/:*?"<>|'.includes(ch)) {
      if (!out.endsWith('-')) out += '-';
    } else {
      out += ch;
    }
  }
  return out;
}

export function buildExportFilename(
  format: WhiteboardExportFormat,
  meta: ImageExportMetadata | undefined,
  now = new Date(),
): string {
  const baseRaw = stripUnsafeFilenameChars(
    meta?.filenamePrefix?.trim() || meta?.title?.trim() || 'whiteboard',
  )
    .replace(/\s+/g, '-')
    .slice(0, 64)
    .replace(/^-+|-+$/g, '');
  const base = baseRaw || 'whiteboard';
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${base}-${stamp}.${format}`;
}

function mimeForExportFormat(format: WhiteboardExportFormat): string {
  switch (format) {
    case 'jpg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    default:
      return 'image/png';
  }
}

export async function finalizeWhiteboardExportBlob(
  canvas: HTMLCanvasElement,
  format: WhiteboardExportFormat,
  meta: ImageExportMetadata | undefined,
  logicalW: number,
  logicalH: number,
): Promise<{ blob: Blob; filename: string; metadataEmbedded: boolean }> {
  const mime = mimeForExportFormat(format);
  const quality = format === 'png' ? undefined : format === 'avif' ? 0.82 : 0.92;
  const rawBlob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, quality);
  });
  if (!rawBlob) {
    throw new Error(`导出 ${format.toUpperCase()} 失败`);
  }
  if (format === 'avif' && rawBlob.type !== 'image/avif') {
    throw new Error('当前浏览器暂不支持 AVIF 编码，请改选 WebP / PNG / JPG');
  }
  if (format === 'webp' && rawBlob.type !== 'image/webp') {
    throw new Error('当前浏览器暂不支持 WebP 编码，请改选 PNG / JPG');
  }

  const now = new Date();
  const filename = buildExportFilename(format, meta, now);
  if (!meta || !hasAnyExportMetadata(meta)) {
    return { blob: rawBlob, filename, metadataEmbedded: false };
  }

  const bytes = new Uint8Array(await rawBlob.arrayBuffer());
  if (format === 'png') {
    const out = injectPngMetadata(bytes, meta, now.toISOString());
    return {
      blob: new Blob([out.buffer as ArrayBuffer], { type: 'image/png' }),
      filename,
      metadataEmbedded: out !== bytes,
    };
  }
  if (format === 'jpg') {
    const res = injectJpegMetadataDetailed(bytes, meta, now);
    return {
      blob: new Blob([res.bytes.buffer as ArrayBuffer], { type: 'image/jpeg' }),
      filename,
      metadataEmbedded: res.xmpEmbedded && res.bytes !== bytes,
    };
  }
  if (format === 'webp') {
    const out = injectWebpMetadata(bytes, meta, now.toISOString(), logicalW, logicalH);
    return {
      blob: new Blob([out.buffer as ArrayBuffer], { type: 'image/webp' }),
      filename,
      metadataEmbedded: out !== bytes,
    };
  }
  // AVIF keeps intact valid ISOBMFF output without risking corrupted iloc offsets
  return { blob: rawBlob, filename, metadataEmbedded: false };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
