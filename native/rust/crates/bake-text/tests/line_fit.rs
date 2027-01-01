//! When a line fits, as LayoutNG decides it: each text node's piece of the line is as wide as its
//! advance rounded up to the layout unit (`ShapeResult::SnappedWidth`), and the pieces' sum may
//! pass the available width by one layout unit (`LineBreaker::AvailableWidthToFit`). The narrowest
//! width a line fits is Σ ceil(piece) − 1/64 (Chromium 159: 1,200 lines of 1–6 pieces, element
//! and text node pieces, eight faces, 11–28 px).

use std::sync::Arc;

use bake_text::inline::{AtomicMetrics, InlineItem, InlineParagraph, VerticalAlign};
use bake_text::*;

/// 0.5em advances at 10.015625 px: 5.0078125 px a character, half a layout unit past one.
fn style() -> TextStyle {
    TextStyle { font_size: 10.015625, ..Default::default() }
}

/// "aa " + "bb " + "c": 15.0234375 + 15.0234375 + 5.0078125 = 35.0546875 px of advances; rounded
/// up per piece 35.078125, so the line fits from 35.0625 (floored per piece it was 35.03125).
const PIECES: [&str; 3] = ["aa ", "bb ", "c"];

fn plain() -> TextLayout {
    plain_at(1.0)
}

fn plain_at(scale: f64) -> TextLayout {
    let style = || TextStyle { scale, ..style() };
    let runs = PIECES.iter().map(|t| TextRun::new(*t, style())).collect();
    TextLayout::new(Arc::new(FixedBackend), runs, BlockStyle { text: style(), ..Default::default() })
}

fn inline() -> InlineParagraph {
    inline_at(1.0)
}

fn inline_at(scale: f64) -> InlineParagraph {
    let style = || TextStyle { scale, ..style() };
    let items = PIECES.iter().map(|t| InlineItem::Text { text: t.to_string(), style: style(), parent: None, nowrap: false }).collect();
    InlineParagraph::new(Arc::new(FixedBackend), items, Vec::new(), BlockStyle { text: style(), ..Default::default() })
}

#[test]
fn pieces_round_up_and_the_line_may_pass_by_one_layout_unit() {
    let (p, i) = (plain(), inline());
    for (w, lines) in [(35.0625, 1), (35.078125, 1), (35.0546875, 2), (35.046875, 2), (35.03125, 2)] {
        assert_eq!(p.lines(Some(w)).len(), lines, "text runs at {w}");
        assert_eq!(i.layout(Some(w), &[]).lines.len(), lines, "inline items at {w}");
    }
}

#[test]
fn one_piece_fits_up_to_one_layout_unit_past_the_width() {
    // "aaa a": 25.0390625 px, 25.046875 rounded up: fits at 25.03125 (past the advances), not at
    // 25.015625.
    let t = TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new("aaa a", style())], BlockStyle { text: style(), ..Default::default() });
    assert_eq!(t.lines(Some(25.03125)).len(), 1);
    assert_eq!(t.lines(Some(25.015625)).len(), 2);
}

#[test]
fn max_content_is_wide_enough_for_its_own_line() {
    let p = plain();
    let (w, _) = p.measure(None);
    assert_eq!(w, 35.078125);
    assert_eq!(p.lines(Some(w)).len(), 1);
    assert_eq!(p.min_content_width(), 10.015625);
    let i = inline();
    let w = i.intrinsic_width(false, &[]);
    assert_eq!(w, 35.078125);
    assert_eq!(i.layout(Some(w), &[]).lines.len(), 1);
}

