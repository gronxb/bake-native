//! Integration tests for CSS 2.2 §10.8.1 `vertical-align: middle` (and sibling `vertical-align`
//! values) on:
//! - non-leaf atomic inline boxes containing `<svg>` (`inline-block`, `inline-flex`) on single-line
//!   and wrapped multi-line paragraphs,
//! - atomic boxes and `<svg>` elements following text that wraps onto 2+ lines (`inline_ifc`),
//! - mixed block+inline containers (`anonymous_runs`) and `overflow: auto` / `overflow: hidden`,
//! - inline `style="vertical-align: middle"` parity with stylesheet rules.

use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::tags::Tag;

unsafe extern "C" fn measure_fixed(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    _font_size: f32,
    _weight: u16,
    _max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    unsafe {
        let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
        let w = (s.chars().count() as f32) * 8.0;
        if max_w.is_finite() && w > max_w && max_w > 0.0 {
            let lines = (w / max_w).ceil().max(1.0);
            *out_w = max_w;
            *out_h = lines * 24.0;
        } else {
            *out_w = w;
            *out_h = 24.0;
        }
    }
}

unsafe extern "C" fn fixed_metrics(
    _ctx: *mut c_void,
    font_size: f32,
    _weight: u16,
    out_asc: *mut f32,
    out_desc: *mut f32,
    out_nlh: *mut f32,
) -> u8 {
    // 16px: ascent=14, descent=4, normal_line_height=18 -> in line-height 24px:
    // half_leading_above(6) = 3 -> baseline_in(24) = 17, half_x_height = 4.
    let scale = font_size / 16.0;
    unsafe {
        *out_asc = (14.0 * scale).round();
        *out_desc = (4.0 * scale).round();
        *out_nlh = (18.0 * scale).round();
    }
    1
}

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    1usize as *mut c_void
}

unsafe fn new_doc(css: &str, inline_fragments: bool) -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure_fixed),
            font_metrics: Some(fixed_metrics),
            create_view: Some(create_view),
            ..Default::default()
        },
        std::ptr::null_mut(),
    );
    doc.supports_inline_fragments = inline_fragments;
    unsafe {
        doc.set_stylesheet("test", css);
    }
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    unsafe {
        let n = doc.create_node(tag);
        if !class.is_empty() {
            doc.set_attr(n, "class", Some(class));
        }
        doc.insert_node(parent, n, std::ptr::null_mut());
        n
    }
}

unsafe fn text_run(doc: &mut Doc, parent: *mut Node, s: &str) -> *mut Node {
    unsafe {
        let n = doc.create_node(Tag::Text);
        doc.set_attr(n, "data-bake-text", Some("1"));
        doc.set_text(n, s);
        doc.insert_node(parent, n, std::ptr::null_mut());
        n
    }
}

unsafe fn svg_child(doc: &mut Doc, parent: *mut Node, w: &str, h: &str, class: &str) -> *mut Node {
    unsafe {
        let s = el(doc, parent, Tag::Svg, class);
        doc.set_attr(s, "width", Some(w));
        doc.set_attr(s, "height", Some(h));
        let payload = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><circle cx="8" cy="8" r="6"/></svg>"#
        );
        doc.set_custom_payload(s, &payload);
        s
    }
}

