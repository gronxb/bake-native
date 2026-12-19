//! CSS Text 3 / Chromium Blink `<br>` and preserved-newline line-break layout tests.
//!
//! Guards against extra blank lines from:
//! - trailing `<br>` and `<br><br>` at the end of a block (`normal`, `pre-wrap`, `pre-line`, `pre`, `nowrap`)
//! - sole `<br>` and `<br><br>` in an empty block
//! - wrapped text in `white-space: pre-wrap` followed by `<br><br>` (with or without following text)
//! - explicit `\n` before `<br><br>` in `white-space: pre-wrap`
//! - mixed block + inline siblings (`anonymous_runs`) with `<br>`
//! - blockified `<br>` inside `display: flex`
//! - dynamic DOM mutations adding/removing `<br>` and text

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::tags::Tag;

unsafe extern "C" fn measure_fixed(
    _ctx: *mut std::ffi::c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let s = if utf8.is_null() || len == 0 {
        ""
    } else {
        unsafe { std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("") }
    };
    let char_w = font_size * 0.5;
    let line_h = (font_size * 1.25).ceil();
    let mut lines = 0usize;
    let mut widest = 0.0f32;
    // Simulate a host (like Android StaticLayout / iOS CoreText / GPUI fallback) that splits on
    // `\n` directly, verifying `bake-core` normalizes trailing newlines identically across hosts.
    for para in s.split('\n') {
        if para.is_empty() {
            lines += 1;
            continue;
        }
        let pw = (para.chars().count() as f32) * char_w;
        if max_w.is_finite() && max_w > 0.0 && pw > max_w {
            let mut cur = 0.0f32;
            let mut para_lines = 1usize;
            for (wi, word) in para.split(' ').enumerate() {
                let ww = (word.chars().count() as f32) * char_w;
                let sp = if wi > 0 && cur > 0.0 { char_w } else { 0.0 };
                if cur > 0.0 && cur + sp + ww > max_w {
                    para_lines += 1;
                    cur = ww;
                } else {
                    cur += sp + ww;
                }
            }
            lines += para_lines;
            widest = widest.max(max_w);
        } else {
            lines += 1;
            widest = widest.max(pw);
        }
    }
    let clamped = if max_lines > 0 { lines.max(1).min(max_lines as usize) } else { lines.max(1) };
    unsafe {
        *out_w = if max_w.is_finite() && max_w > 0.0 { widest.min(max_w) } else { widest };
        *out_h = (clamped as f32) * line_h;
    }
}

unsafe extern "C" fn font_metrics_fixed(
    _ctx: *mut std::ffi::c_void,
    font_size: f32,
    _weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal: *mut f32,
) -> u8 {
    let lh = (font_size * 1.25).ceil();
    let asc = (font_size * 0.85).round();
    unsafe {
        *out_ascent = asc;
        *out_descent = (lh - asc).max(1.0);
        *out_normal = lh;
    }
    1
}

unsafe extern "C" fn create_view(_ctx: *mut std::ffi::c_void, _kind: u32) -> *mut std::ffi::c_void {
    1usize as *mut std::ffi::c_void
}

unsafe fn new_doc(css: &str, supports_inline_fragments: bool) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure_fixed),
            font_metrics: Some(font_metrics_fixed),
            create_view: Some(create_view),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    doc.supports_inline_fragments = supports_inline_fragments;
    unsafe {
        doc.set_stylesheet("test", css);
    }
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, kind: Tag, class: &str) -> *mut Node {
    unsafe {
        let n = doc.create_node(kind);
        if !class.is_empty() {
            doc.set_attr(n, "class", Some(class));
        }
        doc.insert_node(parent, n, std::ptr::null_mut());
        n
    }
}

unsafe fn text_run(doc: &mut Doc, parent: *mut Node, content: &str) -> *mut Node {
    unsafe {
        let n = doc.create_node(Tag::Text);
        doc.set_attr(n, "data-bake-text", Some("1"));
        doc.set_text(n, content);
        doc.insert_node(parent, n, std::ptr::null_mut());
        n
    }
}

