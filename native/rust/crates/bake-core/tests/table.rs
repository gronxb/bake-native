//! `<table>` layout against Chromium 159 (Playwright, `getBoundingClientRect`).
//!
//! Every markup has Tailwind's preflight (`* { box-sizing: border-box; margin: 0; padding: 0;
//! border: 0 solid }`, `table { border-collapse: collapse }`). Cell contents are fixed-size
//! blocks, or `.f` flex rows of 30x20 boxes that wrap (min-content 30, max-content 30 per box), so
//! no font is involved. Rects are in the page's coordinates.
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering};

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::Tag;

/// The document, as the core's own unsafe API passes it.
type D = *mut Doc;

static NEXT_VIEW: AtomicUsize = AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, Ordering::Relaxed) as *mut c_void
}

const RESET: &str = "html, body { margin: 0; } *, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
  table { border-collapse: collapse; } .f { display: flex; flex-wrap: wrap; } .f > div { width: 30px; height: 20px; }";

fn tag(name: &str) -> Tag {
    Tag::from_name(name).unwrap_or_else(|| panic!("the core has a <{name}> tag"))
}

unsafe fn doc_with(css: &str) -> Box<Doc> {
    let mut doc = Doc::new(HostCallbacks { create_view: Some(create_view), ..HostCallbacks::default() }, std::ptr::null_mut());
    doc.load_stylesheet(&format!("{RESET} {css}"));
    doc
}

unsafe fn el(doc: D, parent: *mut Node, name: &str, class: &str) -> *mut Node {
    let n = (*doc).create_node(tag(name));
    if !class.is_empty() {
        (*doc).set_class_list(n, class);
    }
    (*doc).insert_node(parent, n, std::ptr::null_mut());
    n
}

/// A fixed-size block `w` x `h`.
unsafe fn block(doc: D, parent: *mut Node, w: f32, h: f32) -> *mut Node {
    let b = el(doc, parent, "div", "");
    style(doc, b, &format!("display: block; width: {w}px; height: {h}px"))
}

/// A `.f` row of `n` wrapping 30x20 boxes.
unsafe fn wrap(doc: D, parent: *mut Node, n: usize) -> *mut Node {
    let f = el(doc, parent, "div", "f");
    for _ in 0..n {
        el(doc, f, "div", "");
    }
    f
}

static NEXT_ID: AtomicUsize = AtomicUsize::new(0);

/// Gives `n` the declarations `css`, as its style attribute would (one `#id` rule of its own;
/// a second call replaces it).
unsafe fn style(doc: D, n: *mut Node, css: &str) -> *mut Node {
    let id = match &(*n).id {
        Some(id) => id.clone(),
        None => {
            let id = format!("s{}", NEXT_ID.fetch_add(1, Ordering::Relaxed));
            (*doc).set_attr(n, "id", Some(&id));
            id
        }
    };
    (*doc).set_stylesheet(&format!("inline-{id}"), &format!("#{id} {{ {css} }}"));
    n
}

/// `n`'s border box in the page's coordinates.
unsafe fn rect(n: *mut Node) -> [f32; 4] {
    let f: Frame = (*n).applied.frame.expect("laid out");
    let (mut x, mut y) = (f.x, f.y);
    let mut p = (*n).parent;
    while !p.is_null() && !(*p).is_root {
        let pf = (*p).applied.frame.unwrap();
        x += pf.x;
        y += pf.y;
        p = (*p).parent;
    }
    [x, y, f.w, f.h]
}

#[track_caller]
unsafe fn assert_rect(n: *mut Node, chromium: [f32; 4]) {
    let got = rect(n);
    for i in 0..4 {
        assert!((got[i] - chromium[i]).abs() <= 1.0 / 64.0, "rect {got:?}, Chromium {chromium:?}");
    }
}

