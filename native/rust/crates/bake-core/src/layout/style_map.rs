//! Pure mapping from `StyleComputed` / `bake_css::ComputedStyle` to Taffy `Style`.

use std::sync::Once;

use bake_css::{ComputedStyle as CssComputed, MathId};
use taffy::prelude::{
    AlignContent, AlignItems, AlignSelf, BoxSizing, Dimension, Display, FlexDirection, FlexWrap,
    JustifyContent, LengthPercentage, LengthPercentageAuto, Position, Rect, Size, Style,
};
use taffy::{Direction, Overflow};

use super::grid::apply_grid_style;
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{Dim, StyleComputed};
use crate::tags::{
    DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
    DISPLAY_NONE,
};

fn resolve_math_calc(raw_id: u32, basis: f32) -> f32 {
    MathId::from_raw(raw_id).map_or(0.0, |id| {
        let v = id.eval(f64::from(basis)) as f32;
        if v.is_finite() { v } else { 0.0 }
    })
}

pub(super) fn math_calc_handle(id: MathId) -> taffy::CalcHandle {
    static INIT: Once = Once::new();
    INIT.call_once(|| taffy::set_custom_calc_resolver(resolve_math_calc));
    taffy::custom_calc_handle(id.raw())
}

/// Quantizes a CSS length in logical px to Blink's `LayoutUnit` grid (`1 / (64 * dpr)`),
/// matching Blink's `f32` zoom (`px * scale`) and `LayoutUnit(float)` truncation toward zero
/// for positive and negative box edges (`margin`, `padding`, `gap`, `inset`).
#[inline]
pub(crate) fn quantize_layout_unit(px: f32, dpr: f32) -> f32 {
    if !px.is_finite() {
        return px;
    }
    let scale = if dpr.is_finite() { dpr.max(1.0) } else { 1.0 };
    let zoomed = px * scale;
    let units = (zoomed * 64.0).trunc();
    let quantized = (f64::from(units) / (f64::from(scale) * 64.0)) as f32;
    if quantized == 0.0 { 0.0 } else { quantized }
}

fn edge_lp(d: Dim, dpr: f32) -> LengthPercentage {
    match d {
        Dim::Point(px) => LengthPercentage::length(quantize_layout_unit(px, dpr)),
        Dim::Calc(px, pct) if pct == 0.0 => LengthPercentage::length(quantize_layout_unit(px, dpr)),
        _ => to_lp(d),
    }
}

fn edge_lpa(d: Dim, dpr: f32) -> LengthPercentageAuto {
    match d {
        Dim::Point(px) => LengthPercentageAuto::length(quantize_layout_unit(px, dpr)),
        Dim::Calc(px, pct) if pct == 0.0 => {
            LengthPercentageAuto::length(quantize_layout_unit(px, dpr))
        }
        _ => to_lpa(d),
    }
}

pub(super) fn to_dim(d: Dim) -> Dimension {
    match d {
        Dim::Auto => Dimension::auto(),
        Dim::Point(v) => Dimension::length(v),
        Dim::Percent(v) => Dimension::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                Dimension::length(px)
            } else {
                Dimension::calc(taffy::length_percentage_calc(px, pct / 100.0))
            }
        }
        Dim::Math(id) => Dimension::calc(math_calc_handle(id)),
    }
}

pub(super) fn to_lp(d: Dim) -> LengthPercentage {
    match d {
        Dim::Auto => LengthPercentage::length(0.0),
        Dim::Point(v) => LengthPercentage::length(v),
        Dim::Percent(v) => LengthPercentage::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                LengthPercentage::length(px)
            } else {
                LengthPercentage::calc(taffy::length_percentage_calc(px, pct / 100.0))
            }
        }
        Dim::Math(id) => LengthPercentage::calc(math_calc_handle(id)),
    }
}

