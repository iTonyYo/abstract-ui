//! Self-built zero-dependency CRDT core compiled to `wasm32-unknown-unknown`
//! (ADR 0006 §7). No external crates, no wasm-bindgen: a hand-written linear-memory
//! ABI is exported and TS mirrors the exact same GPCR algorithms.
//!
//! ABI v1:
//! - exports: `memory`, `abi_version()`, `gpcr_format_version()`, `alloc(len)`,
//!   `dealloc(ptr,len)`, `out_ptr()`, `out_len()`, `last_error_code()`,
//!   and pure `op_*` functions returning `0` on success or a numeric error code
//!   (`1` BAD_INPUT, `2` LIMIT, `3` INTERNAL) with the result payload written to the
//!   internal OUT buffer.
//! - all integers little-endian; varints are canonical unsigned LEB128 u32.

#![allow(static_mut_refs)]
#![allow(clippy::needless_range_loop)]

use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

const ABI_VERSION: i32 = 1;
const GPCR_FORMAT_VERSION: i32 = 1;

const ERR_BAD: u32 = 1;
const ERR_LIMIT: u32 = 2;
#[allow(dead_code)]
const ERR_INTERNAL: u32 = 3;

const MAX_STATE_BYTES: usize = 1024 * 1024;
const MAX_DELTA_BYTES: usize = 256 * 1024;
const MAX_SV_BYTES: usize = 8 * 1024;
const MAX_EDITS_INPUT: usize = 2 * 1024 * 1024;
const MAX_RUNS: usize = 400_000;
const MAX_PENDING: usize = 200_000;
const MAX_SV_ENTRIES: usize = 65_536;
const MAX_COMPACT_TOMBSTONE_LEN: usize = 1_048_576;

type CResult<T> = Result<T, u32>;

fn bad<T>() -> CResult<T> {
    Err(ERR_BAD)
}
fn limit<T>() -> CResult<T> {
    Err(ERR_LIMIT)
}

/* ------------------------------- byte IO -------------------------------- */

struct Reader<'a> {
    b: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(b: &'a [u8]) -> Self {
        Reader { b, pos: 0 }
    }
    fn remaining(&self) -> usize {
        self.b.len().saturating_sub(self.pos)
    }
    fn read_u8(&mut self) -> CResult<u8> {
        if self.pos >= self.b.len() {
            return bad();
        }
        let v = self.b[self.pos];
        self.pos += 1;
        Ok(v)
    }
    fn read_u32_le(&mut self) -> CResult<u32> {
        if self.remaining() < 4 {
            return bad();
        }
        let v = u32::from_le_bytes([
            self.b[self.pos],
            self.b[self.pos + 1],
            self.b[self.pos + 2],
            self.b[self.pos + 3],
        ]);
        self.pos += 4;
        Ok(v)
    }
    fn read_varint(&mut self) -> CResult<u32> {
        let mut result: u32 = 0;
        let mut shift: u32 = 0;
        for i in 0..5 {
            let byte = self.read_u8()?;
            if i == 4 && (byte & 0xf0) != 0 {
                return bad();
            }
            result |= ((byte & 0x7f) as u32) << shift;
            if (byte & 0x80) == 0 {
                if i > 0 && byte == 0 {
                    return bad();
                }
                return Ok(result);
            }
            shift += 7;
        }
        bad()
    }
    fn read_bytes(&mut self, len: usize) -> CResult<&'a [u8]> {
        if len > self.remaining() {
            return bad();
        }
        let out = &self.b[self.pos..self.pos + len];
        self.pos += len;
        Ok(out)
    }
    fn expect_end(&self) -> CResult<()> {
        if self.pos != self.b.len() {
            return bad();
        }
        Ok(())
    }
}

struct Writer {
    buf: Vec<u8>,
}

impl Writer {
    fn new(cap: usize) -> Self {
        Writer {
            buf: Vec::with_capacity(cap),
        }
    }
    fn write_u8(&mut self, v: u8) {
        self.buf.push(v);
    }
    fn write_u32_le(&mut self, v: u32) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }
    fn write_varint(&mut self, mut v: u32) {
        while v >= 0x80 {
            self.buf.push(((v & 0x7f) | 0x80) as u8);
            v >>= 7;
        }
        self.buf.push(v as u8);
    }
    fn write_bytes(&mut self, b: &[u8]) {
        self.buf.extend_from_slice(b);
    }
}

fn cp_len(text: &str) -> usize {
    text.chars().count()
}

fn slice_cp(text: &str, from: usize, to: Option<usize>) -> String {
    let mut out = String::new();
    for (i, ch) in text.chars().enumerate() {
        if i >= from && to.map_or(true, |t| i < t) {
            out.push(ch);
        }
    }
    out
}

/* ------------------------------ GPCR codec ------------------------------- */

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Id {
    actor: u32,
    clock: u32,
}

#[derive(Clone, Debug)]
struct RunNode {
    actor: u32,
    start: u32,
    origin: Option<Id>,
    text: String,
    len: u32,
    deleted: bool,
}

