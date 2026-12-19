//! Inline boxes that hold only text, against Chromium 159.
//!
//! The expected rects are Chromium's (`tests/e2e/parity5`, `chromium.json` of react-view-defaults,
//! react-shadcn and rn-parity-suite, font Bake Parity Sans). The measure callback returns the
//! advances Chromium laid those strings out with and the font's content area (rounded ascent +
//! rounded descent, as Blink and the hosts compute it), so the rects come out of the engine's
//! layout alone.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::Tag;

/// Bake Parity Sans: (text, font size, weight) → advance in Chromium. A string's advance is the
/// sum of its pieces when it is not listed.
const ADVANCES: &[(&str, f32, u16, f32)] = &[
    // Raw CoreText advances, before Blink rounds the runs in parity5's baseline row.
    ("Total", 12.0, 600, 27.650_39),
    ("$128", 32.0, 400, 71.0625),
    ("per month", 14.0, 400, 68.769_53),
    ("1", 15.0, 400, 8.328125),
    ("Label text that runs past its box", 20.0, 400, 288.46875),
    ("Enabled", 14.0, 400, 53.75),
    ("Weekly summary", 14.0, 500, 111.890625),
    ("accent", 14.0, 700, 42.984375),
    // "Outer bold " is 73.1875 in Chromium (the start of the nested <Text>).
    ("Outer bold ", 14.0, 700, 73.1875),
    ("Outer bold", 14.0, 700, 69.25),
    (" ", 14.0, 700, 3.9375),
    ("tail", 14.0, 700, 26.0),
    ("Nothing picked", 14.0, 400, 99.015625),
    ("x", 16.0, 400, 7.96875),
    ("x", 14.0, 400, 6.984375),
    // Wraps to two lines in a 40px box.
    ("xx xx xx", 16.0, 400, 79.8),
];

/// Content area (rounded ascent + rounded descent) of Bake Parity Sans in Chromium: the height of
/// an inline box's rect and of a line with `line-height: normal`.
fn content_area(font_size: f32) -> f32 {
    match font_size as u32 {
        14 => 20.0,
        15 => 21.0,
        16 => 24.0,
        20 => 29.0,
        _ => (font_size * 1.45).round(),
    }
}

fn advance(text: &str, font_size: f32, weight: u16) -> f32 {
    ADVANCES
        .iter()
        .find(|(t, fs, w, _)| *t == text && *fs == font_size && *w == weight)
        .map(|a| a.3)
        .unwrap_or_else(|| text.chars().count() as f32 * font_size * 0.6)
}

unsafe extern "C" fn measure(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    _max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let w = advance(text, font_size, weight);
    let lines = if max_w.is_finite() && max_w > 0.0 && w > max_w { (w / max_w).ceil() } else { 1.0 };
    *out_w = if lines > 1.0 { max_w } else { w };
    *out_h = lines * content_area(font_size);
}

static NEXT_VIEW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(16);

/// A distinct non-null view per node, so the engine applies frames and text to it.
unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, std::sync::atomic::Ordering::Relaxed) as *mut c_void
}

unsafe fn doc_with(css: &str) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks { measure_text: Some(measure), create_view: Some(create_view), ..HostCallbacks::default() },
        std::ptr::null_mut(),
    );
    doc.load_stylesheet(css);
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

/// A React text node (a `<span>` holding the string, as the reconciler creates it).
unsafe fn text(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str, s: &str) -> *mut Node {
    let n = el(doc, parent, tag, class);
    doc.set_text(n, s);
    n
}

/// `n`'s border box in the coordinates of `ancestor`'s border box.
unsafe fn rect_in(n: *mut Node, ancestor: *mut Node) -> [f32; 4] {
    let f: Frame = (*n).applied.frame.unwrap();
    let (mut x, mut y) = (f.x, f.y);
    let mut p = (*n).parent;
    while p != ancestor {
        let pf = (*p).applied.frame.unwrap();
        x += pf.x;
        y += pf.y;
        p = (*p).parent;
    }
    [x, y, f.w, f.h]
}

#[track_caller]
fn assert_rect(got: [f32; 4], chromium: [f32; 4]) {
    for i in 0..4 {
        assert!((got[i] - chromium[i]).abs() <= 1.0 / 64.0, "rect {got:?}, Chromium {chromium:?}");
    }
}

/// Norrow Orders: the two heading lines precede a 44px button. Rounding their
/// combined height to 42 moves the centered label from pixel 53 to 54.
#[test]
fn fractional_line_heights_place_the_next_button_like_chromium() {
    for dpr in [1.0, 2.0, 3.0] {
        unsafe {
            let mut doc = doc_with(
                "p { margin: 0 } .order { display: flex; flex-direction: column; line-height: 1.4 }
                 .title { font-size: 17px }
                 .detail { font-size: 13px }
                 .action { display: flex; align-items: center; height: 44px; font-size: 15px }
                 .fixed { font-size: 13px; line-height: 18.2px }
                 .total { font-size: 100px; line-height: 1.15 }",
            );
            doc.dpr = dpr;
            let root = doc.root;
            let order = el(&mut doc, root, Tag::Div, "order");
            text(&mut doc, order, Tag::P, "title", "Order #4821");
            text(&mut doc, order, Tag::P, "detail", "3 items");
            let button = el(&mut doc, order, Tag::Div, "action");
            let label = text(&mut doc, button, Tag::Span, "", "Track live");
            let fixed = text(&mut doc, order, Tag::P, "fixed", "Past orders");
            let total = text(&mut doc, order, Tag::P, "total", "$214");
            doc.commit(390.0, 844.0);
            let units = f64::from(dpr) * 64.0;
            let title_h = ((f64::from(17.0f32 * 1.4f32) * units).trunc() / units) as f32;
            let detail_h = ((f64::from(13.0f32 * 1.4f32) * units).trunc() / units) as f32;
            let expected_fixed = ((18.2f64 * units).round() / units) as f32;
            assert!((rect_in(label, order)[1] - (title_h + detail_h + 11.5)).abs() <= 1e-4);
            assert!((rect_in(fixed, order)[3] - expected_fixed).abs() <= 1e-4);
            assert_eq!(rect_in(total, order)[3], 115.0);
        }
    }
}

