use super::*;
use crate::paint_effects::display::{BoxPaint, PaintList};
use bake_host::{MockHostConfig, MockViewId, NativeHostConfig};
use std::ffi::c_void;

unsafe fn fixed_measure(
    _ctx: *mut c_void,
    _families: &[String],
    text: &str,
    size: f32,
    _weight: u16,
    _italic: bool,
    _word_break: u8,
    _letter_spacing: f32,
    _white_space: u8,
    _font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
}

unsafe fn decoded_paint(doc: &Doc<MockHostConfig>, node: *mut Node) -> BoxPaint {
    let view: MockViewId = MockHostConfig::view_from_raw((*node).view);
    let words = doc.host.paint.get(&view).expect("node paint span");
    let span = (*node).paint_span;
    PaintList::borrow(span, words).unwrap().box_paint().unwrap()
}

#[test]
fn anonymous_text_run_inherits_paragraph_font_family_and_synthesis() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            r#"
            .p { font-family: "Bake Parity Sans", "Bake Parity Hebrew", "Bake Parity Arabic"; font-synthesis: none; font-size: 16px; line-height: 22px; }
            .bold { font-weight: 700; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());

        let lead = doc.create_node(Tag::Text);
        doc.set_attr(lead, "data-bake-text", Some("1"));
        doc.set_text(lead, "Hello ");
        doc.insert_node(p, lead, std::ptr::null_mut());

        let bold = doc.create_node(Tag::Text);
        doc.set_class_list(bold, "bold");
        doc.set_text(bold, "World");
        doc.insert_node(p, bold, std::ptr::null_mut());

        doc.commit(300., 200.);

        let anon_style = style(&*lead, 1.0);
        assert_eq!(
            anon_style.text.font_family.as_slice(),
            &["Bake Parity Sans", "Bake Parity Hebrew", "Bake Parity Arabic"]
        );
        assert!(!anon_style.text.font_synthesis_weight);
        assert!(!anon_style.text.font_synthesis_style);

        let view = MockHostConfig::view_from_raw((*p).view);
        let runs = doc.host.views[&view].text_runs.as_ref().expect("text runs");
        assert_eq!(runs.runs.len(), 2);
        assert_eq!(
            runs.runs[0].font_family,
            "Bake Parity Sans, Bake Parity Hebrew, Bake Parity Arabic"
        );
        // Mixed text without boxes emits zero inline display-list items (zero-cost fast path).
        let paint = decoded_paint(&doc, p);
        assert!(paint.inline_boxes.is_empty());
        assert!(paint.inline_texts.is_empty());
    }
}