/// Single-line paragraph: `inline-block` and `inline-flex` wrappers containing an `<svg>` (non-leaf
/// Taffy nodes) must apply CSS 2.2 §10.8.1 `vertical-align: middle` (`y = baseline - x_height/2 - h/2`),
/// sitting distinctly lower than `vertical-align: baseline`.
#[test]
fn single_line_svg_wrapper_inline_block_and_inline_flex_honor_vertical_align_middle() {
    unsafe {
        let mut doc = new_doc(
            "body, p { margin: 0 }
             .p { width: 320px; font-size: 16px; line-height: 24px }
             .iblk { display: inline-block; width: 16px; height: 16px }
             .ifx { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px }
             .base { vertical-align: baseline }
             .mid { vertical-align: middle }",
            true,
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::P, "p");
        let _lbl = text_run(&mut doc, p, "Label ");

        let iblk_base = el(&mut doc, p, Tag::Span, "iblk base");
        let _svg1 = svg_child(&mut doc, iblk_base, "16", "16", "");

        let iblk_mid = el(&mut doc, p, Tag::Span, "iblk mid");
        let _svg2 = svg_child(&mut doc, iblk_mid, "16", "16", "");

        let ifx_base = el(&mut doc, p, Tag::Span, "ifx base");
        let _svg3 = svg_child(&mut doc, ifx_base, "14", "14", "");

        let ifx_mid = el(&mut doc, p, Tag::Span, "ifx mid");
        let _svg4 = svg_child(&mut doc, ifx_mid, "14", "14", "");

        let plain_svg_base = svg_child(&mut doc, p, "16", "16", "base");
        let plain_svg_mid = svg_child(&mut doc, p, "16", "16", "mid");

        doc.commit(390.0, 844.0);

        // Parent line baseline = 17.0, half_x_height = 4.0 -> 16px middle box top = 17 - 4 - 8 = 5.0.
        // Baseline 16px box top = 17 - 16 = 1.0 (inline-flex with centered 14px svg: baseline 15 -> y = 2.0).
        let f_iblk_base = (*iblk_base).applied.frame.unwrap();
        let f_iblk_mid = (*iblk_mid).applied.frame.unwrap();
        let f_ifx_base = (*ifx_base).applied.frame.unwrap();
        let f_ifx_mid = (*ifx_mid).applied.frame.unwrap();
        let f_svg_base = (*plain_svg_base).applied.frame.unwrap();
        let f_svg_mid = (*plain_svg_mid).applied.frame.unwrap();

        assert!((f_iblk_base.y - 1.0).abs() < 0.05, "iblk baseline y expected 1.0, got {f_iblk_base:?}");
        assert!((f_iblk_mid.y - 5.0).abs() < 0.05, "iblk middle y expected 5.0, got {f_iblk_mid:?}");
        assert!(f_iblk_mid.y > f_iblk_base.y + 3.5);

        assert!((f_ifx_base.y - 2.0).abs() < 0.05, "ifx baseline y expected 2.0, got {f_ifx_base:?}");
        assert!((f_ifx_mid.y - 5.0).abs() < 0.05, "ifx middle y expected 5.0, got {f_ifx_mid:?}");
        assert!(f_ifx_mid.y > f_ifx_base.y + 2.5);

        assert!((f_svg_base.y - 1.0).abs() < 0.05, "plain svg baseline y expected 1.0, got {f_svg_base:?}");
        assert!((f_svg_mid.y - 5.0).abs() < 0.05, "plain svg middle y expected 5.0, got {f_svg_mid:?}");
    }
}

