//! Merging cascaded `bake-css` computed styles with RN/inline `StyleSpecified` overrides.

use bake_css::{
    ComputedStyle as CssComputed, CssAlign, CssBackgroundClip, CssBoxSizing, CssDirection,
    CssDisplay, CssFilterOp, CssFlexBasis, CssFlexDirection, CssFlexWrap, CssGridAutoFlow,
    CssLineHeight, CssOverflowWrap, CssPointerEvents, CssPosition, CssTextAlign, CssTextOverflow,
    CssTextTransform, CssTouchAction, CssVisibility, CssWordBreak,
};

use super::convert::{
    align_to_u8, argb_to_rgba, border_style_to_u8, count_grid_tracks, cursor_to_u8,
    extract_box_shadow_and_ring, gradient_from_css, justify_to_u8, len_to_dim, length_to_pct_px,
    object_fit_to_u8, overflow_to_u8, parse_blur_from_css_str, resolve_border_radius,
    resolve_line_height, rgba_to_argb, transform_from_css_ops, white_space_to_u8,
};
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{Dim, InheritedStyle, StyleComputed, StyleSpecified};
use crate::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX, DISPLAY_NONE,
};

/// The cascade parent `node`'s children inherit from: its stylesheet style with its own inline
/// `style` on top for the inherited text properties. Inline style is part of the cascade (CSS
/// Cascade 4 §6.1), so a child inherits a parent's inline `font-weight` as it inherits a class's;
/// on native every RN style is inline. None when the inline style sets none of them.
pub(crate) fn inherit_inline_style(
    css: &CssComputed,
    inline: &StyleSpecified,
    inherited: &InheritedStyle,
) -> Option<CssComputed> {
    let mut out: Option<CssComputed> = None;
    for entry in &inline.entries {
        let Some(key) = StyleKey::from_u16(entry.key) else {
            continue;
        };
        if !matches!(
            key,
            StyleKey::Color
                | StyleKey::FontSize
                | StyleKey::FontWeight
                | StyleKey::FontStyle
                | StyleKey::LetterSpacing
                | StyleKey::LineHeight
                | StyleKey::TextAlign
        ) {
            continue;
        }
        let o = out.get_or_insert_with(|| css.clone());
        match key {
            StyleKey::Color => o.color = argb_to_rgba(inherited.color),
            StyleKey::FontSize => o.font_size = f64::from(inherited.font_size),
            StyleKey::FontWeight => o.font_weight = i64::from(inherited.font_weight),
            StyleKey::FontStyle => o.italic = inherited.font_style == 1,
            StyleKey::LetterSpacing => o.letter_spacing = f64::from(inherited.letter_spacing),
            StyleKey::LineHeight if inherited.line_height > 0.0 => {
                o.line_height = CssLineHeight::Px(f64::from(inherited.line_height));
            }
            StyleKey::LineHeight => o.line_height = CssLineHeight::Normal,
            StyleKey::TextAlign => {
                o.text_align = match inherited.text_align {
                    0 => CssTextAlign::Start,
                    1 => CssTextAlign::Center,
                    2 => CssTextAlign::End,
                    3 => CssTextAlign::Justify,
                    _ => CssTextAlign::Start,
                };
            }
            _ => {}
        }
    }
    out
}

/// Clones `css` with `color` synced to `color_argb` when a motion transition or animation
/// overrode `computed.inherited.color` on a CSS-styled element, so descendant SVGs (`currentColor`)
/// and nested CSS elements inherit the interpolated color instead of the un-transitioned CSS target.
pub(crate) fn inherit_motion_color(css: &CssComputed, color_argb: u32) -> Option<CssComputed> {
    if rgba_to_argb(css.color) == color_argb {
        return None;
    }
    let mut out = css.clone();
    out.color = argb_to_rgba(color_argb);
    Some(out)
}

