//! The same work for both commits, for counts of instructions, questions and time.
use crate::shapers::{Shaper, Table};
use crate::spec::{Spec, simple};
use crate::{fit_h, fit_p, h, p};
use std::hint::black_box;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    /// Breaking the lines of a `TextLayout` (Windows).
    Layout,
    /// Breaking and placing the lines of an `InlineParagraph` (the core).
    Inline,
    /// The same with making it.
    Whole,
    /// Soft breaks.
    Breaks,
    /// The cut for an ellipsis.
    Fit,
}

pub struct Case {
    pub name: String,
    pub spec: Spec,
    pub width: f64,
    pub mode: Mode,
}

pub fn repeat(part: &str, units: usize) -> String {
    let all: Vec<char> = part.chars().collect();
    let (mut s, mut len) = (String::new(), 0);
    for c in all.iter().cycle() {
        if len >= units {
            break;
        }
        s.push(*c);
        len += c.len_utf16();
    }
    s
}

pub const ENGLISH: &str = "The quick brown fox jumps over the lazy dog, and nobody in the village was surprised by it at all. ";
pub const KOREAN: &str = "모든 국민은 인간으로서의 존엄과 가치를 가지며, 행복을 추구할 권리를 가진다. ";
pub const ARABIC: &str = "يولد جميع الناس أحرارا متساوين في الكرامة والحقوق وقد وهبوا عقلا وضميرا ";
pub const FLAGS: &str = "🇰🇷🇯🇵🇩🇪🇫🇷";

pub fn cases() -> Vec<Case> {
    let mut out = vec![];
    let mut add = |name: String, spec: &Spec, width: f64, modes: &[Mode]| {
        for &mode in modes {
            out.push(Case { name: name.clone(), spec: spec.clone(), width, mode });
        }
    };
    use Mode::*;
    let all = [Layout, Inline, Whole];
    add("one word, fits".into(), &simple("Save", 14.0, 0.0, 0, 0, 0), 100.0, &all);
    add("one word, overflow-wrap".into(), &simple("Save", 14.0, 0.0, 0, 0, 2), 100.0, &all);
    add("one line".into(), &simple("Save all changes before you go", 14.0, 0.0, 0, 0, 0), 400.0, &all);
    add("label of 3 lines".into(), &simple("Save all changes before you go to the next page", 14.0, 0.0, 0, 0, 0), 130.0, &all);
    add("label, nothing fits".into(), &simple("Save all changes before you go to the next page", 14.0, 0.0, 0, 0, 0), 1.0, &all);
    for (name, t) in [("English", ENGLISH), ("Korean", KOREAN), ("Arabic", ARABIC), ("flags", FLAGS)] {
        for units in [100, 300, 500, 800] {
            add(format!("{name} {units} at 300"), &simple(&repeat(t, units), 14.0, 0.0, 0, 0, 0), 300.0, &all);
            add(format!("{name} {units} at 100"), &simple(&repeat(t, units), 14.0, 0.0, 0, 0, 0), 100.0, &[Layout, Inline]);
        }
        for units in [2000, 5000, 10000, 20000] {
            for width in [100.0, 300.0] {
                add(format!("{name} {units} at {width}"), &simple(&repeat(t, units), 14.0, 0.0, 0, 0, 0), width, &[Layout, Inline]);
            }
        }
    }
    for (feeds, line) in [(10, 30), (60, 30), (285, 3), (285, 15), (285, 30), (285, 70), (1250, 15), (1250, 3), (5000, 1)] {
        let t = repeat(ENGLISH, line) + "\n";
        for width in [300.0, 50.0] {
            add(format!("pre-wrap, {feeds} line feeds, {line} letters each at {width}"), &simple(&t.repeat(feeds), 14.0, 0.0, 3, 0, 0), width, &[Layout, Inline]);
        }
    }
    for units in [40, 200, 1000, 5000] {
        add(format!("one word of {units}, anywhere"), &simple(&repeat("abcdefgh", units), 14.0, 0.0, 0, 0, 2), 100.0, &[Layout, Inline]);
        add(format!("English {units}, break-all"), &simple(&repeat(ENGLISH, units), 14.0, 0.0, 0, 1, 0), 100.0, &[Layout, Inline]);
        add(format!("English {units}, negative spacing"), &simple(&repeat(ENGLISH, units), 14.0, -3.5, 0, 0, 0), 100.0, &[Layout, Inline]);
    }
    for flags in [3, 20, 500, 1000, 2000, 4000] {
        add(format!("{flags} flags"), &simple(&repeat(FLAGS, flags * 4), 14.0, 0.0, 0, 0, 0), 100.0, &[Breaks, Fit]);
    }
    for (name, t) in [("English", ENGLISH), ("Korean", KOREAN), ("Arabic", ARABIC)] {
        for units in [5, 30, 120, 500, 2000, 10000] {
            add(format!("{name} {units}"), &simple(&repeat(t, units), 14.0, 0.0, 0, 0, 0), 100.0, &[Breaks, Fit]);
        }
    }
    add("Korean and emoji 2000".into(), &simple(&repeat("안녕 😀 하세요 👩\u{200D}🚀 ", 2000), 14.0, 0.0, 0, 0, 0), 100.0, &[Breaks, Fit]);
    out
}