/// Multi-line wrapped paragraph (`inline_ifc`): boxes and `<svg>` wrappers following text that
/// wraps onto line 2 must sit on line 2 AND honor `vertical-align: middle` (plus `top`, `bottom`,
/// `text-top`, `text-bottom`, `sub`, `super`) instead of collapsing back to `baseline`.
#[test]
fn wrapped_multiline_paragraph_honors_vertical_align_middle_and_siblings() {
    unsafe {
        let mut doc = new_doc(
            "body, p { margin: 0 }
             .p { width: 160px; font-size: 16px; line-height: 24px }
             .iblk { display: inline-block; width: 16px; height: 16px }
             .ifx { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px }
             .base { vertical-align: baseline }
             .mid { vertical-align: middle }
             .top { vertical-align: top }
             .bot { vertical-align: bottom }
             .tt { vertical-align: text-top }
             .tb { vertical-align: text-bottom }
             .sub { vertical-align: sub; font-size: 12px }
             .sup { vertical-align: super; font-size: 12px }",
            true,
        );
        let root = doc.root;

        // Paragraph 1: wrapped 2-line text + baseline vs middle <svg> inline-block wrappers
        let p_base = el(&mut doc, root, Tag::P, "p");
        let _ = text_run(&mut doc, p_base, "Long wrapped sentence on two ");
        let wrap_base = el(&mut doc, p_base, Tag::Span, "iblk base");
        let _ = svg_child(&mut doc, wrap_base, "16", "16", "");

        let p_mid = el(&mut doc, root, Tag::P, "p");
        let _ = text_run(&mut doc, p_mid, "Long wrapped sentence on two ");
        let wrap_mid = el(&mut doc, p_mid, Tag::Span, "iblk mid");
        let _ = svg_child(&mut doc, wrap_mid, "16", "16", "");

        // Paragraph 2: wrapped 2-line text + inline-flex <svg> wrapper + plain <svg> + top/bottom/text-top/text-bottom
        // Line 1: "Long wrapped second " (20*8=160px); Line 2: "line " (5*8=40px) + 6*16px = 136px <= 160px.
        let p_all = el(&mut doc, root, Tag::P, "p");
        let _ = text_run(&mut doc, p_all, "Long wrapped second line ");
        let wrap_ifx_mid = el(&mut doc, p_all, Tag::Span, "ifx mid");
        let _ = svg_child(&mut doc, wrap_ifx_mid, "14", "14", "");
        let wrap_svg_mid = svg_child(&mut doc, p_all, "16", "16", "mid");
        let wrap_top = el(&mut doc, p_all, Tag::Span, "iblk top");
        let wrap_bot = el(&mut doc, p_all, Tag::Span, "iblk bot");
        let wrap_tt = el(&mut doc, p_all, Tag::Span, "iblk tt");
        let wrap_tb = el(&mut doc, p_all, Tag::Span, "iblk tb");

        // Paragraph 3: wrapped 2-line text + sub / super spans on line 2
        let p_ss = el(&mut doc, root, Tag::P, "p");
        let _ = text_run(&mut doc, p_ss, "Long wrapped formula H");
        let span_sub = el(&mut doc, p_ss, Tag::Span, "sub");
        doc.set_text(span_sub, "2");
        let span_sup = el(&mut doc, p_ss, Tag::Span, "sup");
        doc.set_text(span_sup, "2");

        doc.commit(390.0, 844.0);

        // Line 1 occupies y=[0, 24), line 2 occupies y=[24, 48) with baseline = 24 + 17 = 41.
        let fb = (*wrap_base).applied.frame.unwrap();
        let fm = (*wrap_mid).applied.frame.unwrap();
        assert!((fb.y - 25.0).abs() < 0.05, "line-2 baseline box expected y=25.0, got {fb:?}");
        assert!((fm.y - 29.0).abs() < 0.05, "line-2 middle box expected y=29.0, got {fm:?}");
        assert!(fm.y > fb.y + 3.5);

        let f_ifx = (*wrap_ifx_mid).applied.frame.unwrap();
        let f_svg = (*wrap_svg_mid).applied.frame.unwrap();
        let f_top = (*wrap_top).applied.frame.unwrap();
        let f_bot = (*wrap_bot).applied.frame.unwrap();
        let f_tt = (*wrap_tt).applied.frame.unwrap();
        let f_tb = (*wrap_tb).applied.frame.unwrap();

        assert!((f_ifx.y - 29.0).abs() < 0.05, "line-2 inline-flex middle expected y=29.0, got {f_ifx:?}");
        assert!((f_svg.y - 29.0).abs() < 0.05, "line-2 plain svg middle expected y=29.0, got {f_svg:?}");
        assert!((f_top.y - 24.0).abs() < 0.05, "line-2 top expected y=24.0, got {f_top:?}");
        assert!((f_bot.y + f_bot.h - 48.0).abs() < 0.05, "line-2 bottom expected bottom=48.0, got {f_bot:?}");
        // text-top: line_baseline(41) - parent_asc(14) = 27.0
        assert!((f_tt.y - 27.0).abs() < 0.05, "line-2 text-top expected y=27.0, got {f_tt:?}");
        // text-bottom: line_baseline(41) + parent_desc(4) - h(16) = 29.0
        assert!((f_tb.y - 29.0).abs() < 0.05, "line-2 text-bottom expected y=29.0, got {f_tb:?}");

        let f_sub = (*span_sub).applied.frame.unwrap();
        let f_sup = (*span_sup).applied.frame.unwrap();
        assert!(f_sub.y > f_sup.y + 8.0, "line-2 sub must sit well below super: sub={f_sub:?} sup={f_sup:?}");
    }
}

