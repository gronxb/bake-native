//! A count, not a check: what 500 paragraphs with a colored part ask of the host and allocate in the core, at the
//! mount and when the text of each colored part changes. It prints one row per kind and compares nothing itself: the
//! same file runs on each commit that is compared. The host is the C table, as on iOS; it draws nothing and
//! allocates nothing.
#![allow(unsafe_op_in_unsafe_fn)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ffi::c_void;
use std::ptr::null_mut;

use bake_core::doc::{HostFontMetrics, NativeDoc};
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::c_vtable::{CHostVTable, PaintProperties};
use bake_host::paint::PaintItem;
use bake_host::{HostNodeKind, ResolvedTextRuns, Size, TextMeasureReq};

const PARAGRAPHS: usize = 500;
const CSS: &str = ".p { width: 150px; font-family: Inter; font-size: 16px; line-height: 24px; } .color { color: #cc0000; }";

#[derive(Clone, Copy, Default, PartialEq, Debug)]
struct Counts {
    /// Questions about the size of a text, by either way.
    measures: usize,
    /// Characters in them.
    characters: usize,
    /// Questions about a font.
    fonts: usize,
    texts: usize,
    paints: usize,
    /// Items in those paint calls: the pieces of the paragraphs.
    items: usize,
}

thread_local! {
    static COUNTS: Cell<Counts> = const { Cell::new(Counts { measures: 0, characters: 0, fonts: 0, texts: 0, paints: 0, items: 0 }) };
    /// Allocations and their bytes, while they are counted.
    static HEAP: Cell<Option<(usize, usize)>> = const { Cell::new(None) };
    static VIEWS: Cell<usize> = const { Cell::new(0) };
}

struct Counting;
#[global_allocator]
static ALLOCATOR: Counting = Counting;

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        HEAP.with(|heap| heap.set(heap.get().map(|(n, bytes)| (n + 1, bytes + layout.size()))));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout);
    }
}

fn count(change: impl FnOnce(&mut Counts)) {
    let mut counts = COUNTS.get();
    change(&mut counts);
    COUNTS.set(counts);
}

fn size(characters: usize) -> (f32, f32) {
    count(|c| {
        c.measures += 1;
        c.characters += characters;
    });
    (characters as f32 * 8., 20.)
}

unsafe extern "C" fn create_view(_: *mut c_void, _: HostNodeKind, _: u32) -> *mut c_void {
    VIEWS.set(VIEWS.get() + 1);
    (VIEWS.get() * 16) as *mut c_void
}

unsafe extern "C" fn set_text(_: *mut c_void, _: *mut c_void, _: *const ResolvedTextRuns) {
    count(|c| c.texts += 1);
}

unsafe extern "C" fn measure_text(_: *mut c_void, req: *const TextMeasureReq) -> Size {
    let text = std::slice::from_raw_parts((*req).text_ptr, (*req).text_len as usize);
    let (w, h) = size(std::str::from_utf8(text).unwrap().chars().count());
    Size::new(w, h)
}

unsafe fn styled_measure(
    _: *mut c_void, _: &[String], text: &str, _: f32, _: u16, _: bool, _: u8, _: f32, _: u8, _: u8,
) -> Option<(f32, f32)> {
    Some(size(text.chars().count()))
}

unsafe fn styled_font_metrics(_: *mut c_void, _: &[String], _: f32, _: u16, _: bool) -> Option<HostFontMetrics> {
    count(|c| c.fonts += 1);
    Some(HostFontMetrics { ascent: 15., descent: 5., normal_line_height: 20., ..Default::default() })
}

/// Null `props`: a child gets its place, which is no paint.
unsafe extern "C" fn apply_paint(
    _: *mut c_void, _: *mut c_void, props: *const PaintProperties, _: *const PaintItem, items: u32, _: usize, _: u32,
) {
    if !props.is_null() {
        count(|c| {
            c.paints += 1;
            c.items += items as usize;
        });
    }
}

/// Four letters, another word for each `n` below 10,000.
fn word(letters: &str, n: usize) -> String {
    let letters: Vec<char> = letters.chars().collect();
    assert_eq!(letters.len(), 10, "SETUP");
    [1000, 100, 10, 1].map(|place| letters[n / place % 10]).iter().collect()
}

unsafe fn text(doc: &mut NativeDoc, parent: *mut Node, class: &str, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    doc.set_class_list(node, class);
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

/// The counts and the heap of what `work` does.
unsafe fn counted(work: impl FnOnce()) -> (Counts, (usize, usize)) {
    COUNTS.set(Counts::default());
    HEAP.set(Some((0, 0)));
    work();
    let heap = HEAP.replace(None).unwrap();
    (COUNTS.get(), heap)
}

/// The mount and the text change. `inside`: the edges of the colored part are inside a word.
unsafe fn run(letters: &str, inside: bool) -> [(Counts, (usize, usize)); 2] {
    let table = CHostVTable {
        create_view: Some(create_view),
        set_text: Some(set_text),
        measure_text: Some(measure_text),
        apply_paint: Some(apply_paint),
        ..Default::default()
    };
    let mut doc = NativeDoc::new_with_host(table, 8 as *mut c_void);
    doc.styled_measure = Some(styled_measure);
    doc.styled_font_metrics = Some(styled_font_metrics);
    doc.load_stylesheet(CSS);
    let space = if inside { "" } else { " " };
    let w = |n| word(letters, n);
    let texts: Vec<[String; 3]> = (0..PARAGRAPHS)
        .map(|i| {
            let n = i * 5;
            [format!("{} {}{space}", w(n), w(n + 1)), w(n + 2), format!("{space}{} {}", w(n + 3), w(n + 4))]
        })
        .collect();
    let mut colored = Vec::with_capacity(PARAGRAPHS);
    let root = doc.root;
    let mount = counted(|| {
        for [before, middle, after] in &texts {
            let p = text(&mut doc, root, "p", "");
            text(&mut doc, p, "", before);
            colored.push(text(&mut doc, p, "color", middle));
            text(&mut doc, p, "", after);
        }
        doc.commit(300., 800.);
    });
    let changed: Vec<String> = (0..PARAGRAPHS).map(|i| w(5000 + i)).collect();
    let change = counted(|| {
        for (&node, text) in colored.iter().zip(&changed) {
            doc.set_text(node, text);
        }
        doc.commit(300., 800.);
    });
    [mount, change]
}

#[test]
fn what_500_paragraphs_with_a_colored_part_cost() {
    for (script, letters) in [
        ("Latin", "abcdefghij"),
        ("Korean", "가나다라마바사아자차"),
        // Letters that join on both sides.
        ("Arabic", "بتثجحخسشصض"),
    ] {
        for (edge, inside) in [("a word of its own", false), ("inside a word", true)] {
            unsafe {
                // The first run fills what a thread keeps.
                run(letters, inside);
                let [first, second] = [run(letters, inside), run(letters, inside)];
                for (i, step) in ["mount", "text change"].into_iter().enumerate() {
                    let ((counts, heap), (again, heap_again)) = (first[i], second[i]);
                    assert_eq!(counts, again, "{script}, {edge}, {step}: the count is not stable");
                    assert!(counts.texts >= PARAGRAPHS, "SETUP: {script}, {edge}, {step}: a text for each paragraph");
                    assert!(counts.measures >= PARAGRAPHS, "SETUP: {script}, {edge}, {step}: {counts:?}");
                    println!("COST | {script} | {edge} | {step} | {counts:?} | allocations, bytes: {heap:?} {heap_again:?}");
                }
            }
        }
    }
}
