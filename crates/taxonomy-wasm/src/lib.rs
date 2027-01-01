//! Self-built zero-dependency Segment Trie + two-level Roaring Bitmap WASM core (Batch 12).
//!
//! Design invariants (bit-for-bit aligned with `packages/kernel/src/taxonomy/roaring-ts.ts`):
//! - 32-bit dense document ordinals (`docId: u32`) partitioned by high 16-bit key into sorted
//!   containers; each container switches between sorted `ArrayContainer` (`card <= 4096`) and
//!   fixed 8192-byte `BitsetContainer` (`card > 4096`).
//! - Stateless shared-ancestor deletion: clears `direct` on the leaf, walks upward and early-stops
//!   as soon as a node still has `direct.contains(docId)` or any child `subtree.contains(docId)`.
//! - Zero external crates, zero host imports, linear-memory hand-written ABI v1 + `QPTX v1` snapshot.

use std::alloc::{alloc as rust_alloc, dealloc as rust_dealloc, Layout};
use std::cell::UnsafeCell;
use std::collections::{BTreeMap, BTreeSet};
use std::slice;

const ABI_VERSION: i32 = 1;
const FORMAT_VERSION: i32 = 1;
const QPTX_MAGIC: [u8; 4] = [0x51, 0x50, 0x54, 0x58]; // "QPTX"

const ERR_OK: u32 = 0;
const ERR_BAD_INPUT: u32 = 1;
const ERR_LIMIT: u32 = 2;
#[allow(dead_code)]
const ERR_INTERNAL: u32 = 3;

const ARRAY_MAX_CARD: usize = 4096;
const BITSET_WORDS: usize = 1024; // 1024 * 64 = 65536 bits = 8192 bytes
const NO_ID: u32 = 0xFFFF_FFFF;

const MAX_SNAPSHOT_BYTES: usize = 32 * 1024 * 1024;
const MAX_DOCS: usize = 1_000_000;
const MAX_NODES: usize = 200_000;
const MAX_SEGS: usize = 200_000;
const MAX_STRING_BYTES: usize = 1024;
const MAX_QUERY_TERMS: usize = 4096;
const MAX_BATCH_ITEMS: usize = 500_000;

// ---------------------------------------------------------------------------
// Global single-threaded WASM state (output buffer + arena + last error code)
// ---------------------------------------------------------------------------

struct SingleThreadCell<T>(UnsafeCell<T>);
unsafe impl<T> Sync for SingleThreadCell<T> {}

struct RuntimeState {
    last_err: u32,
    out_buf: Vec<u8>,
    next_handle: u32,
    arena: BTreeMap<u32, TaxonomyIndex>,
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
                next_handle: 1,
                arena: BTreeMap::new(),
            });
        }
        slot.as_mut().unwrap()
    }
}

#[inline]
fn set_err(code: u32) {
    state_mut().last_err = code;
}

#[inline]
fn set_out(bytes: Vec<u8>) {
    state_mut().out_buf = bytes;
}

#[no_mangle]
pub extern "C" fn clear_out() {
    state_mut().out_buf = Vec::new();
}

#[inline]
fn alloc_handle(idx: TaxonomyIndex) -> u32 {
    let st = state_mut();
    let h = st.next_handle;
    st.next_handle = h.wrapping_add(1).max(1);
    st.arena.insert(h, idx);
    h
}

#[inline]
fn arena_mut() -> &'static mut BTreeMap<u32, TaxonomyIndex> {
    &mut state_mut().arena
}

#[inline]
fn read_input<'a>(ptr: u32, len: u32) -> Result<&'a [u8], u32> {
    if len == 0 {
        return Ok(&[]);
    }
    if ptr == 0 {
        return Err(ERR_BAD_INPUT);
    }
    Ok(unsafe { slice::from_raw_parts(ptr as *const u8, len as usize) })
}

// ---------------------------------------------------------------------------
// Byte Reader / Writer (little-endian)
// ---------------------------------------------------------------------------

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }
    fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }
    fn read_u8(&mut self) -> Result<u8, u32> {
        if self.remaining() < 1 {
            return Err(ERR_BAD_INPUT);
        }
        let v = self.buf[self.pos];
        self.pos += 1;
        Ok(v)
    }
    fn read_u16(&mut self) -> Result<u16, u32> {
        if self.remaining() < 2 {
            return Err(ERR_BAD_INPUT);
        }
        let v = u16::from_le_bytes([self.buf[self.pos], self.buf[self.pos + 1]]);
        self.pos += 2;
        Ok(v)
    }
    fn read_u32(&mut self) -> Result<u32, u32> {
        if self.remaining() < 4 {
            return Err(ERR_BAD_INPUT);
        }
        let v = u32::from_le_bytes([
            self.buf[self.pos],
            self.buf[self.pos + 1],
            self.buf[self.pos + 2],
            self.buf[self.pos + 3],
        ]);
        self.pos += 4;
        Ok(v)
    }
    fn read_bytes(&mut self, len: usize) -> Result<&'a [u8], u32> {
        if self.remaining() < len {
            return Err(ERR_BAD_INPUT);
        }
        let s = &self.buf[self.pos..self.pos + len];
        self.pos += len;
        Ok(s)
    }
    fn read_str_u16(&mut self) -> Result<&'a str, u32> {
        let len = self.read_u16()? as usize;
        if len > MAX_STRING_BYTES {
            return Err(ERR_LIMIT);
        }
        let bytes = self.read_bytes(len)?;
        core::str::from_utf8(bytes).map_err(|_| ERR_BAD_INPUT)
    }
    fn read_str_u32(&mut self) -> Result<&'a str, u32> {
        let len = self.read_u32()? as usize;
        if len > MAX_STRING_BYTES {
            return Err(ERR_LIMIT);
        }
        let bytes = self.read_bytes(len)?;
        core::str::from_utf8(bytes).map_err(|_| ERR_BAD_INPUT)
    }
}

#[inline]
fn write_u16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

#[inline]
fn write_u32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}

#[inline]
fn write_str_u16(out: &mut Vec<u8>, s: &str) -> Result<(), u32> {
    let bytes = s.as_bytes();
    if bytes.len() > u16::MAX as usize || bytes.len() > MAX_STRING_BYTES {
        return Err(ERR_LIMIT);
    }
    write_u16(out, bytes.len() as u16);
    out.extend_from_slice(bytes);
    Ok(())
}

#[inline]
fn write_str_u32(out: &mut Vec<u8>, s: &str) -> Result<(), u32> {
    let bytes = s.as_bytes();
    if bytes.len() > MAX_STRING_BYTES {
        return Err(ERR_LIMIT);
    }
    write_u32(out, bytes.len() as u32);
    out.extend_from_slice(bytes);
    Ok(())
}

// ---------------------------------------------------------------------------
// Two-Level Roaring Bitmap (ArrayContainer <= 4096 <-> BitsetContainer > 4096)
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum Container {
    Array(Vec<u16>),
    Bitset { words: Box<[u64; BITSET_WORDS]>, card: u32 },
}

