use bake_core::style::Frame;
use bake_css::CssFontSmoothing::{Antialiased, Auto, None as Aliased, SubpixelAntialiased};

use super::{EdgeStrength, TextColors};
use crate::scene::{OpacityGroup, PaintRecord, layer_record};

const LIGHT: u32 = 0xFFF4_EEE8;
const PAGE: u32 = 0xFF29_2D35;
/// `LIGHT` at 0.45 over `PAGE`.
const FADED: u32 = 0xFF84_8486;

fn record(own_background: u32, background_between: bool, faded: bool) -> PaintRecord {
    let mut record = layer_record(Frame { w: 80.0, h: 20.0, ..Frame::default() }, own_background);
    if faded {
        record.opacity = 0.45;
        record.opacity_group = Some(OpacityGroup { backdrop_argb: PAGE, group_opacity: 0.45, inner_opacity: 1.0 });
        record.opacity_group_has_ancestor_bg = background_between;
    }
    record
}

/// Chromium 159 draws the letters of "Express" with the same ink with `opacity: 0.45` on the parent and without.
#[test]
fn a_faded_text_with_a_background_keeps_the_ink_of_its_own_color() {
    for (own, between) in [(0x0FFF_FFFF, false), (0, true), (0xFF17_1717, true)] {
        let expected = TextColors { paint: FADED, ink: LIGHT, opacity: 1.0 };
        assert_eq!(record(own, between, true).text_colors(LIGHT), expected, "{own:08x}, {between}");
    }
}

#[test]
fn a_text_without_a_background_or_without_a_faded_parent_keeps_its_color() {
    let expected = |opacity| TextColors { paint: LIGHT, ink: LIGHT, opacity };
    assert_eq!(record(0, false, true).text_colors(LIGHT), expected(0.45));
    assert_eq!(record(0x0FFF_FFFF, false, false).text_colors(LIGHT), expected(1.0));
    // A half transparent color.
    let half = record(0x0FFF_FFFF, false, false).text_colors(0x80F4_EEE8);
    assert_eq!(half, TextColors { paint: 0x80F4_EEE8, ink: 0x80F4_EEE8, opacity: 1.0 });
}

#[test]
fn light_ink_makes_smoothed_edges_stronger() {
    let edge = |ink, smoothing| EdgeStrength::new(ink, smoothing).coverage(140);
    assert_eq!(edge(0xFF00_0000, Auto), 140);
    assert_eq!(edge(0xFFFF_FFFF, Auto), 203);
    assert_eq!(edge(0xFFFF_FFFF, SubpixelAntialiased), 203);
    assert_eq!(edge(0x80F4_EEE8, Auto), edge(LIGHT, Auto), "alpha does not count");
    assert!(edge(FADED, Auto) < edge(LIGHT, Auto));
    for smoothing in [Antialiased, Aliased] {
        assert_eq!(edge(0xFFFF_FFFF, smoothing), 140);
    }
    for ink in [0xFF00_0000, 0xFFFF_FFFF] {
        assert_eq!([0, 255].map(|c| EdgeStrength::new(ink, Auto).coverage(c)), [0, 255]);
    }
}