const VIEW_DEFAULTS_CSS: &str = r#"
    html, body { margin: 0; }
    body { font-family: system-ui; font-size: 15px; line-height: 20px; }
    .page { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    .row { display: flex; flex-direction: row; gap: 4px; }
    .cell { width: 30px; height: 30px; }
    .label { font-size: 20px; line-height: 24px; white-space: nowrap; }
    .narrow { width: 120px; overflow: hidden; }
"#;

/// tests/view-defaults: `<div class="cell"><span>1</span></div>`. Chromium: the span is as wide
/// as "1", not the 30px cell.
#[test]
fn inline_span_in_a_block_is_as_wide_as_its_text() {
    unsafe {
        let mut doc = doc_with(VIEW_DEFAULTS_CSS);
        let root = doc.root;
        let page = el(&mut doc, root, Tag::Main, "page");
        let row = el(&mut doc, page, Tag::Div, "row");
        let cell = el(&mut doc, row, Tag::Div, "cell");
        let one = text(&mut doc, cell, Tag::Span, "", "1");
        doc.commit(1280.0, 800.0);
        // Chromium [16, 281, 8.328125, 21] in the page: x and width (the cell is at 16, 282).
        let r = rect_in(one, cell);
        assert_rect([r[0], 0.0, r[2], 0.0], [0.0, 0.0, 8.328125, 0.0]);
        assert_rect(rect_in(cell, page), [16.0, 16.0, 30.0, 30.0]);
    }
}

/// tests/view-defaults: `<div class="narrow"><span class="label">…</span></div>`, nowrap in a
/// 120px box. Chromium: the span keeps its text's width (288.47) and overflows the box.
#[test]
fn nowrap_inline_span_overflows_its_box() {
    unsafe {
        let mut doc = doc_with(VIEW_DEFAULTS_CSS);
        let root = doc.root;
        let page = el(&mut doc, root, Tag::Main, "page");
        let narrow = el(&mut doc, page, Tag::Div, "narrow");
        let label = text(&mut doc, narrow, Tag::Span, "label", "Label text that runs past its box");
        doc.commit(1280.0, 800.0);
        let r = rect_in(label, narrow);
        assert_rect([r[0], 0.0, r[2], 0.0], [0.0, 0.0, 288.46875, 0.0]);
        // The box is one line of the label's line-height tall.
        assert_rect(rect_in(narrow, page), [16.0, 16.0, 120.0, 24.0]);
    }
}

/// examples/react-shadcn, the Notifications card: `<div><p>Weekly summary</p><span>Enabled</span></div>`
/// in a flex row. Chromium: the div is as wide as the paragraph (112.16), the span as "Enabled".
#[test]
fn inline_span_after_a_paragraph_is_as_wide_as_its_text() {
    unsafe {
        let mut doc = doc_with(
            r#"
            * { margin: 0; padding: 0; box-sizing: border-box; }
            .content { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; padding: 0 16px; font-size: 14px; line-height: 20px; }
            .font-medium { font-weight: 500; }
            .button { width: 120px; height: 32px; }
            "#,
        );
        let root = doc.root;
        let content = el(&mut doc, root, Tag::Div, "content");
        let block = el(&mut doc, content, Tag::Div, "");
        let p = el(&mut doc, block, Tag::P, "font-medium");
        doc.set_text(p, "Weekly summary");
        let status = text(&mut doc, block, Tag::Span, "", "Enabled");
        el(&mut doc, content, Tag::Div, "button");
        doc.commit(342.0, 400.0);
        assert_rect(rect_in(block, content), [16.0, 0.0, 111.890625, 40.0]);
        let r = rect_in(status, block);
        assert_rect([r[0], r[1], r[2], 0.0], [0.0, 20.0, 53.75, 0.0]);
    }
}

/// tests/rn-parity-suite: `<Text>Outer bold{' '}<Text>accent</Text>{' '}tail</Text>`. Chromium:
/// one line 20 tall; "accent" starts after "Outer bold " (73.19).
#[test]
fn nested_rn_text_is_one_line() {
    unsafe {
        let mut doc = doc_with("body { margin: 0 } .outer { font-size: 14px; font-weight: 700; } .accent { color: #2563eb; }");
        let root = doc.root;
        let card = el(&mut doc, root, Tag::View, "");
        let outer = el(&mut doc, card, Tag::Text, "outer");
        text(&mut doc, outer, Tag::Span, "", "Outer bold");
        text(&mut doc, outer, Tag::Span, "", " ");
        let accent = text(&mut doc, outer, Tag::Text, "accent", "accent");
        text(&mut doc, outer, Tag::Span, "", " ");
        let tail = text(&mut doc, outer, Tag::Span, "", "tail");
        doc.commit(1280.0, 800.0);
        let o = rect_in(outer, card);
        assert_rect([o[0], o[1], o[2], o[3]], [0.0, 0.0, 1280.0, 20.0]);
        assert_rect(rect_in(accent, outer), [73.1875, 0.0, 42.984375, 20.0]);
        let t = rect_in(tail, outer);
        assert_rect([t[0], t[1], 0.0, t[3]], [73.1875 + 42.984375 + 3.9375, 0.0, 0.0, 20.0]);
    }
}

/// The line count the layout dump reports (compared with Chromium's) is the text's, not the box's.
/// examples/react-shadcn Avatar fallback: `<span class="flex size-full items-center
/// justify-center">CN</span>` in a 32px avatar, 14px / 20px. Chromium: one line in a 32px box.
#[test]
fn a_centered_short_text_in_a_tall_box_is_one_line() {
    unsafe {
        let mut doc = doc_with(
            ".avatar { display: flex; width: 32px; height: 32px; } \
             .fallback { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; font-size: 14px; line-height: 20px; }",
        );
        let root = doc.root;
        let avatar = el(&mut doc, root, Tag::Span, "avatar");
        let fallback = text(&mut doc, avatar, Tag::Span, "fallback", "CN");
        doc.commit(400.0, 400.0);
        assert_rect(rect_in(fallback, avatar), [0.0, 0.0, 32.0, 32.0]);
        let dump = doc.layout_dump_json();
        let at = dump.find("\"text\":\"CN\"").expect("CN in the dump");
        let node = &dump[at..at + dump[at..].find('}').unwrap()];
        assert!(node.contains("\"lines\":1"), "{node}");
    }
}

/// The text of a flex container is its anonymous flex item: `justify-content` and `align-items`
/// place it in the content box, as Chromium does (CSS Flexbox §4). examples/react-shadcn Avatar
/// fallback `<span class="flex size-full items-center justify-center">CN</span>` in a 32px avatar:
/// "CN" (16.8 wide, one 20px line) is centred, 7.6 from each side and 6 from the top and bottom.
/// Before, the hosts got no insets and drew it at the content box's start.
#[test]
fn the_text_of_a_flex_container_is_placed_by_its_alignment() {
    unsafe {
        let css = ".box { display: flex; width: 32px; height: 32px; padding: 2px; font-size: 14px; line-height: 20px; } \
                   .center { align-items: center; justify-content: center; } \
                   .end { align-items: flex-end; justify-content: flex-end; } \
                   .col { flex-direction: column; align-items: center; justify-content: flex-end; } \
                   .rev { flex-direction: row-reverse; } \
                   .between { justify-content: space-between; } \
                   .around { justify-content: space-around; align-items: stretch; }";
        let mut doc = doc_with(css);
        let root = doc.root;
        let cases: [(&str, [f32; 4]); 7] = [
            // [top, right, bottom, left] insets of the text in the box: padding + the item's offset.
            ("box center", [8.0, 9.6, 8.0, 9.6]),
            ("box end", [14.0, 2.0, 2.0, 17.2]),
            ("box col", [14.0, 9.6, 2.0, 9.6]),
            // `align-items: stretch` stretches the item, and its line sits at the item's top.
            ("box rev", [2.0, 2.0, 14.0, 17.2]),
            ("box between", [2.0, 17.2, 14.0, 2.0]),
            ("box around", [2.0, 9.6, 14.0, 9.6]),
            ("box", [2.0, 17.2, 14.0, 2.0]),
        ];
        let nodes: Vec<_> = cases.iter().map(|(c, _)| text(&mut doc, root, Tag::Span, c, "CN")).collect();
        doc.commit(400.0, 400.0);
        for ((class, want), n) in cases.iter().zip(nodes) {
            let m = (*n).applied.text_meta.expect("text applied");
            let got = [m.inset_top, m.inset_right, m.inset_bottom, m.inset_left];
            for i in 0..4 {
                assert!((got[i] - want[i]).abs() <= 1.0 / 64.0, ".{class}: insets {got:?}, Chromium {want:?}");
            }
        }
    }
}

/// The line count comes from the laid-out width, not the pixel-snapped rect: examples/react-shadcn
/// Select's `<p class="text-sm">Nothing picked</p>` in an `items-start` column is 99.015625 wide
/// (its text), snapped to 99. Chromium: one line.
#[test]
fn a_shrink_to_fit_text_snapped_narrower_is_one_line() {
    unsafe {
        let mut doc = doc_with(
            ".col { display: flex; flex-direction: column; align-items: flex-start; } \
             .p { margin: 0; font-size: 14px; line-height: 20px; }",
        );
        let root = doc.root;
        let col = el(&mut doc, root, Tag::Div, "col");
        let p = text(&mut doc, col, Tag::P, "p", "Nothing picked");
        doc.commit(390.0, 400.0);
        assert_rect(rect_in(p, col), [0.0, 0.0, 99.015625, 20.0]);
        let dump = doc.layout_dump_json();
        let at = dump.find("\"text\":\"Nothing picked\"").expect("in the dump");
        let node = &dump[at..at + dump[at..].find('}').unwrap()];
        assert!(node.contains("\"lines\":1"), "{node}");
    }
}

#[test]
fn a_fixed_height_button_counts_wrapped_lines_at_its_content_width() {
    unsafe {
        let mut doc = doc_with(
            "button { box-sizing: border-box; height: 72px; padding: 4px 10px; font-size: 15px; } \
             .narrow { width: 130px; } .wide { width: 160px; }",
        );
        let root = doc.root;
        let button = text(&mut doc, root, Tag::Button, "narrow", "Two line label");
        for (class, lines) in [("narrow", 2), ("wide", 1), ("narrow", 2)] {
            doc.set_class_list(button, class);
            doc.commit(390.0, 400.0);
            let dump = doc.layout_dump_json();
            let node = dump.split_once("\"text\":\"Two line label\"").unwrap().1.split('}').next().unwrap();
            assert!(node.contains(&format!("\"lines\":{lines}")), "{class}: {node}");
        }
    }
}

/// The layout dump has the elements the web dump has (tests/e2e/parity5/web.ts): a `<Text>` is an
/// element (a span on the web) at its own path, a string child (a text run, `data-bake-text`) is a
/// DOM text node with no path, and an element with element children has no text of its own.
/// rn-parity-suite `<View><Text>Flex 1 item</Text></View>` and `<Text>Outer {<Text>accent</Text>}</Text>`.
#[test]
fn the_layout_dump_has_the_elements_the_web_has() {
    unsafe {
        let mut doc = doc_with("");
        let root = doc.root;
        let view = el(&mut doc, root, Tag::View, "");
        text(&mut doc, view, Tag::Text, "", "Flex 1 item");
        let outer = el(&mut doc, root, Tag::Text, "");
        let run = |doc: &mut Doc, parent: *mut Node, s: &str| {
            let r = doc.create_node(Tag::Text);
            doc.set_attr(r, "data-bake-text", Some("1"));
            doc.set_text(r, s);
            doc.insert_node(parent, r, std::ptr::null_mut());
        };
        run(&mut doc, outer, "Outer ");
        text(&mut doc, outer, Tag::Text, "", "accent");
        run(&mut doc, outer, " tail");
        let words = el(&mut doc, root, Tag::View, "");
        run(&mut doc, words, "just a string");
        doc.commit(390.0, 400.0);

        let dump = doc.layout_dump_json();
        let node = |path: &str| -> String {
            let key = format!("\"path\":\"{path}\",");
            let at = dump.find(&key).unwrap_or_else(|| panic!("no {path} in {dump}"));
            dump[at..at + dump[at..].find('}').unwrap()].to_owned()
        };
        assert!(node("0").contains("\"text\":\"\""), "{}", node("0"));
        assert!(node("0/0").contains("\"tag\":\"bake-text\"") && node("0/0").contains("\"text\":\"Flex 1 item\""));
        assert!(node("1").contains("\"text\":\"\""), "{}", node("1"));
        assert!(node("1/0").contains("\"text\":\"accent\""), "{}", node("1/0"));
        assert!(!dump.contains("\"path\":\"1/1\""), "a text run has no path: {dump}");
        assert!(node("2").contains("\"text\":\"just a string\""), "{}", node("2"));
        assert!(!dump.contains("\"path\":\"2/0\""), "{dump}");
    }
}

/// An HTML element whose only children are `data-bake-text` string runs (the shape React builds
/// when spreading props, e.g. shadcn `<div {...props}>Notifications</div>` in CardTitle /
/// CardDescription) folds those runs into its own text in `layout_dump_json`. Its role must be
/// `"text"` (matching `<div>` with direct `set_text`) and its `"lines"` count must be reported,
/// so parity5 compares its glyph pixels with textAA rather than demanding bit-exact box pixels.
#[test]
fn html_element_with_only_text_run_children_dumps_as_text_role() {
    unsafe {
        let mut doc = doc_with(".title { font-size: 16px; line-height: 22px; }");
        let root = doc.root;
        let div = el(&mut doc, root, Tag::Div, "title");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Notifications");
        doc.insert_node(div, run, std::ptr::null_mut());
        doc.commit(390.0, 400.0);

        let dump = doc.layout_dump_json();
        let at = dump.find("\"path\":\"0\",").expect("div at path 0");
        let node = &dump[at..at + dump[at..].find('}').unwrap()];
        assert!(node.contains("\"tag\":\"div\""), "{node}");
        assert!(node.contains("\"role\":\"text\""), "expected role=text, got {node}");
        assert!(node.contains("\"text\":\"Notifications\""), "{node}");
        assert!(node.contains("\"lines\":1"), "expected lines=1, got {node}");
    }
}

/// tests/rn-parity-suite as React builds it on native: the RN styles are the elements' own `style`
/// (not classes), the strings are text runs (`data-bake-text`), and primitives.css gives a Text
/// its defaults. Chromium: the runs and the nested `<Text>` inherit `font-weight: 700`, so
/// "accent" starts at 73.1875 and is painted bold.
#[test]
fn nested_rn_text_inherits_the_outer_inline_style() {
    unsafe {
        let mut doc = doc_with(
            ":where(bake-text:not(bake-text bake-text), .bake-text) { display: block; font-size: 0.875rem; white-space: pre-wrap; }",
        );
        let root = doc.root;
        let card = el(&mut doc, root, Tag::View, "");
        let outer = el(&mut doc, card, Tag::Text, "");
        doc.set_style(outer, bake_core::style_keys::StyleKey::FontSize, 14.0, bake_core::style_keys::UNIT_POINT);
        doc.set_style(outer, bake_core::style_keys::StyleKey::FontWeight, 700.0, bake_core::style_keys::UNIT_POINT);
        let run = |doc: &mut Doc, s: &str| {
            let r = doc.create_node(Tag::Text);
            doc.set_attr(r, "data-bake-text", Some("1"));
            doc.set_text(r, s);
            doc.insert_node(outer, r, std::ptr::null_mut());
            r
        };
        let lead = run(&mut doc, "Outer bold ");
        let accent = text(&mut doc, outer, Tag::Text, "", "accent");
        doc.set_style(accent, bake_core::style_keys::StyleKey::Color, f64::from(0x2563ebffu32), bake_core::style_keys::UNIT_POINT);
        run(&mut doc, " tail");
        doc.commit(1280.0, 800.0);
        assert_eq!((*lead).computed.inherited.font_weight, 700);
        assert_eq!((*accent).computed.inherited.font_weight, 700);
        assert_rect(rect_in(accent, outer), [73.1875, 0.0, 42.984375, 20.0]);
    }
}


/// tests/e2e/parity5 app-a11y: `<input class="a11y-field">` under the app's
/// `input { border: 1px solid; padding: 4px 8px; font-size: .875em; line-height: normal }` is 30
/// tall in Chromium: its content box is one line of its font (20 at 14px), not 1.25em (18).
#[test]
fn a_text_input_is_one_line_of_its_font_tall() {
    unsafe {
        let mut doc = doc_with(
            "input { border: 1px solid #7f7f7f52; padding: 4px 8px; font-size: 14px; line-height: normal; width: 240px; }",
        );
        let root = doc.root;
        let input = doc.create_node(Tag::Input);
        doc.insert_node(root, input, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let f = (*input).applied.frame.unwrap();
        assert_eq!(f.h, 1.0 + 4.0 + content_area(14.0) + 4.0 + 1.0);
    }
}

/// An inline span with vertical border or padding in a block (tests/e2e/parity5 css-c1-paint
/// `bgclip-inline`, and the same span under other line-heights). Chromium 159, Bake Parity Sans
/// 16px (content area 24): the span's rect is its content area plus the padding and border, its
/// top `floor(half-leading) - padding-top - border-top` from the line's top, and the line keeps
/// its line-height (the block is as tall as the line).
#[test]
fn inline_span_border_and_padding_surround_the_content_area_not_the_line() {
    // (block style, span style, text, Chromium span rect in the block, Chromium block height)
    let cases: [(&str, &str, &str, [f32; 4], f32); 11] = [
        ("font-size: 16px; line-height: 25.6px", "border: 4px solid transparent", "x", [0.0, -4.0, 15.96875, 32.0], 25.59375),
        ("font-size: 16px; line-height: 30px", "border: 1px solid; padding: 2px 3px", "x", [0.0, 0.0, 15.96875, 30.0], 30.0),
        ("font-size: 16px; line-height: 27px", "border: 4px solid transparent", "x", [0.0, -3.0, 15.96875, 32.0], 27.0),
        ("font-size: 16px", "border: 4px solid transparent", "x", [0.0, -4.0, 15.96875, 32.0], 24.0),
        ("font-size: 16px; line-height: 25.6px; width: 40px", "border: 4px solid transparent", "xx xx xx", [0.0, -4.0, -1.0, 57.59375], 51.1875),
        ("font-size: 14px; line-height: 20px", "padding: 4px 8px", "x", [0.0, -4.0, 22.984375, 28.0], 20.0),
        ("font-size: 16px; line-height: 25.6px", "padding: 5% 0", "x", [0.0, -10.0, 7.96875, 44.0], 25.59375),
        // Half-leading larger than the padding and border: the box starts below the line's top.
        ("font-size: 16px; line-height: 40px", "border: 1px solid", "x", [0.0, 7.0, 9.96875, 26.0], 40.0),
        ("font-size: 16px; line-height: 40px", "padding: 2px 0", "x", [0.0, 6.0, 7.96875, 28.0], 40.0),
        ("font-size: 16px; line-height: 40px; width: 40px", "border: 1px solid", "xx xx xx", [0.0, 7.0, -1.0, 66.0], 80.0),
        ("font-size: 14px; line-height: 30px", "padding: 4px 8px", "x", [0.0, 1.0, 22.984375, 28.0], 30.0),
    ];
    for (block, span, s, chromium, block_h) in cases {
        unsafe {
            let mut doc = doc_with(&format!(
                "html, body {{ margin: 0; }} .block {{ width: 200px; {block} }} .block.narrow {{ width: 40px; }} .s {{ {span} }}"
            ));
            let root = doc.root;
            let host = el(&mut doc, root, Tag::Div, "");
            let b = el(&mut doc, host, Tag::Div, "block");
            let t = text(&mut doc, b, Tag::Span, "s", s);
            doc.commit(390.0, 844.0);
            let r = rect_in(t, b);
            // The wrapped span's width is the narrow block's (Chromium's is its longest line).
            let want = if chromium[2] < 0.0 { [chromium[0], chromium[1], r[2], chromium[3]] } else { chromium };
            assert!(
                (0..4).all(|i| (r[i] - want[i]).abs() <= 1.0 / 32.0),
                "{block} / {span}: span {r:?}, Chromium {want:?}"
            );
            let bh = rect_in(b, host)[3];
            assert!((bh - block_h).abs() <= 1.0 / 32.0, "{block} / {span}: block {bh}, Chromium {block_h}");
            // The hosts draw the text in its line boxes: from the line's top to the block's bottom.
            let m = (*t).applied.text_meta.expect("text meta");
            let (first, last) = (r[1] + m.inset_top, r[1] + r[3] - m.inset_bottom);
            assert!(first.abs() <= 1.0 / 32.0 && (last - bh).abs() <= 1.0 / 32.0, "{block} / {span}: lines {first}..{last}");
        }
    }
}

/// Bake Parity Sans as bake-text lays it out on Windows (DirectWrite, Blink's rounding): rounded
/// ascent and descent; no line gap, so `line-height: normal` is their sum (the content area).
fn parity_metrics(font_size: f32) -> (f32, f32) {
    match font_size as u32 {
        12 => (14.0, 3.0),
        13 => (15.0, 4.0),
        14 => (16.0, 4.0),
        15 => (17.0, 4.0),
        16 => (19.0, 5.0),
        20 => (23.0, 6.0),
        _ => panic!("no metrics for {font_size}px"),
    }
}

unsafe extern "C" fn font_metrics(
    _ctx: *mut c_void,
    font_size: f32,
    _weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal: *mut f32,
) -> u8 {
    let (a, d) = parity_metrics(font_size);
    *out_ascent = a;
    *out_descent = d;
    *out_normal = a + d;
    1
}

unsafe fn doc_with_metrics(css: &str) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure),
            create_view: Some(create_view),
            font_metrics: Some(font_metrics),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    doc.load_stylesheet(css);
    doc
}