unsafe fn frame_h(n: *mut Node) -> f32 {
    unsafe { (*n).applied.frame.expect("node frame").h }
}

const BASE_CSS: &str = "
body { margin: 0; font-size: 16px; line-height: 24px; }
.p { margin: 0; width: 200px; font-size: 16px; line-height: 24px; }
.pw { white-space: pre-wrap; }
.pl { white-space: pre-line; }
.pre { white-space: pre; }
.nw { white-space: nowrap; }
.blk { height: 24px; }
.fx { display: flex; font-size: 16px; line-height: 24px; }
";

const WRAPPED_TEXT: &str = "This is a long sentence that wraps onto multiple lines cleanly";

#[test]
fn br_normal_white_space_matches_chromium_in_both_ifc_and_taffy_modes() {
    for supports_ifc in [false, true] {
        unsafe {
            let mut doc = new_doc(BASE_CSS, supports_ifc);
            let root = doc.root;

            // <p>Hello</p> -> 1 line (24px)
            let p_base = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_base, "Hello");

            // <p>Hello<br /></p> -> 1 line (24px)
            let p_br1 = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_br1, "Hello");
            el(&mut doc, p_br1, Tag::Br, "");

            // <p>Hello<br /><br /></p> -> 2 lines (48px), NOT 3!
            let p_br2 = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_br2, "Hello");
            el(&mut doc, p_br2, Tag::Br, "");
            el(&mut doc, p_br2, Tag::Br, "");

            // <p><br /></p> -> 1 line (24px)
            let p_sole1 = el(&mut doc, root, Tag::P, "p");
            el(&mut doc, p_sole1, Tag::Br, "");

            // <p><br /><br /></p> -> 2 lines (48px)
            let p_sole2 = el(&mut doc, root, Tag::P, "p");
            el(&mut doc, p_sole2, Tag::Br, "");
            el(&mut doc, p_sole2, Tag::Br, "");

            // <p>Hello<br />World</p> -> 2 lines (48px)
            let p_mid1 = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_mid1, "Hello");
            el(&mut doc, p_mid1, Tag::Br, "");
            text_run(&mut doc, p_mid1, "World");

            // <p>Hello<br /><br />World</p> -> 3 lines (72px)
            let p_mid2 = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_mid2, "Hello");
            el(&mut doc, p_mid2, Tag::Br, "");
            el(&mut doc, p_mid2, Tag::Br, "");
            text_run(&mut doc, p_mid2, "World");

            // <p>Hello<br />   </p> -> trailing collapsible whitespace drops -> 1 line (24px)
            let p_ws_after = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_ws_after, "Hello");
            el(&mut doc, p_ws_after, Tag::Br, "");
            text_run(&mut doc, p_ws_after, "   ");

            // Wrapped text in normal white-space + trailing <br> / <br><br> / <br><br>Next
            let p_wrap = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_wrap, WRAPPED_TEXT);

            let p_wrap_br1 = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_wrap_br1, WRAPPED_TEXT);
            el(&mut doc, p_wrap_br1, Tag::Br, "");

            let p_wrap_br2 = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_wrap_br2, WRAPPED_TEXT);
            el(&mut doc, p_wrap_br2, Tag::Br, "");
            el(&mut doc, p_wrap_br2, Tag::Br, "");

            let p_wrap_br2_next = el(&mut doc, root, Tag::P, "p");
            text_run(&mut doc, p_wrap_br2_next, WRAPPED_TEXT);
            el(&mut doc, p_wrap_br2_next, Tag::Br, "");
            el(&mut doc, p_wrap_br2_next, Tag::Br, "");
            text_run(&mut doc, p_wrap_br2_next, "Next");

            doc.commit(390.0, 1200.0);

            assert_eq!(frame_h(p_base), 24.0, "ifc={supports_ifc} <p>Hello</p>");
            assert_eq!(frame_h(p_br1), 24.0, "ifc={supports_ifc} <p>Hello<br /></p>");
            assert_eq!(frame_h(p_br2), 48.0, "ifc={supports_ifc} <p>Hello<br /><br /></p>");
            assert_eq!(frame_h(p_sole1), 24.0, "ifc={supports_ifc} <p><br /></p>");
            assert_eq!(frame_h(p_sole2), 48.0, "ifc={supports_ifc} <p><br /><br /></p>");
            assert_eq!(frame_h(p_mid1), 48.0, "ifc={supports_ifc} <p>Hello<br />World</p>");
            assert_eq!(frame_h(p_mid2), 72.0, "ifc={supports_ifc} <p>Hello<br /><br />World</p>");
            assert_eq!(frame_h(p_ws_after), 24.0, "ifc={supports_ifc} <p>Hello<br />   </p>");

            let wrap_h = frame_h(p_wrap);
            assert!(wrap_h >= 48.0, "ifc={supports_ifc} wrapped baseline must be >= 2 lines, got {wrap_h}");
            assert_eq!(frame_h(p_wrap_br1), wrap_h, "ifc={supports_ifc} wrapped + trailing <br>");
            assert_eq!(frame_h(p_wrap_br2), wrap_h + 24.0, "ifc={supports_ifc} wrapped + trailing <br><br>");
            assert_eq!(
                frame_h(p_wrap_br2_next),
                wrap_h + 48.0,
                "ifc={supports_ifc} wrapped + <br><br>Next"
            );
        }
    }
}

