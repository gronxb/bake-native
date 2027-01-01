mod cases;
mod fit_h;
mod fit_p;
mod real;
mod shapers;
mod spec;
mod h {
    pub use text_h as bt;
    include!("side.rs");
}
mod p {
    pub use text_p as bt;
    include!("side.rs");
}

use shapers::*;
use spec::{Rng, Spec};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn caching(on: bool) {
    h::bt::set_caching(on);
    p::bt::set_caching(on);
}

#[derive(Default, Debug)]
struct Stats {
    specs: u64,
    passes: u64,
    lines: u64,
    wrong_layout: u64,
    wrong_inline: u64,
    wrong_other: u64,
    /// Passes where the head asked less, and more.
    less: u64,
    more: u64,
    most_more: i64,
    more_shapes: u64,
    more_units: u64,
    /// A question that the parent did not ask.
    new_question: u64,
    asked_h: [u64; 4],
    asked_p: [u64; 4],
    shown: u64,
    found: Vec<(Spec, f64, String, String)>,
}

impl Stats {
    fn wrong(&self) -> u64 {
        self.wrong_layout + self.wrong_inline + self.wrong_other
    }
    fn show(&mut self, what: &str, s: &Spec, w: f64, a: &str, b: &str) {
        self.shown += 1;
        if self.shown <= 4 {
            let at = a.bytes().zip(b.bytes()).take_while(|(a, b)| a == b).count().saturating_sub(60);
            let cut = |x: &str| x.chars().skip(at).take(260).collect::<String>();
            println!("  DIFF {what} at {w:?}\n    parent ..{}\n    head   ..{}\n    spec {}", cut(b), cut(a), format!("{s:?}").chars().take(1500).collect::<String>());
        }
    }
    fn print(&self, name: &str) {
        let Stats { specs, passes, lines, wrong_layout, wrong_inline, wrong_other, less, more, most_more, more_shapes, more_units, new_question, asked_h, asked_p, .. } = self;
        println!("RESULT {name}: {specs} texts, {passes} passes, {lines} lines; wrong layout {wrong_layout}, inline {wrong_inline}, other {wrong_other}; asked less in {less}, more in {more} (by {most_more} at most), shapes more in {more_shapes}, letters more in {more_units}, new questions {new_question}; [shapes, letters, asks, letters] parent {asked_p:?} head {asked_h:?}");
    }
}

fn note(st: &mut Stats, lh: &Log, lp: &Log) {
    let (a, b) = (lh.take(), lp.take());
    for i in 0..4 {
        st.asked_h[i] += a[i];
        st.asked_p[i] += b[i];
    }
    let (x, y) = (a[0] + a[2], b[0] + b[2]);
    st.less += u64::from(x < y);
    st.more += u64::from(x > y);
    st.most_more = st.most_more.max(x as i64 - y as i64);
    st.more_shapes += u64::from(a[0] > b[0]);
    st.more_units += u64::from(a[1] + a[3] > b[1] + b[3]);
}

/// All of one paragraph at many widths, in both commits.
fn compare(s: &Spec, shaper: &Arc<dyn Shaper>, r: &mut Rng, st: &mut Stats, few: bool) {
    st.specs += 1;
    let (lh, lp) = (Arc::new(Log::default()), Arc::new(Log::default()));
    let (bh, bp) = (h::backend(shaper, &lh), p::backend(shaper, &lp));
    let (th, tp) = (h::layout(s, bh.clone()), p::layout(s, bp.clone()));
    let mut widths = vec![r.unit() * 60.0, 60.0 + r.unit() * 240.0, 0.0];
    if !few {
        widths.extend([0.5, r.of(&[3.0, 8.0, 17.0, 1000.0]), 100.0, 300.0 + r.unit() * 100.0]);
    }
    let breaks = tp.break_opportunities().to_vec();
    let unit = 1.0 / 64.0 / s.blk.scale;
    let mut edges = vec![];
    for k in 0..2 {
        let found = tp.lines(Some(widths[k]));
        let times = if few { 1 } else { 3 };
        for _ in 0..times {
            if found.is_empty() {
                break;
            }
            let l = found[r.below(found.len())];
            // This line fits exactly, and one place more fits exactly.
            let next = breaks.get(breaks.partition_point(|&b| b <= l.end)).copied().unwrap_or(tp.utf16().len());
            let (w, more) = (tp.line_width(l.start, l.end), tp.line_width(l.start, next));
            edges.extend([w, w - unit, more, more - unit, more - 2.0 * unit]);
        }
    }
    if few {
        edges = edges.into_iter().take(2).collect();
    }
    widths.extend(edges.iter().copied().filter(|w| *w >= 0.0));
    lh.take();
    lp.take();
    for &w in &widths {
        let record = r.chance(5);
        if record {
            lh.record();
            lp.record();
        }
        let (a, b) = (h::lines(&th, Some(w)), p::lines(&tp, Some(w)));
        if record {
            let asked: std::collections::HashSet<_> = lp.recorded().into_iter().collect();
            st.new_question += lh.recorded().iter().filter(|q| !asked.contains(q)).count() as u64;
        }
        note(st, &lh, &lp);
        st.passes += 1;
        st.lines += b.len() as u64;
        if a != b {
            st.wrong_layout += 1;
            st.show("layout", s, w, &format!("{a:?}"), &format!("{b:?}"));
        }
    }
    let other = (
        (h::lines(&th, None), th.measure(None), th.measure(Some(widths[1])), th.min_content_width(), format!("{:?}", th.truncate(widths[1], Some(2), 9.0)), format!("{:?}", th.truncate(widths[1], None, 9.0))),
        (p::lines(&tp, None), tp.measure(None), tp.measure(Some(widths[1])), tp.min_content_width(), format!("{:?}", tp.truncate(widths[1], Some(2), 9.0)), format!("{:?}", tp.truncate(widths[1], None, 9.0))),
    );
    if other.0 != other.1 {
        st.wrong_other += 1;
        st.found.push((s.clone(), widths[1], format!("{:?}{:?}", other.0.4, other.0.5), format!("{:?}{:?}", other.1.4, other.1.5)));
        st.show("layout, other", s, widths[1], &format!("{:?}", other.0), &format!("{:?}", other.1));
    }
    let (ih, ip, ah, ap) = (h::para(s, bh), p::para(s, bp), h::atomics(s), p::atomics(s));
    for l in ip.layout(Some(widths[1]), &ap).lines.iter().take(3) {
        widths.extend([l.width, (l.width - unit).max(0.0)]);
    }
    lh.take();
    lp.take();
    for &w in &widths {
        let (a, b) = (ih.layout(Some(w), &ah), ip.layout(Some(w), &ap));
        note(st, &lh, &lp);
        st.passes += 1;
        st.lines += b.lines.len() as u64;
        let (a, b) = (format!("{a:?}"), format!("{b:?}"));
        if a != b {
            st.wrong_inline += 1;
            st.show("inline", s, w, &a, &b);
        }
    }
    let a = (ih.intrinsic_width(true, &ah), ih.intrinsic_width(false, &ah), format!("{:?}{:?}", ih.layout_min_content(&ah), ih.layout(None, &ah)));
    let b = (ip.intrinsic_width(true, &ap), ip.intrinsic_width(false, &ap), format!("{:?}{:?}", ip.layout_min_content(&ap), ip.layout(None, &ap)));
    if a != b {
        st.wrong_other += 1;
        st.show("inline, other", s, 0.0, &format!("{a:?}"), &format!("{b:?}"));
    }
}