/// With the host's font metrics, inline text is placed as Chromium 141 places it (Bake Parity
/// Sans): an inline box's rect is its content area (ascent + descent) from `floor(half-leading)`
/// below its line's top, and the line includes the block's strut, a box in the block's own font
/// and line-height that the inline boxes share a baseline with.
#[test]
fn inline_text_sits_on_the_baseline_of_its_blocks_strut() {
    // (block style, span style, text, Chromium span rect in the block, Chromium block height)
    let cases: [(&str, &str, &str, [f32; 4], f32); 4] = [
        // examples/rn-migration's badge: a 12px span in a 16px block with 6px 10px padding. The
        // strut's baseline (19) is 5 below the span's (14): the span sits 5 down a 24px line.
        ("font-size: 16px; padding: 6px 10px", "font-size: 12px", "x", [10.0, 11.0, 7.2, 17.0], 36.0),
        // tests/view-defaults `.narrow > span.label`: 20px / 24px in a 15px / 20px block. The span's
        // content area (29) rises 3 above its line; the strut reaches no further.
        ("font-size: 15px; line-height: 20px; width: 120px", "font-size: 20px; line-height: 24px; white-space: nowrap", "x", [0.0, -3.0, 12.0, 29.0], 24.0),
        // tests/view-defaults `div.cell > span`: the same font as the block, content area 21 in a 20px line.
        ("font-size: 15px; line-height: 20px; width: 30px; height: 30px", "", "x", [0.0, -1.0, 9.0, 21.0], 30.0),
        // A span in its block's font: no strut room, the line is the span's.
        ("font-size: 16px", "", "x", [0.0, 0.0, 7.96875, 24.0], 24.0),
    ];
    for (block_css, span_css, s, chromium, block_h) in cases { unsafe {
        let css = format!("body {{ margin: 0 }} .b {{ {block_css} }} .s {{ {span_css} }}");
        let mut doc = doc_with_metrics(&css);
        let root = doc.root;
        let block = el(&mut doc, root, Tag::Div, "b");
        let span = text(&mut doc, block, Tag::Span, "s", s);
        doc.commit(390.0, 844.0);
        assert_rect(rect_in(span, block), chromium);
        let bf = (*block).applied.frame.unwrap();
        assert_eq!(bf.h, block_h, "{block_css} / {span_css}");
    } }
}

/// Bake Parity Sans CoreText / Chromium device-px metrics `(ascent, descent)` at `scale` (1x, 2x, 3x).
fn parity_metrics_scaled(font_size: f32, scale: f32) -> (f32, f32, f32) {
    let (a_dev, d_dev): (f32, f32) = match (scale as u32, font_size as u32) {
        (1, 12) => (14.0, 3.0),
        (1, 15) => (17.0, 4.0),
        (1, 16) => (19.0, 5.0),
        (1, 20) => (23.0, 6.0),
        (2, 12) => (28.0, 7.0),
        (2, 15) => (35.0, 9.0),
        (2, 16) => (37.0, 9.0),
        (2, 20) => (46.0, 12.0),
        (3, 12) => (42.0, 10.0),
        (3, 15) => (52.0, 13.0),
        (3, 16) => (56.0, 14.0),
        (3, 20) => (70.0, 17.0),
        _ => panic!("no scaled metrics for {font_size}px @{scale}x"),
    };
    let css = |dev: f32| if scale == 1.0 { dev } else { dev * (1.0_f32 / scale) };
    (css(a_dev), css(d_dev), css(a_dev + d_dev))
}

unsafe extern "C" fn scaled_font_metrics(
    ctx: *mut c_void,
    font_size: f32,
    _weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal: *mut f32,
) -> u8 {
    let scale = *(ctx as *const f32);
    let (a, d, n) = parity_metrics_scaled(font_size, scale);
    *out_ascent = a;
    *out_descent = d;
    *out_normal = n;
    1
}

unsafe extern "C" fn scaled_measure(
    ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    _max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let scale = *(ctx as *const f32);
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let w = advance(text, font_size, weight);
    let lines = if max_w.is_finite() && max_w > 0.0 && w > max_w { (w / max_w).ceil() } else { 1.0 };
    *out_w = if lines > 1.0 { max_w } else { w };
    let (_, _, normal) = parity_metrics_scaled(font_size, scale);
    *out_h = lines * normal;
}

/// At high DPI (2x / 3x, e.g. iOS 3x), Chromium floors half-leading to a whole device pixel (in
/// 1/64 device-px LayoutUnits), not a whole CSS pixel. Flooring in CSS px both rounds fractional
/// half-leading wrong (e.g. 27px line at 3x: floor(11/2)/3 = 5/3 vs 1) and turns tiny float32
/// unzoom noise (`70*(1/3) - (56*(1/3) + 14*(1/3)) = -1.9e-6`) into `-1` CSS px (shifting
/// `examples/rn-migration`'s 12px badge span in a 16px block from y=97 to y=96 at 3x).
/// Expected values measured in Chromium with `--force-device-scale-factor=2|3` and Bake Parity Sans.
#[test]
fn half_leading_floors_to_device_px_at_high_dpi() {
    // (scale, block style, span style, Chromium span rel_y, Chromium span h, Chromium block h)
    let cases: [(f32, &str, &str, f32, f32, f32); 9] = [
        // examples/rn-migration badge (16px block with 6px 10px padding, 12px span):
        (1.0, "font-size: 16px; padding: 6px 10px", "font-size: 12px", 11.0, 17.0, 36.0),
        (2.0, "font-size: 16px; padding: 6px 10px", "font-size: 12px", 10.5, 17.5, 35.0),
        (3.0, "font-size: 16px; padding: 6px 10px", "font-size: 12px", 32.0 / 3.0, 52.0 / 3.0, 106.0 / 3.0),
        // Positive fractional leading: 16px in 27px line with 4px border
        (2.0, "font-size: 16px; line-height: 27px", "border: 4px solid transparent", -2.0, 31.0, 27.0),
        (3.0, "font-size: 16px; line-height: 27px", "border: 4px solid transparent", -7.0 / 3.0, 94.0 / 3.0, 27.0),
        // Negative fractional leading + strut: 20px/24px span in 15px/20px block
        (2.0, "font-size: 15px; line-height: 20px; width: 120px", "font-size: 20px; line-height: 24px; white-space: nowrap", -2.5, 29.0, 24.0),
        (3.0, "font-size: 15px; line-height: 20px; width: 120px", "font-size: 20px; line-height: 24px; white-space: nowrap", -8.0 / 3.0, 29.0, 73.0 / 3.0),
        // Strut + span both with fractional positive leading: 16px/25px block, 12px/18px span
        (2.0, "font-size: 16px; line-height: 25px", "font-size: 12px; line-height: 18px", 5.5, 17.5, 25.0),
        (3.0, "font-size: 16px; line-height: 25px", "font-size: 12px; line-height: 18px", 16.0 / 3.0, 52.0 / 3.0, 25.0),
    ];
    for (scale, block_css, span_css, want_y, want_h, want_bh) in cases {
        unsafe {
            let scale_box = Box::new(scale);
            let ctx = &*scale_box as *const f32 as *mut c_void;
            let mut doc = Doc::new(
                HostCallbacks {
                    measure_text: Some(scaled_measure),
                    create_view: Some(create_view),
                    font_metrics: Some(scaled_font_metrics),
                    ..HostCallbacks::default()
                },
                std::ptr::null_mut(),
            );
            doc.host.ctx = ctx;
            doc.set_environment(false, scale, false, "en");
            doc.load_stylesheet(&format!("body {{ margin: 0 }} .b {{ {block_css} }} .s {{ {span_css} }}"));
            let root = doc.root;
            let block = el(&mut doc, root, Tag::Div, "b");
            let span = text(&mut doc, block, Tag::Span, "s", "x");
            doc.commit(390.0, 844.0);
            let r = rect_in(span, block);
            let bf = (*block).applied.frame.unwrap();
            let tol = 1.0 / 64.0;
            assert!(
                (r[1] - want_y).abs() <= tol && (r[3] - want_h).abs() <= tol && (bf.h - want_bh).abs() <= tol,
                "@{scale}x ({block_css} / {span_css}): got span y={} h={} block h={}, want y={want_y} h={want_h} block h={want_bh}",
                r[1], r[3], bf.h
            );
        }
    }
}

/// An element whose only child is a `data-bake-text` text run (as React creates for
/// `<CardTitle>Notifications</CardTitle>` or `<CardDescription>51 components...</CardDescription>`)
/// folds that run's text onto itself in `layout_dump_json`, so its role must be `"text"` (just like
/// a leaf element with direct `node.text`), while an empty box or a container with element children
/// stays `"box"`.
#[test]
fn text_run_leaf_element_has_text_role_in_layout_dump() {
    unsafe {
        let mut doc = doc_with(".title { font-size: 16px; line-height: 22px; }");
        let root = doc.root;
        let card = el(&mut doc, root, Tag::Div, "");
        let title = el(&mut doc, card, Tag::Div, "title");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Notifications");
        doc.insert_node(title, run, std::ptr::null_mut());
        let empty = el(&mut doc, card, Tag::Div, "");
        let _ = empty;

        doc.commit(390.0, 844.0);
        let dump = doc.layout_dump_json();
        let at = dump.find("\"text\":\"Notifications\"").expect("title text in dump");
        let start = dump[..at].rfind('{').unwrap();
        let end = at + dump[at..].find('}').unwrap() + 1;
        let title_json = &dump[start..end];
        assert!(
            title_json.contains("\"role\":\"text\""),
            "expected text-run leaf div to have role \"text\", got: {title_json}"
        );
        // Parent card has element children, so it stays a box.
        assert!(
            dump.contains("\"path\":\"0\",\"tag\":\"div\",\"role\":\"box\""),
            "expected container div to stay role \"box\", got: {dump}"
        );
        // Empty sibling div has no text, so it stays a box.
        assert!(
            dump.contains("\"path\":\"0/1\",\"tag\":\"div\",\"role\":\"box\""),
            "expected empty div to stay role \"box\", got: {dump}"
        );
    }
}

/// Blink's `SnapBorderWidth` (`StyleBuilderConverter::ConvertLineWidth`): positive border widths
/// floor to whole device pixels, clamping sub-1px values up to 1 device pixel (`1 / dpr`).
/// Probed against Chromium 159 (`--force-device-scale-factor`):
/// - `0.5px` @1x -> `1px`, @2x -> `0.5px`, @2.625x -> `1/2.625` (`0.38095px`), @3x -> `1/3` (`0.33333px`).
/// - `1.5px` @1x -> `1px`, @2x -> `1.5px`, @3x -> `4/3` (`1.33333px`).
/// This ensures `StyleSheet.hairlineWidth` baked at 2x (`0.5px`) snaps to `1 / dpr` at 1x, 2x,
/// 2.625x, and 3x, eliminating snapshot-vs-hydrated flicker across every DPI.
#[test]
fn sub_device_pixel_border_snaps_to_one_device_px() {
    for (dpr, raw_bw, want_h) in [
        (1.0f32, 0.5f32, 1.0f32),
        (1.0, 1.0, 1.0),
        (1.0, 1.5, 1.0),
        (2.0, 0.5, 0.5),
        (2.0, 0.25, 0.5),
        (2.0, 1.5, 1.5),
        (2.625, 0.5, 1.0 / 2.625),
        (3.0, 0.5, 1.0 / 3.0),
        (3.0, 1.0 / 3.0, 1.0 / 3.0),
        (3.0, 1.5, 4.0 / 3.0),
        (3.0, 1.0, 1.0),
    ] {
        unsafe {
            let mut doc = doc_with("");
            doc.set_environment(false, dpr, false, "en");
            let root = doc.root;
            let line = el(&mut doc, root, Tag::View, "");
            doc.set_style(line, bake_core::style_keys::StyleKey::BorderBottomWidth, raw_bw as f64, 0);
            doc.set_style(line, bake_core::style_keys::StyleKey::BorderBottomColor, 0xFFCBD5E1u32 as f64, 0);
            doc.commit(390.0, 844.0);
            let f = (*line).applied.frame.expect("frame");
            assert!(
                (f.h - want_h).abs() <= 1.0 / 64.0 && ((*line).computed.border_width_bottom - want_h).abs() <= 1.0 / 64.0,
                "@{dpr}x raw_bw={raw_bw}: got frame.h={} computed.border_width_bottom={}, want {want_h}",
                f.h,
                (*line).computed.border_width_bottom,
            );
        }
    }
}