#[test]
fn br_and_newlines_in_pre_wrap_pre_line_pre_and_nowrap_match_chromium() {
    for supports_ifc in [false, true] {
        unsafe {
            let mut doc = new_doc(BASE_CSS, supports_ifc);
            let root = doc.root;

            // Wrapped text in pre-wrap + <br>, <br><br>, <br><br>Next
            let pw_base = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_base, WRAPPED_TEXT);

            let pw_br1 = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_br1, WRAPPED_TEXT);
            el(&mut doc, pw_br1, Tag::Br, "");

            let pw_br2 = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_br2, WRAPPED_TEXT);
            el(&mut doc, pw_br2, Tag::Br, "");
            el(&mut doc, pw_br2, Tag::Br, "");

            let pw_br2_next = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_br2_next, WRAPPED_TEXT);
            el(&mut doc, pw_br2_next, Tag::Br, "");
            el(&mut doc, pw_br2_next, Tag::Br, "");
            text_run(&mut doc, pw_br2_next, "Next");

            // Explicit \n in pre-wrap: standalone, double, and before <br><br>
            let pw_nl1 = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_nl1, "Hello\n");

            let pw_nl2 = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_nl2, "Hello\n\n");

            let pw_nl_br1 = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_nl_br1, "Hello\n");
            el(&mut doc, pw_nl_br1, Tag::Br, "");

            let pw_nl_br2 = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_nl_br2, "Hello\n");
            el(&mut doc, pw_nl_br2, Tag::Br, "");
            el(&mut doc, pw_nl_br2, Tag::Br, "");

            let pw_nl_br2_next = el(&mut doc, root, Tag::P, "p pw");
            text_run(&mut doc, pw_nl_br2_next, "Hello\n");
            el(&mut doc, pw_nl_br2_next, Tag::Br, "");
            el(&mut doc, pw_nl_br2_next, Tag::Br, "");
            text_run(&mut doc, pw_nl_br2_next, "Next");

            let pw_wrap_nl_br2_next = el(&mut doc, root, Tag::P, "p pw");
            let wrap_with_nl = format!("{WRAPPED_TEXT}\n");
            text_run(&mut doc, pw_wrap_nl_br2_next, &wrap_with_nl);
            el(&mut doc, pw_wrap_nl_br2_next, Tag::Br, "");
            el(&mut doc, pw_wrap_nl_br2_next, Tag::Br, "");
            text_run(&mut doc, pw_wrap_nl_br2_next, "Next");

            // pre-line, pre, nowrap with <br>
            let pl_br1 = el(&mut doc, root, Tag::P, "p pl");
            text_run(&mut doc, pl_br1, "Hello");
            el(&mut doc, pl_br1, Tag::Br, "");

            let pl_br2 = el(&mut doc, root, Tag::P, "p pl");
            text_run(&mut doc, pl_br2, "Hello");
            el(&mut doc, pl_br2, Tag::Br, "");
            el(&mut doc, pl_br2, Tag::Br, "");

            let pre_br1 = el(&mut doc, root, Tag::P, "p pre");
            text_run(&mut doc, pre_br1, "Hello");
            el(&mut doc, pre_br1, Tag::Br, "");

            let pre_mid = el(&mut doc, root, Tag::P, "p pre");
            text_run(&mut doc, pre_mid, "Hello");
            el(&mut doc, pre_mid, Tag::Br, "");
            text_run(&mut doc, pre_mid, "World");

            let nw_br1 = el(&mut doc, root, Tag::P, "p nw");
            text_run(&mut doc, nw_br1, "Hello");
            el(&mut doc, nw_br1, Tag::Br, "");

            let nw_mid = el(&mut doc, root, Tag::P, "p nw");
            text_run(&mut doc, nw_mid, "Hello");
            el(&mut doc, nw_mid, Tag::Br, "");
            text_run(&mut doc, nw_mid, "World");

            doc.commit(390.0, 2000.0);

            let wrap_h = frame_h(pw_base);
            assert!(wrap_h >= 48.0, "ifc={supports_ifc} pre-wrap baseline >= 2 lines, got {wrap_h}");
            assert_eq!(frame_h(pw_br1), wrap_h, "ifc={supports_ifc} pre-wrap wrapped + <br>");
            assert_eq!(frame_h(pw_br2), wrap_h + 24.0, "ifc={supports_ifc} pre-wrap wrapped + <br><br>");
            assert_eq!(
                frame_h(pw_br2_next),
                wrap_h + 48.0,
                "ifc={supports_ifc} pre-wrap wrapped + <br><br>Next"
            );

            assert_eq!(frame_h(pw_nl1), 24.0, "ifc={supports_ifc} pre-wrap Hello\\n");
            assert_eq!(frame_h(pw_nl2), 48.0, "ifc={supports_ifc} pre-wrap Hello\\n\\n");
            assert_eq!(frame_h(pw_nl_br1), 48.0, "ifc={supports_ifc} pre-wrap Hello\\n<br>");
            assert_eq!(frame_h(pw_nl_br2), 72.0, "ifc={supports_ifc} pre-wrap Hello\\n<br><br>");
            assert_eq!(
                frame_h(pw_nl_br2_next),
                96.0,
                "ifc={supports_ifc} pre-wrap Hello\\n<br><br>Next"
            );
            assert_eq!(
                frame_h(pw_wrap_nl_br2_next),
                wrap_h + 72.0,
                "ifc={supports_ifc} pre-wrap wrapped\\n<br><br>Next"
            );

            assert_eq!(frame_h(pl_br1), 24.0, "ifc={supports_ifc} pre-line Hello<br>");
            assert_eq!(frame_h(pl_br2), 48.0, "ifc={supports_ifc} pre-line Hello<br><br>");
            assert_eq!(frame_h(pre_br1), 24.0, "ifc={supports_ifc} pre Hello<br>");
            assert_eq!(frame_h(pre_mid), 48.0, "ifc={supports_ifc} pre Hello<br>World");
            assert_eq!(frame_h(nw_br1), 24.0, "ifc={supports_ifc} nowrap Hello<br>");
            assert_eq!(frame_h(nw_mid), 48.0, "ifc={supports_ifc} nowrap Hello<br>World");
        }
    }
}