impl RunNode {
    fn end(&self) -> u32 {
        self.start + self.len - 1
    }
    fn last_id(&self) -> Id {
        Id {
            actor: self.actor,
            clock: self.end(),
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct DelRange {
    actor: u32,
    start: u32,
    end: u32,
}

#[derive(Clone, Default)]
struct StatePayload {
    sv: Vec<(u32, u32)>,
    runs: Vec<RunNode>,
    pending_deletes: Vec<DelRange>,
    pending_inserts: Vec<RunNode>,
}

struct DeltaPayload {
    inserts: Vec<RunNode>,
    deletes: Vec<DelRange>,
}

fn cmp_ids(a_actor: u32, a_clock: u32, b_actor: u32, b_clock: u32) -> i32 {
    if a_actor != b_actor {
        if a_actor < b_actor { -1 } else { 1 }
    } else if a_clock != b_clock {
        if a_clock < b_clock { -1 } else { 1 }
    } else {
        0
    }
}

#[allow(dead_code)]
fn cmp_id(a: Id, b: Id) -> i32 {
    cmp_ids(a.actor, a.clock, b.actor, b.clock)
}

fn write_id(w: &mut Writer, id: Option<Id>) {
    match id {
        None => w.write_varint(0),
        Some(id) => {
            w.write_varint(id.actor);
            w.write_varint(id.clock);
        }
    }
}

fn read_id(r: &mut Reader) -> CResult<Option<Id>> {
    let actor = r.read_varint()?;
    if actor == 0 {
        return Ok(None);
    }
    let clock = r.read_varint()?;
    if clock == 0 {
        return bad();
    }
    Ok(Some(Id { actor, clock }))
}

fn write_run(
    w: &mut Writer,
    run: &RunNode,
    compress_deleted: bool,
    max_text_bytes: usize,
) -> CResult<()> {
    if run.actor == 0 || run.start == 0 {
        return bad();
    }
    if run.len == 0 {
        return bad();
    }
    if (run.start as u64) + (run.len as u64) - 1 > u32::MAX as u64 {
        return limit();
    }
    if let Some(o) = run.origin {
        if o.actor == 0 || o.clock == 0 {
            return bad();
        }
    }
    w.write_varint(run.actor);
    w.write_varint(run.start);
    w.write_u8(if run.deleted { 1 } else { 0 });
    write_id(w, run.origin);
    if compress_deleted && run.deleted {
        // GC checkpoint compact tombstone: byteLen=0 + code-point length (only valid if deleted).
        if run.len as usize > MAX_COMPACT_TOMBSTONE_LEN {
            return limit();
        }
        w.write_varint(0);
        w.write_varint(run.len);
        return Ok(());
    }
    if run.deleted {
        let fill_len = run.len as usize;
        if fill_len > max_text_bytes {
            return limit();
        }
        w.write_varint(run.len);
        w.buf.resize(w.buf.len() + fill_len, b'x');
        return Ok(());
    }
    if run.text.len() > max_text_bytes {
        return limit();
    }
    w.write_varint(run.text.len() as u32);
    w.write_bytes(run.text.as_bytes());
    Ok(())
}

fn read_run(
    r: &mut Reader,
    allow_deleted_flag: bool,
    allow_compact_tombstone: bool,
    compact_budget: &mut usize,
) -> CResult<RunNode> {
    let actor = r.read_varint()?;
    if actor == 0 {
        return bad();
    }
    let start = r.read_varint()?;
    if start == 0 {
        return bad();
    }
    let flags = r.read_u8()?;
    if flags > 1 {
        return bad();
    }
    if !allow_deleted_flag && flags != 0 {
        return bad();
    }
    let origin = read_id(r)?;
    let byte_len = r.read_varint()? as usize;
    if byte_len == 0 {
        if !allow_compact_tombstone || flags != 1 {
            return bad();
        }
        let len = r.read_varint()? as usize;
        if len == 0 {
            return bad();
        }
        if len > *compact_budget {
            return limit();
        }
        *compact_budget -= len;
        if (start as u64) + (len as u64) - 1 > u32::MAX as u64 {
            return bad();
        }
        return Ok(RunNode {
            actor,
            start,
            origin,
            text: String::new(),
            len: len as u32,
            deleted: true,
        });
    }
    let raw = r.read_bytes(byte_len)?;
    let text_str = match std::str::from_utf8(raw) {
        Ok(s) => s,
        Err(_) => return bad(),
    };
    let len = cp_len(text_str);
    if len == 0 {
        return bad();
    }
    if (start as u64) + (len as u64) - 1 > u32::MAX as u64 {
        return bad();
    }
    let deleted = flags == 1;
    Ok(RunNode {
        actor,
        start,
        origin,
        text: if deleted {
            String::new()
        } else {
            text_str.to_string()
        },
        len: len as u32,
        deleted,
    })
}

fn write_range(w: &mut Writer, range: &DelRange) -> CResult<()> {
    if range.actor == 0 || range.start == 0 || range.end < range.start {
        return bad();
    }
    w.write_varint(range.actor);
    w.write_varint(range.start);
    w.write_varint(range.end);
    Ok(())
}

fn read_range(r: &mut Reader) -> CResult<DelRange> {
    let actor = r.read_varint()?;
    if actor == 0 {
        return bad();
    }
    let start = r.read_varint()?;
    let end = r.read_varint()?;
    if start == 0 || end < start {
        return bad();
    }
    Ok(DelRange { actor, start, end })
}

fn write_sv(w: &mut Writer, sv: &[(u32, u32)]) -> CResult<()> {
    if sv.len() > MAX_SV_ENTRIES {
        return limit();
    }
    w.write_varint(sv.len() as u32);
    let mut prev_actor: u32 = 0;
    for &(actor, clock) in sv {
        if actor <= prev_actor || clock == 0 {
            return bad();
        }
        prev_actor = actor;
        w.write_varint(actor);
        w.write_varint(clock);
    }
    Ok(())
}

fn read_sv(r: &mut Reader) -> CResult<Vec<(u32, u32)>> {
    let count = r.read_varint()? as usize;
    if count > MAX_SV_ENTRIES {
        return limit();
    }
    let mut out = Vec::with_capacity(count);
    let mut prev_actor: u32 = 0;
    for _ in 0..count {
        let actor = r.read_varint()?;
        let clock = r.read_varint()?;
        if actor <= prev_actor || clock == 0 {
            return bad();
        }
        prev_actor = actor;
        out.push((actor, clock));
    }
    Ok(out)
}

fn envelope_kind(bytes: &[u8]) -> CResult<u8> {
    if bytes.len() < 6 {
        return bad();
    }
    if &bytes[0..4] != b"GPCR" {
        return bad();
    }
    if bytes[4] != GPCR_FORMAT_VERSION as u8 {
        return bad();
    }
    match bytes[5] {
        1 | 2 | 3 | 4 => Ok(bytes[5]),
        _ => bad(),
    }
}

fn wrap_envelope(kind: u8, payload: Vec<u8>) -> Vec<u8> {
    let mut out = Vec::with_capacity(6 + payload.len());
    out.extend_from_slice(b"GPCR");
    out.push(GPCR_FORMAT_VERSION as u8);
    out.push(kind);
    out.extend_from_slice(&payload);
    out
}

fn encode_sv_envelope(sv: &[(u32, u32)]) -> CResult<Vec<u8>> {
    let mut w = Writer::new(32);
    write_sv(&mut w, sv)?;
    if w.buf.len() + 6 > MAX_SV_BYTES {
        return limit();
    }
    Ok(wrap_envelope(3, w.buf))
}

fn decode_sv_envelope(bytes: &[u8]) -> CResult<Vec<(u32, u32)>> {
    if bytes.len() > MAX_SV_BYTES {
        return limit();
    }
    if envelope_kind(bytes)? != 3 {
        return bad();
    }
    let mut r = Reader::new(&bytes[6..]);
    let sv = read_sv(&mut r)?;
    r.expect_end()?;
    Ok(sv)
}

fn encode_state_like(
    kind: u8,
    sv: &[(u32, u32)],
    runs: &[RunNode],
    pending_deletes: &[DelRange],
    pending_inserts: &[RunNode],
) -> CResult<Vec<u8>> {
    if runs.len() > MAX_RUNS || pending_inserts.len() > MAX_PENDING || pending_deletes.len() > MAX_PENDING
    {
        return limit();
    }
    let mut w = Writer::new(256);
    write_sv(&mut w, sv)?;
    let compress_deleted = kind == 4;
    let max_run_text = MAX_STATE_BYTES;
    w.write_varint(runs.len() as u32);
    for run in runs {
        write_run(&mut w, run, compress_deleted, max_run_text)?;
    }
    w.write_varint(pending_deletes.len() as u32);
    for range in pending_deletes {
        write_range(&mut w, range)?;
    }
    w.write_varint(pending_inserts.len() as u32);
    for run in pending_inserts {
        write_run(&mut w, run, false, MAX_DELTA_BYTES)?;
    }
    if w.buf.len() + 6 > MAX_STATE_BYTES {
        return limit();
    }
    Ok(wrap_envelope(kind, w.buf))
}

fn decode_state_like(bytes: &[u8]) -> CResult<(u8, StatePayload)> {
    if bytes.len() > MAX_STATE_BYTES {
        return limit();
    }
    let kind = envelope_kind(bytes)?;
    if kind != 1 && kind != 4 {
        return bad();
    }
    let mut r = Reader::new(&bytes[6..]);
    let sv = read_sv(&mut r)?;
    let run_count = r.read_varint()? as usize;
    if run_count > MAX_RUNS {
        return limit();
    }
    let mut compact_budget = MAX_COMPACT_TOMBSTONE_LEN;
    let mut runs = Vec::with_capacity(run_count.min(4096));
    for _ in 0..run_count {
        let run = read_run(&mut r, true, kind == 4, &mut compact_budget)?;
        runs.push(run);
    }
    let pd_count = r.read_varint()? as usize;
    if pd_count > MAX_PENDING {
        return limit();
    }
    let mut pending_deletes = Vec::with_capacity(pd_count.min(4096));
    for _ in 0..pd_count {
        pending_deletes.push(read_range(&mut r)?);
    }
    let pi_count = r.read_varint()? as usize;
    if pi_count > MAX_PENDING {
        return limit();
    }
    let mut pending_inserts = Vec::with_capacity(pi_count.min(4096));
    for _ in 0..pi_count {
        pending_inserts.push(read_run(&mut r, true, false, &mut compact_budget)?);
    }
    r.expect_end()?;
    Ok((
        kind,
        StatePayload {
            sv,
            runs,
            pending_deletes,
            pending_inserts,
        },
    ))
}

fn encode_delta_envelope(payload: &DeltaPayload) -> CResult<Vec<u8>> {
    if payload.inserts.len() > MAX_RUNS || payload.deletes.len() > MAX_PENDING {
        return limit();
    }
    let mut w = Writer::new(64);
    w.write_varint(payload.inserts.len() as u32);
    for run in &payload.inserts {
        write_run(&mut w, run, false, MAX_DELTA_BYTES)?;
    }
    w.write_varint(payload.deletes.len() as u32);
    for range in &payload.deletes {
        write_range(&mut w, range)?;
    }
    if w.buf.len() + 6 > MAX_DELTA_BYTES {
        return limit();
    }
    Ok(wrap_envelope(2, w.buf))
}

fn decode_delta_envelope(bytes: &[u8]) -> CResult<DeltaPayload> {
    if bytes.len() > MAX_DELTA_BYTES {
        return limit();
    }
    if envelope_kind(bytes)? != 2 {
        return bad();
    }
    let mut r = Reader::new(&bytes[6..]);
    let insert_count = r.read_varint()? as usize;
    if insert_count > MAX_RUNS {
        return limit();
    }
    let mut inserts = Vec::with_capacity(insert_count.min(4096));
    let mut no_compact = 0usize;
    for _ in 0..insert_count {
        inserts.push(read_run(&mut r, false, false, &mut no_compact)?);
    }
    let delete_count = r.read_varint()? as usize;
    if delete_count > MAX_PENDING {
        return limit();
    }
    let mut deletes = Vec::with_capacity(delete_count.min(4096));
    for _ in 0..delete_count {
        deletes.push(read_range(&mut r)?);
    }
    r.expect_end()?;
    Ok(DeltaPayload { inserts, deletes })
}

fn normalize_ranges(mut ranges: Vec<DelRange>) -> Vec<DelRange> {
    if ranges.is_empty() {
        return ranges;
    }
    ranges.sort_by(|a, b| {
        if a.actor != b.actor {
            a.actor.cmp(&b.actor)
        } else if a.start != b.start {
            a.start.cmp(&b.start)
        } else {
            a.end.cmp(&b.end)
        }
    });
    let mut out: Vec<DelRange> = Vec::with_capacity(ranges.len());
    for r in ranges {
        if let Some(prev) = out.last_mut() {
            let adjacent_limit = prev.end.saturating_add(1);
            if prev.actor == r.actor && r.start <= adjacent_limit {
                if r.end > prev.end {
                    prev.end = r.end;
                }
                continue;
            }
        }
        out.push(r);
    }
    out
}

fn interval_add_counted(
    map: &mut BTreeMap<u32, u32>,
    start: u32,
    end: u32,
) -> (usize, usize) {
    // Returns (removed_count, inserted_count=1) so caller maintains exact interval count in O(log M).
    let mut s = start;
    let mut e = end;
    let mut removed = 0usize;
    if let Some((&ps, &pe)) = map.range(..=start).next_back() {
        if pe.saturating_add(1) >= s {
            s = ps;
            if pe > e {
                e = pe;
            }
            map.remove(&ps);
            removed += 1;
        }
    }
    while let Some((&ns, &ne)) = map.range(s..=e.saturating_add(1)).next() {
        map.remove(&ns);
        removed += 1;
        if ne > e {
            e = ne;
        }
    }
    map.insert(s, e);
    (removed, 1)
}

fn interval_any_overlap(map: &BTreeMap<u32, u32>, start: u32, end: u32) -> bool {
    if start > end {
        return false;
    }
    if let Some((_, &pe)) = map.range(..=start).next_back() {
        if pe >= start {
            return true;
        }
    }
    map.range(start..=end).next().is_some()
}

fn interval_any_adjacent_or_overlap(map: &BTreeMap<u32, u32>, start: u32, end: u32) -> bool {
    if start > end {
        return false;
    }
    let lo = start.saturating_sub(1);
    let hi = end.saturating_add(1);
    if let Some((_, &pe)) = map.range(..=start).next_back() {
        if pe >= lo {
            return true;
        }
    }
    map.range(start..=hi).next().is_some()
}

fn interval_remove_counted(
    map: &mut BTreeMap<u32, u32>,
    start: u32,
    end: u32,
) -> (Vec<(u32, u32)>, isize) {
    // Returns (overlapping_subranges, delta_interval_count).
    let mut overlaps: Vec<(u32, u32)> = Vec::new();
    let mut to_remove: Vec<(u32, u32)> = Vec::new();
    if let Some((&ps, &pe)) = map.range(..=start).next_back() {
        if pe >= start {
            to_remove.push((ps, pe));
        }
    }
    for (&ns, &ne) in map.range(start..=end) {
        if to_remove.last().map_or(true, |&(ls, _)| ls != ns) {
            to_remove.push((ns, ne));
        }
    }
    let mut delta: isize = 0;
    for (rs, re) in to_remove {
        map.remove(&rs);
        delta -= 1;
        let lo = start.max(rs);
        let hi = end.min(re);
        if lo <= hi {
            overlaps.push((lo, hi));
        }
        if rs < start {
            map.insert(rs, start - 1);
            delta += 1;
        }
        if re > end {
            map.insert(end + 1, re);
            delta += 1;
        }
    }
    (overlaps, delta)
}

fn split_at_cp_in_place(text: &mut String, offset: usize) -> String {
    if offset == 0 {
        return std::mem::take(text);
    }
    let byte_idx = if text.is_ascii() {
        offset.min(text.len())
    } else {
        text.char_indices()
            .nth(offset)
            .map_or(text.len(), |(i, _)| i)
    };
    text.split_off(byte_idx)
}

/* --------------------------------- RGA ---------------------------------- */

const NONE: usize = usize::MAX;

#[derive(Clone)]
struct ArenaNode {
    run: RunNode,
    prev: usize,
    next: usize,
    alive: bool,
}

#[derive(Clone)]
struct Doc {
    nodes: Vec<ArenaNode>,
    head: usize,
    tail: usize,
    run_count: usize,
    id_index: BTreeMap<u32, BTreeMap<u32, usize>>,
    last_insert_hint: Option<(Option<Id>, usize, Id)>,
    hot_minima: Option<(Option<Id>, BTreeMap<(u32, u32), usize>)>,
    same_origin_streak: (Option<Id>, u32),
    pending_inserts: Vec<Option<RunNode>>,
    pending_insert_count: usize,
    pending_by_actor: BTreeMap<u32, BTreeMap<u32, usize>>,
    pending_by_origin: BTreeMap<Option<(u32, u32)>, Vec<usize>>,
    pending_deletes: BTreeMap<u32, BTreeMap<u32, u32>>,
    pending_delete_count: usize,
    seen: BTreeMap<u32, BTreeMap<u32, u32>>,
    sv: BTreeMap<u32, u32>,
    live_len: usize,
}

impl Doc {
    fn new() -> Self {
        Doc {
            nodes: Vec::new(),
            head: NONE,
            tail: NONE,
            run_count: 0,
            id_index: BTreeMap::new(),
            last_insert_hint: None,
            hot_minima: None,
            same_origin_streak: (None, 0),
            pending_inserts: Vec::new(),
            pending_insert_count: 0,
            pending_by_actor: BTreeMap::new(),
            pending_by_origin: BTreeMap::new(),
            pending_deletes: BTreeMap::new(),
            pending_delete_count: 0,
            seen: BTreeMap::new(),
            sv: BTreeMap::new(),
            live_len: 0,
        }
    }

    fn insert_pending_slot(&mut self, node: RunNode) {
        let slot = self.pending_inserts.len();
        let actor = node.actor;
        let start = node.start;
        let orig_key = node.origin.map(|o| (o.actor, o.clock));
        self.pending_inserts.push(Some(node));
        self.pending_insert_count += 1;
        self.pending_by_actor
            .entry(actor)
            .or_default()
            .insert(start, slot);
        self.pending_by_origin
            .entry(orig_key)
            .or_default()
            .push(slot);
    }

    fn remove_pending_slot(&mut self, slot: usize) -> Option<RunNode> {
        let node = self.pending_inserts[slot].take()?;
        self.pending_insert_count -= 1;
        let empty = if let Some(map) = self.pending_by_actor.get_mut(&node.actor) {
            map.remove(&node.start);
            map.is_empty()
        } else {
            false
        };
        if empty {
            self.pending_by_actor.remove(&node.actor);
        }
        Some(node)
    }

    fn pending_deletes_vec(&self) -> Vec<DelRange> {
        let mut out: Vec<DelRange> = Vec::with_capacity(self.pending_delete_count);
        for (&actor, map) in &self.pending_deletes {
            for (&start, &end) in map {
                out.push(DelRange { actor, start, end });
            }
        }
        out
    }

    fn alloc_node(&mut self, run: RunNode) -> usize {
        let idx = self.nodes.len();
        self.nodes.push(ArenaNode {
            run,
            prev: NONE,
            next: NONE,
            alive: true,
        });
        idx
    }

    fn index_insert(&mut self, idx: usize) {
        let actor = self.nodes[idx].run.actor;
        let start = self.nodes[idx].run.start;
        self.id_index.entry(actor).or_default().insert(start, idx);
    }

    fn index_remove(&mut self, actor: u32, start: u32) {
        let empty = if let Some(map) = self.id_index.get_mut(&actor) {
            map.remove(&start);
            map.is_empty()
        } else {
            false
        };
        if empty {
            self.id_index.remove(&actor);
        }
    }

    fn link_at_tail(&mut self, idx: usize) {
        self.nodes[idx].prev = self.tail;
        self.nodes[idx].next = NONE;
        if self.tail != NONE {
            self.nodes[self.tail].next = idx;
        } else {
            self.head = idx;
        }
        self.tail = idx;
    }

    fn link_before(&mut self, target: usize, idx: usize) {
        let p = self.nodes[target].prev;
        self.nodes[idx].prev = p;
        self.nodes[idx].next = target;
        self.nodes[target].prev = idx;
        if p != NONE {
            self.nodes[p].next = idx;
        } else {
            self.head = idx;
        }
    }

    fn link_after(&mut self, prev: usize, idx: usize) {
        let n = self.nodes[prev].next;
        self.nodes[idx].prev = prev;
        self.nodes[idx].next = n;
        self.nodes[prev].next = idx;
        if n != NONE {
            self.nodes[n].prev = idx;
        } else {
            self.tail = idx;
        }
    }

    fn unlink(&mut self, idx: usize) {
        let p = self.nodes[idx].prev;
        let n = self.nodes[idx].next;
        if p != NONE {
            self.nodes[p].next = n;
        } else {
            self.head = n;
        }
        if n != NONE {
            self.nodes[n].prev = p;
        } else {
            self.tail = p;
        }
        self.nodes[idx].prev = NONE;
        self.nodes[idx].next = NONE;
        self.nodes[idx].alive = false;
        self.run_count -= 1;
        self.last_insert_hint = None;
        self.hot_minima = None;
    }

    fn split_node_at(&mut self, idx: usize, left_len: u32) -> usize {
        self.last_insert_hint = None;
        self.hot_minima = None;
        let (actor, right_start, right_len, deleted, origin_after_left, right_text) = {
            let node = &mut self.nodes[idx].run;
            let rt = if node.deleted {
                String::new()
            } else {
                split_at_cp_in_place(&mut node.text, left_len as usize)
            };
            let rs = node.start + left_len;
            let rl = node.len - left_len;
            let orig = Some(Id {
                actor: node.actor,
                clock: node.start + left_len - 1,
            });
            node.len = left_len;
            (node.actor, rs, rl, node.deleted, orig, rt)
        };
        let right_idx = self.alloc_node(RunNode {
            actor,
            start: right_start,
            origin: origin_after_left,
            text: right_text,
            len: right_len,
            deleted,
        });
        self.link_after(idx, right_idx);
        self.index_insert(right_idx);
        self.run_count += 1;
        right_idx
    }

    fn add_seen_range(&mut self, actor: u32, start: u32, end: u32) {
        if start > end {
            return;
        }
        let map = self.seen.entry(actor).or_default();
        interval_add_counted(map, start, end);
        let frontier = match map.get(&1) {
            Some(&fe) => fe,
            None => 0,
        };
        if frontier > 0 {
            self.sv.insert(actor, frontier);
        } else {
            self.sv.remove(&actor);
        }
    }

    fn max_seen_clock(&self, actor: u32) -> u32 {
        let seen_max = self
            .seen
            .get(&actor)
            .and_then(|m| m.values().next_back().copied())
            .unwrap_or(0);
        let pend_max = self
            .pending_by_actor
            .get(&actor)
            .and_then(|m| m.values().next_back())
            .and_then(|&slot| self.pending_inserts[slot].as_ref())
            .map_or(0, |p| p.end());
        seen_max.max(pend_max)
    }

    fn is_seen_clock(&self, actor: u32, clock: u32) -> bool {
        self.seen
            .get(&actor)
            .and_then(|m| m.range(..=clock).next_back())
            .map_or(false, |(_, &e)| clock <= e)
    }

    fn range_all_seen(&self, actor: u32, start: u32, end: u32) -> bool {
        if start > end {
            return true;
        }
        self.seen
            .get(&actor)
            .and_then(|m| m.range(..=start).next_back())
            .map_or(false, |(_, &e)| e >= end)
    }

    fn prune_seen_pending_inserts(&mut self) {
        if self.pending_insert_count == 0 {
            return;
        }
        let mut to_remove: Vec<usize> = Vec::new();
        for map in self.pending_by_actor.values() {
            for &slot in map.values() {
                if let Some(p) = &self.pending_inserts[slot] {
                    if self.range_all_seen(p.actor, p.start, p.end()) {
                        to_remove.push(slot);
                    }
                }
            }
        }
        for slot in to_remove {
            self.remove_pending_slot(slot);
        }
    }

    fn range_any_seen(&self, actor: u32, start: u32, end: u32) -> bool {
        match self.seen.get(&actor) {
            Some(m) => {
                if start > end {
                    return false;
                }
                if let Some((_, &pe)) = m.range(..=start).next_back() {
                    if pe >= start {
                        return true;
                    }
                }
                m.range(start..=end).next().is_some()
            }
            None => false,
        }
    }

    fn apply_pending_insert_wire(
        &mut self,
        actor: u32,
        start_clock: u32,
        origin: Option<Id>,
        text: &str,
        full_len: u32,
        deleted: bool,
    ) -> CResult<()> {
        if actor == 0 || start_clock == 0 {
            return bad();
        }
        if full_len == 0 {
            return Ok(());
        }
        if (start_clock as u64) + (full_len as u64) - 1 > u32::MAX as u64 {
            return limit();
        }
        let end_clock = start_clock + full_len - 1;
        if self.range_all_seen(actor, start_clock, end_clock) {
            return Ok(());
        }
        let resolvable = match origin {
            None => true,
            Some(orig) => self.find_id(orig).is_some(),
        };
        if resolvable {
            return self.apply_insert_wire(actor, start_clock, origin, text, full_len, deleted);
        }
        if self.has_active_pending_insert_overlap(actor, start_clock, end_clock) {
            return Ok(());
        }
        if self.pending_insert_count >= MAX_PENDING {
            self.prune_seen_pending_inserts();
            if self.pending_insert_count >= MAX_PENDING {
                return limit();
            }
        }
        self.insert_pending_slot(RunNode {
            actor,
            start: start_clock,
            origin,
            text: if deleted { String::new() } else { text.to_string() },
            len: full_len,
            deleted,
        });
        Ok(())
    }

    fn from_state_bytes(bytes: &[u8]) -> CResult<Self> {
        let (kind, payload) = decode_state_like(bytes)?;
        let mut doc = Doc::new();
        let mut batch_deletes: Vec<DelRange> = Vec::new();
        for run in &payload.runs {
            doc.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.len, run.deleted)?;
            if run.deleted {
                batch_deletes.push(DelRange {
                    actor: run.actor,
                    start: run.start,
                    end: run.end(),
                });
            }
        }
        if !batch_deletes.is_empty() {
            doc.apply_delete_ranges_batch(&batch_deletes)?;
            batch_deletes.clear();
        }
        for range in &payload.pending_deletes {
            doc.add_pending_delete(range.actor, range.start, range.end)?;
        }
        for run in &payload.pending_inserts {
            doc.apply_pending_insert_wire(run.actor, run.start, run.origin, &run.text, run.len, run.deleted)?;
            if run.deleted {
                batch_deletes.push(DelRange {
                    actor: run.actor,
                    start: run.start,
                    end: run.end(),
                });
            }
        }
        if !batch_deletes.is_empty() {
            doc.prune_seen_pending_inserts();
            doc.apply_delete_ranges_batch(&batch_deletes)?;
        }
        for &(actor, clock) in &payload.sv {
            if clock > 0 {
                doc.add_seen_range(actor, 1, clock);
            }
        }
        let _ = kind;
        doc.finalize()?;
        for map in doc.pending_by_actor.values() {
            for &slot in map.values() {
                if let Some(p) = &doc.pending_inserts[slot] {
                    if p.deleted && p.len as usize > MAX_DELTA_BYTES {
                        return limit();
                    }
                }
            }
        }
        Ok(doc)
    }

    fn sv_entries(&self) -> Vec<(u32, u32)> {
        self.sv
            .iter()
            .filter(|(_, clock)| **clock > 0)
            .map(|(a, c)| (*a, *c))
            .collect()
    }

    fn node_to_wire(n: &RunNode) -> RunNode {
        RunNode {
            actor: n.actor,
            start: n.start,
            origin: n.origin,
            text: if n.deleted {
                String::new()
            } else {
                n.text.clone()
            },
            len: n.len,
            deleted: n.deleted,
        }
    }

    fn to_state_payload(&mut self) -> CResult<StatePayload> {
        self.finalize()?;
        let mut pending_inserts: Vec<RunNode> = Vec::with_capacity(self.pending_insert_count);
        for map in self.pending_by_actor.values() {
            for &slot in map.values() {
                if let Some(node) = &self.pending_inserts[slot] {
                    pending_inserts.push(Self::node_to_wire(node));
                }
            }
        }
        pending_inserts.sort_by(|a, b| {
            let c = cmp_ids(a.actor, a.start, b.actor, b.start);
            if c < 0 {
                std::cmp::Ordering::Less
            } else if c > 0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        let mut runs: Vec<RunNode> = Vec::with_capacity(self.run_count);
        let mut idx = self.head;
        while idx != NONE {
            runs.push(Self::node_to_wire(&self.nodes[idx].run));
            idx = self.nodes[idx].next;
        }
        Ok(StatePayload {
            sv: self.sv_entries(),
            runs,
            pending_deletes: self.pending_deletes_vec(),
            pending_inserts,
        })
    }

    fn to_checkpoint_payload(&mut self) -> CResult<StatePayload> {
        self.finalize()?;
        self.canonicalize();
        self.to_state_payload()
    }

    fn encode_state(&mut self) -> CResult<Vec<u8>> {
        self.finalize()?;
        let p = self.to_state_payload()?;
        encode_state_like(1, &p.sv, &p.runs, &p.pending_deletes, &p.pending_inserts)
    }

    fn encode_checkpoint(&mut self) -> CResult<Vec<u8>> {
        let p = self.to_checkpoint_payload()?;
        encode_state_like(4, &p.sv, &p.runs, &p.pending_deletes, &p.pending_inserts)
    }

    fn apply_update(&mut self, bytes: &[u8]) -> CResult<()> {
        let kind = envelope_kind(bytes)?;
        if kind == 2 {
            let payload = decode_delta_envelope(bytes)?;
            for run in &payload.inserts {
                self.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.len, false)?;
            }
            if !payload.deletes.is_empty() {
                self.prune_seen_pending_inserts();
                self.apply_delete_ranges_batch(&payload.deletes)?;
            }
            self.finalize()?;
            Ok(())
        } else if kind == 1 || kind == 4 {
            let (kind_now, payload) = decode_state_like(bytes)?;
            let is_checkpoint = kind_now == 4;
            let mut batch_deletes: Vec<DelRange> = Vec::new();
            for run in &payload.runs {
                self.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.len, run.deleted)?;
                if run.deleted {
                    batch_deletes.push(DelRange {
                        actor: run.actor,
                        start: run.start,
                        end: run.end(),
                    });
                }
            }
            if !payload.pending_deletes.is_empty() {
                batch_deletes.extend(payload.pending_deletes.iter().copied());
            }
            for run in &payload.pending_inserts {
                self.apply_pending_insert_wire(run.actor, run.start, run.origin, &run.text, run.len, run.deleted)?;
                if run.deleted {
                    batch_deletes.push(DelRange {
                        actor: run.actor,
                        start: run.start,
                        end: run.end(),
                    });
                }
            }
            if !batch_deletes.is_empty() {
                self.prune_seen_pending_inserts();
                self.apply_delete_ranges_batch(&batch_deletes)?;
            }
            if is_checkpoint {
                for range in &payload.pending_deletes {
                    self.add_pending_delete(range.actor, range.start, range.end)?;
                }
            }
            for &(actor, clock) in &payload.sv {
                if clock > 0 {
                    self.add_seen_range(actor, 1, clock);
                }
            }
            self.finalize()?;
            for map in self.pending_by_actor.values() {
                for &slot in map.values() {
                    if let Some(p) = &self.pending_inserts[slot] {
                        if p.deleted && p.len as usize > MAX_DELTA_BYTES {
                            return limit();
                        }
                    }
                }
            }
            Ok(())
        } else {
            bad()
        }
    }

    fn encode_delta_since(&mut self, remote_sv: &[(u32, u32)]) -> CResult<Vec<u8>> {
        self.finalize()?;
        let mut remote: BTreeMap<u32, u32> = BTreeMap::new();
        for &(actor, clock) in remote_sv {
            remote.insert(actor, clock);
        }
        let mut inserts: Vec<RunNode> = Vec::new();
        let mut deletes: Vec<DelRange> = Vec::new();
        let mut cur_idx = self.head;
        while cur_idx != NONE {
            let node = &self.nodes[cur_idx].run;
            cur_idx = self.nodes[cur_idx].next;
            let r = *remote.get(&node.actor).unwrap_or(&0);
            let end = node.end();
            if node.deleted {
                deletes.push(DelRange {
                    actor: node.actor,
                    start: node.start,
                    end,
                });
            }
            if end <= r {
                continue;
            }
            let mut start = node.start;
            let mut origin = node.origin;
            let mut len = node.len;
            let text = if node.deleted {
                if start <= r {
                    let trim = r - start + 1;
                    len = len.saturating_sub(trim);
                    start = r + 1;
                    origin = Some(Id {
                        actor: node.actor,
                        clock: r,
                    });
                }
                if len as usize > MAX_DELTA_BYTES {
                    return limit();
                }
                "x".repeat(len as usize)
            } else {
                let mut t = node.text.clone();
                if start <= r {
                    let trim = (r - start + 1) as usize;
                    t = slice_cp(&t, trim, None);
                    start = r + 1;
                    origin = Some(Id {
                        actor: node.actor,
                        clock: r,
                    });
                }
                len = cp_len(&t) as u32;
                t
            };
            inserts.push(RunNode {
                actor: node.actor,
                start,
                origin,
                text,
                len,
                deleted: false,
            });
        }
        for map in self.pending_by_actor.values() {
            for &slot in map.values() {
                let Some(node) = &self.pending_inserts[slot] else {
                    continue;
                };
                let r = *remote.get(&node.actor).unwrap_or(&0);
                let end = node.end();
                if end <= r {
                    continue;
                }
                let mut start = node.start;
                let mut origin = node.origin;
                let mut len = node.len;
                let text = if node.deleted {
                    if start <= r {
                        let trim = r - start + 1;
                        len = len.saturating_sub(trim);
                        start = r + 1;
                        origin = Some(Id {
                            actor: node.actor,
                            clock: r,
                        });
                    }
                    if len as usize > MAX_DELTA_BYTES {
                        return limit();
                    }
                    "x".repeat(len as usize)
                } else {
                    let mut t = node.text.clone();
                    if start <= r {
                        let trim = (r - start + 1) as usize;
                        t = slice_cp(&t, trim, None);
                        start = r + 1;
                        origin = Some(Id {
                            actor: node.actor,
                            clock: r,
                        });
                    }
                    len = cp_len(&t) as u32;
                    t
                };
                inserts.push(RunNode {
                    actor: node.actor,
                    start,
                    origin,
                    text,
                    len,
                    deleted: false,
                });
                if node.deleted {
                    deletes.push(DelRange {
                        actor: node.actor,
                        start: node.start,
                        end,
                    });
                }
            }
        }
        for (&actor, map) in &self.pending_deletes {
            for (&start, &end) in map {
                deletes.push(DelRange { actor, start, end });
            }
        }
        inserts.sort_by(|a, b| {
            let c = cmp_ids(a.actor, a.start, b.actor, b.start);
            if c < 0 {
                std::cmp::Ordering::Less
            } else if c > 0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        let payload = DeltaPayload {
            inserts,
            deletes: normalize_ranges(deletes),
        };
        encode_delta_envelope(&payload)
    }

    fn project_text(&self) -> String {
        let mut out = String::new();
        let mut idx = self.head;
        while idx != NONE {
            let node = &self.nodes[idx].run;
            if !node.deleted {
                out.push_str(&node.text);
            }
            idx = self.nodes[idx].next;
        }
        out
    }

    fn find_id(&self, id: Id) -> Option<(usize, u32)> {
        let map = self.id_index.get(&id.actor)?;
        let (_, &idx) = map.range(..=id.clock).next_back()?;
        let node = &self.nodes[idx];
        if node.alive && id.clock >= node.run.start && id.clock <= node.run.end() {
            return Some((idx, id.clock - node.run.start));
        }
        None
    }

    fn apply_insert_wire(
        &mut self,
        actor: u32,
        start_clock: u32,
        origin: Option<Id>,
        text: &str,
        full_len: u32,
        deleted: bool,
    ) -> CResult<()> {
        if actor == 0 || start_clock == 0 {
            return bad();
        }
        if full_len == 0 {
            return Ok(());
        }
        if (start_clock as u64) + (full_len as u64) - 1 > u32::MAX as u64 {
            return limit();
        }

        let mut chunks: Vec<(u32, String, Option<Id>, u32)> = Vec::new();
        if !self.range_any_seen(actor, start_clock, start_clock + full_len - 1) {
            chunks.push((
                start_clock,
                if deleted { String::new() } else { text.to_string() },
                origin,
                full_len,
            ));
        } else {
            let chars: Option<Vec<char>> = if deleted {
                None
            } else {
                Some(text.chars().collect())
            };
            let mut pos = 0usize;
            while pos < full_len as usize {
                let clock = start_clock + pos as u32;
                if self.is_seen_clock(actor, clock) {
                    pos += 1;
                    continue;
                }
                let mut run_end = pos;
                while run_end < full_len as usize
                    && !self.is_seen_clock(actor, start_clock + run_end as u32)
                {
                    run_end += 1;
                }
                let chunk_start = start_clock + pos as u32;
                let chunk_origin = if pos == 0 {
                    origin
                } else {
                    Some(Id {
                        actor,
                        clock: start_clock + pos as u32 - 1,
                    })
                };
                let chunk_text = match &chars {
                    Some(c) => c[pos..run_end].iter().collect(),
                    None => String::new(),
                };
                chunks.push((
                    chunk_start,
                    chunk_text,
                    chunk_origin,
                    (run_end - pos) as u32,
                ));
                pos = run_end;
            }
        }

        for (chunk_start, chunk_text, chunk_origin, chunk_len) in chunks {
            let end_clock = chunk_start + chunk_len - 1;
            if let Some(orig) = chunk_origin {
                if let Some((idx, off)) = self.find_id(orig) {
                    let node = RunNode {
                        actor,
                        start: chunk_start,
                        origin: Some(orig),
                        text: chunk_text,
                        len: chunk_len,
                        deleted,
                    };
                    self.insert_node_after(orig, idx, off, node)?;
                } else {
                    if self.has_active_pending_insert_overlap(actor, chunk_start, end_clock) {
                        continue;
                    }
                    if self.pending_insert_count >= MAX_PENDING {
                        self.prune_seen_pending_inserts();
                        if self.pending_insert_count >= MAX_PENDING {
                            return limit();
                        }
                    }
                    self.insert_pending_slot(RunNode {
                        actor,
                        start: chunk_start,
                        origin: Some(orig),
                        text: chunk_text,
                        len: chunk_len,
                        deleted,
                    });
                    continue;
                }
            } else {
                let node = RunNode {
                    actor,
                    start: chunk_start,
                    origin: None,
                    text: chunk_text,
                    len: chunk_len,
                    deleted,
                };
                self.insert_node_at_start(node)?;
            }
            self.add_seen_range(actor, chunk_start, end_clock);
            if !deleted {
                self.live_len += chunk_len as usize;
            }
            self.apply_pending_deletes_to_new_range(actor, chunk_start, end_clock)?;
        }
        Ok(())
    }

    fn has_active_pending_insert_overlap(&mut self, actor: u32, start: u32, end: u32) -> bool {
        let mut to_remove: Vec<usize> = Vec::new();
        let mut has_active = false;
        if let Some(map) = self.pending_by_actor.get(&actor) {
            for (_, &slot) in map.range(..=end).rev() {
                if let Some(p) = &self.pending_inserts[slot] {
                    if p.end() < start {
                        break;
                    }
                    if self.range_all_seen(p.actor, p.start, p.end()) {
                        to_remove.push(slot);
                    } else {
                        has_active = true;
                        break;
                    }
                }
            }
        }
        for slot in to_remove {
            self.remove_pending_slot(slot);
        }
        has_active
    }

    fn rebuild_hot_minima(&mut self, origin_key: Option<Id>, start_cur: usize) {
        let mut map = BTreeMap::new();
        let mut running_min: Option<(u32, u32)> = None;
        let mut c = start_cur;
        while c != NONE {
            let id = (self.nodes[c].run.actor, self.nodes[c].run.start);
            if running_min.map_or(true, |m| id < m) {
                map.insert(id, c);
                running_min = Some(id);
            }
            c = self.nodes[c].next;
        }
        self.hot_minima = Some((origin_key, map));
    }

    fn insert_node_at_start(&mut self, node: RunNode) -> CResult<()> {
        if self.run_count + 1 > MAX_RUNS {
            return limit();
        }
        let target = (node.actor, node.start);
        if self.same_origin_streak.0 == None {
            self.same_origin_streak.1 = self.same_origin_streak.1.saturating_add(1);
        } else {
            self.same_origin_streak = (None, 1);
            self.hot_minima = None;
        }
        let h_id = Id {
            actor: node.actor,
            clock: node.start,
        };
        if let Some((None, ref map)) = self.hot_minima {
            let cur = map.range(..=target).next_back().map(|(_, &idx)| idx).unwrap_or(NONE);
            let new_idx = self.alloc_node(node);
            if cur != NONE {
                self.link_before(cur, new_idx);
            } else {
                self.link_at_tail(new_idx);
            }
            self.index_insert(new_idx);
            self.run_count += 1;
            if let Some((None, ref mut map_mut)) = self.hot_minima {
                map_mut.insert(target, new_idx);
            }
            self.last_insert_hint = Some((None, new_idx, h_id));
            return Ok(());
        }
        let mut cur = match self.last_insert_hint {
            Some((None, h_idx, h_id))
                if h_idx < self.nodes.len()
                    && self.nodes[h_idx].alive
                    && cmp_ids(h_id.actor, h_id.clock, node.actor, node.start) > 0 =>
            {
                self.nodes[h_idx].next
            }
            _ => self.head,
        };
        let mut steps = 0usize;
        while cur != NONE {
            let next = &self.nodes[cur].run;
            if cmp_ids(next.actor, next.start, node.actor, node.start) > 0 {
                cur = self.nodes[cur].next;
                steps += 1;
            } else {
                break;
            }
        }
        let new_idx = self.alloc_node(node);
        if cur != NONE {
            self.link_before(cur, new_idx);
        } else {
            self.link_at_tail(new_idx);
        }
        self.index_insert(new_idx);
        self.run_count += 1;
        self.last_insert_hint = Some((None, new_idx, h_id));
        if self.same_origin_streak.1 >= 2 && steps >= 16 {
            let start_cur = self.head;
            self.rebuild_hot_minima(None, start_cur);
        }
        Ok(())
    }

    fn insert_node_after(
        &mut self,
        origin: Id,
        origin_index: usize,
        origin_offset: u32,
        node: RunNode,
    ) -> CResult<()> {
        let will_split = origin_offset + 1 < self.nodes[origin_index].run.len;
        if self.run_count + (if will_split { 2 } else { 1 }) > MAX_RUNS {
            return limit();
        }
        if will_split {
            self.split_node_at(origin_index, origin_offset + 1);
        }
        let origin_key = Some(origin);
        let target = (node.actor, node.start);
        if self.same_origin_streak.0 == origin_key {
            self.same_origin_streak.1 = self.same_origin_streak.1.saturating_add(1);
        } else {
            self.same_origin_streak = (origin_key, 1);
            self.hot_minima = None;
        }
        let h_id = Id {
            actor: node.actor,
            clock: node.start,
        };
        if !will_split {
            if let Some((cached_orig, ref map)) = self.hot_minima {
                if cached_orig == origin_key {
                    let cur = map.range(..=target).next_back().map(|(_, &idx)| idx).unwrap_or(NONE);
                    let new_idx = self.alloc_node(node);
                    if cur != NONE {
                        self.link_before(cur, new_idx);
                    } else {
                        self.link_at_tail(new_idx);
                    }
                    self.index_insert(new_idx);
                    self.run_count += 1;
                    if let Some((Some(_), ref mut map_mut)) = self.hot_minima {
                        map_mut.insert(target, new_idx);
                    }
                    self.last_insert_hint = Some((origin_key, new_idx, h_id));
                    return Ok(());
                }
            }
        }
        let mut cur = match self.last_insert_hint {
            Some((Some(h_orig), h_idx, h_id))
                if h_orig == origin
                    && !will_split
                    && h_idx < self.nodes.len()
                    && self.nodes[h_idx].alive
                    && cmp_ids(h_id.actor, h_id.clock, node.actor, node.start) > 0 =>
            {
                self.nodes[h_idx].next
            }
            _ => self.nodes[origin_index].next,
        };
        let mut steps = 0usize;
        while cur != NONE {
            let next = &self.nodes[cur].run;
            if cmp_ids(next.actor, next.start, node.actor, node.start) > 0 {
                cur = self.nodes[cur].next;
                steps += 1;
            } else {
                break;
            }
        }
        let new_idx = self.alloc_node(node);
        if cur != NONE {
            self.link_before(cur, new_idx);
        } else {
            self.link_at_tail(new_idx);
        }
        self.index_insert(new_idx);
        self.run_count += 1;
        self.last_insert_hint = Some((origin_key, new_idx, h_id));
        if !will_split && self.same_origin_streak.1 >= 2 && steps >= 16 {
            let start_cur = self.nodes[origin_index].next;
            self.rebuild_hot_minima(origin_key, start_cur);
        }
        Ok(())
    }

    fn insert_node_resolved(&mut self, node: RunNode) -> CResult<()> {
        if let Some(orig) = node.origin {
            if let Some((idx, off)) = self.find_id(orig) {
                self.insert_node_after(orig, idx, off, node.clone())?;
            } else {
                return bad();
            }
        } else {
            self.insert_node_at_start(node.clone())?;
        }
        self.add_seen_range(node.actor, node.start, node.end());
        if !node.deleted {
            self.live_len += node.len as usize;
        }
        self.apply_pending_deletes_to_new_range(node.actor, node.start, node.end())?;
        Ok(())
    }

    fn add_pending_delete(&mut self, actor: u32, start: u32, end: u32) -> CResult<()> {
        if start > end {
            return Ok(());
        }
        let merges_existing = self
            .pending_deletes
            .get(&actor)
            .map_or(false, |m| interval_any_adjacent_or_overlap(m, start, end));
        if !merges_existing && self.pending_delete_count >= MAX_PENDING {
            return limit();
        }
        let map = self.pending_deletes.entry(actor).or_default();
        let (removed, inserted) = interval_add_counted(map, start, end);
        self.pending_delete_count = self.pending_delete_count.saturating_sub(removed) + inserted;
        Ok(())
    }

    fn pending_insert_overlaps(&self, actor: u32, start: u32, end: u32) -> Vec<(u32, u32)> {
        let mut out: Vec<(u32, u32)> = Vec::new();
        let Some(map) = self.pending_by_actor.get(&actor) else {
            return out;
        };
        let mut start_key = start;
        if let Some((&k, &slot)) = map.range(..start).next_back() {
            if let Some(p) = &self.pending_inserts[slot] {
                if p.end() >= start {
                    start_key = k;
                }
            }
        }
        for (_, &slot) in map.range(start_key..=end) {
            if let Some(p) = &self.pending_inserts[slot] {
                if p.start <= end && p.end() >= start {
                    out.push((p.start.max(start), p.end().min(end)));
                }
            }
        }
        out
    }

    fn record_uncovered_delete(
        &mut self,
        actor: u32,
        u_start: u32,
        u_end: u32,
        seen: u32,
    ) -> CResult<()> {
        if u_start <= seen {
            let overlaps = self.pending_insert_overlaps(actor, u_start, u_end.min(seen));
            for (ov_s, ov_e) in overlaps {
                self.add_pending_delete(actor, ov_s, ov_e)?;
            }
        }
        if u_end > seen && seen < u32::MAX {
            self.add_pending_delete(actor, u_start.max(seen + 1), u_end)?;
        }
        Ok(())
    }

    fn apply_delete_ranges_batch(&mut self, ranges: &[DelRange]) -> CResult<()> {
        if ranges.is_empty() {
            return Ok(());
        }
        let mut by_actor: BTreeMap<u32, BTreeMap<u32, u32>> = BTreeMap::new();
        for r in ranges {
            if r.start == 0 || r.end < r.start {
                return bad();
            }
            let m = by_actor.entry(r.actor).or_default();
            interval_add_counted(m, r.start, r.end);
        }
        for (actor, map) in by_actor {
            let actor_ranges: Vec<(u32, u32)> = map.into_iter().collect();
            let covered = self.mark_clock_ranges_batch(actor, &actor_ranges)?;
            let seen = *self.sv.get(&actor).unwrap_or(&0);
            let mut ci = 0usize;
            for (r_start, r_end) in actor_ranges {
                while ci < covered.len() && covered[ci].1 < r_start {
                    ci += 1;
                }
                let mut cursor: u64 = r_start as u64;
                let mut k = ci;
                while k < covered.len() && covered[k].0 <= r_end {
                    let (lo, hi) = covered[k];
                    if (lo as u64) > cursor {
                        let u_start = cursor as u32;
                        let u_end = lo - 1;
                        self.record_uncovered_delete(actor, u_start, u_end, seen)?;
                    }
                    let next = (hi as u64) + 1;
                    if next > cursor {
                        cursor = next;
                    }
                    k += 1;
                }
                if (r_end as u64) >= cursor {
                    let u_start = cursor as u32;
                    let u_end = r_end;
                    self.record_uncovered_delete(actor, u_start, u_end, seen)?;
                }
            }
        }
        Ok(())
    }

    fn apply_delete_range(&mut self, actor: u32, start: u32, end: u32) -> CResult<()> {
        self.apply_delete_ranges_batch(&[DelRange { actor, start, end }])
    }

    fn mark_clock_ranges_batch(
        &mut self,
        actor: u32,
        ranges: &[(u32, u32)],
    ) -> CResult<Vec<(u32, u32)>> {
        let mut covered: Vec<(u32, u32)> = Vec::new();
        if self.run_count == 0 || ranges.is_empty() {
            return Ok(covered);
        }
        let Some(map) = self.id_index.get(&actor) else {
            return Ok(covered);
        };
        // Collect per-node sorted disjoint hit intervals in one pass via id_index.
        let mut node_hits: BTreeMap<usize, (u32, Vec<(u32, u32)>)> = BTreeMap::new();
        for &(r_start, r_end) in ranges {
            if r_start > r_end {
                continue;
            }
            if let Some((_, &pidx)) = map.range(..=r_start).next_back() {
                let node = &self.nodes[pidx];
                if node.alive && node.run.end() >= r_start {
                    let lo = r_start.max(node.run.start);
                    let hi = r_end.min(node.run.end());
                    if lo <= hi {
                        let entry = node_hits
                            .entry(node.run.start as usize)
                            .or_insert_with(|| (pidx as u32, Vec::new()));
                        entry.0 = pidx as u32;
                        entry.1.push((lo, hi));
                    }
                }
            }
            for (&ns, &nidx) in map.range(r_start..=r_end) {
                let node = &self.nodes[nidx];
                if !node.alive {
                    continue;
                }
                let lo = r_start.max(ns);
                let hi = r_end.min(node.run.end());
                if lo <= hi {
                    let entry = node_hits
                        .entry(ns as usize)
                        .or_insert_with(|| (nidx as u32, Vec::new()));
                    entry.0 = nidx as u32;
                    if entry.1.last().map_or(true, |&(ls, _)| ls != lo) {
                        entry.1.push((lo, hi));
                    }
                }
            }
        }
        if node_hits.is_empty() {
            return Ok(covered);
        }
        // Pre-compute exact split count across all affected nodes and enforce MAX_RUNS.
        let mut extra_splits = 0usize;
        let mut plans: Vec<(usize, Vec<(u32, u32, bool)>)> = Vec::with_capacity(node_hits.len());
        for (_, (idx_u32, mut hits)) in node_hits {
            let idx = idx_u32 as usize;
            hits.sort_by(|a, b| a.0.cmp(&b.0));
            let mut merged: Vec<(u32, u32)> = Vec::with_capacity(hits.len());
            for (lo, hi) in hits {
                if let Some(prev) = merged.last_mut() {
                    if lo <= prev.1.saturating_add(1) {
                        if hi > prev.1 {
                            prev.1 = hi;
                        }
                        continue;
                    }
                }
                merged.push((lo, hi));
            }
            let n_start = self.nodes[idx].run.start;
            let n_end = self.nodes[idx].run.end();
            let mut segs: Vec<(u32, u32, bool)> = Vec::with_capacity(merged.len() * 2 + 1);
            let mut cur = n_start;
            for (lo, hi) in merged {
                covered.push((lo, hi));
                if lo > cur {
                    segs.push((cur, lo - 1, false));
                }
                segs.push((lo, hi, true));
                cur = hi.saturating_add(1);
                if hi == u32::MAX {
                    cur = u32::MAX;
                    break;
                }
            }
            if segs.last().map_or(true, |&(_, e, _)| e < n_end) {
                segs.push((cur, n_end, false));
            }
            if segs.len() > 1 {
                extra_splits += segs.len() - 1;
            }
            plans.push((idx, segs));
        }
        if self.run_count.saturating_add(extra_splits) > MAX_RUNS {
            return limit();
        }
        self.last_insert_hint = None;
        self.hot_minima = None;
        for (idx, segs) in plans {
            let already_del = self.nodes[idx].run.deleted;
            let n_start = self.nodes[idx].run.start;
            let n_orig = self.nodes[idx].run.origin;
            let full_text = if already_del {
                String::new()
            } else {
                std::mem::take(&mut self.nodes[idx].run.text)
            };
            // Precompute UTF-8 byte offsets for segment boundaries in one single pass if non-ASCII.
            let is_ascii = full_text.is_ascii();
            let mut seg_texts: Vec<String> = Vec::with_capacity(segs.len());
            if already_del {
                for _ in &segs {
                    seg_texts.push(String::new());
                }
            } else if is_ascii {
                for &(s, e, is_del) in &segs {
                    if is_del {
                        seg_texts.push(String::new());
                    } else {
                        let b0 = (s - n_start) as usize;
                        let b1 = (e - n_start + 1) as usize;
                        seg_texts.push(full_text[b0..b1].to_string());
                    }
                }
            } else {
                let mut cp_idx = 0usize;
                let mut iter = full_text.char_indices().peekable();
                for &(s, e, is_del) in &segs {
                    let target_start = (s - n_start) as usize;
                    let target_end = (e - n_start + 1) as usize;
                    let mut byte_start = full_text.len();
                    while cp_idx < target_start {
                        iter.next();
                        cp_idx += 1;
                    }
                    if let Some(&(bi, _)) = iter.peek() {
                        byte_start = bi;
                    }
                    let mut byte_end = full_text.len();
                    while cp_idx < target_end {
                        iter.next();
                        cp_idx += 1;
                    }
                    if let Some(&(bi, _)) = iter.peek() {
                        byte_end = bi;
                    }
                    if is_del {
                        seg_texts.push(String::new());
                    } else {
                        seg_texts.push(full_text[byte_start..byte_end].to_string());
                    }
                }
            }
            let mut prev_idx = idx;
            for (si, ((s, e, is_del), seg_text)) in segs.into_iter().zip(seg_texts).enumerate() {
                let seg_len = e - s + 1;
                let seg_deleted = already_del || is_del;
                if is_del && !already_del {
                    self.live_len = self.live_len.saturating_sub(seg_len as usize);
                }
                if si == 0 {
                    let r = &mut self.nodes[idx].run;
                    r.start = s;
                    r.origin = n_orig;
                    r.len = seg_len;
                    r.deleted = seg_deleted;
                    r.text = if seg_deleted { String::new() } else { seg_text };
                } else {
                    let new_idx = self.alloc_node(RunNode {
                        actor,
                        start: s,
                        origin: Some(Id {
                            actor,
                            clock: s - 1,
                        }),
                        text: if seg_deleted { String::new() } else { seg_text },
                        len: seg_len,
                        deleted: seg_deleted,
                    });
                    self.link_after(prev_idx, new_idx);
                    self.index_insert(new_idx);
                    self.run_count += 1;
                    prev_idx = new_idx;
                }
            }
        }
        Ok(covered)
    }

    fn apply_pending_deletes_to_new_range(
        &mut self,
        actor: u32,
        start: u32,
        end: u32,
    ) -> CResult<()> {
        let overlaps = match self.pending_deletes.get_mut(&actor) {
            Some(map) => {
                if !interval_any_overlap(map, start, end) {
                    return Ok(());
                }
                let (ov, delta) = interval_remove_counted(map, start, end);
                if map.is_empty() {
                    self.pending_deletes.remove(&actor);
                }
                let next_cnt = (self.pending_delete_count as isize) + delta;
                self.pending_delete_count = if next_cnt > 0 { next_cnt as usize } else { 0 };
                ov
            }
            None => return Ok(()),
        };
        if !overlaps.is_empty() {
            self.mark_clock_ranges_batch(actor, &overlaps)?;
        }
        Ok(())
    }

    fn flush_pending(&mut self) -> CResult<()> {
        if self.pending_insert_count == 0 {
            return Ok(());
        }
        let mut heap: BinaryHeap<Reverse<((u32, u32), usize)>> = BinaryHeap::new();
        for map in self.pending_by_actor.values() {
            for &slot in map.values() {
                if let Some(node) = &self.pending_inserts[slot] {
                    let resolvable = match node.origin {
                        None => true,
                        Some(orig) => self.find_id(orig).is_some(),
                    };
                    if resolvable {
                        heap.push(Reverse(((node.actor, node.start), slot)));
                    }
                }
            }
        }
        while let Some(Reverse((_, slot))) = heap.pop() {
            let Some(node) = self.remove_pending_slot(slot) else {
                continue;
            };
            let end = node.end();
            if self.range_all_seen(node.actor, node.start, end) {
                continue;
            }
            let resolvable = match node.origin {
                None => true,
                Some(orig) => self.find_id(orig).is_some(),
            };
            if !resolvable {
                self.insert_pending_slot(node);
                continue;
            }
            let actor = node.actor;
            let start = node.start;
            if !self.range_any_seen(actor, start, end) {
                self.insert_node_resolved(node)?;
            } else {
                self.apply_insert_wire(
                    actor,
                    start,
                    node.origin,
                    &node.text,
                    node.len,
                    node.deleted,
                )?;
            }
            let keys: Vec<Option<(u32, u32)>> = self
                .pending_by_origin
                .range(Some((actor, start))..=Some((actor, end)))
                .map(|(&k, _)| k)
                .collect();
            for k in keys {
                if let Some(waiters) = self.pending_by_origin.remove(&k) {
                    for wslot in waiters {
                        if let Some(wn) = &self.pending_inserts[wslot] {
                            heap.push(Reverse(((wn.actor, wn.start), wslot)));
                        }
                    }
                }
            }
        }
        Ok(())
    }

    fn prune_pending_deletes(&mut self) -> CResult<()> {
        if self.pending_delete_count == 0 {
            return Ok(());
        }
        let ranges = self.pending_deletes_vec();
        self.pending_deletes.clear();
        self.pending_delete_count = 0;
        self.apply_delete_ranges_batch(&ranges)
    }

    fn finalize(&mut self) -> CResult<()> {
        self.flush_pending()?;
        self.prune_seen_pending_inserts();
        self.prune_pending_deletes()?;
        self.canonicalize();
        let mut total = 0usize;
        let mut idx = self.head;
        while idx != NONE {
            let node = &self.nodes[idx].run;
            if !node.deleted {
                total += node.len as usize;
            }
            idx = self.nodes[idx].next;
        }
        self.live_len = total;
        Ok(())
    }

    fn canonicalize(&mut self) {
        if self.run_count < 2 {
            return;
        }
        let mut prev = self.head;
        while prev != NONE {
            let cur = self.nodes[prev].next;
            if cur == NONE {
                break;
            }
            let merge = {
                let p = &self.nodes[prev].run;
                let c = &self.nodes[cur].run;
                let prev_end = p.end();
                p.actor == c.actor
                    && p.deleted == c.deleted
                    && prev_end.checked_add(1) == Some(c.start)
                    && matches!(c.origin, Some(o) if o.actor == p.actor && o.clock == prev_end)
            };
            if merge {
                let c_actor = self.nodes[cur].run.actor;
                let c_start = self.nodes[cur].run.start;
                let c_len = self.nodes[cur].run.len;
                let c_text = std::mem::take(&mut self.nodes[cur].run.text);
                if !self.nodes[prev].run.deleted {
                    self.nodes[prev].run.text.push_str(&c_text);
                }
                self.nodes[prev].run.len += c_len;
                self.unlink(cur);
                self.index_remove(c_actor, c_start);
            } else {
                prev = cur;
            }
        }
    }

    fn last_live_id(&self) -> Option<Id> {
        let mut idx = self.tail;
        while idx != NONE {
            let node = &self.nodes[idx].run;
            if !node.deleted {
                return Some(node.last_id());
            }
            idx = self.nodes[idx].prev;
        }
        None
    }

    fn locate_live_range(&self, index: usize, delete_count: usize) -> (Option<Id>, Vec<Id>) {
        if index == self.live_len {
            return (self.last_live_id(), Vec::new());
        }
        let mut ids: Vec<Id> = Vec::new();
        let mut before: Option<Id> = None;
        let mut pos = 0usize;
        let target_end = index + delete_count;
        let mut idx = self.head;
        while idx != NONE {
            let node = &self.nodes[idx].run;
            idx = self.nodes[idx].next;
            if node.deleted {
                continue;
            }
            let node_start_pos = pos;
            let node_end_pos = pos + node.len as usize;
            if index > 0 && index - 1 >= node_start_pos && index - 1 < node_end_pos {
                let off = index - 1 - node_start_pos;
                before = Some(Id {
                    actor: node.actor,
                    clock: node.start + off as u32,
                });
            }
            if delete_count > 0 && node_end_pos > index && node_start_pos < target_end {
                let from_pos = index.max(node_start_pos);
                let to_pos = target_end.min(node_end_pos);
                for p in from_pos..to_pos {
                    ids.push(Id {
                        actor: node.actor,
                        clock: node.start + (p - node_start_pos) as u32,
                    });
                }
            }
            pos = node_end_pos;
            if delete_count > 0 && pos >= target_end && before.is_some() {
                break;
            }
            if delete_count == 0 && before.is_some() {
                break;
            }
        }
        (before, ids)
    }

    fn local_edits(&mut self, actor: u32, edits: Vec<(u32, u32, String)>) -> CResult<(Vec<u8>, Vec<u8>)> {
        if actor == 0 {
            return bad();
        }
        self.flush_pending()?;
        let mut delta_inserts: Vec<RunNode> = Vec::new();
        let mut delta_deletes: Vec<DelRange> = Vec::new();
        for (index_u, delete_count_u, text) in edits {
            let index64 = index_u as u64;
            let delete_count64 = delete_count_u as u64;
            if index64 + delete_count64 > self.live_len as u64 {
                return bad();
            }
            let index = index64 as usize;
            let delete_count = delete_count64 as usize;
            let (before, ids) = self.locate_live_range(index, delete_count);
            if !ids.is_empty() {
                let mut range_start = ids[0];
                let mut prev = range_start;
                let flush_range = |start_id: Id, end_id: Id, doc: &mut Doc, deletes: &mut Vec<DelRange>| -> CResult<()> {
                    let range = DelRange {
                        actor: start_id.actor,
                        start: start_id.clock,
                        end: end_id.clock,
                    };
                    deletes.push(range);
                    doc.apply_delete_range(range.actor, range.start, range.end)
                };
                for &id in &ids[1..] {
                    if id.actor == prev.actor && id.clock == prev.clock + 1 {
                        prev = id;
                    } else {
                        flush_range(range_start, prev, self, &mut delta_deletes)?;
                        range_start = id;
                        prev = id;
                    }
                }
                flush_range(range_start, prev, self, &mut delta_deletes)?;
            }
            if !text.is_empty() {
                let len = cp_len(&text) as u32;
                let start_clock = match self.max_seen_clock(actor).checked_add(1) {
                    Some(v) => v,
                    None => return limit(),
                };
                if (start_clock as u64) + (len as u64) - 1 > u32::MAX as u64 {
                    return limit();
                }
                if self.run_count + self.pending_insert_count + 1 > MAX_RUNS {
                    return limit();
                }
                if let Some(orig) = before {
                    if let Some((idx, off)) = self.find_id(orig) {
                        let node = RunNode {
                            actor,
                            start: start_clock,
                            origin: Some(orig),
                            text: text.clone(),
                            len,
                            deleted: false,
                        };
                        self.insert_node_after(orig, idx, off, node)?;
                    } else {
                        return bad();
                    }
                } else {
                    let node = RunNode {
                        actor,
                        start: start_clock,
                        origin: None,
                        text: text.clone(),
                        len,
                        deleted: false,
                    };
                    self.insert_node_at_start(node)?;
                }
                self.add_seen_range(actor, start_clock, start_clock + len - 1);
                self.live_len += len as usize;
                self.apply_pending_deletes_to_new_range(actor, start_clock, start_clock + len - 1)?;
                delta_inserts.push(RunNode {
                    actor,
                    start: start_clock,
                    origin: before,
                    text,
                    len,
                    deleted: false,
                });
            }
        }
        self.finalize()?;
        delta_inserts.sort_by(|a, b| {
            let c = cmp_ids(a.actor, a.start, b.actor, b.start);
            if c < 0 {
                std::cmp::Ordering::Less
            } else if c > 0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
        // Incremental delta only carries deletes produced by this edit batch (plus any
        // unresolved pending_deletes). Historical tombstones propagate via encode_delta_since
        // / state / checkpoint sync so keystroke deltas stay O(edit size).
        let mut all_deletes = delta_deletes;
        all_deletes.extend(self.pending_deletes_vec());
        let delta_payload = DeltaPayload {
            inserts: delta_inserts,
            deletes: normalize_ranges(all_deletes),
        };
        let delta = encode_delta_envelope(&delta_payload)?;
        let p = self.to_state_payload()?;
        let state = encode_state_like(1, &p.sv, &p.runs, &p.pending_deletes, &p.pending_inserts)?;
        Ok((state, delta))
    }
}

/* --------------------------------- ABI ---------------------------------- */

static mut OUT: Vec<u8> = Vec::new();
static mut LAST_ERROR: i32 = 0;

fn finish(res: CResult<Vec<u8>>) -> i32 {
    match res {
        Ok(v) => {
            unsafe {
                OUT = v;
                LAST_ERROR = 0;
            }
            0
        }
        Err(code) => {
            unsafe {
                LAST_ERROR = code as i32;
            }
            code as i32
        }
    }
}

unsafe fn input_slice<'a>(ptr: i32, len: i32) -> CResult<&'a [u8]> {
    if len < 0 {
        return bad();
    }
    if len == 0 {
        return Ok(&[]);
    }
    if ptr <= 0 {
        return bad();
    }
    Ok(std::slice::from_raw_parts(ptr as *const u8, len as usize))
}

fn parse_edits_payload(payload: &[u8]) -> CResult<Vec<(u32, u32, String)>> {
    if payload.len() > MAX_EDITS_INPUT {
        return limit();
    }
    let mut r = Reader::new(payload);
    let count = r.read_u32_le()? as usize;
    if count > 100_000 {
        return limit();
    }
    let mut out = Vec::with_capacity(count.min(1024));
    for _ in 0..count {
        let index = r.read_u32_le()?;
        let delete_count = r.read_u32_le()?;
        let len = r.read_u32_le()? as usize;
        let raw = r.read_bytes(len)?;
        let text = match std::str::from_utf8(raw) {
            Ok(s) => s.to_string(),
            Err(_) => return bad(),
        };
        out.push((index, delete_count, text));
    }
    r.expect_end()?;
    Ok(out)
}

#[no_mangle]
pub extern "C" fn abi_version() -> i32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn clear_out() {
    unsafe {
        OUT = Vec::new();
    }
}

#[no_mangle]
pub extern "C" fn gpcr_format_version() -> i32 {
    GPCR_FORMAT_VERSION
}

#[no_mangle]
pub extern "C" fn alloc(len: i32) -> i32 {
    let n = if len <= 0 { 1 } else { len as usize };
    let layout = match Layout::from_size_align(n, 1) {
        Ok(l) => l,
        Err(_) => return 0,
    };
    let ptr = unsafe { raw_alloc(layout) };
    if ptr.is_null() {
        0
    } else {
        ptr as i32
    }
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: i32, len: i32) {
    if ptr <= 0 {
        return;
    }
    let n = if len <= 0 { 1 } else { len as usize };
    if let Ok(layout) = Layout::from_size_align(n, 1) {
        unsafe { raw_dealloc(ptr as *mut u8, layout) };
    }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> i32 {
    unsafe { OUT.as_ptr() as i32 }
}

#[no_mangle]
pub extern "C" fn out_len() -> i32 {
    unsafe { OUT.len() as i32 }
}

#[no_mangle]
pub extern "C" fn last_error_code() -> i32 {
    unsafe { LAST_ERROR }
}

#[no_mangle]
pub extern "C" fn op_create_state() -> i32 {
    finish(Doc::new().encode_state())
}

#[no_mangle]
pub extern "C" fn op_apply_update(s_ptr: i32, s_len: i32, u_ptr: i32, u_len: i32) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let update = unsafe { input_slice(u_ptr, u_len)? };
        let mut doc = Doc::from_state_bytes(state)?;
        doc.apply_update(update)?;
        doc.encode_state()
    })();
    finish(res)
}

#[no_mangle]
pub extern "C" fn op_project_text(s_ptr: i32, s_len: i32) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let doc = Doc::from_state_bytes(state)?;
        Ok(doc.project_text().into_bytes())
    })();
    finish(res)
}

#[no_mangle]
pub extern "C" fn op_state_vector(s_ptr: i32, s_len: i32) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let doc = Doc::from_state_bytes(state)?;
        encode_sv_envelope(&doc.sv_entries())
    })();
    finish(res)
}

