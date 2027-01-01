//! Zero-dependency pure-compute Mermaid core compiled to `wasm32-unknown-unknown`.
//!
//! Operates purely on `&[u8]` byte slices with zero `core::fmt`, zero Unicode tables, and
//! 64-bit FNV-1a term deduplication so the release artifact stays compact (< 35 KB raw).
//! Bit-for-bit aligned with `packages/element-sdk/src/mermaid-core.ts`.
//!
//! ABI v1:
//! - exports: `memory`, `abi_version()`, `alloc(len)`, `dealloc(ptr, len)`,
//!   `out_ptr()`, `out_len()`, `last_error_code()`,
//!   `op_tokenize(ptr, len)`, `op_prevalidate(ptr, len)`,
//!   `op_fingerprint(ptr, len)`, `op_extract_search_terms(ptr, len)`

use std::alloc::{alloc as rust_alloc, dealloc as rust_dealloc, Layout};
use std::cell::UnsafeCell;
use std::slice;

const ABI_VERSION: i32 = 1;
const MAX_INPUT_BYTES: usize = 4 * 1024 * 1024;
const MAX_TOKENS: usize = 200_000;
const MAX_DIAGNOSTICS: usize = 64;
const ERR_OK: i32 = 0;
const ERR_BAD_INPUT: i32 = 1;
const ERR_LIMIT: i32 = 2;

const TOK_PLAIN: u32 = 0;
const TOK_KEYWORD: u32 = 1;
const TOK_STRING: u32 = 2;
const TOK_COMMENT: u32 = 3;
const TOK_NUMBER: u32 = 4;
const TOK_TYPE: u32 = 5;
const TOK_OPERATOR: u32 = 6;
const TOK_DIRECTIVE: u32 = 7;

const FNV_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0100_0000_01b3;
const HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";

const MERMAID_KEYWORDS: &[&[u8]] = &[
    b"flowchart", b"graph", b"sequenceDiagram", b"classDiagram", b"stateDiagram",
    b"stateDiagram-v2", b"erDiagram", b"journey", b"gantt", b"pie", b"gitGraph",
    b"mindmap", b"timeline", b"quadrantChart", b"requirementDiagram", b"xychart-beta",
    b"block-beta", b"subgraph", b"end", b"direction", b"participant", b"actor", b"as",
    b"Note", b"note", b"over", b"left", b"right", b"of", b"activate", b"deactivate",
    b"loop", b"alt", b"else", b"opt", b"par", b"and", b"critical", b"option", b"break",
    b"rect", b"autonumber", b"classDef", b"class", b"style", b"linkStyle", b"click",
    b"title", b"section", b"accTitle", b"accDescr", b"state", b"TB", b"TD", b"BT", b"RL", b"LR",
];

const EXTRA_STOPWORDS: &[&[u8]] = &[
    b"fill", b"stroke", b"color", b"rx", b"ry", b"width", b"height", b"rgb", b"rgba",
    b"hsl", b"font", b"solid", b"dashed", b"dotted", b"transparent", b"none", b"true", b"false",
];

struct SingleThreadCell<T>(UnsafeCell<T>);
unsafe impl<T> Sync for SingleThreadCell<T> {}

struct RuntimeState {
    last_err: i32,
    out_buf: Vec<u8>,
}

static STATE: SingleThreadCell<Option<RuntimeState>> = SingleThreadCell(UnsafeCell::new(None));

#[inline]
fn state_mut() -> &'static mut RuntimeState {
    unsafe {
        let slot = &mut *STATE.0.get();
        if slot.is_none() {
            *slot = Some(RuntimeState {
                last_err: ERR_OK,
                out_buf: Vec::new(),
            });
        }
        slot.as_mut().unwrap()
    }
}

#[inline]
fn set_err(code: i32) {
    state_mut().last_err = code;
}

#[inline]
fn set_out(bytes: Vec<u8>) {
    let st = state_mut();
    st.out_buf = bytes;
    if st.out_buf.capacity() > 65_536 && st.out_buf.len() <= 65_536 {
        st.out_buf.shrink_to(65_536);
    }
}

#[no_mangle]
pub extern "C" fn abi_version() -> i32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn last_error_code() -> i32 {
    state_mut().last_err
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_INPUT_BYTES {
        set_err(ERR_LIMIT);
        return std::ptr::null_mut();
    }
    let layout = match Layout::from_size_align(len, 1) {
        Ok(l) => l,
        Err(_) => {
            set_err(ERR_BAD_INPUT);
            return std::ptr::null_mut();
        }
    };
    set_err(ERR_OK);
    let p = unsafe { rust_alloc(layout) };
    if p.is_null() {
        set_err(ERR_LIMIT);
    }
    p
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len, 1) {
        unsafe { rust_dealloc(ptr, layout) };
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    state_mut().out_buf.as_ptr()
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    state_mut().out_buf.len()
}