/// Convert a `bake-css` `ComputedStyle` into a `bake-core` `StyleComputed`, preserving
/// RN tag defaults when CSS did not override them, and then layering inline numeric
/// `StyleSpecified` on top so inline `style` ALWAYS wins over stylesheets!
pub fn merge_css_and_inline(
    tag: Tag,
    css: &CssComputed,
    inline: &StyleSpecified,
    parent_inherited: InheritedStyle,
    viewport_w: f32,
    viewport_h: f32,
    root_font_size: f32,
    dpr: f32,
) -> StyleComputed {
    let defs = tag.defaults();

    // Start from CSS computed values (preserving RN defaults for RN tags where CSS didn't declare them).
    let css_declared = |prop: &str| css.declared.contains_key(prop);

    let inline_display = inline.get(StyleKey::Display).map(|e| e.value as u8);
    let button_intrinsic_center = tag == Tag::Button
        && match inline_display {
            Some(d) => matches!(d, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK),
            None => matches!(css.display, CssDisplay::InlineBlock | CssDisplay::Block),
        };

    let display = if tag.is_rn_primitive() && !css_declared("display") {
        defs.display
    } else if button_intrinsic_center {
        // Browser `<button>` centers children vertically (and aligns horizontally via `text-align`)
        // under UA `display: inline-block` as well as when blockified to `display: block` by a
        // flex/grid parent, `position: absolute`/`fixed`, or author `display: block`.
        DISPLAY_FLEX
    } else {
        match css.display {
            CssDisplay::Flex => DISPLAY_FLEX,
            CssDisplay::Block | CssDisplay::ListItem => DISPLAY_BLOCK,
            CssDisplay::Grid | CssDisplay::InlineGrid => DISPLAY_GRID,
            CssDisplay::None => DISPLAY_NONE,
            CssDisplay::Inline => DISPLAY_INLINE,
            CssDisplay::InlineBlock => DISPLAY_INLINE_BLOCK,
            CssDisplay::InlineFlex => DISPLAY_INLINE_FLEX,
            CssDisplay::Contents => DISPLAY_CONTENTS,
        }
    };

    let box_sizing = if tag.is_rn_primitive() && !css_declared("box-sizing") {
        defs.box_sizing
    } else {
        match css.box_sizing {
            CssBoxSizing::ContentBox => 0,
            CssBoxSizing::BorderBox => 1,
        }
    };

    let flex_direction = if tag.is_rn_primitive() && !css_declared("flex-direction") {
        defs.flex_direction
    } else {
        match css.flex_direction {
            CssFlexDirection::Row => 0,
            CssFlexDirection::Column => 1,
            CssFlexDirection::RowReverse => 2,
            CssFlexDirection::ColumnReverse => 3,
        }
    };

    let flex_wrap = match css.flex_wrap {
        CssFlexWrap::Nowrap => 0,
        CssFlexWrap::Wrap => 1,
        CssFlexWrap::WrapReverse => 2,
    };

    let position = match css.position {
        CssPosition::Static => {
            if tag.is_rn_primitive() && !css_declared("position") {
                POSITION_RELATIVE
            } else {
                POSITION_STATIC
            }
        }
        CssPosition::Relative => POSITION_RELATIVE,
        CssPosition::Absolute => POSITION_ABSOLUTE,
        CssPosition::Fixed => POSITION_FIXED,
        CssPosition::Sticky => POSITION_STICKY,
    };

    let font_size = css.font_size as f32;
    let line_height = resolve_line_height(css.line_height, css.font_size, dpr);

    let text_align = match css.text_align {
        CssTextAlign::Start | CssTextAlign::Left => 0,
        CssTextAlign::Center => 1,
        CssTextAlign::Right | CssTextAlign::End => 2,
        CssTextAlign::Justify => 3,
    };

    let direction = match css.direction {
        CssDirection::Ltr => 0,
        CssDirection::Rtl => 1,
    };

    let text_transform = match css.text_transform {
        CssTextTransform::None => 0,
        CssTextTransform::Uppercase => 1,
        CssTextTransform::Lowercase => 2,
        CssTextTransform::Capitalize => 3,
    };

    let text_wrap = match css.c1.text_wrap {
        bake_css::CssTextWrap::Auto | bake_css::CssTextWrap::Wrap => 0,
        bake_css::CssTextWrap::Nowrap => 1,
        bake_css::CssTextWrap::Balance => 2,
        bake_css::CssTextWrap::Pretty => 3,
    };

    let white_space = white_space_to_u8(css.white_space, css.c1.text_wrap);

    let word_break = match css.c1.word_break {
        CssWordBreak::Normal | CssWordBreak::BreakWord => 0,
        CssWordBreak::BreakAll => 1,
        CssWordBreak::KeepAll => 2,
    };

    let overflow_wrap = match css.c1.overflow_wrap {
        CssOverflowWrap::Normal => 0,
        CssOverflowWrap::BreakWord => 1,
        CssOverflowWrap::Anywhere => 2,
    };

    let text_overflow = match css.c1.text_overflow {
        CssTextOverflow::Clip => 0,
        CssTextOverflow::Ellipsis => 1,
    };

    let visibility = match css.visibility {
        CssVisibility::Visible => 0,
        CssVisibility::Hidden | CssVisibility::Collapse => 1,
    };

    let pointer_events = match css.c1.pointer_events {
        CssPointerEvents::Auto => 0,
        CssPointerEvents::None => 1,
    };

    let mut text_decoration = 0u8;
    if css.underline_in_effect || css.text_decoration_underline {
        text_decoration |= 1;
    }
    if css.line_through_in_effect || css.text_decoration_line_through {
        text_decoration |= 2;
    }
    if css.text_decoration_overline {
        text_decoration |= 4;
    }

    let underline_offset_bits = crate::text_extras::resolve_underline_offset(
        css.c1.text_underline_offset,
        font_size,
    )
    .filter(|v| v.is_finite())
    .map(|v| if v == 0.0 { 0.0f32.to_bits() } else { v.to_bits() })
    .unwrap_or_else(|| f32::NAN.to_bits());

    let css_inherited = InheritedStyle {
        direction,
        color: rgba_to_argb(css.color),
        font_size,
        font_weight: css.font_weight.clamp(100, 900) as u16,
        font_style: if css.italic { 1 } else { 0 },
        line_height,
        letter_spacing: css.letter_spacing as f32,
        text_align,
        text_transform,
        white_space,
        word_break,
        overflow_wrap,
        visibility,
        pointer_events,
        cursor: cursor_to_u8(css.cursor.as_str()),
        user_select: 0,
        tab_size: css.c1.tab_size,
        text_wrap,
        font_variant_numeric: css.c1.font_variant_numeric.bits(),
        underline_offset_bits,
    };

    let box_w_hint = css.width.resolve(Some(viewport_w as f64)).unwrap_or(0.0) as f32;
    let box_h_hint = css.height.resolve(Some(viewport_h as f64)).unwrap_or(0.0) as f32;
    let border_radius = |l| resolve_border_radius(l, box_w_hint, box_h_hint);

    let (shadow, ring_border) = extract_box_shadow_and_ring(&css.fx.box_shadow);

    let grid_columns = count_grid_tracks(&css.grid.grid_template_columns);
    let grid_rows = count_grid_tracks(&css.grid.grid_template_rows);
    let grid_auto_flow = match css.grid.grid_auto_flow {
        CssGridAutoFlow::Row => 0,
        CssGridAutoFlow::Column => 1,
        CssGridAutoFlow::RowDense => 2,
        CssGridAutoFlow::ColumnDense => 3,
    };

    let box_w = box_w_hint;
    let box_h = box_h_hint;

    let gradient = css
        .bg
        .background_gradient
        .as_ref()
        .map(|g| gradient_from_css(g, box_w, box_h))
        .unwrap_or_default();

    let border_style = if css_declared("border-style")
        || css_declared("border-top-style")
        || css_declared("border-right-style")
        || css_declared("border-bottom-style")
        || css_declared("border-left-style")
    {
        let active_side = [
            css.border_style.top.as_str(),
            css.border_style.right.as_str(),
            css.border_style.bottom.as_str(),
            css.border_style.left.as_str(),
        ]
        .into_iter()
        .find(|s| !s.eq_ignore_ascii_case("none") && !s.eq_ignore_ascii_case("hidden"))
        .unwrap_or(css.border_style.top.as_str());
        border_style_to_u8(active_side)
    } else {
        0
    };

    let filter_blur = css
        .fx
        .filter
        .iter()
        .filter_map(|op| match op {
            CssFilterOp::Blur(sigma) => Some(*sigma as f32),
            _ => None,
        })
        .fold(0.0f32, f32::max);

    let backdrop_blur = {
        let from_fx = css
            .fx
            .backdrop_filter
            .iter()
            .filter_map(|op| match op {
                CssFilterOp::Blur(sigma) => Some(*sigma as f32),
                _ => None,
            })
            .fold(0.0f32, f32::max);
        if from_fx > 0.0 {
            from_fx
        } else {
            css.declared
                .get("backdrop-filter")
                .or_else(|| css.declared.get("-webkit-backdrop-filter"))
                .map(|raw| parse_blur_from_css_str(raw, font_size, root_font_size))
                .unwrap_or(0.0)
        }
    };

    let object_fit = if css_declared("object-fit") {
        object_fit_to_u8(css.bg.object_fit)
    } else if tag == Tag::Img {
        2
    } else {
        0
    };
    let (object_pos_x_pct, object_pos_x_px) = length_to_pct_px(css.bg.object_position.x, 0.5);
    let (object_pos_y_pct, object_pos_y_px) = length_to_pct_px(css.bg.object_position.y, 0.5);
    let touch_action = match css.c1.touch_action {
        CssTouchAction::Auto => 0,
        CssTouchAction::None => 1,
        CssTouchAction::PanX => 2,
        CssTouchAction::PanY => 3,
        CssTouchAction::PanXY => 4,
        CssTouchAction::Manipulation => 5,
    };

    let transform = transform_from_css_ops(&css.transform, box_w, box_h);
    // `transform-origin` (bake-css validates it): percent + px per axis, resolved with the frame.
    let (
        (transform_origin_x, transform_origin_px_x),
        (transform_origin_y, transform_origin_px_y),
    ) = css
        .declared
        .get("transform-origin")
        .and_then(|raw| {
            bake_css::resolve_transform_origin(raw, css.font_size, root_font_size as f64)
        })
        .map(|((px, xx), (py, yy))| ((px as f32, xx as f32), (py as f32, yy as f32)))
        .unwrap_or(((50.0, 0.0), (50.0, 0.0)));

    let default_align_items = if button_intrinsic_center {
        defs.align_items
    } else if tag == Tag::Button {
        0
    } else {
        defs.align_items
    };
    let default_justify_content = if button_intrinsic_center {
        if let Some(entry) = inline.get(StyleKey::TextAlign) {
            match entry.value as u8 {
                1 => 2,
                2 => 1,
                _ => 0,
            }
        } else {
            match css.text_align {
                CssTextAlign::Center => 2,
                CssTextAlign::Left => {
                    if direction == 1 {
                        1
                    } else {
                        0
                    }
                }
                CssTextAlign::Start | CssTextAlign::Justify => 0,
                CssTextAlign::Right => {
                    if direction == 1 {
                        0
                    } else {
                        1
                    }
                }
                CssTextAlign::End => 1,
            }
        }
    } else if tag == Tag::Button {
        0
    } else {
        defs.justify_content
    };

    let has_explicit_border = css.border_width.top > 0.0
        || css.border_width.right > 0.0
        || css.border_width.bottom > 0.0
        || css.border_width.left > 0.0;
    let (
        bw_top,
        bw_right,
        bw_bottom,
        bw_left,
        bc_top,
        bc_right,
        bc_bottom,
        bc_left,
        effective_border_style,
    ) = if !has_explicit_border {
        if let Some((rw, rc)) = ring_border {
            (rw, rw, rw, rw, rc, rc, rc, rc, 0u8)
        } else {
            (
                css.border_width.top as f32,
                css.border_width.right as f32,
                css.border_width.bottom as f32,
                css.border_width.left as f32,
                rgba_to_argb(css.border_color.top),
                rgba_to_argb(css.border_color.right),
                rgba_to_argb(css.border_color.bottom),
                rgba_to_argb(css.border_color.left),
                border_style,
            )
        }
    } else {
        (
            css.border_width.top as f32,
            css.border_width.right as f32,
            css.border_width.bottom as f32,
            css.border_width.left as f32,
            rgba_to_argb(css.border_color.top),
            rgba_to_argb(css.border_color.right),
            rgba_to_argb(css.border_color.bottom),
            rgba_to_argb(css.border_color.left),
            border_style,
        )
    };

    let mut out = StyleComputed {
        display,
        box_sizing,
        width: len_to_dim(css.width, Dim::Auto),
        height: len_to_dim(css.height, Dim::Auto),
        min_width: len_to_dim(css.min_width, Dim::Auto),
        max_width: len_to_dim(css.max_width, Dim::Auto),
        min_height: len_to_dim(css.min_height, Dim::Auto),
        max_height: len_to_dim(css.max_height, Dim::Auto),
        aspect_ratio: css.c1.aspect_ratio.map(|a| a.ratio as f32),
        flex: None,
        flex_grow: if css.flex_grow != 0.0 { Some(css.flex_grow as f32) } else { None },
        flex_shrink: Some(css.flex_shrink as f32),
        flex_basis: match css.flex_basis {
            CssFlexBasis::Length(l) => len_to_dim(l, Dim::Auto),
            CssFlexBasis::Content => Dim::Auto,
        },
        flex_direction,
        flex_wrap,
        align_items: align_to_u8(css.align_items, default_align_items),
        align_self: match css.align_self {
            CssAlign::Auto => 0,
            other => align_to_u8(other, 0) + 1,
        },
        align_content: align_to_u8(css.align_content, 0),
        justify_content: justify_to_u8(css.justify_content, default_justify_content),
        justify_items: align_to_u8(css.justify_items, 0),
        justify_self: align_to_u8(css.justify_self, 0),
        gap: None,
        row_gap: match css.row_gap {
            bake_css::Length::Px(v) if v != 0.0 => Some(v as f32),
            _ => None,
        },
        column_gap: match css.column_gap {
            bake_css::Length::Px(v) if v != 0.0 => Some(v as f32),
            _ => None,
        },
        order: css.order as i32,
        padding_top: len_to_dim(css.padding.top, Dim::Point(0.0)),
        padding_right: len_to_dim(css.padding.right, Dim::Point(0.0)),
        padding_bottom: len_to_dim(css.padding.bottom, Dim::Point(0.0)),
        padding_left: len_to_dim(css.padding.left, Dim::Point(0.0)),
        margin_top: len_to_dim(css.margin.top, Dim::Auto),
        margin_right: len_to_dim(css.margin.right, Dim::Auto),
        margin_bottom: len_to_dim(css.margin.bottom, Dim::Auto),
        margin_left: len_to_dim(css.margin.left, Dim::Auto),
        position,
        top: len_to_dim(css.top, Dim::Auto),
        right: len_to_dim(css.right, Dim::Auto),
        bottom: len_to_dim(css.bottom, Dim::Auto),
        left: len_to_dim(css.left, Dim::Auto),
        z_index: css.z_index.unwrap_or(0) as i32,
        overflow_x: overflow_to_u8(css.overflow_x),
        overflow_y: overflow_to_u8(css.overflow_y),
        grid_columns,
        grid_rows,
        grid_col_start: 0,
        grid_col_end: 0,
        grid_row_start: 0,
        grid_row_end: 0,
        grid_auto_flow,
        background_color: css.background_color.map(rgba_to_argb).unwrap_or(0x00000000),
        gradient,
        background_clip: match css.bg.background_clip {
            CssBackgroundClip::PaddingBox => 1,
            _ => 0,
        },
        opacity: css.opacity as f32,
        border_radius_tl: border_radius(css.border_radius.top_left),
        border_radius_tr: border_radius(css.border_radius.top_right),
        border_radius_br: border_radius(css.border_radius.bottom_right),
        border_radius_bl: border_radius(css.border_radius.bottom_left),
        border_curve: 0,
        border_width_top: bw_top,
        border_width_right: bw_right,
        border_width_bottom: bw_bottom,
        border_width_left: bw_left,
        border_color_top: bc_top,
        border_color_right: bc_right,
        border_color_bottom: bc_bottom,
        border_color_left: bc_left,
        border_style: effective_border_style,
        border_is_ring: !has_explicit_border && ring_border.is_some(),
        ring_width: if has_explicit_border { ring_border.map_or(0.0, |(w, _)| w) } else { 0.0 },
        ring_color: if has_explicit_border { ring_border.map_or(0, |(_, c)| c) } else { 0 },
        clip_path_empty: css.c1.clip_path_empty,
        outline_width: css.fx.outline_width as f32,
        outline_color: css.fx.outline_color.map(rgba_to_argb).unwrap_or(0),
        outline_offset: css.fx.outline_offset as f32,
        shadow,
        filter_blur,
        backdrop_blur,
        appearance_auto: css.appearance == bake_css::CssAppearance::Auto,
        field_sizing_content: css.c1.field_sizing == bake_css::CssFieldSizing::Content,
        object_fit,
        object_pos_x_pct,
        object_pos_x_px,
        object_pos_y_pct,
        object_pos_y_px,
        touch_action,
        transform,
        has_transform: !css.transform.is_empty(),
        transform_origin_x,
        transform_origin_y,
        transform_origin_px_x,
        transform_origin_px_y,
        inherited: css_inherited,
        text_decoration,
        text_overflow,
        number_of_lines: css.c1.line_clamp.map(|v| v.min(255) as u8).unwrap_or(0),
        line_color: 0xff16a34a,
        list_item_count: 0,
        list_item_height: 0.0,
        list_horizontal: false,
        list_flags: 0,
    };

    // Layer inline `StyleSpecified` on top: inline style ALWAYS wins over CSS stylesheets!
    if !inline.is_empty() {
        let inline_resolved = StyleComputed::resolve(
            tag,
            inline,
            parent_inherited,
            viewport_w,
            viewport_h,
            root_font_size,
        );
        apply_inline_overrides(&mut out, &inline_resolved, inline);
        if inline.get(StyleKey::FontSize).is_some() && inline.get(StyleKey::LineHeight).is_none() {
            if let CssLineHeight::Factor(f) = css.line_height {
                out.inherited.line_height =
                    resolve_line_height(CssLineHeight::Factor(f), f64::from(out.inherited.font_size), dpr);
            }
        }
    }

    out
}