impl Container {
    fn from_single(low: u16) -> Self {
        Container::Array(vec![low])
    }

    #[inline]
    fn card(&self) -> u32 {
        match self {
            Container::Array(v) => v.len() as u32,
            Container::Bitset { card, .. } => *card,
        }
    }

    #[inline]
    fn is_empty(&self) -> bool {
        self.card() == 0
    }

    fn contains(&self, low: u16) -> bool {
        match self {
            Container::Array(v) => v.binary_search(&low).is_ok(),
            Container::Bitset { words, .. } => {
                let idx = (low as usize) >> 6;
                let bit = (low as usize) & 63;
                (words[idx] & (1u64 << bit)) != 0
            }
        }
    }

    fn array_to_bitset(vals: &[u16]) -> Container {
        let mut words = Box::new([0u64; BITSET_WORDS]);
        for &v in vals {
            let idx = (v as usize) >> 6;
            let bit = (v as usize) & 63;
            words[idx] |= 1u64 << bit;
        }
        Container::Bitset { words, card: vals.len() as u32 }
    }

    fn bitset_to_array(words: &[u64; BITSET_WORDS], card: u32) -> Container {
        let mut out = Vec::with_capacity(card as usize);
        for (wi, &word) in words.iter().enumerate() {
            let mut w = word;
            let base = (wi as u16) << 6;
            while w != 0 {
                let tz = w.trailing_zeros() as u16;
                out.push(base + tz);
                w &= w - 1;
            }
        }
        Container::Array(out)
    }

    fn add(&mut self, low: u16) -> bool {
        match self {
            Container::Array(v) => match v.binary_search(&low) {
                Ok(_) => false,
                Err(pos) => {
                    if v.len() >= ARRAY_MAX_CARD {
                        let mut next = Self::array_to_bitset(v);
                        next.add(low);
                        *self = next;
                        true
                    } else {
                        v.insert(pos, low);
                        true
                    }
                }
            },
            Container::Bitset { words, card } => {
                let idx = (low as usize) >> 6;
                let mask = 1u64 << ((low as usize) & 63);
                if (words[idx] & mask) != 0 {
                    false
                } else {
                    words[idx] |= mask;
                    *card += 1;
                    true
                }
            }
        }
    }

    fn remove(&mut self, low: u16) -> bool {
        match self {
            Container::Array(v) => match v.binary_search(&low) {
                Ok(pos) => {
                    v.remove(pos);
                    true
                }
                Err(_) => false,
            },
            Container::Bitset { words, card } => {
                let idx = (low as usize) >> 6;
                let mask = 1u64 << ((low as usize) & 63);
                if (words[idx] & mask) == 0 {
                    false
                } else {
                    words[idx] &= !mask;
                    *card -= 1;
                    if *card as usize <= ARRAY_MAX_CARD {
                        *self = Self::bitset_to_array(words, *card);
                    }
                    true
                }
            }
        }
    }

    fn and(a: &Container, b: &Container) -> Option<Container> {
        let res = match (a, b) {
            (Container::Array(av), Container::Array(bv)) => {
                let mut out = Vec::new();
                let (mut i, mut j) = (0usize, 0usize);
                while i < av.len() && j < bv.len() {
                    if av[i] < bv[j] {
                        i += 1;
                    } else if av[i] > bv[j] {
                        j += 1;
                    } else {
                        out.push(av[i]);
                        i += 1;
                        j += 1;
                    }
                }
                Container::Array(out)
            }
            (Container::Array(av), Container::Bitset { words, .. })
            | (Container::Bitset { words, .. }, Container::Array(av)) => {
                let mut out = Vec::new();
                for &v in av {
                    let idx = (v as usize) >> 6;
                    if (words[idx] & (1u64 << ((v as usize) & 63))) != 0 {
                        out.push(v);
                    }
                }
                Container::Array(out)
            }
            (Container::Bitset { words: aw, .. }, Container::Bitset { words: bw, .. }) => {
                let mut words = Box::new([0u64; BITSET_WORDS]);
                let mut card = 0u32;
                for i in 0..BITSET_WORDS {
                    let w = aw[i] & bw[i];
                    words[i] = w;
                    card += w.count_ones();
                }
                if card == 0 {
                    return None;
                }
                if card as usize <= ARRAY_MAX_CARD {
                    Self::bitset_to_array(&words, card)
                } else {
                    Container::Bitset { words, card }
                }
            }
        };
        if res.is_empty() { None } else { Some(res) }
    }

    fn and_cardinality(a: &Container, b: &Container) -> u32 {
        match (a, b) {
            (Container::Array(av), Container::Array(bv)) => {
                let mut count = 0u32;
                let (mut i, mut j) = (0usize, 0usize);
                while i < av.len() && j < bv.len() {
                    if av[i] < bv[j] {
                        i += 1;
                    } else if av[i] > bv[j] {
                        j += 1;
                    } else {
                        count += 1;
                        i += 1;
                        j += 1;
                    }
                }
                count
            }
            (Container::Array(av), Container::Bitset { words, .. })
            | (Container::Bitset { words, .. }, Container::Array(av)) => {
                let mut count = 0u32;
                for &v in av {
                    let idx = (v as usize) >> 6;
                    if (words[idx] & (1u64 << ((v as usize) & 63))) != 0 {
                        count += 1;
                    }
                }
                count
            }
            (Container::Bitset { words: aw, .. }, Container::Bitset { words: bw, .. }) => {
                let mut count = 0u32;
                for i in 0..BITSET_WORDS {
                    count += (aw[i] & bw[i]).count_ones();
                }
                count
            }
        }
    }

    fn or(a: &Container, b: &Container) -> Container {
        match (a, b) {
            (Container::Array(av), Container::Array(bv)) => {
                let mut out = Vec::with_capacity(av.len() + bv.len());
                let (mut i, mut j) = (0usize, 0usize);
                while i < av.len() && j < bv.len() {
                    if av[i] < bv[j] {
                        out.push(av[i]);
                        i += 1;
                    } else if av[i] > bv[j] {
                        out.push(bv[j]);
                        j += 1;
                    } else {
                        out.push(av[i]);
                        i += 1;
                        j += 1;
                    }
                }
                out.extend_from_slice(&av[i..]);
                out.extend_from_slice(&bv[j..]);
                if out.len() > ARRAY_MAX_CARD {
                    Self::array_to_bitset(&out)
                } else {
                    Container::Array(out)
                }
            }
            (Container::Array(av), Container::Bitset { words, card })
            | (Container::Bitset { words, card }, Container::Array(av)) => {
                let mut w = words.clone();
                let mut c = *card;
                for &v in av {
                    let idx = (v as usize) >> 6;
                    let mask = 1u64 << ((v as usize) & 63);
                    if (w[idx] & mask) == 0 {
                        w[idx] |= mask;
                        c += 1;
                    }
                }
                Container::Bitset { words: w, card: c }
            }
            (Container::Bitset { words: aw, .. }, Container::Bitset { words: bw, .. }) => {
                let mut words = Box::new([0u64; BITSET_WORDS]);
                let mut card = 0u32;
                for i in 0..BITSET_WORDS {
                    let w = aw[i] | bw[i];
                    words[i] = w;
                    card += w.count_ones();
                }
                Container::Bitset { words, card }
            }
        }
    }