fn random(name: &str, shaper: Arc<dyn Shaper>, seconds: f64, longest: usize, few: bool, seed: u64) -> Stats {
    let (mut r, mut st) = (Rng(seed), Stats::default());
    let until = Instant::now() + Duration::from_secs_f64(seconds);
    while Instant::now() < until {
        let s = spec::spec(&mut r, longest);
        compare(&s, &shaper, &mut r, &mut st, few);
    }
    st.print(name);
    st
}

/// Results from the cache of ranges against new ones, and how often each commit has one.
fn reuse(name: &str, shaper: Arc<dyn Shaper>, seconds: f64, make: &dyn Fn(&mut Rng) -> Spec) -> [u64; 2] {
    let mut r = Rng(5);
    let until = Instant::now() + Duration::from_secs_f64(seconds);
    // For texts with and without something that makes them narrower: steps, hits of the parent and of the head, lost, won.
    let (mut by, mut stale, mut differ, mut texts) = ([[0u64; 5]; 2], [0u64; 2], 0, 0);
    let mut shown = 0;
    while Instant::now() < until {
        let mut s = make(&mut r);
        if s.blk.ws == 1 || s.blk.ws == 2 {
            s.blk.ws = 0;
        }
        texts += 1;
        let (lh, lp) = (Arc::new(Log::default()), Arc::new(Log::default()));
        let (th, tp) = (h::layout(&s, h::backend(&shaper, &lh)), p::layout(&s, p::backend(&shaper, &lp)));
        let mut s2 = s.clone();
        if let Some(spec::It::Text { text, .. }) = s2.items.iter_mut().find(|it| matches!(it, spec::It::Text { .. })) {
            text.insert_str(0, "a word ");
        }
        let th2 = h::layout(&s2, h::backend(&shaper, &lh));
        let narrow = usize::from((0..tp.utf16().len()).any(|i| tp.piece_width(i, i + 1) < 0.0));
        let w0 = 5.0 + r.unit() * 400.0;
        let by_px = if r.chance(50) { 1.0 } else { -1.0 };
        let mut widths: Vec<f64> = (0..24).map(|i| w0 + by_px * i as f64).collect();
        widths.extend((0..16).map(|_| w0 + r.unit() * r.clone_small()));
        for w in widths {
            let w = w.max(0.0);
            caching(true);
            let (h0, p0) = (h::bt::counters().line_cache_hits, p::bt::counters().line_cache_hits);
            let (a, b) = (h::lines(&th, Some(w)), p::lines(&tp, Some(w)));
            let hit = [h::bt::counters().line_cache_hits > h0, p::bt::counters().line_cache_hits > p0];
            caching(false);
            let (fa, fb) = (h::lines(&th, Some(w)), p::lines(&tp, Some(w)));
            let n = &mut by[narrow];
            n[0] += 1;
            n[1] += u64::from(hit[1]);
            n[2] += u64::from(hit[0]);
            n[3] += u64::from(hit[1] && !hit[0]);
            n[4] += u64::from(hit[0] && !hit[1]);
            stale[0] += u64::from(a != fa);
            stale[1] += u64::from(b != fb);
            differ += u64::from(a != b);
            caching(true);
            let a2 = h::lines(&th2, Some(w));
            caching(false);
            stale[0] += u64::from(a2 != h::lines(&th2, Some(w)));
            if a != fa && b == fb && shown < 3 {
                shown += 1;
                println!("  STALE only at the head at {w:?} (from {w0:?}): {}", format!("{s:?}").chars().take(900).collect::<String>());
            }
        }
    }
    println!("REUSE {name}: {texts} texts; [steps, hits parent, hits head, lost, won] ordinary {:?}, with something that narrows {:?}; stale head {}, parent {}; cached head unlike parent {differ}", by[0], by[1], stale[0], stale[1]);
    [stale[0], by[0][3]]
}