fn apply_inline_overrides(dst: &mut StyleComputed, src: &StyleComputed, inline: &StyleSpecified) {
    for entry in &inline.entries {
        let Some(key) = StyleKey::from_u16(entry.key) else {
            continue;
        };
        match key {
            StyleKey::Display => dst.display = src.display,
            StyleKey::BoxSizing => dst.box_sizing = src.box_sizing,
            StyleKey::Direction => dst.inherited.direction = src.inherited.direction,
            StyleKey::Width => dst.width = src.width,
            StyleKey::Height => dst.height = src.height,
            StyleKey::MinWidth => dst.min_width = src.min_width,
            StyleKey::MaxWidth => dst.max_width = src.max_width,
            StyleKey::MinHeight => dst.min_height = src.min_height,
            StyleKey::MaxHeight => dst.max_height = src.max_height,
            StyleKey::AspectRatio => dst.aspect_ratio = src.aspect_ratio,
            StyleKey::Flex => dst.flex = src.flex,
            StyleKey::FlexGrow => dst.flex_grow = src.flex_grow,
            StyleKey::FlexShrink => dst.flex_shrink = src.flex_shrink,
            StyleKey::FlexBasis => dst.flex_basis = src.flex_basis,
            StyleKey::FlexDirection => dst.flex_direction = src.flex_direction,
            StyleKey::FlexWrap => dst.flex_wrap = src.flex_wrap,
            StyleKey::AlignItems => dst.align_items = src.align_items,
            StyleKey::AlignSelf => dst.align_self = src.align_self,
            StyleKey::AlignContent => dst.align_content = src.align_content,
            StyleKey::JustifyContent => dst.justify_content = src.justify_content,
            StyleKey::JustifyItems => dst.justify_items = src.justify_items,
            StyleKey::JustifySelf => dst.justify_self = src.justify_self,
            StyleKey::Gap => dst.gap = src.gap,
            StyleKey::RowGap => dst.row_gap = src.row_gap,
            StyleKey::ColumnGap => dst.column_gap = src.column_gap,
            StyleKey::Order => dst.order = src.order,
            StyleKey::PaddingTop => dst.padding_top = src.padding_top,
            StyleKey::PaddingRight => dst.padding_right = src.padding_right,
            StyleKey::PaddingBottom => dst.padding_bottom = src.padding_bottom,
            StyleKey::PaddingLeft => dst.padding_left = src.padding_left,
            StyleKey::MarginTop => dst.margin_top = src.margin_top,
            StyleKey::MarginRight => dst.margin_right = src.margin_right,
            StyleKey::MarginBottom => dst.margin_bottom = src.margin_bottom,
            StyleKey::MarginLeft => dst.margin_left = src.margin_left,
            StyleKey::Position => dst.position = src.position,
            StyleKey::Top => dst.top = src.top,
            StyleKey::Right => dst.right = src.right,
            StyleKey::Bottom => dst.bottom = src.bottom,
            StyleKey::Left => dst.left = src.left,
            StyleKey::ZIndex => dst.z_index = src.z_index,
            StyleKey::Overflow => {
                dst.overflow_x = src.overflow_x;
                dst.overflow_y = src.overflow_y;
            }
            StyleKey::OverflowX => dst.overflow_x = src.overflow_x,
            StyleKey::OverflowY => dst.overflow_y = src.overflow_y,
            StyleKey::GridColumns => dst.grid_columns = src.grid_columns,
            StyleKey::GridRows => dst.grid_rows = src.grid_rows,
            StyleKey::GridColumnStart => dst.grid_col_start = src.grid_col_start,
            StyleKey::GridColumnEnd => dst.grid_col_end = src.grid_col_end,
            StyleKey::GridRowStart => dst.grid_row_start = src.grid_row_start,
            StyleKey::GridRowEnd => dst.grid_row_end = src.grid_row_end,
            StyleKey::GridAutoFlow => dst.grid_auto_flow = src.grid_auto_flow,
            StyleKey::BackgroundColor => dst.background_color = src.background_color,
            StyleKey::Opacity => dst.opacity = src.opacity,
            StyleKey::Visibility => dst.inherited.visibility = src.inherited.visibility,
            StyleKey::BorderRadius => {
                dst.border_radius_tl = src.border_radius_tl;
                dst.border_radius_tr = src.border_radius_tr;
                dst.border_radius_br = src.border_radius_br;
                dst.border_radius_bl = src.border_radius_bl;
            }
            StyleKey::BorderTopLeftRadius => dst.border_radius_tl = src.border_radius_tl,
            StyleKey::BorderTopRightRadius => dst.border_radius_tr = src.border_radius_tr,
            StyleKey::BorderBottomRightRadius => dst.border_radius_br = src.border_radius_br,
            StyleKey::BorderBottomLeftRadius => dst.border_radius_bl = src.border_radius_bl,
            StyleKey::BorderCurve => dst.border_curve = src.border_curve,
            StyleKey::BorderWidth => {
                dst.border_width_top = src.border_width_top;
                dst.border_width_right = src.border_width_right;
                dst.border_width_bottom = src.border_width_bottom;
                dst.border_width_left = src.border_width_left;
                dst.border_is_ring = false;
            }
            StyleKey::BorderTopWidth => dst.border_width_top = src.border_width_top,
            StyleKey::BorderRightWidth => dst.border_width_right = src.border_width_right,
            StyleKey::BorderBottomWidth => dst.border_width_bottom = src.border_width_bottom,
            StyleKey::BorderLeftWidth => dst.border_width_left = src.border_width_left,
            StyleKey::BorderColor => {
                dst.border_color_top = src.border_color_top;
                dst.border_color_right = src.border_color_right;
                dst.border_color_bottom = src.border_color_bottom;
                dst.border_color_left = src.border_color_left;
            }
            StyleKey::BorderTopColor => dst.border_color_top = src.border_color_top,
            StyleKey::BorderRightColor => dst.border_color_right = src.border_color_right,
            StyleKey::BorderBottomColor => dst.border_color_bottom = src.border_color_bottom,
            StyleKey::BorderLeftColor => dst.border_color_left = src.border_color_left,
            StyleKey::BorderStyle => dst.border_style = src.border_style,
            StyleKey::OutlineWidth => dst.outline_width = src.outline_width,
            StyleKey::OutlineColor => dst.outline_color = src.outline_color,
            StyleKey::OutlineOffset => dst.outline_offset = src.outline_offset,
            StyleKey::OutlineStyle => {}
            StyleKey::ShadowColor
            | StyleKey::ShadowOffsetX
            | StyleKey::ShadowOffsetY
            | StyleKey::ShadowRadius
            | StyleKey::ShadowOpacity
            | StyleKey::Elevation => dst.shadow = src.shadow,
            StyleKey::FilterBlur => dst.filter_blur = src.filter_blur,
            StyleKey::BackdropBlur => dst.backdrop_blur = src.backdrop_blur,
            StyleKey::PointerEvents => dst.inherited.pointer_events = src.inherited.pointer_events,
            StyleKey::Cursor => dst.inherited.cursor = src.inherited.cursor,
            StyleKey::UserSelect => dst.inherited.user_select = src.inherited.user_select,
            StyleKey::ObjectFit => dst.object_fit = src.object_fit,
            StyleKey::TranslateX
            | StyleKey::TranslateY
            | StyleKey::ScaleX
            | StyleKey::ScaleY
            | StyleKey::Rotate
            | StyleKey::SkewX
            | StyleKey::SkewY => {
                dst.transform = src.transform;
                dst.has_transform = src.has_transform;
            }
            StyleKey::TransformOriginX => {
                dst.transform_origin_x = src.transform_origin_x;
                dst.transform_origin_px_x = src.transform_origin_px_x;
            }
            StyleKey::TransformOriginY => {
                dst.transform_origin_y = src.transform_origin_y;
                dst.transform_origin_px_y = src.transform_origin_px_y;
            }
            StyleKey::Color => dst.inherited.color = src.inherited.color,
            StyleKey::FontSize => dst.inherited.font_size = src.inherited.font_size,
            StyleKey::FontWeight => dst.inherited.font_weight = src.inherited.font_weight,
            StyleKey::FontStyle => dst.inherited.font_style = src.inherited.font_style,
            StyleKey::LineHeight => dst.inherited.line_height = src.inherited.line_height,
            StyleKey::LetterSpacing => dst.inherited.letter_spacing = src.inherited.letter_spacing,
            StyleKey::TextAlign => dst.inherited.text_align = src.inherited.text_align,
            StyleKey::TextDecoration => dst.text_decoration = src.text_decoration,
            StyleKey::TextTransform => dst.inherited.text_transform = src.inherited.text_transform,
            StyleKey::WhiteSpace => dst.inherited.white_space = src.inherited.white_space,
            StyleKey::WordBreak => dst.inherited.word_break = src.inherited.word_break,
            StyleKey::OverflowWrap => dst.inherited.overflow_wrap = src.inherited.overflow_wrap,
            StyleKey::TextOverflow => dst.text_overflow = src.text_overflow,
            StyleKey::NumberOfLines => dst.number_of_lines = src.number_of_lines,
            StyleKey::LineColor => dst.line_color = src.line_color,
            StyleKey::ListItemCount => dst.list_item_count = src.list_item_count,
            StyleKey::ListItemHeight => dst.list_item_height = src.list_item_height,
            StyleKey::ListHorizontal => dst.list_horizontal = src.list_horizontal,
            StyleKey::ListFlags => dst.list_flags = src.list_flags,
        }
    }
    let _ = (UNIT_POINT, UNIT_PERCENT);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inherit_inline_style_returns_none_without_inherited_keys_and_overrides_when_present() {
        let base = CssComputed::default();
        let mut inline = StyleSpecified::default();
        let mut inh = InheritedStyle::default();
        inline.set(StyleKey::Width, 100.0, UNIT_POINT);
        assert!(inherit_inline_style(&base, &inline, &inh).is_none());

        inline.set(StyleKey::FontWeight, 700.0, UNIT_POINT);
        inline.set(StyleKey::TextAlign, 1.0, UNIT_POINT);
        inh.font_weight = 700;
        inh.text_align = 1;
        let derived = inherit_inline_style(&base, &inline, &inh).expect("inherited override");
        assert_eq!(derived.font_weight, 700);
        assert_eq!(derived.text_align, CssTextAlign::Center);
    }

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
    fn inline_border_width_clears_css_ring_flag() {
        let mut dst = default_computed();
        dst.border_is_ring = true;
        dst.border_width_top = 1.0;

        let mut src = default_computed();
        src.border_width_top = 2.0;
        src.border_width_right = 2.0;
        src.border_width_bottom = 2.0;
        src.border_width_left = 2.0;

        let mut inline = StyleSpecified::default();
        inline.set(StyleKey::BorderWidth, 2.0, UNIT_POINT);
        apply_inline_overrides(&mut dst, &src, &inline);
        assert!(!dst.border_is_ring);
        assert_eq!(dst.border_width_top, 2.0);
    }

    #[test]
    fn inherit_motion_color_short_circuits_same_color_and_overrides_different_color() {
        let mut css = CssComputed::default();
        css.color = argb_to_rgba(0xFF11_2233);
        assert!(inherit_motion_color(&css, 0xFF11_2233).is_none());
        let updated = inherit_motion_color(&css, 0x80AA_BBCC).expect("should clone with updated color");
        assert_eq!(rgba_to_argb(updated.color), 0x80AA_BBCC);
    }
}