/// An empty `<span class="flex items-center justify-center">` (e.g. Radix DropdownMenuRadioItem's
/// unchecked ItemIndicator wrapper) has zero height on Chromium (0x0 flex container with no items),
/// NOT a 1-line text height.
#[test]
fn empty_flex_span_lays_out_as_zero_height() {
    unsafe {
        let mut doc = doc_with(
            ".row { position: relative; display: flex; align-items: center; height: 28px; width: 200px; font-size: 14px; line-height: 20px; } \
             .ind { position: absolute; right: 8px; display: flex; align-items: center; justify-content: center; }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::Div, "row");
        let ind = el(&mut doc, row, Tag::Span, "ind");
        doc.commit(390.0, 400.0);
        assert_rect(rect_in(ind, row), [192.0, 14.0, 0.0, 0.0]);
    }
}

/// When an element has both an explicit CSS `border` and a zero-blur spread `box-shadow` ring
/// (e.g. Tailwind `border focus-visible:ring-3 focus-visible:ring-ring/50` on `<Input>`),
/// `bake-core` preserves the outer ring in `computed.ring_width` / `computed.ring_color`
/// alongside the border instead of discarding it.
#[test]
fn explicit_border_and_spread_ring_both_preserved() {
    unsafe {
        let mut doc = doc_with(
            ".field { width: 170px; height: 32px; border: 1px solid #a1a1a1; box-shadow: 0 0 0 3px rgba(161, 161, 161, 0.5); }",
        );
        let root = doc.root;
        let field = el(&mut doc, root, Tag::Input, "field");
        doc.commit(390.0, 400.0);
        assert_eq!((*field).computed.border_width_top, 1.0);
        assert_eq!((*field).computed.ring_width, 3.0);
        assert!((((*field).computed.ring_color >> 24) & 0xFF) > 100);
    }
}

/// A flex/grid container with both a direct text run and element children (e.g. a Radix
/// DropdownMenuItem `<div class="flex">Profile<span>Shift+P</span></div>`) dumps its
/// anonymous text run at `{path}/#0` with `role: "text"` (without shifting element sibling
/// indices) so parity5 matches `w.ownText` against the native text run for textAA.
#[test]
fn mixed_flex_container_emits_anonymous_text_run_in_layout_dump() {
    unsafe {
        let mut doc = doc_with(
            ".item { display: flex; align-items: center; width: 216px; height: 28px; font-size: 14px; }
             .kbd { margin-left: auto; font-size: 12px; }",
        );
        let root = doc.root;
        let item = el(&mut doc, root, Tag::Div, "item");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Profile");
        doc.insert_node(item, run, std::ptr::null_mut());
        let kbd = el(&mut doc, item, Tag::Span, "kbd");
        doc.set_text(kbd, "Shift+P");
        doc.commit(390.0, 400.0);

        let dump = doc.layout_dump_json();
        let node = |path: &str| -> String {
            let key = format!("\"path\":\"{path}\",");
            let at = dump.find(&key).unwrap_or_else(|| panic!("no {path} in {dump}"));
            dump[at..at + dump[at..].find('}').unwrap()].to_owned()
        };
        assert!(node("0").contains("\"role\":\"box\""), "{}", node("0"));
        assert!(node("0/0").contains("\"text\":\"Shift+P\""), "{}", node("0/0"));
        assert!(node("0/#0").contains("\"role\":\"text\""), "{}", node("0/#0"));
        assert!(node("0/#0").contains("\"text\":\"Profile\""), "{}", node("0/#0"));
    }
}

/// CSS Flexbox §4 / CSS Text §4.1.2: an anonymous text run inside a flex container collapses
/// leading/trailing collapsible whitespace (e.g. `<button>{children}{' '}<svg/></button>`), and a
/// whitespace-only text run is not rendered as a flex item (no phantom width or gap).
#[test]
fn flex_text_run_trims_trailing_space_and_skips_whitespace_only() {
    unsafe {
        let mut doc = doc_with(
            ".btn { display: inline-flex; align-items: center; gap: 4px; padding: 0 10px; font-size: 14px; } \
             .ico { width: 12px; height: 12px; }",
        );
        let root = doc.root;
        // Reference button without trailing space
        let btn_clean = el(&mut doc, root, Tag::Button, "btn");
        let t_clean = el(&mut doc, btn_clean, Tag::Text, "");
        doc.set_attr(t_clean, "data-bake-text", Some("1"));
        doc.set_text(t_clean, "Getting started");
        let _i_clean = el(&mut doc, btn_clean, Tag::Div, "ico");

        // Button with trailing space on text run + whitespace-only text run sibling
        let btn_ws = el(&mut doc, root, Tag::Button, "btn");
        let t_ws = el(&mut doc, btn_ws, Tag::Text, "");
        doc.set_attr(t_ws, "data-bake-text", Some("1"));
        doc.set_text(t_ws, "Getting started ");
        let t_only = el(&mut doc, btn_ws, Tag::Text, "");
        doc.set_attr(t_only, "data-bake-text", Some("1"));
        doc.set_text(t_only, "   ");
        let _i_ws = el(&mut doc, btn_ws, Tag::Div, "ico");

        doc.commit(390.0, 844.0);
        let f_clean = (*btn_clean).applied.frame.expect("clean frame");
        let f_ws = (*btn_ws).applied.frame.expect("ws frame");
        assert!(
            (f_ws.w - f_clean.w).abs() < 0.01,
            "trailing/whitespace-only text runs inside inline-flex must match clean width: ws={} clean={}",
            f_ws.w,
            f_clean.w
        );
    }
}

/// `layout_dump_json` line counts must apply `letter-spacing` (negative tracking fits on 1 line)
/// and report 0 visible lines for `overflow: hidden` `.sr-only` boxes shorter than half a line.
#[test]
fn layout_dump_line_count_accounts_for_letter_spacing_and_sr_only_clip() {
    unsafe {
        let mut doc = doc_with(
            ".tight { display: inline-block; font-size: 14px; line-height: 20px; letter-spacing: -0.025em; } \
             .sr { display: block; width: 1px; height: 1px; overflow: hidden; font-size: 14px; line-height: 20px; }",
        );
        let root = doc.root;
        let tight = el(&mut doc, root, Tag::Div, "tight");
        doc.set_text(tight, "No Projects Yet");
        let sr = el(&mut doc, root, Tag::Span, "sr");
        doc.set_text(sr, "More pages");
        doc.commit(390.0, 844.0);
        let dump = doc.layout_dump_json();
        assert!(
            dump.contains("\"text\":\"No Projects Yet\"") && !dump.contains("\"text\":\"No Projects Yet\",\"host_id\":2,\"inWindow\":true,\"color\":\"#000000ff\",\"background\":\"#00000000\",\"fontSize\":14,\"fontWeight\":400,\"lineHeight\":\"20px\",\"lines\":2"),
            "negative letter-spacing text must not report lines:2 when laid out on 1 line: {dump}"
        );
        // Parse exact line counts from dump
        let tight_pos = dump.find("\"text\":\"No Projects Yet\"").expect("tight node");
        let tight_seg = &dump[tight_pos..dump.len().min(tight_pos + 300)];
        assert!(tight_seg.contains("\"lines\":1"), "expected tight lines:1, got: {tight_seg}");
        let sr_pos = dump.find("\"text\":\"More pages\"").expect("sr node");
        let sr_seg = &dump[sr_pos..dump.len().min(sr_pos + 300)];
        assert!(sr_seg.contains("\"lines\":0"), "expected sr-only lines:0, got: {sr_seg}");
    }
}

/// CSS Flexbox §8.3: `align-items: center` on a flex text box is unsafe alignment — when the text
/// line height exceeds the content height (e.g. shadcn `<Badge>` `h-5 py-0.5 border` with 14px
/// content box and 16px line-height), Chromium centers the text into the padding/border box
/// (`inset_top = 2px`, `inset_bottom = 2px`), not clamped to `padding + border = 3px`.
#[test]
fn flex_text_center_overflows_content_into_padding_like_chromium() {
    unsafe {
        let mut doc = doc_with(
            ".badge { display: inline-flex; box-sizing: border-box; height: 20px; border: 1px solid #000; \
             padding: 2px 8px; align-items: center; justify-content: center; font-size: 12px; line-height: 16px; }",
        );
        let root = doc.root;
        let badge = text(&mut doc, root, Tag::Span, "badge", "Default");
        doc.commit(390.0, 844.0);
        let m = (*badge).applied.text_meta.expect("text applied");
        assert!(
            (m.inset_top - 2.0).abs() <= 1.0 / 64.0 && (m.inset_bottom - 2.0).abs() <= 1.0 / 64.0,
            "expected badge text centered at inset_top=2, inset_bottom=2 (Chromium unsafe center), got top={} bottom={}",
            m.inset_top,
            m.inset_bottom
        );
    }
}

#[test]
fn flex_last_baseline_aligns_a_single_line_with_the_last_wrapped_line() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .row { display: flex; font-size: 16px; line-height: 24px; align-items: baseline }
             .last { align-items: last baseline }
             .each > span { align-self: last baseline }
             .wrap { width: 52px }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::Div, "row");
        let wrap = text(&mut doc, row, Tag::Span, "wrap", "aaaa aaaa");
        let label = text(&mut doc, row, Tag::Span, "label", "bb");
        for (class, offset) in [("row", 0.0), ("row last", 24.0), ("row each", 24.0), ("row", 0.0)] {
            doc.set_class_list(row, class);
            doc.commit(390.0, 844.0);
            let lines = (*wrap).applied.frame.unwrap();
            let single = (*label).applied.frame.unwrap();
            assert_eq!(lines.h, 48.0);
            assert_eq!(single.y - lines.y, offset, "{class}");
        }
    }
}

#[test]
fn flex_text_advances_round_each_run_before_placing_the_next_item() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .row { display: flex; gap: 8px }
             .chip { padding: 0 7px; font-size: 12px; font-weight: 600 }
             .amount { font-size: 32px }
             .unit { font-size: 14px }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::Div, "row");
        text(&mut doc, row, Tag::Span, "chip", "Total");
        text(&mut doc, row, Tag::Span, "amount", "$128");
        let unit = text(&mut doc, row, Tag::Span, "unit", "per month");
        let badge = el(&mut doc, row, Tag::Div, "");
        for (scale, width, x) in [(1.0, 68.78125, 205.5), (2.0, 68.7734375, 205.4921875)] {
            doc.set_environment(false, scale, false, "en");
            doc.commit(390.0, 844.0);
            assert_eq!(rect_in(badge, row)[0], x, "badge at {scale}x");
            assert_eq!(rect_in(unit, row)[2], width);
        }
    }
}

#[test]
fn bold_run_and_inline_block_share_a_line_until_the_badge_no_longer_fits() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .line { font-size: 14px; line-height: 20px }
             .badge { display: inline-block; padding: 0 8px; margin: 2px 0 }",
        );
        let root = doc.root;
        let line = el(&mut doc, root, Tag::Div, "line");
        let run = text(&mut doc, line, Tag::Text, "", "x");
        doc.set_attr(run, "data-bake-text", Some("1"));
        let bold = text(&mut doc, line, Tag::B, "", "accent");
        let badge = text(&mut doc, line, Tag::Span, "badge", "Enabled");
        for (width, wraps) in [(140.0, false), (100.0, true), (140.0, false)] {
            doc.commit(width, 260.0);
            let [x, y, w, h] = rect_in(badge, line);
            assert_eq!((*bold).computed.inherited.font_weight, 700);
            assert_eq!((w, h), (53.75 + 16.0, 20.0));
            assert_eq!(x, if wraps { 0.0 } else { 6.984375 + 42.984375 });
            assert_eq!(y, if wraps { 22.0 } else { 2.0 });
        }
    }
}

#[test]
fn inline_flex_badge_aligns_its_centered_label_with_the_parent_strut() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .line { font-size: 14px; line-height: 20px }
             .badge { display: inline-flex; box-sizing: border-box; height: 20px;
               padding: 2px 8px; border: 1px solid; align-items: center;
               font-size: 12px; line-height: 16px }
             .flex { display: flex; align-items: flex-start }",
        );
        let root = doc.root;
        let line = el(&mut doc, root, Tag::Div, "line");
        let badge = text(&mut doc, line, Tag::Span, "badge", "4 of 10 seats");
        for (class, y) in [("line", 1.0), ("line flex", 0.0), ("line", 1.0)] {
            doc.set_class_list(line, class);
            doc.commit(390.0, 844.0);
            assert_eq!(rect_in(badge, line)[1], y, "{class}");
            assert_eq!(rect_in(badge, line)[3], 20.0);
            assert_eq!((*line).applied.frame.unwrap().h, y + 20.0);
        }
    }
}

/// A stretched flex-column text block with horizontal padding (e.g. `inbox` `.msg-preview`
/// `padding-left: 16px` inside a `display: flex; flex-direction: column` item) wraps against its
/// content box (`width - padding_left`), not its outer border box.
#[test]
fn padded_text_block_in_flex_column_wraps_at_content_width() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .col { display: flex; flex-direction: column; width: 100px }
             .p { padding-left: 20px; font-size: 14px; line-height: 20px }",
        );
        let root = doc.root;
        let col = el(&mut doc, root, Tag::Div, "col");
        // In FixedBackend metrics (14px -> ~7px/char): 13 chars (~91px) fits in 100px (1 line)
        // but overflows the 80px content box (2 lines = 40px).
        let p = text(&mut doc, col, Tag::P, "p", "alpha beta gm");
        doc.commit(390.0, 844.0);
        let r = rect_in(p, col);
        assert_eq!(r[2], 100.0, "border-box width stays stretched to 100px");
        assert_eq!(r[3], 40.0, "must wrap to 2 lines (40px) inside 80px content width, got {r:?}");
    }
}