#[test]
fn br_in_mixed_block_inline_and_flex_containers_and_dynamic_mutations() {
    unsafe {
        let mut doc = new_doc(BASE_CSS, true);
        let root = doc.root;

        // Mixed block + inline with trailing <br>, <br><br>, and wrapped + <br><br>Next
        let m_base = el(&mut doc, root, Tag::Div, "p");
        el(&mut doc, m_base, Tag::Div, "blk");
        text_run(&mut doc, m_base, WRAPPED_TEXT);

        let m_br1 = el(&mut doc, root, Tag::Div, "p");
        el(&mut doc, m_br1, Tag::Div, "blk");
        text_run(&mut doc, m_br1, "Hello");
        el(&mut doc, m_br1, Tag::Br, "");

        let m_br2 = el(&mut doc, root, Tag::Div, "p");
        el(&mut doc, m_br2, Tag::Div, "blk");
        text_run(&mut doc, m_br2, "Hello");
        el(&mut doc, m_br2, Tag::Br, "");
        el(&mut doc, m_br2, Tag::Br, "");

        let m_wrap_br1 = el(&mut doc, root, Tag::Div, "p");
        el(&mut doc, m_wrap_br1, Tag::Div, "blk");
        text_run(&mut doc, m_wrap_br1, WRAPPED_TEXT);
        el(&mut doc, m_wrap_br1, Tag::Br, "");

        let m_wrap_br2_next = el(&mut doc, root, Tag::Div, "p");
        el(&mut doc, m_wrap_br2_next, Tag::Div, "blk");
        text_run(&mut doc, m_wrap_br2_next, WRAPPED_TEXT);
        el(&mut doc, m_wrap_br2_next, Tag::Br, "");
        el(&mut doc, m_wrap_br2_next, Tag::Br, "");
        text_run(&mut doc, m_wrap_br2_next, "Next");

        // <br> inside display: flex is a blockified flex item, NOT a line break -> 1 line (24px)
        let fx = el(&mut doc, root, Tag::Div, "fx");
        let s1 = el(&mut doc, fx, Tag::Span, "");
        doc.set_text(s1, "A");
        el(&mut doc, fx, Tag::Br, "");
        let s2 = el(&mut doc, fx, Tag::Span, "");
        doc.set_text(s2, "B");

        // Dynamic mutation container
        let dyn_p = el(&mut doc, root, Tag::P, "p");
        let dyn_t = text_run(&mut doc, dyn_p, "Hello");

        // Dynamic pre-wrap newline mutation container
        let dyn_pw = el(&mut doc, root, Tag::P, "p pw");
        let dyn_pw_t = text_run(&mut doc, dyn_pw, "Hello");
        el(&mut doc, dyn_pw, Tag::Br, "");

        doc.commit(390.0, 2000.0);

        let mixed_wrap_h = frame_h(m_base);
        assert_eq!(frame_h(m_br1), 48.0, "mixed block + Hello<br>");
        assert_eq!(frame_h(m_br2), 72.0, "mixed block + Hello<br><br>");
        assert_eq!(frame_h(m_wrap_br1), mixed_wrap_h, "mixed block + wrapped<br>");
        assert_eq!(frame_h(m_wrap_br2_next), mixed_wrap_h + 48.0, "mixed block + wrapped<br><br>Next");
        assert_eq!(frame_h(fx), 24.0, "<br> inside display: flex must not break line");
        assert_eq!(frame_h(dyn_p), 24.0, "initial <p>Hello</p>");
        assert_eq!(frame_h(dyn_pw), 24.0, "initial pre-wrap Hello<br>");

        // Append trailing <br> -> stays 24px
        let br1 = el(&mut doc, dyn_p, Tag::Br, "");
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_p), 24.0, "after appending 1st <br>");

        // Append 2nd <br> -> 48px
        let br2 = el(&mut doc, dyn_p, Tag::Br, "");
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_p), 48.0, "after appending 2nd <br>");

        // Append text after <br><br> -> 72px
        let after = text_run(&mut doc, dyn_p, "World");
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_p), 72.0, "after appending World");

        // Remove text + 2nd <br> -> back to 24px
        doc.remove_node(dyn_p, after);
        doc.remove_node(dyn_p, br2);
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_p), 24.0, "after removing World and 2nd <br>");

        // Remove 1st <br> and change text -> still 24px
        doc.remove_node(dyn_p, br1);
        doc.set_text(dyn_t, "Updated");
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_p), 24.0, "after removing 1st <br>");

        // Mutate pre-wrap text before <br> to end with \n -> grows from 24px to 48px, then back
        doc.set_text(dyn_pw_t, "Hello\n");
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_pw), 48.0, "pre-wrap Hello\\n<br>");
        doc.set_text(dyn_pw_t, "Hello");
        doc.commit(390.0, 2000.0);
        assert_eq!(frame_h(dyn_pw), 24.0, "pre-wrap reverted to Hello<br>");
    }
}