/// shadcn's Table (the CLI's classes; the demo's columns, with blocks for its text): a
/// `w-full` table in a 400px `overflow-x-auto` wrapper, `caption-bottom`, a `w-[100px]` first
/// header, `h-10 px-2` headers, `p-2` cells, `border-b` rows (the body's last row `border-0`), a
/// `border-t` footer whose last row is `border-b-0` and a `colSpan={3}` total. The extra width
/// goes to the auto columns in proportion to their max-content widths; the 1px collapsed lines
/// give each cell half a pixel of border on either side.
#[test]
fn shadcn_table() {
    unsafe {
        let mut doc = doc_with(
            "table { width: 100%; caption-side: bottom; } caption { margin-top: 16px; }
             th, td { vertical-align: middle; white-space: nowrap; } th { height: 40px; padding: 0 8px; text-align: left; }
             td { padding: 8px; } thead tr { border-bottom: 1px solid #ddd; } tbody tr { border-bottom: 1px solid #ddd; }
             tbody tr:last-child { border-width: 0; } tfoot { border-top: 1px solid #ddd; }
             tfoot > tr:last-child { border-bottom-width: 0; } .w100 { width: 100px; }",
        );
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let w = el(dc, root, "div", "");
        style(dc, w, "width: 400px; overflow-x: auto; position: relative");
        let t = el(dc, w, "table", "");
        let cap = el(dc, t, "caption", "");
        block(dc, cap, 150.0, 24.0);
        let hd = el(dc, t, "thead", "");
        let r0 = el(dc, hd, "tr", "");
        let h: Vec<*mut Node> = [(50.0, "w100"), (45.0, ""), (55.0, ""), (52.0, "")]
            .iter()
            .map(|&(bw, c)| {
                let th = el(dc, r0, "th", c);
                block(dc, th, bw, 20.0);
                th
            })
            .collect();
        let bd = el(dc, t, "tbody", "");
        let mut body = Vec::new();
        for widths in [[48.0, 30.0, 77.0, 50.0], [48.0, 55.0, 94.0, 50.0]] {
            let r = el(dc, bd, "tr", "");
            let cells: Vec<*mut Node> = widths
                .iter()
                .map(|&bw| {
                    let td = el(dc, r, "td", "");
                    block(dc, td, bw, 20.0);
                    td
                })
                .collect();
            body.push((r, cells));
        }
        let ft = el(dc, t, "tfoot", "");
        let r3 = el(dc, ft, "tr", "");
        let total = el(dc, r3, "td", "");
        (*dc).set_attr(total, "colSpan", Some("3"));
        block(dc, total, 35.0, 20.0);
        let amount = el(dc, r3, "td", "");
        block(dc, amount, 60.0, 20.0);
        (*dc).commit(800.0, 600.0);

        assert_rect(w, [0.0, 0.0, 400.0, 190.5]);
        assert_rect(t, [0.0, 0.0, 400.0, 190.5]);
        assert_rect(cap, [0.0, 166.5, 400.0, 24.0]);
        assert_rect(hd, [0.0, 0.0, 400.0, 40.0]);
        assert_rect(r0, [0.0, 0.0, 400.0, 40.0]);
        assert_rect(h[0], [0.0, 0.0, 100.0, 40.0]);
        assert_rect(h[1], [100.0, 0.0, 82.875, 40.0]);
        assert_rect(h[2], [182.875, 0.0, 128.390625, 40.0]);
        assert_rect(h[3], [311.265625, 0.0, 88.734375, 40.0]);
        assert_rect(bd, [0.0, 40.0, 400.0, 74.0]);
        assert_rect(body[0].0, [0.0, 40.0, 400.0, 37.0]);
        assert_rect(body[0].1[0], [0.0, 40.0, 100.0, 37.0]);
        assert_rect(body[0].1[1], [100.0, 40.0, 82.875, 37.0]);
        assert_rect(body[0].1[2], [182.875, 40.0, 128.390625, 37.0]);
        assert_rect(body[0].1[3], [311.265625, 40.0, 88.734375, 37.0]);
        assert_rect(body[1].0, [0.0, 77.0, 400.0, 37.0]);
        assert_rect(ft, [0.0, 114.0, 400.0, 36.5]);
        assert_rect(r3, [0.0, 114.0, 400.0, 36.5]);
        assert_rect(total, [0.0, 114.0, 311.265625, 36.5]);
        assert_rect(amount, [311.265625, 114.0, 88.734375, 36.5]);
        // The header's content is centered in its 40px (less half a pixel of border below it);
        // a body cell's starts below half a pixel of border and its padding.
        assert_rect((&(*h[0]).children)[0], [8.0, 9.75, 50.0, 20.0]);
        assert_rect((&(*body[0].1[0]).children)[0], [8.0, 48.5, 48.0, 20.0]);
        assert_eq!((*dc).unsupported_reason(t), None, "shadcn's Table is laid out and painted as Chromium does");
    }
}

/// One table of two columns (min 40 / max 70 and min 40 / max 100: wrapping boxes plus 10px of
/// padding) at a width; the cells' rects.
unsafe fn two_columns(table_css: &str, wrapper: &str) -> (Box<Doc>, *mut Node, *mut Node, *mut Node) {
    let mut doc = doc_with("td { padding: 0 5px; }");
    let dc: D = &mut *doc;
    let root = (*dc).root;
    let w = el(dc, root, "div", "");
    style(dc, w, wrapper);
    let t = el(dc, w, "table", "");
    style(dc, t, table_css);
    let tb = el(dc, t, "tbody", "");
    let r = el(dc, tb, "tr", "");
    let a = el(dc, r, "td", "");
    wrap(dc, a, 2);
    let b = el(dc, r, "td", "");
    wrap(dc, b, 3);
    (*dc).commit(800.0, 600.0);
    (doc, t, a, b)
}

/// An auto-width table shrinks to its columns' max-content widths.
#[test]
fn an_auto_table_is_as_wide_as_its_columns_max_content() {
    unsafe {
        let (_doc, t, a, b) = two_columns("", "width: 500px");
        assert_rect(t, [0.0, 0.0, 170.0, 20.0]);
        assert_rect(a, [0.0, 0.0, 70.0, 20.0]);
        assert_rect(b, [70.0, 0.0, 100.0, 20.0]);
    }
}

/// Between the columns' min and max: each column grows from its min by its share of the room
/// in proportion to (max - min), truncated to a LayoutUnit; the last one takes the remainder.
#[test]
fn between_min_and_max_columns_grow_by_their_max_minus_min() {
    unsafe {
        let (_doc, t, a, b) = two_columns("width: 150px", "");
        assert_rect(t, [0.0, 0.0, 150.0, 40.0]);
        assert_rect(a, [0.0, 0.0, 63.328125, 40.0]);
        assert_rect(b, [63.328125, 0.0, 86.671875, 40.0]);
    }
}

/// A table is never narrower than its columns' min-content widths: not at `width: 50px`, not
/// at `width: 100%` of a 60px `overflow-x: auto` wrapper (it overflows it).
#[test]
fn a_table_is_never_narrower_than_its_columns_min_content() {
    unsafe {
        let (_doc, t, a, b) = two_columns("width: 50px", "");
        assert_rect(t, [0.0, 0.0, 80.0, 60.0]);
        assert_rect(a, [0.0, 0.0, 40.0, 60.0]);
        assert_rect(b, [40.0, 0.0, 40.0, 60.0]);
        let (_doc, t, a, b) = two_columns("width: 100%", "width: 60px; overflow-x: auto");
        assert_rect((*t).parent, [0.0, 0.0, 60.0, 60.0]);
        assert_rect(t, [0.0, 0.0, 80.0, 60.0]);
        assert_rect(a, [0.0, 0.0, 40.0, 60.0]);
        assert_rect(b, [40.0, 0.0, 40.0, 60.0]);
    }
}

/// A cell with a fixed `width` makes its column constrained. Chromium's guesses: up to the
/// constrained columns' widths only they grow (in proportion to width - min); then the auto
/// columns grow from their min; above every max only the auto columns grow, in proportion to
/// their max; with no auto column the constrained ones do.
#[test]
fn constrained_columns_follow_chromiums_guesses() {
    unsafe {
        let mut doc = doc_with("td { padding: 0; }");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        // The specified guess: 100px over a 90px and a 70px column (min 30 each) and an auto one.
        let t = el(dc, root, "table", "");
        style(dc, t, "width: 100px");
        let r = el(dc, el(dc, t, "tbody", ""), "tr", "");
        let a = style(dc, el(dc, r, "td", ""), "width: 90px");
        wrap(dc, a, 2);
        let b = style(dc, el(dc, r, "td", ""), "width: 70px");
        wrap(dc, b, 2);
        let c = el(dc, r, "td", "");
        wrap(dc, c, 2);
        // The max guess: 200px; the constrained column at its width, the auto ones from min.
        let t2 = el(dc, root, "table", "");
        style(dc, t2, "width: 200px; padding: 0");
        let r2 = el(dc, el(dc, t2, "tbody", ""), "tr", "");
        let d = style(dc, el(dc, r2, "td", ""), "width: 100px; padding: 0 5px");
        wrap(dc, d, 2);
        let e = style(dc, el(dc, r2, "td", ""), "padding: 0 5px");
        wrap(dc, e, 3);
        let f = style(dc, el(dc, r2, "td", ""), "padding: 0 5px");
        wrap(dc, f, 2);
        // Above max with only constrained columns: they grow in proportion to their widths.
        let t3 = el(dc, root, "table", "");
        style(dc, t3, "width: 300px");
        let r3 = el(dc, el(dc, t3, "tbody", ""), "tr", "");
        let g = style(dc, el(dc, r3, "td", ""), "width: 50px");
        block(dc, g, 10.0, 20.0);
        let h = style(dc, el(dc, r3, "td", ""), "width: 100px");
        block(dc, h, 10.0, 20.0);
        // A fixed width below the content: the column keeps its min; the auto one takes the rest.
        let t4 = el(dc, root, "table", "");
        style(dc, t4, "width: 300px");
        let r4 = el(dc, el(dc, t4, "tbody", ""), "tr", "");
        let i = style(dc, el(dc, r4, "td", ""), "width: 10px");
        block(dc, i, 40.0, 20.0);
        let j = el(dc, r4, "td", "");
        block(dc, j, 10.0, 20.0);
        // A column with a fixed cell and a wider auto cell: the fixed cell wins its max.
        let t5 = el(dc, root, "table", "");
        style(dc, t5, "width: 300px");
        let tb5 = el(dc, t5, "tbody", "");
        let r5 = el(dc, tb5, "tr", "");
        let k = style(dc, el(dc, r5, "td", ""), "width: 50px");
        block(dc, k, 10.0, 20.0);
        let l = el(dc, r5, "td", "");
        block(dc, l, 10.0, 20.0);
        let r6 = el(dc, tb5, "tr", "");
        let m = el(dc, r6, "td", "");
        wrap(dc, m, 3);
        block(dc, el(dc, r6, "td", ""), 10.0, 20.0);
        (*dc).commit(800.0, 800.0);

        let y = |n: *mut Node| rect(n)[1];
        assert_rect(a, [0.0, y(a), 36.0, 40.0]);
        assert_rect(b, [36.0, y(a), 34.0, 40.0]);
        assert_rect(c, [70.0, y(a), 30.0, 40.0]);
        assert_rect(d, [0.0, y(d), 100.0, 60.0]);
        assert_rect(e, [100.0, y(d), 53.328125, 60.0]);
        assert_rect(f, [153.328125, y(d), 46.671875, 60.0]);
        assert_rect(g, [0.0, y(g), 100.0, 20.0]);
        assert_rect(h, [100.0, y(g), 200.0, 20.0]);
        assert_rect(i, [0.0, y(i), 40.0, 20.0]);
        assert_rect(j, [40.0, y(i), 260.0, 20.0]);
        assert_rect(k, [0.0, y(k), 50.0, 20.0]);
        assert_rect(l, [50.0, y(k), 250.0, 20.0]);
        assert_rect(m, [0.0, y(k) + 20.0, 50.0, 60.0]);
    }
}

/// `vertical-align` places a cell's content in its row (top, middle, bottom); a cell's
/// `height` is a minimum, and its content is centered by its content's height, not by it.
#[test]
fn vertical_align_places_the_content_in_the_row() {
    unsafe {
        let mut doc = doc_with("td { padding: 2px; }");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let t = el(dc, root, "table", "");
        style(dc, t, "width: 200px");
        let r = el(dc, el(dc, t, "tbody", ""), "tr", "");
        let mut cells = Vec::new();
        for (va, h) in [("top", 10.0), ("middle", 15.0), ("bottom", 7.0), ("middle", 41.0)] {
            let td = style(dc, el(dc, r, "td", ""), &format!("vertical-align: {va}"));
            let b = block(dc, td, 20.0, h);
            cells.push((td, b));
        }
        let t2 = el(dc, root, "table", "");
        style(dc, t2, "width: 100px");
        let r2 = el(dc, el(dc, t2, "tbody", ""), "tr", "");
        let a = style(dc, el(dc, r2, "td", ""), "height: 50px; box-sizing: content-box; padding: 4px");
        let ab = block(dc, a, 10.0, 20.0);
        let b = style(dc, el(dc, r2, "td", ""), "padding: 4px");
        let bb = block(dc, b, 10.0, 20.0);
        (*dc).commit(800.0, 600.0);

        assert_rect(t, [0.0, 0.0, 200.0, 45.0]);
        assert_rect(cells[0].0, [0.0, 0.0, 50.0, 45.0]);
        assert_rect(cells[0].1, [2.0, 2.0, 20.0, 10.0]);
        assert_rect(cells[1].1, [52.0, 15.0, 20.0, 15.0]);
        assert_rect(cells[2].1, [102.0, 36.0, 20.0, 7.0]);
        assert_rect(cells[3].1, [152.0, 2.0, 20.0, 41.0]);
        assert_rect(a, [0.0, 45.0, 50.0, 58.0]);
        assert_rect(ab, [4.0, 64.0, 10.0, 20.0]);
        assert_rect(b, [50.0, 45.0, 50.0, 58.0]);
        assert_rect(bb, [54.0, 64.0, 10.0, 20.0]);
    }
}

/// A row's `height` is a minimum; a row of empty cells is 0px tall.
#[test]
fn row_heights() {
    unsafe {
        let mut doc = doc_with("");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let t = el(dc, root, "table", "");
        style(dc, t, "width: 200px");
        let tb = el(dc, t, "tbody", "");
        let r0 = style(dc, el(dc, tb, "tr", ""), "height: 30px");
        let a = el(dc, r0, "td", "");
        block(dc, a, 20.0, 10.0);
        let r1 = el(dc, tb, "tr", "");
        let e = el(dc, r1, "td", "");
        let r2 = el(dc, tb, "tr", "");
        let f = el(dc, r2, "td", "");
        block(dc, f, 20.0, 10.0);
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 200.0, 40.0]);
        assert_rect(r0, [0.0, 0.0, 200.0, 30.0]);
        assert_rect(a, [0.0, 0.0, 200.0, 30.0]);
        assert_rect(r1, [0.0, 30.0, 200.0, 0.0]);
        assert_rect(e, [0.0, 30.0, 200.0, 0.0]);
        assert_rect(r2, [0.0, 30.0, 200.0, 10.0]);
        assert_rect(f, [0.0, 30.0, 200.0, 10.0]);
    }
}