/// `<br>` inside an inline paragraph forces the following sibling onto a new line while keeping
/// `<br>` itself zero-width at the end of its line (matching Chromium on `inbox` `Thanks,<br/>Maya`
/// and `app-inline` `wraps<br/>after a forced break`).
#[test]
fn br_forces_a_new_line_in_an_inline_paragraph() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .p { width: 320px; font-size: 15px; line-height: 24px }
             .center { text-align: center }",
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "p");
        let t1 = text(&mut doc, p, Tag::Text, "", "Thanks,");
        doc.set_attr(t1, "data-bake-text", Some("1"));
        let br = el(&mut doc, p, Tag::Br, "");
        let t2 = text(&mut doc, p, Tag::Text, "", "Maya");
        doc.set_attr(t2, "data-bake-text", Some("1"));

        // Double <br> produces an empty line between lines 1 and 3.
        let p2 = el(&mut doc, root, Tag::P, "p");
        let a = text(&mut doc, p2, Tag::Text, "", "A");
        doc.set_attr(a, "data-bake-text", Some("1"));
        let _br1 = el(&mut doc, p2, Tag::Br, "");
        let _br2 = el(&mut doc, p2, Tag::Br, "");
        let b = text(&mut doc, p2, Tag::Text, "", "B");
        doc.set_attr(b, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);
        let pr = (*p).applied.frame.unwrap();
        assert_eq!(pr.h, 48.0, "<p>Thanks,<br/>Maya</p> must be 2 lines (48px), got {pr:?}");
        let r1 = rect_in(t1, p);
        let rbr = rect_in(br, p);
        let r2 = rect_in(t2, p);
        assert_eq!(rbr[2], 0.0, "<br> width must be 0");
        assert!((rbr[0] - (r1[0] + r1[2])).abs() < 0.01, "<br> sits at end of line 1: r1={r1:?}, br={rbr:?}");
        assert_eq!(r2[0], 0.0, "text after <br> starts at x=0 on line 2: {r2:?}");
        assert!((r2[1] - (r1[1] + 24.0)).abs() < 0.01, "text after <br> sits one line below: r1={r1:?}, r2={r2:?}");

        let p2r = (*p2).applied.frame.unwrap();
        assert_eq!(p2r.h, 72.0, "<p>A<br/><br/>B</p> must be 3 lines (72px), got {p2r:?}");
    }
}

/// CSS `vertical-align` (`sub`, `super`, `text-top`, `top`, `bottom`) inside an inline paragraph
/// shifts inline spans and inline-block boxes relative to the parent's baseline and line box,
/// matching Blink (`app-inline` `p.ifc.metrics`).
#[test]
fn inline_vertical_align_places_sub_super_top_bottom_and_text_top() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .p { width: 320px; font-size: 16px; line-height: normal }
             .sub { vertical-align: sub; font-size: 12px }
             .sup { vertical-align: super; font-size: 12px }
             .dot { display: inline-block; width: 12px; height: 12px }
             .tt { vertical-align: text-top }
             .top { vertical-align: top }
             .bot { vertical-align: bottom }",
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "p");
        let h = text(&mut doc, p, Tag::Text, "", "H");
        doc.set_attr(h, "data-bake-text", Some("1"));
        let sub = text(&mut doc, p, Tag::Span, "sub", "2");
        let sup = text(&mut doc, p, Tag::Span, "sup", "2");
        let tt = el(&mut doc, p, Tag::Span, "dot tt");
        let top = el(&mut doc, p, Tag::Span, "dot top");
        let bot = el(&mut doc, p, Tag::Span, "dot bot");

        doc.commit(390.0, 844.0);
        let pr = (*p).applied.frame.unwrap();
        let rh = rect_in(h, p);
        let rsub = rect_in(sub, p);
        let rsup = rect_in(sup, p);
        let rtt = rect_in(tt, p);
        let rtop = rect_in(top, p);
        let rbot = rect_in(bot, p);

        // `super` lifts above `sub`; `sub` sits below normal text baseline and expands the line.
        assert!(rsup[1] < rsub[1] - 8.0, "super must sit well above sub: sup={rsup:?} sub={rsub:?}");
        assert!(pr.h > rh[3], "sub/super must expand paragraph line box height: p={pr:?} h={rh:?}");
        // `text-top` aligns with parent text top; `top` sits at y=0; `bottom` sits at line bottom.
        assert!((rtt[1] - rh[1]).abs() < 0.02, "text-top must align with parent text top: tt={rtt:?} h={rh:?}");
        assert!((rtop[1] - 0.0).abs() < 0.02, "top must align at y=0: top={rtop:?}");
        assert!((rbot[1] + rbot[3] - pr.h).abs() < 0.02, "bottom must align with line bottom: bot={rbot:?} p={pr:?}");
    }
}

#[test]
fn clipping_div_propagates_text_overflow_ellipsis_and_clamps_nowrap_text_run() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .title { width: 100px; font-size: 15px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }",
        );
        let root = doc.root;
        let div = el(&mut doc, root, Tag::Div, "title");
        let run = text(&mut doc, div, Tag::Text, "", "A product name that is far too long for its card");
        doc.set_attr(run, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.text_overflow, 1, "text run must receive parent text-overflow: ellipsis");
        let r = (*run).applied.frame.expect("run frame");
        assert!(
            (r.w - 100.0).abs() <= 0.5,
            "nowrap ellipsis text run must be clamped to clipping parent width (100px), got {:?}",
            r
        );
    }
}

#[test]
fn nested_inline_spans_share_a_line_and_baseline_in_an_inline_paragraph() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .p { width: 360px; font-size: 16px; line-height: normal }
             .outer { font-size: 20px }
             .inner { font-size: 12px }
             .pill { display: inline-block; padding: 2px 6px; border: 1px solid #8a8a8e; font-size: 12px }",
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "p");
        let t0 = text(&mut doc, p, Tag::Text, "", "Outer ");
        doc.set_attr(t0, "data-bake-text", Some("1"));
        let outer = el(&mut doc, p, Tag::Span, "outer");
        let t1 = text(&mut doc, outer, Tag::Text, "", "nested ");
        doc.set_attr(t1, "data-bake-text", Some("1"));
        let inner = el(&mut doc, outer, Tag::Span, "inner");
        let t2 = text(&mut doc, inner, Tag::Text, "", "smaller ");
        doc.set_attr(t2, "data-bake-text", Some("1"));
        let pill = text(&mut doc, inner, Tag::Span, "pill", "box");
        let t3 = text(&mut doc, inner, Tag::Text, "", " text");
        doc.set_attr(t3, "data-bake-text", Some("1"));
        let t4 = text(&mut doc, outer, Tag::Text, "", " back");
        doc.set_attr(t4, "data-bake-text", Some("1"));
        let t5 = text(&mut doc, p, Tag::Text, "", " end.");
        doc.set_attr(t5, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);
        let r0 = rect_in(t0, p);
        let router = rect_in(outer, p);
        let rpill = rect_in(pill, p);
        // `span.outer` sits inline right after "Outer " (same line, not stacked at y=r0[3]).
        assert!(router[0] >= r0[2] - 0.5, "outer must sit inline after 'Outer ': r0={r0:?} outer={router:?}");
        assert!(router[1] < r0[3] * 0.5, "outer must share the first line: r0={r0:?} outer={router:?}");
        assert!(router[2] < 290.0, "outer must shrink to its inline content width: outer={router:?}");
        assert!(rpill[0] > router[0], "nested pill must sit inside outer on line 1: pill={rpill:?}");
    }
}

#[test]
fn sub_and_super_vertical_align_use_dpr_zoomed_blink_shift() {
    unsafe {
        let mut doc = doc_with(
            "p { margin: 0; width: 300px; font-size: 16px; line-height: normal; } \
             .low { vertical-align: sub; font-size: 12px; } \
             .high { vertical-align: super; font-size: 12px; }",
        );
        doc.set_environment(false, 3.0, false, "en");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "");
        let t0 = text(&mut doc, p, Tag::Text, "", "H");
        doc.set_attr(t0, "data-bake-text", Some("1"));
        let low = text(&mut doc, p, Tag::Span, "low", "2");
        let t1 = text(&mut doc, p, Tag::Text, "", "O, x");
        doc.set_attr(t1, "data-bake-text", Some("1"));
        let high = text(&mut doc, p, Tag::Span, "high", "2");
        doc.commit(390.0, 844.0);

        let r_low = rect_in(low, p);
        let r_high = rect_in(high, p);
        // At 3x DPR, Blink computes super = (16*3/3 + 1)/3 = 5.6667 and sub = floor((16*3/5 + 1)*64)/(64*3) = 3.53125
        // so `low.y - high.y == 9.1979` (vs 10.533 without DPR zoom).
        let delta = r_low[1] - r_high[1];
        assert!(
            (delta - 9.1979).abs() < 0.05,
            "expected DPR-zoomed sub-super separation ~9.1979 at 3x, got {delta} (low={r_low:?}, high={r_high:?})"
        );
    }
}

#[test]
fn inline_flex_and_inline_block_with_img_stay_inline_and_shrink_to_fit() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body, p { margin: 0 }
             .p { width: 300px; font-size: 16px; line-height: 24px }
             .box { width: 300px }
             .ifx { display: inline-flex; align-items: center }
             .iblk { display: inline-block }
             .img-inline { display: inline }
             .blk-hdr { display: block; height: 20px }",
        );
        let root = doc.root;

        // (a1) <p>Before <span style="display:inline-flex"><img width="20" height="20"/></span> After</p>
        let p_flex = el(&mut doc, root, Tag::P, "p");
        let t_before = text(&mut doc, p_flex, Tag::Text, "", "Before ");
        doc.set_attr(t_before, "data-bake-text", Some("1"));
        let span_ifx = el(&mut doc, p_flex, Tag::Span, "ifx");
        let img1 = el(&mut doc, span_ifx, Tag::Img, "");
        doc.set_attr(img1, "width", Some("20"));
        doc.set_attr(img1, "height", Some("20"));
        let t_after = text(&mut doc, p_flex, Tag::Text, "", " After");
        doc.set_attr(t_after, "data-bake-text", Some("1"));

        // (a2) <p>Before <div style="display:inline-block"><img width="20" height="20"/></div> After</p>
        let p_blk = el(&mut doc, root, Tag::P, "p");
        let t_before2 = text(&mut doc, p_blk, Tag::Text, "", "Before ");
        doc.set_attr(t_before2, "data-bake-text", Some("1"));
        let div_iblk = el(&mut doc, p_blk, Tag::Div, "iblk");
        let img2 = el(&mut doc, div_iblk, Tag::Img, "");
        doc.set_attr(img2, "width", Some("20"));
        doc.set_attr(img2, "height", Some("20"));
        let t_after2 = text(&mut doc, p_blk, Tag::Text, "", " After");
        doc.set_attr(t_after2, "data-bake-text", Some("1"));

        // (a3) inline-flex and inline-block alone in 300px block containers
        let wrap_ifx = el(&mut doc, root, Tag::Div, "box");
        let solo_ifx = el(&mut doc, wrap_ifx, Tag::Span, "ifx");
        let img3 = el(&mut doc, solo_ifx, Tag::Img, "");
        doc.set_attr(img3, "width", Some("20"));
        doc.set_attr(img3, "height", Some("20"));

        let wrap_iblk = el(&mut doc, root, Tag::Div, "box");
        let solo_iblk = el(&mut doc, wrap_iblk, Tag::Div, "iblk");
        let img4 = el(&mut doc, solo_iblk, Tag::Img, "");
        doc.set_attr(img4, "width", Some("20"));
        doc.set_attr(img4, "height", Some("20"));

        // (a4) inline-flex and inline-block inside a Display::Block parent with a block sibling
        // (parent stays Display::Block / InlineRole::None, so shrink-to-fit must still apply!)
        let mixed = el(&mut doc, root, Tag::Div, "box");
        let _hdr = el(&mut doc, mixed, Tag::Div, "blk-hdr");
        let mixed_ifx = el(&mut doc, mixed, Tag::Span, "ifx");
        let img5 = el(&mut doc, mixed_ifx, Tag::Img, "");
        doc.set_attr(img5, "width", Some("20"));
        doc.set_attr(img5, "height", Some("20"));
        let mixed_iblk = el(&mut doc, mixed, Tag::Div, "iblk");
        let img6 = el(&mut doc, mixed_iblk, Tag::Img, "");
        doc.set_attr(img6, "width", Some("20"));
        doc.set_attr(img6, "height", Some("20"));

        // (a5) Bare <img> with explicit display: inline alongside text in <p>
        let p_bare = el(&mut doc, root, Tag::P, "p");
        let tb1 = text(&mut doc, p_bare, Tag::Text, "", "A ");
        doc.set_attr(tb1, "data-bake-text", Some("1"));
        let bare_img = el(&mut doc, p_bare, Tag::Img, "img-inline");
        doc.set_attr(bare_img, "width", Some("20"));
        doc.set_attr(bare_img, "height", Some("20"));
        let tb2 = text(&mut doc, p_bare, Tag::Text, "", " B");
        doc.set_attr(tb2, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);

        // Verify (a1): inline-flex stays inline on the same line and shrinks to 20px
        let rb = rect_in(t_before, p_flex);
        let rs = rect_in(span_ifx, p_flex);
        let ra = rect_in(t_after, p_flex);
        assert!(
            (rs[2] - 20.0).abs() < 0.5,
            "inline-flex with 20px img must shrink-to-fit ~20px, got {rs:?}"
        );
        assert!(
            rs[0] >= rb[2] - 0.5 && ra[0] >= rs[0] + rs[2] - 0.5,
            "inline-flex must sit inline between Before and After: before={rb:?} span={rs:?} after={ra:?}"
        );
        assert!(
            (rs[1] - rb[1]).abs() < 12.0 && (ra[1] - rb[1]).abs() < 12.0,
            "Before, inline-flex, and After must share the same line: before={rb:?} span={rs:?} after={ra:?}"
        );

        // Verify (a2): inline-block stays inline on the same line and shrinks to 20px
        let rb2 = rect_in(t_before2, p_blk);
        let rd2 = rect_in(div_iblk, p_blk);
        let ra2 = rect_in(t_after2, p_blk);
        assert!(
            (rd2[2] - 20.0).abs() < 0.5,
            "inline-block with 20px img must shrink-to-fit ~20px, got {rd2:?}"
        );
        assert!(
            rd2[0] >= rb2[2] - 0.5 && ra2[0] >= rd2[0] + rd2[2] - 0.5,
            "inline-block must sit inline between Before and After: before={rb2:?} div={rd2:?} after={ra2:?}"
        );
        assert!(
            (rd2[1] - rb2[1]).abs() < 12.0 && (ra2[1] - rb2[1]).abs() < 12.0,
            "Before, inline-block, and After must share the same line: before={rb2:?} div={rd2:?} after={ra2:?}"
        );

        // Verify (a3): solo inline-flex & inline-block in 300px containers shrink to 20px
        let r_solo_ifx = rect_in(solo_ifx, wrap_ifx);
        let r_solo_iblk = rect_in(solo_iblk, wrap_iblk);
        assert!(
            (r_solo_ifx[2] - 20.0).abs() < 0.5,
            "solo inline-flex in 300px div must shrink to ~20px, got {r_solo_ifx:?}"
        );
        assert!(
            (r_solo_iblk[2] - 20.0).abs() < 0.5,
            "solo inline-block in 300px div must shrink to ~20px, got {r_solo_iblk:?}"
        );

        // Verify (a4): mixed block+inline parent still shrink-to-fits inline-flex & inline-block
        let r_m_ifx = rect_in(mixed_ifx, mixed);
        let r_m_iblk = rect_in(mixed_iblk, mixed);
        assert!(
            (r_m_ifx[2] - 20.0).abs() < 0.5,
            "inline-flex in mixed block container must shrink to ~20px, got {r_m_ifx:?}"
        );
        assert!(
            (r_m_iblk[2] - 20.0).abs() < 0.5,
            "inline-block in mixed block container must shrink to ~20px, got {r_m_iblk:?}"
        );

        // Verify (a5): bare <img style="display:inline"> stays inline on the same line
        let r_tb1 = rect_in(tb1, p_bare);
        let r_bi = rect_in(bare_img, p_bare);
        let r_tb2 = rect_in(tb2, p_bare);
        assert!(
            (r_bi[2] - 20.0).abs() < 0.5 && r_bi[0] >= r_tb1[2] - 0.5 && r_tb2[0] >= r_bi[0] + r_bi[2] - 0.5,
            "bare display:inline img must stay inline: tb1={r_tb1:?} img={r_bi:?} tb2={r_tb2:?}"
        );
    }
}

