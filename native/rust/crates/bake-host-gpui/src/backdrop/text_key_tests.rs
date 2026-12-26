//! When a kept picture of a blur is shown again, for a text behind it.

use super::tests::sample_record;
use super::*;
use crate::text_lines::PageLine;
use bake_core::style::Frame;

const TARGET: Frame = Frame { x: 0.0, y: 0.0, w: 200.0, h: 40.0 };

/// "Warm layers", with "layers" as a piece the core placed.
fn title() -> PaintRecord {
    let families = std::sync::Arc::new(vec!["system-ui".to_owned()]);
    let piece = crate::scene::StyledFragment {
        frame: Frame { x: 50.0, y: 0.0, w: 40.0, h: 20.0 },
        baseline: 15.0,
        rtl: false,
        is_ellipsis: false,
        part: None,
        run: bake_host::OwnedTextRun {
            text: "layers".to_owned(),
            font_family: "system-ui".to_owned(),
            argb: 0xFF00_0000,
            font_size: 16.0,
            weight: 400,
            italic: 0,
            text_decoration: 0,
            letter_spacing: 0.0,
            line_height: 20.0,
            synthesis: 0,
            joins_previous: false,
        },
        families: families.clone(),
    };
    let text = PaintContent::Text {
        text: "Warm layers".to_owned(),
        fragments: vec![piece],
        inline_boxes: Vec::new(),
        color_argb: 0xFF00_0000,
        font_size: 16.0,
        font_family: families,
        font_weight: 400,
        font_synthesis_weight: true,
        font_synthesis_style: true,
        smoothing: bake_css::CssFontSmoothing::Auto,
        italic: false,
        line_height: 20.0,
        text_align: 0,
        max_lines: 0,
        ellipsis: false,
        preserve_spaces: false,
        nowrap: false,
        word_break: 0,
        rtl: false,
        bg_argb: 0xFFFF_FFFF,
        text_decoration: 0,
        font_variant_numeric: 0,
        underline_offset: None,
        letter_spacing: 0.0,
        insets: [0.0; 4],
    };
    sample_record(Frame { x: 10.0, y: 10.0, w: 100.0, h: 20.0 }, 1.0, text)
}

fn key(record: &PaintRecord) -> u64 {
    key_with(record, &PageLines::default())
}

fn key_with(record: &PaintRecord, lines: &PageLines) -> u64 {
    let target = sample_record(TARGET, 1.0, PaintContent::Box);
    fingerprint_backdrop(std::slice::from_ref(record), &target, (0, 0, 200, 40), 8.0, 1.0, 0xFFFF_FFFF, lines, &|_| None)
}

#[test]
fn the_same_text_shows_the_kept_picture() {
    assert_eq!(key(&title()), key(&title()));
}

#[test]
fn a_text_of_another_look_makes_a_new_picture() {
    let changed = |what: &str, change: fn(&mut PaintContent)| {
        let mut record = title();
        change(&mut record.content);
        assert_ne!(key(&title()), key(&record), "{what}");
    };
    changed("letter-spacing", |c| {
        if let PaintContent::Text { letter_spacing, .. } = c {
            *letter_spacing = -0.5;
        }
    });
    changed("font-weight", |c| {
        if let PaintContent::Text { font_weight, .. } = c {
            *font_weight = 700;
        }
    });
    changed("font-style", |c| {
        if let PaintContent::Text { italic, .. } = c {
            *italic = true;
        }
    });
}

#[test]
fn a_piece_of_another_place_or_look_makes_a_new_picture() {
    let changed = |what: &str, change: fn(&mut crate::scene::StyledFragment)| {
        let mut record = title();
        if let PaintContent::Text { fragments, .. } = &mut record.content {
            change(&mut fragments[0]);
        }
        assert_ne!(key(&title()), key(&record), "{what}");
    };
    changed("x", |piece| piece.frame.x = 51.0);
    changed("y", |piece| piece.frame.y = 20.0);
    changed("color", |piece| piece.run.argb = 0xFFFF_0000);
    changed("font-size", |piece| piece.run.font_size = 18.0);
    changed("font-weight", |piece| piece.run.weight = 700);
    changed("font-style", |piece| piece.run.italic = 1);
    changed("letter-spacing", |piece| piece.run.letter_spacing = -0.5);
    changed("another part of the word", |piece| piece.part = Some(0..2));
}

#[test]
fn a_text_that_the_page_breaks_or_places_otherwise_makes_a_new_picture() {
    let kept = |lines: &[(&str, bool, f32)]| {
        let mut kept = PageLines::default();
        kept.begin(true);
        kept.start(title().node_ptr);
        for &(text, ellipsis, x) in lines {
            kept.push(title().node_ptr, PageLine { text, ellipsis, x });
        }
        key_with(&title(), &kept)
    };
    let one = kept(&[("Warm layers", false, 0.0)]);
    assert_eq!(one, kept(&[("Warm layers", false, 0.0)]));
    assert_ne!(one, kept(&[("Warm ", false, 0.0), ("layers", false, 0.0)]), "two lines");
    assert_ne!(one, kept(&[("Warm layers", false, 4.0)]), "text-align");
    assert_ne!(one, kept(&[("Warm layers", true, 0.0)]), "an ellipsis");
}