/// Captions: as wide as the table less their margins, above or below the grid; a caption's
/// min-content width is the table's minimum (and its max when wider than the columns'), which
/// the columns share in proportion to their max.
#[test]
fn captions() {
    unsafe {
        let mut doc = doc_with(".bottom { caption-side: bottom; padding: 3px 7px; margin: 5px 11px 2px 4px; text-align: center; }");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let w = style(dc, el(dc, root, "div", ""), "width: 300px");
        let t = style(dc, el(dc, w, "table", ""), "width: 200px");
        let cap = el(dc, t, "caption", "bottom");
        block(dc, cap, 20.0, 20.0);
        let a = el(dc, el(dc, el(dc, t, "tbody", ""), "tr", ""), "td", "");
        block(dc, a, 10.0, 20.0);

        let w2 = style(dc, el(dc, root, "div", ""), "width: 400px");
        let t2 = el(dc, w2, "table", "");
        let cap2 = style(dc, el(dc, t2, "caption", ""), "margin-bottom: 4px");
        block(dc, cap2, 200.0, 20.0);
        let b = el(dc, el(dc, el(dc, t2, "tbody", ""), "tr", ""), "td", "");
        block(dc, b, 10.0, 20.0);

        let w3 = style(dc, el(dc, root, "div", ""), "width: 500px");
        let t3 = el(dc, w3, "table", "");
        let cap3 = el(dc, t3, "caption", "");
        wrap(dc, cap3, 3);
        let c = el(dc, el(dc, el(dc, t3, "tbody", ""), "tr", ""), "td", "");
        block(dc, c, 10.0, 20.0);

        let w4 = style(dc, el(dc, root, "div", ""), "width: 400px");
        let t4 = el(dc, w4, "table", "");
        block(dc, el(dc, t4, "caption", ""), 200.0, 20.0);
        let r4 = el(dc, el(dc, t4, "tbody", ""), "tr", "");
        let d = style(dc, el(dc, r4, "td", ""), "width: 50px");
        block(dc, d, 10.0, 20.0);
        let e = style(dc, el(dc, r4, "td", ""), "width: 30px");
        block(dc, e, 10.0, 20.0);
        (*dc).commit(800.0, 800.0);

        assert_rect(t, [0.0, 0.0, 200.0, 53.0]);
        assert_rect(cap, [4.0, 25.0, 185.0, 26.0]);
        assert_rect(a, [0.0, 0.0, 200.0, 20.0]);
        let y2 = rect(t2)[1];
        assert_rect(t2, [0.0, y2, 200.0, 44.0]);
        assert_rect(cap2, [0.0, y2, 200.0, 20.0]);
        assert_rect(b, [0.0, y2 + 24.0, 200.0, 20.0]);
        let y3 = rect(t3)[1];
        assert_rect(t3, [0.0, y3, 30.0, 80.0]);
        assert_rect(cap3, [0.0, y3, 30.0, 60.0]);
        assert_rect(c, [0.0, y3 + 60.0, 30.0, 20.0]);
        let y4 = rect(t4)[1];
        assert_rect(t4, [0.0, y4, 200.0, 40.0]);
        assert_rect(d, [0.0, y4 + 20.0, 125.0, 20.0]);
        assert_rect(e, [125.0, y4 + 20.0, 75.0, 20.0]);
    }
}

