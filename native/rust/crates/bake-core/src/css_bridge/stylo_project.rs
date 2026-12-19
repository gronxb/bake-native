//! Projects Stylo's `ComputedValues` into `bake_css::ComputedStyle` so all of `bake-core`
//! (Taffy layout, `paint_effects`, `motion`, JNI, Android host) works unchanged.

use std::collections::HashMap;
use std::sync::Arc;

use bake_css::{
    ColorScheme, ComputedStyle, Corners, CssAlign, CssAppearance, CssAspectRatio, CssBorderCollapse,
    CssBoxSizing, CssCaptionSide, CssDisplay, CssDirection, CssFlexBasis, CssFlexDirection,
    CssFlexWrap, CssIsolation, CssLineHeight, CssOverflow, CssOverflowWrap, CssPointerEvents,
    CssPosition, CssTextAlign, CssTextOverflow, CssTextTransform, CssTextWrap, CssTouchAction,
    CssUnicodeBidi, CssUserSelect, CssVerticalAlign, CssVisibility, CssWhiteSpace, CssWordBreak,
    Edges, Length, Rgba,
};
use style::color::{AbsoluteColor, ColorSpace};
use style::properties::ComputedValues;
use style::values::computed::{Color as StyloColor, Length as StyloLength};
use style::values::generics::Optional as StyloOptional;
use style::values::generics::box_::{
    BaselineShiftKeyword, GenericBaselineShift, GenericLineClamp, GenericMaxLines, PositionProperty,
};
use style::values::generics::flex::GenericFlexBasis;
use style::values::generics::font::LineHeight as StyloLineHeight;
use style::values::generics::length::{
    GenericLengthOrNumber, GenericLengthPercentageOrAuto, GenericLengthPercentageOrNormal,
};
use style::values::generics::position::{GenericZIndex, PreferredRatio};
use style::values::specified::align::AlignFlags;
use style::values::specified::border::BorderStyle;
use style::values::specified::box_::{
    Appearance, DirectionProperty, DisplayInside, DisplayOutside, Isolation, Overflow, TouchAction,
};
use style::values::specified::color::ColorSchemeFlags;
use style::values::specified::position::BoxSizing;
use style::values::specified::text::{
    OverflowWrap, TextAlignKeyword, TextDecorationLine, TextOverflowSide, TextTransformCase,
    TextWrapMode, TextWrapStyle, WhiteSpaceCollapse, WordBreak,
};
use style::values::specified::ui::{PointerEvents, UserSelect};
use style_traits::ToCss;

use super::stylo_math::{
    inset_to_length, lp_to_length, margin_to_length, max_size_to_length, size_to_length,
};
use super::stylo_project_extra::{
    project_anchors, project_effects, project_grid, project_misc_and_custom_props, project_svg,
    project_transforms,
};

#[inline]
pub(crate) fn abs_color_to_rgba(c: &AbsoluteColor) -> Rgba {
    let srgb = c.to_color_space(ColorSpace::Srgb);
    let raw = srgb.raw_components();
    let alpha = srgb.alpha.clamp(0.0, 1.0) as f64;
    Rgba {
        r: (raw[0].clamp(0.0, 1.0)) as f64,
        g: (raw[1].clamp(0.0, 1.0)) as f64,
        b: (raw[2].clamp(0.0, 1.0)) as f64,
        a: alpha,
    }
}

#[inline]
pub(crate) fn stylo_color_to_rgba(c: &StyloColor, current: &AbsoluteColor) -> Rgba {
    abs_color_to_rgba(&c.resolve_to_absolute(current))
}

