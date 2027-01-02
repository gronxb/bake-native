//! Merging cascaded `bake-css` computed styles with RN/inline `StyleSpecified` overrides.

use bake_css::{
    ComputedStyle as CssComputed, CssAlign, CssBackgroundClip, CssBoxSizing, CssDirection,
    CssDisplay, CssFilterOp, CssFlexBasis, CssFlexDirection, CssFlexWrap, CssGridAutoFlow,
    CssLineHeight, CssOverflowWrap, CssPointerEvents, CssPosition, CssTextAlign, CssTextOverflow,
    CssTextTransform, CssTouchAction, CssVisibility, CssWordBreak, Edges,
};

use super::convert::{
    align_to_u8, border_style_to_u8, count_grid_tracks, cursor_to_u8,
    extract_box_shadow_and_ring, gradient_from_css, justify_self_to_u8, justify_to_u8, len_to_dim,
    length_to_pct_px, object_fit_to_u8, overflow_to_u8, parse_blur_from_css_str,
    resolve_border_radius, resolve_line_height, rgba_to_argb, transform_from_css_ops,
    white_space_to_u8,
};
use crate::border::{used_border, CascadedBorder, SOLID};
use crate::line_height::{
    encode_factor_bits, inline_entry_to_css_line_height, NO_LINE_HEIGHT_FACTOR_BITS,
};
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{AspectRatio, Dim, InheritedStyle, StyleComputed, StyleSpecified, TextAlignWord};
use crate::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX, DISPLAY_NONE,
};

fn display_code(css: &CssComputed) -> u8 {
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
}

fn box_sizing_code(css: &CssComputed) -> u8 {
    match css.box_sizing {
        CssBoxSizing::ContentBox => 0,
        CssBoxSizing::BorderBox => 1,
    }
}

pub(crate) fn flex_direction_code(css: &CssComputed) -> u8 {
    match css.flex_direction {
        CssFlexDirection::Row => 0,
        CssFlexDirection::Column => 1,
        CssFlexDirection::RowReverse => 2,
        CssFlexDirection::ColumnReverse => 3,
    }
}

/// The style of `html`, `body` or `#root`, which are elements and not views: what no rule says is as in CSS.
pub(crate) fn page_box_style(
    css: &CssComputed,
    inherited: InheritedStyle,
    viewport_w: f32,
    viewport_h: f32,
    root_font_size: f32,
    dpr: f32,
) -> StyleComputed {
    let own = StyleSpecified::default();
    StyleComputed {
        display: if css.declared.contains_key("display") { display_code(css) } else { DISPLAY_BLOCK },
        box_sizing: box_sizing_code(css),
        flex_direction: flex_direction_code(css),
        ..merge_css_and_inline(Tag::View, css, &own, inherited, viewport_w, viewport_h, root_font_size, dpr)
    }
}