#[test]
fn inline_flex_icon_badge_with_img_and_text_stays_inline_and_shrink_to_fit() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body, p { margin: 0 }
             .p { width: 320px; font-size: 14px; line-height: 20px }
             .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px }",
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "p");
        let t_pre = text(&mut doc, p, Tag::Text, "", "Status: ");
        doc.set_attr(t_pre, "data-bake-text", Some("1"));
        let chip = el(&mut doc, p, Tag::Span, "chip");
        let icon = el(&mut doc, chip, Tag::Img, "");
        doc.set_attr(icon, "width", Some("16"));
        doc.set_attr(icon, "height", Some("16"));
        let _lbl = text(&mut doc, chip, Tag::Span, "", "New");
        let t_post = text(&mut doc, p, Tag::Text, "", " item");
        doc.set_attr(t_post, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);
        let r_pre = rect_in(t_pre, p);
        let r_chip = rect_in(chip, p);
        let r_post = rect_in(t_post, p);

        // chip width = 6 + 16 + 4 + width("New") + 6 ~ 55px (definitely << 320px)
        assert!(
            r_chip[2] > 30.0 && r_chip[2] < 120.0,
            "inline-flex icon badge must shrink-to-fit its icon+label, got {r_chip:?}"
        );
        assert!(
            r_chip[0] >= r_pre[2] - 0.5 && r_post[0] >= r_chip[0] + r_chip[2] - 0.5,
            "inline-flex icon badge must sit inline between Status and item: pre={r_pre:?} chip={r_chip:?} post={r_post:?}"
        );
        assert!(
            (r_chip[1] - r_pre[1]).abs() < 10.0 && (r_post[1] - r_pre[1]).abs() < 10.0,
            "inline-flex icon badge must stay on the same line: pre={r_pre:?} chip={r_chip:?} post={r_post:?}"
        );
    }
}

#[test]
fn explicit_width_and_block_or_flex_and_blockified_children_preserve_sizing() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .box { width: 300px }
             .ifx-w { display: inline-flex; width: 120px }
             .iblk-w { display: inline-block; width: 140px }
             .blk { display: block }
             .flx { display: flex }
             .col { display: flex; flex-direction: column; width: 300px }
             .grd { display: grid; grid-template-columns: 1fr; width: 300px }
             .ifx { display: inline-flex }",
        );
        let root = doc.root;

        // Explicit widths on inline-flex / inline-block inside block container
        let b1 = el(&mut doc, root, Tag::Div, "box");
        let ifx_w = el(&mut doc, b1, Tag::Span, "ifx-w");
        let i1 = el(&mut doc, ifx_w, Tag::Img, "");
        doc.set_attr(i1, "width", Some("20"));
        doc.set_attr(i1, "height", Some("20"));

        let b2 = el(&mut doc, root, Tag::Div, "box");
        let iblk_w = el(&mut doc, b2, Tag::Div, "iblk-w");
        let i2 = el(&mut doc, iblk_w, Tag::Img, "");
        doc.set_attr(i2, "width", Some("20"));
        doc.set_attr(i2, "height", Some("20"));

        // Plain block & flex still stretch to 300px
        let b3 = el(&mut doc, root, Tag::Div, "box");
        let blk = el(&mut doc, b3, Tag::Div, "blk");
        let i3 = el(&mut doc, blk, Tag::Img, "");
        doc.set_attr(i3, "width", Some("20"));
        doc.set_attr(i3, "height", Some("20"));
        let flx = el(&mut doc, b3, Tag::Div, "flx");
        let i4 = el(&mut doc, flx, Tag::Img, "");
        doc.set_attr(i4, "width", Some("20"));
        doc.set_attr(i4, "height", Some("20"));

        // Blockification: inline-flex inside flex-column or grid still stretches to 300px
        let col = el(&mut doc, root, Tag::Div, "col");
        let col_ifx = el(&mut doc, col, Tag::Span, "ifx");
        let i5 = el(&mut doc, col_ifx, Tag::Img, "");
        doc.set_attr(i5, "width", Some("20"));
        doc.set_attr(i5, "height", Some("20"));

        let grd = el(&mut doc, root, Tag::Div, "grd");
        let grd_ifx = el(&mut doc, grd, Tag::Span, "ifx");
        let i6 = el(&mut doc, grd_ifx, Tag::Img, "");
        doc.set_attr(i6, "width", Some("20"));
        doc.set_attr(i6, "height", Some("20"));

        doc.commit(390.0, 844.0);

        assert!((rect_in(ifx_w, b1)[2] - 120.0).abs() < 0.5, "explicit width inline-flex: {:?}", rect_in(ifx_w, b1));
        assert!((rect_in(iblk_w, b2)[2] - 140.0).abs() < 0.5, "explicit width inline-block: {:?}", rect_in(iblk_w, b2));
        assert!((rect_in(blk, b3)[2] - 300.0).abs() < 0.5, "block must fill parent: {:?}", rect_in(blk, b3));
        assert!((rect_in(flx, b3)[2] - 300.0).abs() < 0.5, "flex must fill parent: {:?}", rect_in(flx, b3));
        assert!((rect_in(col_ifx, col)[2] - 300.0).abs() < 0.5, "blockified inline-flex in flex column must stretch: {:?}", rect_in(col_ifx, col));
        assert!((rect_in(grd_ifx, grd)[2] - 300.0).abs() < 0.5, "blockified inline-flex in grid must stretch: {:?}", rect_in(grd_ifx, grd));
    }
}

#[test]
fn inline_flex_button_with_icon_and_label_does_not_inflate_parent_strut() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .wrap { font-size: 16px; line-height: 24px }
             .btn { display: inline-flex; box-sizing: border-box; height: 36px;
               align-items: center; gap: 6px; padding: 0 12px;
               font-size: 14px; line-height: 20px }",
        );
        let root = doc.root;
        let wrap = el(&mut doc, root, Tag::Div, "wrap");
        let btn = el(&mut doc, wrap, Tag::Button, "btn");
        let ico = el(&mut doc, btn, Tag::Svg, "");
        doc.set_attr(ico, "width", Some("16"));
        doc.set_attr(ico, "height", Some("16"));
        let _label = text(&mut doc, btn, Tag::Span, "", "Save");

        doc.commit(390.0, 844.0);
        let wrap_f = (*wrap).applied.frame.expect("wrap frame");
        let btn_r = rect_in(btn, wrap);
        assert!(
            (wrap_f.h - 36.0).abs() < 0.05,
            "block wrapper around 36px inline-flex button must not gain phantom strut height: wrap={wrap_f:?} btn={btn_r:?}"
        );
        assert!(
            btn_r[1].abs() < 0.05,
            "36px inline-flex button must sit at y=0 without phantom top strut offset: wrap={wrap_f:?} btn={btn_r:?}"
        );
        assert!(
            btn_r[2] > 40.0 && btn_r[2] < 150.0,
            "inline-flex button must shrink-to-fit its icon+label, got {btn_r:?}"
        );
    }
}

#[test]
fn multiline_ifc_does_not_double_expand_padded_display_inline_img() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body, p { margin: 0 }
             .p { width: 140px; font-size: 16px; line-height: 24px }
             .pic { display: inline; padding: 4px; border: 2px solid #000 }",
        );
        doc.supports_inline_fragments = true;
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "p");
        let t1 = text(&mut doc, p, Tag::Text, "", "Leading words ");
        doc.set_attr(t1, "data-bake-text", Some("1"));
        let img = el(&mut doc, p, Tag::Img, "pic");
        doc.set_attr(img, "width", Some("20"));
        doc.set_attr(img, "height", Some("20"));
        let t2 = text(&mut doc, p, Tag::Text, "", " trailing words wrap");
        doc.set_attr(t2, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);
        // Content-box default: border-box width = 20 + 4*2 + 2*2 = 32px (must NOT double-add 12px -> 44px).
        let img_ifc = (*img).ifc_frame.expect("multi-line IFC must assign ifc_frame to inline img");
        assert!(
            (img_ifc.w - 32.0).abs() < 0.5,
            "padded/bordered display:inline img must keep border-box width 32px in multi-line IFC, got {img_ifc:?}"
        );
        assert!(
            (img_ifc.h - 32.0).abs() < 0.5,
            "padded/bordered display:inline img must keep border-box height 32px in multi-line IFC, got {img_ifc:?}"
        );
    }
}

#[test]
fn s_strike_and_del_resolve_line_through_and_lay_out_inline() {
    unsafe {
        let mut doc = doc_with(
            "p { margin: 0; width: 320px; font-size: 16px; line-height: 20px; }",
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "");
        let lead = text(&mut doc, p, Tag::Text, "", "Was ");
        doc.set_attr(lead, "data-bake-text", Some("1"));
        let s_node = text(&mut doc, p, Tag::S, "", "$10");
        let sep = text(&mut doc, p, Tag::Text, "", " ");
        doc.set_attr(sep, "data-bake-text", Some("1"));
        let strike_node = text(&mut doc, p, Tag::Strike, "", "$20");
        let sep2 = text(&mut doc, p, Tag::Text, "", " ");
        doc.set_attr(sep2, "data-bake-text", Some("1"));
        let del_node = text(&mut doc, p, Tag::Del, "", "$30");

        // Mixed children inside `<s>`: anonymous `#text` run and nested `<b>` both keep line-through.
        let mixed_p = el(&mut doc, root, Tag::P, "");
        let mixed_s = el(&mut doc, mixed_p, Tag::S, "");
        let mixed_run = text(&mut doc, mixed_s, Tag::Text, "", "old ");
        doc.set_attr(mixed_run, "data-bake-text", Some("1"));
        let mixed_b = text(&mut doc, mixed_s, Tag::B, "", "price");

        doc.commit(390.0, 844.0);

        for (tag, node, expected_name) in [
            (Tag::S, s_node, "s"),
            (Tag::Strike, strike_node, "strike"),
            (Tag::Del, del_node, "del"),
        ] {
            assert_eq!(tag.css_tag_name(), expected_name);
            assert!(tag.is_text_host(), "{expected_name} must be a text host");
            assert_eq!(
                (*node).computed.text_decoration & 2,
                2,
                "UA stylesheet must apply line-through to <{expected_name}>"
            );
            assert_eq!(
                (*node).computed.display,
                bake_core::tags::DISPLAY_INLINE,
                "<{expected_name}> must be display: inline"
            );
            assert_eq!(
                bake_core::a11y::AxRole::from_node(&*node),
                bake_core::a11y::AxRole::Text,
                "leaf <{expected_name}> must have Text accessibility role"
            );
        }

        let r_lead = rect_in(lead, p);
        let r_s = rect_in(s_node, p);
        let r_strike = rect_in(strike_node, p);
        let r_del = rect_in(del_node, p);
        assert!(r_s[0] >= r_lead[2] - 0.5, "<s> must sit inline after lead: lead={r_lead:?} s={r_s:?}");
        assert!(r_strike[0] > r_s[0], "<strike> must sit inline after <s>: s={r_s:?} strike={r_strike:?}");
        assert!(r_del[0] > r_strike[0], "<del> must sit inline after <strike>: strike={r_strike:?} del={r_del:?}");
        assert!(
            (r_s[1] - r_lead[1]).abs() < 2.0
                && (r_strike[1] - r_lead[1]).abs() < 2.0
                && (r_del[1] - r_lead[1]).abs() < 2.0,
            "s/strike/del must share the same line: lead={r_lead:?} s={r_s:?} strike={r_strike:?} del={r_del:?}"
        );

        assert_eq!((*mixed_s).computed.text_decoration & 2, 2);
        assert_eq!(
            (*mixed_run).computed.text_decoration & 2,
            2,
            "anonymous text run inside <s> must inherit line-through"
        );
        assert_eq!(
            (*mixed_b).computed.text_decoration & 2,
            2,
            "nested <b> inside <s> must inherit line-through"
        );
        assert_eq!(
            bake_core::a11y::AxRole::from_node(&*mixed_s),
            bake_core::a11y::AxRole::Generic,
            "container <s> with children must have Generic accessibility role"
        );

        // Zero-CSS fast path also applies line-through default.
        let mut plain = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let plain_root = plain.root;
        for tag in [Tag::S, Tag::Strike, Tag::Del] {
            let n = plain.create_node(tag);
            plain.set_text(n, "x");
            plain.insert_node(plain_root, n, std::ptr::null_mut());
            plain.commit(390.0, 844.0);
            assert_eq!(
                (*n).computed.text_decoration & 2,
                2,
                "zero-CSS fast path must apply line-through to {tag:?}"
            );
        }
    }
}

