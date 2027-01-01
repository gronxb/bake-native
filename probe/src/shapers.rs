//! Backends that know nothing of either commit. Each one gives advances, and some answer the width of a line themselves.
use std::ops::Range;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

#[derive(Clone)]
pub struct SRun {
    pub range: Range<usize>,
    pub font: usize,
    pub size: f64,
    pub ls: f64,
}

pub struct Para {
    pub text: Vec<u16>,
    pub runs: Vec<SRun>,
    pub adv: Vec<f64>,
}

pub trait Shaper: Send + Sync {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64>;
    fn line(&self, _: &Para, _: usize, _: usize) -> Option<f64> {
        None
    }
}

/// What the layout asked its backend. A `shape` is a native call on Windows; a `line` is a callback.
#[derive(Default)]
pub struct Log {
    pub shapes: AtomicU64,
    pub shape_units: AtomicU64,
    pub lines: AtomicU64,
    pub line_units: AtomicU64,
    pub full: Mutex<Option<Vec<(usize, usize)>>>,
}

impl Log {
    pub fn shape(&self, units: usize) {
        self.shapes.fetch_add(1, Relaxed);
        self.shape_units.fetch_add(units as u64, Relaxed);
        if let Some(f) = self.full.lock().unwrap().as_mut() {
            f.push((usize::MAX, units));
        }
    }
    pub fn line(&self, s: usize, e: usize) {
        self.lines.fetch_add(1, Relaxed);
        self.line_units.fetch_add((e - s) as u64, Relaxed);
        if let Some(f) = self.full.lock().unwrap().as_mut() {
            f.push((s, e));
        }
    }
    /// [shapes, units in them, line questions, units in them]
    pub fn take(&self) -> [u64; 4] {
        [&self.shapes, &self.shape_units, &self.lines, &self.line_units].map(|a| a.swap(0, Relaxed))
    }
    pub fn record(&self) {
        *self.full.lock().unwrap() = Some(Vec::new());
    }
    pub fn recorded(&self) -> Vec<(usize, usize)> {
        self.full.lock().unwrap().take().unwrap_or_default()
    }
}

pub fn hash(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

pub fn scalars(text: &[u16]) -> Vec<(usize, u32)> {
    let mut out = Vec::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        let c = text[i] as u32;
        if (0xD800..0xDC00).contains(&c) && i + 1 < text.len() && (0xDC00..0xE000).contains(&(text[i + 1] as u32)) {
            out.push((i, 0x10000 + ((c - 0xD800) << 10) + (text[i + 1] as u32 - 0xDC00)));
            i += 2;
        } else {
            out.push((i, c));
            i += 1;
        }
    }
    out
}

pub fn sub(runs: &[SRun], s: usize, e: usize) -> Vec<SRun> {
    runs.iter()
        .filter_map(|r| {
            let (a, b) = (r.range.start.max(s), r.range.end.min(e));
            (a < b).then(|| SRun { range: a - s..b - s, ..r.clone() })
        })
        .collect()
}

fn run_at(runs: &[SRun], i: usize) -> &SRun {
    &runs[runs.partition_point(|r| r.range.end <= i).min(runs.len() - 1)]
}

pub fn zero(c: u32) -> bool {
    matches!(c, 0x0300..=0x036F | 0x064B..=0x065F | 0x0670 | 0x200B..=0x200D | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F)
}

fn base(c: u32, size: f64) -> f64 {
    let em = match c {
        0x20 => 0.27,
        0x3000..=0x9FFF | 0xAC00..=0xD7A3 | 0x1F000..=0x3FFFF => 1.0,
        _ => 0.2 + (hash(c as u64) % 90) as f64 / 100.0,
    };
    em * size
}

fn table(text: &[u16], runs: &[SRun]) -> Vec<f64> {
    let mut adv = vec![0.0; text.len()];
    for (i, c) in scalars(text) {
        let r = run_at(runs, i);
        if !zero(c) {
            adv[i] = base(c, r.size) + r.ls;
        }
    }
    adv
}

/// One advance for each character, and a line is their sum: what the core does on iOS, Android and macOS.
pub struct Table;
impl Shaper for Table {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        table(text, runs)
    }
}