impl Rng {
    fn clone_small(&mut self) -> f64 {
        self.of(&[0.05, 0.5, 3.0])
    }
}

#[derive(Default, Debug)]
struct Paths {
    texts: u64,
    /// Places between two flags where the two commits disagree about a letter boundary, and texts that have one.
    places: u64,
    texts_with: u64,
    passes: u64,
    /// Passes with `overflow-wrap` (layout.rs:395), lines that were cut inside a word there, and lines that end at a place
    /// of `break-all` only (layout.rs:664).
    cut_passes: u64,
    cut_lines: u64,
    break_all_passes: u64,
    break_all_lines: u64,
    min_widths: u64,
    wrong_opportunities: u64,
    wrong_lines: u64,
    wrong_inline: u64,
    wrong_min: u64,
}

/// One text in every mode that cuts words, at many widths: lines (start, end, width) and min-content widths.
fn paths(s: &Spec, shaper: &Arc<dyn Shaper>, st: &mut Paths) {
    st.texts += 1;
    let log = Arc::new(Log::default());
    let mut counted = false;
    for ws in [0, 3, 4, 5] {
        for wb in 0..3 {
            for ow in 0..3 {
                let mut s = s.clone();
                (s.blk.ws, s.blk.wb, s.blk.ow) = (ws, wb, ow);
                let (bh, bp) = (h::backend(shaper, &log), p::backend(shaper, &log));
                let (th, tp) = (h::layout(&s, bh.clone()), p::layout(&s, bp.clone()));
                let units = tp.utf16().to_vec();
                if !counted {
                    counted = true;
                    let adv: Vec<f64> = (0..units.len()).map(|i| tp.piece_width(i, i + 1)).collect();
                    let n = (1..units.len()).filter(|&i| h::bt::cluster_boundary(&units, &adv, i) != p::bt::cluster_boundary(&units, &adv, i)).count() as u64;
                    st.places += n;
                    st.texts_with += u64::from(n > 0);
                }
                st.wrong_opportunities += u64::from(th.break_opportunities() != tp.break_opportunities());
                let mut plain = s.clone();
                plain.blk.wb = 0;
                let soft = p::layout(&plain, bp.clone()).break_opportunities().to_vec();
                let (ih, ip, ah, ap) = (h::para(&s, bh), p::para(&s, bp), h::atomics(&s), p::atomics(&s));
                let size = s.blk.font.size;
                let mut widths = vec![0.0, 0.5, 1.0, 3.0, size * 0.5, size * 1.01, size * 1.5, size * 2.02, size * 2.6, size * 3.03, size * 4.04, 77.9, 97.67, 159.64, 300.0];
                for l in tp.lines(Some(size * 3.03)).iter().take(4) {
                    widths.extend([l.width, (l.width - 1.0 / 64.0).max(0.0)]);
                }
                for w in widths {
                    let (a, b) = (h::lines(&th, Some(w)), p::lines(&tp, Some(w)));
                    st.passes += 2;
                    st.cut_passes += 2 * u64::from(ow > 0);
                    st.break_all_passes += 2 * u64::from(wb == 1);
                    for l in &b {
                        let hard = l.1 == units.len() || units[l.1 - 1] == 0x0A;
                        if !hard && soft.binary_search(&l.1).is_err() {
                            if tp.break_opportunities().binary_search(&l.1).is_ok() { st.break_all_lines += 1 } else { st.cut_lines += 1 }
                        }
                    }
                    st.wrong_lines += u64::from(a != b);
                    let (a, b) = (format!("{:?}", ih.layout(Some(w), &ah)), format!("{:?}", ip.layout(Some(w), &ap)));
                    st.wrong_inline += u64::from(a != b);
                }
                st.min_widths += 3;
                st.wrong_min += u64::from(th.min_content_width() != tp.min_content_width());
                st.wrong_min += u64::from(ih.intrinsic_width(true, &ah) != ip.intrinsic_width(true, &ap));
                st.wrong_min += u64::from(format!("{:?}", ih.layout_min_content(&ah)) != format!("{:?}", ip.layout_min_content(&ap)));
            }
        }
    }
}

