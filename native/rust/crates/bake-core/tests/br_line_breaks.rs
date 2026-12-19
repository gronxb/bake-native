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