#[test]
fn pre_and_nowrap_with_br_and_explicit_or_min_height_do_not_stretch_line_zero() {
    unsafe {
        let mut doc = new_doc(
            "body { margin: 0; font-size: 16px; line-height: 24px; }
             .p { margin: 0; width: 200px; font-size: 16px; line-height: 24px; }
             .pre { white-space: pre; }
             .nw { white-space: nowrap; }
             .h100 { height: 100px; }
             .mh100 { min-height: 100px; }",
            true,
        );
        let root = doc.root;

        let mut cases = Vec::new();
        for cls in ["p pre h100", "p pre mh100", "p nw h100", "p nw mh100"] {
            let p = el(&mut doc, root, Tag::P, cls);
            let a = text_run(&mut doc, p, "LineA");
            el(&mut doc, p, Tag::Br, "");
            let b = text_run(&mut doc, p, "LineB");
            cases.push((cls, p, a, b));
        }

        doc.commit(390.0, 1200.0);

        for (cls, p, a, b) in cases {
            let pf = (*p).applied.frame.expect("p frame");
            let af = (*a).applied.frame.expect("a frame");
            let bf = (*b).applied.frame.expect("b frame");
            assert_eq!(pf.h, 100.0, "{cls}: container keeps 100px height");
            assert!(
                ((bf.y - af.y) - 24.0).abs() < 0.5,
                "{cls}: line 1 must sit directly 1 line (24px) below line 0, not stretched to 100px: a={af:?}, b={bf:?}"
            );
        }
    }
}