/// Apply the primitive UA rule below author CSS, then overlay numeric inline styles.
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

    let css_declared = |prop: &str| css.declared.contains_key(prop);

    let display = if !css_declared("display") {
        defs.display
    } else {
        display_code(css)
    };

    let box_sizing = if !css_declared("box-sizing") {
        defs.box_sizing
    } else {
        box_sizing_code(css)
    };

    let flex_direction = if !css_declared("flex-direction") {
        defs.flex_direction
    } else {
        flex_direction_code(css)
    };

    let flex_wrap = match css.flex_wrap {
        CssFlexWrap::Nowrap => 0,
        CssFlexWrap::Wrap => 1,
        CssFlexWrap::WrapReverse => 2,
    };

    let position = match css.position {
        CssPosition::Static => POSITION_STATIC,
        CssPosition::Relative => POSITION_RELATIVE,
        CssPosition::Absolute => POSITION_ABSOLUTE,
        CssPosition::Fixed => POSITION_FIXED,
        CssPosition::Sticky => POSITION_STICKY,
    };

    // The cascade has the inline size in it where a value of the style needs the size.
    let font_size = if css.has_inline_font_size { None } else {
        inline.length_px(StyleKey::FontSize, parent_inherited.font_size, root_font_size, viewport_w, viewport_h)
    }
    .unwrap_or(css.font_size as f32);
    let line_height = resolve_line_height(css.line_height, f64::from(font_size), dpr);
    let line_height_factor_bits = match css.line_height {
        CssLineHeight::Factor(f) => encode_factor_bits(f),
        CssLineHeight::Normal | CssLineHeight::Px(_) => NO_LINE_HEIGHT_FACTOR_BITS,
    };

    // An older number of the parent, if the stylesheet leaves the word to it.
    let old = Some(parent_inherited.text_align_word)
        .filter(|word| word.is_old() && TextAlignWord::comes_from_parent(css.declared.get("text-align").map(String::as_str)));
    let matched = old.is_some_and(|word| {
        parent_inherited.direction == 1 || matches!(word, TextAlignWord::MatchedLeft | TextAlignWord::MatchedRight)
    });
    let (text_align, text_align_word) = match css.text_align {
        // The stylesheet has no word for a 0 or a 2 of older JavaScript, so the parent says whether this was one.
        CssTextAlign::Start if old == Some(TextAlignWord::LeftOrStart) => (0, TextAlignWord::LeftOrStart),
        CssTextAlign::End if old == Some(TextAlignWord::RightOrEnd) => (2, TextAlignWord::RightOrEnd),
        // `match-parent` has made a side of it. In rtl that is the other one, for a start is on the right.
        CssTextAlign::Left if matched => (0, TextAlignWord::MatchedLeft),
        CssTextAlign::Right if matched => (2, TextAlignWord::MatchedRight),
        CssTextAlign::Left if old.is_some() => (0, TextAlignWord::LeftOrStart),
        CssTextAlign::Right if old.is_some() => (2, TextAlignWord::RightOrEnd),
        CssTextAlign::Start => (0, TextAlignWord::Start),
        CssTextAlign::End => (2, TextAlignWord::End),
        CssTextAlign::Left => (0, TextAlignWord::Side),
        CssTextAlign::Center => (1, TextAlignWord::Side),
        CssTextAlign::Right => (2, TextAlignWord::Side),
        CssTextAlign::Justify => (3, TextAlignWord::Side),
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
        line_height_factor_bits,
        letter_spacing: css.letter_spacing as f32,
        text_align,
        text_align_word,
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

    let gradient = if crate::paint_effects::has_custom_gradient_layout(&css.bg) {
        crate::style::GradientSpec::default()
    } else {
        css.bg
            .background_gradient
            .as_ref()
            .map(|g| gradient_from_css(g, box_w, box_h))
            .unwrap_or_default()
    };

    // The border of the stylesheets and the `style` prop together.
    let border = used_border(
        CascadedBorder {
            widths: edges(&css.border_width_specified).map(|w| *w as f32),
            styles: edges(&css.border_style).map(|s| border_style_to_u8(s)),
        },
        inline.border_style(),
        |k| inline.length_px(k, font_size, root_font_size, viewport_w, viewport_h),
    );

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
            bake_css::resolve_transform_origin(raw, f64::from(font_size), root_font_size as f64)
        })
        .map(|((px, xx), (py, yy))| ((px as f32, xx as f32), (py as f32, yy as f32)))
        .unwrap_or(((50.0, 0.0), (50.0, 0.0)));

    // A `box-shadow` ring is drawn as the border of a box that has none.
    let has_explicit_border = border.is_some();
    let ([bw_top, bw_right, bw_bottom, bw_left], [bc_top, bc_right, bc_bottom, bc_left], effective_border_style) =
        match ring_border {
            Some((width, color)) if !has_explicit_border => ([width; 4], [color; 4], SOLID),
            _ => (border.widths, edges(&css.border_color).map(|c| rgba_to_argb(*c)), border.style),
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
        aspect_ratio: match css.c1.aspect_ratio {
            None => AspectRatio::Auto,
            Some(a) if a.auto => AspectRatio::AutoOr(a.ratio as f32),
            Some(a) => AspectRatio::Fixed(a.ratio as f32),
        },
        flex: None,
        flex_grow: Some(css.flex_grow as f32),
        flex_shrink: Some(css.flex_shrink as f32),
        flex_basis: match css.flex_basis {
            CssFlexBasis::Length(l) => len_to_dim(l, Dim::Auto),
            CssFlexBasis::Content => Dim::Auto,
        },
        flex_direction,
        flex_wrap,
        align_items: align_to_u8(css.align_items, 0),
        align_self: match css.align_self {
            CssAlign::Auto => 0,
            other => align_to_u8(other, 0) + 1,
        },
        // Content distribution has its own wire values. Item alignment uses 4 and 6 for baselines.
        align_content: match css.align_content {
            // Chromium lays out last baseline as normal.
            CssAlign::Normal | CssAlign::Auto | CssAlign::LastBaseline => 0,
            // First baseline follows the first flex line, including in wrap-reverse.
            CssAlign::FlexStart | CssAlign::SelfStart | CssAlign::Left | CssAlign::Baseline => 1,
            CssAlign::FlexEnd | CssAlign::SelfEnd | CssAlign::Right => 2,
            CssAlign::Start => 8,
            CssAlign::End => 9,
            CssAlign::Center => 3,
            CssAlign::SpaceBetween => 4,
            CssAlign::SpaceAround => 5,
            CssAlign::SpaceEvenly => 6,
            CssAlign::Stretch => 7,
        },
        justify_content: justify_to_u8(css.justify_content, 0),
        justify_items: align_to_u8(css.justify_items, 0),
        justify_self: justify_self_to_u8(css.justify_self),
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
        filter_blur: 0.0,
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
        // Resolve inline `currentColor` against the element's final computed `color`:
        // - If inline sets `StyleKey::Color` (explicit or `currentColor`), resolve against
        //   `parent_inherited.color` (so `color: currentColor` inherits from parent per CSS Color 4).
        // - Otherwise, resolve against `out.inherited.color` (the cascaded CSS color).
        let color_base = if inline.get(StyleKey::Color).is_some() {
            parent_inherited.color
        } else {
            out.inherited.color
        };
        let inline_resolved = StyleComputed::resolve_with_dpr(
            tag,
            inline,
            InheritedStyle {
                color: color_base,
                ..parent_inherited
            },
            viewport_w,
            viewport_h,
            root_font_size,
            dpr,
            Some(font_size),
        );
        apply_inline_overrides(&mut out, &inline_resolved, inline);
        if out.inherited.color != rgba_to_argb(css.color) {
            super::inherit::re_resolve_css_current_color(&mut out, css, inline);
        }
        // Resolve inline `lineHeight` against the element's final computed `font_size` and `dpr`.
        let inline_lh = inline.get(StyleKey::LineHeight).and_then(|lh_entry| {
            inline_entry_to_css_line_height(
                lh_entry,
                f64::from(out.inherited.font_size),
                f64::from(root_font_size),
                f64::from(viewport_w),
                f64::from(viewport_h),
            )
        });
        if let Some(css_lh) = inline_lh {
            out.inherited.line_height =
                resolve_line_height(css_lh, f64::from(out.inherited.font_size), dpr);
            out.inherited.line_height_factor_bits = match css_lh {
                CssLineHeight::Factor(f) => encode_factor_bits(f),
                CssLineHeight::Normal | CssLineHeight::Px(_) => NO_LINE_HEIGHT_FACTOR_BITS,
            };
        }
    }
    // The stylesheet and the style object can each give the word or the direction.
    out.inherited.settle_text_align();

    out
}

