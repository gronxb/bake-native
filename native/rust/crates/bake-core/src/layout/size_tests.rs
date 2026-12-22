use super::{LayoutScale, style_map::to_taffy_style};
use crate::style::{Dim, InheritedStyle, StyleComputed, StyleSpecified};
use crate::tags::Tag;
use taffy::prelude::{Dimension, LengthPercentageAuto};

fn check_sizes(value: Dim, dpr: f32, expected: f32) {
    let mut style = StyleComputed::resolve(
        Tag::View,
        &StyleSpecified::default(),
        InheritedStyle::default(),
        390.0,
        844.0,
        16.0,
    );
    style.width = value;
    style.height = value;
    style.min_width = value;
    style.min_height = value;
    style.max_width = value;
    style.max_height = value;
    style.flex_basis = value;
    let ts = to_taffy_style(&style, None, false, false, 390.0, 844.0, LayoutScale(dpr));
    for size in [ts.size.width, ts.size.height, ts.flex_basis] {
        assert_eq!(size, Dimension::length(expected), "{value:?} at {dpr}x");
    }
    for bound in [
        ts.min_size.width,
        ts.min_size.height,
        ts.max_size.width,
        ts.max_size.height,
    ] {
        assert_eq!(
            bound,
            LengthPercentageAuto::length(expected),
            "{value:?} at {dpr}x"
        );
    }
}

#[test]
fn fixed_sizes_match_chromium_layout_units() {
    // Chromium 159, forced and context DPR matched. Each row records the
    // common result for all seven properties in 1/64 device pixels.
    let scales = [1.0, 1.5, 2.0, 2.625, 3.0, 4.0];
    for (px, units) in [
        (28.004, [1792, 2688, 3584, 4704, 5376, 7169]),
        (28.01, [1792, 2688, 3585, 4705, 5377, 7170]),
        (28.1, [1798, 2697, 3596, 4720, 5395, 7193]),
        (2.4, [153, 230, 307, 403, 460, 614]),
        (5.3, [339, 508, 678, 890, 1017, 1356]),
        (6.7, [428, 643, 857, 1125, 1286, 1715]),
        (0.1, [6, 9, 12, 16, 19, 25]),
        (0.333, [21, 31, 42, 55, 63, 85]),
        (1.3, [83, 124, 166, 218, 249, 332]),
        (12.345, [790, 1185, 1580, 2073, 2370, 3160]),
    ] {
        for (dpr, k) in scales.into_iter().zip(units) {
            check_sizes(Dim::Point(px), dpr, k as f32 / 64.0);
        }
    }
    // Chromium rejects literal negative sizes. calc(1px - 3px) is valid
    // and clamps to zero. calc(3px - 0.6px) resolves like 2.4px.
    for (dpr, units) in [(1.0, 153.0), (3.0, 460.0)] {
        check_sizes(Dim::Calc(-2.0, 0.0), dpr, 0.0);
        check_sizes(Dim::Calc(2.4, 0.0), dpr, units / 64.0);
    }
}
