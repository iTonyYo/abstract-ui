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
use std::collections::BTreeMap;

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

fn split_at_cp(text: &str, offset: usize) -> (String, String) {
    let mut left = String::new();
    let mut right = String::new();
    for (i, ch) in text.chars().enumerate() {
        if i < offset {
            left.push(ch);
        } else {
            right.push(ch);
        }
    }
    (left, right)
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
    if run.text.len() > max_text_bytes {
        return limit();
    }
    w.write_varint(run.text.len() as u32);
    w.write_bytes(run.text.as_bytes());
    Ok(())
}

fn read_run(r: &mut Reader, allow_deleted_flag: bool) -> CResult<RunNode> {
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
        if !allow_deleted_flag || flags != 1 {
            return bad();
        }
        let len = r.read_varint()? as usize;
        if len == 0 {
            return bad();
        }
        if len > MAX_COMPACT_TOMBSTONE_LEN {
            return limit();
        }
        if (start as u64) + (len as u64) - 1 > u32::MAX as u64 {
            return bad();
        }
        return Ok(RunNode {
            actor,
            start,
            origin,
            text: "x".repeat(len),
            len: len as u32,
            deleted: true,
        });
    }
    let raw = r.read_bytes(byte_len)?;
    let text = match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) => return bad(),
    };
    let len = cp_len(&text);
    if len == 0 {
        return bad();
    }
    if (start as u64) + (len as u64) - 1 > u32::MAX as u64 {
        return bad();
    }
    Ok(RunNode {
        actor,
        start,
        origin,
        text,
        len: len as u32,
        deleted: flags == 1,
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
    if w.buf.len() > MAX_SV_BYTES {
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
    if w.buf.len() > MAX_STATE_BYTES {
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
    let mut runs = Vec::with_capacity(run_count.min(4096));
    for _ in 0..run_count {
        let run = read_run(&mut r, true)?;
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
        pending_inserts.push(read_run(&mut r, true)?);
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
    if w.buf.len() > MAX_DELTA_BYTES {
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
    for _ in 0..insert_count {
        inserts.push(read_run(&mut r, false)?);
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

fn bump_max(map: &mut BTreeMap<u32, u32>, actor: u32, clock: u32) {
    let cur = *map.get(&actor).unwrap_or(&0);
    if clock > cur {
        map.insert(actor, clock);
    }
}

/* --------------------------------- RGA ---------------------------------- */

#[derive(Clone)]
struct Doc {
    runs: Vec<RunNode>,
    pending_inserts: Vec<RunNode>,
    pending_deletes: Vec<DelRange>,
    seen: BTreeMap<u32, Vec<(u32, u32)>>,
    sv: BTreeMap<u32, u32>,
    live_len: usize,
}

impl Doc {
    fn new() -> Self {
        Doc {
            runs: Vec::new(),
            pending_inserts: Vec::new(),
            pending_deletes: Vec::new(),
            seen: BTreeMap::new(),
            sv: BTreeMap::new(),
            live_len: 0,
        }
    }

    fn add_seen_range(&mut self, actor: u32, start: u32, end: u32) {
        if start > end {
            return;
        }
        let list = self.seen.entry(actor).or_default();
        list.push((start, end));
        list.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
        let mut merged: Vec<(u32, u32)> = Vec::with_capacity(list.len());
        for &(s, e) in list.iter() {
            if let Some(prev) = merged.last_mut() {
                if s <= prev.1.saturating_add(1) {
                    if e > prev.1 {
                        prev.1 = e;
                    }
                    continue;
                }
            }
            merged.push((s, e));
        }
        let frontier = if !merged.is_empty() && merged[0].0 == 1 {
            merged[0].1
        } else {
            0
        };
        *list = merged;
        if frontier > 0 {
            self.sv.insert(actor, frontier);
        } else {
            self.sv.remove(&actor);
        }
    }

    fn max_seen_clock(&self, actor: u32) -> u32 {
        let mut max = match self.seen.get(&actor).and_then(|v| v.last()) {
            Some(&(_, e)) => e,
            None => 0,
        };
        for p in &self.pending_inserts {
            if p.actor == actor && p.end() > max {
                max = p.end();
            }
        }
        max
    }

    fn is_seen_clock(&self, actor: u32, clock: u32) -> bool {
        if let Some(merged) = self.seen.get(&actor) {
            for &(s, e) in merged {
                if clock < s {
                    return false;
                }
                if clock <= e {
                    return true;
                }
            }
        }
        false
    }

    fn range_any_seen(&self, actor: u32, start: u32, end: u32) -> bool {
        if let Some(merged) = self.seen.get(&actor) {
            for &(s, e) in merged {
                if s > end {
                    return false;
                }
                if e >= start {
                    return true;
                }
            }
        }
        false
    }

    fn from_state_bytes(bytes: &[u8]) -> CResult<Self> {
        let (kind, payload) = decode_state_like(bytes)?;
        let mut doc = Doc::new();
        for run in &payload.runs {
            doc.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.deleted)?;
            if run.deleted {
                doc.apply_delete_range(run.actor, run.start, run.end())?;
            }
        }
        for range in &payload.pending_deletes {
            doc.add_pending_delete(range.actor, range.start, range.end)?;
        }
        for run in &payload.pending_inserts {
            doc.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.deleted)?;
            if run.deleted {
                doc.apply_delete_range(run.actor, run.start, run.end())?;
            }
        }
        for &(actor, clock) in &payload.sv {
            if clock > 0 {
                doc.add_seen_range(actor, 1, clock);
            }
        }
        let _ = kind;
        doc.finalize()?;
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
                "x".repeat(n.len as usize)
            } else {
                n.text.clone()
            },
            len: n.len,
            deleted: n.deleted,
        }
    }

    fn to_state_payload(&mut self) -> CResult<StatePayload> {
        self.finalize()?;
        let mut pending_inserts = self.pending_inserts.clone();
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
        Ok(StatePayload {
            sv: self.sv_entries(),
            runs: self.runs.iter().map(Self::node_to_wire).collect(),
            pending_deletes: normalize_ranges(self.pending_deletes.clone()),
            pending_inserts: pending_inserts.iter().map(Self::node_to_wire).collect(),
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
                self.apply_insert_wire(run.actor, run.start, run.origin, &run.text, false)?;
            }
            for range in &payload.deletes {
                self.apply_delete_range(range.actor, range.start, range.end)?;
            }
            self.finalize()?;
            Ok(())
        } else if kind == 1 || kind == 4 {
            let (kind_now, payload) = decode_state_like(bytes)?;
            let is_checkpoint = kind_now == 4;
            let _ = is_checkpoint;
            for run in &payload.runs {
                self.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.deleted)?;
                if run.deleted {
                    self.apply_delete_range(run.actor, run.start, run.end())?;
                }
            }
            for range in &payload.pending_deletes {
                self.apply_delete_range(range.actor, range.start, range.end)?;
                if is_checkpoint {
                    self.add_pending_delete(range.actor, range.start, range.end)?;
                }
            }
            for run in &payload.pending_inserts {
                self.apply_insert_wire(run.actor, run.start, run.origin, &run.text, run.deleted)?;
                if run.deleted {
                    self.apply_delete_range(run.actor, run.start, run.end())?;
                }
            }
            for &(actor, clock) in &payload.sv {
                if clock > 0 {
                    self.add_seen_range(actor, 1, clock);
                }
            }
            self.finalize()?;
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
        for node in &self.runs {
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
            let mut text = node.text.clone();
            if start <= r {
                let trim = (r - start + 1) as usize;
                text = slice_cp(&text, trim, None);
                start = r + 1;
                origin = Some(Id {
                    actor: node.actor,
                    clock: r,
                });
            }
            let len = cp_len(&text) as u32;
            inserts.push(RunNode {
                actor: node.actor,
                start,
                origin,
                text,
                len,
                deleted: false,
            });
        }
        for node in &self.pending_inserts {
            let r = *remote.get(&node.actor).unwrap_or(&0);
            let end = node.end();
            if end <= r {
                continue;
            }
            let mut start = node.start;
            let mut origin = node.origin;
            let mut text = node.text.clone();
            if start <= r {
                let trim = (r - start + 1) as usize;
                text = slice_cp(&text, trim, None);
                start = r + 1;
                origin = Some(Id {
                    actor: node.actor,
                    clock: r,
                });
            }
            let len = cp_len(&text) as u32;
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
        for range in &self.pending_deletes {
            deletes.push(DelRange {
                actor: range.actor,
                start: range.start,
                end: range.end,
            });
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
        for node in &self.runs {
            if !node.deleted {
                out.push_str(&node.text);
            }
        }
        out
    }

    fn find_id(&self, id: Id) -> Option<(usize, u32)> {
        let n = self.runs.len();
        if n == 0 {
            return None;
        }
        let last = &self.runs[n - 1];
        if last.actor == id.actor && id.clock >= last.start && id.clock <= last.end() {
            return Some((n - 1, id.clock - last.start));
        }
        let first = &self.runs[0];
        if first.actor == id.actor && id.clock >= first.start && id.clock <= first.end() {
            return Some((0, id.clock - first.start));
        }
        for (i, node) in self.runs.iter().enumerate() {
            if node.actor == id.actor && id.clock >= node.start && id.clock <= node.end() {
                return Some((i, id.clock - node.start));
            }
        }
        None
    }

    fn apply_insert_wire(
        &mut self,
        actor: u32,
        start_clock: u32,
        origin: Option<Id>,
        text: &str,
        deleted: bool,
    ) -> CResult<()> {
        if actor == 0 || start_clock == 0 {
            return bad();
        }
        let full_len = cp_len(text) as u32;
        if full_len == 0 {
            return Ok(());
        }
        if (start_clock as u64) + (full_len as u64) - 1 > u32::MAX as u64 {
            return limit();
        }

        let mut chunks: Vec<(u32, String, Option<Id>, u32)> = Vec::new();
        if !self.range_any_seen(actor, start_clock, start_clock + full_len - 1) {
            chunks.push((start_clock, text.to_string(), origin, full_len));
        } else {
            let chars: Vec<char> = text.chars().collect();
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
                let chunk_text: String = chars[pos..run_end].iter().collect();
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
                    if self.has_pending_insert_overlap(actor, chunk_start, end_clock) {
                        continue;
                    }
                    if self.pending_inserts.len() >= MAX_PENDING {
                        return limit();
                    }
                    self.pending_inserts.push(RunNode {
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

    fn has_pending_insert_overlap(&self, actor: u32, start: u32, end: u32) -> bool {
        for p in &self.pending_inserts {
            if p.actor == actor && p.start <= end && p.end() >= start {
                return true;
            }
        }
        false
    }

    fn insert_node_at_start(&mut self, node: RunNode) -> CResult<()> {
        let mut idx = 0usize;
        while idx < self.runs.len() {
            let next = &self.runs[idx];
            if cmp_ids(next.actor, next.start, node.actor, node.start) > 0 {
                idx += 1;
            } else {
                break;
            }
        }
        self.runs.insert(idx, node);
        if self.runs.len() > MAX_RUNS {
            return limit();
        }
        Ok(())
    }

    fn insert_node_after(
        &mut self,
        _origin: Id,
        origin_index: usize,
        origin_offset: u32,
        node: RunNode,
    ) -> CResult<()> {
        let mut insert_index;
        {
            let origin_node = &mut self.runs[origin_index];
            if origin_offset + 1 < origin_node.len {
                let right_start = origin_node.start + origin_offset + 1;
                let (left, right) = split_at_cp(&origin_node.text, (origin_offset + 1) as usize);
                let left_len = cp_len(&left) as u32;
                let right_len = origin_node.len - left_len;
                let right_node = RunNode {
                    actor: origin_node.actor,
                    start: right_start,
                    origin: Some(Id {
                        actor: origin_node.actor,
                        clock: origin_node.start + origin_offset,
                    }),
                    text: right,
                    len: right_len,
                    deleted: origin_node.deleted,
                };
                origin_node.text = left;
                origin_node.len = left_len;
                insert_index = origin_index + 1;
                self.runs.insert(insert_index, right_node);
            } else {
                insert_index = origin_index + 1;
            }
        }
        while insert_index < self.runs.len() {
            let next = &self.runs[insert_index];
            if cmp_ids(next.actor, next.start, node.actor, node.start) > 0 {
                insert_index += 1;
            } else {
                break;
            }
        }
        self.runs.insert(insert_index, node);
        if self.runs.len() > MAX_RUNS {
            return limit();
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
        if self.pending_deletes.len() >= MAX_PENDING {
            return limit();
        }
        self.pending_deletes.push(DelRange { actor, start, end });
        self.pending_deletes = normalize_ranges(std::mem::take(&mut self.pending_deletes));
        Ok(())
    }

    fn intersects_pending_inserts(&self, actor: u32, start: u32, end: u32) -> bool {
        for p in &self.pending_inserts {
            if p.actor == actor && p.start <= end && p.end() >= start {
                return true;
            }
        }
        false
    }

    fn apply_delete_range(&mut self, actor: u32, start: u32, end: u32) -> CResult<()> {
        if start == 0 || end < start {
            return bad();
        }
        let mut covered = self.mark_clock_range(actor, start, end);
        covered.sort_by(|a, b| a.0.cmp(&b.0));
        let seen = *self.sv.get(&actor).unwrap_or(&0);
        let mut uncovered: Vec<(u32, u32)> = Vec::new();
        let mut cursor: u64 = start as u64;
        for (lo, hi) in &covered {
            let lo64 = *lo as u64;
            if lo64 > cursor {
                uncovered.push((cursor as u32, *lo - 1));
            }
            let next = *hi as u64 + 1;
            if next > cursor {
                cursor = next;
            }
        }
        if end as u64 >= cursor {
            uncovered.push((cursor as u32, end));
        }
        for (u_start, u_end) in uncovered {
            if u_end > seen || self.intersects_pending_inserts(actor, u_start, u_end) {
                self.add_pending_delete(actor, u_start, u_end)?;
            }
        }
        Ok(())
    }

    fn mark_clock_range(&mut self, actor: u32, start: u32, end: u32) -> Vec<(u32, u32)> {
        let mut covered: Vec<(u32, u32)> = Vec::new();
        if self.runs.is_empty() {
            return covered;
        }
        let mut out: Vec<RunNode> = Vec::with_capacity(self.runs.len());
        let old_runs = std::mem::take(&mut self.runs);
        let mut changed = false;
        for node in old_runs {
            let n_end = node.end();
            if node.actor != actor || n_end < start || node.start > end {
                out.push(node);
                continue;
            }
            changed = true;
            let lo = start.max(node.start);
            let hi = end.min(n_end);
            covered.push((lo, hi));
            if lo > node.start {
                let left_len = (lo - node.start) as usize;
                let (left, _) = split_at_cp(&node.text, left_len);
                out.push(RunNode {
                    actor: node.actor,
                    start: node.start,
                    origin: node.origin,
                    text: left,
                    len: left_len as u32,
                    deleted: node.deleted,
                });
            }
            let mid_start = lo;
            let mid_len = hi - lo + 1;
            let mid_text = slice_cp(
                &node.text,
                (lo - node.start) as usize,
                Some((lo - node.start + mid_len) as usize),
            );
            let mid_origin = if lo == node.start {
                node.origin
            } else {
                Some(Id {
                    actor: node.actor,
                    clock: lo - 1,
                })
            };
            out.push(RunNode {
                actor: node.actor,
                start: mid_start,
                origin: mid_origin,
                text: mid_text,
                len: mid_len,
                deleted: true,
            });
            if !node.deleted {
                self.live_len = self.live_len.saturating_sub(mid_len as usize);
            }
            if hi < n_end {
                let right_len = n_end - hi;
                let right_text = slice_cp(&node.text, (hi - node.start + 1) as usize, None);
                out.push(RunNode {
                    actor: node.actor,
                    start: hi + 1,
                    origin: Some(Id {
                        actor: node.actor,
                        clock: hi,
                    }),
                    text: right_text,
                    len: right_len,
                    deleted: node.deleted,
                });
            }
        }
        if changed {
            self.runs = out;
        } else {
            self.runs = out;
        }
        covered
    }

    fn has_pending_delete_overlap(&self, actor: u32, start: u32, end: u32) -> bool {
        for r in &self.pending_deletes {
            if r.actor == actor && r.end >= start && r.start <= end {
                return true;
            }
        }
        false
    }

    fn apply_pending_deletes_to_new_range(
        &mut self,
        actor: u32,
        start: u32,
        end: u32,
    ) -> CResult<()> {
        if self.pending_deletes.is_empty() || !self.has_pending_delete_overlap(actor, start, end) {
            return Ok(());
        }
        let overlaps: Vec<(u32, u32)> = self
            .pending_deletes
            .iter()
            .filter(|r| r.actor == actor && r.end >= start && r.start <= end)
            .map(|r| (r.start.max(start), r.end.min(end)))
            .filter(|(lo, hi)| lo <= hi)
            .collect();
        for (lo, hi) in overlaps {
            self.mark_clock_range(actor, lo, hi);
        }
        let old = std::mem::take(&mut self.pending_deletes);
        let mut next: Vec<DelRange> = Vec::new();
        for r in old {
            if r.actor != actor || r.end < start || r.start > end {
                next.push(r);
                continue;
            }
            if r.start < start {
                next.push(DelRange {
                    actor,
                    start: r.start,
                    end: start - 1,
                });
            }
            if r.end > end {
                next.push(DelRange {
                    actor,
                    start: end + 1,
                    end: r.end,
                });
            }
        }
        self.pending_deletes = normalize_ranges(next);
        Ok(())
    }

    fn flush_pending(&mut self) -> CResult<()> {
        let mut progress = true;
        while progress && !self.pending_inserts.is_empty() {
            progress = false;
            self.pending_inserts.sort_by(|a, b| {
                let c = cmp_ids(a.actor, a.start, b.actor, b.start);
                if c < 0 {
                    std::cmp::Ordering::Less
                } else if c > 0 {
                    std::cmp::Ordering::Greater
                } else {
                    std::cmp::Ordering::Equal
                }
            });
            let pending = std::mem::take(&mut self.pending_inserts);
            let mut remaining: Vec<RunNode> = Vec::new();
            for node in pending {
                let resolvable = match node.origin {
                    None => true,
                    Some(orig) => self.find_id(orig).is_some(),
                };
                if resolvable {
                    self.insert_node_resolved(node)?;
                    progress = true;
                } else {
                    remaining.push(node);
                }
            }
            self.pending_inserts = remaining;
        }
        Ok(())
    }

    fn prune_pending_deletes(&mut self) -> CResult<()> {
        if self.pending_deletes.is_empty() {
            return Ok(());
        }
        let ranges = std::mem::take(&mut self.pending_deletes);
        let mut next: Vec<DelRange> = Vec::new();
        for range in ranges {
            let mut covered = self.mark_clock_range(range.actor, range.start, range.end);
            covered.sort_by(|a, b| a.0.cmp(&b.0));
            let seen = *self.sv.get(&range.actor).unwrap_or(&0);
            let mut cursor: u64 = range.start as u64;
            let mut remainders: Vec<(u32, u32)> = Vec::new();
            for (lo, hi) in &covered {
                let lo64 = *lo as u64;
                if lo64 > cursor {
                    remainders.push((cursor as u32, *lo - 1));
                }
                let next_cursor = *hi as u64 + 1;
                if next_cursor > cursor {
                    cursor = next_cursor;
                }
            }
            if range.end as u64 >= cursor {
                remainders.push((cursor as u32, range.end));
            }
            for (u_start, u_end) in remainders {
                if u_end > seen || self.intersects_pending_inserts(range.actor, u_start, u_end) {
                    next.push(DelRange {
                        actor: range.actor,
                        start: u_start,
                        end: u_end,
                    });
                }
            }
        }
        self.pending_deletes = normalize_ranges(next);
        Ok(())
    }

    fn finalize(&mut self) -> CResult<()> {
        self.flush_pending()?;
        self.prune_pending_deletes()?;
        self.pending_deletes = normalize_ranges(std::mem::take(&mut self.pending_deletes));
        self.canonicalize();
        let mut total = 0usize;
        for node in &self.runs {
            if !node.deleted {
                total += node.len as usize;
            }
        }
        self.live_len = total;
        Ok(())
    }

    fn canonicalize(&mut self) {
        if self.runs.len() < 2 {
            return;
        }
        let mut out: Vec<RunNode> = Vec::with_capacity(self.runs.len());
        let old = std::mem::take(&mut self.runs);
        for cur in old {
            let merge = if let Some(prev) = out.last() {
                let prev_end = prev.end();
                prev.actor == cur.actor
                    && prev.deleted == cur.deleted
                    && prev_end.checked_add(1) == Some(cur.start)
                    && matches!(cur.origin, Some(o) if o.actor == prev.actor && o.clock == prev_end)
            } else {
                false
            };
            if merge {
                let prev = out.last_mut().unwrap();
                prev.text.push_str(&cur.text);
                prev.len += cur.len;
            } else {
                out.push(cur);
            }
        }
        self.runs = out;
    }

    fn last_live_id(&self) -> Option<Id> {
        for node in self.runs.iter().rev() {
            if !node.deleted {
                return Some(node.last_id());
            }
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
        for node in &self.runs {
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
                if self.runs.len() + self.pending_inserts.len() + 1 > MAX_RUNS {
                    return limit();
                }
                bump_max(&mut self.sv, actor, start_clock + len - 1);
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
        all_deletes.extend(self.pending_deletes.iter().copied());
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