#[inline]
fn read_input_bytes(ptr: *const u8, len: usize) -> Result<&'static [u8], i32> {
    if len == 0 {
        return Ok(&[]);
    }
    if len > MAX_INPUT_BYTES {
        return Err(ERR_LIMIT);
    }
    if ptr.is_null() {
        return Err(ERR_BAD_INPUT);
    }
    Ok(unsafe { slice::from_raw_parts(ptr, len) })
}

#[inline]
fn is_ascii_ws(b: u8) -> bool {
    b == b' ' || b == b'\t' || b == b'\r' || b == b'\n'
}

#[inline]
fn trim_start(mut b: &[u8]) -> &[u8] {
    while let Some(&first) = b.first() {
        if is_ascii_ws(first) {
            b = &b[1..];
        } else {
            break;
        }
    }
    b
}

#[inline]
fn trim_end(mut b: &[u8]) -> &[u8] {
    while let Some(&last) = b.last() {
        if is_ascii_ws(last) {
            b = &b[..b.len() - 1];
        } else {
            break;
        }
    }
    b
}

#[inline]
fn strip_bom(b: &[u8]) -> &[u8] {
    if b.len() >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF {
        &b[3..]
    } else {
        b
    }
}

#[inline]
fn is_ident_start(b: u8) -> bool {
    (b'A'..=b'Z').contains(&b) || (b'a'..=b'z').contains(&b) || b == b'_'
}

#[inline]
fn is_ident_cont(b: u8) -> bool {
    is_ident_start(b) || (b'0'..=b'9').contains(&b) || b == b'-'
}

#[inline]
fn is_digit(b: u8) -> bool {
    (b'0'..=b'9').contains(&b)
}

#[inline]
fn is_hex_or_num(b: u8) -> bool {
    is_digit(b)
        || (b'a'..=b'f').contains(&b)
        || (b'A'..=b'F').contains(&b)
        || b == b'.'
        || b == b'_'
        || b == b'x'
        || b == b'X'
}

#[inline]
fn in_word_list(word: &[u8], list: &[&[u8]]) -> bool {
    for &entry in list {
        if entry == word {
            return true;
        }
    }
    false
}

#[inline]
fn is_mermaid_type(w: &[u8]) -> bool {
    if w.len() < 2 || !(b'A'..=b'Z').contains(&w[0]) {
        return false;
    }
    let mut has_lower = false;
    for &c in &w[1..] {
        if !(is_ident_start(c) || is_digit(c)) {
            return false;
        }
        if (b'a'..=b'z').contains(&c) {
            has_lower = true;
        }
    }
    has_lower
}

#[inline]
fn strong_op_len(b: &[u8], i: usize) -> usize {
    let rem = b.len() - i;
    if rem >= 4 {
        let s4 = &b[i..i + 4];
        if s4 == b"-->>" || s4 == b"||--" {
            return 4;
        }
    }
    if rem >= 3 {
        let s3 = &b[i..i + 3];
        if s3 == b"-->"
            || s3 == b"---"
            || s3 == b"-.>"
            || s3 == b"==>"
            || s3 == b"==="
            || s3 == b"->>"
            || s3 == b"--x"
            || s3 == b"--)"
            || s3 == b"<--"
            || s3 == b"<=="
        {
            return 3;
        }
    }
    if rem >= 2 {
        let s2 = &b[i..i + 2];
        if s2 == b"->"
            || s2 == b"=>"
            || s2 == b"-x"
            || s2 == b"-)"
            || s2 == b"::"
            || s2 == b"--"
            || s2 == b"=="
        {
            return 2;
        }
    }
    0
}

#[inline]
fn is_cont(b: u8) -> bool {
    (b & 0xC0) == 0x80
}

#[inline]
fn utf8_step(b: &[u8], i: usize) -> (usize, u32) {
    let c = b[i];
    if c < 0x80 {
        (1, 1)
    } else if (0xC2..0xE0).contains(&c) && i + 1 < b.len() && is_cont(b[i + 1]) {
        (2, 1)
    } else if (0xE0..0xF0).contains(&c)
        && i + 2 < b.len()
        && is_cont(b[i + 1])
        && is_cont(b[i + 2])
    {
        (3, 1)
    } else if (0xF0..=0xF4).contains(&c)
        && i + 3 < b.len()
        && is_cont(b[i + 1])
        && is_cont(b[i + 2])
        && is_cont(b[i + 3])
    {
        (4, 2)
    } else {
        (1, 1)
    }
}

#[inline]
fn is_unescaped_quote(b: &[u8], i: usize) -> bool {
    let mut bs = 0usize;
    let mut k = i;
    while k > 0 && b[k - 1] == b'\\' {
        bs += 1;
        k -= 1;
    }
    (bs & 1) == 0
}

#[inline]
fn utf16_len(b: &[u8]) -> u32 {
    let mut i = 0usize;
    let mut n = 0u32;
    while i < b.len() {
        let (u8l, u16l) = utf8_step(b, i);
        i += u8l;
        n += u16l;
    }
    n
}