/// Paragraphs of a usual length, where making the floor may cost more than it saves.
pub fn sweep() -> Vec<Case> {
    let mut out = vec![];
    for (name, t) in [("English", ENGLISH), ("Korean", KOREAN), ("Arabic", ARABIC), ("flags", FLAGS)] {
        for units in [200, 400, 600, 800, 1200, 2000] {
            for width in [150.0, 300.0, 400.0] {
                for mode in [Mode::Layout, Mode::Inline] {
                    out.push(Case { name: format!("{name} {units} at {width}"), spec: simple(&repeat(t, units), 14.0, 0.0, 0, 0, 0), width, mode });
                }
            }
        }
    }
    out
}

pub const EDGE: [(&str, &str); 4] =
    [("English", ENGLISH), ("Korean", KOREAN), ("Arabic", ARABIC), ("mixed", "Hello 안녕하세요, عليكم السلام 漢字 x1 👩\u{200D}🚀🇰🇷 fjord e\u{301} 3.14 ")];

/// Just below and above 128 lines.
pub fn edge() -> Vec<Case> {
    let mut out = vec![];
    for (name, t) in EDGE {
        for ls in [0.0, -0.7] {
            let long = simple(&repeat(t, 40_000), 14.0, ls, 0, 0, 0);
            let all = p::lines(&p::layout(&long, p::plain(&(Arc::new(Table) as Arc<dyn Shaper>))), Some(300.0));
            for lines in [60, 100, 120, 124, 127, 128, 129, 130, 132, 136, 140, 160, 250] {
                let text = repeat(t, all[lines - 1].1);
                for mode in [Mode::Layout, Mode::Inline] {
                    out.push(Case { name: format!("{name} {lines} lines at 300, spacing {ls}"), spec: simple(&text, 14.0, ls, 0, 0, 0), width: 300.0, mode });
                }
            }
        }
    }
    out
}

macro_rules! job {
    ($m:ident, $fit:ident, $c:expr, $shaper:expr) => {{
        let c = $c;
        let table: Arc<dyn Shaper> = $shaper;
        let (spec, width) = (c.spec.clone(), c.width);
        let text = match &spec.items[0] {
            crate::spec::It::Text { text, .. } => text.clone(),
            _ => unreachable!(),
        };
        $m::bt::set_caching(false);
        match c.mode {
            Mode::Layout => {
                let t = $m::layout(&spec, $m::plain(&table));
                Box::new(move || drop(black_box(t.lines(Some(width))))) as Box<dyn FnMut()>
            }
            Mode::Inline => {
                let t = $m::para(&spec, $m::plain(&table));
                Box::new(move || drop(black_box(t.layout(Some(width), &[]))))
            }
            Mode::Whole => Box::new(move || drop(black_box($m::para(&spec, $m::plain(&table)).layout(Some(width), &[])))),
            Mode::Breaks => {
                let units: Vec<u16> = text.encode_utf16().collect();
                use $m::bt::TextBackend;
                Box::new(move || drop(black_box($m::bt::FixedBackend.line_breaks(&units))))
            }
            Mode::Fit => {
                let of = |s: &str| s.len() as f32;
                Box::new(move || {
                    black_box($fit::fit_piece(&text, of(&text), of(&text) / 2.0, 0.05, false, false, of));
                })
            }
        }
    }};
}

pub fn job(head: bool, c: &Case) -> Box<dyn FnMut()> {
    job_with(head, c, Arc::new(Table))
}

pub fn job_with(head: bool, c: &Case, shaper: Arc<dyn Shaper>) -> Box<dyn FnMut()> {
    if head { job!(h, fit_h, c, shaper) } else { job!(p, fit_p, c, shaper) }
}