#[test]
fn inline_pill_highlight_dot_and_per_side_border_colors_emit_shared_paint_commands() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .lead { width: 300px; font-size: 16px; line-height: 24px; white-space: normal; }
            .pill { display: inline-block; padding: 2px 6px; border: 1px solid #8a8a8e; border-radius: 6px; font-size: 12px; }
            .highlight { padding: 0 4px; background-color: #fff3b0; border: 1px solid #ff0000; border-right-color: #00ff00; border-bottom-color: #0000ff; border-left-color: #ff8800; }
            .dot { display: inline-block; overflow: hidden; width: 12px; height: 12px; background-color: #0a84ff; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "lead");
        doc.insert_node(doc.root, p, std::ptr::null_mut());

        let t0 = doc.create_node(Tag::Text);
        doc.set_attr(t0, "data-bake-text", Some("1"));
        doc.set_text(t0, "Notes ");
        doc.insert_node(p, t0, std::ptr::null_mut());

        let pill = doc.create_node(Tag::Text);
        doc.set_class_list(pill, "pill");
        doc.set_text(pill, "new");
        doc.insert_node(p, pill, std::ptr::null_mut());

        let t1 = doc.create_node(Tag::Text);
        doc.set_attr(t1, "data-bake-text", Some("1"));
        doc.set_text(t1, " ");
        doc.insert_node(p, t1, std::ptr::null_mut());

        let hl = doc.create_node(Tag::Text);
        doc.set_class_list(hl, "highlight");
        doc.set_text(hl, "mark");
        doc.insert_node(p, hl, std::ptr::null_mut());

        let dot = doc.create_node(Tag::Text);
        doc.set_class_list(dot, "dot");
        doc.insert_node(p, dot, std::ptr::null_mut());

        doc.commit(300., 200.);

        let paint = decoded_paint(&doc, p);
        assert_eq!(paint.inline_boxes.len(), 3, "expected pill, highlight, and dot inline boxes");
        assert!(paint.inline_texts.len() >= 3, "expected positioned inline text fragments");
        assert!((paint.inline_boxes[0].xywh[2] - 32.0).abs() <= 0.5);
        assert_eq!(
            paint.inline_boxes[1].border_colors,
            [0xffff_0000, 0xff00_ff00, 0xff00_00ff, 0xffff_8800]
        );
        assert_eq!(paint.inline_boxes[2].xywh[2], 12.0);
        assert_eq!(paint.inline_boxes[2].xywh[3], 12.0);
        assert_eq!(paint.inline_boxes[2].bg_argb, 0xff0a_84ff);
    }
}

#[test]
fn dirty_visual_only_updates_on_nested_span_refresh_inline_boxes_without_layout() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .p { width: 220px; height: 28px; font-size: 16px; line-height: 24px; }
            .badge { padding: 0 4px; background-color: #112233; border: 1px solid #445566; transition: background-color 200ms linear; }
            .badge.alt { background-color: #aabbcc; border-color: #778899; }
            .badge:active { background-color: #ff0000; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        let span = doc.create_node(Tag::Text);
        doc.set_class_list(span, "badge");
        doc.set_text(span, "Tap");
        doc.insert_node(p, span, std::ptr::null_mut());

        doc.commit(300., 200.);
        let initial = decoded_paint(&doc, p);
        assert_eq!(initial.inline_boxes[0].bg_argb, 0xff11_2233);
        assert_eq!(initial.inline_boxes[0].border_colors, [0xff44_5566; 4]);

        // 1) Visual-only inline style change (no layout).
        let runs_before = doc.layout_runs;
        doc.set_style(span, StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
        doc.commit(300., 200.);
        assert_eq!(doc.layout_runs, runs_before, "visual-only change must not re-run Taffy layout");
        assert_eq!(decoded_paint(&doc, p).inline_boxes[0].bg_argb, 0xff00_aa00);

        // Clear inline override and settle before testing 2) class toggle + transition tick.
        doc.set_style(span, StyleKey::BackgroundColor, 0.0, UNIT_UNSET);
        doc.commit(300., 200.);
        doc.tick_motion_and_flush(300.0);
        assert_eq!(decoded_paint(&doc, p).inline_boxes[0].bg_argb, 0xff11_2233);
        doc.set_class_list(span, "badge alt");
        doc.commit(300., 200.);
        assert_eq!(decoded_paint(&doc, p).inline_boxes[0].border_colors, [0xff77_8899; 4]);
        // Advance transition halfway (400ms of 300..500ms) via tick_motion_and_flush.
        doc.tick_motion_and_flush(400.0);
        let mid_bg = decoded_paint(&doc, p).inline_boxes[0].bg_argb;
        assert_ne!(mid_bg, 0xff11_2233, "transition tick must update inline box background");
        doc.tick_motion_and_flush(550.0);
        assert_eq!(decoded_paint(&doc, p).inline_boxes[0].bg_argb, 0xffaa_bbcc);

        // 3) :active pseudo-class update (DIRTY_VISUAL only on nested span).
        doc.set_class_list(span, "badge");
        doc.commit(300., 200.);
        doc.tick_motion_and_flush(900.0);
        let before_active_runs = doc.layout_runs;
        doc.input.set_active(span);
        doc.commit(300., 200.);
        doc.tick_motion_and_flush(1200.0);
        assert_eq!(doc.layout_runs, before_active_runs);
        assert_eq!(decoded_paint(&doc, p).inline_boxes[0].bg_argb, 0xffff_0000);
    }
}

#[test]
fn inline_box_appearing_later_on_identical_single_run_syncs_runs_and_paint() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .p { width: 200px; height: 24px; font-size: 16px; line-height: 24px; }
            .box { background-color: #fff3b0; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        let span = doc.create_node(Tag::Text);
        doc.set_text(span, "SameText");
        doc.insert_node(p, span, std::ptr::null_mut());

        doc.commit(300., 200.);
        assert!(decoded_paint(&doc, p).inline_boxes.is_empty());
        let view = MockHostConfig::view_from_raw((*p).view);
        doc.host.calls.clear();

        // Box appears later while text string is completely unchanged.
        doc.set_class_list(span, "box");
        doc.commit(300., 200.);
        let paint = decoded_paint(&doc, p);
        assert_eq!(paint.inline_boxes.len(), 1);
        assert_eq!(paint.inline_texts.len(), 1);
        let runs = doc.host.views[&view].text_runs.as_ref().expect("runs synced");
        assert_eq!(runs.runs.len(), 1);
        assert_eq!(runs.runs[0].text, "SameText");
        assert!(
            doc.host.calls.iter().any(|c| matches!(c, bake_host::HostCall::SetText { .. })),
            "flipping has_inline_paint false->true must push fresh text runs to host"
        );
    }
}

#[test]
fn nested_span_opacity_applies_to_box_text_and_descendant_spans() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .p { width: 260px; font-size: 16px; line-height: 24px; color: #ff0000; opacity: 0.8; }
            .outer { opacity: 0.5; background-color: #0000ff; }
            .inner { opacity: 0.5; background-color: #00ff00; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());

        let outer = doc.create_node(Tag::Text);
        doc.set_class_list(outer, "outer");
        doc.insert_node(p, outer, std::ptr::null_mut());

        let outer_txt = doc.create_node(Tag::Text);
        doc.set_attr(outer_txt, "data-bake-text", Some("1"));
        doc.set_text(outer_txt, "A ");
        doc.insert_node(outer, outer_txt, std::ptr::null_mut());

        let inner = doc.create_node(Tag::Text);
        doc.set_class_list(inner, "inner");
        doc.set_text(inner, "B");
        doc.insert_node(outer, inner, std::ptr::null_mut());

        doc.commit(300., 200.);

        // Paragraph root opacity (0.8) stays on the view; span opacities multiply below it:
        // outer = 0.5, inner = 0.5 * 0.5 = 0.25.
        let paint = decoded_paint(&doc, p);
        assert_eq!(paint.inline_boxes.len(), 2);
        assert!((paint.inline_boxes[0].opacity - 0.5).abs() <= 0.01);
        assert!((paint.inline_boxes[1].opacity - 0.25).abs() <= 0.01);

        let view = MockHostConfig::view_from_raw((*p).view);
        let runs = doc.host.views[&view].text_runs.as_ref().expect("text runs");
        assert_eq!(runs.runs.len(), 2);
        assert_eq!(runs.runs[0].argb >> 24, 128, "outer text alpha must reflect 0.5 span opacity");
        assert_eq!(runs.runs[1].argb >> 24, 64, "nested descendant text alpha must reflect 0.25 opacity");
    }
}

#[test]
fn line_clamp_ellipsis_marks_final_visible_inline_fragment() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .p { width: 100px; font-size: 16px; line-height: 20px; -webkit-line-clamp: 1; text-overflow: ellipsis; overflow: hidden; }
            .hl { background-color: #fff3b0; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        let span = doc.create_node(Tag::Text);
        doc.set_class_list(span, "hl");
        doc.set_text(span, "This long text wraps past line one");
        doc.insert_node(p, span, std::ptr::null_mut());

        doc.commit(200., 200.);
        let paint = decoded_paint(&doc, p);
        assert_eq!(paint.inline_texts.len(), 2, "trimmed prefix + core-positioned ellipsis");
        let text_frag = &paint.inline_texts[0];
        let ell_frag = &paint.inline_texts[1];
        assert!(!text_frag.is_ellipsis);
        assert!(ell_frag.is_ellipsis);
        // Trimmed prefix + ellipsis must fit cleanly within the 100px content box.
        assert!(ell_frag.xywh[0] + ell_frag.xywh[2] <= 100.5);
        assert!((ell_frag.xywh[0] - (text_frag.xywh[0] + text_frag.xywh[2])).abs() <= 0.5);
    }
}

#[test]
fn inline_ellipsis_handles_clamp2_nowrap_no_text_overflow_rtl_and_cut_inside_pill() {
    unsafe {
        // 1) Clamp 2 lines WITH text-overflow: ellipsis -> ellipsis on line 1 (0-indexed), fits <= 100px.
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .c2 { width: 100px; font-size: 16px; line-height: 20px; -webkit-line-clamp: 2; text-overflow: ellipsis; overflow: hidden; }
            .c2-no-ell { width: 100px; font-size: 16px; line-height: 20px; -webkit-line-clamp: 2; overflow: hidden; }
            .nowrap { width: 100px; font-size: 16px; line-height: 20px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
            .rtl-ell { direction: rtl; width: 100px; font-size: 16px; line-height: 20px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
            .pill { padding: 0 6px; border: 1px solid #0a84ff; border-radius: 6px; background-color: #eef6ff; }
            "#,
        );

        let make_para = |doc: &mut Doc<MockHostConfig>, cls: &str, text: &str| {
            let p = doc.create_node(Tag::Text);
            doc.set_class_list(p, cls);
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            let pill = doc.create_node(Tag::Text);
            doc.set_class_list(pill, "pill");
            doc.set_text(pill, text);
            doc.insert_node(p, pill, std::ptr::null_mut());
            p
        };

        let p_c2 = make_para(&mut doc, "c2", "alpha beta gamma delta epsilon zeta eta theta");
        let p_no_ell = make_para(&mut doc, "c2-no-ell", "alpha beta gamma delta epsilon zeta eta theta");
        let p_nowrap = make_para(&mut doc, "nowrap", "very long single line inside a pill");
        let p_rtl = make_para(&mut doc, "rtl-ell", "טקסט ארוך מאוד בתוך תג עגול");

        doc.commit(200., 400.);

        // Clamp 2 lines with text-overflow: ellipsis -> emits core ellipsis on line 1 and trims pill.
        let c2 = decoded_paint(&doc, p_c2);
        let c2_ell = c2.inline_texts.iter().find(|t| t.is_ellipsis).expect("clamp2 ellipsis");
        assert_eq!(c2_ell.line, 1);
        assert!(c2_ell.xywh[0] + c2_ell.xywh[2] <= 100.5);
        // Pill box on line 1 is trimmed so it never extends past the ellipsis x.
        for bx in &c2.inline_boxes {
            assert!(bx.xywh[0] + bx.xywh[2] <= 100.5);
        }

        // Line-clamp WITHOUT text-overflow: ellipsis -> MUST NOT emit ellipsis!
        let no_ell = decoded_paint(&doc, p_no_ell);
        assert!(
            no_ell.inline_texts.iter().all(|t| !t.is_ellipsis),
            "line-clamp without text-overflow: ellipsis must not draw ellipsis"
        );
        assert_eq!((*p_no_ell).applied.text_meta.unwrap().text_overflow, 0);

        // white-space: nowrap + text-overflow: ellipsis -> cuts inside pill & trims pill border cleanly!
        let nw = decoded_paint(&doc, p_nowrap);
        let nw_ell = nw.inline_texts.iter().find(|t| t.is_ellipsis).expect("nowrap ellipsis");
        assert_eq!(nw_ell.line, 0);
        assert!(nw_ell.xywh[0] + nw_ell.xywh[2] <= 100.5);
        assert_eq!(nw.inline_boxes.len(), 1);
        assert!(nw.inline_boxes[0].xywh[0] + nw.inline_boxes[0].xywh[2] <= nw_ell.xywh[0] + 0.5);
        assert_eq!(nw.inline_boxes[0].border_widths[1], 0.0, "cut pill suppresses right border");

        // RTL nowrap + text-overflow: ellipsis -> places ellipsis at LEFT (inline-end) edge!
        let rtl = decoded_paint(&doc, p_rtl);
        let rtl_ell = rtl.inline_texts.iter().find(|t| t.is_ellipsis).expect("rtl ellipsis");
        let rtl_txt = rtl.inline_texts.iter().find(|t| !t.is_ellipsis).expect("rtl kept text");
        assert!(rtl_ell.rtl);
        assert!(rtl_ell.xywh[0] < rtl_txt.xywh[0], "RTL ellipsis must sit to the left of kept text");
        assert!(rtl_ell.xywh[0] >= 0.0);
        assert!(rtl.inline_boxes[0].xywh[0] >= rtl_ell.xywh[0] + rtl_ell.xywh[2] - 0.5);
    }
}

#[test]
fn wrapped_inline_span_reports_exact_fragment_line_count_in_layout_dump() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            ".p { width: 132px; font-size: 16px; line-height: 24px; white-space: normal; } .em { font-style: italic; }",
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());

        let lead = doc.create_node(Tag::Text);
        doc.set_attr(lead, "data-bake-text", Some("1"));
        doc.set_text(lead, "I want to ");
        doc.insert_node(p, lead, std::ptr::null_mut());

        let em = doc.create_node(Tag::Text);
        doc.set_class_list(em, "em");
        doc.set_text(em, "commit to");
        doc.insert_node(p, em, std::ptr::null_mut());

        doc.commit(200., 200.);

        let dump = doc.layout_dump_json();
        assert!(
            dump.contains(r#""text":"commit to""#) && dump.contains(r#""lines":2"#),
            "expected wrapped inline span to report lines:2 in layout_dump_json, got: {dump}"
        );
    }
}

#[test]
fn plain_text_emits_zero_inline_paint_items_and_removing_spans_clears_them() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            ".p { width: 200px; height: 24px; font-size: 16px; line-height: 24px; } .hl { padding: 0 4px; background-color: #fff3b0; }",
        );
        let plain = doc.create_node(Tag::Text);
        doc.set_class_list(plain, "p");
        doc.set_text(plain, "Plain");
        doc.insert_node(doc.root, plain, std::ptr::null_mut());

        let para = doc.create_node(Tag::Text);
        doc.set_class_list(para, "p");
        doc.insert_node(doc.root, para, std::ptr::null_mut());
        let span = doc.create_node(Tag::Text);
        doc.set_class_list(span, "hl");
        doc.set_text(span, "Marked");
        doc.insert_node(para, span, std::ptr::null_mut());

        doc.commit(300., 200.);

        let count_tags = |doc: &Doc<MockHostConfig>, node: *mut Node| {
            let paint = decoded_paint(doc, node);
            (paint.inline_boxes.len(), paint.inline_texts.len())
        };
        assert_eq!(count_tags(&doc, plain), (0, 0));
        assert_eq!(count_tags(&doc, para), (1, 1));

        doc.remove_node(para, span);
        doc.set_text(para, "Marked");
        doc.commit(300., 200.);
        assert_eq!(count_tags(&doc, para), (0, 0));
    }
}