const FLAG_TEXTS: [&str; 12] = [
    "🇰🇷🇯🇵", "🇰🇷🇯🇵🇩🇪🇫🇷🇪🇸", "🇦🇩🇪🇩🇪🇫🇷", "a🇰🇷🇯🇵b", "word🇰🇷🇯🇵🇩🇪word", "가🇰🇷🇯🇵나", "🇰🇷🇯🇵 🇩🇪🇫🇷", "\u{200D}🇪🇸\u{200D}\u{200D}🇪🇸🇰🇷\u{200D}\u{200D}🇪🇸",
    "🇦🇰🇷🇯🇵", "🇰🇷\u{301}🇯🇵🇩🇪", "\u{2060}🇰🇷🇯🇵\u{2060}🇩🇪🇫🇷\u{2060}", "(🇰🇷🇯🇵)🇩🇪🇫🇷-🇪🇸🇮🇹/🇰🇷🇯🇵!",
];

/// The texts whose cut by `truncate` is not that of the parent, and made-up ones, through both callers of `cluster_boundaries`.
fn flag_cuts(seconds: f64) {
    for (name, all, again) in [("all flags, sums", true, false), ("all flags, lines shaped again", true, true), ("some flags, sums", false, false), ("some flags, lines shaped again", false, true)] {
        let shaper: Arc<dyn Shaper> = Arc::new(ZeroFlags { all, again });
        for control in [false, true] {
            NO_FLAG_BREAKS.store(control, std::sync::atomic::Ordering::Relaxed);
            let mut st = Paths::default();
            for t in FLAG_TEXTS {
                for ls in [0.0, -0.5] {
                    paths(&spec::simple(t, 16.0, ls, 0, 0, 0), &shaper, &mut st);
                }
            }
            println!("PATHS {} {name}, {} written texts: {st:?}", if control { "CONTROL, no soft break between flags;" } else { "made-up advances;" }, FLAG_TEXTS.len());
            let mut st = Paths::default();
            let mut r = Rng(77);
            let until = Instant::now() + Duration::from_secs_f64(seconds / 8.0);
            while Instant::now() < until {
                paths(&spec::spec(&mut r, 500), &shaper, &mut st);
            }
            println!("PATHS {} {name}, random flags and marks: {st:?}", if control { "CONTROL, no soft break between flags;" } else { "made-up advances;" });
        }
        NO_FLAG_BREAKS.store(false, std::sync::atomic::Ordering::Relaxed);
    }
}

fn found(name: &str, st: &Stats, shaper: &Arc<dyn Shaper>) {
    println!("FOUND {name}: {} texts with another cut in {} texts", st.found.len(), st.specs);
    for (k, (s, w, a, b)) in st.found.iter().enumerate() {
        let mut p = Paths::default();
        paths(s, shaper, &mut p);
        println!("PATHS found {name} {k} at {w:?}: {p:?}");
        println!("  TEXT {:?}", s.items);
        println!("  BLOCK {:?}\n  PARENT {b}\n  HEAD {a}", s.blk);
    }
}

/// How narrow real lines are beside what the search counts on, for every part of many texts.
fn slack(fonts: &Arc<real::Fonts>, seconds: f64) {
    let mut r = Rng(99);
    let kinds = spec::KINDS.len();
    let each = seconds / kinds as f64;
    for (kind, words) in spec::KINDS {
        let until = Instant::now() + Duration::from_secs_f64(each);
        let (mut ratio, mut least, mut parts, mut broken) = ((f64::INFINITY, String::new()), (f64::INFINITY, String::new()), 0u64, 0u64);
        while Instant::now() < until {
            let n = 1 + r.below(14);
            let apart = r.of(&["", "", " ", "\u{200B}"]);
            let t: Vec<&str> = (0..n).map(|_| r.of(words)).collect();
            let t = t.join(apart);
            let text: Vec<u16> = t.encode_utf16().take(160).collect();
            let run = SRun { range: 0..text.len(), font: r.below(9), size: r.of(&[16.0, 40.0]), ls: r.of(&[0.0, 0.0, -0.5, -3.0]) };
            let whole = fonts.shape(&text, std::slice::from_ref(&run));
            let gain: Vec<[f64; 2]> = whole
                .iter()
                .enumerate()
                .map(|(i, &a)| if a <= 0.0 { [a, a] } else { let a = a * h::bt::advance_share(&text, i); [a / 2.0, a] })
                .collect();
            let ends: Vec<usize> = (0..=text.len()).filter(|&i| i == 0 || i == text.len() || h::bt::cluster_boundary(&text, &whole, i)).collect();
            for (k, &s) in ends.iter().enumerate() {
                for &e in &ends[k + 1..] {
                    let w: f64 = fonts.shape(&text[s..e], &[SRun { range: 0..e - s, ..run.clone() }]).iter().sum();
                    let (half, all) = gain[s..e].iter().fold((0.0, 0.0), |x, g| (x.0 + g[0], x.1 + g[1]));
                    parts += 1;
                    let what = || format!("{} {}px ls {} {:?}[{s}..{e}] {w:.2} of {all:.2}", fonts.name(run.font), run.size, run.ls, t);
                    if w <= half - 4.0 {
                        broken += 1;
                    }
                    if w - (half - 4.0) < least.0 {
                        least = (w - (half - 4.0), what());
                    }
                    if all >= 2.5 * run.size && w / all < ratio.0 {
                        ratio = (w / all, what());
                    }
                }
            }
        }
        println!("SLACK {kind}: {parts} parts, below the floor {broken}; least room {:.3} px ({}); narrowest of what counts {:.3} ({})", least.0, least.1, ratio.0, ratio.1);
    }
}