    fn or_in_place(&mut self, other: &Container) {
        match (self, other) {
            (Container::Bitset { words, card }, Container::Bitset { words: bw, .. }) => {
                let mut c = 0u32;
                for i in 0..BITSET_WORDS {
                    let w = words[i] | bw[i];
                    words[i] = w;
                    c += w.count_ones();
                }
                *card = c;
            }
            (Container::Bitset { words, card }, Container::Array(bv)) => {
                let mut c = *card;
                for &v in bv {
                    let idx = (v as usize) >> 6;
                    let mask = 1u64 << ((v as usize) & 63);
                    if (words[idx] & mask) == 0 {
                        words[idx] |= mask;
                        c += 1;
                    }
                }
                *card = c;
            }
            (target @ Container::Array(_), Container::Bitset { words, card }) => {
                let mut w = words.clone();
                let mut c = *card;
                if let Container::Array(av) = target {
                    for &v in av.iter() {
                        let idx = (v as usize) >> 6;
                        let mask = 1u64 << ((v as usize) & 63);
                        if (w[idx] & mask) == 0 {
                            w[idx] |= mask;
                            c += 1;
                        }
                    }
                }
                *target = Container::Bitset { words: w, card: c };
            }
            (target @ Container::Array(_), Container::Array(bv)) => {
                let next = Container::or(target, &Container::Array(bv.clone()));
                *target = next;
            }
        }
    }

    fn and_not(a: &Container, b: &Container) -> Option<Container> {
        let res = match (a, b) {
            (Container::Array(av), Container::Array(bv)) => {
                let mut out = Vec::with_capacity(av.len());
                let (mut i, mut j) = (0usize, 0usize);
                while i < av.len() && j < bv.len() {
                    if av[i] < bv[j] {
                        out.push(av[i]);
                        i += 1;
                    } else if av[i] > bv[j] {
                        j += 1;
                    } else {
                        i += 1;
                        j += 1;
                    }
                }
                out.extend_from_slice(&av[i..]);
                Container::Array(out)
            }
            (Container::Array(av), Container::Bitset { words, .. }) => {
                let mut out = Vec::new();
                for &v in av {
                    let idx = (v as usize) >> 6;
                    if (words[idx] & (1u64 << ((v as usize) & 63))) == 0 {
                        out.push(v);
                    }
                }
                Container::Array(out)
            }
            (Container::Bitset { words, card }, Container::Array(bv)) => {
                let mut w = words.clone();
                let mut c = *card;
                for &v in bv {
                    let idx = (v as usize) >> 6;
                    let mask = 1u64 << ((v as usize) & 63);
                    if (w[idx] & mask) != 0 {
                        w[idx] &= !mask;
                        c -= 1;
                    }
                }
                if c == 0 {
                    return None;
                }
                if c as usize <= ARRAY_MAX_CARD {
                    Self::bitset_to_array(&w, c)
                } else {
                    Container::Bitset { words: w, card: c }
                }
            }
            (Container::Bitset { words: aw, .. }, Container::Bitset { words: bw, .. }) => {
                let mut words = Box::new([0u64; BITSET_WORDS]);
                let mut card = 0u32;
                for i in 0..BITSET_WORDS {
                    let w = aw[i] & !bw[i];
                    words[i] = w;
                    card += w.count_ones();
                }
                if card == 0 {
                    return None;
                }
                if card as usize <= ARRAY_MAX_CARD {
                    Self::bitset_to_array(&words, card)
                } else {
                    Container::Bitset { words, card }
                }
            }
        };
        if res.is_empty() { None } else { Some(res) }
    }

    fn for_each<F: FnMut(u16)>(&self, mut f: F) {
        match self {
            Container::Array(v) => {
                for &val in v {
                    f(val);
                }
            }
            Container::Bitset { words, .. } => {
                for (wi, &word) in words.iter().enumerate() {
                    let mut w = word;
                    let base = (wi as u16) << 6;
                    while w != 0 {
                        let tz = w.trailing_zeros() as u16;
                        f(base + tz);
                        w &= w - 1;
                    }
                }
            }
        }
    }

    fn encode(&self, out: &mut Vec<u8>) {
        match self {
            Container::Array(v) => {
                out.push(0); // kind = array
                out.push(0); // reserved
                write_u16(out, v.len() as u16);
                for &val in v {
                    write_u16(out, val);
                }
            }
            Container::Bitset { words, card } => {
                out.push(1); // kind = bitset
                out.push(0); // reserved
                write_u32(out, *card);
                for &w in words.iter() {
                    out.extend_from_slice(&w.to_le_bytes());
                }
            }
        }
    }

    fn decode(r: &mut Reader<'_>) -> Result<Container, u32> {
        let kind = r.read_u8()?;
        let _reserved = r.read_u8()?;
        match kind {
            0 => {
                let card = r.read_u16()? as usize;
                if card == 0 || card > ARRAY_MAX_CARD || r.remaining() < card * 2 {
                    return Err(ERR_BAD_INPUT);
                }
                let mut vals = Vec::with_capacity(card);
                let mut prev: i32 = -1;
                for _ in 0..card {
                    let v = r.read_u16()?;
                    if (v as i32) <= prev {
                        return Err(ERR_BAD_INPUT);
                    }
                    prev = v as i32;
                    vals.push(v);
                }
                Ok(Container::Array(vals))
            }
            1 => {
                let declared_card = r.read_u32()?;
                if (declared_card as usize) <= ARRAY_MAX_CARD || declared_card > 65_536 {
                    return Err(ERR_BAD_INPUT);
                }
                let raw = r.read_bytes(BITSET_WORDS * 8)?;
                let mut words = Box::new([0u64; BITSET_WORDS]);
                let mut actual_card = 0u32;
                for i in 0..BITSET_WORDS {
                    let off = i * 8;
                    let w = u64::from_le_bytes([
                        raw[off],
                        raw[off + 1],
                        raw[off + 2],
                        raw[off + 3],
                        raw[off + 4],
                        raw[off + 5],
                        raw[off + 6],
                        raw[off + 7],
                    ]);
                    words[i] = w;
                    actual_card += w.count_ones();
                }
                if actual_card != declared_card {
                    return Err(ERR_BAD_INPUT);
                }
                Ok(Container::Bitset { words, card: actual_card })
            }
            _ => Err(ERR_BAD_INPUT),
        }
    }
}

#[derive(Clone, Default)]
struct RoaringBitmap {
    keys: Vec<u16>,
    containers: Vec<Container>,
}