/// Like `Table`, but letter spacing is also on characters without an advance, and on the second half of a pair.
pub struct SpacedMarks;
impl Shaper for SpacedMarks {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        let mut adv = table(text, runs);
        for (i, a) in adv.iter_mut().enumerate() {
            if *a == 0.0 {
                *a = run_at(runs, i).ls;
            }
        }
        adv
    }
}

/// Letters that change beside others: kerning of a quarter, joined Arabic, `fi`, joined emoji, flags.
pub struct Context {
    pub again: bool,
}

fn arabic(c: u32) -> bool {
    (0x0620..=0x064A).contains(&c)
}

impl Shaper for Context {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        let cs = scalars(text);
        let mut adv = vec![0.0; text.len()];
        let mut flags = 0;
        for k in 0..cs.len() {
            let (i, c) = cs[k];
            let r = run_at(runs, i);
            let prev = if k > 0 { cs[k - 1].1 } else { 0 };
            let next = cs.get(k + 1).map_or(0, |c| c.1);
            let indicator = (0x1F1E6..=0x1F1FF).contains(&c);
            let second = indicator && flags % 2 == 1;
            flags = if indicator { flags + 1 } else { 0 };
            if zero(c) || prev == 0x200D || second || (c == 0x69 && prev == 0x66) {
                continue;
            }
            let mut w = base(c, r.size);
            if arabic(c) {
                w *= match (arabic(prev), arabic(next)) {
                    (false, false) => 1.0,
                    (false, true) => 0.5,
                    (true, true) => 0.35,
                    (true, false) => 0.8,
                };
            } else if next != 0 && hash(((c as u64) << 32) | next as u64) % 5 == 0 {
                w *= 0.75;
            }
            adv[i] = w + r.ls;
        }
        adv
    }
    fn line(&self, p: &Para, s: usize, e: usize) -> Option<f64> {
        self.again.then(|| self.adv(&p.text[s..e], &sub(&p.runs, s, e)).iter().sum())
    }
}

/// A long line shrinks to `part` of its advances, a short one does not. No font does this.
pub struct Collapse {
    pub part: f64,
    pub from: usize,
}
impl Shaper for Collapse {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        table(text, runs)
    }
    fn line(&self, p: &Para, s: usize, e: usize) -> Option<f64> {
        let sum: f64 = p.adv[s..e].iter().sum();
        Some(if e - s >= self.from && sum > 0.0 { sum * self.part } else { sum })
    }
}

/// Any line is `least`..1 of its advances, by chance.
pub struct Chance {
    pub least: f64,
}
impl Shaper for Chance {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        table(text, runs)
    }
    fn line(&self, p: &Para, s: usize, e: usize) -> Option<f64> {
        let sum: f64 = p.adv[s..e].iter().sum();
        let by = self.least + (1.0 - self.least) * (hash((s * 100_003 + e) as u64) % 1000) as f64 / 1000.0;
        Some(if sum > 0.0 { sum * by } else { sum })
    }
}

/// The wrong control: a backend that allows no line break between two flags.
pub static NO_FLAG_BREAKS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether one half of a flag starts at `i`.
pub fn half(text: &[u16], i: usize) -> bool {
    i + 1 < text.len() && text[i] == 0xD83C && (0xDDE6..=0xDDFF).contains(&text[i + 1])
}

/// The first half of some or all flags that follow another one has no advance: the flag before it has both.
pub struct ZeroFlags {
    pub all: bool,
    pub again: bool,
}
impl Shaper for ZeroFlags {
    fn adv(&self, text: &[u16], runs: &[SRun]) -> Vec<f64> {
        let mut adv = table(text, runs);
        let (mut halves, mut last, mut i) = (0, 0, 0);
        while i < text.len() {
            if half(text, i) {
                if halves % 2 == 1 {
                    adv[i] = 0.0;
                } else if halves > 0 && (self.all || hash(text[i + 1] as u64) % 2 == 0) {
                    adv[last] += adv[i];
                    adv[i] = 0.0;
                } else {
                    last = i;
                }
                halves += 1;
                i += 2;
            } else {
                halves = 0;
                i += 1;
            }
        }
        adv
    }
    fn line(&self, p: &Para, s: usize, e: usize) -> Option<f64> {
        self.again.then(|| self.adv(&p.text[s..e], &sub(&p.runs, s, e)).iter().sum())
    }
}