/// Mixed block+inline container (`anonymous_runs`), `overflow: auto` container, `overflow: hidden`
/// small `inline-block` (testing unclamped shifted baseline), and inline `style="vertical-align: middle"`.
#[test]
fn mixed_block_overflow_and_inline_style_vertical_align_middle() {
    unsafe {
        let mut doc = new_doc(
            "body, div, p { margin: 0 }
             .box { display: block; width: 300px; font-size: 16px; line-height: 24px }
             .auto { overflow: auto }
             .hdr { display: block; height: 20px }
             .iblk { display: inline-block; width: 16px; height: 16px }
             .small-clip { display: inline-block; width: 16px; height: 6px; overflow: hidden }
             .base { vertical-align: baseline }
             .mid { vertical-align: middle }",
            true,
        );
        let root = doc.root;

        // 1. Mixed block + inline run (`anonymous_runs.rs`): heading block followed by text + svg boxes.
        let mixed = el(&mut doc, root, Tag::Div, "box");
        let _hdr = el(&mut doc, mixed, Tag::Div, "hdr");
        let _t = text_run(&mut doc, mixed, "Row ");
        let m_base = el(&mut doc, mixed, Tag::Span, "iblk base");
        let _ = svg_child(&mut doc, m_base, "16", "16", "");
        let m_mid = el(&mut doc, mixed, Tag::Span, "iblk mid");
        let _ = svg_child(&mut doc, m_mid, "16", "16", "");

        // 2. `overflow: auto` container + inline `style="vertical-align: middle"` (matching JS extra-css output)
        let ov = el(&mut doc, root, Tag::Div, "box auto");
        let _t2 = text_run(&mut doc, ov, "Auto ");
        let ov_base = el(&mut doc, ov, Tag::Span, "iblk base");
        let _ = svg_child(&mut doc, ov_base, "16", "16", "");
        let ov_inline_mid = el(&mut doc, ov, Tag::Span, "iblk");
        doc.set_attr(ov_inline_mid, "style", Some("vertical-align:middle;"));
        let _ = svg_child(&mut doc, ov_inline_mid, "16", "16", "");

        // 3. Small `overflow: hidden` `inline-block` (h=6 < x_height=8 => shifted baseline 7.0 > 6.0):
        //    unclamped baseline must NOT clamp 7.0 back to 6.0!
        let p_clip = el(&mut doc, root, Tag::P, "box");
        let _t3 = text_run(&mut doc, p_clip, "Clip ");
        let clip_base = el(&mut doc, p_clip, Tag::Span, "small-clip base");
        let _ = svg_child(&mut doc, clip_base, "6", "6", "");
        let clip_mid = el(&mut doc, p_clip, Tag::Span, "small-clip mid");
        let _ = svg_child(&mut doc, clip_mid, "6", "6", "");

        // 4. Solo `inline-block` `<svg>` wrapper inside `<p>` (strut room respects `vertical-align: middle`)
        let p_solo = el(&mut doc, root, Tag::P, "box");
        let solo_mid = el(&mut doc, p_solo, Tag::Span, "iblk mid");
        let _ = svg_child(&mut doc, solo_mid, "16", "16", "");

        doc.commit(390.0, 844.0);

        let f_mb = (*m_base).applied.frame.unwrap();
        let f_mm = (*m_mid).applied.frame.unwrap();
        // Below 20px header: baseline y = 21.0, middle y = 25.0.
        assert!((f_mb.y - 21.0).abs() < 0.05, "mixed baseline expected y=21.0, got {f_mb:?}");
        assert!((f_mm.y - 25.0).abs() < 0.05, "mixed middle expected y=25.0, got {f_mm:?}");

        let f_ob = (*ov_base).applied.frame.unwrap();
        let f_om = (*ov_inline_mid).applied.frame.unwrap();
        assert!((f_ob.y - 1.0).abs() < 0.05, "overflow:auto baseline expected y=1.0, got {f_ob:?}");
        assert!((f_om.y - 5.0).abs() < 0.05, "overflow:auto inline-style middle expected y=5.0, got {f_om:?}");

        let f_cb = (*clip_base).applied.frame.unwrap();
        let f_cm = (*clip_mid).applied.frame.unwrap();
        // 6px box: baseline y = 17 - 6 = 11.0; middle y = 17 - (3 + 4) = 10.0 (unclamped!).
        assert!((f_cb.y - 11.0).abs() < 0.05, "small clipped baseline expected y=11.0, got {f_cb:?}");
        assert!((f_cm.y - 10.0).abs() < 0.05, "small clipped middle expected y=10.0 (unclamped), got {f_cm:?}");

        let f_solo = (*solo_mid).applied.frame.unwrap();
        assert!((f_solo.y - 5.0).abs() < 0.05, "solo middle svg box expected y=5.0, got {f_solo:?}");
    }
}