fn flags(random: usize, exhaustive: u32) -> u64 {
    use h::bt::TextBackend as _;
    use p::bt::TextBackend as _;
    let indicator = |i: u16| [0xD83C, 0xDDE6 + i];
    let symbols: [Vec<u16>; 7] = [indicator(0).to_vec(), vec![0x200D], vec![0x301], vec![0x61], vec![0x20], vec![0xAC00], vec![0xD83C]];
    let (mut n, mut wrong, mut model, mut breaks_seen) = (0u64, 0u64, 0u64, 0u64);
    let mut check = |t: &[u16]| {
        let (a, b) = (h::bt::FixedBackend.line_breaks(t), p::bt::FixedBackend.line_breaks(t));
        n += 1;
        wrong += u64::from(a != b);
        // By the standard: two halves are a flag, counted from the start of their run.
        let (mut run, cs) = (0, scalars(t));
        for k in 0..cs.len() {
            let is = (0x1F1E6..=0x1F1FF).contains(&cs[k].1);
            if is && run > 0 {
                breaks_seen += 1;
                model += u64::from(a.contains(&cs[k].0) != (run % 2 == 0));
            }
            run = if is { run + 1 } else { 0 };
        }
    };
    for len in 1..=exhaustive {
        for code in 0..7usize.pow(len) {
            let (mut t, mut c): (Vec<u16>, usize) = (vec![], code);
            for _ in 0..len {
                t.extend(&symbols[c % 7]);
                c /= 7;
            }
            check(&t);
        }
    }
    let mut r = Rng(3);
    for _ in 0..random / 2 {
        let mut t: Vec<u16> = vec![];
        for _ in 0..1 + r.below(40) {
            match r.below(12) {
                0..7 => t.extend(indicator(r.below(26) as u16)),
                k => t.extend(&symbols[k % 7]),
            }
        }
        t.drain(..r.below(2));
        check(&t);
    }
    println!("FLAGS soft breaks: {n} texts, head unlike parent {wrong}; {breaks_seen} places between two halves, head unlike the rule {model}");

    let bad = wrong + model;
    let (mut n, mut wrong, mut inside) = (0u64, 0u64, 0u64);
    let parts = ["🇰🇷", "🇯🇵", "🇦", "\u{301}", "\u{200D}", "a", "가", "👩\u{200D}🚀", "e\u{301}", "\r\n", " ", "👍🏽", "\u{FE0F}"];
    for _ in 0..random {
        let other = r.of(&spec::KINDS).1;
        let t: String = (0..r.below(30)).map(|_| if r.chance(50) { parts[r.below(3)] } else if r.chance(50) { r.of(&parts) } else { r.of(other) }).collect();
        let of = |s: &str| s.chars().map(|c| 1.0 + (hash(c as u64) % 9) as f32).sum::<f32>();
        let (full, room) = (of(&t), r.unit() as f32 * of(&t) * 1.1);
        let (one, last) = (r.chance(50), r.chance(50));
        let (mut qa, mut qb) = (vec![], vec![]);
        let a = fit_h::fit_piece(&t, full, room, 0.05, one, last, |s| { qa.push(s.to_string()); of(s) });
        let b = fit_p::fit_piece(&t, full, room, 0.05, one, last, |s| { qb.push(s.to_string()); of(s) });
        n += 1;
        wrong += u64::from(a != b || qa != qb);
        if let Some((range, _)) = a {
            let at = if last { range.start } else { range.end };
            let half = |c: char| ('\u{1F1E6}'..='\u{1F1FF}').contains(&c);
            let before = t[..at].chars().rev().take_while(|&c| half(c)).count();
            inside += u64::from(before % 2 == 1 && t[at..].chars().next().is_some_and(half));
        }
    }
    println!("FLAGS fit_piece: {n} texts, head unlike parent (result or questions) {wrong}, cut inside a flag {inside}");
    bad + wrong + inside
}

/// Every character after and before some others: the new list of letter ends against the rule of the parent, and the share
/// of an advance: none for what extends a letter or is joined, half for Arabic, Hebrew and halves of flags.
fn letters() {
    let (mut n, mut wrong, mut share, mut halves) = (0u64, 0u64, 0u64, 0u64);
    for c in (0..0x11_0000u32).filter_map(char::from_u32) {
        for beside in ['a', '\u{200D}', '\u{1F1E6}', '\r', '\u{301}', '가'] {
            for t in [format!("{beside}{c}"), format!("{c}{beside}"), format!("🇦{beside}{c}🇧🇨")] {
                let units: Vec<u16> = t.encode_utf16().collect();
                let mut at = 0;
                let mut ends = vec![];
                for (byte, c) in t.char_indices() {
                    if at > 0 && p::bt::cluster_boundary(&units, &[], at) {
                        ends.push(byte);
                    }
                    at += c.len_utf16();
                }
                ends.push(t.len());
                n += 1;
                wrong += u64::from(h::bt::cluster_ends(&t) != ends);
            }
        }
        if c == '\n' {
            continue;
        }
        let of = |before: &str| {
            let t: Vec<u16> = format!("{before}{c}").encode_utf16().collect();
            let at = before.encode_utf16().count();
            (h::bt::advance_share(&t, at), p::bt::cluster_boundary(&t, &[], at))
        };
        let ((alone, apart), (joined, _)) = (of("a"), of("\u{200D}"));
        share += u64::from((alone > 0.0) != apart || joined != 0.0);
        let right_to_left = matches!(c as u32, 0x05D0..=0x05EA | 0x0620..=0x064A | 0x0671..=0x06D3);
        halves += u64::from(right_to_left && alone != 0.5 || ('가'..='힣').contains(&c) && alone != 1.0);
    }
    println!("LETTERS {n} texts, ends unlike the parent's rule {wrong}; shares: not none exactly for what extends or is joined {share}, wrong for Hebrew, Arabic or Hangul {halves}");
}