/// The first `<thead>` is laid out on top and the first `<tfoot>` at the bottom, wherever they
/// are written; a row with fewer cells leaves the rest of its row empty.
#[test]
fn row_groups_and_missing_cells() {
    unsafe {
        let mut doc = doc_with("");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let t = style(dc, el(dc, root, "table", ""), "width: 100px");
        let f = el(dc, t, "tfoot", "");
        block(dc, el(dc, el(dc, f, "tr", ""), "td", ""), 10.0, 20.0);
        let bd = el(dc, t, "tbody", "");
        let r0 = el(dc, bd, "tr", "");
        let a = el(dc, r0, "td", "");
        block(dc, a, 10.0, 20.0);
        let b = el(dc, r0, "td", "");
        block(dc, b, 10.0, 20.0);
        let r1 = el(dc, bd, "tr", "");
        let c = el(dc, r1, "td", "");
        block(dc, c, 10.0, 20.0);
        let h = el(dc, t, "thead", "");
        block(dc, el(dc, el(dc, h, "tr", ""), "td", ""), 10.0, 20.0);
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 100.0, 80.0]);
        assert_rect(h, [0.0, 0.0, 100.0, 20.0]);
        assert_rect(bd, [0.0, 20.0, 100.0, 40.0]);
        assert_rect(f, [0.0, 60.0, 100.0, 20.0]);
        assert_rect(a, [0.0, 20.0, 50.0, 20.0]);
        assert_rect(b, [50.0, 20.0, 50.0, 20.0]);
        assert_rect(r1, [0.0, 40.0, 100.0, 20.0]);
        assert_rect(c, [0.0, 40.0, 50.0, 20.0]);
    }
}