#[test]
fn rtl_mixed_paragraph_with_pill_preserves_pill_border_and_rtl_fragments() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .mixed { direction: rtl; width: 260px; font-size: 16px; line-height: 22px; }
            .pill { display: inline-block; padding: 0 5px; border: 1px solid #8a8a8e; border-radius: 6px; font-size: 12px; line-height: 16px; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "mixed");
        doc.insert_node(doc.root, p, std::ptr::null_mut());

        let t0 = doc.create_node(Tag::Text);
        doc.set_attr(t0, "data-bake-text", Some("1"));
        doc.set_text(t0, "עם ");
        doc.insert_node(p, t0, std::ptr::null_mut());

        let pill = doc.create_node(Tag::Text);
        doc.set_class_list(pill, "pill");
        doc.set_text(pill, "RTL");
        doc.insert_node(p, pill, std::ptr::null_mut());

        doc.commit(300., 200.);

        let paint = decoded_paint(&doc, p);
        assert_eq!(paint.inline_boxes.len(), 1);
        assert!((paint.inline_boxes[0].xywh[2] - 30.0).abs() <= 0.5);
        assert!((paint.inline_boxes[0].xywh[3] - 18.0).abs() <= 0.5);
        assert_eq!(paint.inline_boxes[0].border_colors, [0xff8a_8a8e; 4]);
        assert_eq!(paint.inline_texts.len(), 2);
        assert!(paint.inline_texts.iter().all(|it| it.rtl));
    }
}