impl RoaringBitmap {
    fn new() -> Self {
        Self { keys: Vec::new(), containers: Vec::new() }
    }

    fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }

    fn cardinality(&self) -> u32 {
        let mut sum = 0u32;
        for c in &self.containers {
            sum += c.card();
        }
        sum
    }

    fn contains(&self, value: u32) -> bool {
        let key = (value >> 16) as u16;
        let low = (value & 0xFFFF) as u16;
        match self.keys.binary_search(&key) {
            Ok(pos) => self.containers[pos].contains(low),
            Err(_) => false,
        }
    }

    fn add(&mut self, value: u32) -> bool {
        let key = (value >> 16) as u16;
        let low = (value & 0xFFFF) as u16;
        match self.keys.binary_search(&key) {
            Ok(pos) => self.containers[pos].add(low),
            Err(pos) => {
                self.keys.insert(pos, key);
                self.containers.insert(pos, Container::from_single(low));
                true
            }
        }
    }

    fn remove(&mut self, value: u32) -> bool {
        let key = (value >> 16) as u16;
        let low = (value & 0xFFFF) as u16;
        match self.keys.binary_search(&key) {
            Ok(pos) => {
                let removed = self.containers[pos].remove(low);
                if removed && self.containers[pos].is_empty() {
                    self.keys.remove(pos);
                    self.containers.remove(pos);
                }
                removed
            }
            Err(_) => false,
        }
    }

    fn and(a: &RoaringBitmap, b: &RoaringBitmap) -> RoaringBitmap {
        let mut out = RoaringBitmap::new();
        let (mut i, mut j) = (0usize, 0usize);
        while i < a.keys.len() && j < b.keys.len() {
            if a.keys[i] < b.keys[j] {
                i += 1;
            } else if a.keys[i] > b.keys[j] {
                j += 1;
            } else {
                if let Some(c) = Container::and(&a.containers[i], &b.containers[j]) {
                    out.keys.push(a.keys[i]);
                    out.containers.push(c);
                }
                i += 1;
                j += 1;
            }
        }
        out
    }

    fn and_cardinality(a: &RoaringBitmap, b: &RoaringBitmap) -> u32 {
        let mut count = 0u32;
        let (mut i, mut j) = (0usize, 0usize);
        while i < a.keys.len() && j < b.keys.len() {
            if a.keys[i] < b.keys[j] {
                i += 1;
            } else if a.keys[i] > b.keys[j] {
                j += 1;
            } else {
                count += Container::and_cardinality(&a.containers[i], &b.containers[j]);
                i += 1;
                j += 1;
            }
        }
        count
    }

    fn or(a: &RoaringBitmap, b: &RoaringBitmap) -> RoaringBitmap {
        let mut out = RoaringBitmap::new();
        let (mut i, mut j) = (0usize, 0usize);
        while i < a.keys.len() && j < b.keys.len() {
            if a.keys[i] < b.keys[j] {
                out.keys.push(a.keys[i]);
                out.containers.push(a.containers[i].clone());
                i += 1;
            } else if a.keys[i] > b.keys[j] {
                out.keys.push(b.keys[j]);
                out.containers.push(b.containers[j].clone());
                j += 1;
            } else {
                out.keys.push(a.keys[i]);
                out.containers.push(Container::or(&a.containers[i], &b.containers[j]));
                i += 1;
                j += 1;
            }
        }
        while i < a.keys.len() {
            out.keys.push(a.keys[i]);
            out.containers.push(a.containers[i].clone());
            i += 1;
        }
        while j < b.keys.len() {
            out.keys.push(b.keys[j]);
            out.containers.push(b.containers[j].clone());
            j += 1;
        }
        out
    }

    fn or_in_place(&mut self, other: &RoaringBitmap) {
        let mut hint = 0usize;
        for j in 0..other.keys.len() {
            let ok = other.keys[j];
            let oc = &other.containers[j];
            while hint < self.keys.len() && self.keys[hint] < ok {
                hint += 1;
            }
            if hint < self.keys.len() && self.keys[hint] == ok {
                self.containers[hint].or_in_place(oc);
                hint += 1;
            } else {
                match self.keys[hint..].binary_search(&ok) {
                    Ok(rel) => {
                        let idx = hint + rel;
                        self.containers[idx].or_in_place(oc);
                        hint = idx + 1;
                    }
                    Err(rel) => {
                        let idx = hint + rel;
                        self.keys.insert(idx, ok);
                        self.containers.insert(idx, oc.clone());
                        hint = idx + 1;
                    }
                }
            }
        }
    }

    fn and_not(a: &RoaringBitmap, b: &RoaringBitmap) -> RoaringBitmap {
        let mut out = RoaringBitmap::new();
        let (mut i, mut j) = (0usize, 0usize);
        while i < a.keys.len() && j < b.keys.len() {
            if a.keys[i] < b.keys[j] {
                out.keys.push(a.keys[i]);
                out.containers.push(a.containers[i].clone());
                i += 1;
            } else if a.keys[i] > b.keys[j] {
                j += 1;
            } else {
                if let Some(c) = Container::and_not(&a.containers[i], &b.containers[j]) {
                    out.keys.push(a.keys[i]);
                    out.containers.push(c);
                }
                i += 1;
                j += 1;
            }
        }
        while i < a.keys.len() {
            out.keys.push(a.keys[i]);
            out.containers.push(a.containers[i].clone());
            i += 1;
        }
        out
    }

    fn to_vec(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.cardinality() as usize);
        for (idx, &key) in self.keys.iter().enumerate() {
            let high = (key as u32) << 16;
            self.containers[idx].for_each(|low| out.push(high | (low as u32)));
        }
        out
    }

    fn for_each<F: FnMut(u32)>(&self, mut f: F) {
        for (idx, &key) in self.keys.iter().enumerate() {
            let high = (key as u32) << 16;
            self.containers[idx].for_each(|low| f(high | (low as u32)));
        }
    }

    fn encode(&self, out: &mut Vec<u8>) {
        write_u32(out, self.keys.len() as u32);
        for (idx, &key) in self.keys.iter().enumerate() {
            write_u16(out, key);
            self.containers[idx].encode(out);
        }
    }

    fn decode(r: &mut Reader<'_>) -> Result<RoaringBitmap, u32> {
        let count = r.read_u32()? as usize;
        if count > 65_536 || count > r.remaining() / 5 {
            return Err(ERR_BAD_INPUT);
        }
        let mut keys = Vec::with_capacity(count);
        let mut containers = Vec::with_capacity(count);
        let mut prev: i32 = -1;
        for _ in 0..count {
            let key = r.read_u16()?;
            if (key as i32) <= prev {
                return Err(ERR_BAD_INPUT);
            }
            prev = key as i32;
            let c = Container::decode(r)?;
            keys.push(key);
            containers.push(c);
        }
        Ok(RoaringBitmap { keys, containers })
    }
}

// ---------------------------------------------------------------------------
// Segment Trie + Interned Doc/Segment Tables
// ---------------------------------------------------------------------------

