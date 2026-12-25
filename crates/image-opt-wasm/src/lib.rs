//! Zero-dependency bit-exact lossless image pre-optimizer compiled to `wasm32-unknown-unknown`.
//!
//! Strips redundant metadata/bloat segments in the browser BEFORE uploading a lossless copy,
//! while strictly preserving:
//! - Pixel data (zero requantization, zero resampling)
//! - ICC wide-gamut profiles (`iCCP` in PNG, `APP2 ICC_PROFILE\0` in JPEG, `ICCP` in WebP)
//! - Alpha transparency (`tRNS` in PNG, `ALPH`/`VP8L` in WebP)
//! - Non-default EXIF orientation (`orientation != 1`)
//! - Animations (APNG `acTL`/`fcTL`/`fdAT`, animated WebP `ANIM`/`ANMF`)
//!
//! ABI v1:
//! - exports: `memory`, `abi_version()`, `alloc(len)`, `dealloc(ptr, len)`,
//!   `out_ptr()`, `out_len()`, `optimize_lossless(ptr, len)`
//! - `optimize_lossless` returns:
//!   - `0`: already optimal (keep original input untouched)
//!   - `1`: optimized bytes written to `[out_ptr, out_ptr + out_len)` (strictly smaller than input)
//!   - `2`: unsupported/invalid input or size limit exceeded

#![allow(static_mut_refs)]

use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};

const ABI_VERSION: i32 = 1;
const MAX_INPUT_BYTES: usize = 32 * 1024 * 1024;

static mut OUT_BUF: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn abi_version() -> i32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_INPUT_BYTES {
        return std::ptr::null_mut();
    }
    let layout = match Layout::from_size_align(len, 1) {
        Ok(l) => l,
        Err(_) => return std::ptr::null_mut(),
    };
    unsafe { raw_alloc(layout) }
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, 1) {
        unsafe { raw_dealloc(ptr, layout) };
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    unsafe { OUT_BUF.as_ptr() }
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    unsafe { OUT_BUF.len() }
}

fn read_u16_be(b: &[u8], i: usize) -> u16 {
    u16::from_be_bytes([b[i], b[i + 1]])
}

fn read_u16_le(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}