#[test]
fn trailing_whitespace_span_after_br_is_zeroed_in_unclamped_ifc() {
    unsafe {
        let mut doc = new_doc(
            "body { margin: 0; font-size: 16px; line-height: 24px; }
             .p { margin: 0; width: 200px; font-size: 16px; line-height: 24px; }
             .red { background: red; }",
            true,
        );
        let root = doc.root;

        let p = el(&mut doc, root, Tag::P, "p");
        text_run(&mut doc, p, "Hello");
        el(&mut doc, p, Tag::Br, "");
        let red_span = el(&mut doc, p, Tag::Span, "red");
        let ws = text_run(&mut doc, red_span, "   ");

        doc.commit(390.0, 800.0);

        assert_eq!(frame_h(p), 24.0, "<p>Hello<br /><span class=red>   </span></p> must be 1 line");
        let span_frame = (*red_span).applied.frame.expect("span frame");
        assert_eq!(
            (span_frame.w, span_frame.h),
            (0.0, 0.0),
            "omitted trailing whitespace span must be zeroed to 0x0, got {span_frame:?}"
        );
        let ws_frame = (*ws).applied.frame.expect("ws frame");
        assert_eq!(
            (ws_frame.w, ws_frame.h),
            (0.0, 0.0),
            "omitted trailing whitespace text node must be zeroed to 0x0, got {ws_frame:?}"
        );
    }
}

