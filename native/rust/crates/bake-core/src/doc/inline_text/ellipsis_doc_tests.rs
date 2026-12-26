//! The ellipsis through `Doc`: what the host is given for a clamped or overflowing paragraph.
//! Every glyph is half its font size wide (`fixed_measure`), so 8px at 16px, the ellipsis too.
use super::tests::{decoded_paint, fixed_measure};
use super::*;
use crate::paint_effects::display::BoxPaint;
use bake_host::{MockHostConfig, NativeHostConfig};

const CSS: &str = r#"
.p { width: 100px; font-size: 16px; line-height: 20px; overflow: hidden; }
.nowrap { white-space: nowrap; text-overflow: ellipsis; }
.framed { box-sizing: border-box; width: 124px; padding: 0 10px; border: 2px solid #000000; }
.clamp1 { -webkit-line-clamp: 1; }
.clamp2 { -webkit-line-clamp: 2; white-space: pre-line; }
.rtl { direction: rtl; }
.center { text-align: center; }
.right { text-align: right; }
.left { text-align: left; }
.pill { padding: 0 6px; border: 1px solid #0a84ff; border-radius: 6px; background-color: #eef6ff; }
.chip { display: inline-block; background-color: #dcfce7; }
.fixed { height: 20px; }
.spaced { letter-spacing: 3px; }
.own { font-size: 24px; font-weight: 700; font-family: Span; }
.size { font-size: 20px; }
.weight { font-weight: 600; }
.family { font-family: Block, Fallback; }
"#;

unsafe fn paragraph(classes: &str, span_class: &str, text: &str) -> (Box<Doc<MockHostConfig>>, *mut Node) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.styled_measure = Some(fixed_measure);
    doc.load_stylesheet(CSS);
    let p = doc.create_node(Tag::Text);
    doc.set_class_list(p, classes);
    doc.insert_node(doc.root, p, std::ptr::null_mut());
    let span = doc.create_node(Tag::Text);
    doc.set_class_list(span, span_class);
    doc.set_text(span, text);
    doc.insert_node(p, span, std::ptr::null_mut());
    doc.commit(300., 200.);
    (doc, p)
}

/// Like `fixed_measure`, but a "…" in the text is 14px. The inserted one is 10px
/// (`inserted_ellipsis`): fonts can have two glyphs for it.
unsafe fn wide_ellipsis_in_text(
    ctx: *mut std::ffi::c_void, families: &[String], text: &str, size: f32, weight: u16, italic: bool,
    word_break: u8, spacing: f32, white_space: u8, numeric: u8,
) -> Option<(f32, f32)> {
    let (w, h) = fixed_measure(ctx, families, text, size, weight, italic, word_break, spacing, white_space, numeric)?;
    TEXTS.with_borrow_mut(|texts| texts.push(text.to_owned()));
    Some((if text == "…" { 14.0 } else { w }, h))
}

thread_local! {
    /// The texts `wide_ellipsis_in_text` measured, and the calls of `inserted_ellipsis`.
    static TEXTS: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
    static INSERTED: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

unsafe fn inserted_ellipsis(_: *mut std::ffi::c_void, _: &[String], _: &str, _: f32, _: u16, _: bool, _: u8) -> Option<f32> {
    INSERTED.set(INSERTED.get() + 1);
    Some(10.0)
}

#[test]
fn no_css_value_is_taken_for_the_inserted_ellipsis() {
    unsafe {
        for numeric in ["normal", "stacked-fractions", "diagonal-fractions ordinal", "tabular-nums slashed-zero"] {
            for (text, calls) in [("word", 0), ("a long line of words", 1)] {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.styled_measure = Some(wide_ellipsis_in_text);
                doc.ellipsis_width = Some(inserted_ellipsis);
                doc.load_stylesheet(&format!("{CSS} .n {{ font-variant-numeric: {numeric}; }}"));
                let p = doc.create_node(Tag::Text);
                doc.set_class_list(p, "p nowrap n");
                doc.insert_node(doc.root, p, std::ptr::null_mut());
                let span = doc.create_node(Tag::Text);
                doc.set_text(span, text);
                doc.insert_node(p, span, std::ptr::null_mut());
                TEXTS.set(Vec::new());
                INSERTED.set(0);
                doc.commit(300., 200.);
                assert_eq!(INSERTED.get(), calls, "{numeric}: {text}");
                let measured = TEXTS.take();
                assert!(measured.iter().any(|t| t == text), "{numeric}: {measured:?}");
                assert!(!measured.iter().any(|t| t == "…"), "{numeric}: {measured:?}");
                // Text without a box or a cut is drawn by the host itself, so read the core's pieces.
                let kept = (*p).text_fragments()[0].frame.w;
                assert!((kept - if calls == 0 { 32.0 } else { 88.0 }).abs() <= 0.05, "{numeric}: {text}, {kept}");
            }
        }
    }
}

#[test]
fn the_cut_uses_the_width_of_the_inserted_ellipsis() {
    unsafe {
        // 100px hold a 10px ellipsis and eleven 8px glyphs, but only ten beside a 14px one.
        // Letter spacing belongs to the text (8px glyphs, 11px apart: eight), not to the ellipsis.
        for (class, kept) in [("", 88.0), ("spaced", 88.0)] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.styled_measure = Some(wide_ellipsis_in_text);
            doc.ellipsis_width = Some(inserted_ellipsis);
            doc.load_stylesheet(CSS);
            let p = doc.create_node(Tag::Text);
            doc.set_class_list(p, &format!("p nowrap {class}"));
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            let span = doc.create_node(Tag::Text);
            doc.set_text(span, "abcdefghijklmnopqrstuvwxyz");
            doc.insert_node(p, span, std::ptr::null_mut());
            doc.commit(300., 200.);
            let paint = decoded_paint(&doc, p);
            let ellipsis = paint.inline_texts.iter().find(|t| t.is_ellipsis).unwrap();
            assert!((ellipsis.xywh[2] - 10.0).abs() <= 0.05, "{class} width {}", ellipsis.xywh[2]);
            assert!((ellipsis.xywh[0] - kept).abs() <= 0.05, "{class} x {}", ellipsis.xywh[0]);
        }
    }
}

fn ellipsis_x(paint: &BoxPaint) -> f32 {
    paint.inline_texts.iter().find(|t| t.is_ellipsis).expect("ellipsis").xywh[0]
}

#[test]
fn text_overflow_pill_runs_under_the_ellipsis_to_the_padding_edge() {
    unsafe {
        // Content box 12..112, padding box 2..122. Chromium does not shorten the pill: it is
        // painted up to where `overflow: hidden` clips, past the ellipsis and the content box.
        for (rtl, text, x, end_side) in [
            ("", "a long pill that keeps going past the edge", 12.0, 1),
            ("rtl", "טקסט ארוך מאוד בתוך תג עגול שממשיך", 2.0, 3),
        ] {
            let (doc, p) = paragraph(&format!("p nowrap framed {rtl}"), "pill", text);
            let paint = decoded_paint(&doc, p);
            assert_eq!(paint.inline_boxes.len(), 1);
            let pill = &paint.inline_boxes[0];
            assert!((pill.xywh[0] - x).abs() <= 0.05, "{rtl} left {}", pill.xywh[0]);
            assert!((pill.xywh[2] - 110.0).abs() <= 0.05, "{rtl} width {}", pill.xywh[2]);
            assert_eq!(pill.border_widths[end_side], 0.0, "the end border is past the clip");
            assert_eq!(pill.border_widths[4 - end_side], 1.0, "the start border stays");
            // Ten glyphs after the 7px start edge, then the ellipsis. Text is counted from the content box.
            let ell = if rtl.is_empty() { 87.0 } else { 100.0 - 87.0 - 8.0 };
            assert!((ellipsis_x(&paint) - ell).abs() <= 0.05, "{rtl} ellipsis {}", ellipsis_x(&paint));
        }
    }
}

#[test]
fn line_clamp_pill_ends_with_its_own_line_before_the_ellipsis() {
    unsafe {
        // The first line holds seven glyphs of the pill: 7 + 56 = 63px. The ellipsis follows it.
        for (rtl, text, x, ell) in
            [("", "one two three four", 0.0, 63.0), ("rtl", "אבג דהו זחטיכ למנס", 37.0, 29.0)]
        {
            let (doc, p) = paragraph(&format!("p clamp1 {rtl}"), "pill", text);
            let paint = decoded_paint(&doc, p);
            let pill = &paint.inline_boxes[0];
            assert!((pill.xywh[0] - x).abs() <= 0.05, "{rtl} left {}", pill.xywh[0]);
            assert!((pill.xywh[2] - 63.0).abs() <= 0.05, "{rtl} width {}", pill.xywh[2]);
            assert!((ellipsis_x(&paint) - ell).abs() <= 0.05, "{rtl} ellipsis {}", ellipsis_x(&paint));
        }
    }
}

#[test]
fn aligned_last_line_keeps_its_text_and_place_under_a_line_clamp() {
    unsafe {
        // "Short" is 40px in a 100px box. Chromium keeps all of it where `text-align` put it,
        // and the ellipsis follows, outside the box for end-aligned text.
        for (align, text, x, ell) in [
            ("", "first\nShort\nthird", 0.0, 40.0),
            ("center", "first\nShort\nthird", 30.0, 70.0),
            ("right", "first\nShort\nthird", 60.0, 100.0),
            ("rtl", "ראשון\nקצרים\nשלוש", 60.0, 52.0),
            ("rtl center", "ראשון\nקצרים\nשלוש", 30.0, 22.0),
            ("rtl left", "ראשון\nקצרים\nשלוש", 0.0, -8.0),
        ] {
            let (doc, p) = paragraph(&format!("p clamp2 {align}"), "", text);
            let paint = decoded_paint(&doc, p);
            let kept = paint.inline_texts.iter().find(|t| t.line == 1 && !t.is_ellipsis).expect("last line");
            assert!((kept.xywh[2] - 40.0).abs() <= 0.05, "{align}: no character is lost");
            assert!((kept.xywh[0] - x).abs() <= 0.05, "{align} text {}", kept.xywh[0]);
            assert!((ellipsis_x(&paint) - ell).abs() <= 0.05, "{align} ellipsis {}", ellipsis_x(&paint));
        }
    }
}

#[test]
fn ellipsis_run_follows_a_block_font_change_the_span_does_not_see() {
    unsafe {
        // With a fixed height too: that box is not laid out again for a font change alone.
        for base in ["p clamp1", "p clamp1 fixed"] {
            let (mut doc, p) = paragraph(base, "own", "several words that wrap past line one");
            let font_of = |doc: &Doc<MockHostConfig>, ellipsis: bool| {
                let view = MockHostConfig::view_from_raw((*p).view);
                let texts = decoded_paint(doc, p).inline_texts;
                let index = texts.iter().find(|t| t.is_ellipsis == ellipsis).unwrap().run;
                let run = &doc.host.views[&view].text_runs.as_ref().unwrap().runs[index];
                (run.font_size, run.weight, run.font_family.clone())
            };
            // The span sets size, weight and family itself, so no change below reaches it.
            let span_font = (24.0, 700, "Span".to_owned());
            // Without `font-family` the block has the initial family, "Times".
            assert_eq!(font_of(&doc, true), (16.0, 400, "Times".to_owned()));
            assert_eq!(font_of(&doc, false), span_font);
            for (class, want) in [
                ("size", (20.0, 400, "Times")),
                ("weight", (16.0, 600, "Times")),
                ("family", (16.0, 400, "Block, Fallback")),
                ("", (16.0, 400, "Times")),
            ] {
                doc.set_class_list(p, &format!("{base} {class}"));
                doc.commit(300., 200.);
                assert_eq!(font_of(&doc, true), (want.0, want.1, want.2.to_owned()), "{base} {class}");
                assert_eq!(font_of(&doc, false), span_font, "{base} {class}: the span's own font");
            }
        }
    }
}

#[test]
fn block_family_list_is_built_only_for_an_ellipsis() {
    unsafe {
        let (_doc, p) = paragraph("p family", "", "fits");
        assert!((*p).paragraph.as_ref().unwrap().block_font_family.is_empty());
        let (_doc, p) = paragraph("p family clamp1", "", "wraps past the first line");
        assert_eq!((*p).paragraph.as_ref().unwrap().block_font_family, "Block, Fallback");
    }
}

#[test]
fn an_inline_block_the_ellipsis_hides_is_not_painted_and_keeps_its_place() {
    unsafe {
        // The chip is ten glyphs, 80px. Chromium keeps the rectangle of a hidden one, also the line it is on.
        for (rtl, text, x, visible) in [
            ("", "Hello ", 48.0, Some(98.0)),                 // 48..128: partly past the edge
            ("", "Hello many words ", 136.0, None),           // removed completely
            ("rtl", "שלום ", 100.0 - 40.0 - 80.0, Some(2.0)), // -20..60
        ] {
            let (mut doc, p) = paragraph(&format!("p nowrap {rtl}"), "", text);
            let chip = doc.create_node(Tag::Text);
            doc.set_class_list(chip, "chip");
            doc.set_text(chip, "ATOMICCHIP");
            doc.insert_node(p, chip, std::ptr::null_mut());
            doc.commit(300., 200.);

            let paint = decoded_paint(&doc, p);
            assert!(paint.inline_boxes.is_empty(), "{text}: not painted");
            assert_eq!(paint.inline_texts.iter().filter(|t| t.is_ellipsis).count(), 1, "{text}");
            let state = (*p).paragraph.as_ref().unwrap();
            assert!(state.paint.iter().all(|f| !"ATOMICCHIP".contains(f.text.as_str())), "{text}: nor is its text");

            let frame = (*chip).applied.frame.unwrap();
            assert_eq!((frame.x, frame.y, frame.h), (x, 0.0, 20.0), "{text}");
            let lines = state.child_line_count(chip, f64::INFINITY);
            assert!(matches!(lines, Some(line_count::LineCount::Lines(1))), "{text}");
            // The part inside the paragraph still takes a click. `elementFromPoint` in Chromium 159, the same
            // boxes: the chip at 56..100 of its 48..128, and at 0..51 of its -20..60 from right to left.
            // Known limit: on the "…" itself (48..56, 51..60) Chromium gives the text, here it is the chip.
            if let Some(at) = visible {
                assert_eq!(state.hit(&*p, at, 10.0), Some(chip), "{text}");
            } else {
                assert_ne!(state.hit(&*p, 98.0, 10.0), Some(chip), "{text}");
            }
        }
    }
}

#[test]
fn an_inline_block_is_painted_again_when_the_paragraph_gets_room() {
    unsafe {
        let (mut doc, p) = paragraph("p nowrap", "", "Hello ");
        let chip = doc.create_node(Tag::Text);
        doc.set_class_list(chip, "chip");
        doc.set_text(chip, "ATOMICCHIP");
        doc.insert_node(p, chip, std::ptr::null_mut());
        for (width, painted) in [(100., 0), (200., 1), (100., 0)] {
            doc.set_style(p, StyleKey::Width, width, UNIT_POINT);
            doc.commit(300., 200.);
            assert_eq!(decoded_paint(&doc, p).inline_boxes.len(), painted, "{width}");
            // A repaint without layout keeps it.
            doc.set_style(p, StyleKey::Color, f64::from(0xff11_2233u32), UNIT_POINT);
            doc.set_style(chip, StyleKey::BackgroundColor, f64::from(0xff00_aa00u32), UNIT_POINT);
            doc.commit(300., 200.);
            assert_eq!(decoded_paint(&doc, p).inline_boxes.len(), painted, "{width}, repainted");
        }
    }
}