struct TrieNode {
    parent: u32,
    seg_id: u32,
    full_path: String,
    children: BTreeMap<u32, u32>, // segId -> nodeId
    direct: RoaringBitmap,
    subtree: RoaringBitmap,
}

struct TaxonomyIndex {
    docs: Vec<String>,
    doc_to_id: BTreeMap<String, u32>,
    segs: Vec<String>,
    seg_to_id: BTreeMap<String, u32>,
    nodes: Vec<TrieNode>,
    doc_direct_nodes: Vec<BTreeSet<u32>>,
}

#[inline]
fn is_taxonomy_ws(c: char) -> bool {
    c.is_whitespace() || c == '\u{FEFF}'
}

#[inline]
fn trim_taxonomy(s: &str) -> &str {
    s.trim_matches(is_taxonomy_ws)
}

fn split_path(path: &str) -> Vec<&str> {
    path.split('/')
        .map(trim_taxonomy)
        .filter(|s| !s.is_empty())
        .collect()
}

impl TaxonomyIndex {
    fn new() -> Self {
        let root = TrieNode {
            parent: NO_ID,
            seg_id: NO_ID,
            full_path: String::new(),
            children: BTreeMap::new(),
            direct: RoaringBitmap::new(),
            subtree: RoaringBitmap::new(),
        };
        Self {
            docs: Vec::new(),
            doc_to_id: BTreeMap::new(),
            segs: Vec::new(),
            seg_to_id: BTreeMap::new(),
            nodes: vec![root],
            doc_direct_nodes: Vec::new(),
        }
    }

    fn intern_doc(&mut self, handle: &str) -> Result<u32, u32> {
        if let Some(&id) = self.doc_to_id.get(handle) {
            return Ok(id);
        }
        if self.docs.len() >= MAX_DOCS {
            return Err(ERR_LIMIT);
        }
        let id = self.docs.len() as u32;
        self.docs.push(handle.to_string());
        self.doc_to_id.insert(handle.to_string(), id);
        self.doc_direct_nodes.push(BTreeSet::new());
        Ok(id)
    }

    fn intern_seg(&mut self, seg: &str) -> Result<u32, u32> {
        if let Some(&id) = self.seg_to_id.get(seg) {
            return Ok(id);
        }
        if self.segs.len() >= MAX_SEGS {
            return Err(ERR_LIMIT);
        }
        let id = self.segs.len() as u32;
        self.segs.push(seg.to_string());
        self.seg_to_id.insert(seg.to_string(), id);
        Ok(id)
    }

    fn ensure_path(&mut self, raw_path: &str) -> Result<Option<u32>, u32> {
        let parts = split_path(raw_path);
        if parts.is_empty() {
            return Ok(None);
        }
        let mut curr = 0u32;
        for part in parts {
            let seg_id = self.intern_seg(part)?;
            let next = self.nodes[curr as usize].children.get(&seg_id).copied();
            if let Some(child_id) = next {
                curr = child_id;
            } else {
                if self.nodes.len() >= MAX_NODES {
                    return Err(ERR_LIMIT);
                }
                let node_id = self.nodes.len() as u32;
                let full_path = if curr == 0 {
                    part.to_string()
                } else {
                    let mut p = self.nodes[curr as usize].full_path.clone();
                    p.push('/');
                    p.push_str(part);
                    p
                };
                self.nodes.push(TrieNode {
                    parent: curr,
                    seg_id,
                    full_path,
                    children: BTreeMap::new(),
                    direct: RoaringBitmap::new(),
                    subtree: RoaringBitmap::new(),
                });
                self.nodes[curr as usize].children.insert(seg_id, node_id);
                curr = node_id;
            }
        }
        Ok(Some(curr))
    }

    fn navigate(&self, raw_path: &str) -> Option<u32> {
        let parts = split_path(raw_path);
        if parts.is_empty() {
            return Some(0);
        }
        let mut curr = 0u32;
        for part in parts {
            let &seg_id = self.seg_to_id.get(part)?;
            curr = *self.nodes[curr as usize].children.get(&seg_id)?;
        }
        Some(curr)
    }

    fn bind(&mut self, handle: &str, raw_path: &str) -> Result<bool, u32> {
        if handle.is_empty() {
            return Ok(false);
        }
        let target = match self.ensure_path(raw_path)? {
            Some(id) => id,
            None => return Ok(false),
        };
        let doc_id = self.intern_doc(handle)?;
        if !self.nodes[target as usize].direct.add(doc_id) {
            return Ok(false);
        }
        self.doc_direct_nodes[doc_id as usize].insert(target);
        let mut curr = target;
        loop {
            self.nodes[curr as usize].subtree.add(doc_id);
            if curr == 0 {
                break;
            }
            curr = self.nodes[curr as usize].parent;
        }
        Ok(true)
    }

    /// Stateless shared-ancestor removal: early-stops as soon as a node still holds `doc_id`
    /// directly or in any child's subtree bitmap.
    fn unbind_doc_id(&mut self, doc_id: u32, raw_path: &str) -> bool {
        if doc_id as usize >= self.docs.len() {
            return false;
        }
        let target = match self.navigate(raw_path) {
            Some(id) if id != 0 => id,
            _ => return false,
        };
        if !self.nodes[target as usize].direct.remove(doc_id) {
            return false;
        }
        self.doc_direct_nodes[doc_id as usize].remove(&target);
        let mut curr = target;
        loop {
            let still_present = self.nodes[curr as usize].direct.contains(doc_id)
                || self.nodes[curr as usize]
                    .children
                    .values()
                    .any(|&child_id| self.nodes[child_id as usize].subtree.contains(doc_id));
            if still_present {
                break;
            }
            self.nodes[curr as usize].subtree.remove(doc_id);
            if curr == 0 {
                break;
            }
            curr = self.nodes[curr as usize].parent;
        }
        true
    }

