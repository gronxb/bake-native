//! Integration tests for `-webkit-line-clamp` and `text-overflow: ellipsis` propagation
//! through nested text descendants.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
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

static NEXT_VIEW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(1024);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, std::sync::atomic::Ordering::Relaxed) as *mut c_void
}

unsafe fn make_doc(css: &str) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure_fixed),
            font_metrics: Some(fixed_metrics),
            create_view: Some(create_view),
            ..HostCallbacks::default()
        },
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

        let div_plain = el(&mut doc, root, Tag::Div, "box clamp2");
        let run = text_run(&mut doc, div_plain, long);

        let div_span = el(&mut doc, root, Tag::Div, "box clamp2");
        let span = text_el(&mut doc, div_span, Tag::Span, "", long);

        let div_inline = el(&mut doc, root, Tag::Div, "box");
        doc.set_attr(
            div_inline,
            "style",
            Some("display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;"),
        );
        let span_inline = text_el(&mut doc, div_inline, Tag::Span, "", long);

        let div_unclamped = el(&mut doc, root, Tag::Div, "box");
        let _span_unclamped = text_el(&mut doc, div_unclamped, Tag::Span, "", long);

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
        let div1 = el(&mut doc, root, Tag::Div, "box clamp2");
        let s1 = el(&mut doc, div1, Tag::Span, "");
        let st1 = el(&mut doc, s1, Tag::Strong, "");
        let em1 = text_el(&mut doc, st1, Tag::Em, "", long);

        // <div><span><data-bake-text>long</data-bake-text></span></div>
        let div2 = el(&mut doc, root, Tag::Div, "box clamp2");
        let s2 = el(&mut doc, div2, Tag::Span, "");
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

        let div_single = el(&mut doc, root, Tag::Div, "box clamp2");
        let span = text_el(&mut doc, div_single, Tag::Span, "", long);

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

        let div_blk = el(&mut doc, root, Tag::Div, "box clamp2");
        let inner_blk = el(&mut doc, div_blk, Tag::Div, "inner-block");
        let span_in_blk = text_el(&mut doc, inner_blk, Tag::Span, "", long);

        let div_flex = el(&mut doc, root, Tag::Div, "box clamp2");
        let inner_flex = el(&mut doc, div_flex, Tag::Div, "inner-flex");
        let span_in_flex = text_el(&mut doc, inner_flex, Tag::Span, "", long);

        let div_none = el(&mut doc, root, Tag::Div, "box clamp2");
        let span_none = text_el(&mut doc, div_none, Tag::Span, "no-clamp", long);

        let div_atomic = el(&mut doc, root, Tag::Div, "box clamp2");
        let badge = text_el(&mut doc, div_atomic, Tag::Span, "badge", long);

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

        let div = el(&mut doc, root, Tag::Div, "truncate");
        let span = el(&mut doc, div, Tag::Span, "");
        let b = text_el(&mut doc, span, Tag::B, "", "A very long single line label inside nested inline tags");

        doc.commit(390.0, 844.0);

        assert_eq!((*b).computed.text_overflow, 1, "nested <b> must receive text-overflow: ellipsis");
        let meta = (*b).applied.text_meta.expect("b text_meta");
        assert_eq!(meta.text_overflow, 1);
        assert_eq!(meta.max_lines, 1);
        let f = (*b).applied.frame.expect("b frame");
        assert!(f.w <= 100.5, "nested truncated inline must clamp width to 100px, got {f:?}");
    }
}