/// Collapsed horizontal borders: a row's `border-bottom` and the next row's `border-top`
/// collapse into one line (the wider wins); half of it is in each cell's layout border, and the
/// table's own border is half of its outer lines.
#[test]
fn collapsed_row_borders_are_half_in_each_cell() {
    unsafe {
        let cases: [(&str, [f32; 4], [f32; 4], f32, f32); 5] = [
            // r0 border, r1 border, cell 0 height: r0, r1, the r1 box's y, table height
            ("#r0 { border-bottom: 1px solid red; } #c0 { height: 40px; }", [0.0, 0.0, 100.0, 40.0], [0.0, 40.0, 100.0, 36.5], 48.5, 76.5),
            ("#r0 { border-bottom: 1px solid red; } #r1 { border-bottom: 1px solid blue; }", [0.0, 0.0, 100.0, 36.5], [0.0, 36.5, 100.0, 37.0], 45.0, 74.0),
            ("#r0 { border-bottom: 3px solid red; } #r1 { border-bottom: 3px solid blue; } #c0 { height: 40px; }", [0.0, 0.0, 100.0, 40.0], [0.0, 40.0, 100.0, 39.0], 49.5, 80.5),
            ("#r0 { border-top: 1px solid red; } #r1 { border-bottom: 1px solid blue; }", [0.0, 0.5, 100.0, 36.5], [0.0, 37.0, 100.0, 36.5], 45.0, 74.0),
            ("#c0 { height: 30px; } #r0 { border-bottom: 1px solid red; } #c1 { border-top: 2px solid green; }", [0.0, 0.0, 100.0, 37.0], [0.0, 37.0, 100.0, 37.0], 46.0, 74.0),
        ];
        for (css, r0_rect, r1_rect, b1_y, table_h) in cases {
            let mut doc = doc_with(&format!("table {{ width: 100px; }} td {{ padding: 8px; }} {css}"));
            let dc: D = &mut *doc;
            let root = (*dc).root;
            let t = el(dc, root, "table", "");
            let tb = el(dc, t, "tbody", "");
            let r0 = el(dc, tb, "tr", "");
            (*dc).set_attr(r0, "id", Some("r0"));
            let c0 = el(dc, r0, "td", "");
            (*dc).set_attr(c0, "id", Some("c0"));
            block(dc, c0, 40.0, 20.0);
            let r1 = el(dc, tb, "tr", "");
            (*dc).set_attr(r1, "id", Some("r1"));
            let c1 = el(dc, r1, "td", "");
            (*dc).set_attr(c1, "id", Some("c1"));
            let b1 = block(dc, c1, 40.0, 20.0);
            (*dc).commit(800.0, 600.0);
            assert_rect(r0, r0_rect);
            assert_rect(r1, r1_rect);
            assert_rect(b1, [8.0, b1_y, 40.0, 20.0]);
            assert_rect(t, [0.0, 0.0, 100.0, table_h]);
        }
    }
}

