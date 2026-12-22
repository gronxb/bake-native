use super::*;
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

        // Anonymous `#text` node (has no CSS class / css_computed of its own).
        let lead = doc.create_node(Tag::Text);
        doc.set_attr(lead, "data-bake-text", Some("1"));
        doc.set_text(lead, "Hello ");
        doc.insert_node(p, lead, std::ptr::null_mut());

        let bold = doc.create_node(Tag::Text);
        doc.set_class_list(bold, "bold");
        doc.set_text(bold, "World");
        doc.insert_node(p, bold, std::ptr::null_mut());

        doc.commit(300., 200.);

        // Style resolved for anonymous child must inherit parent font-family list and synthesis flags.
        let anon_style = style(&*lead, 1.0);
        assert_eq!(
            anon_style.text.font_family.as_slice(),
            &["Bake Parity Sans", "Bake Parity Hebrew", "Bake Parity Arabic"]
        );
        assert!(!anon_style.text.font_synthesis_weight);
        assert!(!anon_style.text.font_synthesis_style);

        // ResolvedTextRuns must keep the full fallback CSV so hosts don't lose Hebrew/Arabic fallbacks.
        let view = MockHostConfig::view_from_raw((*p).view);
        let runs = doc.host.views[&view].text_runs.as_ref().expect("text runs");
        assert_eq!(runs.runs.len(), 2);
        assert_eq!(
            runs.runs[0].font_family,
            "Bake Parity Sans, Bake Parity Hebrew, Bake Parity Arabic"
        );
    }
}

#[test]
fn inline_pill_highlight_dot_and_rtl_emit_shared_inline_paint_commands() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            r#"
            .lead { width: 300px; font-size: 16px; line-height: 24px; white-space: normal; }
            .pill { display: inline-block; padding: 2px 6px; border: 1px solid #8a8a8e; border-radius: 6px; font-size: 12px; }
            .highlight { padding: 0 4px; background-color: #fff3b0; }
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

        let view: MockViewId = MockHostConfig::view_from_raw((*p).view);
        let words = doc.host.paint.get(&view).expect("paragraph paint span");
        let items: &[bake_host::paint::PaintItem] =
            std::slice::from_raw_parts(words.as_ptr().cast(), words.len() / 16);
        let inline_boxes: Vec<_> = items.iter().filter(|it| it.tag == 11).collect();
        let inline_texts: Vec<_> = items.iter().filter(|it| it.tag == 12).collect();
        assert_eq!(inline_boxes.len(), 3, "expected pill, highlight, and dot inline boxes");
        assert!(inline_texts.len() >= 3, "expected positioned inline text fragments");
        // Pill border box includes padding (6+6) + border (1+1) = 14px around "new" (3 * 6 = 18px) -> 32px.
        assert!((inline_boxes[0].xywh[2] - 32.0).abs() <= 0.5);
        // Dot is 12x12 blue square.
        assert_eq!(inline_boxes[2].xywh[2], 12.0);
        assert_eq!(inline_boxes[2].xywh[3], 12.0);
        assert_eq!(inline_boxes[2].payload[0], 0xff0a_84ff);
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

        // "I want to " = 10 * 8 = 80px. "commit" = 48px -> 128px fits on line 1 (132px), "to" wraps to line 2.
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
            let view = MockHostConfig::view_from_raw((*node).view);
            let words = doc.host.paint.get(&view).expect("paint span");
            let items: &[bake_host::paint::PaintItem] =
                std::slice::from_raw_parts(words.as_ptr().cast(), words.len() / 16);
            (
                items.iter().filter(|it| it.tag == bake_host::paint::INLINE_BOX).count(),
                items.iter().filter(|it| it.tag == bake_host::paint::INLINE_TEXT).count(),
            )
        };
        assert_eq!(count_tags(&doc, plain), (0, 0));
        assert_eq!(count_tags(&doc, para), (1, 1));

        // Removing the inline span at fixed height must clear stale INLINE_BOX/INLINE_TEXT items.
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

        let view = MockHostConfig::view_from_raw((*p).view);
        let words = doc.host.paint.get(&view).expect("rtl paint span");
        let items: &[bake_host::paint::PaintItem] =
            std::slice::from_raw_parts(words.as_ptr().cast(), words.len() / 16);
        let boxes: Vec<_> = items.iter().filter(|it| it.tag == bake_host::paint::INLINE_BOX).collect();
        let texts: Vec<_> = items.iter().filter(|it| it.tag == bake_host::paint::INLINE_TEXT).collect();
        assert_eq!(boxes.len(), 1);
        // "RTL" at 12px (3 * 6 = 18px) + padding (5+5) + border (1+1) = 30px; height = 16 + 2 = 18px.
        assert!((boxes[0].xywh[2] - 30.0).abs() <= 0.5);
        assert!((boxes[0].xywh[3] - 18.0).abs() <= 0.5);
        assert_eq!(boxes[0].payload[1], 0xff8a_8a8e);
        assert_eq!(texts.len(), 2);
        assert!(texts.iter().all(|it| (it.flags & (1 << 16)) != 0));
    }
}
