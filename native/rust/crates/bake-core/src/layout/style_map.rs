//! Pure mapping from `StyleComputed` / `bake_css::ComputedStyle` to Taffy `Style`.

use std::cell::Cell;
use std::sync::Once;

use bake_css::{ComputedStyle as CssComputed, MathId};
use taffy::prelude::{
    AlignContent, AlignItems, AlignSelf, BoxSizing, Dimension, Display, FlexDirection, FlexWrap,
    JustifyContent, LengthPercentage, LengthPercentageAuto, Position, Rect, Size, Style,
};
use taffy::{Direction, Overflow};

use super::device_grid::DeviceGrid;
use super::grid::apply_grid_style;
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{Dim, StyleComputed};
use crate::tags::{
    DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
    DISPLAY_NONE,
};

std::thread_local! {
    // Taffy's resolver takes no context. The scale is that of the document in layout on this thread.
    static MATH_GRID: Cell<DeviceGrid> = const { Cell::new(DeviceGrid::ONE) };
}

pub(super) fn set_math_grid(grid: DeviceGrid) {
    MATH_GRID.with(|g| g.set(grid));
}

/// The expression has CSS lengths in it, so it is evaluated in CSS pixels. Taffy cuts the result.
fn resolve_math_calc(raw_id: u32, basis: f32) -> f32 {
    MathId::from_raw(raw_id).map_or(0.0, |id| {
        let grid = MATH_GRID.with(Cell::get);
        let v = grid.device(id.eval(f64::from(grid.css(basis))) as f32);
        if v.is_finite() { v } else { 0.0 }
    })
}

pub(super) fn math_calc_handle(id: MathId) -> taffy::CalcHandle {
    static INIT: Once = Once::new();
    INIT.call_once(|| taffy::set_custom_calc_resolver(resolve_math_calc));
    taffy::custom_calc_handle(id.raw())
}

pub(super) fn to_dim(d: Dim, grid: DeviceGrid) -> Dimension {
    match d {
        Dim::Auto => Dimension::auto(),
        Dim::Point(v) => Dimension::length(grid.cut(v)),
        Dim::Percent(v) => Dimension::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                Dimension::length(grid.cut(px))
            } else {
                Dimension::calc(taffy::length_percentage_calc(grid.device(px), pct / 100.0))
            }
        }
        Dim::Math(id) => Dimension::calc(math_calc_handle(id)),
    }
}

pub(super) fn to_lp(d: Dim, grid: DeviceGrid) -> LengthPercentage {
    match d {
        Dim::Auto => LengthPercentage::length(0.0),
        Dim::Point(v) => LengthPercentage::length(grid.cut(v)),
        Dim::Percent(v) => LengthPercentage::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                LengthPercentage::length(grid.cut(px))
            } else {
                LengthPercentage::calc(taffy::length_percentage_calc(grid.device(px), pct / 100.0))
            }
        }
        Dim::Math(id) => LengthPercentage::calc(math_calc_handle(id)),
    }
}

pub(super) fn to_lpa(d: Dim, grid: DeviceGrid) -> LengthPercentageAuto {
    match d {
        Dim::Auto => LengthPercentageAuto::auto(),
        Dim::Point(v) => LengthPercentageAuto::length(grid.cut(v)),
        Dim::Percent(v) => LengthPercentageAuto::percent(v / 100.0),
        Dim::Calc(px, pct) => {
            if pct == 0.0 {
                LengthPercentageAuto::length(grid.cut(px))
            } else {
                LengthPercentageAuto::calc(taffy::length_percentage_calc(grid.device(px), pct / 100.0))
            }
        }
        Dim::Math(id) => LengthPercentageAuto::calc(math_calc_handle(id)),
    }
}

fn css_sizing_keyword_dim(css: Option<&CssComputed>, prop: &str) -> Option<Dimension> {
    let raw = css?.declared.get(prop)?.trim();
    let is = |keyword: &str, prefixed: &str| raw.eq_ignore_ascii_case(keyword) || raw.eq_ignore_ascii_case(prefixed);
    if is("fit-content", "-webkit-fit-content") {
        Some(Dimension::fit_content())
    } else if is("min-content", "-webkit-min-content") {
        Some(Dimension::min_content())
    } else if is("max-content", "-webkit-max-content") {
        Some(Dimension::max_content())
    } else {
        None
    }
}