/// The unit is 1/64 of a device px: at scale 2 no piece needs rounding (1,923 + 1,923 + 641 units), at scale 3 each is
/// half a unit past one (2,885 + 2,885 + 962). One unit more than the box stays and two break, as in Chromium
/// 159.0.8154.6 at `--force-device-scale-factor` 1, 2, 2.625 and 3 (400 and 0 of 400 lines).
#[test]
fn the_layout_unit_of_a_paragraph_is_one_of_the_device() {
    for (scale, units) in [(2.0, 4487.0), (3.0, 6732.0)] {
        let (p, i) = (plain_at(scale), inline_at(scale));
        let px = |units: f64| units / 64.0 / scale;
        assert_eq!(i.intrinsic_width(false, &[]), px(units), "inline items at scale {scale}");
        assert_eq!(p.measure(None).0, px(units), "text runs at scale {scale}");
        let widths = [0.0, 1.0, 2.0].map(|steps| Some(px(units - steps)));
        let lines = widths.map(|w| i.layout(w, &[]).lines.len());
        assert_eq!(lines, [1, 1, 2], "0, 1 and 2 units wider than the box, inline items at scale {scale}");
        let lines = widths.map(|w| p.lines(w).len());
        assert_eq!(lines, [1, 1, 2], "0, 1 and 2 units wider than the box, text runs at scale {scale}");
    }
}

/// A host sends the box as `f32`. At scale 2.625 a step of 1/64 device px is not a round number there.
#[test]
fn text_runs_keep_their_own_width_at_every_scale() {
    for scale in [1.0, 1.25, 1.5, 1.75, 2.0, 2.625, 3.0] {
        for size in [10.015_625, 11.3, 14.0, 16.0, 29.12] {
            let style = || TextStyle { font_size: size, scale, ..Default::default() };
            let runs = PIECES.iter().map(|t| TextRun::new(*t, style())).collect();
            let p = TextLayout::new(Arc::new(FixedBackend), runs, BlockStyle { text: style(), ..Default::default() });
            let (width, name) = (p.measure(None).0, format!("{size}px at scale {scale}"));
            let advances = 7.0 * size / 2.0;
            // As a host sends them.
            assert!(width as f32 >= advances as f32, "{width} for {advances}, {name}");
            assert!(width < advances + 3.0 / 64.0 / scale, "{width} for {advances}, {name}");
            let sent = |units: f64| Some(f64::from((width + units / 64.0 / scale) as f32));
            assert_eq!([0.0, -1.0, -2.0].map(|units| p.lines(sent(units)).len()), [1, 1, 2], "{name}");
        }
    }
}

/// Chromium 159.0.8154.6 at `--force-device-scale-factor`: an inline-block in a centred line. The box, the inline-block
/// and its place are in 1/64 device px. Half of an odd rest is cut there (100 of 100 boxes at five scales).
#[test]
fn a_centred_line_starts_on_a_layout_unit_of_the_device() {
    for (scale, rows) in [
        (1.0, [(6400, 1299, 2550), (3667, 3008, 329), (15468, 711, 7378)]),
        (1.5, [(9600, 3199, 3200), (5500, 1067, 2216), (23203, 4800, 9201)]),
        (2.0, [(12800, 6017, 3391), (7334, 1423, 2955), (30937, 4266, 13335)]),
        (2.625, [(16800, 7897, 4451), (9626, 5599, 2013), (40605, 8400, 16102)]),
        (3.0, [(19200, 9025, 5087), (11001, 9600, 700), (46406, 3897, 21254)]),
    ] {
        let px = |units: i32| f64::from(units) / 64.0 / scale;
        let text = TextStyle { scale, ..style() };
        let block = BlockStyle { text, text_align: TextAlign::Center, ..Default::default() };
        let items = vec![InlineItem::Atomic { parent: None, vertical_align: VerticalAlign::Baseline, breaks: [true; 2] }];
        let p = InlineParagraph::new(Arc::new(FixedBackend), items, Vec::new(), block);
        for (room, width, x) in rows {
            let atomic = AtomicMetrics { width: px(width), height: 10.0, baseline: 10.0 };
            let at = p.layout(Some(px(room)), &[atomic]).atomics[0].0 * 64.0 * scale;
            assert!((at - f64::from(x)).abs() < 1e-6, "{at} and not {x}: {width} in {room} at scale {scale}");
        }
    }
}