/// Around 128 lines, where the head begins to leave out questions: every number of lines from 100 to 160.
fn edge() {
    use cases::*;
    let shapers: [(&str, Arc<dyn Shaper>); 3] = [("sums", Arc::new(Table)), ("shaped again", Arc::new(Context { again: true })), ("by chance 0.55..1", Arc::new(Chance { least: 0.55 }))];
    for (backend, shaper) in shapers {
        for (name, t) in EDGE {
            for ls in [0.0, -0.7, -3.5] {
                for (wrap, ws, wb, ow) in [("normal", 0, 0, 0), ("anywhere", 0, 0, 2), ("break-all", 0, 1, 0), ("pre-wrap", 3, 0, 1)] {
                    for width in [60.0, 300.0] {
                        let long = spec::simple(&repeat(t, 24_000), 14.0, ls, ws, wb, ow);
                        let all = p::lines(&p::layout(&long, p::plain(&shaper)), Some(width));
                        let (mut wrong, mut rise, mut passes, mut sum, mut first) = (0, 0, 0, [0u64; 4], None);
                        let range = if backend == "sums" { 100..=160usize } else { 120..=140 };
                        for lines in range {
                            let Some(end) = all.get(lines - 1).map(|l| l.1) else { break };
                            let s = spec::simple(&repeat(t, end), 14.0, ls, ws, wb, ow);
                            let (lh, lp) = (Arc::new(Log::default()), Arc::new(Log::default()));
                            let (bh, bp) = (h::backend(&shaper, &lh), p::backend(&shaper, &lp));
                            let (th, tp, ih, ip) = (h::layout(&s, bh.clone()), p::layout(&s, bp.clone()), h::para(&s, bh), p::para(&s, bp));
                            for w in [width, width - 1.0 / 64.0, width + 1.0] {
                                lh.take();
                                lp.take();
                                let same = h::lines(&th, Some(w)) == p::lines(&tp, Some(w));
                                let (a, b) = (lh.take(), lp.take());
                                let same2 = format!("{:?}", ih.layout(Some(w), &[])) == format!("{:?}", ip.layout(Some(w), &[]));
                                let (c, d) = (lh.take(), lp.take());
                                passes += 2;
                                wrong += u32::from(!same) + u32::from(!same2);
                                rise += u32::from((0..4).any(|i| a[i] > b[i])) + u32::from((0..4).any(|i| c[i] > d[i]));
                                for (k, x) in [b[3] + b[1], a[3] + a[1], d[3] + d[1], c[3] + c[1]].into_iter().enumerate() {
                                    sum[k] += x;
                                }
                                if a[3] + a[1] < b[3] + b[1] && first.is_none() {
                                    first = Some(lines);
                                }
                            }
                        }
                        println!("EDGE {backend}; {name}; letter-spacing {ls}; {wrap}; {width} px: {passes} passes, wrong {wrong}, more questions {rise}, first with fewer at {first:?} lines; letters layout {} -> {}, inline {} -> {}", sum[0], sum[1], sum[2], sum[3]);
                    }
                }
            }
        }
    }
}

fn counts(fonts: &Arc<real::Fonts>) {
    use cases::*;
    let texts = [("English", ENGLISH), ("Korean", KOREAN), ("Arabic", ARABIC), ("flags", FLAGS)];
    for (backend, shaper) in [
        ("sums", Arc::new(Table) as Arc<dyn Shaper>),
        ("real font, sums", Arc::new(real::Real { fonts: fonts.clone(), again: false }) as Arc<dyn Shaper>),
        ("real font, lines shaped again", Arc::new(real::Real { fonts: fonts.clone(), again: true }) as Arc<dyn Shaper>),
    ] {
        for (name, t) in texts {
            for (size, units) in [("label", 24), ("paragraph", 500), ("long", 2000), ("longer", if backend == "sums" { 20000 } else { 5000 })] {
                for (wrap, wb, ow) in [("normal", 0, 0), ("anywhere", 0, 2), ("break-all", 1, 0)] {
                    for width in [30.0, 100.0, 300.0] {
                        let s = spec::simple(&repeat(t, units), 14.0, 0.0, 0, wb, ow);
                        let (lh, lp) = (Arc::new(Log::default()), Arc::new(Log::default()));
                        let (bh, bp) = (h::backend(&shaper, &lh), p::backend(&shaper, &lp));
                        let (th, tp) = (h::layout(&s, bh.clone()), p::layout(&s, bp.clone()));
                        let same = h::lines(&th, Some(width)) == p::lines(&tp, Some(width));
                        let (a, b) = (lh.take(), lp.take());
                        let (ih, ip) = (h::para(&s, bh), p::para(&s, bp));
                        let same = same && format!("{:?}", ih.layout(Some(width), &[])) == format!("{:?}", ip.layout(Some(width), &[]));
                        let (c, d) = (lh.take(), lp.take());
                        let up = (0..4).any(|i| a[i] > b[i] || c[i] > d[i]);
                        println!("COUNT {backend}; {name} {size} {units}; {wrap}; {width} px; same {same}; layout {b:?} -> {a:?}; inline {d:?} -> {c:?}{}", if up { "; RISE" } else { "" });
                    }
                }
            }
        }
    }
}