pub(crate) fn align_flags_to_css_align(flags: AlignFlags, is_self: bool) -> CssAlign {
    match flags.value() {
        AlignFlags::AUTO => if is_self { CssAlign::Auto } else { CssAlign::Normal },
        AlignFlags::NORMAL => CssAlign::Normal,
        AlignFlags::STRETCH => CssAlign::Stretch,
        AlignFlags::CENTER => CssAlign::Center,
        AlignFlags::START => CssAlign::Start,
        AlignFlags::END => CssAlign::End,
        AlignFlags::LEFT => CssAlign::Left,
        AlignFlags::RIGHT => CssAlign::Right,
        AlignFlags::FLEX_START => CssAlign::FlexStart,
        AlignFlags::FLEX_END => CssAlign::FlexEnd,
        AlignFlags::SELF_START => CssAlign::SelfStart,
        AlignFlags::SELF_END => CssAlign::SelfEnd,
        AlignFlags::BASELINE => CssAlign::Baseline,
        AlignFlags::LAST_BASELINE => CssAlign::LastBaseline,
        AlignFlags::SPACE_BETWEEN => CssAlign::SpaceBetween,
        AlignFlags::SPACE_AROUND => CssAlign::SpaceAround,
        AlignFlags::SPACE_EVENLY => CssAlign::SpaceEvenly,
        _ => if is_self { CssAlign::Auto } else { CssAlign::Normal },
    }
}

fn border_style_str(s: BorderStyle) -> &'static str {
    match s {
        BorderStyle::None => "none",
        BorderStyle::Hidden => "hidden",
        BorderStyle::Solid => "solid",
        BorderStyle::Double => "double",
        BorderStyle::Dotted => "dotted",
        BorderStyle::Dashed => "dashed",
        BorderStyle::Groove => "groove",
        BorderStyle::Ridge => "ridge",
        BorderStyle::Inset => "inset",
        BorderStyle::Outset => "outset",
    }
}

fn map_overflow(o: Overflow) -> CssOverflow {
    match o {
        Overflow::Visible => CssOverflow::Visible,
        Overflow::Hidden => CssOverflow::Hidden,
        Overflow::Clip => CssOverflow::Clip,
        Overflow::Scroll => CssOverflow::Scroll,
        Overflow::Auto => CssOverflow::Auto,
    }
}

fn map_display(d: style::values::computed::Display) -> (CssDisplay, bool) {
    if d.is_none() {
        return (CssDisplay::None, false);
    }
    if d.is_contents() {
        return (CssDisplay::Contents, false);
    }
    let out = d.outside();
    let inside = d.inside();
    let is_list = d.is_list_item();
    let css = match (out, inside) {
        (_, DisplayInside::Flow) | (_, DisplayInside::FlowRoot) => {
            if is_list {
                CssDisplay::ListItem
            } else if out == DisplayOutside::Inline {
                if inside == DisplayInside::FlowRoot {
                    CssDisplay::InlineBlock
                } else {
                    CssDisplay::Inline
                }
            } else {
                CssDisplay::Block
            }
        }
        (DisplayOutside::Inline, DisplayInside::Flex) => CssDisplay::InlineFlex,
        (_, DisplayInside::Flex) => CssDisplay::Flex,
        (DisplayOutside::Inline, DisplayInside::Grid) => CssDisplay::InlineGrid,
        (_, DisplayInside::Grid) => CssDisplay::Grid,
        _ => CssDisplay::Block,
    };
    (css, false)
}