pub(super) fn to_lpa(d: Dim) -> LengthPercentageAuto {
    match d {
        Dim::Auto => LengthPercentageAuto::auto(),
        Dim::Point(v) => LengthPercentageAuto::length(v),
        Dim::Percent(v) => LengthPercentageAuto::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                LengthPercentageAuto::length(px)
            } else {
                LengthPercentageAuto::calc(taffy::length_percentage_calc(px, pct / 100.0))
            }
        }
        Dim::Math(id) => LengthPercentageAuto::calc(math_calc_handle(id)),
    }
}

fn css_sizing_keyword_dim(css: Option<&CssComputed>, prop: &str) -> Option<Dimension> {
    let raw = css?.declared.get(prop)?;
    match raw.trim().to_ascii_lowercase().as_str() {
        "fit-content" | "-webkit-fit-content" => Some(Dimension::fit_content()),
        "min-content" | "-webkit-min-content" => Some(Dimension::min_content()),
        "max-content" | "-webkit-max-content" => Some(Dimension::max_content()),
        _ => None,
    }
}

/// Maps `StyleComputed::justify_self` to a Taffy `AlignSelf`, resolving physical
/// `left`/`right` keywords against the alignment container's writing direction.
pub(super) fn justify_self_to_taffy(code: u8, container_rtl: bool) -> Option<AlignSelf> {
    match code {
        0 => None,
        1 => Some(AlignSelf::STRETCH),
        2 => Some(AlignSelf::START),
        3 => Some(AlignSelf::END),
        4 => Some(AlignSelf::CENTER),
        5 => Some(AlignSelf::BASELINE),
        6 => Some(AlignSelf::NORMAL),
        7 => Some(AlignSelf::LAST_BASELINE),
        8 => Some(AlignSelf::SELF_START),
        9 => Some(AlignSelf::SELF_END),
        10 => Some(if container_rtl { AlignSelf::END } else { AlignSelf::START }),
        11 => Some(if container_rtl { AlignSelf::START } else { AlignSelf::END }),
        _ => None,
    }
}