fn time(all: &[cases::Case], shaper: &Arc<dyn Shaper>) {
    for (k, c) in all.iter().enumerate() {
        let mut jobs = [cases::job_with(false, c, shaper.clone()), cases::job_with(true, c, shaper.clone())];
        let mut run = |side: usize, n: u32| {
            let t = Instant::now();
            for _ in 0..n {
                jobs[side]();
            }
            t.elapsed().as_secs_f64() * 1e6 / n as f64
        };
        let one = run(0, 1).max(run(0, 1)).max(run(1, 1)).max(0.01);
        let n = (1500.0 / one).clamp(1.0, 100_000.0) as u32;
        let rounds = if one > 20_000.0 { 7 } else { 25 };
        let (mut a, mut b, mut by) = (vec![], vec![], vec![]);
        for i in 0..rounds {
            let first = i % 2;
            let x = run(first, n);
            let y = run(1 - first, n);
            let (parent, head) = if first == 0 { (x, y) } else { (y, x) };
            a.push(parent);
            b.push(head);
            by.push(head / parent);
        }
        for v in [&mut a, &mut b, &mut by] {
            v.sort_by(f64::total_cmp);
        }
        let q = |v: &[f64]| (v[v.len() / 10], v[v.len() / 2], v[v.len() * 9 / 10]);
        let (a, b, by) = (q(&a), q(&b), q(&by));
        println!("TIME {k} {} [{:?}]: parent {:.3} us ({:.3}..{:.3}), head {:.3} us ({:.3}..{:.3}), head/parent {:.3} ({:.3}..{:.3})", c.name, c.mode, a.1, a.0, a.2, b.1, b.0, b.2, by.1, by.0, by.2);
    }
}

fn cases_of(set: &str) -> Vec<cases::Case> {
    match set {
        "sweep" => cases::sweep(),
        "edge" => cases::edge(),
        _ => cases::cases(),
    }
}