/// Project Stylo's `ComputedValues` into `bake_css::ComputedStyle`.
pub(crate) fn project_computed_values(
    cv: &ComputedValues,
    parent: Option<&ComputedStyle>,
    device_scale: f64,
    declared_hint: HashMap<String, String>,
    is_dark_env: bool,
) -> ComputedStyle {
    let mut out = ComputedStyle::default();
    let mut declared = declared_hint;

    let box_s = cv.get_box();
    let pos = cv.get_position();
    let margin = cv.get_margin();
    let padding = cv.get_padding();
    let border = cv.get_border();
    let bg = cv.get_background();
    let effects = cv.get_effects();
    let font = cv.get_font();
    let itext = cv.get_inherited_text();
    let text = cv.get_text();
    let ibox = cv.get_inherited_box();
    let iui = cv.get_inherited_ui();
    let ui = cv.get_ui();
    let itable = cv.get_inherited_table();

    // Box & positioning
    let (display, legacy_box) = map_display(*box_s.get_display());
    out.display = display;
    if legacy_box {
        out.c1.write().legacy_box = true;
    }
    out.position = match *box_s.get_position() {
        PositionProperty::Static => CssPosition::Static,
        PositionProperty::Relative => CssPosition::Relative,
        PositionProperty::Absolute => CssPosition::Absolute,
        PositionProperty::Fixed => CssPosition::Fixed,
        PositionProperty::Sticky => CssPosition::Sticky,
    };
    out.top = inset_to_length(pos.get_top());
    out.right = inset_to_length(pos.get_right());
    out.bottom = inset_to_length(pos.get_bottom());
    out.left = inset_to_length(pos.get_left());
    out.z_index = match *pos.get_z_index() {
        GenericZIndex::Auto => None,
        GenericZIndex::Integer(i) => Some(i as i64),
    };
    out.box_sizing = match *pos.get_box_sizing() {
        BoxSizing::ContentBox => CssBoxSizing::ContentBox,
        BoxSizing::BorderBox => CssBoxSizing::BorderBox,
    };
    out.width = size_to_length(pos.get_width(), &mut declared, "width");
    out.height = size_to_length(pos.get_height(), &mut declared, "height");
    out.min_width = size_to_length(pos.get_min_width(), &mut declared, "min-width");
    out.min_height = size_to_length(pos.get_min_height(), &mut declared, "min-height");
    out.max_width = max_size_to_length(pos.get_max_width(), &mut declared, "max-width");
    out.max_height = max_size_to_length(pos.get_max_height(), &mut declared, "max-height");
    out.margin = Edges {
        top: margin_to_length(margin.get_margin_top()),
        right: margin_to_length(margin.get_margin_right()),
        bottom: margin_to_length(margin.get_margin_bottom()),
        left: margin_to_length(margin.get_margin_left()),
    };
    out.padding = Edges {
        top: lp_to_length(&padding.get_padding_top().0),
        right: lp_to_length(&padding.get_padding_right().0),
        bottom: lp_to_length(&padding.get_padding_bottom().0),
        left: lp_to_length(&padding.get_padding_left().0),
    };
    out.overflow_x = map_overflow(*box_s.get_overflow_x());
    out.overflow_y = map_overflow(*box_s.get_overflow_y());
    if let PreferredRatio::Ratio(ratio) = pos.get_aspect_ratio().ratio {
        let num = (ratio.0).0 as f64;
        let den = (ratio.1).0 as f64;
        if num > 0.0 && den > 0.0 {
            out.c1.write().aspect_ratio = Some(CssAspectRatio {
                ratio: num / den,
                auto: pos.get_aspect_ratio().auto,
            });
        }
    }

    // Color & Paint
    let current_abs = itext.get_color();
    out.color = abs_color_to_rgba(current_abs);
    let bg_rgba = stylo_color_to_rgba(bg.get_background_color(), current_abs);
    out.background_color = if bg_rgba.a > 0.0 { Some(bg_rgba) } else { None };
    out.opacity = (*effects.get_opacity()) as f64;
    out.visibility = match *ibox.get_visibility() {
        style::values::specified::box_::Visibility::Visible => CssVisibility::Visible,
        style::values::specified::box_::Visibility::Hidden => CssVisibility::Hidden,
        style::values::specified::box_::Visibility::Collapse => CssVisibility::Collapse,
    };
    let cs_bits = iui.get_color_scheme().bits;
    out.color_scheme = if cs_bits.contains(ColorSchemeFlags::DARK) && !cs_bits.contains(ColorSchemeFlags::LIGHT) {
        ColorScheme::Dark
    } else if cs_bits.contains(ColorSchemeFlags::LIGHT) && !cs_bits.contains(ColorSchemeFlags::DARK) {
        ColorScheme::Light
    } else if is_dark_env && cs_bits.contains(ColorSchemeFlags::DARK) {
        ColorScheme::Dark
    } else {
        ColorScheme::Light
    };

    // Borders & radii
    let bs_t = *border.get_border_top_style();
    let bs_r = *border.get_border_right_style();
    let bs_b = *border.get_border_bottom_style();
    let bs_l = *border.get_border_left_style();
    out.border_style = Edges {
        top: border_style_str(bs_t).to_owned(),
        right: border_style_str(bs_r).to_owned(),
        bottom: border_style_str(bs_b).to_owned(),
        left: border_style_str(bs_l).to_owned(),
    };
    if !bs_t.none_or_hidden() || !bs_r.none_or_hidden() || !bs_b.none_or_hidden() || !bs_l.none_or_hidden() {
        declared.entry("border-style".to_owned()).or_insert_with(|| out.border_style.top.clone());
    }
    let bw = |style: BorderStyle, w: &style::values::computed::BorderSideWidth| -> f64 {
        if style.none_or_hidden() { 0.0 } else { w.0.to_f32_px() as f64 }
    };
    out.border_width = Edges {
        top: bw(bs_t, border.get_border_top_width()),
        right: bw(bs_r, border.get_border_right_width()),
        bottom: bw(bs_b, border.get_border_bottom_width()),
        left: bw(bs_l, border.get_border_left_width()),
    };
    out.border_color = Edges {
        top: stylo_color_to_rgba(border.get_border_top_color(), current_abs),
        right: stylo_color_to_rgba(border.get_border_right_color(), current_abs),
        bottom: stylo_color_to_rgba(border.get_border_bottom_color(), current_abs),
        left: stylo_color_to_rgba(border.get_border_left_color(), current_abs),
    };
    let tl = border.get_border_top_left_radius();
    let tr = border.get_border_top_right_radius();
    let br = border.get_border_bottom_right_radius();
    let bl = border.get_border_bottom_left_radius();
    out.border_radius = Corners {
        top_left: lp_to_length(&tl.0.width.0),
        top_right: lp_to_length(&tr.0.width.0),
        bottom_right: lp_to_length(&br.0.width.0),
        bottom_left: lp_to_length(&bl.0.width.0),
    };
    out.border_radius_vertical = Corners {
        top_left: lp_to_length(&tl.0.height.0),
        top_right: lp_to_length(&tr.0.height.0),
        bottom_right: lp_to_length(&br.0.height.0),
        bottom_left: lp_to_length(&bl.0.height.0),
    };

    // Typography
    let families: Vec<String> = font
        .get_font_family()
        .families
        .iter()
        .map(|f| f.to_css_string().trim_matches(|c| c == '"' || c == '\'').to_owned())
        .collect();
    if !families.is_empty() {
        out.font_family = Arc::new(families);
    }
    out.font_size = font.font_size.computed_size().px() as f64;
    out.font_weight = font.get_font_weight().value().round() as i64;
    out.italic = *font.get_font_style() != style::values::computed::FontStyle::NORMAL;
    out.line_height = match *font.get_line_height() {
        StyloLineHeight::Normal => CssLineHeight::Normal,
        StyloLineHeight::Number(n) => CssLineHeight::Factor(n.0 as f64),
        StyloLineHeight::Length(l) => CssLineHeight::Px(l.0.px() as f64),
    };
    out.letter_spacing = itext.get_letter_spacing().0.resolve(StyloLength::new(out.font_size as f32)).px() as f64;
    out.text_align = match *itext.get_text_align() {
        TextAlignKeyword::Start => CssTextAlign::Start,
        TextAlignKeyword::Left | TextAlignKeyword::MozLeft => CssTextAlign::Left,
        TextAlignKeyword::Center | TextAlignKeyword::MozCenter => CssTextAlign::Center,
        TextAlignKeyword::Right | TextAlignKeyword::MozRight => CssTextAlign::Right,
        TextAlignKeyword::End => CssTextAlign::End,
        TextAlignKeyword::Justify => CssTextAlign::Justify,
    };
    out.direction = match *ibox.get_direction() {
        DirectionProperty::Ltr => CssDirection::Ltr,
        DirectionProperty::Rtl => CssDirection::Rtl,
    };
    out.unicode_bidi = match *text.get_unicode_bidi() {
        style::values::specified::text::UnicodeBidi::Normal => CssUnicodeBidi::Normal,
        _ => CssUnicodeBidi::Isolate,
    };
    let tdl = *text.get_text_decoration_line();
    out.text_decoration_underline = tdl.contains(TextDecorationLine::UNDERLINE);
    out.text_decoration_line_through = tdl.contains(TextDecorationLine::LINE_THROUGH);
    out.text_decoration_overline = tdl.contains(TextDecorationLine::OVERLINE);
    let stops_decor = matches!(
        out.display,
        CssDisplay::InlineBlock | CssDisplay::InlineFlex | CssDisplay::InlineGrid | CssDisplay::None
    ) || matches!(out.position, CssPosition::Absolute | CssPosition::Fixed);
    let parent_u = if stops_decor { false } else { parent.is_some_and(|p| p.underline_in_effect) };
    let parent_lt = if stops_decor { false } else { parent.is_some_and(|p| p.line_through_in_effect) };
    out.underline_in_effect = out.text_decoration_underline || parent_u;
    out.line_through_in_effect = out.text_decoration_line_through || parent_lt;

    out.text_transform = match itext.get_text_transform().case() {
        TextTransformCase::None | TextTransformCase::MathAuto => CssTextTransform::None,
        TextTransformCase::Uppercase => CssTextTransform::Uppercase,
        TextTransformCase::Lowercase => CssTextTransform::Lowercase,
        TextTransformCase::Capitalize => CssTextTransform::Capitalize,
    };
    let wsc = *itext.get_white_space_collapse();
    let twm = *itext.get_text_wrap_mode();
    out.white_space = match (wsc, twm) {
        (WhiteSpaceCollapse::Collapse, TextWrapMode::Wrap) => CssWhiteSpace::Normal,
        (WhiteSpaceCollapse::Collapse, TextWrapMode::Nowrap) => CssWhiteSpace::Nowrap,
        (WhiteSpaceCollapse::Preserve | WhiteSpaceCollapse::PreserveSpaces, TextWrapMode::Nowrap) => CssWhiteSpace::Pre,
        (WhiteSpaceCollapse::Preserve | WhiteSpaceCollapse::PreserveSpaces, TextWrapMode::Wrap) => CssWhiteSpace::PreWrap,
        (WhiteSpaceCollapse::PreserveBreaks, _) => CssWhiteSpace::PreLine,
        (WhiteSpaceCollapse::BreakSpaces, _) => CssWhiteSpace::BreakSpaces,
    };
    let tw_style = *itext.get_text_wrap_style();
    let css_tw = if twm == TextWrapMode::Nowrap && wsc == WhiteSpaceCollapse::Collapse {
        CssTextWrap::Nowrap
    } else {
        match tw_style {
            TextWrapStyle::Auto => CssTextWrap::Auto,
            TextWrapStyle::Balance => CssTextWrap::Balance,
            TextWrapStyle::Pretty => CssTextWrap::Pretty,
            TextWrapStyle::Stable => CssTextWrap::Wrap,
        }
    };
    if css_tw != CssTextWrap::Auto {
        out.c1.write().text_wrap = css_tw;
    }
    if text.get_text_overflow().second == TextOverflowSide::Ellipsis {
        out.c1.write().text_overflow = CssTextOverflow::Ellipsis;
    }
    let wb = match *itext.get_word_break() {
        WordBreak::Normal => CssWordBreak::Normal,
        WordBreak::BreakAll => CssWordBreak::BreakAll,
        WordBreak::KeepAll => CssWordBreak::KeepAll,
        WordBreak::BreakWord => CssWordBreak::BreakWord,
    };
    if wb != CssWordBreak::Normal {
        out.c1.write().word_break = wb;
    }
    let ow = match *itext.get_overflow_wrap() {
        OverflowWrap::Normal => CssOverflowWrap::Normal,
        OverflowWrap::BreakWord => CssOverflowWrap::BreakWord,
        OverflowWrap::Anywhere => CssOverflowWrap::Anywhere,
    };
    if ow != CssOverflowWrap::Normal {
        out.c1.write().overflow_wrap = ow;
    }
    if let GenericLengthOrNumber::Number(n) = *itext.get_tab_size() {
        let v = (n.0.round() as i32).clamp(0, 255) as u8;
        if v != 8 {
            out.c1.write().tab_size = v;
        }
    }
    if let GenericLengthPercentageOrAuto::LengthPercentage(lp) = itext.get_text_underline_offset() {
        out.c1.write().text_underline_offset = lp_to_length(lp);
    }
    if let GenericLineClamp { max_lines: GenericMaxLines { lines: StyloOptional::Some(n), .. }, .. } = *box_s.get_line_clamp()
        && n.0 > 0
    {
        out.c1.write().line_clamp = Some(n.0 as u32);
    }
    // Vertical align: CSS Inline 3 splits `vertical-align` across `baseline-shift` and `alignment-baseline`.
    use style::values::specified::box_::AlignmentBaseline;
    match box_s.get_baseline_shift() {
        GenericBaselineShift::Length(lp) => {
            let l = lp_to_length(lp);
            if l != Length::Px(0.0) {
                out.vertical_align = CssVerticalAlign::Length;
                out.vertical_align_length = l;
            } else {
                match box_s.get_alignment_baseline() {
                    AlignmentBaseline::Middle | AlignmentBaseline::Central => {
                        out.vertical_align = CssVerticalAlign::Middle;
                    }
                    AlignmentBaseline::TextTop => out.vertical_align = CssVerticalAlign::TextTop,
                    AlignmentBaseline::TextBottom => out.vertical_align = CssVerticalAlign::TextBottom,
                    _ => {}
                }
            }
        }
        GenericBaselineShift::Keyword(BaselineShiftKeyword::Sub) => out.vertical_align = CssVerticalAlign::Sub,
        GenericBaselineShift::Keyword(BaselineShiftKeyword::Super) => out.vertical_align = CssVerticalAlign::Super,
        GenericBaselineShift::Keyword(BaselineShiftKeyword::Top) => out.vertical_align = CssVerticalAlign::Top,
        GenericBaselineShift::Keyword(BaselineShiftKeyword::Center) => out.vertical_align = CssVerticalAlign::Middle,
        GenericBaselineShift::Keyword(BaselineShiftKeyword::Bottom) => out.vertical_align = CssVerticalAlign::Bottom,
    }

    // Flex
    out.flex_direction = match *pos.get_flex_direction() {
        style::values::specified::position::FlexDirection::Row => CssFlexDirection::Row,
        style::values::specified::position::FlexDirection::RowReverse => CssFlexDirection::RowReverse,
        style::values::specified::position::FlexDirection::Column => CssFlexDirection::Column,
        style::values::specified::position::FlexDirection::ColumnReverse => CssFlexDirection::ColumnReverse,
    };
    let fw = *pos.get_flex_wrap();
    out.flex_wrap = if fw.contains(style::values::specified::position::FlexWrap::WRAP_REVERSE) {
        CssFlexWrap::WrapReverse
    } else if fw.contains(style::values::specified::position::FlexWrap::WRAP) {
        CssFlexWrap::Wrap
    } else {
        CssFlexWrap::Nowrap
    };
    out.justify_content = align_flags_to_css_align(pos.get_justify_content().primary(), false);
    out.align_content = align_flags_to_css_align(pos.get_align_content().primary(), false);
    out.align_items = align_flags_to_css_align(pos.get_align_items().0, false);
    out.align_self = align_flags_to_css_align(pos.get_align_self().0, true);
    out.justify_items = align_flags_to_css_align(pos.get_justify_items().computed.0.0, false);
    out.justify_self = align_flags_to_css_align(pos.get_justify_self().0, true);
    out.flex_grow = pos.get_flex_grow().0 as f64;
    out.flex_shrink = pos.get_flex_shrink().0 as f64;
    out.flex_basis = match pos.get_flex_basis() {
        GenericFlexBasis::Content => CssFlexBasis::Content,
        GenericFlexBasis::Size(sz) => CssFlexBasis::Length(size_to_length(sz, &mut declared, "flex-basis")),
    };
    out.order = (*pos.get_order()) as i64;
    out.row_gap = match pos.get_row_gap() {
        GenericLengthPercentageOrNormal::Normal => Length::Px(0.0),
        GenericLengthPercentageOrNormal::LengthPercentage(lp) => lp_to_length(&lp.0),
    };
    out.column_gap = match pos.get_column_gap() {
        GenericLengthPercentageOrNormal::Normal => Length::Px(0.0),
        GenericLengthPercentageOrNormal::LengthPercentage(lp) => lp_to_length(&lp.0),
    };

    // UI / Misc
    if *iui.get_pointer_events() == PointerEvents::None {
        out.c1.write().pointer_events = CssPointerEvents::None;
    }
    let us = match *ui.get_user_select() {
        UserSelect::Auto | UserSelect::Contain => CssUserSelect::Auto,
        UserSelect::Text => CssUserSelect::Text,
        UserSelect::None => CssUserSelect::None,
        UserSelect::All => CssUserSelect::All,
    };
    if us != CssUserSelect::Auto {
        out.c1.write().user_select = us;
    }
    let ta = *box_s.get_touch_action();
    let css_ta = if ta == TouchAction::NONE {
        CssTouchAction::None
    } else if ta == TouchAction::PAN_X {
        CssTouchAction::PanX
    } else if ta == TouchAction::PAN_Y {
        CssTouchAction::PanY
    } else if ta == (TouchAction::PAN_X | TouchAction::PAN_Y) {
        CssTouchAction::PanXY
    } else if ta == TouchAction::MANIPULATION {
        CssTouchAction::Manipulation
    } else {
        CssTouchAction::Auto
    };
    if css_ta != CssTouchAction::Auto {
        out.c1.write().touch_action = css_ta;
    }
    if *box_s.get_isolation() == Isolation::Isolate {
        out.c1.write().isolation = CssIsolation::Isolate;
    }
    if *itable.get_border_collapse() == style::values::specified::table::BorderCollapse::Collapse {
        out.c1.write().border_collapse = CssBorderCollapse::Collapse;
    }
    if *itable.get_caption_side() == style::values::specified::table::CaptionSide::Bottom {
        out.c1.write().caption_side = CssCaptionSide::Bottom;
    }
    out.cursor = iui.get_cursor().keyword.to_css_string();
    let app = *box_s.get_appearance();
    out.appearance = if app == Appearance::None { CssAppearance::None } else { CssAppearance::Auto };
    let has_author_box = out.background_color.is_some()
        || out.border_width.top > 0.0
        || out.border_width.right > 0.0
        || out.border_width.bottom > 0.0
        || out.border_width.left > 0.0;
    out.native_appearance = out.appearance == CssAppearance::Auto && !has_author_box;

    // Inherit inline-style overrides (`StyleSpecified` on parent via `inherit_inline_style`)
    // when this element did not declare the property in CSS.
    if let Some(p) = parent {
        if !declared.contains_key("color") {
            out.color = p.color;
        }
        if !declared.contains_key("font-size") {
            out.font_size = p.font_size;
        }
        if !declared.contains_key("font-weight") {
            out.font_weight = p.font_weight;
        }
        if !declared.contains_key("font-style") {
            out.italic = p.italic;
        }
        if !declared.contains_key("letter-spacing") {
            out.letter_spacing = p.letter_spacing;
        }
        if !declared.contains_key("line-height") {
            out.line_height = p.line_height;
        }
        if !declared.contains_key("text-align") {
            out.text_align = p.text_align;
        }
    }

    // Delegate secondary families (effects, grid, transforms, SVG, anchors, custom props)
    project_effects(cv, current_abs, &mut out);
    project_grid(cv, &mut out);
    project_transforms(cv, &mut out, &mut declared);
    project_svg(cv, current_abs, &mut out);
    project_anchors(cv, &mut out);
    project_misc_and_custom_props(cv, &mut out, &mut declared);

    out.declared = declared.into();
    out.device_scale = if device_scale > 0.0 { device_scale } else { 1.0 };
    if device_scale > 0.0 {
        out.snap_line_widths(device_scale);
    }
    out.normalize_rare();
    out
}