#[inline]
fn find_sub(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > hay.len() {
        return None;
    }
    let lim = hay.len() - needle.len();
    for i in 0..=lim {
        if &hay[i..i + needle.len()] == needle {
            return Some(i);
        }
    }
    None
}

#[inline]
fn find_ascii_ci(hay: &[u8], needle_lower: &[u8]) -> Option<usize> {
    if needle_lower.is_empty() || needle_lower.len() > hay.len() {
        return None;
    }
    let lim = hay.len() - needle_lower.len();
    for i in 0..=lim {
        let mut ok = true;
        for j in 0..needle_lower.len() {
            let c = hay[i + j];
            let lc = if (b'A'..=b'Z').contains(&c) { c + 32 } else { c };
            if lc != needle_lower[j] {
                ok = false;
                break;
            }
        }
        if ok {
            return Some(i);
        }
    }
    None
}

#[inline]
fn push_u32_le(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

fn push_tok(out: &mut Vec<u8>, start: u32, len: u32, kind: u32) {
    if len == 0 {
        return;
    }
    let n = out.len();
    if n >= 12 {
        let prev_start = u32::from_le_bytes([out[n - 12], out[n - 11], out[n - 10], out[n - 9]]);
        let prev_len = u32::from_le_bytes([out[n - 8], out[n - 7], out[n - 6], out[n - 5]]);
        let prev_kind = u32::from_le_bytes([out[n - 4], out[n - 3], out[n - 2], out[n - 1]]);
        if prev_kind == kind && prev_start + prev_len == start {
            let merged = (prev_len + len).to_le_bytes();
            out[n - 8..n - 4].copy_from_slice(&merged);
            return;
        }
    }
    push_u32_le(out, start);
    push_u32_le(out, len);
    push_u32_le(out, kind);
}

#[no_mangle]
pub extern "C" fn op_tokenize(ptr: *const u8, len: usize) -> i32 {
    let input = match read_input_bytes(ptr, len) {
        Ok(b) => b,
        Err(c) => {
            set_err(c);
            return c;
        }
    };
    let mut out = Vec::with_capacity((input.len() * 2).min(65_536).max(24));
    let max_out_bytes = MAX_TOKENS * 12;
    let mut u16_base = 0u32;
    let mut i = 0usize;
    while i < input.len() {
        if out.len() >= max_out_bytes {
            break;
        }
        let b = input[i];
        if b == b'\n' || b == b'\r' {
            let step = if b == b'\r' && i + 1 < input.len() && input[i + 1] == b'\n' { 2 } else { 1 };
            push_tok(&mut out, u16_base, step as u32, TOK_PLAIN);
            u16_base += step as u32;
            i += step;
            continue;
        }
        // Directive `%%{...}%%` or comment `%%...`
        if b == b'%' && i + 1 < input.len() && input[i + 1] == b'%' {
            let mut line_end = i + 2;
            while line_end < input.len() && input[line_end] != b'\n' && input[line_end] != b'\r' {
                line_end += 1;
            }
            if i + 2 < line_end && input[i + 2] == b'{' {
                if let Some(rel) = find_sub(&input[i..line_end], b"}%%") {
                    let ulen = utf16_len(&input[i..i + rel + 3]);
                    push_tok(&mut out, u16_base, ulen, TOK_DIRECTIVE);
                    u16_base += ulen;
                    i += rel + 3;
                    continue;
                }
                let ulen = utf16_len(&input[i..line_end]);
                push_tok(&mut out, u16_base, ulen, TOK_DIRECTIVE);
                u16_base += ulen;
                i = line_end;
                continue;
            }
            let ulen = utf16_len(&input[i..line_end]);
            push_tok(&mut out, u16_base, ulen, TOK_COMMENT);
            u16_base += ulen;
            i = line_end;
            continue;
        }
        if b == b'"' {
            let mut j = i + 1;
            while j < input.len() && input[j] != b'\n' && input[j] != b'\r' {
                if input[j] == b'\\' && j + 1 < input.len() && input[j + 1] != b'\n' && input[j + 1] != b'\r' {
                    let (u8l, _) = utf8_step(input, j + 1);
                    j += 1 + u8l;
                    continue;
                }
                if input[j] == b'"' {
                    j += 1;
                    break;
                }
                let (u8l, _) = utf8_step(input, j);
                j += u8l;
            }
            let ulen = utf16_len(&input[i..j]);
            push_tok(&mut out, u16_base, ulen, TOK_STRING);
            u16_base += ulen;
            i = j;
            continue;
        }
        let op_len = strong_op_len(input, i);
        if op_len > 0 {
            push_tok(&mut out, u16_base, op_len as u32, TOK_OPERATOR);
            u16_base += op_len as u32;
            i += op_len;
            continue;
        }
        if is_digit(b) && (i == 0 || !is_ident_cont(input[i - 1])) {
            let mut j = i + 1;
            while j < input.len() && is_hex_or_num(input[j]) {
                j += 1;
            }
            let ulen = (j - i) as u32;
            push_tok(&mut out, u16_base, ulen, TOK_NUMBER);
            u16_base += ulen;
            i = j;
            continue;
        }
        if is_ident_start(b) {
            let mut j = i + 1;
            while j < input.len() && is_ident_cont(input[j]) {
                if input[j] == b'-'
                    && j + 1 < input.len()
                    && (input[j + 1] == b'-' || input[j + 1] == b'>' || input[j + 1] == b'.')
                {
                    break;
                }
                j += 1;
            }
            let w = &input[i..j];
            let kind = if in_word_list(w, MERMAID_KEYWORDS) {
                TOK_KEYWORD
            } else if is_mermaid_type(w) {
                TOK_TYPE
            } else {
                TOK_PLAIN
            };
            let ulen = (j - i) as u32;
            push_tok(&mut out, u16_base, ulen, kind);
            u16_base += ulen;
            i = j;
            continue;
        }
        let (u8l, u16l) = utf8_step(input, i);
        push_tok(&mut out, u16_base, u16l, TOK_PLAIN);
        u16_base += u16l;
        i += u8l;
    }
    set_out(out);
    set_err(ERR_OK);
    ERR_OK
}

fn push_usize_dec(out: &mut Vec<u8>, mut v: usize) {
    if v == 0 {
        out.push(b'0');
        return;
    }
    let mut buf = [0u8; 20];
    let mut k = 20usize;
    while v > 0 {
        k -= 1;
        buf[k] = b'0' + (v % 10) as u8;
        v /= 10;
    }
    out.extend_from_slice(&buf[k..]);
}

fn push_diag(
    out: &mut Vec<u8>,
    count: &mut usize,
    line: usize,
    col: usize,
    kind: &[u8],
    msg: &[u8],
    suffix: &[u8],
) {
    if *count >= MAX_DIAGNOSTICS {
        return;
    }
    if *count > 0 {
        out.push(b',');
    }
    *count += 1;
    out.extend_from_slice(b"{\"line\":");
    push_usize_dec(out, line);
    out.extend_from_slice(b",\"col\":");
    push_usize_dec(out, col);
    out.extend_from_slice(b",\"kind\":\"");
    out.extend_from_slice(kind);
    out.extend_from_slice(b"\",\"message\":\"");
    out.extend_from_slice(msg);
    out.extend_from_slice(suffix);
    out.extend_from_slice(b"\"}");
}

#[inline]
fn first_word(trimmed: &[u8]) -> &[u8] {
    let mut i = 0usize;
    while i < trimmed.len()
        && (is_ident_start(trimmed[i]) || is_digit(trimmed[i]) || trimmed[i] == b'-')
    {
        i += 1;
    }
    &trimmed[..i]
}

#[inline]
fn leading_ws_u16(b: &[u8]) -> usize {
    let mut i = 0usize;
    while i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
        i += 1;
    }
    i
}

