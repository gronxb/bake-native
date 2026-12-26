//! Integration tests for `-webkit-line-clamp` and `text-overflow: ellipsis` propagation
//! through nested text descendants.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

const CHAR_W: f32 = 10.0;
const LINE_H: f32 = 20.0;

unsafe extern "C" fn measure_fixed(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    _font_size: f32,
    _weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
    let w = (s.chars().count() as f32) * CHAR_W;
    let mut lines = if max_w.is_finite() && max_w > 0.0 && w > max_w {
        (w / max_w.max(CHAR_W)).ceil().max(1.0)
    } else {
        1.0
    };
    if max_lines > 0 {
        lines = lines.min(max_lines as f32);
    }
    *out_w = if max_w.is_finite() && w > max_w { max_w } else { w };
    *out_h = lines * LINE_H;
}

unsafe extern "C" fn fixed_metrics(
    _ctx: *mut c_void,
    _font_size: f32,
    _weight: u16,
    out_asc: *mut f32,
    out_desc: *mut f32,
    out_nlh: *mut f32,
) -> u8 {
    *out_asc = 14.0;
    *out_desc = 4.0;
    *out_nlh = LINE_H;
    1
}

unsafe fn make_doc(css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure_fixed);
    doc.hooks_mut().font_metrics = Some(fixed_metrics);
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

unsafe fn text_el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str, s: &str) -> *mut Node {
    let n = el(doc, parent, tag, class);
    doc.set_text(n, s);
    n
}

unsafe fn text_run(doc: &mut Doc, parent: *mut Node, s: &str) -> *mut Node {
    let n = text_el(doc, parent, Tag::Text, "", s);
    doc.set_attr(n, "data-bake-text", Some("1"));
    n
}

const BASE_CSS: &str = "
bake-text { display:inline } bake-container { display:block }
body { margin: 0; font-size: 16px; line-height: 20px; }
.box { width: 100px; line-height: 20px; }
.clamp1 {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 1;
    overflow: hidden;
}
.clamp2 {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
}
.clamp2-ell {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    text-overflow: ellipsis;
}
.truncate {
    width: 100px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.inner-block { display: block; }
.inner-flex { display: flex; flex-direction: column; }
.badge { display: inline-block; }
.no-clamp { -webkit-line-clamp: none; }
.after { display: block; height: 10px; }
";

#[test]
fn single_span_inside_line_clamp_block_clamps_height_and_meta() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let long = "alpha beta gamma delta epsilon zeta eta theta"; // 45 chars = 450px -> 5 lines at 100px

        let div_plain = el(&mut doc, root, Tag::View, "box clamp2");
        let run = text_run(&mut doc, div_plain, long);

        let div_span = el(&mut doc, root, Tag::View, "box clamp2");
        let span = text_el(&mut doc, div_span, Tag::Text, "", long);

        let div_inline = el(&mut doc, root, Tag::View, "box");
        doc.set_attr(
            div_inline,
            "style",
            Some("display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;"),
        );
        let span_inline = text_el(&mut doc, div_inline, Tag::Text, "", long);

        let div_unclamped = el(&mut doc, root, Tag::View, "box");
        let _span_unclamped = text_el(&mut doc, div_unclamped, Tag::Text, "", long);

        doc.commit(390.0, 844.0);

        let h_plain = (*div_plain).applied.frame.unwrap().h;
        let h_span = (*div_span).applied.frame.unwrap().h;
        let h_inline = (*div_inline).applied.frame.unwrap().h;
        let h_unclamped = (*div_unclamped).applied.frame.unwrap().h;

        assert_eq!((*run).computed.number_of_lines, 2);
        assert_eq!((*span).computed.number_of_lines, 2, "span must inherit parent line-clamp");
        assert_eq!((*span_inline).computed.number_of_lines, 2, "span under inline style line-clamp must clamp");

        let meta = (*span).applied.text_meta.expect("span text_meta");
        assert_eq!(meta.max_lines, 2, "host text_meta.max_lines must be 2");
        assert_eq!(meta.text_overflow, 1, "host text_meta.text_overflow must enable ellipsis");

        assert!((h_plain - 40.0).abs() < 0.5, "plain clamped height expected 40, got {h_plain}");
        assert!((h_span - h_plain).abs() < 0.5, "span clamped height ({h_span}) must match plain ({h_plain})");
        assert!((h_inline - h_plain).abs() < 0.5, "inline-style span clamped height ({h_inline}) must match plain ({h_plain})");
        assert!(h_unclamped >= 80.0, "unclamped reference must be much taller, got {h_unclamped}");
    }
}