    fn eval_facet_bitmap(
        &self,
        all_of: &[&str],
        any_of: &[&str],
        exclude: &[&str],
    ) -> RoaringBitmap {
        if all_of.is_empty() && any_of.is_empty() {
            let mut base = self.nodes[0].subtree.clone();
            for p in exclude {
                if let Some(nid) = self.navigate(p) {
                    base = RoaringBitmap::and_not(&base, &self.nodes[nid as usize].subtree);
                    if base.is_empty() {
                        return base;
                    }
                }
            }
            return base;
        }

        let mut base_opt: Option<RoaringBitmap> = None;

        if !all_of.is_empty() {
            let mut node_ids: Vec<(u32, u32)> = Vec::with_capacity(all_of.len());
            for p in all_of {
                match self.navigate(p) {
                    Some(nid) => {
                        let card = self.nodes[nid as usize].subtree.cardinality();
                        if card == 0 {
                            return RoaringBitmap::new();
                        }
                        node_ids.push((card, nid));
                    }
                    None => return RoaringBitmap::new(),
                }
            }
            node_ids.sort_by_key(|&(card, _)| card);
            let mut acc = self.nodes[node_ids[0].1 as usize].subtree.clone();
            for &(_, nid) in &node_ids[1..] {
                acc = RoaringBitmap::and(&acc, &self.nodes[nid as usize].subtree);
                if acc.is_empty() {
                    return acc;
                }
            }
            base_opt = Some(acc);
        }

        if !any_of.is_empty() {
            let mut union = RoaringBitmap::new();
            for p in any_of {
                if let Some(nid) = self.navigate(p) {
                    if union.is_empty() {
                        union = self.nodes[nid as usize].subtree.clone();
                    } else {
                        union = RoaringBitmap::or(&union, &self.nodes[nid as usize].subtree);
                    }
                }
            }
            if union.is_empty() {
                return union;
            }
            base_opt = Some(match base_opt {
                Some(b) => RoaringBitmap::and(&b, &union),
                None => union,
            });
        }

        let mut base = base_opt.unwrap_or_default();
        if base.is_empty() {
            return base;
        }

        for p in exclude {
            if let Some(nid) = self.navigate(p) {
                base = RoaringBitmap::and_not(&base, &self.nodes[nid as usize].subtree);
                if base.is_empty() {
                    return base;
                }
            }
        }
        base
    }

    fn export_snapshot(&self) -> Result<Vec<u8>, u32> {
        let mut out = Vec::with_capacity(256 + self.nodes.len() * 32);
        out.extend_from_slice(&QPTX_MAGIC);
        out.push(FORMAT_VERSION as u8);
        out.push(0); // reserved
        write_u16(&mut out, 0); // reserved
        write_u32(&mut out, self.docs.len() as u32);
        write_u32(&mut out, self.segs.len() as u32);
        write_u32(&mut out, self.nodes.len() as u32);

        for d in &self.docs {
            write_str_u32(&mut out, d)?;
        }
        for s in &self.segs {
            write_str_u32(&mut out, s)?;
        }
        for n in &self.nodes {
            write_u32(&mut out, n.parent);
            write_u32(&mut out, n.seg_id);
            n.direct.encode(&mut out);
            n.subtree.encode(&mut out);
        }
        if out.len() > MAX_SNAPSHOT_BYTES {
            return Err(ERR_LIMIT);
        }
        Ok(out)
    }

    fn import_snapshot(bytes: &[u8]) -> Result<Self, u32> {
        if bytes.len() > MAX_SNAPSHOT_BYTES || bytes.len() < 20 {
            return Err(ERR_BAD_INPUT);
        }
        let mut r = Reader::new(bytes);
        let magic = r.read_bytes(4)?;
        if magic != QPTX_MAGIC {
            return Err(ERR_BAD_INPUT);
        }
        let version = r.read_u8()?;
        if version != FORMAT_VERSION as u8 {
            return Err(ERR_BAD_INPUT);
        }
        let _r1 = r.read_u8()?;
        let _r2 = r.read_u16()?;

        let doc_count = r.read_u32()? as usize;
        let seg_count = r.read_u32()? as usize;
        let node_count = r.read_u32()? as usize;
        if doc_count > MAX_DOCS || seg_count > MAX_SEGS || node_count == 0 || node_count > MAX_NODES {
            return Err(ERR_BAD_INPUT);
        }
        if doc_count > r.remaining() / 4 {
            return Err(ERR_BAD_INPUT);
        }

        let mut docs = Vec::with_capacity(doc_count);
        let mut doc_to_id = BTreeMap::new();
        for i in 0..doc_count {
            let s = r.read_str_u32()?.to_string();
            if doc_to_id.contains_key(&s) {
                return Err(ERR_BAD_INPUT);
            }
            doc_to_id.insert(s.clone(), i as u32);
            docs.push(s);
        }

        if seg_count > r.remaining() / 4 {
            return Err(ERR_BAD_INPUT);
        }
        let mut segs = Vec::with_capacity(seg_count);
        let mut seg_to_id = BTreeMap::new();
        for i in 0..seg_count {
            let s = r.read_str_u32()?.to_string();
            if s.is_empty()
                || trim_taxonomy(&s) != s
                || s.contains('/')
                || seg_to_id.contains_key(&s)
            {
                return Err(ERR_BAD_INPUT);
            }
            seg_to_id.insert(s.clone(), i as u32);
            segs.push(s);
        }

        if node_count > r.remaining() / 16 {
            return Err(ERR_BAD_INPUT);
        }
        let mut nodes: Vec<TrieNode> = Vec::with_capacity(node_count);
        let mut doc_direct_nodes = vec![BTreeSet::new(); doc_count];

        for nid in 0..node_count {
            let parent = r.read_u32()?;
            let seg_id = r.read_u32()?;
            let direct = RoaringBitmap::decode(&mut r)?;
            let subtree = RoaringBitmap::decode(&mut r)?;

            let full_path = if nid == 0 {
                if parent != NO_ID || seg_id != NO_ID {
                    return Err(ERR_BAD_INPUT);
                }
                String::new()
            } else {
                if (parent as usize) >= nid || (seg_id as usize) >= seg_count {
                    return Err(ERR_BAD_INPUT);
                }
                if nodes[parent as usize].children.contains_key(&seg_id) {
                    return Err(ERR_BAD_INPUT);
                }
                let seg = &segs[seg_id as usize];
                let full_len = if parent == 0 {
                    seg.len()
                } else {
                    nodes[parent as usize].full_path.len() + 1 + seg.len()
                };
                if full_len > MAX_STRING_BYTES {
                    return Err(ERR_BAD_INPUT);
                }
                nodes[parent as usize].children.insert(seg_id, nid as u32);
                if parent == 0 {
                    seg.clone()
                } else {
                    let mut p = String::with_capacity(full_len);
                    p.push_str(&nodes[parent as usize].full_path);
                    p.push('/');
                    p.push_str(seg);
                    p
                }
            };

            let mut invalid_doc = nid == 0 && !direct.is_empty();
            direct.for_each(|did| {
                if (did as usize) >= doc_count || !subtree.contains(did) {
                    invalid_doc = true;
                } else {
                    doc_direct_nodes[did as usize].insert(nid as u32);
                }
            });
            subtree.for_each(|did| {
                if (did as usize) >= doc_count
                    || (nid != 0 && !nodes[parent as usize].subtree.contains(did))
                {
                    invalid_doc = true;
                }
            });
            if invalid_doc {
                return Err(ERR_BAD_INPUT);
            }

            nodes.push(TrieNode {
                parent,
                seg_id,
                full_path,
                children: BTreeMap::new(),
                direct,
                subtree,
            });
        }

        if r.remaining() != 0 {
            return Err(ERR_BAD_INPUT);
        }

        // Bottom-up closure check: every subtree doc must exist in direct or a child's subtree.
        for nid in (0..node_count).rev() {
            if nodes[nid].children.is_empty() {
                if nodes[nid].subtree.cardinality() != nodes[nid].direct.cardinality() {
                    return Err(ERR_BAD_INPUT);
                }
                continue;
            }
            let mut expected = nodes[nid].direct.clone();
            let child_ids: Vec<u32> = nodes[nid].children.values().copied().collect();
            for cid in child_ids {
                expected.or_in_place(&nodes[cid as usize].subtree);
            }
            if expected.cardinality() != nodes[nid].subtree.cardinality() {
                return Err(ERR_BAD_INPUT);
            }
        }

        Ok(Self { docs, doc_to_id, segs, seg_to_id, nodes, doc_direct_nodes })
    }
}