fn read_u32_be(b: &[u8], i: usize) -> u32 {
    u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

fn read_u32_le(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

/// Returns EXIF Orientation tag (0x0112) from a TIFF header buffer, or 1 if absent/invalid.
fn parse_tiff_orientation(tiff: &[u8]) -> u16 {
    if tiff.len() < 8 {
        return 1;
    }
    let little = tiff[0] == b'I' && tiff[1] == b'I';
    let big = tiff[0] == b'M' && tiff[1] == b'M';
    if !little && !big {
        return 1;
    }
    let r16 = |off: usize| if little { read_u16_le(tiff, off) } else { read_u16_be(tiff, off) };
    let r32 = |off: usize| if little { read_u32_le(tiff, off) } else { read_u32_be(tiff, off) };
    if r16(2) != 0x002a {
        return 1;
    }
    let ifd = r32(4) as usize;
    if ifd.saturating_add(2) > tiff.len() {
        return 1;
    }
    let count = r16(ifd) as usize;
    for i in 0..count {
        let entry = ifd.saturating_add(2 + i * 12);
        if entry.saturating_add(12) > tiff.len() {
            break;
        }
        if r16(entry) == 0x0112 {
            let orient = r16(entry + 8);
            return if (1..=8).contains(&orient) { orient } else { 1 };
        }
    }
    1
}

fn exif_payload_has_non_default_orientation(payload: &[u8]) -> bool {
    let tiff = if payload.len() >= 6 && &payload[..6] == b"Exif\0\0" {
        &payload[6..]
    } else {
        payload
    };
    parse_tiff_orientation(tiff) != 1
}

fn optimize_png(input: &[u8]) -> Option<Vec<u8>> {
    const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if input.len() < 33 || input[..8] != PNG_SIG {
        return None;
    }
    let mut out = Vec::with_capacity(input.len());
    out.extend_from_slice(&PNG_SIG);

    let mut pos = 8usize;
    let mut saw_iend = false;
    while pos.saturating_add(12) <= input.len() {
        let len = read_u32_be(input, pos) as usize;
        let chunk_type = &input[pos + 4..pos + 8];
        let total = 12usize.checked_add(len)?;
        let end = pos.checked_add(total)?;
        if end > input.len() {
            return None;
        }
        let data = &input[pos + 8..pos + 8 + len];
        let keep = match chunk_type {
            // Critical + transparency + colorimetry + APNG animation chunks
            b"IHDR" | b"PLTE" | b"IDAT" | b"IEND" | b"tRNS" | b"iCCP" | b"sRGB" | b"gAMA"
            | b"cHRM" | b"sBIT" | b"pHYs" | b"cICP" | b"acTL" | b"fcTL" | b"fdAT" => true,
            // Preserve EXIF only if orientation is non-default
            b"eXIf" => exif_payload_has_non_default_orientation(data),
            // Strip pure metadata bloat chunks
            b"tEXt" | b"zTXt" | b"iTXt" | b"tIME" | b"bKGD" | b"hIST" | b"sPLT" | b"oFFs"
            | b"sCAL" | b"pCAL" | b"vpAg" => false,
            // Preserve unknown safe-to-keep chunks rather than risking visual changes
            _ => true,
        };
        if keep {
            out.extend_from_slice(&input[pos..end]);
        }
        pos = end;
        if chunk_type == b"IEND" {
            saw_iend = true;
            break;
        }
    }
    if !saw_iend || out.len() >= input.len() {
        return None;
    }
    Some(out)
}

fn optimize_jpeg(input: &[u8]) -> Option<Vec<u8>> {
    if input.len() < 4 || input[0] != 0xff || input[1] != 0xd8 {
        return None;
    }
    let mut out = Vec::with_capacity(input.len());
    out.extend_from_slice(&input[..2]);
    let mut pos = 2usize;

    while pos + 1 < input.len() {
        if input[pos] != 0xff {
            return None;
        }
        let marker_start = pos;
        while pos + 1 < input.len() && input[pos + 1] == 0xff {
            pos += 1;
        }
        if pos + 1 >= input.len() {
            return None;
        }
        let marker = input[pos + 1];
        if marker == 0xd9 {
            out.extend_from_slice(&input[marker_start..]);
            break;
        }
        if marker == 0xda {
            // Start Of Scan: copy entropy-coded bitstream untouched (zero requantization).
            out.extend_from_slice(&input[marker_start..]);
            break;
        }
        if marker == 0x00 || marker == 0x01 || (0xd0..=0xd7).contains(&marker) || marker == 0xd8 {
            out.extend_from_slice(&input[marker_start..pos + 2]);
            pos += 2;
            continue;
        }
        if pos + 3 >= input.len() {
            return None;
        }
        let seg_len = read_u16_be(input, pos + 2) as usize;
        if seg_len < 2 {
            return None;
        }
        let seg_end = pos.checked_add(2)?.checked_add(seg_len)?;
        if seg_end > input.len() {
            return None;
        }
        let payload = &input[pos + 4..seg_end];
        let keep = match marker {
            // Always preserve JFIF, Adobe (CMYK/YCCK safety), ICC profile, tables, frame headers
            0xe0 | 0xe2 | 0xee => {
                if marker == 0xe2 {
                    payload.len() >= 12 && &payload[..12] == b"ICC_PROFILE\0"
                } else {
                    true
                }
            }
            // Preserve APP1 Exif ONLY if orientation != 1; strip XMP & default-oriented EXIF bloat
            0xe1 => {
                payload.len() >= 6
                    && &payload[..6] == b"Exif\0\0"
                    && exif_payload_has_non_default_orientation(payload)
            }
            // Strip comments and Photoshop/IPTC/Ducky/misc APPn metadata segments
            0xfe | 0xe3..=0xed | 0xef => false,
            _ => true,
        };
        if keep {
            out.extend_from_slice(&input[marker_start..seg_end]);
        }
        pos = seg_end;
    }

    if out.len() >= input.len() {
        return None;
    }
    Some(out)
}

fn optimize_webp(input: &[u8]) -> Option<Vec<u8>> {
    if input.len() < 20 || &input[..4] != b"RIFF" || &input[8..12] != b"WEBP" {
        return None;
    }
    let riff_size = read_u32_le(input, 4) as usize;
    let total_end = riff_size.checked_add(8)?;
    if total_end > input.len() {
        return None;
    }

    let mut chunks: Vec<([u8; 4], &[u8], usize)> = Vec::new();
    let mut pos = 12usize;
    let mut has_anim = false;
    let mut kept_exif = false;
    let mut kept_xmp = false;
    let mut stripped_any = false;

    while pos.saturating_add(8) <= total_end {
        let mut fourcc = [0u8; 4];
        fourcc.copy_from_slice(&input[pos..pos + 4]);
        let size = read_u32_le(input, pos + 4) as usize;
        let pad = size & 1;
        let end = pos.checked_add(8)?.checked_add(size)?.checked_add(pad)?;
        if end > total_end {
            return None;
        }
        let payload = &input[pos + 8..pos + 8 + size];
        if &fourcc == b"ANIM" || &fourcc == b"ANMF" {
            has_anim = true;
        }
        let keep = match &fourcc {
            b"XMP " => {
                stripped_any = true;
                false
            }
            b"EXIF" => {
                if exif_payload_has_non_default_orientation(payload) {
                    kept_exif = true;
                    true
                } else {
                    stripped_any = true;
                    false
                }
            }
            _ => true,
        };
        if keep {
            if &fourcc == b"XMP " {
                kept_xmp = true;
            }
            chunks.push((fourcc, &input[pos..end], size));
        }
        pos = end;
    }

    if has_anim || !stripped_any {
        return None;
    }

    let mut out = Vec::with_capacity(total_end);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&[0u8; 4]);
    out.extend_from_slice(b"WEBP");
    for (fourcc, raw_chunk, _) in chunks {
        let start = out.len();
        out.extend_from_slice(raw_chunk);
        // Update VP8X header flags if EXIF/XMP chunks were removed.
        if &fourcc == b"VP8X" && raw_chunk.len() >= 18 {
            if !kept_exif {
                out[start + 8] &= !0x08;
            }
            if !kept_xmp {
                out[start + 8] &= !0x04;
            }
        }
    }
    let next_riff = (out.len().saturating_sub(8)) as u32;
    out[4..8].copy_from_slice(&next_riff.to_le_bytes());

    if out.len() >= input.len() {
        return None;
    }
    Some(out)
}

#[no_mangle]
pub extern "C" fn optimize_lossless(ptr: *const u8, len: usize) -> i32 {
    if ptr.is_null() || len == 0 || len > MAX_INPUT_BYTES {
        return 2;
    }
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let opt = if input.len() >= 8 && input[..8] == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] {
        optimize_png(input)
    } else if input.len() >= 3 && input[0] == 0xff && input[1] == 0xd8 && input[2] == 0xff {
        optimize_jpeg(input)
    } else if input.len() >= 12 && &input[..4] == b"RIFF" && &input[8..12] == b"WEBP" {
        optimize_webp(input)
    } else {
        return 2;
    };

    match opt {
        Some(bytes) if bytes.len() < input.len() => {
            unsafe {
                OUT_BUF = bytes;
            }
            1
        }
        _ => {
            unsafe {
                OUT_BUF.clear();
            }
            0
        }
    }
}