#[inline]
fn is_seq_arrow_start(s: &[u8]) -> bool {
    let t = trim_start(s);
    if t.starts_with(b"->>")
        || t.starts_with(b"-->>")
        || t.starts_with(b"->")
        || t.starts_with(b"-->")
        || t.starts_with(b"-)")
        || t.starts_with(b"--)")
        || t.starts_with(b"-x")
        || t.starts_with(b"--x")
        || t.starts_with(b"<<-")
        || t.starts_with(b"<<--")
    {
        return true;
    }
    false
}

#[inline]
fn is_pre_header_meta(fw: &[u8]) -> bool {
    matches!(fw, b"accTitle" | b"accDescr" | b"title" | b"direction")
}

fn opener_id(fw: &[u8], is_seq_diagram: bool) -> Option<&'static [u8]> {
    if fw == b"subgraph" {
        return Some(b"subgraph");
    }
    if !is_seq_diagram {
        return None;
    }
    match fw {
        b"par" => Some(b"par"),
        b"alt" => Some(b"alt"),
        b"opt" => Some(b"opt"),
        b"loop" => Some(b"loop"),
        b"rect" => Some(b"rect"),
        b"critical" => Some(b"critical"),
        b"break" => Some(b"break"),
        b"box" => Some(b"box"),
        _ => None,
    }
}