#[test]
fn inline_text_decoration_overrides_and_propagates_across_css_and_zero_css_descendants() {
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    use bake_core::tags::DISPLAY_INLINE_BLOCK;

    unsafe {
        // 1. CSS-enabled doc: `<s style="text-decoration: none">plain</s>` clears UA line-through.
        let mut doc = doc_with("p { margin: 0; font-size: 16px; }");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "");

        let css_clear = text(&mut doc, p, Tag::S, "", "plain");
        doc.set_attr(css_clear, "style", Some("text-decoration: none"));

        // 2. CSS-enabled doc: numeric `StyleKey::TextDecoration = 0` on `<s>` clears both
        //    anonymous `#text` run and nested `<span>` descendant.
        let num_clear_s = el(&mut doc, p, Tag::S, "");
        doc.set_style(num_clear_s, StyleKey::TextDecoration, 0.0, UNIT_POINT);
        let num_clear_run = text(&mut doc, num_clear_s, Tag::Text, "", "outer ");
        doc.set_attr(num_clear_run, "data-bake-text", Some("1"));
        let num_clear_span = text(&mut doc, num_clear_s, Tag::Span, "", "inner");

        // 3. CSS-enabled doc: numeric `StyleKey::TextDecoration = 2` on `<span>` propagates
        //    to both anonymous `#text` run and nested `<b>` descendant.
        let num_strike_span = el(&mut doc, p, Tag::Span, "");
        doc.set_style(num_strike_span, StyleKey::TextDecoration, 2.0, UNIT_POINT);
        let num_strike_run = text(&mut doc, num_strike_span, Tag::Text, "", "outer ");
        doc.set_attr(num_strike_run, "data-bake-text", Some("1"));
        let num_strike_b = text(&mut doc, num_strike_span, Tag::B, "", "inner");

        doc.commit(390.0, 844.0);

        assert_eq!((*css_clear).computed.text_decoration, 0);
        assert_eq!((*num_clear_s).computed.text_decoration, 0);
        assert_eq!(
            (*num_clear_run).computed.text_decoration,
            0,
            "anonymous text run under <s style={{textDecoration: 'none'}}> must clear line-through"
        );
        assert_eq!(
            (*num_clear_span).computed.text_decoration,
            0,
            "nested <span> under <s style={{textDecoration: 'none'}}> must not inherit UA line-through"
        );
        assert_eq!((*num_strike_span).computed.text_decoration & 2, 2);
        assert_eq!(
            (*num_strike_run).computed.text_decoration & 2,
            2,
            "anonymous text run under <span style={{textDecoration: 'line-through'}}> must inherit line-through"
        );
        assert_eq!(
            (*num_strike_b).computed.text_decoration & 2,
            2,
            "nested <b> under <span style={{textDecoration: 'line-through'}}> must inherit line-through"
        );

        // 4. Zero-CSS fast path (`!use_css`):
        //    - `<s>outer <span>inner</span></s>` propagates `2` to both run and `<span>`
        //    - `<s style={{ textDecoration: 'none' }}>outer <span>inner</span></s>` stays `0`
        //    - `<s><span style={{ display: 'inline-block' }}>atomic</span></s>` does not propagate
        let mut plain = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let plain_root = plain.root;

        let s_plain = el(&mut plain, plain_root, Tag::S, "");
        let run_plain = text(&mut plain, s_plain, Tag::Text, "", "outer ");
        plain.set_attr(run_plain, "data-bake-text", Some("1"));
        let span_plain = text(&mut plain, s_plain, Tag::Span, "", "inner");

        let s_cleared = el(&mut plain, plain_root, Tag::S, "");
        plain.set_style(s_cleared, StyleKey::TextDecoration, 0.0, UNIT_POINT);
        let run_cleared = text(&mut plain, s_cleared, Tag::Text, "", "outer ");
        plain.set_attr(run_cleared, "data-bake-text", Some("1"));
        let span_cleared = text(&mut plain, s_cleared, Tag::Span, "", "inner");

        let s_atomic = el(&mut plain, plain_root, Tag::S, "");
        let span_atomic = text(&mut plain, s_atomic, Tag::Span, "", "atomic");
        plain.set_style(
            span_atomic,
            StyleKey::Display,
            f64::from(DISPLAY_INLINE_BLOCK),
            UNIT_POINT,
        );

        plain.commit(390.0, 844.0);

        assert_eq!((*s_plain).computed.text_decoration & 2, 2);
        assert_eq!((*run_plain).computed.text_decoration & 2, 2);
        assert_eq!(
            (*span_plain).computed.text_decoration & 2,
            2,
            "zero-CSS <s> must propagate line-through to nested <span>"
        );
        assert_eq!((*s_cleared).computed.text_decoration, 0);
        assert_eq!((*run_cleared).computed.text_decoration, 0);
        assert_eq!(
            (*span_cleared).computed.text_decoration,
            0,
            "zero-CSS <s style={{textDecoration: 'none'}}> must keep nested <span> at 0"
        );
        assert_eq!(
            (*span_atomic).computed.text_decoration,
            0,
            "zero-CSS atomic inline-block child must not inherit line-through from <s>"
        );
    }
}

/// Line font queries (`Doc::line_font`, `text_first_baseline`, `line_box_frame`, `strut_room`)
/// must consult `Doc::styled_font_metrics` with the node's inherited CSS `font-family` list before
/// falling back to unstyled `HostCallbacks::font_metrics`.
#[test]
fn styled_font_metrics_drives_line_font_baseline_and_inline_media_line_height() {
    use bake_core::doc::HostFontMetrics;

    unsafe extern "C" fn segoe_fallback_metrics(
        _ctx: *mut std::ffi::c_void,
        font_size: f32,
        _weight: u16,
        asc: *mut f32,
        desc: *mut f32,
        normal: *mut f32,
    ) -> u8 {
        if (font_size - 14.0).abs() < 0.5 {
            // Windows Segoe UI 14px: ascent=15, descent=4 -> in line-height 20px, baseline=15, below=5.
            *asc = 15.0;
            *desc = 4.0;
            *normal = 19.0;
        } else {
            *asc = (font_size * 0.9).round();
            *desc = (font_size * 0.25).round();
            *normal = *asc + *desc;
        }
        1
    }

    unsafe fn times_styled_metrics(
        _ctx: *mut std::ffi::c_void,
        families: &[String],
        font_size: f32,
        _weight: u16,
        _italic: bool,
    ) -> Option<HostFontMetrics> {
        if families.iter().any(|f| f.eq_ignore_ascii_case("Times")) {
            if (font_size - 14.0).abs() < 0.5 {
                // Windows Times New Roman 14px: ascent=12, descent=3 -> in line-height 20px, baseline=14, below=6.
                return Some(HostFontMetrics {
                    ascent: 12.0,
                    descent: 3.0,
                    normal_line_height: 15.0,
                });
            }
            if (font_size - 16.0).abs() < 0.5 {
                return Some(HostFontMetrics {
                    ascent: 14.0,
                    descent: 4.0,
                    normal_line_height: 18.0,
                });
            }
        }
        None
    }

    unsafe {
        let mut doc = Doc::new(
            HostCallbacks {
                measure_text: Some(measure),
                create_view: Some(create_view),
                font_metrics: Some(segoe_fallback_metrics),
                ..Default::default()
            },
            std::ptr::null_mut(),
        );
        doc.styled_font_metrics = Some(times_styled_metrics);
        doc.set_stylesheet(
            "test",
            "body, p { margin: 0 }
             .line { font-size: 14px; line-height: 20px }
             .fallback { font-family: UnknownFallback; font-size: 14px; line-height: 20px }
             .ifx { display: inline-flex; align-items: center; margin: 0 4px }
             .iblk { display: inline-block; margin: 0 4px }",
        );

        let root = doc.root;
        // Inherits bake-css default `font_family = ["Times"]` -> Times New Roman metrics (22px).
        let p_times = el(&mut doc, root, Tag::P, "line");
        let start_t = text(&mut doc, p_times, Tag::Span, "", "InlineStart");
        let ifx_t = el(&mut doc, p_times, Tag::Span, "ifx");
        let img1 = el(&mut doc, ifx_t, Tag::Img, "");
        doc.set_attr(img1, "width", Some("24"));
        doc.set_attr(img1, "height", Some("16"));
        let iblk_t = el(&mut doc, p_times, Tag::Span, "iblk");
        let img2 = el(&mut doc, iblk_t, Tag::Img, "");
        doc.set_attr(img2, "width", Some("24"));
        doc.set_attr(img2, "height", Some("16"));
        let end_t = text(&mut doc, p_times, Tag::Span, "", "InlineEnd");

        // Unmatched font-family falls back to `host.font_metrics` (Segoe UI -> 21px).
        let p_fallback = el(&mut doc, root, Tag::P, "fallback");
        let start_f = text(&mut doc, p_fallback, Tag::Span, "", "InlineStart");
        let ifx_f = el(&mut doc, p_fallback, Tag::Span, "ifx");
        let img3 = el(&mut doc, ifx_f, Tag::Img, "");
        doc.set_attr(img3, "width", Some("24"));
        doc.set_attr(img3, "height", Some("16"));

        doc.commit(390.0, 844.0);

        let (tm, tl) = doc.line_font(p_times).expect("times line_font");
        assert_eq!((tm.ascent, tm.descent, tl), (12.0, 3.0, 20.0));
        assert_eq!(tm.baseline_in(tl, 1.0), 14.0);

        let (fm, fl) = doc.line_font(p_fallback).expect("fallback line_font");
        assert_eq!((fm.ascent, fm.descent, fl), (15.0, 4.0, 20.0));
        assert_eq!(fm.baseline_in(fl, 1.0), 15.0);

        // Times: icon baseline=16, text baseline=14 (below=6) -> line height = 16 + 6 = 22px,
        // text line box top at y=2 and content-area rect at y=2 + half_leading(2) = 4, h=15.
        let p_times_h = (*p_times).applied.frame.unwrap().h;
        assert!(
            (p_times_h - 22.0).abs() < 0.05,
            "Times inline-media-line must be 22px tall, got {p_times_h}"
        );
        let r_start_t = rect_in(start_t, p_times);
        let r_end_t = rect_in(end_t, p_times);
        let r_ifx_t = rect_in(ifx_t, p_times);
        assert!((r_ifx_t[1] - 0.0).abs() < 0.05, "16px icon sits at y=0, got {r_ifx_t:?}");
        assert!(
            (r_start_t[1] - 4.0).abs() < 0.05 && (r_start_t[3] - 15.0).abs() < 0.05,
            "Times inline span content rect must sit at y=4 h=15, got {r_start_t:?}"
        );
        assert!(
            (r_end_t[1] - 4.0).abs() < 0.05 && (r_end_t[3] - 15.0).abs() < 0.05,
            "Times trailing inline span must sit at y=4 h=15, got {r_end_t:?}"
        );

        // Fallback Segoe UI: icon baseline=16, text baseline=15 (below=5) -> line height = 21px,
        // text line box top at y=1 and content-area rect at y=1 + half_leading(0) = 1, h=19.
        let p_fallback_h = (*p_fallback).applied.frame.unwrap().h;
        assert!(
            (p_fallback_h - 21.0).abs() < 0.05,
            "Segoe UI fallback line must be 21px tall, got {p_fallback_h}"
        );
        let r_start_f = rect_in(start_f, p_fallback);
        assert!(
            (r_start_f[1] - 1.0).abs() < 0.05 && (r_start_f[3] - 19.0).abs() < 0.05,
            "Segoe UI fallback span content rect must sit at y=1 h=19, got {r_start_f:?}"
        );
    }
}

