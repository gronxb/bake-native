mod support;
use support::mock_doc;
use support::MockDoc as Doc;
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

unsafe fn new_doc(css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    unsafe {
        doc.hooks_mut().measure_text = Some(measure_fixed);
        doc.hooks_mut().font_metrics = Some(font_metrics_fixed);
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

#[test]
fn br_in_flex_container_is_blockified() {
    unsafe {
        let mut doc = new_doc(BASE_CSS);
        let root = doc.root;

        // <br> inside display: flex is a blockified flex item, NOT a line break -> 1 line (24px)
        let fx = el(&mut doc, root, Tag::Div, "fx");
        let s1 = el(&mut doc, fx, Tag::Span, "");
        doc.set_text(s1, "A");
        el(&mut doc, fx, Tag::Br, "");
        let s2 = el(&mut doc, fx, Tag::Span, "");
        doc.set_text(s2, "B");

        doc.commit(390.0, 2000.0);

        assert_eq!(frame_h(fx), 24.0, "<br> inside display: flex must not break line");
    }
}

#[test]
fn host_display_text_and_layout_dump_strip_trailing_preserved_newlines() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure_fixed);
        doc.hooks_mut().font_metrics = Some(font_metrics_fixed);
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
        let text = |n: *mut Node| &doc.host.views[&bake_host::MockViewId((*n).view as usize)].text_runs.as_ref().unwrap().runs[0].text;
        assert_eq!(text(pw1), "Hello");
        assert_eq!(text(pw2), "Hello\n");
        assert_eq!(text(pl1), "Hello");
        assert_eq!(text(pl2), "Hello\n");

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