#[no_mangle]
pub extern "C" fn op_prevalidate(ptr: *const u8, len: usize) -> i32 {
    let input = match read_input_bytes(ptr, len) {
        Ok(b) => b,
        Err(c) => {
            set_err(c);
            return c;
        }
    };
    let mut json = Vec::with_capacity(64);
    json.push(b'[');
    let mut dcount = 0usize;
    let mut stack: Vec<(&'static [u8], usize, usize)> = Vec::new();
    let mut pstack: Vec<(u8, usize, usize)> = Vec::new();
    let mut in_directive = false;
    let mut dir_start = (1usize, 1usize);
    let mut in_fm = false;
    let mut in_acc_descr = false;
    let mut saw_header = false;
    let mut is_er_diagram = false;
    let mut is_seq_diagram = false;

    let mut line_start = 0usize;
    let mut line_no = 0usize;
    let mut pos = 0usize;
    while pos <= input.len() {
        if pos == input.len() || input[pos] == b'\n' || input[pos] == b'\r' {
            let is_cr = pos < input.len() && input[pos] == b'\r';
            line_no += 1;
            let raw = &input[line_start..pos];
            let step = if is_cr && pos + 1 < input.len() && input[pos + 1] == b'\n' { 2 } else { 1 };
            let no_bom = if line_no == 1 { strip_bom(raw) } else { raw };
            let indent_col = leading_ws_u16(no_bom) + 1;
            let mut trimmed = trim_start(no_bom);
            line_start = pos + step;
            pos += step;

            if line_no == 1 && trimmed == b"---" {
                in_fm = true;
                continue;
            }
            if in_fm {
                if trimmed == b"---" {
                    in_fm = false;
                }
                continue;
            }
            let is_dir_line = trimmed.starts_with(b"%%{");
            let is_comment_only = !in_directive && !is_dir_line && trimmed.starts_with(b"%%");
            if !is_comment_only && (!trimmed.is_empty() || in_directive) {
                for (pat, kind, msg) in [
                    (b"javascript:".as_slice(), b"unsafe_directive".as_slice(), "检测到不安全的 javascript: 指令".as_bytes()),
                    (b"vbscript:".as_slice(), b"unsafe_directive".as_slice(), "检测到不安全的 vbscript: 指令".as_bytes()),
                    (b"<script".as_slice(), b"unsafe_html".as_slice(), "检测到不安全的 <script 标签".as_bytes()),
                    (b"data:text/html".as_slice(), b"unsafe_directive".as_slice(), "检测到不安全的 data:text/html 载荷".as_bytes()),
                    (b"onerror=".as_slice(), b"unsafe_html".as_slice(), "检测到不安全的事件属性 onerror=".as_bytes()),
                    (b"onload=".as_slice(), b"unsafe_html".as_slice(), "检测到不安全的事件属性 onload=".as_bytes()),
                    (b"onclick=".as_slice(), b"unsafe_html".as_slice(), "检测到不安全的事件属性 onclick=".as_bytes()),
                    (b"onmouseover=".as_slice(), b"unsafe_html".as_slice(), "检测到不安全的事件属性 onmouseover=".as_bytes()),
                ] {
                    if let Some(p) = find_ascii_ci(no_bom, pat) {
                        push_diag(&mut json, &mut dcount, line_no, utf16_len(&no_bom[..p]) as usize + 1, kind, msg, b"");
                    }
                }
            }
            let mut scan_base = 0usize;
            if in_directive {
                if let Some(end_idx) = find_sub(trimmed, b"}%%") {
                    in_directive = false;
                    let after_rel = end_idx + 3;
                    let tail = trim_start(&trimmed[after_rel..]);
                    if tail.is_empty() {
                        continue;
                    }
                    scan_base = (no_bom.len() - trimmed.len()) + (trimmed.len() - tail.len());
                    trimmed = tail;
                } else {
                    continue;
                }
            } else if is_dir_line {
                if let Some(end_idx) = find_sub(trimmed, b"}%%") {
                    let after_rel = end_idx + 3;
                    let tail = trim_start(&trimmed[after_rel..]);
                    if tail.is_empty() {
                        continue;
                    }
                    scan_base = (no_bom.len() - trimmed.len()) + (trimmed.len() - tail.len());
                    trimmed = tail;
                } else {
                    in_directive = true;
                    dir_start = (line_no, indent_col);
                    continue;
                }
            }
            if trimmed.is_empty() || is_comment_only {
                continue;
            }

            let eff_indent_col = if scan_base > 0 { utf16_len(&no_bom[..scan_base]) as usize + 1 } else { indent_col };
            if in_acc_descr {
                if trimmed.contains(&b'}') {
                    in_acc_descr = false;
                }
                continue;
            }
            let fw = first_word(trimmed);
            if !saw_header {
                if fw == b"accDescr" {
                    let after = &trimmed[fw.len()..];
                    if after.first().map(|&b| is_ascii_ws(b) || b == b'{').unwrap_or(false) {
                        if let Some(ob) = after.iter().position(|&b| b == b'{') {
                            if !after[ob + 1..].contains(&b'}') {
                                in_acc_descr = true;
                            }
                        }
                        continue;
                    }
                }
                if !is_pre_header_meta(fw) {
                    saw_header = true;
                    if fw == b"erDiagram" {
                        is_er_diagram = true;
                    } else if fw == b"sequenceDiagram" {
                        is_seq_diagram = true;
                    }
                }
            }
            let is_participant_arrow =
                is_seq_diagram && fw != b"box" && is_seq_arrow_start(&trimmed[fw.len()..]);
            if !is_participant_arrow {
                if let Some(name) = opener_id(fw, is_seq_diagram) {
                    stack.push((name, line_no, eff_indent_col));
                } else if fw == b"end"
                    && (trimmed.len() == 3 || is_ascii_ws(trimmed[3]) || trimmed[3] == b';')
                {
                    if stack.pop().is_none() {
                        push_diag(&mut json, &mut dcount, line_no, eff_indent_col, b"unexpected_end", "多余的 end 关键字".as_bytes(), b"");
                    }
                }
            }

            let mut i = scan_base;
            let mut col_u16 = if scan_base > 0 { eff_indent_col } else { 1usize };
            let mut in_q = false;
            let mut q_col = 1usize;
            let mut in_pipe = false;
            let mut saw_seq_colon = false;
            while i < no_bom.len() {
                let c = no_bom[i];
                if !in_q && c == b'%' && i + 1 < no_bom.len() && no_bom[i + 1] == b'%' {
                    break;
                }
                if !in_q && c == b':' && is_seq_diagram {
                    saw_seq_colon = true;
                }
                if c == b'"' {
                    if !in_q {
                        in_q = true;
                        q_col = col_u16;
                    } else if is_unescaped_quote(no_bom, i) {
                        in_q = false;
                    }
                    i += 1;
                    col_u16 += 1;
                    continue;
                }
                if in_q {
                    let (u8l, u16l) = utf8_step(no_bom, i);
                    i += u8l;
                    col_u16 += u16l as usize;
                    continue;
                }
                if c == b'|' && !is_er_diagram {
                    in_pipe = !in_pipe;
                    i += 1;
                    col_u16 += 1;
                    continue;
                }
                if !in_pipe {
                    let is_seq_async_paren =
                        is_seq_diagram && !saw_seq_colon && c == b')' && i > scan_base && no_bom[i - 1] == b'-';
                    let is_er_card_brace = is_er_diagram
                        && ((c == b'{'
                            && i >= 2
                            && (no_bom[i - 1] == b'o' || no_bom[i - 1] == b'|')
                            && (no_bom[i - 2] == b'-' || no_bom[i - 2] == b'.'))
                            || (c == b'}'
                                && i + 2 < no_bom.len()
                                && (no_bom[i + 1] == b'o' || no_bom[i + 1] == b'|')
                                && (no_bom[i + 2] == b'-' || no_bom[i + 2] == b'.')));
                    if is_seq_async_paren || is_er_card_brace {
                        i += 1;
                        col_u16 += 1;
                        continue;
                    }
                    if c == b'[' || c == b'(' || c == b'{' {
                        pstack.push((c, line_no, col_u16));
                    } else if c == b']' || c == b')' || c == b'}' {
                        let exp = if c == b']' { b'[' } else if c == b')' { b'(' } else { b'{' };
                        if let Some(&(op, _, _)) = pstack.last() {
                            if op == exp {
                                pstack.pop();
                            } else {
                                push_diag(&mut json, &mut dcount, line_no, col_u16, b"unmatched_bracket", "括号不匹配: ".as_bytes(), &[c]);
                            }
                        } else {
                            push_diag(&mut json, &mut dcount, line_no, col_u16, b"unmatched_bracket", "多余的右括号: ".as_bytes(), &[c]);
                        }
                    }
                }
                let (u8l, u16l) = utf8_step(no_bom, i);
                i += u8l;
                col_u16 += u16l as usize;
            }
            if in_q {
                push_diag(&mut json, &mut dcount, line_no, q_col, b"unclosed_quote", "未闭合的双引号".as_bytes(), b"");
            }
            continue;
        }
        pos += 1;
    }

    if in_directive {
        push_diag(&mut json, &mut dcount, dir_start.0, dir_start.1, b"unclosed_directive", "未闭合的 %%{ 指令".as_bytes(), b"");
    }
    for (op, ln, col) in pstack {
        push_diag(&mut json, &mut dcount, ln, col, b"unclosed_bracket", "未闭合的括号: ".as_bytes(), &[op]);
    }
    for (blk, ln, col) in stack {
        push_diag(&mut json, &mut dcount, ln, col, b"unclosed_block", "未闭合的块: ".as_bytes(), blk);
    }
    json.push(b']');
    set_out(json);
    set_err(ERR_OK);
    ERR_OK
}

#[inline]
fn fnv_bytes(mut h: u64, bs: &[u8]) -> u64 {
    for &b in bs {
        h ^= b as u64;
        h = h.wrapping_mul(FNV_PRIME);
    }
    h
}

#[no_mangle]
pub extern "C" fn op_fingerprint(ptr: *const u8, len: usize) -> i32 {
    let input = match read_input_bytes(ptr, len) {
        Ok(b) => b,
        Err(c) => {
            set_err(c);
            return c;
        }
    };
    let mut hash = FNV_OFFSET_BASIS;
    let mut emitted = false;
    let mut line_start = 0usize;
    let mut line_no = 0usize;
    let mut pos = 0usize;
    while pos <= input.len() {
        if pos == input.len() || input[pos] == b'\n' || input[pos] == b'\r' {
            let is_cr = pos < input.len() && input[pos] == b'\r';
            line_no += 1;
            let mut raw = &input[line_start..pos];
            let step = if is_cr && pos + 1 < input.len() && input[pos + 1] == b'\n' { 2 } else { 1 };
            if line_no == 1 {
                raw = strip_bom(raw);
            }
            let ts = trim_start(raw);
            line_start = pos + step;
            pos += step;
            if ts.is_empty() || (ts.starts_with(b"%%") && !ts.starts_with(b"%%{")) {
                continue;
            }
            let trimmed = trim_end(ts);
            let mut eff = trimmed;
            if !trimmed.starts_with(b"%%{") {
                let mut in_q = false;
                let mut i = 0usize;
                while i < trimmed.len() {
                    if trimmed[i] == b'"' && is_unescaped_quote(trimmed, i) {
                        in_q = !in_q;
                    } else if !in_q && trimmed[i] == b'%' && i + 1 < trimmed.len() && trimmed[i + 1] == b'%' {
                        eff = trim_end(&trimmed[..i]);
                        break;
                    }
                    i += 1;
                }
            }
            if eff.is_empty() {
                continue;
            }
            if emitted {
                hash = fnv_bytes(hash, b"\n");
            }
            hash = fnv_bytes(hash, eff);
            emitted = true;
            continue;
        }
        pos += 1;
    }

    let seed = ((hash as u32) ^ ((hash >> 32) as u32)) & 0x7fff_ffff;
    let final_seed = if seed == 0 { 1 } else { seed };
    let mut out = Vec::with_capacity(48);
    out.extend_from_slice(b"{\"seed\":");
    push_usize_dec(&mut out, final_seed as usize);
    out.extend_from_slice(b",\"fp\":\"");
    for shift in (0..16).rev() {
        out.push(HEX_DIGITS[((hash >> (shift * 4)) & 0xf) as usize]);
    }
    out.extend_from_slice(b"\"}");
    set_out(out);
    set_err(ERR_OK);
    ERR_OK
}

#[inline]
fn decode_cp(b: &[u8], i: usize) -> (u32, usize) {
    let b0 = b[i];
    if b0 < 0x80 {
        (b0 as u32, 1)
    } else if (0xC2..0xE0).contains(&b0) && i + 1 < b.len() && is_cont(b[i + 1]) {
        ((((b0 & 0x1F) as u32) << 6) | ((b[i + 1] & 0x3F) as u32), 2)
    } else if (0xE0..0xF0).contains(&b0)
        && i + 2 < b.len()
        && is_cont(b[i + 1])
        && is_cont(b[i + 2])
    {
        (
            (((b0 & 0x0F) as u32) << 12)
                | (((b[i + 1] & 0x3F) as u32) << 6)
                | ((b[i + 2] & 0x3F) as u32),
            3,
        )
    } else if (0xF0..=0xF4).contains(&b0)
        && i + 3 < b.len()
        && is_cont(b[i + 1])
        && is_cont(b[i + 2])
        && is_cont(b[i + 3])
    {
        (
            (((b0 & 0x07) as u32) << 18)
                | (((b[i + 1] & 0x3F) as u32) << 12)
                | (((b[i + 2] & 0x3F) as u32) << 6)
                | ((b[i + 3] & 0x3F) as u32),
            4,
        )
    } else {
        (0xFFFD, 1)
    }
}

struct U64HashSet {
    slots: Vec<u64>,
    len: usize,
    has_zero: bool,
}

impl U64HashSet {
    fn new() -> Self {
        Self {
            slots: vec![0u64; 64],
            len: 0,
            has_zero: false,
        }
    }

    fn insert(&mut self, raw_hash: u64) -> bool {
        if raw_hash == 0 {
            if self.has_zero {
                return false;
            }
            self.has_zero = true;
            return true;
        }
        let key = raw_hash;
        if (self.len + 1) * 2 > self.slots.len() {
            self.grow();
        }
        let mask = self.slots.len() - 1;
        let mut idx = (key as usize) & mask;
        loop {
            let cur = self.slots[idx];
            if cur == 0 {
                self.slots[idx] = key;
                self.len += 1;
                return true;
            }
            if cur == key {
                return false;
            }
            idx = (idx + 1) & mask;
        }
    }

    fn grow(&mut self) {
        let next_cap = self.slots.len() * 2;
        let mask = next_cap - 1;
        let mut next = vec![0u64; next_cap];
        for &cur in &self.slots {
            if cur != 0 {
                let mut idx = (cur as usize) & mask;
                while next[idx] != 0 {
                    idx = (idx + 1) & mask;
                }
                next[idx] = cur;
            }
        }
        self.slots = next;
    }
}

#[inline]
fn is_cjk_cp(u: u32) -> bool {
    (0x4E00..=0x9FFF).contains(&u)
        || (0x3400..=0x4DBF).contains(&u)
        || (0xF900..=0xFAFF).contains(&u)
        || (0x20000..=0x2CEAF).contains(&u)
        || (0x2CEB0..=0x2EBEF).contains(&u)
        || (0x30000..=0x323AF).contains(&u)
}

#[no_mangle]
pub extern "C" fn op_extract_search_terms(ptr: *const u8, len: usize) -> i32 {
    let input = match read_input_bytes(ptr, len) {
        Ok(b) => b,
        Err(c) => {
            set_err(c);
            return c;
        }
    };
    let mut seen_hashes = U64HashSet::new();
    let mut out: Vec<u8> = Vec::new();
    let mut cur: Vec<u8> = Vec::new();
    let mut in_fm = false;

    let mut line_start = 0usize;
    let mut line_no = 0usize;
    let mut pos = 0usize;
    while pos <= input.len() {
        if pos == input.len() || input[pos] == b'\n' || input[pos] == b'\r' {
            let is_cr = pos < input.len() && input[pos] == b'\r';
            line_no += 1;
            let mut raw = &input[line_start..pos];
            let step = if is_cr && pos + 1 < input.len() && input[pos + 1] == b'\n' { 2 } else { 1 };
            if line_no == 1 {
                raw = strip_bom(raw);
            }
            let trimmed = trim_start(raw);
            line_start = pos + step;
            pos += step;
            if line_no == 1 && trimmed == b"---" {
                in_fm = true;
                continue;
            }
            if in_fm {
                if trimmed == b"---" {
                    in_fm = false;
                }
                continue;
            }
            if trimmed.is_empty() || trimmed.starts_with(b"%%") {
                continue;
            }
            let fw = first_word(trimmed);
            if fw == b"classDef" || fw == b"style" || fw == b"linkStyle" || fw == b"click" {
                continue;
            }

            let last_gt = trimmed.iter().rposition(|&b| b == b'>');
            let mut si = 0usize;
            while si <= trimmed.len() {
                let mut flush = false;
                let mut step = 1usize;
                let mut append = false;
                let mut skip_to: Option<usize> = None;
                if si == trimmed.len() {
                    flush = true;
                } else {
                    let b0 = trimmed[si];
                    if b0 == b'<'
                        && si + 1 < trimmed.len()
                        && (trimmed[si + 1] == b'/'
                            || (b'A'..=b'Z').contains(&trimmed[si + 1])
                            || (b'a'..=b'z').contains(&trimmed[si + 1]))
                        && matches!(last_gt, Some(g) if g > si)
                    {
                        let limit = (si + 128).min(trimmed.len());
                        let mut j = si + 1;
                        while j < limit {
                            let bj = trimmed[j];
                            if bj == b'<'
                                || ((bj == b'-' || bj == b'=')
                                    && j + 1 < trimmed.len()
                                    && trimmed[j + 1] == bj)
                            {
                                break;
                            }
                            if bj == b'>' {
                                let prev = trimmed[j - 1];
                                if prev != b'-' && prev != b'=' {
                                    skip_to = Some(j + 1);
                                }
                                break;
                            }
                            j += 1;
                        }
                        flush = true;
                    } else {
                        let (cp, u8l) = decode_cp(trimmed, si);
                        step = u8l;
                        let ascii_keep = cp < 128
                            && ((b'0'..=b'9').contains(&(cp as u8))
                                || is_ident_start(cp as u8));
                        if ascii_keep || is_cjk_cp(cp) {
                            append = true;
                        } else {
                            flush = true;
                        }
                    }
                }
                if append {
                    cur.extend_from_slice(&trimmed[si..si + step]);
                } else if flush && !cur.is_empty() {
                    let single_ascii = cur.len() == 1 && cur[0] < 128;
                    let all_digits = cur.iter().all(|&x| is_digit(x));
                    if !single_ascii
                        && !all_digits
                        && !in_word_list(&cur, MERMAID_KEYWORDS)
                        && !in_word_list(&cur, EXTRA_STOPWORDS)
                    {
                        let h = fnv_bytes(FNV_OFFSET_BASIS, &cur);
                        if seen_hashes.insert(h) {
                            if !out.is_empty() {
                                out.push(b' ');
                            }
                            out.extend_from_slice(&cur);
                        }
                    }
                    cur.clear();
                }
                si = skip_to.unwrap_or(si + step);
            }
            continue;
        }
        pos += 1;
    }

    set_out(out);
    set_err(ERR_OK);
    ERR_OK
}