#[no_mangle]
pub extern "C" fn op_encode_delta_since(
    s_ptr: i32,
    s_len: i32,
    sv_ptr: i32,
    sv_len: i32,
) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let sv_bytes = unsafe { input_slice(sv_ptr, sv_len)? };
        let mut doc = Doc::from_state_bytes(state)?;
        let sv = decode_sv_envelope(sv_bytes)?;
        doc.encode_delta_since(&sv)
    })();
    finish(res)
}

#[no_mangle]
pub extern "C" fn op_encode_state(s_ptr: i32, s_len: i32) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let mut doc = Doc::from_state_bytes(state)?;
        doc.encode_state()
    })();
    finish(res)
}

#[no_mangle]
pub extern "C" fn op_compact(s_ptr: i32, s_len: i32) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let mut doc = Doc::from_state_bytes(state)?;
        doc.encode_checkpoint()
    })();
    finish(res)
}

#[no_mangle]
pub extern "C" fn op_local_edits(
    s_ptr: i32,
    s_len: i32,
    actor: i32,
    e_ptr: i32,
    e_len: i32,
) -> i32 {
    let res = (|| -> CResult<Vec<u8>> {
        let state = unsafe { input_slice(s_ptr, s_len)? };
        let edits_bytes = unsafe { input_slice(e_ptr, e_len)? };
        let edits = parse_edits_payload(edits_bytes)?;
        let actor_u = actor as u32;
        let mut doc = Doc::from_state_bytes(state)?;
        let (new_state, delta) = doc.local_edits(actor_u, edits)?;
        let mut w = Writer::new(4 + new_state.len() + delta.len());
        w.write_u32_le(new_state.len() as u32);
        w.write_bytes(&new_state);
        w.write_bytes(&delta);
        Ok(w.buf)
    })();
    finish(res)
}