/// `width: min-content`, which the computed style has as `auto`.
pub(crate) fn is_min_content_wide(css: Option<&CssComputed>) -> bool {
    css_sizing_keyword_dim(css, "width") == Some(Dimension::min_content())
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
    grid: DeviceGrid,
) -> Style {
    let (root_w, root_h) = (grid.cut(root_w), grid.cut(root_h));
    let mut ts = Style::default();

    if is_root {
        ts.box_sizing = BoxSizing::BorderBox;
        ts.direction = if s.inherited.direction == 1 {
            Direction::Rtl
        } else {
            Direction::Ltr
        };
        // The window. What the page adds to it lies in the boxes of `page_root`.
        ts.display = Display::Block;
        ts.size = Size {
            width: Dimension::length(root_w),
            height: Dimension::length(root_h),
        };
        ts.padding = Rect {
            top: to_lp(s.padding_top, grid),
            right: to_lp(s.padding_right, grid),
            bottom: to_lp(s.padding_bottom, grid),
            left: to_lp(s.padding_left, grid),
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
        to_dim(s.width, grid)
    };
    let mut height_dim = if s.height == Dim::Auto {
        css_sizing_keyword_dim(css, "height").unwrap_or_else(Dimension::auto)
    } else {
        to_dim(s.height, grid)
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
        width: to_lpa(s.min_width, grid),
        height: to_lpa(s.min_height, grid),
    };
    ts.max_size = Size {
        width: to_lpa(s.max_width, grid),
        height: to_lpa(s.max_height, grid),
    };
    ts.aspect_ratio = s.aspect_ratio.used(None);

    ts.flex_grow = s.flex_grow.unwrap_or(0.0);
    ts.flex_shrink = s.flex_shrink.unwrap_or(1.0);
    ts.flex_basis = match s.flex_basis {
        Dim::Auto if s.flex.is_some_and(|f| f > 0.0) => Dimension::length(0.0),
        other => to_dim(other, grid),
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
        8 => AlignContent::START,
        9 => AlignContent::END,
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
            LengthPercentage::length(grid.cut(v))
        } else if let Some(l) = css_len {
            to_lp(crate::css_bridge::len_to_dim(l, Dim::Point(0.0)), grid)
        } else {
            LengthPercentage::length(0.0)
        }
    };
    ts.gap = Size {
        width: gap_lp(s.column_gap, css.map(|c| c.column_gap)),
        height: gap_lp(s.row_gap, css.map(|c| c.row_gap)),
    };

    ts.padding = Rect {
        top: to_lp(s.padding_top, grid),
        right: to_lp(s.padding_right, grid),
        bottom: to_lp(s.padding_bottom, grid),
        left: to_lp(s.padding_left, grid),
    };

    ts.margin = Rect {
        top: to_lpa(s.margin_top, grid),
        right: to_lpa(s.margin_right, grid),
        bottom: to_lpa(s.margin_bottom, grid),
        left: to_lpa(s.margin_left, grid),
    };

    ts.border = if s.border_is_ring {
        Rect::zero()
    } else {
        Rect {
            top: LengthPercentage::length(grid.cut(s.border_width_top)),
            right: LengthPercentage::length(grid.cut(s.border_width_right)),
            bottom: LengthPercentage::length(grid.cut(s.border_width_bottom)),
            left: LengthPercentage::length(grid.cut(s.border_width_left)),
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

    ts.inset = Rect {
        top: to_lpa(s.top, grid),
        right: to_lpa(s.right, grid),
        bottom: to_lpa(s.bottom, grid),
        left: to_lpa(s.left, grid),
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

    apply_grid_style(&mut ts, s, css, grid);
    if s.display == DISPLAY_CONTENTS { without_box(ts) } else { ts }
}

/// The style of the box that stands for one with `display: contents`. CSS has none, so this one is as its content: no
/// size, no edges and no place of its own. What it says to its children stays.
fn without_box(ts: Style) -> Style {
    Style {
        display: ts.display,
        direction: ts.direction,
        text_align: ts.text_align,
        flex_direction: ts.flex_direction,
        flex_wrap: ts.flex_wrap,
        align_items: ts.align_items,
        align_content: ts.align_content,
        justify_items: ts.justify_items,
        justify_content: ts.justify_content,
        gap: ts.gap,
        ..Style::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::{InheritedStyle, StyleSpecified};
    use crate::tags::Tag;

    /// One device pixel per CSS pixel.
    const CSS: DeviceGrid = DeviceGrid::ONE;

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
        assert_eq!(to_dim(Dim::Auto, CSS), Dimension::auto());
        assert_eq!(to_dim(Dim::Point(12.0), CSS), Dimension::length(12.0));
        assert_eq!(to_dim(Dim::Percent(50.0), CSS), Dimension::percent(0.5));
        assert_eq!(to_dim(Dim::Calc(10.0, 0.0), CSS), Dimension::length(10.0));

        assert_eq!(to_lp(Dim::Auto, CSS), LengthPercentage::length(0.0));
        assert_eq!(to_lpa(Dim::Auto, CSS), LengthPercentageAuto::auto());
        assert_eq!(to_lpa(Dim::Percent(25.0), CSS), LengthPercentageAuto::percent(0.25));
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
        let ts = to_taffy_style(&s, None, false, true, 390.0, 844.0, CSS);
        assert_eq!(ts.position, Position::Viewport);
        assert_eq!(ts.size.width, Dimension::fit_content());
        assert_eq!(ts.size.height, Dimension::fit_content());

        // Full-screen modal with margin: 0 keeps auto width/height
        s.margin_top = Dim::Point(0.0);
        s.margin_bottom = Dim::Point(0.0);
        s.margin_left = Dim::Point(0.0);
        s.margin_right = Dim::Point(0.0);
        let full = to_taffy_style(&s, None, false, true, 390.0, 844.0, CSS);
        assert_eq!(full.size.width, Dimension::auto());
        assert_eq!(full.size.height, Dimension::auto());

        // Positive flex shorthand sets basis=0, grow=f, shrink=1
        let mut spec = StyleSpecified::default();
        spec.set(crate::style_keys::StyleKey::Flex, 2.0, crate::style_keys::UNIT_POINT);
        let flex_s = StyleComputed::resolve(Tag::View, &spec, InheritedStyle::default(), 390.0, 844.0, 16.0);
        let fts = to_taffy_style(&flex_s, None, false, false, 390.0, 844.0, CSS);
        assert_eq!(fts.flex_grow, 2.0);
        assert_eq!(fts.flex_shrink, 1.0);
        assert_eq!(fts.flex_basis, Dimension::length(0.0));

        // Ring border does not consume layout border space
        let mut ring_s = default_computed();
        ring_s.border_width_top = 2.0;
        ring_s.border_is_ring = true;
        let rts = to_taffy_style(&ring_s, None, false, false, 390.0, 844.0, CSS);
        assert_eq!(rts.border, Rect::zero());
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