#[test]
fn nested_inline_tags_propagate_line_clamp_through_multiple_levels() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let long = "one two three four five six seven eight nine ten";

        // <div><span><strong><em>long</em></strong></span></div>
        let div1 = el(&mut doc, root, Tag::View, "box clamp2");
        let s1 = el(&mut doc, div1, Tag::Text, "");
        let st1 = el(&mut doc, s1, Tag::Text, "");
        let em1 = text_el(&mut doc, st1, Tag::Text, "", long);

        // <div><span><data-bake-text>long</data-bake-text></span></div>
        let div2 = el(&mut doc, root, Tag::View, "box clamp2");
        let s2 = el(&mut doc, div2, Tag::Text, "");
        let run2 = text_run(&mut doc, s2, long);

        doc.commit(390.0, 844.0);

        assert_eq!((*em1).computed.number_of_lines, 2);
        let em_meta = (*em1).applied.text_meta.expect("em text_meta");
        assert_eq!(em_meta.max_lines, 2);
        assert_eq!(em_meta.text_overflow, 1);
        assert!(
            ((*div1).applied.frame.unwrap().h - 40.0).abs() < 0.5,
            "nested inline div height expected 40, got {}",
            (*div1).applied.frame.unwrap().h
        );

        assert_eq!((*run2).computed.number_of_lines, 2);
        let run_meta = (*run2).applied.text_meta.expect("run2 text_meta");
        assert_eq!(run_meta.max_lines, 2);
        assert_eq!(run_meta.text_overflow, 1);
        assert!(
            ((*div2).applied.frame.unwrap().h - 40.0).abs() < 0.5,
            "unfolded span div height expected 40, got {}",
            (*div2).applied.frame.unwrap().h
        );
    }
}

#[test]
fn dynamic_line_clamp_toggle_updates_span_height() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let long = "alpha beta gamma delta epsilon zeta eta theta";

        let div_single = el(&mut doc, root, Tag::View, "box clamp2");
        let span = text_el(&mut doc, div_single, Tag::Text, "", long);

        doc.commit(390.0, 844.0);
        assert!(((*div_single).applied.frame.unwrap().h - 40.0).abs() < 0.5);
        assert_eq!((*span).computed.number_of_lines, 2);
        assert_eq!((*span).applied.text_meta.unwrap().max_lines, 2);

        // Toggle clamp OFF
        doc.set_class_list(div_single, "box");
        doc.commit(390.0, 844.0);

        assert!(
            (*div_single).applied.frame.unwrap().h >= 80.0,
            "single span must expand when clamp removed, got {}",
            (*div_single).applied.frame.unwrap().h
        );
        assert_eq!((*span).computed.number_of_lines, 0);
        assert_eq!((*span).applied.text_meta.unwrap().max_lines, 0);
        assert_eq!((*span).applied.text_meta.unwrap().text_overflow, 0);

        // Toggle clamp back ON (clamp1)
        doc.set_class_list(div_single, "box clamp1");
        doc.commit(390.0, 844.0);

        assert!(((*div_single).applied.frame.unwrap().h - 20.0).abs() < 0.5);
        assert_eq!((*span).computed.number_of_lines, 1);
        assert_eq!((*span).applied.text_meta.unwrap().max_lines, 1);
        assert_eq!((*span).applied.text_meta.unwrap().text_overflow, 1);
    }
}

#[test]
fn nested_blocks_atomic_inlines_and_line_clamp_none_do_not_inherit_clamp() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let long = "alpha beta gamma delta epsilon zeta";

        let div_blk = el(&mut doc, root, Tag::View, "box clamp2");
        let inner_blk = el(&mut doc, div_blk, Tag::View, "inner-block");
        let span_in_blk = text_el(&mut doc, inner_blk, Tag::Text, "", long);

        let div_flex = el(&mut doc, root, Tag::View, "box clamp2");
        let inner_flex = el(&mut doc, div_flex, Tag::View, "inner-flex");
        let span_in_flex = text_el(&mut doc, inner_flex, Tag::Text, "", long);

        let div_none = el(&mut doc, root, Tag::View, "box clamp2");
        let span_none = text_el(&mut doc, div_none, Tag::Text, "no-clamp", long);

        let div_atomic = el(&mut doc, root, Tag::View, "box clamp2");
        let badge = text_el(&mut doc, div_atomic, Tag::Text, "badge", long);

        doc.commit(390.0, 844.0);

        assert_eq!((*span_in_blk).computed.number_of_lines, 0);
        assert_eq!((*span_in_flex).computed.number_of_lines, 0);
        assert_eq!((*span_none).computed.number_of_lines, 0);
        assert_eq!((*badge).computed.number_of_lines, 0);
    }
}