/// The table follows the document after the first commit: a column that gets wider, a row
/// that arrives and one that leaves, a cell that hides.
#[test]
fn a_table_relays_out_after_changes() {
    unsafe {
        let mut doc = doc_with("td { padding: 0 5px; }");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let t = el(dc, root, "table", "");
        let tb = el(dc, t, "tbody", "");
        let r0 = el(dc, tb, "tr", "");
        let a = el(dc, r0, "td", "");
        let ab = block(dc, a, 20.0, 20.0);
        let b = el(dc, r0, "td", "");
        block(dc, b, 30.0, 20.0);
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 70.0, 20.0]);
        assert_rect(b, [30.0, 0.0, 40.0, 20.0]);

        // Only what is inside a cell changes: the column, the table and the next cell follow.
        // (its style attribute: no stylesheet changes, which would restyle every node)
        (*dc).set_attr(ab, "style", Some("width: 40px"));
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 90.0, 20.0]);
        assert_rect(b, [50.0, 0.0, 40.0, 20.0]);

        (*dc).set_attr(ab, "style", None);
        style(dc, ab, "display: block; width: 50px; height: 20px");
        let r1 = el(dc, tb, "tr", "");
        let c = el(dc, r1, "td", "");
        block(dc, c, 10.0, 30.0);
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 100.0, 50.0]);
        assert_rect(b, [60.0, 0.0, 40.0, 20.0]);
        assert_rect(c, [0.0, 20.0, 60.0, 30.0]);

        (*dc).remove_node(tb, r0);
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 20.0, 30.0]);
        assert_rect(c, [0.0, 0.0, 20.0, 30.0]);

        style(dc, c, "display: none");
        (*dc).commit(800.0, 600.0);
        assert_rect(t, [0.0, 0.0, 0.0, 0.0]);
    }
}

/// `n`'s snapped frame (what the host draws) in the page.
unsafe fn snapped(n: *mut Node) -> [f32; 4] {
    let f: Frame = (*n).applied.snapped_frame.expect("applied");
    let (mut x, mut y) = (f.x, f.y);
    let mut p = (*n).parent;
    while !p.is_null() && !(*p).is_root {
        let pf = (*p).applied.snapped_frame.unwrap();
        x += pf.x;
        y += pf.y;
        p = (*p).parent;
    }
    [x, y, f.w, f.h]
}

/// The rows of the page the parts of `table` paint border on, in the order of their tops:
/// `(top, bottom, color)`, adjacent runs of one color merged.
unsafe fn painted_rows(table: *mut Node) -> Vec<(f32, f32, u32)> {
    let mut runs = Vec::new();
    let mut stack = vec![table];
    while let Some(n) = stack.pop() {
        stack.extend((*n).children.iter().copied());
        let Some(v) = (*n).applied.visual else { continue };
        let [_, y, _, h] = snapped(n);
        let [top, _, bottom, _] = v.border_widths;
        if top > 0.0 {
            runs.push((y, y + top, v.border_argb));
        }
        if bottom > 0.0 {
            runs.push((y + h - bottom, y + h, v.border_argb));
        }
    }
    runs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut merged: Vec<(f32, f32, u32)> = Vec::new();
    for r in runs {
        match merged.last_mut() {
            Some(last) if last.2 == r.2 && r.0 <= last.1 => last.1 = last.1.max(r.1),
            _ => merged.push(r),
        }
    }
    merged
}