/// Non-atomic `display: inline` containers with `vertical-align: middle` must align identically
/// between single-line Taffy layout and multi-line wrapped `inline_ifc` layout (shifting by the
/// inline box's own font metrics rather than its children's bounding height or vertical margins),
/// and inline replaced `<svg>` with `margin-bottom` must not have its baseline clamped by UA
/// `svg:not(:root) { overflow: hidden }`.
#[test]
fn non_atomic_inline_container_single_vs_wrapped_parity_and_svg_margin_bottom() {
    unsafe {
        let mut doc = new_doc(
            "body, p { margin: 0 }
             .p-single { width: 320px; font-size: 16px; line-height: 24px }
             .p-wrap { width: 160px; font-size: 16px; line-height: 24px }
             .mid { vertical-align: middle }
             .mid-dead-margin { vertical-align: middle; margin-top: 20px; margin-bottom: 20px }
             .big { font-size: 28px; line-height: 36px }
             .svg-mb { display: inline; margin-bottom: 10px }",
            true,
        );
        let root = doc.root;

        // 1. `<span style="vertical-align: middle"><svg width="16" height="16"/></span>`:
        //    Own 16px/24px line box -> above=17, below=7 -> delta = (17-7)/2 - 4 = +1.0.
        //    So <svg> sits at line_baseline + 1.0 - 16.0 = line_baseline - 15.0:
        //    - single line (line_baseline=17): y = 2.0
        //    - wrapped line 2 (line_baseline=41): y = 26.0 (24.0 + 2.0)
        let p_svg_s = el(&mut doc, root, Tag::P, "p-single");
        let _ = text_run(&mut doc, p_svg_s, "Label ");
        let wrap_s = el(&mut doc, p_svg_s, Tag::Span, "mid");
        let svg_s = svg_child(&mut doc, wrap_s, "16", "16", "");

        let p_svg_w = el(&mut doc, root, Tag::P, "p-wrap");
        let _ = text_run(&mut doc, p_svg_w, "Long wrapped sentence on two ");
        let wrap_w = el(&mut doc, p_svg_w, Tag::Span, "mid");
        let svg_w = svg_child(&mut doc, wrap_w, "16", "16", "");

        // 2. Nested `<span style="vertical-align: middle"><span class="big">Big</span></span>`:
        //    Outer span (16/24): delta = +1.0. Inner 28px/36px (asc=25, desc=7, above=27, below=9):
        //    Single-line Taffy & wrapped IFC must both shift the inner baseline +1.0px below the
        //    line's text baseline (`label.baseline` -> `inner.baseline = label.baseline + 1.0`).
        let p_big_s = el(&mut doc, root, Tag::P, "p-single");
        let lbl_big_s = text_run(&mut doc, p_big_s, "Label ");
        let outer_big_s = el(&mut doc, p_big_s, Tag::Span, "mid");
        let inner_big_s = el(&mut doc, outer_big_s, Tag::Span, "big");
        doc.set_text(inner_big_s, "Big");

        let p_big_w = el(&mut doc, root, Tag::P, "p-wrap");
        let lbl_big_w = text_run(&mut doc, p_big_w, "Long wrapped sentence on two ");
        let outer_big_w = el(&mut doc, p_big_w, Tag::Span, "mid");
        let inner_big_w = el(&mut doc, outer_big_w, Tag::Span, "big");
        doc.set_text(inner_big_w, "Big");

        // 3. Inline `<svg style="display: inline; margin-bottom: 10px" width="16" height="16"/>`:
        //    UA `svg:not(:root) { overflow: hidden }` must NOT clamp bottom-margin baseline (26px)
        //    back down to border height (16px)! So line_baseline = 26 -> svg.y = 0, label.y = 9.
        let p_mb = el(&mut doc, root, Tag::P, "p-single");
        let lbl_mb = text_run(&mut doc, p_mb, "Icon ");
        let svg_mb = svg_child(&mut doc, p_mb, "16", "16", "svg-mb");

        // 4. Solo non-atomic `<span>` with dead vertical margins & `vertical-align: middle`:
        //    Dead `margin-top`/`margin-bottom` on `display: inline` must not inflate strut room.
        let p_dead_m = el(&mut doc, root, Tag::P, "p-single");
        let span_dead_m = el(&mut doc, p_dead_m, Tag::Span, "mid-dead-margin");
        doc.set_text(span_dead_m, "Inline");

        doc.commit(390.0, 844.0);

        // Check 1: single-line vs wrapped `<span style="vertical-align: middle"><svg/></span>`
        let svg_s_abs_y = (*wrap_s).applied.frame.unwrap().y + (*svg_s).applied.frame.unwrap().y;
        let svg_w_abs_y = (*wrap_w).applied.frame.unwrap().y + (*svg_w).applied.frame.unwrap().y;
        assert!(
            (svg_s_abs_y - 2.0).abs() < 0.05,
            "single-line inline-span <svg> expected y=2.0, got {svg_s_abs_y}"
        );
        assert!(
            (svg_w_abs_y - 26.0).abs() < 0.05,
            "wrapped line-2 inline-span <svg> expected y=26.0 (24+2), got {svg_w_abs_y}"
        );
        assert!(((svg_w_abs_y - 24.0) - svg_s_abs_y).abs() < 0.05);

        // Check 2: single-line vs wrapped nested `<span style="vertical-align: middle"><span class="big">Big</span></span>`
        // Single-line: Taffy line_baseline = 26.0, outer.y = 0.0, inner.y = 0.0 (inner content box
        // starts at 2.0 inside 36px line-box, inner baseline at 27.0); label sits at 26 - 17 = 9.0
        // (label baseline = 26.0).
        let f_lbl_big_s = (*lbl_big_s).applied.frame.unwrap();
        let f_outer_big_s = (*outer_big_s).applied.frame.unwrap();
        let f_inner_big_s = (*inner_big_s).applied.frame.unwrap();
        let single_big_inner_y = f_outer_big_s.y + f_inner_big_s.y;
        // Both `lbl_big_s` and `inner_big_s` have `line_box == true`, so `applied.frame` is their
        // content-area rect (`y = baseline - ascent`):
        // - label baseline = lbl.y(12.0) + asc(14.0) = 26.0
        // - inner baseline = outer.y(0.0) + inner.y(2.0) + asc(25.0) = 27.0 (+1.0px shift)
        let single_lbl_bl = f_lbl_big_s.y + 14.0;
        let single_inner_bl = single_big_inner_y + 25.0;
        assert!(
            ((single_inner_bl - single_lbl_bl) - 1.0).abs() < 0.05,
            "single-line nested big baseline delta expected +1.0, got {} (lbl={f_lbl_big_s:?}, outer={f_outer_big_s:?}, inner={f_inner_big_s:?})",
            single_inner_bl - single_lbl_bl
        );

        let line2_lbl_frag = (*lbl_big_w)
            .inline_fragments
            .iter()
            .find(|f| f.line_idx == 1)
            .expect("wrapped label line 2 fragment");
        let f_lbl_big_w = (*lbl_big_w).applied.frame.unwrap();
        let f_outer_big_w = (*outer_big_w).applied.frame.unwrap();
        let f_inner_big_w = (*inner_big_w).applied.frame.unwrap();
        // Line 2 label baseline = (lbl.y + frag.y) + asc(14); inner baseline = (outer.y + inner.y) + asc(25).
        let wrap_lbl_bl = f_lbl_big_w.y + line2_lbl_frag.y + 14.0;
        let wrap_inner_bl = f_outer_big_w.y + f_inner_big_w.y + 25.0;
        assert!(
            ((wrap_inner_bl - wrap_lbl_bl) - 1.0).abs() < 0.05,
            "wrapped nested big baseline delta expected +1.0, got {} (lbl_bl={wrap_lbl_bl}, inner_bl={wrap_inner_bl})",
            wrap_inner_bl - wrap_lbl_bl
        );

        // Check 3: `<svg style="display: inline; margin-bottom: 10px">` unclamped baseline (26px)
        // Line baseline = 26.0 -> `svg.y = 0.0`, `lbl_mb` content box `y = 26.0 - asc(14.0) = 12.0`.
        let f_lbl_mb = (*lbl_mb).applied.frame.unwrap();
        let f_svg_mb = (*svg_mb).applied.frame.unwrap();
        assert!(
            (f_svg_mb.y - 0.0).abs() < 0.05 && (f_lbl_mb.y - 12.0).abs() < 0.05,
            "svg margin-bottom:10px baseline must push label content box down to y=12.0 (baseline=26.0, not clamped): svg={f_svg_mb:?}, lbl={f_lbl_mb:?}"
        );

        // Check 4: dead vertical margins on non-atomic `display: inline` must not inflate `<p>` height
        let f_p_dead_m = (*p_dead_m).applied.frame.unwrap();
        assert!(
            (f_p_dead_m.h - 25.0).abs() < 0.5,
            "dead vertical margins on non-atomic inline span must not inflate paragraph height (~25px, not 64px), got {f_p_dead_m:?}"
        );
    }
}