fn read_str_list<'a>(r: &mut Reader<'a>) -> Result<Vec<&'a str>, u32> {
    let count = r.read_u32()? as usize;
    if count > MAX_QUERY_TERMS {
        return Err(ERR_LIMIT);
    }
    if count > r.remaining() / 2 {
        return Err(ERR_BAD_INPUT);
    }
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        out.push(r.read_str_u16()?);
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Exported C/WASM ABI v1 (zero host imports)
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn abi_version() -> i32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn format_version() -> i32 {
    FORMAT_VERSION
}

#[no_mangle]
pub extern "C" fn last_error_code() -> u32 {
    state_mut().last_err
}

#[no_mangle]
pub extern "C" fn out_ptr() -> u32 {
    state_mut().out_buf.as_ptr() as u32
}

#[no_mangle]
pub extern "C" fn out_len() -> u32 {
    state_mut().out_buf.len() as u32
}

#[no_mangle]
pub extern "C" fn alloc(len: u32) -> u32 {
    if len == 0 {
        return 0;
    }
    let layout = match Layout::from_size_align(len as usize, 1) {
        Ok(l) => l,
        Err(_) => return 0,
    };
    let ptr = unsafe { rust_alloc(layout) };
    ptr as u32
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: u32, len: u32) {
    if ptr == 0 || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len as usize, 1) {
        unsafe { rust_dealloc(ptr as *mut u8, layout) };
    }
}

#[no_mangle]
pub extern "C" fn idx_create() -> u32 {
    set_err(ERR_OK);
    alloc_handle(TaxonomyIndex::new())
}

#[no_mangle]
pub extern "C" fn idx_free(h: u32) {
    arena_mut().remove(&h);
}