#[test]
fn truncate_ellipsis_propagates_through_nested_inline_spans() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;

        let div = el(&mut doc, root, Tag::View, "truncate");
        let span = el(&mut doc, div, Tag::Text, "");
        let b = text_el(&mut doc, span, Tag::Text, "", "A very long single line label inside nested inline tags");

        doc.commit(390.0, 844.0);

        assert_eq!((*b).computed.text_overflow, 1, "nested <b> must receive text-overflow: ellipsis");
        let meta = (*b).applied.text_meta.expect("b text_meta");
        assert_eq!(meta.text_overflow, 1 | bake_host::CUT_AT_LETTER);
        assert_eq!(meta.max_lines, 1);
        let f = (*b).applied.frame.expect("b frame");
        assert!(f.w <= 100.5, "nested truncated inline must clamp width to 100px, got {f:?}");
    }
}

#[test]
fn text_siblings_share_the_plain_two_line_height_across_toggles() {
    use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let first = "First sentence wraps across multiple lines ";
        let second = "inside the narrow container box so two-line clamping truncates the overflow.";
        let sample = format!("{first}{second}");
        let plain = text_el(&mut doc, root, Tag::Text, "box", &sample);
        let nested = el(&mut doc, root, Tag::Text, "box");
        let span = el(&mut doc, nested, Tag::Text, "");
        let bold = text_el(&mut doc, span, Tag::Text, "", &sample);
        doc.set_attr(bold, "style", Some("font-weight:700"));
        let multiple = el(&mut doc, root, Tag::Text, "box");
        let a = text_el(&mut doc, multiple, Tag::Text, "", first);
        let b = text_el(&mut doc, multiple, Tag::Text, "", second);
        let height = |n: *mut Node| (*n).applied.frame.unwrap().h;

        doc.commit(390.0, 844.0);
        let full = height(multiple);
        assert!(full > 2.0 * LINE_H);
        for unit in [UNIT_POINT, UNIT_UNSET, UNIT_POINT] {
            for n in [plain, nested, multiple] {
                doc.set_style(n, StyleKey::NumberOfLines, 2.0, unit);
            }
            doc.commit(390.0, 844.0);
            if unit == UNIT_UNSET {
                assert_eq!(height(multiple), full);
                assert!(height(b) > LINE_H);
            } else {
                assert_eq!(height(plain), 2.0 * LINE_H);
                assert_eq!(height(nested), height(plain));
                assert_eq!(height(multiple), height(plain));
                assert_eq!(height(a), 2.0 * LINE_H);
                assert_eq!(height(b), 0.0);
            }
        }
    }
}

#[test]
fn short_runs_on_one_row_leave_one_line_for_a_nested_run() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let group = el(&mut doc, root, Tag::Text, "box");
        doc.set_attr(group, "style", Some("-webkit-line-clamp:2"));
        let first = text_run(&mut doc, group, "one");
        let second = text_run(&mut doc, group, "two ");
        let span = el(&mut doc, group, Tag::Text, "");
        let end = text_run(&mut doc, span, "three four five six seven eight nine ten");
        doc.commit(390.0, 844.0);

        assert_eq!((*first).applied.frame.unwrap().y, (*second).applied.frame.unwrap().y);
        assert_eq!((*group).applied.frame.unwrap().h, 2.0 * LINE_H);
        assert_eq!((*end).applied.frame.unwrap().h, LINE_H);
        assert_eq!((*end).applied.text_meta.unwrap().max_lines, 1);

        doc.set_text(first, "a longer first run that fills the budget");
        doc.commit(390.0, 844.0);
        assert_eq!((*group).applied.frame.unwrap().h, 2.0 * LINE_H);
        assert_eq!((*end).applied.frame.unwrap().h, 0.0);

        doc.set_text(first, "one");
        doc.commit(390.0, 844.0);
        assert_eq!((*end).applied.frame.unwrap().h, LINE_H);
        assert_eq!((*end).applied.text_meta.unwrap().max_lines, 1);
    }
}

