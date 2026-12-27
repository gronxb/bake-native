//! What a new text in a box of fixed width and height costs besides the text itself: how often the host is asked, and how
//! many allocations the core makes. Run with `--nocapture` for the table.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ffi::c_void;
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

// Only of this thread: the tests of a file run beside each other.
thread_local! {
    static ALLOCATIONS: Cell<usize> = const { Cell::new(0) };
    static ASKS: Cell<usize> = const { Cell::new(0) };
}

struct Counting;
#[global_allocator]
static ALLOCATOR: Counting = Counting;

// SAFETY: every call goes to the system allocator with the same pointer and layout. The counter needs no allocation.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.with(|n| n.set(n.get() + 1));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout)
    }
}

const UPDATES: usize = 1000;
/// Eleven characters fit, and six of 1 em each.
const BOX: &str = "width: 110px; height: 20px; font-size: 16px; line-height: 20px";

/// Each character is 0.6 em wide.
unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, size: f32, _: u16, _: u8, max_w: f32, w: *mut f32, h: *mut f32,
) {
    ASKS.set(ASKS.get() + 1);
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    let whole = text.chars().count() as f32 * 0.6 * size;
    *w = whole.min(max_w);
    *h = 20. * (whole / max_w).ceil().max(1.);
}

unsafe fn page(style: &str, words: &str) -> (Box<Doc>, *mut Node) {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure);
    doc.run_advances = Some(|_, text, size, _, _, _, _| {
        ASKS.set(ASKS.get() + 1);
        Some(vec![0.6 * size; text.encode_utf16().count()])
    });
    doc.load_stylesheet("html, body, #root { height: 100%; margin: 0 }");
    let node = doc.create_node(Tag::Text);
    doc.set_attr(node, "style", Some(style));
    doc.set_text(node, words);
    doc.insert_node(doc.root, node, null_mut());
    doc.commit(390., 844.);
    (doc, node)
}

#[derive(Debug, PartialEq)]
struct Cost { asks: usize, allocations: usize, layouts: u64 }

/// The cost of `UPDATES` new texts, each with a commit, after a first one.
unsafe fn cost(style: &str, words: fn(usize) -> String) -> Cost {
    let words: Vec<String> = (0..UPDATES + 2).map(words).collect();
    let (mut doc, node) = page(style, &words[0]);
    let update = |doc: &mut Doc, words: &str| {
        doc.host.calls.clear();
        doc.set_text(node, words);
        doc.commit(390., 844.);
    };
    update(&mut doc, &words[1]);
    let before = (ASKS.get(), ALLOCATIONS.get(), doc.layout_runs);
    for words in &words[2..] {
        update(&mut doc, words);
    }
    Cost { asks: ASKS.get() - before.0, allocations: ALLOCATIONS.get() - before.1, layouts: doc.layout_runs - before.2 }
}

fn letters(mut n: usize, count: usize) -> String {
    let mut next = || {
        let letter = char::from(b'a' + (n % 26) as u8);
        n /= 26;
        letter
    };
    (0..count).map(|_| next()).collect()
}

/// The control is a box whose words may break: nobody has to know there whether a word fits.
#[test]
fn a_new_text_asks_and_allocates_nothing_more_when_its_words_surely_fit() {
    let price: fn(usize) -> String = |n| format!("${},{:03}.{:02}", 10 + n % 90, n * 7919 % 1000, n % 100);
    let short: fn(usize) -> String = |n| letters(n, 4);
    let long: fn(usize) -> String = |n| letters(n, 10);
    unsafe {
        let costs = [("a price", price), ("a word that fits by W", short), ("a word in doubt", long)]
            .map(|(name, words)| {
                let (seen, control) = (cost(BOX, words), cost(&format!("{BOX}; overflow-wrap: anywhere"), words));
                println!("TICK COST {name}: {seen:?}, control {control:?}");
                (seen, control)
            });
        let [price, short, long] = costs;
        for (name, (seen, control)) in [("a price", price), ("a word that fits by W", short)] {
            assert_eq!((seen.asks, seen.layouts), (0, 0), "{name}");
            assert_eq!(seen, control, "{name}");
        }
        assert_eq!((long.0.asks, long.0.layouts), (UPDATES, 0), "a word in doubt is measured once");
        // The text and the family and the key of its size, but no list for one word.
        assert_eq!(long.0.allocations, 10 * UPDATES, "a word in doubt");
    }
}

/// Ten new colors: how often the host and its cache are asked, and how many layouts run.
unsafe fn ten_colors(doc: &mut Doc, node: *mut Node) -> (usize, u64, u64) {
    let before = (ASKS.get(), doc.text_cache.stats().hits, doc.layout_runs);
    for n in 1..=10 {
        doc.host.calls.clear();
        let color = 0xff00_0000_u32 + n;
        doc.set_style(node, StyleKey::Color, f64::from(color), UNIT_POINT);
        doc.commit(390., 844.);
        assert_eq!((*node).computed.inherited.color, color, "SETUP: a new color");
    }
    (ASKS.get() - before.0, doc.text_cache.stats().hits - before.1, doc.layout_runs - before.2)
}

/// A new font takes the width of the words away. The next commit finds it out once, also when that commit changes how lines
/// break too, or when the text has no words. After it a new color costs as much as in a new page.
#[test]
fn a_new_font_is_measured_once_and_not_again_for_a_color() {
    let mut wrong = Vec::new();
    let changes =
        ["", "overflow: hidden", "white-space: nowrap", "-webkit-line-clamp: 1", "overflow-wrap: anywhere", "height: auto"];
    unsafe {
        for more in changes {
            for words in ["", "a", "extraordinarily long", "\n"] {
                for from in ["", "white-space: nowrap"] {
                    let font = format!("{BOX}; font-size: 17px; {more}");
                    let (mut doc, node) = page(&format!("{BOX}; {from}"), words);
                    doc.set_attr(node, "style", Some(&font));
                    doc.commit(390., 844.);
                    let seen = ten_colors(&mut doc, node);
                    let (mut new, new_node) = page(&font, words);
                    let want = ten_colors(&mut new, new_node);
                    if seen != want || (seen.0, seen.2) != (0, 0) {
                        wrong.push(format!("{words:?}, {from:?} to {more:?}: {seen:?}, in a new page {want:?}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "asks, hits of the cache, layouts:\n{}", wrong.join("\n"));
}
