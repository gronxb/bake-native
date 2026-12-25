//! The first layout of 1,000 new texts of the pages in `benchmarks/text-mount`, and the visit of an address that did not change. See rules.md.
use crate::{
    Page,
    support::{MockDoc, mock_doc},
};
use bake_core::{
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::{cell::Cell, ffi::c_void, ptr::null_mut, time::Instant};

pub const PAGES: &[Page] = &[
    Page { name: "fits", items: 1000, times: || unsafe { first_layout("fits") } },
    Page { name: "wrapped", items: 1000, times: || unsafe { first_layout("wrapped") } },
    Page { name: "address-visit", items: 50, times: || unsafe { visit("address") } },
];

const WARM: usize = 2;
const TIMES: usize = 9;

/// The advances of Helvetica (its AFM file) from " " to "~", in 1/1000 em. The texts are ASCII, but for the core's own "…".
const TABLE: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722,
    778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278,
    556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

thread_local! {
    static ASKED: Cell<usize> = const { Cell::new(0) };
}

/// The host: a line height of 20px, and as many lines as the width needs without looking at the words.
unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, size: f32, _: u16, max_lines: u8, max_w: f32, w: *mut f32, h: *mut f32,
) {
    ASKED.set(ASKED.get() + 1);
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    let em: u32 = text.chars().map(|c| if c == '…' { 1000 } else { u32::from(TABLE[c as usize - 32]) }).sum();
    let full = em as f32 / 1000. * size;
    let lines = if max_w.is_finite() { (full / max_w).ceil().max(1.) } else { 1. };
    *w = full.min(max_w);
    *h = 20. * if max_lines > 0 { lines.min(f32::from(max_lines)) } else { lines };
}

// The texts, as benchmarks/text-mount/page/rows.ts writes them. Every word is used once.
fn word(k: usize) -> String {
    let mut rest = (k * 7919) % 160_000;
    let mut text = String::new();
    for _ in 0..4 {
        let syllable = rest % 20;
        text.push(char::from(b"bdgkmnpsvz"[syllable / 2]));
        text.push(char::from(b"ae"[syllable % 2]));
        rest /= 20;
    }
    text + ["", "n", "ns"][k % 3]
}

fn text_of(kind: &str, row: usize) -> String {
    let words = |count: usize| (0..count).map(|i| word(row * 9 + i)).collect::<Vec<_>>();
    match kind {
        "address" => {
            let w = words(8);
            format!("R{row:04},{}.com/{}", w[0], w[1..].join("/"))
        }
        "wrapped" => format!("R{row:04} {}", words(4 + row % 6).join(" ")),
        _ => format!("R{row:04} {}", words(7).join(" ")),
    }
}

/// The rules of the page.
const CSS: &str = "
body { margin: 0 }
.page { width: 100%; height: 90vh; background: #ffffff; }
.row { padding: 4px 12px; box-sizing: border-box; }
.text { line-height: 20px; color: #111111; }
.cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis; }";

/// A document at the scale of an iPhone, committed once without texts.
unsafe fn open() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = 3.;
    doc.hooks_mut().measure_text = Some(measure);
    doc.load_stylesheet(CSS);
    doc.commit(390., 844.);
    doc
}

/// Rows without a commit. Gives their texts.
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, kind: &str, rows: std::ops::Range<usize>) -> Vec<*mut Node> {
    let height = if kind == "wrapped" { 96 } else { 48 };
    rows.map(|n| {
        let row = doc.create_node(Tag::View);
        doc.set_class_list(row, "row");
        doc.set_attr(row, "style", Some(&format!("height: {height}px")));
        doc.insert_node(parent, row, null_mut());
        let text = doc.create_node(Tag::Text);
        doc.set_class_list(text, if kind == "wrapped" { "text" } else { "text cut" });
        doc.set_attr(text, "style", Some("width: 280px; font-size: 15px"));
        doc.set_text(text, &text_of(kind, n));
        doc.insert_node(row, text, null_mut());
        text
    })
    .collect()
}

