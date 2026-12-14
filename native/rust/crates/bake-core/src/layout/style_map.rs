//! Pure mapping from `StyleComputed` / `bake_css::ComputedStyle` to Taffy `Style`,
//! plus fieldset and table-cell anonymous box style derivation.

use bake_css::ComputedStyle as CssComputed;
use taffy::prelude::{
    AlignContent, AlignItems, AlignSelf, BoxSizing, Dimension, Display, FlexDirection, FlexWrap,
    JustifyContent, LengthPercentage, LengthPercentageAuto, Position, Rect, Size, Style,
};
use taffy::{Direction, Overflow};

use super::grid::apply_grid_style;
use super::inline::{apply_inline_role, InlineRole};
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{Dim, StyleComputed};
use crate::tags::{
    DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
    DISPLAY_NONE,
};

/// A fieldset with a rendered legend: (the fieldset's border box, its anonymous content box, the
/// legend) from the fieldset's and the legend's own styles (see [`super::fieldset::Fieldset`]).
pub(super) fn split_styles(fieldset: Style, legend: Style) -> (Style, Style, Style) {
    let pad_top = fieldset.padding.top;
    let content = Style {
        position: Position::Relative,
        inset: Rect::auto(),
        size: Size::auto(),
        min_size: Size::auto(),
        max_size: Size::auto(),
        aspect_ratio: None,
        margin: Rect { top: LengthPercentageAuto::from(pad_top), ..Rect::zero() },
        padding: Rect::zero(),
        border: Rect::zero(),
        overflow: taffy::Point { x: Overflow::Visible, y: Overflow::Visible },
        flex_grow: 1.0,
        flex_shrink: 1.0,
        flex_basis: Dimension::auto(),
        align_self: None,
        ..fieldset.clone()
    };
    let outer = Style {
        display: Display::Flex,
        flex_direction: FlexDirection::Column,
        flex_wrap: FlexWrap::NoWrap,
        align_items: AlignItems::STRETCH,
        align_content: AlignContent::NORMAL,
        justify_content: JustifyContent::FLEX_START,
        gap: Size::zero(),
        ..fieldset
    };
    // The legend's margin box starts at the top of the border box: above the padding and border.
    let top = negated_sum(pad_top, outer.border.top);
    let legend = Style {
        margin: Rect { top, ..legend.margin },
        align_self: Some(AlignSelf::START),
        flex_grow: 0.0,
        flex_shrink: 0.0,
        flex_basis: Dimension::auto(),
        ..legend
    };
    (outer, content, legend)
}

/// A table cell's anonymous content box (see [`crate::table`]): the cell's children laid out as
/// the cell lays them out (its display, flex, grid and inline roles, its padding), with no size,
/// margin or border of its own. The table places it inside the cell's border by `vertical-align`.
/// It takes the cell's position, so a positioned cell stays the containing block of its
/// out-of-flow children.
pub(super) fn cell_content_style(cell: &Style) -> Style {
    Style {
        inset: Rect::auto(),
        size: Size::auto(),
        min_size: Size::auto(),
        max_size: Size::auto(),
        aspect_ratio: None,
        margin: Rect::zero(),
        border: Rect::zero(),
        overflow: taffy::Point { x: Overflow::Visible, y: Overflow::Visible },
        box_sizing: BoxSizing::BorderBox,
        flex_grow: 0.0,
        flex_shrink: 1.0,
        flex_basis: Dimension::auto(),
        align_self: None,
        item_is_table: false,
        bake_inline: false,
        ..cell.clone()
    }
}