/// `overflow: auto` of the user agent for an element that scrolls, on each axis that neither CSS nor the style object says.
/// Then `visible` beside an axis that scrolls is `auto` (CSS Overflow 3 §3.1). It needs both sources, so it comes after them.
pub(crate) fn settle_scroll_overflow(style: &mut StyleComputed, tag: Tag, css: Option<&CssComputed>, inline: &StyleSpecified) {
    if !tag.is_scroll_or_list() {
        return;
    }
    let said = |axis: StyleKey, name: &str| {
        inline.get(StyleKey::Overflow).is_some()
            || inline.get(axis).is_some()
            || css.is_some_and(|css| css.declared.contains_key(name))
    };
    if style.overflow_x == 0 && !said(StyleKey::OverflowX, "overflow-x") {
        style.overflow_x = 2;
    }
    if style.overflow_y == 0 && !said(StyleKey::OverflowY, "overflow-y") {
        style.overflow_y = 2;
    }
    match (style.overflow_x, style.overflow_y) {
        (2, 0) => style.overflow_y = 2,
        (0, 2) => style.overflow_x = 2,
        _ => {}
    }
}

/// Top, right, bottom, left.
fn edges<T>(e: &Edges<T>) -> [&T; 4] {
    [&e.top, &e.right, &e.bottom, &e.left]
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
            StyleKey::Flex => {
                dst.flex = src.flex;
                dst.flex_grow = src.flex_grow;
                dst.flex_shrink = src.flex_shrink;
                dst.flex_basis = src.flex_basis;
            }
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
            StyleKey::Gap => {
                dst.gap = src.gap;
                dst.column_gap = src.column_gap;
                dst.row_gap = src.row_gap;
            }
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
            // Merged with the stylesheets' border before (`used_border`).
            StyleKey::BorderWidth
            | StyleKey::BorderTopWidth
            | StyleKey::BorderRightWidth
            | StyleKey::BorderBottomWidth
            | StyleKey::BorderLeftWidth
            | StyleKey::BorderStyle => {}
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
            StyleKey::FilterBlur => {}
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
            StyleKey::LineHeight => {}
            StyleKey::LetterSpacing => dst.inherited.letter_spacing = src.inherited.letter_spacing,
            StyleKey::TextAlign => {
                dst.inherited.text_align = src.inherited.text_align;
                dst.inherited.text_align_word = src.inherited.text_align_word;
            }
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

    fn merged(css: &CssComputed, inline: &StyleSpecified) -> StyleComputed {
        merge_css_and_inline(Tag::View, css, inline, InheritedStyle::default(), 390.0, 844.0, 16.0, 1.0)
    }

    /// A ring is drawn as the border of a box without one, so a border from the `style` prop
    /// has to show in place of it, and a width without a style has not.
    #[test]
    fn a_ring_stays_until_the_box_has_a_border() {
        let color = bake_css::Rgba::BLACK;
        let ring = bake_css::CssShadow { x: 0.0, y: 0.0, blur: 0.0, spread: 1.0, color, inset: false };
        let mut css = CssComputed::default();
        bake_css::rare_set!(css.fx, box_shadow, vec![ring]);
        let mut inline = StyleSpecified::default();
        inline.set(StyleKey::BorderWidth, 2.0, UNIT_POINT);
        let without = merged(&css, &inline);
        assert!(without.border_is_ring);
        assert_eq!(without.border_width_top, 1.0);

        inline.set(StyleKey::BorderStyle, f64::from(SOLID), UNIT_POINT);
        let border = merged(&css, &inline);
        assert!(!border.border_is_ring);
        assert_eq!((border.border_width_top, border.ring_width), (2.0, 1.0));
    }
}