fn main() {
    caching(false);
    let args: Vec<String> = std::env::args().collect();
    let seconds: f64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(10.0);
    let seed: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(1731);
    match args[1].as_str() {
        "random" => {
            let each = seconds / 5.0;
            let longest: usize = args[4].parse().unwrap();
            let mut bad = random("one advance for each letter", Arc::new(Table), each, longest, false, seed).wrong();
            bad += random("letter spacing also on marks", Arc::new(SpacedMarks), each, longest, false, seed + 1).wrong();
            bad += random("letters change beside others, sums", Arc::new(Context { again: false }), each, longest, false, seed + 2).wrong();
            bad += random("letters change beside others, lines shaped again", Arc::new(Context { again: true }), each, longest * 9 / 16, false, seed + 3).wrong();
            bad += random("any line 0.55 to 1 of its advances by chance", Arc::new(Chance { least: 0.55 }), each, longest, false, seed + 4).wrong();
            println!("WRONG {bad}");
        }
        "real" => {
            let fonts = real::Fonts::load();
            let a = random("real fonts, sums", Arc::new(real::Real { fonts: fonts.clone(), again: false }), seconds / 2.0, 900, false, seed).wrong();
            let b = random("real fonts, lines shaped again", Arc::new(real::Real { fonts, again: true }), seconds / 2.0, 600, true, seed + 1).wrong();
            println!("WRONG {}", a + b);
        }
        "slack" => slack(&real::Fonts::load(), seconds),
        "collapse" => {
            for part in [0.9, 0.6, 0.51, 0.49, 0.45, 0.4, 0.3, 0.1] {
                for from in [40, 200] {
                    random(&format!("lines from {from} letters have {part} of their advances"), Arc::new(Collapse { part, from }), seconds / 20.0, 1600, false, seed);
                }
            }
            for least in [0.5, 0.45, 0.3, 0.05] {
                random(&format!("any line {least} to 1 of its advances by chance"), Arc::new(Chance { least }), seconds / 20.0, 1600, false, seed);
            }
        }
        "reuse" => {
            let fonts = real::Fonts::load();
            let any = |r: &mut Rng| spec::spec(r, 1600);
            let plain = |r: &mut Rng| {
                let text = cases::repeat(r.of(&[cases::ENGLISH, cases::KOREAN, cases::ARABIC, cases::FLAGS]), 400 + r.below(1600));
                let size = r.of(&[14.0, 16.0, 24.0]);
                let ls = r.of(&[0.0, -0.025, -0.05, 0.02]) * size;
                spec::simple(&text, size, ls, 0, 0, 0)
            };
            let tight = |r: &mut Rng| {
                let text = cases::repeat(r.of(&[cases::ENGLISH, cases::KOREAN]), 400 + r.below(1600));
                spec::simple(&text, 14.0, -4.5, 0, 0, 0)
            };
            let each = seconds / 8.0;
            reuse("any text, one advance each", Arc::new(Table), each, &any);
            reuse("any text, spacing on marks", Arc::new(SpacedMarks), each, &any);
            reuse("any text, letters change, sums", Arc::new(Context { again: false }), each, &any);
            reuse("any text, letters change, lines shaped again", Arc::new(Context { again: true }), each, &any);
            reuse("any text, real fonts, sums", Arc::new(real::Real { fonts: fonts.clone(), again: false }), each, &any);
            reuse("any text, real fonts, lines shaped again", Arc::new(real::Real { fonts: fonts.clone(), again: true }), each, &|r: &mut Rng| spec::spec(r, 500));
            reuse("plain long texts, real fonts, usual letter spacing", Arc::new(real::Real { fonts: fonts.clone(), again: false }), each, &plain);
            reuse("plain long texts, letter spacing wider than a space", Arc::new(real::Real { fonts, again: false }), each, &tight);
        }
        "flags" => println!("WRONG {}", flags(600_000, 7)),
        "letters" => letters(),
        "edge" => edge(),
        "timeedge" => time(&cases::edge(), &(Arc::new(Table) as Arc<dyn Shaper>)),
        "counts" => counts(&real::Fonts::load()),
        "time" => time(&cases::cases(), &(Arc::new(Table) as Arc<dyn Shaper>)),
        "sweep" => {
            let real: Arc<dyn Shaper> = Arc::new(real::Real { fonts: real::Fonts::load(), again: false });
            time(&cases::sweep(), &real);
        }
        "flagcuts" => {
            spec::ONLY.set(vec![6, 7, 7, 7, 11, 12]).unwrap();
            flag_cuts(seconds);
        }
        // found <s> <seed> <again|sums> <lumps|any>: the same texts as `lumps` and `realone`.
        "found" => {
            if args[5] == "lumps" {
                spec::ONLY.set(vec![6, 7, 11, 12]).unwrap();
            }
            let again = args[4] == "again";
            let shaper: Arc<dyn Shaper> = Arc::new(real::Real { fonts: real::Fonts::load(), again });
            let st = random(&format!("real fonts, {} seed {seed} again {again}", args[5]), shaper.clone(), seconds, if again && args[5] != "lumps" { 600 } else { 900 }, again, seed);
            found(&format!("{} seed {seed}", args[5]), &st, &shaper);
        }
        // The same, with made-up fonts that leave flags without an advance, and also where no soft break is between flags.
        "cutlumps" => {
            spec::ONLY.set(vec![6, 7, 7, 7, 11, 12]).unwrap();
            for control in [false, true] {
                NO_FLAG_BREAKS.store(control, std::sync::atomic::Ordering::Relaxed);
                for (all, again) in [(true, false), (true, true), (false, false), (false, true)] {
                    random(&format!("flags without an advance, all {all}, again {again}, no soft break between flags {control}"), Arc::new(ZeroFlags { all, again }), seconds / 8.0, 900, false, seed);
                }
            }
        }
        // Flags, marks and joined emoji, whose advances a shaper can put on one letter of many.
        "lumps" => {
            spec::ONLY.set(vec![6, 7, 11, 12]).unwrap();
            let fonts = real::Fonts::load();
            let again = args[4] == "again";
            println!("WRONG {}", random(&format!("flags and marks, real fonts, again {again}"), Arc::new(real::Real { fonts, again }), seconds, 900, again, seed).wrong());
        }
        "realone" => {
            let again = args[4] == "again";
            println!("WRONG {}", random(&format!("real fonts, again {again}"), Arc::new(real::Real { fonts: real::Fonts::load(), again }), seconds, if again { 600 } else { 900 }, again, seed).wrong());
        }
        "cases" => cases_of(&args[2]).iter().enumerate().for_each(|(k, c)| println!("{k}\t{}\t{:?}", c.name, c.mode)),
        // steps <head|parent> <case> <times>: for an instruction count from outside.
        "steps" => {
            let all = cases_of(&args[5]);
            let mut job = cases::job(args[2] == "head", &all[args[3].parse::<usize>().unwrap()]);
            for _ in 0..args[4].parse::<u32>().unwrap() {
                job();
            }
        }
        // For a wrong change: does any part see it?
        "quick" => {
            let each = seconds / 6.0;
            let mut bad = random("one advance", Arc::new(Table), each, 3000, false, seed).wrong();
            bad += random("spacing on marks", Arc::new(SpacedMarks), each, 3000, false, seed).wrong();
            bad += random("shaped again", Arc::new(Context { again: true }), each, 2000, false, seed).wrong();
            bad += random("by chance 0.55..1", Arc::new(Chance { least: 0.55 }), each, 3000, false, seed).wrong();
            let any = |r: &mut Rng| spec::spec(r, 1600);
            let [a, lost] = reuse("one advance", Arc::new(Table), each, &any);
            let [b, lost2] = reuse("spacing on marks", Arc::new(SpacedMarks), each, &any);
            let cut = flags(60_000, 4);
            println!("SEEN wrong {bad}, flags {cut}, stale {}, reuse lost in ordinary texts {}", a + b, lost + lost2);
        }
        other => panic!("{other}"),
    }
}