#[test]
fn paragraph_fallback_respects_pointer_events_and_the_edges_of_the_box() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let paragraph = el(&mut doc, root, Tag::Text, "box");
        let span = text_el(&mut doc, paragraph, Tag::Text, "", "Hi");
        text_run(&mut doc, paragraph, " there");
        doc.commit(390., 844.);
        // The span owns the first 20px. The remaining text and trailing space
        // fall back to the paragraph only when its own box accepts the hit.
        for (events, fallback) in [
            (0, paragraph),
            (1, std::ptr::null_mut()),
            (2, std::ptr::null_mut()),
        ] {
            (*paragraph).computed.inherited.pointer_events = events;
            assert_eq!(doc.hit_test(5., 10.), span);
            assert_eq!(doc.hit_test(20., 10.), fallback);
            assert_eq!(doc.hit_test(99., 10.), fallback);
            assert!(doc.hit_test(100., 10.).is_null());
        }
        (*paragraph).computed.inherited.pointer_events = 3;
        assert_eq!(doc.hit_test(5., 10.), paragraph);
    }
}

#[test]
fn wrapped_bold_span_shares_both_lines_and_only_hits_its_fragments() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        doc.dpr = 3.;
        let outer = el(&mut doc, root, Tag::Text, "box");
        doc.set_attr(outer, "style", Some("width:170px;white-space:normal"));
        text_run(&mut doc, outer, "Hello  ");
        let bold = text_el(&mut doc, outer, Tag::Text, "", "  a long bold phrase");
        doc.set_attr(bold, "style", Some("font-weight:700;color:red"));
        text_run(&mut doc, outer, " world");
        doc.commit(390.0, 844.0);

        // Exactly 17 advances fit "Hello a long bold". A flex item or a second
        // space would move "bold" off line one. Line two is "phrase world".
        assert_eq!((*outer).applied.frame.unwrap().h, 40.0);
        let host = &doc.host.views[&bake_host::MockViewId((*outer).view as usize)];
        let runs = &host.text_runs.as_ref().unwrap().runs;
        assert_eq!(runs.iter().map(|r| r.text.as_str()).collect::<Vec<_>>(), ["Hello ", "a long bold phrase", " world"]);
        assert_eq!((runs[1].weight, runs[1].argb), (700, 0xffff0000));
        for (x, y, target) in [(65., 10., bold), (165., 10., bold), (55., 30., bold),
                               (55., 10., outer), (75., 30., outer)] {
            assert_eq!(doc.hit_test(x, y), target, "hit at ({x}, {y})");
        }
        doc.set_text(bold, " new");
        doc.commit(390.0, 844.0);
        assert_eq!((*outer).applied.frame.unwrap().h, 20.0);
        assert_eq!(doc.hit_test(65., 10.), bold);
        assert_eq!(doc.hit_test(105., 10.), outer);
    }
}

#[test]
fn deeper_span_wins_on_both_open_and_closing_lines() {
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        let root = doc.root;
        let outer = el(&mut doc, root, Tag::Text, "box");
        let parent = el(&mut doc, outer, Tag::Text, "");
        text_run(&mut doc, parent, "Hi ");
        let inner = text_el(&mut doc, parent, Tag::Text, "", "my long text");
        text_run(&mut doc, parent, " end");
        doc.commit(390., 844.);
        assert_eq!(doc.hit_test(5., 10.), parent);
        assert_eq!(doc.hit_test(35., 10.), inner);
        assert_eq!(doc.hit_test(5., 30.), inner);
        assert_eq!(doc.hit_test(55., 30.), parent);
    }
}

#[test]
fn reflow_reuses_utf16_advances_without_reentering_the_host() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static CALLS: AtomicUsize = AtomicUsize::new(0);
    unsafe {
        let mut doc = make_doc(BASE_CSS);
        doc.run_advances = Some(|_, text, _, _, _, _, _| {
            CALLS.fetch_add(1, Ordering::Relaxed);
            Some(text.encode_utf16().map(|c| if (0xdc00..=0xdfff).contains(&c) { 0. } else { CHAR_W }).collect())
        });
        let root = doc.root;
        let paragraph = el(&mut doc, root, Tag::Text, "");
        doc.set_attr(paragraph, "style", Some("display:block;width:100%;white-space:normal"));
        text_run(&mut doc, paragraph, "🌄 ");
        let child = text_el(&mut doc, paragraph, Tag::Text, "", "two three");
        doc.commit(200., 480.);
        assert_eq!((*paragraph).applied.frame.unwrap().h, LINE_H);
        assert_eq!(CALLS.load(Ordering::Relaxed), 2);
        doc.commit(200., 480.);
        doc.commit(80., 480.);
        assert_eq!((*paragraph).applied.frame.unwrap().h, 2. * LINE_H);
        assert_eq!(doc.hit_test(5., 30.), child);
        assert_eq!(CALLS.load(Ordering::Relaxed), 2);
        doc.invalidate_font_metrics();
        doc.commit(80., 480.);
        assert_eq!(CALLS.load(Ordering::Relaxed), 4);
    }
}