#[no_mangle]
pub extern "C" fn idx_export_snapshot(h: u32) -> u32 {
    let Some(idx) = arena_mut().get(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    match idx.export_snapshot() {
        Ok(bytes) => {
            set_out(bytes);
            set_err(ERR_OK);
            1
        }
        Err(e) => {
            set_err(e);
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn idx_import_snapshot(ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let idx = match TaxonomyIndex::import_snapshot(bytes) {
        Ok(v) => v,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let h = alloc_handle(idx);
    set_err(ERR_OK);
    h
}

#[no_mangle]
pub extern "C" fn idx_ensure_paths(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Some(idx) = arena_mut().get_mut(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let mut r = Reader::new(bytes);
    let count = match r.read_u32() {
        Ok(c) => c as usize,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    if count > MAX_BATCH_ITEMS {
        set_err(ERR_LIMIT);
        return 0;
    }
    if count > r.remaining() / 2 {
        set_err(ERR_BAD_INPUT);
        return 0;
    }
    let mut paths: Vec<&str> = Vec::with_capacity(count);
    for _ in 0..count {
        let path = match r.read_str_u16() {
            Ok(p) => p,
            Err(e) => {
                set_err(e);
                return 0;
            }
        };
        paths.push(path);
    }
    if r.remaining() != 0 {
        set_err(ERR_BAD_INPUT);
        return 0;
    }
    // Pre-validate MAX_SEGS / MAX_NODES before mutating `idx` so errors leave no partial paths.
    let mut new_segs: BTreeMap<&str, usize> = BTreeMap::new();
    let mut new_nodes: BTreeMap<(Result<u32, usize>, Result<u32, usize>), usize> = BTreeMap::new();
    for &path in &paths {
        let parts = split_path(path);
        if parts.is_empty() {
            continue;
        }
        let mut curr: Result<u32, usize> = Ok(0);
        for part in parts {
            let seg_key: Result<u32, usize> = if let Some(&sid) = idx.seg_to_id.get(part) {
                Ok(sid)
            } else if let Some(&vsid) = new_segs.get(part) {
                Err(vsid)
            } else {
                let vsid = new_segs.len();
                if idx.segs.len() + vsid >= MAX_SEGS {
                    set_err(ERR_LIMIT);
                    return 0;
                }
                new_segs.insert(part, vsid);
                Err(vsid)
            };
            let existing_child = match (curr, seg_key) {
                (Ok(nid), Ok(sid)) => idx.nodes[nid as usize].children.get(&sid).copied(),
                _ => None,
            };
            if let Some(child_id) = existing_child {
                curr = Ok(child_id);
            } else if let Some(&vnid) = new_nodes.get(&(curr, seg_key)) {
                curr = Err(vnid);
            } else {
                let vnid = new_nodes.len();
                if idx.nodes.len() + vnid >= MAX_NODES {
                    set_err(ERR_LIMIT);
                    return 0;
                }
                new_nodes.insert((curr, seg_key), vnid);
                curr = Err(vnid);
            }
        }
    }
    for path in paths {
        if let Err(e) = idx.ensure_path(path) {
            set_err(e);
            return 0;
        }
    }
    set_err(ERR_OK);
    1
}

#[no_mangle]
pub extern "C" fn idx_bind_batch(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Some(idx) = arena_mut().get_mut(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let mut r = Reader::new(bytes);
    let count = match r.read_u32() {
        Ok(c) => c as usize,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    if count > MAX_BATCH_ITEMS {
        set_err(ERR_LIMIT);
        return 0;
    }
    if count > r.remaining() / 4 {
        set_err(ERR_BAD_INPUT);
        return 0;
    }
    let mut items: Vec<(&str, &str)> = Vec::with_capacity(count);
    for _ in 0..count {
        let handle = match r.read_str_u16() {
            Ok(s) => s,
            Err(e) => {
                set_err(e);
                return 0;
            }
        };
        let path = match r.read_str_u16() {
            Ok(s) => s,
            Err(e) => {
                set_err(e);
                return 0;
            }
        };
        items.push((handle, path));
    }
    if r.remaining() != 0 {
        set_err(ERR_BAD_INPUT);
        return 0;
    }
    // Pre-validate MAX_DOCS / MAX_SEGS / MAX_NODES strictly before mutating `idx` so partial
    // failures can never desync Rust `doc_id` assignments from the JS handle table.
    let mut new_docs: BTreeSet<&str> = BTreeSet::new();
    let mut new_segs: BTreeMap<&str, usize> = BTreeMap::new();
    let mut new_nodes: BTreeMap<(Result<u32, usize>, Result<u32, usize>), usize> = BTreeMap::new();
    for &(handle, path) in &items {
        if handle.is_empty() {
            continue;
        }
        let parts = split_path(path);
        if parts.is_empty() {
            continue;
        }
        let mut curr: Result<u32, usize> = Ok(0);
        for part in parts {
            let seg_key: Result<u32, usize> = if let Some(&sid) = idx.seg_to_id.get(part) {
                Ok(sid)
            } else if let Some(&vsid) = new_segs.get(part) {
                Err(vsid)
            } else {
                let vsid = new_segs.len();
                if idx.segs.len() + vsid >= MAX_SEGS {
                    set_err(ERR_LIMIT);
                    return 0;
                }
                new_segs.insert(part, vsid);
                Err(vsid)
            };
            let existing_child = match (curr, seg_key) {
                (Ok(nid), Ok(sid)) => idx.nodes[nid as usize].children.get(&sid).copied(),
                _ => None,
            };
            if let Some(child_id) = existing_child {
                curr = Ok(child_id);
            } else if let Some(&vnid) = new_nodes.get(&(curr, seg_key)) {
                curr = Err(vnid);
            } else {
                let vnid = new_nodes.len();
                if idx.nodes.len() + vnid >= MAX_NODES {
                    set_err(ERR_LIMIT);
                    return 0;
                }
                new_nodes.insert((curr, seg_key), vnid);
                curr = Err(vnid);
            }
        }
        if !idx.doc_to_id.contains_key(handle) {
            if idx.docs.len() + new_docs.len() >= MAX_DOCS && !new_docs.contains(handle) {
                set_err(ERR_LIMIT);
                return 0;
            }
            new_docs.insert(handle);
        }
    }
    let mut added = 0u32;
    for (handle, path) in items {
        match idx.bind(handle, path) {
            Ok(true) => added += 1,
            Ok(false) => {}
            Err(e) => {
                set_err(e);
                return 0;
            }
        }
    }
    let mut out = Vec::with_capacity(4);
    write_u32(&mut out, added);
    set_out(out);
    set_err(ERR_OK);
    1
}

#[no_mangle]
pub extern "C" fn idx_doc_id(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(_) => return NO_ID,
    };
    let Ok(handle) = core::str::from_utf8(bytes) else {
        return NO_ID;
    };
    let Some(idx) = arena_mut().get(&h) else {
        return NO_ID;
    };
    idx.doc_to_id.get(handle).copied().unwrap_or(NO_ID)
}

#[no_mangle]
pub extern "C" fn idx_unbind(h: u32, doc_id: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Ok(path) = core::str::from_utf8(bytes) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let Some(idx) = arena_mut().get_mut(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let removed = idx.unbind_doc_id(doc_id, path);
    set_out(vec![if removed { 1 } else { 0 }]);
    set_err(ERR_OK);
    1
}

#[no_mangle]
pub extern "C" fn idx_count_node(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Ok(path) = core::str::from_utf8(bytes) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let Some(idx) = arena_mut().get(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let count = idx
        .navigate(path)
        .map(|nid| idx.nodes[nid as usize].subtree.cardinality())
        .unwrap_or(0);
    set_err(ERR_OK);
    count
}

#[no_mangle]
pub extern "C" fn idx_query_node(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Ok(path) = core::str::from_utf8(bytes) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let Some(idx) = arena_mut().get(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let ids = idx
        .navigate(path)
        .map(|nid| idx.nodes[nid as usize].subtree.to_vec())
        .unwrap_or_default();
    let mut out = Vec::with_capacity(4 + ids.len() * 4);
    write_u32(&mut out, ids.len() as u32);
    for id in ids {
        write_u32(&mut out, id);
    }
    set_out(out);
    set_err(ERR_OK);
    1
}

#[no_mangle]
pub extern "C" fn idx_doc_tags(h: u32, doc_id: u32) -> u32 {
    let Some(idx) = arena_mut().get(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let mut paths: Vec<&str> = Vec::new();
    if (doc_id as usize) < idx.doc_direct_nodes.len() {
        for &nid in &idx.doc_direct_nodes[doc_id as usize] {
            paths.push(idx.nodes[nid as usize].full_path.as_str());
        }
    }
    paths.sort(); // UTF-8 byte order === Unicode code point order (BMP + supplementary)
    let mut out = Vec::with_capacity(4 + paths.len() * 24);
    write_u32(&mut out, paths.len() as u32);
    for p in paths {
        if let Err(e) = write_str_u16(&mut out, p) {
            set_err(e);
            return 0;
        }
    }
    set_out(out);
    set_err(ERR_OK);
    1
}

#[no_mangle]
pub extern "C" fn idx_query_facet(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Some(idx) = arena_mut().get(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let mut r = Reader::new(bytes);
    let all_of = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    let any_of = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    let exclude = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    let offset = match r.read_u32() {
        Ok(v) => v as usize,
        Err(e) => { set_err(e); return 0; }
    };
    let limit_raw = match r.read_u32() {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    if r.remaining() != 0 {
        set_err(ERR_BAD_INPUT);
        return 0;
    }

    let bm = idx.eval_facet_bitmap(&all_of, &any_of, &exclude);
    let all_ids = bm.to_vec();
    let total = all_ids.len();
    let start = offset.min(total);
    let end = if limit_raw == NO_ID {
        total
    } else {
        start.saturating_add(limit_raw as usize).min(total)
    };
    let slice_ids = &all_ids[start..end];
    let mut out = Vec::with_capacity(8 + slice_ids.len() * 4);
    write_u32(&mut out, total as u32);
    write_u32(&mut out, slice_ids.len() as u32);
    for &id in slice_ids {
        write_u32(&mut out, id);
    }
    set_out(out);
    set_err(ERR_OK);
    1
}

#[no_mangle]
pub extern "C" fn idx_facet_counts(h: u32, ptr: u32, len: u32) -> u32 {
    let bytes = match read_input(ptr, len) {
        Ok(b) => b,
        Err(e) => {
            set_err(e);
            return 0;
        }
    };
    let Some(idx) = arena_mut().get(&h) else {
        set_err(ERR_BAD_INPUT);
        return 0;
    };
    let mut r = Reader::new(bytes);
    let all_of = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    let any_of = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    let exclude = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    let candidates = match read_str_list(&mut r) {
        Ok(v) => v,
        Err(e) => { set_err(e); return 0; }
    };
    if r.remaining() != 0 {
        set_err(ERR_BAD_INPUT);
        return 0;
    }

    let base = idx.eval_facet_bitmap(&all_of, &any_of, &exclude);
    let mut out = Vec::with_capacity(4 + candidates.len() * 4);
    write_u32(&mut out, candidates.len() as u32);
    for cand in candidates {
        let count = if base.is_empty() {
            0
        } else if let Some(nid) = idx.navigate(cand) {
            RoaringBitmap::and_cardinality(&base, &idx.nodes[nid as usize].subtree)
        } else {
            0
        };
        write_u32(&mut out, count);
    }
    set_out(out);
    set_err(ERR_OK);
    1
}