/// Chromium (with zoom-for-DSF) paints a collapsed line of width `w` on the boundary `b` at
/// device-pixel-rounded `round((b - w / 2) * dpr) / dpr`; the cells on its two sides paint it
/// between them, and the row whose border it is paints none of its own.
#[test]
fn collapsed_lines_are_painted_on_device_pixels() {
    unsafe {
        // (row 0's border and cell 0's height, the table's top margin, expected (top, bottom) at 1x / 2x / 3x)
        let cases: [(&str, [(f32, f32); 3]); 5] = [
            (
                "#r0 { border-bottom: 1px solid red; } #c0 { height: 40px; }",
                [(40.0, 41.0), (39.5, 40.5), (119.0 / 3.0, 122.0 / 3.0)],
            ),
            (
                "#r0 { border-bottom: 1px solid red; }",
                [(36.0, 37.0), (36.0, 37.0), (36.0, 37.0)],
            ),
            (
                "#r0 { border-bottom: 3px solid red; } #c0 { height: 40px; }",
                [(39.0, 42.0), (38.5, 41.5), (116.0 / 3.0, 125.0 / 3.0)],
            ),
            (
                "#r0 { border-bottom: 2px solid red; }",
                [(36.0, 38.0), (36.0, 38.0), (36.0, 38.0)],
            ),
            (
                "table { margin-top: 0.25px; } #r0 { border-bottom: 1px solid red; }",
                [(36.0, 37.0), (36.5, 37.5), (109.0 / 3.0, 112.0 / 3.0)],
            ),
        ];
        for (di, dpr) in [1.0f32, 2.0, 3.0].into_iter().enumerate() {
            for (css, expected) in cases {
                let (top, bottom) = expected[di];
                let mut doc = doc_with(&format!("table {{ width: 100px; }} td {{ padding: 8px; }} {css}"));
                let dc: D = &mut *doc;
                (*dc).dpr = dpr;
                let root = (*dc).root;
                let t = el(dc, root, "table", "");
                let tb = el(dc, t, "tbody", "");
                let r0 = el(dc, tb, "tr", "");
                (*dc).set_attr(r0, "id", Some("r0"));
                let c0 = el(dc, r0, "td", "");
                (*dc).set_attr(c0, "id", Some("c0"));
                block(dc, c0, 40.0, 20.0);
                let r1 = el(dc, tb, "tr", "");
                block(dc, el(dc, r1, "td", ""), 40.0, 20.0);
                (*dc).commit(800.0, 600.0);
                let got = painted_rows(t);
                assert_eq!(got.len(), 1, "{css} at {dpr}x: {got:?}");
                assert!(
                    (got[0].0 - top).abs() < 1e-4 && (got[0].1 - bottom).abs() < 1e-4 && got[0].2 == 0xFFFF0000,
                    "{css} at {dpr}x: got {:?}, expected ({top}, {bottom}, 0xFFFF0000)",
                    got[0]
                );
                assert_eq!((*r0).applied.visual.unwrap().border_widths, [0.0; 4], "the row paints no border of its own");
            }
        }
    }
}

/// What the core does not lay out or paint as Chromium does fails closed
/// (`computedStyle(table, '-bake-unsupported')`), one reason per case; a table it does gets none.
#[test]
fn what_is_not_laid_out_fails_closed() {
    unsafe {
        // (the stylesheet, the markup's twist, the reason's start)
        let cases: [(&str, &str, Option<&str>); 15] = [
            ("", "", None),
            ("tr { border-bottom: 1px solid #ddd; } tr:last-child { border-width: 0; }", "", None),
            ("table { border-collapse: separate; }", "", Some("uses `border-collapse: separate`")),
            ("", "bare-row", Some("aligns a cell by its baseline")),
            ("td { vertical-align: baseline; }", "", Some("aligns a cell by its baseline")),
            ("", "rowspan", Some("spans rows")),
            ("table { border-top: 1px solid red; }", "", Some("draws a collapsed border on the table's outer edge")),
            ("tr { border-bottom: 1px dashed red; } tr:last-child { border-width: 0; }", "", Some("draws a collapsed border that is not solid")),
            ("#a { border-bottom: 1px solid red; } #a { border-right: 1px solid blue; } tr:last-child { border-width: 0; }", "", Some("meets collapsed borders of different colors")),
            ("td { width: 50%; }", "", Some("sizes a cell by a percentage")),
            ("table { height: 100px; }", "", Some("has a `height`")),
            ("", "div-in-row", Some("has a row with a child that is no")),
            ("", "wide-span", Some("has a cell with `colSpan` wider")),
            // Chromium: a <th> beside a <td> is a rowheader, a row of <th>s columnheaders.
            ("", "row-header", Some("has a header cell (`<th>`) in a row with data cells")),
            ("", "header-row", None),
        ];
        for (css, twist, want) in cases {
            let mut doc = doc_with(&format!("table {{ width: 200px; }} {css}"));
            let dc: D = &mut *doc;
            let root = (*dc).root;
            let t = el(dc, root, "table", "");
            let group = if twist == "bare-row" { t } else { el(dc, t, "tbody", "") };
            for r in 0..2 {
                let row = el(dc, group, "tr", "");
                let first = if twist == "row-header" || (twist == "header-row" && r == 0) { "th" } else { "td" };
                let a = el(dc, row, first, "");
                if r == 0 {
                    (*dc).set_attr(a, "id", Some("a"));
                    if twist == "rowspan" {
                        (*dc).set_attr(a, "rowSpan", Some("2"));
                    }
                }
                block(dc, a, 10.0, 20.0);
                if twist == "wide-span" && r == 1 {
                    (*dc).set_attr(a, "colSpan", Some("2"));
                    style(dc, a, "padding: 0");
                    block(dc, a, 150.0, 20.0);
                } else {
                    let second = if twist == "header-row" && r == 0 { "th" } else { "td" };
                    block(dc, el(dc, row, second, ""), 10.0, 20.0);
                }
                if twist == "div-in-row" {
                    block(dc, row, 10.0, 10.0);
                }
            }
            (*dc).commit(800.0, 600.0);
            let got = (*dc).unsupported_reason(t);
            match want {
                None => assert_eq!(got, None, "{css} {twist}"),
                Some(w) => assert!(got.as_deref().is_some_and(|g| g.starts_with(w)), "{css} {twist}: {got:?}"),
            }
        }
    }
}