/// The commit that lays out 1,000 texts for the first time, in a new document and with the words of round `n`: its ms, and how often
/// the host was asked.
unsafe fn lay_out(kind: &str, n: usize) -> (f64, usize) {
    let mut doc = open();
    let root = doc.root;
    let texts = add(&mut doc, root, kind, n * 1000..(n + 1) * 1000);
    ASKED.set(0);
    let start = Instant::now();
    doc.commit(390., 844.);
    let took = start.elapsed();
    let asked = ASKED.get();
    for (i, &text) in texts.iter().enumerate() {
        let height = doc.node_rect(text).h;
        let right = if kind == "wrapped" { (40.0..=80.0).contains(&height) } else { height == 20. };
        assert!(right, "WRONG LAYOUT: {kind} {i} is {height}px high");
        // Every word fits, so the host breaks the lines and not the core.
        assert!((*text).text_fragments().is_empty(), "WRONG LAYOUT: the core broke {kind} {i}");
    }
    (took.as_secs_f64() * 1e3, asked)
}

/// The times of 1,000 new texts, each time in a new document and with other words.
unsafe fn first_layout(kind: &str) -> Vec<f64> {
    let mut all = Vec::new();
    for n in 0..WARM + TIMES {
        let (ms, asked) = lay_out(kind, n);
        // One measure for each text, and a few that all texts share, as "W".
        assert!((1000..1010).contains(&asked), "WRONG COUNT: {asked} measures for 1,000 texts of {kind}");
        if n >= WARM {
            all.push(ms);
        }
    }
    all
}

/// A commit that lays out the page and changes no text, with 50 rows in a List. The mean of 200.
unsafe fn visit(kind: &str) -> Vec<f64> {
    const EACH: u32 = 200;
    let mut doc = open();
    let root = doc.root;
    let page = doc.create_node(Tag::View);
    doc.set_class_list(page, "page");
    doc.insert_node(root, page, null_mut());
    let list = doc.create_node(Tag::List);
    doc.set_attr(list, "style", Some("flex: 1"));
    doc.set_style(list, StyleKey::ListItemCount, 500., UNIT_POINT);
    doc.set_style(list, StyleKey::ListItemHeight, 48., UNIT_POINT);
    doc.insert_node(page, list, null_mut());
    let beside = doc.create_node(Tag::View);
    doc.set_style(beside, StyleKey::Height, 1., UNIT_POINT);
    doc.insert_node(root, beside, null_mut());
    let mut texts = Vec::new();
    for n in 0..50 {
        let slot = doc.create_node(Tag::View);
        doc.set_attr(slot, "style", Some("width: 100%; height: 48px"));
        doc.insert_node(list, slot, null_mut());
        doc.set_list_slot_row(slot, Some(n as u32));
        texts.extend(add(&mut doc, slot, kind, n..n + 1));
    }
    doc.commit(390., 844.);
    texts.iter().for_each(|&text| assert_eq!(doc.node_rect(text).h, 20., "WRONG LAYOUT: {kind}"));
    ASKED.set(0);
    let mut all = Vec::new();
    for n in 0..WARM + TIMES {
        let start = Instant::now();
        for i in 0..EACH {
            doc.set_style(beside, StyleKey::Height, f64::from(1 + i % 2), UNIT_POINT);
            doc.commit(390., 844.);
            doc.host.calls.clear();
        }
        if n >= WARM {
            all.push(start.elapsed().as_secs_f64() * 1e3 / f64::from(EACH));
        }
    }
    assert_eq!(ASKED.get(), 0, "WRONG COUNT: a text that did not change was measured again");
    all
}

/// Nothing is said on `main` alone.
pub unsafe fn once() {}

/// How often the host is asked in the commit that is timed. `core.mjs reach` runs it with and without one more measure in the code
/// that is new in #980: only a commit that runs this code can show it. rows.mjs does not call it, since no page here is `elseCounted`.
pub unsafe fn count() {
    for kind in ["fits", "wrapped"] {
        let (_, asked) = lay_out(kind, 0);
        println!("COUNT {kind} {asked} {asked}");
    }
}