/// `-(a + b)` for two lengths or percentages.
fn negated_sum(a: LengthPercentage, b: LengthPercentage) -> LengthPercentageAuto {
    let parts = |v: LengthPercentage| {
        let raw = v.into_raw();
        match raw.tag() {
            taffy::CompactLength::LENGTH_TAG => (raw.value(), 0.0),
            taffy::CompactLength::PERCENT_TAG => (0.0, raw.value()),
            _ => (0.0, 0.0),
        }
    };
    let (ap, ar) = parts(a);
    let (bp, br) = parts(b);
    let (px, ratio) = (-(ap + bp), -(ar + br));
    if ratio == 0.0 {
        LengthPercentageAuto::length(px)
    } else {
        LengthPercentageAuto::calc(taffy::length_percentage_calc(px, ratio))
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

pub(super) fn to_taffy_style(
    s: &StyleComputed,
    css: Option<&CssComputed>,
    is_root: bool,
    is_top_layer: bool,
    inline: InlineRole,
    root_w: f32,
    root_h: f32,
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
            top: to_lp(s.padding_top),
            right: to_lp(s.padding_right),
            bottom: to_lp(s.padding_bottom),
            left: to_lp(s.padding_left),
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

    // RN/CSS `flex` shorthand: flex: N (N > 0) -> grow=N, shrink=1, basis=0 unless overridden
    if let Some(f) = s.flex {
        if f > 0.0 {
            ts.flex_grow = s.flex_grow.unwrap_or(f);
            ts.flex_shrink = s.flex_shrink.unwrap_or(1.0);
            ts.flex_basis = match s.flex_basis {
                Dim::Auto => Dimension::length(0.0),
                other => to_dim(other),
            };
        } else {
            ts.flex_grow = s.flex_grow.unwrap_or(0.0);
            ts.flex_shrink = s.flex_shrink.unwrap_or(if f < 0.0 { -f } else { 0.0 });
            ts.flex_basis = to_dim(s.flex_basis);
        }
    } else {
        ts.flex_grow = s.flex_grow.unwrap_or(0.0);
        ts.flex_shrink = s.flex_shrink.unwrap_or(1.0);
        ts.flex_basis = to_dim(s.flex_basis);
    }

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

    let row_gap = s.row_gap.or(s.gap).unwrap_or(0.0);
    let col_gap = s.column_gap.or(s.gap).unwrap_or(0.0);
    ts.gap = Size {
        width: LengthPercentage::length(col_gap),
        height: LengthPercentage::length(row_gap),
    };

    ts.padding = Rect {
        top: to_lp(s.padding_top),
        right: to_lp(s.padding_right),
        bottom: to_lp(s.padding_bottom),
        left: to_lp(s.padding_left),
    };

    ts.margin = Rect {
        top: to_lpa(s.margin_top),
        right: to_lpa(s.margin_right),
        bottom: to_lpa(s.margin_bottom),
        left: to_lpa(s.margin_left),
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
            _ => Position::Relative,
        }
    };

    // Blink stores fixed CSS offsets in 1/64px layout units before adding the
    // containing block's origin. Percentages still need the containing size.
    let inset = |d| match d {
        Dim::Point(px) => LengthPercentageAuto::length((px * 64.0).trunc() / 64.0),
        _ => to_lpa(d),
    };
    ts.inset = Rect {
        top: inset(s.top),
        right: inset(s.right),
        bottom: inset(s.bottom),
        left: inset(s.left),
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
    apply_inline_role(&mut ts, s, inline);
    ts
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::{InheritedStyle, StyleSpecified};
    use crate::tags::Tag;

    fn default_computed() -> StyleComputed {
        StyleComputed::resolve(
            Tag::Div,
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
    fn negated_sum_handles_lengths_and_percentages() {
        let len = negated_sum(LengthPercentage::length(8.0), LengthPercentage::length(2.0));
        assert_eq!(len, LengthPercentageAuto::length(-10.0));

        let mixed = negated_sum(LengthPercentage::length(4.0), LengthPercentage::percent(0.1));
        assert_eq!(mixed.into_raw().tag(), taffy::CompactLength::CALC_TAG);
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
        let ts = to_taffy_style(&s, None, false, true, InlineRole::None, 390.0, 844.0);
        assert_eq!(ts.position, Position::Viewport);
        assert_eq!(ts.size.width, Dimension::fit_content());
        assert_eq!(ts.size.height, Dimension::fit_content());

        // Full-screen modal with margin: 0 keeps auto width/height
        s.margin_top = Dim::Point(0.0);
        s.margin_bottom = Dim::Point(0.0);
        s.margin_left = Dim::Point(0.0);
        s.margin_right = Dim::Point(0.0);
        let full = to_taffy_style(&s, None, false, true, InlineRole::None, 390.0, 844.0);
        assert_eq!(full.size.width, Dimension::auto());
        assert_eq!(full.size.height, Dimension::auto());

        // Positive flex shorthand sets basis=0, grow=f, shrink=1
        let mut flex_s = default_computed();
        flex_s.flex = Some(2.0);
        let fts = to_taffy_style(&flex_s, None, false, false, InlineRole::None, 390.0, 844.0);
        assert_eq!(fts.flex_grow, 2.0);
        assert_eq!(fts.flex_shrink, 1.0);
        assert_eq!(fts.flex_basis, Dimension::length(0.0));

        // Ring border does not consume layout border space
        let mut ring_s = default_computed();
        ring_s.border_width_top = 2.0;
        ring_s.border_is_ring = true;
        let rts = to_taffy_style(&ring_s, None, false, false, InlineRole::None, 390.0, 844.0);
        assert_eq!(rts.border, Rect::zero());
    }

    #[test]
    fn split_styles_and_cell_content_style_preserve_expected_properties() {
        let mut fs = Style::default();
        fs.display = Display::Grid;
        fs.padding.top = LengthPercentage::length(12.0);
        fs.border.top = LengthPercentage::length(2.0);
        let (outer, content, legend) = split_styles(fs, Style::default());
        assert_eq!(outer.display, Display::Flex);
        assert_eq!(content.display, Display::Grid);
        assert_eq!(content.margin.top, LengthPercentageAuto::length(12.0));
        assert_eq!(legend.margin.top, LengthPercentageAuto::length(-14.0));

        let mut cell = Style::default();
        cell.padding.left = LengthPercentage::length(8.0);
        cell.border.left = LengthPercentage::length(1.0);
        cell.item_is_table = true;
        let inner = cell_content_style(&cell);
        assert_eq!(inner.padding.left, LengthPercentage::length(8.0));
        assert_eq!(inner.border, Rect::zero());
        assert!(!inner.item_is_table);
    }
}