/// `colSpan` read from the cell's attribute (any case), and relaid out when it changes:
/// Chromium gives `<td colspan=2>` both columns.
#[test]
fn col_span_follows_the_attribute() {
    unsafe {
        let mut doc = doc_with("");
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let t = el(dc, root, "table", "");
        let tb = el(dc, t, "tbody", "");
        let wide = el(dc, el(dc, tb, "tr", ""), "td", "");
        block(dc, wide, 10.0, 20.0);
        let r1 = el(dc, tb, "tr", "");
        let a = el(dc, r1, "td", "");
        block(dc, a, 30.0, 20.0);
        let b = el(dc, r1, "td", "");
        block(dc, b, 50.0, 20.0);
        (*dc).commit(800.0, 600.0);
        assert_rect(wide, [0.0, 0.0, 30.0, 20.0]);
        (*dc).set_attr(wide, "colSpan", Some("2"));
        (*dc).commit(800.0, 600.0);
        assert_rect(wide, [0.0, 0.0, 80.0, 20.0]);
        assert_rect(b, [30.0, 20.0, 50.0, 20.0]);
        (*dc).set_attr(wide, "colSpan", None);
        (*dc).commit(800.0, 600.0);
        assert_rect(wide, [0.0, 0.0, 30.0, 20.0]);
    }
}

/// A baked first screen (`.baked`) keeps each cell's `colSpan`, so the
/// restored table is laid out as the live one (Chromium gives `<td colspan=2>` both columns).
#[test]
fn a_baked_first_screen_keeps_col_span() {
    unsafe {
        let css = ".a { display: block; width: 30px; height: 20px; } .b { display: block; width: 50px; height: 20px; }";
        let mut live = doc_with(css);
        let dc: D = &mut *live;
        let root = (*dc).root;
        let t = el(dc, root, "table", "");
        let tb = el(dc, t, "tbody", "");
        let wide = el(dc, el(dc, tb, "tr", ""), "td", "");
        (*dc).set_attr(wide, "colSpan", Some("2"));
        el(dc, wide, "div", "a");
        let r1 = el(dc, tb, "tr", "");
        el(dc, el(dc, r1, "td", ""), "div", "a");
        el(dc, el(dc, r1, "td", ""), "div", "b");
        (*dc).commit(800.0, 600.0);
        assert_rect(wide, [0.0, 0.0, 80.0, 20.0]);

        let bytes = bake_core::baked::encode_baked_from_doc(&*live, "", 0, 0x1234, 800.0, 600.0);
        let mut restored = doc_with(css);
        let dr: D = &mut *restored;
        bake_core::baked::load_baked(&mut *dr, &bytes, Some(0x1234)).expect("the frame loads");
        (*dr).commit(800.0, 600.0);
        let child = |n: *mut Node, i: usize| (&(*n).children)[i];
        let body = child(child((*dr).root, 0), 0);
        assert_rect(child(child(body, 0), 0), [0.0, 0.0, 80.0, 20.0]);
        assert_rect(child(child(body, 1), 1), [30.0, 20.0, 50.0, 20.0]);
    }
}

/// Flex-row tables (such as shadcn/ui Calendar on react-day-picker v10: `<table class="w-full
/// border-collapse">` with `<tr class="flex">` weekday/week rows, `<th class="flex-1">`, and
/// `<td class="relative aspect-square h-full w-full p-0">`) lay out each flex row via flexbox
/// while keeping `<thead>`/`<tbody>` as non-margin-collapsing row groups, matching Chromium.
#[test]
fn flex_rows_table_matches_chromium_calendar_grid() {
    unsafe {
        let mut doc = doc_with(
            ".wrap { width: fit-content; }
             table { width: 100%; border-collapse: collapse; }
             .weekdays { display: flex; }
             .weekday { flex: 1 1 0%; height: 20px; }
             .week { display: flex; width: 100%; margin-top: 8px; }
             .day { position: relative; aspect-ratio: 1 / 1; width: 100%; height: 100%; padding: 0; }
             .btn { display: block; width: 28px; height: 28px; }",
        );
        let dc: D = &mut *doc;
        let root = (*dc).root;
        let wrap = el(dc, root, "div", "wrap");
        let t = el(dc, wrap, "table", "");
        let thead = el(dc, t, "thead", "");
        let wrow = el(dc, thead, "tr", "weekdays");
        let mut ths = Vec::new();
        for _ in 0..7 {
            ths.push(el(dc, wrow, "th", "weekday"));
        }
        let tbody = el(dc, t, "tbody", "");
        let r0 = el(dc, tbody, "tr", "week");
        let mut tds = Vec::new();
        for _ in 0..7 {
            let td = el(dc, r0, "td", "day");
            el(dc, td, "div", "btn");
            tds.push(td);
        }
        let r1 = el(dc, tbody, "tr", "week");
        for _ in 0..7 {
            let td = el(dc, r1, "td", "day");
            el(dc, td, "div", "btn");
        }
        (*dc).commit(390.0, 844.0);
        assert_eq!((*dc).unsupported_reason(t), None);
        assert_rect(t, [0.0, 0.0, 196.0, 92.0]);
        assert_rect(thead, [0.0, 0.0, 196.0, 20.0]);
        assert_rect(ths[0], [0.0, 0.0, 28.0, 20.0]);
        assert_rect(ths[6], [168.0, 0.0, 28.0, 20.0]);
        // `<tbody>` is a table-row-group BFC: first `tr`'s `margin-top: 8px` stays inside `tbody`.
        assert_rect(tbody, [0.0, 20.0, 196.0, 72.0]);
        assert_rect(r0, [0.0, 28.0, 196.0, 28.0]);
        assert_rect(tds[0], [0.0, 28.0, 28.0, 28.0]);
        assert_rect(r1, [0.0, 64.0, 196.0, 28.0]);
    }
}