pub(super) fn to_taffy_style(
    s: &StyleComputed,
    css: Option<&CssComputed>,
    is_root: bool,
    is_top_layer: bool,
    root_w: f32,
    root_h: f32,
    dpr: f32,
) -> Style {
    let mut ts = Style::default();

    if is_root {
        ts.box_sizing = BoxSizing::BorderBox;
        ts.direction = if s.inherited.direction == 1 {
            Direction::Rtl
        } else {
            Direction::Ltr
        };
        if s.display == DISPLAY_BLOCK {
            ts.display = Display::Block;
            ts.size = Size {
                width: Dimension::length(root_w),
                height: Dimension::auto(),
            };
            ts.min_size = Size {
                width: LengthPercentageAuto::length(root_w),
                height: LengthPercentageAuto::length(root_h),
            };
        } else {
            ts.display = Display::Flex;
            ts.flex_direction = FlexDirection::Column;
            ts.size = Size {
                width: Dimension::length(root_w),
                height: Dimension::length(root_h),
            };
        }
        ts.padding = Rect {
            top: edge_lp(s.padding_top, dpr),
            right: edge_lp(s.padding_right, dpr),
            bottom: edge_lp(s.padding_bottom, dpr),
            left: edge_lp(s.padding_left, dpr),
        };
        return ts;
    }

    ts.display = match s.display {
        DISPLAY_FLEX | DISPLAY_INLINE_FLEX => Display::Flex,
        DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK => Display::Block,
        DISPLAY_GRID => Display::Grid,
        DISPLAY_NONE => Display::None,
        _ => Display::Flex,
    };

    ts.box_sizing = if s.box_sizing == 0 {
        BoxSizing::ContentBox
    } else {
        BoxSizing::BorderBox
    };

    ts.direction = if s.inherited.direction == 1 {
        Direction::Rtl
    } else {
        Direction::Ltr
    };

    let mut width_dim = if s.width == Dim::Auto {
        css_sizing_keyword_dim(css, "width").unwrap_or_else(Dimension::auto)
    } else {
        to_dim(s.width)
    };
    let mut height_dim = if s.height == Dim::Auto {
        css_sizing_keyword_dim(css, "height").unwrap_or_else(Dimension::auto)
    } else {
        to_dim(s.height)
    };

    // Out-of-flow boxes (especially top-layer `[popover]` / `<dialog>` whose UA style sets
    // `inset: 0; width: fit-content; height: fit-content; margin: auto;`) must size to their
    // intrinsic content instead of stretching to the full viewport when auto-centered via
    // opposite insets + auto margins. Do NOT force fit-content solely for `is_top_layer`,
    // so full-screen modals (`inset: 0; margin: 0; width: auto; height: auto;`) stretch cleanly.
    let is_oof = is_top_layer || matches!(s.position, POSITION_FIXED | POSITION_ABSOLUTE);
    if is_oof {
        let both_v_insets = s.top != Dim::Auto && s.bottom != Dim::Auto;
        let auto_v_margins = s.margin_top == Dim::Auto && s.margin_bottom == Dim::Auto;
        if s.height == Dim::Auto && both_v_insets && auto_v_margins {
            height_dim = Dimension::fit_content();
        }
        let both_h_insets = s.left != Dim::Auto && s.right != Dim::Auto;
        let auto_h_margins = s.margin_left == Dim::Auto && s.margin_right == Dim::Auto;
        if s.width == Dim::Auto && both_h_insets && auto_h_margins {
            width_dim = Dimension::fit_content();
        }
    }

    ts.size = Size {
        width: width_dim,
        height: height_dim,
    };
    ts.min_size = Size {
        width: to_lpa(s.min_width),
        height: to_lpa(s.min_height),
    };
    ts.max_size = Size {
        width: to_lpa(s.max_width),
        height: to_lpa(s.max_height),
    };
    ts.aspect_ratio = s.aspect_ratio;

    ts.flex_grow = s.flex_grow.unwrap_or(0.0);
    ts.flex_shrink = s.flex_shrink.unwrap_or(1.0);
    ts.flex_basis = match s.flex_basis {
        Dim::Auto if s.flex.is_some_and(|f| f > 0.0) => Dimension::length(0.0),
        other => to_dim(other),
    };

    ts.flex_direction = match s.flex_direction {
        0 => FlexDirection::Row,
        1 => FlexDirection::Column,
        2 => FlexDirection::RowReverse,
        3 => FlexDirection::ColumnReverse,
        _ => FlexDirection::Column,
    };

    ts.flex_wrap = match s.flex_wrap {
        0 => FlexWrap::NoWrap,
        1 => FlexWrap::Wrap,
        2 => FlexWrap::WrapReverse,
        _ => FlexWrap::NoWrap,
    };

    ts.align_items = match s.align_items {
        0 => AlignItems::STRETCH,
        1 => AlignItems::FLEX_START,
        2 => AlignItems::FLEX_END,
        3 => AlignItems::CENTER,
        4 => AlignItems::BASELINE,
        6 => AlignItems::LAST_BASELINE,
        _ => AlignItems::STRETCH,
    };

    if s.display == DISPLAY_GRID {
        ts.justify_items = match s.justify_items {
            1 => AlignItems::START,
            2 => AlignItems::END,
            3 => AlignItems::CENTER,
            4 => AlignItems::BASELINE,
            6 => AlignItems::LAST_BASELINE,
            _ => AlignItems::STRETCH,
        };
    }

    ts.align_self = match s.align_self {
        0 => None,
        1 => Some(AlignSelf::STRETCH),
        2 => Some(AlignSelf::FLEX_START),
        3 => Some(AlignSelf::FLEX_END),
        4 => Some(AlignSelf::CENTER),
        5 => Some(AlignSelf::BASELINE),
        7 => Some(AlignSelf::LAST_BASELINE),
        _ => None,
    };

    ts.justify_self = justify_self_to_taffy(s.justify_self, s.inherited.direction == 1);

    ts.align_content = match s.align_content {
        0 => AlignContent::NORMAL,
        1 => AlignContent::FLEX_START,
        2 => AlignContent::FLEX_END,
        3 => AlignContent::CENTER,
        4 => AlignContent::SPACE_BETWEEN,
        5 => AlignContent::SPACE_AROUND,
        6 => AlignContent::SPACE_EVENLY,
        7 => AlignContent::STRETCH,
        _ => AlignContent::NORMAL,
    };

    ts.justify_content = if s.display == DISPLAY_GRID
        && css.is_some_and(|c| {
            matches!(
                c.justify_content,
                bake_css::CssAlign::Normal
                    | bake_css::CssAlign::Auto
                    | bake_css::CssAlign::Stretch
            )
        }) {
        JustifyContent::NORMAL
    } else {
        match s.justify_content {
            0 => JustifyContent::FLEX_START,
            1 => JustifyContent::FLEX_END,
            2 => JustifyContent::CENTER,
            3 => JustifyContent::SPACE_BETWEEN,
            4 => JustifyContent::SPACE_AROUND,
            5 => JustifyContent::SPACE_EVENLY,
            _ => JustifyContent::FLEX_START,
        }
    };

    let gap_lp = |explicit: Option<f32>, css_len: Option<bake_css::Length>| {
        if let Some(v) = explicit.or(s.gap) {
            LengthPercentage::length(quantize_layout_unit(v, dpr))
        } else if let Some(l) = css_len {
            edge_lp(crate::css_bridge::len_to_dim(l, Dim::Point(0.0)), dpr)
        } else {
            LengthPercentage::length(0.0)
        }
    };
    ts.gap = Size {
        width: gap_lp(s.column_gap, css.map(|c| c.column_gap)),
        height: gap_lp(s.row_gap, css.map(|c| c.row_gap)),
    };

    ts.padding = Rect {
        top: edge_lp(s.padding_top, dpr),
        right: edge_lp(s.padding_right, dpr),
        bottom: edge_lp(s.padding_bottom, dpr),
        left: edge_lp(s.padding_left, dpr),
    };

    ts.margin = Rect {
        top: edge_lpa(s.margin_top, dpr),
        right: edge_lpa(s.margin_right, dpr),
        bottom: edge_lpa(s.margin_bottom, dpr),
        left: edge_lpa(s.margin_left, dpr),
    };

    ts.border = if s.border_is_ring {
        Rect::zero()
    } else {
        Rect {
            top: LengthPercentage::length(s.border_width_top),
            right: LengthPercentage::length(s.border_width_right),
            bottom: LengthPercentage::length(s.border_width_bottom),
            left: LengthPercentage::length(s.border_width_left),
        }
    };

    ts.position = if is_top_layer {
        Position::Viewport
    } else {
        match s.position {
            POSITION_STATIC => Position::Static,
            POSITION_RELATIVE => Position::Relative,
            POSITION_ABSOLUTE => Position::Absolute,
            POSITION_FIXED => Position::Fixed,
            POSITION_STICKY => Position::Sticky,
            _ => Position::Static,
        }
    };

    // Blink quantizes fixed CSS box edges and offsets in 1/(64*dpr) layout units;
    // percentages still resolve against the containing block's size in Taffy.
    ts.inset = Rect {
        top: edge_lpa(s.top, dpr),
        right: edge_lpa(s.right, dpr),
        bottom: edge_lpa(s.bottom, dpr),
        left: edge_lpa(s.left, dpr),
    };

    let map_ov = |v: u8| match v {
        1 => Overflow::Hidden,
        2 => Overflow::Scroll,
        _ => Overflow::Visible,
    };
    ts.overflow = taffy::Point {
        x: map_ov(s.overflow_x),
        y: map_ov(s.overflow_y),
    };

    // Transform/filter out-of-flow containing block (vendor/taffy patch 11)
    if s.establishes_fixed_cb() {
        ts.contains_out_of_flow = true;
    }

    apply_grid_style(&mut ts, s, css);
    ts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::{InheritedStyle, StyleSpecified};
    use crate::tags::Tag;

    fn default_computed() -> StyleComputed {
        StyleComputed::resolve(
            Tag::View,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        )
    }

    #[test]
    fn dim_conversions_handle_auto_point_percent_and_calc() {
        assert_eq!(to_dim(Dim::Auto), Dimension::auto());
        assert_eq!(to_dim(Dim::Point(12.0)), Dimension::length(12.0));
        assert_eq!(to_dim(Dim::Percent(50.0)), Dimension::percent(0.5));
        assert_eq!(to_dim(Dim::Calc(10.0, 0.0)), Dimension::length(10.0));

        assert_eq!(to_lp(Dim::Auto), LengthPercentage::length(0.0));
        assert_eq!(to_lpa(Dim::Auto), LengthPercentageAuto::auto());
        assert_eq!(to_lpa(Dim::Percent(25.0)), LengthPercentageAuto::percent(0.25));
    }

    #[test]
    fn to_taffy_style_handles_oof_auto_centering_and_flex_shorthand() {
        let mut s = default_computed();
        s.position = POSITION_FIXED;
        s.top = Dim::Point(0.0);
        s.bottom = Dim::Point(0.0);
        s.left = Dim::Point(0.0);
        s.right = Dim::Point(0.0);
        s.margin_top = Dim::Auto;
        s.margin_bottom = Dim::Auto;
        s.margin_left = Dim::Auto;
        s.margin_right = Dim::Auto;
        let ts = to_taffy_style(&s, None, false, true, 390.0, 844.0, 1.0);
        assert_eq!(ts.position, Position::Viewport);
        assert_eq!(ts.size.width, Dimension::fit_content());
        assert_eq!(ts.size.height, Dimension::fit_content());

        // Full-screen modal with margin: 0 keeps auto width/height
        s.margin_top = Dim::Point(0.0);
        s.margin_bottom = Dim::Point(0.0);
        s.margin_left = Dim::Point(0.0);
        s.margin_right = Dim::Point(0.0);
        let full = to_taffy_style(&s, None, false, true, 390.0, 844.0, 1.0);
        assert_eq!(full.size.width, Dimension::auto());
        assert_eq!(full.size.height, Dimension::auto());

        // Positive flex shorthand sets basis=0, grow=f, shrink=1
        let mut spec = StyleSpecified::default();
        spec.set(crate::style_keys::StyleKey::Flex, 2.0, crate::style_keys::UNIT_POINT);
        let flex_s = StyleComputed::resolve(Tag::View, &spec, InheritedStyle::default(), 390.0, 844.0, 16.0);
        let fts = to_taffy_style(&flex_s, None, false, false, 390.0, 844.0, 1.0);
        assert_eq!(fts.flex_grow, 2.0);
        assert_eq!(fts.flex_shrink, 1.0);
        assert_eq!(fts.flex_basis, Dimension::length(0.0));

        // Ring border does not consume layout border space
        let mut ring_s = default_computed();
        ring_s.border_width_top = 2.0;
        ring_s.border_is_ring = true;
        let rts = to_taffy_style(&ring_s, None, false, false, 390.0, 844.0, 1.0);
        assert_eq!(rts.border, Rect::zero());
    }

    #[test]
    fn chromium_probed_box_edges_quantize_at_1_over_64_dpr() {
        // Measured in Playwright Chromium (`--force-device-scale-factor={1,1.25,1.5,2,2.625,3}`)
        // across margin, padding, gap, position:absolute inset, and position:relative inset.
        // Every negative value matched `-units` (truncation toward zero) across all 6 scales.
        const SCALES: [f32; 6] = [1.0, 1.25, 1.5, 2.0, 2.625, 3.0];
        const CASES: &[(f32, [i32; 6])] = &[
            (2.4, [153, 192, 230, 307, 403, 460]), // 0.15rem
            (1.3, [83, 104, 124, 166, 218, 249]),  // f32 vs f64 discriminator at 1.25x (104 vs 103)
            (3.7, [236, 296, 355, 473, 621, 710]),
            (0.5, [32, 40, 48, 64, 84, 96]),
            (10.125, [648, 810, 972, 1296, 1701, 1944]),
            (0.7, [44, 56, 67, 89, 117, 134]),     // f32 vs f64 discriminator at 1.25x (56 vs 55)
            (0.1, [6, 8, 9, 12, 16, 19]),
            (0.01, [0, 0, 0, 1, 1, 1]),
            (0.333, [21, 26, 31, 42, 55, 63]),
            (5.25, [336, 420, 504, 672, 882, 1008]),
            (7.89, [504, 631, 757, 1009, 1325, 1514]),
            (12.345, [790, 987, 1185, 1580, 2073, 2370]),
            (1.5, [96, 120, 144, 192, 252, 288]),
            (1.999, [127, 159, 191, 255, 335, 383]),
            (0.0078125, [0, 0, 0, 1, 1, 1]),
            (0.015625, [1, 1, 1, 2, 2, 3]),
            (0.0234375, [1, 1, 2, 3, 3, 4]),
            // Additional 1.25x / 1.5x / 2.625x f32 boundary discriminators probed in Chromium:
            (1.4, [89, 112, 134, 179, 235, 268]),
            (1.8, [115, 144, 172, 230, 302, 345]),
            (2.6, [166, 208, 249, 332, 436, 499]),
            (2.8, [179, 224, 268, 358, 470, 537]),
            (3.6, [230, 288, 345, 460, 604, 691]),
            (3.8, [243, 304, 364, 486, 638, 729]),
            (4.2, [268, 336, 403, 537, 705, 806]),
            (5.6, [358, 448, 537, 716, 940, 1075]),
            (7.2, [460, 576, 691, 921, 1209, 1382]),
            (8.4, [537, 672, 806, 1075, 1411, 1612]),
            (11.2, [716, 896, 1075, 1433, 1881, 2150]),
            (14.4, [921, 1152, 1382, 1843, 2419, 2764]),
            (16.8, [1075, 1344, 1612, 2150, 2822, 3225]),
            (0.9, [57, 72, 86, 115, 151, 172]),
            (1.9, [121, 152, 182, 243, 319, 364]),
            (2.1, [134, 168, 201, 268, 352, 403]),
            (2.3, [147, 184, 220, 294, 386, 441]),
            (3.1, [198, 248, 297, 396, 520, 595]),
            (3.3, [211, 264, 316, 422, 554, 633]),
            (4.1, [262, 328, 393, 524, 688, 787]),
            (4.7, [300, 376, 451, 601, 789, 902]),
            (5.1, [326, 408, 489, 652, 856, 979]),
            (6.1, [390, 488, 585, 780, 1024, 1171]),
            (0.35, [22, 28, 33, 44, 58, 67]),
            (0.45, [28, 36, 43, 57, 75, 86]),
            (0.65, [41, 52, 62, 83, 109, 124]),
            (0.95, [60, 76, 91, 121, 159, 182]),
            (1.15, [73, 92, 110, 147, 193, 220]),
            (1.65, [105, 132, 158, 211, 277, 316]),
            (2.35, [150, 188, 225, 300, 394, 451]),
        ];

        for &(base_px, units_by_scale) in CASES {
            for sign in [1i32, -1i32] {
                let px = base_px * (sign as f32);
                for (dpr, base_units) in SCALES.into_iter().zip(units_by_scale) {
                    let expected_units = base_units * sign;
                    let scale_unit = f64::from(dpr) * 64.0;
                    let expected = (f64::from(expected_units) / scale_unit) as f32;
                    let got = quantize_layout_unit(px, dpr);
                    assert_eq!(got, expected, "quantize_layout_unit({px}, {dpr})");
                    if expected == 0.0 {
                        assert!(got.is_sign_positive(), "zero must normalize -0.0 to +0.0");
                    }

                    // Verify all four box edges route through the shared 1/(64*dpr) helper.
                    let mut s = default_computed();
                    s.margin_top = Dim::Point(px);
                    s.margin_left = Dim::Calc(px, 0.0);
                    s.top = Dim::Point(px);
                    s.left = Dim::Point(px);
                    if px >= 0.0 {
                        s.padding_top = Dim::Point(px);
                        s.padding_left = Dim::Calc(px, 0.0);
                        s.gap = Some(px);
                    }
                    let ts = to_taffy_style(&s, None, false, false, 390.0, 844.0, dpr);
                    assert_eq!(ts.margin.top, LengthPercentageAuto::length(expected));
                    assert_eq!(ts.margin.left, LengthPercentageAuto::length(expected));
                    assert_eq!(ts.inset.top, LengthPercentageAuto::length(expected));
                    assert_eq!(ts.inset.left, LengthPercentageAuto::length(expected));
                    if px >= 0.0 {
                        assert_eq!(ts.padding.top, LengthPercentage::length(expected));
                        assert_eq!(ts.padding.left, LengthPercentage::length(expected));
                        assert_eq!(ts.gap.width, LengthPercentage::length(expected));
                        assert_eq!(ts.gap.height, LengthPercentage::length(expected));
                        let root_ts = to_taffy_style(&s, None, true, false, 390.0, 844.0, dpr);
                        assert_eq!(root_ts.padding.top, LengthPercentage::length(expected));
                    }
                }
            }
        }
        // Percentages stay symbolic for Taffy resolution against containing block size.
        let mut pct_s = default_computed();
        pct_s.margin_left = Dim::Percent(10.0);
        pct_s.padding_left = Dim::Percent(5.0);
        pct_s.left = Dim::Percent(25.0);
        let pts = to_taffy_style(&pct_s, None, false, false, 390.0, 844.0, 2.625);
        assert_eq!(pts.margin.left, LengthPercentageAuto::percent(0.1));
        assert_eq!(pts.padding.left, LengthPercentage::percent(0.05));
        assert_eq!(pts.inset.left, LengthPercentageAuto::percent(0.25));
    }

    #[test]
    fn justify_self_to_taffy_maps_all_codes_for_ltr_and_rtl() {
        assert_eq!(justify_self_to_taffy(0, false), None);
        assert_eq!(justify_self_to_taffy(1, false), Some(AlignSelf::STRETCH));
        assert_eq!(justify_self_to_taffy(2, false), Some(AlignSelf::START));
        assert_eq!(justify_self_to_taffy(3, false), Some(AlignSelf::END));
        assert_eq!(justify_self_to_taffy(4, false), Some(AlignSelf::CENTER));
        assert_eq!(justify_self_to_taffy(5, false), Some(AlignSelf::BASELINE));
        assert_eq!(justify_self_to_taffy(6, false), Some(AlignSelf::NORMAL));
        assert_eq!(justify_self_to_taffy(7, false), Some(AlignSelf::LAST_BASELINE));
        assert_eq!(justify_self_to_taffy(8, false), Some(AlignSelf::SELF_START));
        assert_eq!(justify_self_to_taffy(9, false), Some(AlignSelf::SELF_END));
        // Physical left / right flip logical start / end under RTL containers.
        assert_eq!(justify_self_to_taffy(10, false), Some(AlignSelf::START));
        assert_eq!(justify_self_to_taffy(10, true), Some(AlignSelf::END));
        assert_eq!(justify_self_to_taffy(11, false), Some(AlignSelf::END));
        assert_eq!(justify_self_to_taffy(11, true), Some(AlignSelf::START));
    }
}