/// A mixed block container (`display: block` mixing a block heading and a trailing `inline-flex`
/// badge) wraps the badge in an anonymous inline line box with the block's strut. Per CSS Flexbox
/// §8.5, when `align-items: center`, the badge's baseline comes from its first flex item (`<img>`),
/// producing the exact strut descent overhang matching Chromium (`16 + 22 + 1 = 39px`).
#[test]
fn mixed_block_with_trailing_inline_flex_badge_applies_flexbox_baseline_and_strut_overhang() {
    use bake_core::doc::HostFontMetrics;

    unsafe fn times_metrics(
        _ctx: *mut std::ffi::c_void,
        _families: &[String],
        font_size: f32,
        _weight: u16,
        _italic: bool,
    ) -> Option<HostFontMetrics> {
        if (font_size - 16.0).abs() < 0.5 {
            // Times New Roman 16px: ascent=14, descent=4, normal=18 (strut_up=14, strut_down=4).
            Some(HostFontMetrics { ascent: 14.0, descent: 4.0, normal_line_height: 18.0 })
        } else if (font_size - 13.0).abs() < 0.5 {
            Some(HostFontMetrics { ascent: 11.0, descent: 3.0, normal_line_height: 14.0 })
        } else {
            Some(HostFontMetrics { ascent: 10.0, descent: 3.0, normal_line_height: 13.0 })
        }
    }

    unsafe {
        let mut doc = Doc::new(
            HostCallbacks {
                measure_text: Some(measure),
                create_view: Some(create_view),
                ..Default::default()
            },
            std::ptr::null_mut(),
        );
        doc.styled_font_metrics = Some(times_metrics);
        doc.set_stylesheet(
            "test",
            "body { margin: 0 }
             .box { width: 280px }
             .hdr { display: block; font-size: 12px; line-height: 16px }
             .badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
               font-size: 13px; line-height: 18px }
             .badge-top { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
               font-size: 13px; line-height: 18px; vertical-align: top }
             .after { height: 10px }",
        );

        let root = doc.root;
        let media_box = el(&mut doc, root, Tag::Div, "box");
        let _hdr = text(&mut doc, media_box, Tag::Div, "hdr", "Inline badge");
        let badge = el(&mut doc, media_box, Tag::Span, "badge");
        let icon = el(&mut doc, badge, Tag::Img, "");
        doc.set_attr(icon, "width", Some("16"));
        doc.set_attr(icon, "height", Some("16"));
        let _chip = text(&mut doc, badge, Tag::Span, "", "Chip");
        let after = el(&mut doc, root, Tag::Div, "after");

        // Variant with `vertical-align: top`: no baseline strut descent overhang.
        let top_box = el(&mut doc, root, Tag::Div, "box");
        let _hdr2 = text(&mut doc, top_box, Tag::Div, "hdr", "Inline badge");
        let badge_top = el(&mut doc, top_box, Tag::Span, "badge-top");
        let icon2 = el(&mut doc, badge_top, Tag::Img, "");
        doc.set_attr(icon2, "width", Some("16"));
        doc.set_attr(icon2, "height", Some("16"));
        let _chip2 = text(&mut doc, badge_top, Tag::Span, "", "Chip");

        doc.commit(390.0, 844.0);

        let box_f = (*media_box).applied.frame.unwrap();
        let badge_r = rect_in(badge, media_box);
        let after_f = (*after).applied.frame.unwrap();
        let top_box_f = (*top_box).applied.frame.unwrap();

        assert!(
            (badge_r[1] - 16.0).abs() < 0.05 && (badge_r[3] - 22.0).abs() < 0.05,
            "inline-flex badge itself must remain 22px tall at y=16, got {badge_r:?}"
        );
        assert!(
            (box_f.h - 39.0).abs() < 0.05,
            "mixed block with trailing inline-flex badge must include 1px strut overhang (39px), got {box_f:?}"
        );
        assert!(
            (after_f.y - 39.0).abs() < 0.05,
            "following sibling must sit at y=39px, got {after_f:?}"
        );
        assert!(
            (top_box_f.h - 38.0).abs() < 0.05,
            "vertical-align: top badge must not add baseline strut overhang (38px), got {top_box_f:?}"
        );
    }
}

/// Regression tests for mixed-block strut guards, CSS 2.2 §10.8.1 overflow-clipped `inline-block`
/// baselines, row `inline-flex` auto-height & shared `align-items: baseline`, and vertical margins.
#[test]
fn mixed_block_strut_and_flexbox_baseline_edge_cases() {
    use bake_core::doc::HostFontMetrics;

    unsafe fn times_metrics(
        _ctx: *mut std::ffi::c_void,
        _families: &[String],
        font_size: f32,
        _weight: u16,
        _italic: bool,
    ) -> Option<HostFontMetrics> {
        if (font_size - 16.0).abs() < 0.5 {
            // 16px strut: ascent=14, descent=4, normal=18 (strut_up=14, strut_down=4).
            Some(HostFontMetrics { ascent: 14.0, descent: 4.0, normal_line_height: 18.0 })
        } else if (font_size - 13.0).abs() < 0.5 {
            Some(HostFontMetrics { ascent: 11.0, descent: 3.0, normal_line_height: 14.0 })
        } else if (font_size - 10.0).abs() < 0.5 {
            // 10px: ascent=8, descent=2, normal=10 (in line-height 10px: above=8, below=2).
            Some(HostFontMetrics { ascent: 8.0, descent: 2.0, normal_line_height: 10.0 })
        } else {
            Some(HostFontMetrics { ascent: 10.0, descent: 3.0, normal_line_height: 13.0 })
        }
    }

    unsafe {
        let mut doc = Doc::new(
            HostCallbacks {
                measure_text: Some(measure),
                create_view: Some(create_view),
                ..Default::default()
            },
            std::ptr::null_mut(),
        );
        doc.styled_font_metrics = Some(times_metrics);
        doc.set_stylesheet(
            "test",
            "body { margin: 0 }
             .box { width: 280px }
             .box-clip { width: 280px; overflow: hidden }
             .box-maxh { width: 280px; max-height: 100px }
             .box-pad { width: 280px; padding-bottom: 1px }
             .hdr { display: block; font-size: 12px; line-height: 16px }
             .badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
               font-size: 13px; line-height: 18px }
             .badge-mb { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
               font-size: 13px; line-height: 18px; margin-bottom: 4px }
             .badge-tall-lh { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
               font-size: 13px; line-height: 40px }
             .chip-16 { font-size: 13px; line-height: 16px }
             .badge-bl { display: inline-flex; align-items: baseline; padding: 0 6px }
             .chip-10 { font-size: 10px; line-height: 10px }
             .iblk-clip { display: inline-block; overflow: hidden; padding: 2px 6px;
               font-size: 13px; line-height: 18px }
             .iblk-vis { display: inline-block; padding: 2px 6px;
               font-size: 13px; line-height: 18px }
             .btn { display: inline-block; height: 20px; padding: 0; border: 0;
               font-size: 12px; line-height: 20px }",
        );

        let root = doc.root;

        // 1. `overflow: hidden` & `max-height` mixed block containers get NO synthetic padding_bottom.
        let clip_box = el(&mut doc, root, Tag::Div, "box-clip");
        let _ = text(&mut doc, clip_box, Tag::Div, "hdr", "Clipped");
        let b_clip = el(&mut doc, clip_box, Tag::Span, "badge");
        let i1 = el(&mut doc, b_clip, Tag::Img, "");
        doc.set_attr(i1, "width", Some("16"));
        doc.set_attr(i1, "height", Some("16"));
        let _ = text(&mut doc, b_clip, Tag::Span, "", "Chip");

        let maxh_box = el(&mut doc, root, Tag::Div, "box-maxh");
        let _ = text(&mut doc, maxh_box, Tag::Div, "hdr", "MaxH");
        let b_maxh = el(&mut doc, maxh_box, Tag::Span, "badge");
        let i2 = el(&mut doc, b_maxh, Tag::Img, "");
        doc.set_attr(i2, "width", Some("16"));
        doc.set_attr(i2, "height", Some("16"));
        let _ = text(&mut doc, b_maxh, Tag::Span, "", "Chip");

        // 2. `inline-block` with `overflow: hidden` uses bottom margin edge as baseline (+4px strut).
        let iblk_clip_box = el(&mut doc, root, Tag::Div, "box");
        let _ = text(&mut doc, iblk_clip_box, Tag::Div, "hdr", "Overflow");
        let _ = text(&mut doc, iblk_clip_box, Tag::Span, "iblk-clip", "Chip");

        let iblk_vis_box = el(&mut doc, root, Tag::Div, "box");
        let _ = text(&mut doc, iblk_vis_box, Tag::Div, "hdr", "Visible");
        let _ = text(&mut doc, iblk_vis_box, Tag::Span, "iblk-vis", "Chip");

        // 3. Controlled / button inline siblings preceding the badge sit on the same anonymous
        //    inline line without adding synthetic padding_bottom.
        let btn_box = el(&mut doc, root, Tag::Div, "box");
        let _ = text(&mut doc, btn_box, Tag::Div, "hdr", "WithButton");
        let btn_sib = text(&mut doc, btn_box, Tag::Button, "btn", "Go");
        let b_btn = el(&mut doc, btn_box, Tag::Span, "badge");
        let i3 = el(&mut doc, b_btn, Tag::Img, "");
        doc.set_attr(i3, "width", Some("16"));
        doc.set_attr(i3, "height", Some("16"));
        let _ = text(&mut doc, b_btn, Tag::Span, "", "Chip");

        let input_box = el(&mut doc, root, Tag::Div, "box");
        let _ = el(&mut doc, input_box, Tag::Input, "");
        let b_inp = el(&mut doc, input_box, Tag::Span, "badge");
        let i4 = el(&mut doc, b_inp, Tag::Img, "");
        doc.set_attr(i4, "width", Some("16"));
        doc.set_attr(i4, "height", Some("16"));
        let _ = text(&mut doc, b_inp, Tag::Span, "", "Chip");

        // 4. Row `inline-flex` with container `line-height: 40px` > child heights (16px) does not
        //    inflate estimated height: badge=20px (b=18, below=2), overhang=4-2=2 -> box=38px.
        let tall_lh_box = el(&mut doc, root, Tag::Div, "box");
        let _ = text(&mut doc, tall_lh_box, Tag::Div, "hdr", "TallLH");
        let b_tall = el(&mut doc, tall_lh_box, Tag::Span, "badge-tall-lh");
        let i5 = el(&mut doc, b_tall, Tag::Img, "");
        doc.set_attr(i5, "width", Some("16"));
        doc.set_attr(i5, "height", Some("16"));
        let _ = text(&mut doc, b_tall, Tag::Span, "chip-16", "Chip");

        // 5. `margin-bottom: 4px` on trailing atomic inline clears strut (3+4=7 >= 4) without
        //    double-counting synthetic padding_bottom: 16 + 22 + 4 + 1(pad) = 43px.
        let mb_box = el(&mut doc, root, Tag::Div, "box-pad");
        let _ = text(&mut doc, mb_box, Tag::Div, "hdr", "MarginBottom");
        let b_mb = el(&mut doc, mb_box, Tag::Span, "badge-mb");
        let i6 = el(&mut doc, b_mb, Tag::Img, "");
        doc.set_attr(i6, "width", Some("16"));
        doc.set_attr(i6, "height", Some("16"));
        let _ = text(&mut doc, b_mb, Tag::Span, "", "Chip");

        // 6. `align-items: baseline` with `<span>` (above=8, below=2) preceding taller `<img>`
        //    (20px, above=20, below=0): shared baseline=20, height=22, below=2 -> overhang=2 -> box=40px.
        let bl_box = el(&mut doc, root, Tag::Div, "box");
        let _ = text(&mut doc, bl_box, Tag::Div, "hdr", "Baseline");
        let b_bl = el(&mut doc, bl_box, Tag::Span, "badge-bl");
        let _ = text(&mut doc, b_bl, Tag::Span, "chip-10", "Chip");
        let i7 = el(&mut doc, b_bl, Tag::Img, "");
        doc.set_attr(i7, "width", Some("20"));
        doc.set_attr(i7, "height", Some("20"));

        doc.commit(390.0, 844.0);

        // 1. overflow: hidden & max-height
        assert!(
            ((*clip_box).applied.frame.unwrap().h - 38.0).abs() < 0.05,
            "overflow:hidden container must not get synthetic padding_bottom: {:?}",
            (*clip_box).applied.frame
        );
        assert!(
            ((*maxh_box).applied.frame.unwrap().h - 38.0).abs() < 0.05,
            "max-height container must not get synthetic padding_bottom: {:?}",
            (*maxh_box).applied.frame
        );

        // 2. overflow: hidden inline-block baseline at bottom margin edge (16 + 22 + 4 = 42)
        assert!(
            ((*iblk_clip_box).applied.frame.unwrap().h - 42.0).abs() < 0.05,
            "overflow:hidden inline-block must use bottom margin edge baseline (42px): {:?}",
            (*iblk_clip_box).applied.frame
        );
        assert!(
            ((*iblk_vis_box).applied.frame.unwrap().h - 38.0).abs() < 0.05,
            "overflow:visible inline-block keeps text baseline (38px): {:?}",
            (*iblk_vis_box).applied.frame
        );

        // 3. button & input siblings sit horizontally on one inline line with no phantom padding_bottom
        let btn_sib_r = rect_in(btn_sib, btn_box);
        let b_btn_r = rect_in(b_btn, btn_box);
        assert!(
            b_btn_r[0] >= btn_sib_r[0] + btn_sib_r[2] - 0.5 && (b_btn_r[1] - btn_sib_r[1]).abs() < 4.0,
            "inline-block button and inline-flex badge must share one anonymous line: btn={btn_sib_r:?} badge={b_btn_r:?}"
        );
        assert!(
            ((*btn_box).applied.frame.unwrap().h - 39.0).abs() < 0.05,
            "button + badge side-by-side below 16px header must be 39px tall (16+23): {:?}",
            (*btn_box).applied.frame
        );
        let inp_h = (*input_box).applied.frame.unwrap().h;
        let b_inp_r = rect_in(b_inp, input_box);
        assert!(
            (inp_h - (b_inp_r[1] + b_inp_r[3])).abs() < 0.05,
            "input + badge without preceding block must not add synthetic padding_bottom: box_h={inp_h} badge={b_inp_r:?}"
        );

        // 4. tall container line-height does not inflate auto-height row inline-flex
        let b_tall_r = rect_in(b_tall, tall_lh_box);
        assert!(
            (b_tall_r[3] - 20.0).abs() < 0.05,
            "row inline-flex height must follow children (20px), not container line-height: {b_tall_r:?}"
        );
        assert!(
            ((*tall_lh_box).applied.frame.unwrap().h - 38.0).abs() < 0.05,
            "row inline-flex overhang must use actual child height (16+20+2=38px): {:?}",
            (*tall_lh_box).applied.frame
        );

        // 5. margin-bottom clears strut without double-counting
        assert!(
            ((*mb_box).applied.frame.unwrap().h - 43.0).abs() < 0.05,
            "margin-bottom:4px clears strut without extra padding_bottom (16+22+4+1=43px): {:?}",
            (*mb_box).applied.frame
        );

        // 6. align-items: baseline shared alignment baseline
        assert!(
            ((*bl_box).applied.frame.unwrap().h - 40.0).abs() < 0.05,
            "align-items:baseline with span before taller img must use shared baseline (16+22+2=40px): {:?}",
            (*bl_box).applied.frame
        );
    }
}