#[test]
fn host_display_text_and_layout_dump_strip_trailing_preserved_newlines() {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct CaptureCtx {
        next_view: AtomicUsize,
        texts: std::sync::Mutex<HashMap<usize, String>>,
    }

    unsafe extern "C" fn capture_create_view(ctx: *mut c_void, _kind: u32) -> *mut c_void {
        let c = unsafe { &*(ctx as *const CaptureCtx) };
        c.next_view.fetch_add(1, Ordering::Relaxed) as *mut c_void
    }

    unsafe extern "C" fn capture_set_text(
        ctx: *mut c_void,
        view: *mut c_void,
        utf8: *const u8,
        len: usize,
        _meta: *const bake_core::style::AppliedTextMeta,
    ) {
        let c = unsafe { &*(ctx as *const CaptureCtx) };
        let s = if utf8.is_null() || len == 0 {
            String::new()
        } else {
            let bytes = unsafe { std::slice::from_raw_parts(utf8, len) };
            String::from_utf8_lossy(bytes).into_owned()
        };
        c.texts.lock().unwrap().insert(view as usize, s);
    }

    unsafe {
        let cap = Box::new(CaptureCtx {
            next_view: AtomicUsize::new(1),
            texts: std::sync::Mutex::new(HashMap::new()),
        });
        let cap_ptr = &*cap as *const CaptureCtx as *mut c_void;
        let mut doc = Doc::new(
            HostCallbacks {
                ctx: cap_ptr,
                measure_text: Some(measure_fixed),
                font_metrics: Some(font_metrics_fixed),
                create_view: Some(capture_create_view),
                set_text: Some(capture_set_text),
                ..HostCallbacks::default()
            },
            std::ptr::null_mut(),
        );
        doc.supports_inline_fragments = true;
        doc.set_stylesheet(
            "test",
            "body { margin: 0; font-size: 16px; line-height: 24px; }
             .p { margin: 0; width: 200px; font-size: 16px; line-height: 24px; }
             .pw { white-space: pre-wrap; }
             .pl { white-space: pre-line; }",
        );

        let root = doc.root;
        let pw1 = el(&mut doc, root, Tag::P, "p pw");
        doc.set_attr(pw1, "id", Some("pw1"));
        doc.set_text(pw1, "Hello\n");

        let pw2 = el(&mut doc, root, Tag::P, "p pw");
        doc.set_attr(pw2, "id", Some("pw2"));
        doc.set_text(pw2, "Hello\n\n");

        let pl1 = el(&mut doc, root, Tag::P, "p pl");
        doc.set_attr(pl1, "id", Some("pl1"));
        doc.set_text(pl1, "Hello\n   ");

        let pl2 = el(&mut doc, root, Tag::P, "p pl");
        doc.set_attr(pl2, "id", Some("pl2"));
        doc.set_text(pl2, "Hello\n\n");

        doc.commit(390.0, 800.0);

        // DOM node.text stays untouched for textContent / a11y
        assert_eq!((*pw1).text.as_deref(), Some("Hello\n"));
        assert_eq!((*pw2).text.as_deref(), Some("Hello\n\n"));
        assert_eq!((*pl1).text.as_deref(), Some("Hello\n   "));
        assert_eq!((*pl2).text.as_deref(), Some("Hello\n\n"));

        // Host display text strips one trailing hard break (and pre-line tail spaces/tabs)
        let texts = cap.texts.lock().unwrap();
        assert_eq!(texts.get(&((*pw1).view as usize)).map(String::as_str), Some("Hello"));
        assert_eq!(texts.get(&((*pw2).view as usize)).map(String::as_str), Some("Hello\n"));
        assert_eq!(texts.get(&((*pl1).view as usize)).map(String::as_str), Some("Hello"));
        assert_eq!(texts.get(&((*pl2).view as usize)).map(String::as_str), Some("Hello\n"));

        // Layout dump line counts match text_measure (1, 2, 1, 2)
        let dump = doc.layout_dump_json();
        let lines_for_path = |path: &str| -> u32 {
            let needle = format!("\"path\":\"{path}\"");
            let pos = dump.find(&needle).unwrap_or_else(|| panic!("missing path {path} in {dump}"));
            let slice = &dump[pos..];
            let lp = slice.find("\"lines\":").expect("lines field") + "\"lines\":".len();
            let digits: String = slice[lp..].chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse().expect("parse lines")
        };
        assert_eq!(lines_for_path("0"), 1, "layout_dump pre-wrap Hello\\n");
        assert_eq!(lines_for_path("1"), 2, "layout_dump pre-wrap Hello\\n\\n");
        assert_eq!(lines_for_path("2"), 1, "layout_dump pre-line Hello\\n   ");
        assert_eq!(lines_for_path("3"), 2, "layout_dump pre-line Hello\\n\\n");
    }
}
