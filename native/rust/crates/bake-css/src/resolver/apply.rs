//! Applying parsed `Spec` values to a `ComputedStyle` (Phase 1 early + Phase 2 late).

use std::sync::Arc;

use crate::border::MEDIUM_LINE_WIDTH;
use crate::colors;
use crate::computed::ComputedStyle;
use crate::gradients;
use crate::lengths::{self, LenCtx, LenSpec};
use crate::properties::{FontSizeSpec, LineHeightSpec, Prop, Spec, WeightSpec, grid_resolve};
use crate::text::smax;
use crate::types::*;

use super::StyleResolver;

/// CSS Fonts 4 relative weight table for `bolder` and `lighter`.
fn resolve_relative_weight(parent_weight: i64, bolder: bool) -> i64 {
    if bolder {
        if parent_weight < 350 {
            400
        } else if parent_weight < 550 {
            700
        } else {
            900
        }
    } else if parent_weight < 550 {
        100
    } else if parent_weight < 750 {
        400
    } else {
        700
    }
}

/// Resolves `text-align: match-parent` against the parent's `direction` and `text-align`.
fn resolve_match_parent_align(parent_rtl: bool, parent_align: CssTextAlign) -> CssTextAlign {
    let (start, end) = if parent_rtl {
        (CssTextAlign::Right, CssTextAlign::Left)
    } else {
        (CssTextAlign::Left, CssTextAlign::Right)
    };
    match parent_align {
        CssTextAlign::Start => start,
        CssTextAlign::End => end,
        other => other,
    }
}

impl StyleResolver {
    pub(super) fn apply_early(&self, p: Prop, sp: &Spec, s: &mut ComputedStyle, parent: &ComputedStyle, rem_base: f64) {
        if let Spec::Wide(w) = sp {
            self.apply_wide(p, *w, s, parent);
            return;
        }
        let env = &self.environment;
        match (p, sp) {
            (Prop::ColorScheme, Spec::Scheme { light, dark }) => {
                s.color_scheme = if *light && *dark {
                    env.color_scheme
                } else if *dark {
                    ColorScheme::Dark
                } else {
                    ColorScheme::Light
                };
            }
            (Prop::FontFamily, Spec::Families(f)) => s.font_family = f.clone(),
            (Prop::FontSize, Spec::FontSize(fs)) => {
                let pfs = parent.font_size;
                let pf = parent.font_size_keyword_factor;
                match fs {
                    FontSizeSpec::Keyword(k) => {
                        s.font_size_keyword_factor = Some(*k);
                        s.font_size = crate::properties::keyword_font_size(*k, env.root_font_size);
                    }
                    FontSizeSpec::Larger => {
                        s.font_size = pfs * 1.2;
                        s.font_size_keyword_factor = pf.map(|f| f * 1.2);
                    }
                    FontSizeSpec::Smaller => {
                        s.font_size = pfs / 1.2;
                        s.font_size_keyword_factor = pf.map(|f| f / 1.2);
                    }
                    FontSizeSpec::Len(ls) => {
                        let c = LenCtx::new(pfs, rem_base, env.viewport_width, env.viewport_height);
                        s.font_size = smax(0.0, c.length(ls).resolve(Some(pfs)).unwrap_or(pfs));
                        let relative = match ls {
                            LenSpec::Lin(l) if l.is_pure_relative_font() => Some(l.em + l.pct / 100.0),
                            _ => None,
                        };
                        s.font_size_keyword_factor = crate::properties::inherited_keyword_factor(pf, relative);
                    }
                }
            }
            (Prop::Color, Spec::Color(c)) => s.color = c.resolve(parent.color, s.color_scheme),
            (Prop::Direction, Spec::Kw(k)) => s.direction = CssDirection::from_keyword(k).unwrap_or(CssDirection::Ltr),
            _ => {}
        }
    }

    pub(super) fn apply_late(&self, p: Prop, sp: &Spec, s: &mut ComputedStyle, parent: &ComputedStyle, c: &LenCtx) {
        use Prop as P;
        match sp {
            Spec::Wide(w) => self.apply_wide(p, *w, s, parent),
            Spec::Kw(k) => {
                let k = k.as_str();
                match p {
                    P::Display => {
                        // The 2009 box lays out as flex (a clamped vertical one as a
                        // block, below); `legacy_box` remembers it.
                        crate::rare_set!(s.c1, legacy_box, matches!(k, "-webkit-box" | "-webkit-inline-box"));
                        s.display = match k {
                            "-webkit-box" => CssDisplay::Flex,
                            "-webkit-inline-box" => CssDisplay::InlineFlex,
                            _ => CssDisplay::from_keyword(k).unwrap_or(CssDisplay::Inline),
                        };
                    }
                    P::TextOverflow => crate::rare_set!(s.c1, text_overflow, CssTextOverflow::from_keyword(k).unwrap_or(CssTextOverflow::Clip)),
                    P::OutlineStyle => crate::rare_set!(s.fx, outline_style, CssOutlineStyle::from_keyword(k).unwrap_or(CssOutlineStyle::None)),
                    P::WebkitBoxOrient => crate::rare_set!(s.c1, box_orient_vertical, k == "vertical"),
                    P::WordBreak => crate::rare_set!(s.c1, word_break, CssWordBreak::from_keyword(k).unwrap_or(CssWordBreak::Normal)),
                    P::OverflowWrap => crate::rare_set!(s.c1, overflow_wrap, CssOverflowWrap::from_keyword(k).unwrap_or(CssOverflowWrap::Normal)),
                    P::PointerEvents => crate::rare_set!(s.c1, pointer_events, CssPointerEvents::from_keyword(k).unwrap_or(CssPointerEvents::Auto)),
                    P::UserSelect => crate::rare_set!(s.c1, user_select, CssUserSelect::from_keyword(k).unwrap_or(CssUserSelect::Auto)),
                    P::TouchAction => crate::rare_set!(s.c1, touch_action, CssTouchAction::from_keyword(k).unwrap_or(CssTouchAction::Auto)),
                    P::Isolation => crate::rare_set!(s.c1, isolation, CssIsolation::from_keyword(k).unwrap_or(CssIsolation::Auto)),
                    P::Position => s.position = CssPosition::from_keyword(k).unwrap_or(CssPosition::Static),
                    P::BoxSizing => s.box_sizing = CssBoxSizing::from_keyword(k).unwrap_or(CssBoxSizing::ContentBox),
                    P::BackgroundClip => crate::rare_set!(s.bg, background_clip, CssBackgroundClip::from_keyword(k).unwrap_or(CssBackgroundClip::BorderBox)),
                    P::MaskMode => crate::rare_set!(s.bg, mask.mode, crate::mask::CssMaskMode::from_keyword(k).unwrap_or_default()),
                    P::BorderCollapse => crate::rare_set!(s.c1, border_collapse, CssBorderCollapse::from_keyword(k).unwrap_or(CssBorderCollapse::Separate)),
                    P::CaptionSide => crate::rare_set!(s.c1, caption_side, CssCaptionSide::from_keyword(k).unwrap_or(CssCaptionSide::Top)),
                    P::FieldSizing => crate::rare_set!(s.c1, field_sizing, CssFieldSizing::from_keyword(k).unwrap_or(CssFieldSizing::Fixed)),
                    P::ContainerType => crate::rare_set!(s.c1, container_type, CssContainerType::from_keyword(k).unwrap_or(CssContainerType::Normal)),
                    P::TextWrap => crate::rare_set!(
                        s.c1,
                        text_wrap,
                        CssTextWrap::from_keyword(k).unwrap_or(CssTextWrap::Auto)
                    ),
                    P::ClipPath => crate::rare_set!(s.c1, clip_path_empty, false),
                    P::BorderTopStyle => s.border_style.top = k.to_owned(),
                    P::BorderRightStyle => s.border_style.right = k.to_owned(),
                    P::BorderBottomStyle => s.border_style.bottom = k.to_owned(),
                    P::BorderLeftStyle => s.border_style.left = k.to_owned(),
                    P::OverflowX => s.overflow_x = CssOverflow::from_keyword(k).unwrap_or(CssOverflow::Visible),
                    P::OverflowY => s.overflow_y = CssOverflow::from_keyword(k).unwrap_or(CssOverflow::Visible),
                    P::Visibility => s.visibility = CssVisibility::from_keyword(k).unwrap_or(CssVisibility::Visible),
                    P::FontStyle => s.italic = k == "italic",
                    P::FontSynthesisWeight => s.font_synthesis_weight = k != "none",
                    P::FontSynthesisStyle => s.font_synthesis_style = k != "none",
                    P::WebkitFontSmoothing => s.font_smoothing = CssFontSmoothing::from_keyword(k).unwrap_or(CssFontSmoothing::Auto),
                    P::UnicodeBidi => s.unicode_bidi = CssUnicodeBidi::from_keyword(k).unwrap_or(CssUnicodeBidi::Normal),
                    P::TextAlign => {
                        if k == "match-parent" {
                            s.text_align = resolve_match_parent_align(parent.rtl(), parent.text_align);
                        } else {
                            s.text_align = CssTextAlign::from_keyword(k).unwrap_or(CssTextAlign::Start);
                        }
                    }
                    P::TextTransform => {
                        s.text_transform = CssTextTransform::from_keyword(k).unwrap_or(CssTextTransform::None)
                    }
                    P::WhiteSpace => {
                        s.white_space = CssWhiteSpace::from_keyword(k).unwrap_or(CssWhiteSpace::Normal);
                        // CSS Text 4: `white-space` is a shorthand that resets `text-wrap-mode`/`text-wrap-style`.
                        crate::rare_set!(s.c1, text_wrap, CssTextWrap::Auto);
                    }
                    P::VerticalAlign => {
                        s.vertical_align = CssVerticalAlign::from_keyword(k).unwrap_or(CssVerticalAlign::Baseline);
                        s.vertical_align_length = Length::Px(0.0);
                    }
                    P::ListStyleType => s.list_style_type = k.to_owned(),
                    P::Cursor => s.cursor = k.to_owned(),
                    P::Appearance => s.appearance = CssAppearance::from_keyword(k).unwrap_or(CssAppearance::Auto),
                    P::FlexDirection => {
                        s.flex_direction = CssFlexDirection::from_keyword(k).unwrap_or(CssFlexDirection::Row)
                    }
                    P::FlexWrap => s.flex_wrap = CssFlexWrap::from_keyword(k).unwrap_or(CssFlexWrap::Nowrap),
                    P::GridAutoFlow => crate::rare_set!(s.grid, grid_auto_flow, CssGridAutoFlow::from_keyword(k).unwrap_or(CssGridAutoFlow::Row)),
                    P::JustifyContent => s.justify_content = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::AlignItems => s.align_items = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::AlignSelf => s.align_self = CssAlign::from_keyword(k).unwrap_or(CssAlign::Auto),
                    P::AlignContent => s.align_content = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::JustifyItems => s.justify_items = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::JustifySelf => s.justify_self = CssAlign::from_keyword(k).unwrap_or(CssAlign::Auto),
                    _ => {}
                }
            }
            Spec::Anchor(a) => {
                let f = a.compute(c);
                let v = f.fallback.unwrap_or(Length::Auto);
                match p {
                    P::Top => s.top = v,
                    P::Right => s.right = v,
                    P::Bottom => s.bottom = v,
                    P::Left => s.left = v,
                    _ => return,
                }
                crate::anchor::set_inset(p.idx(), s, Some(f));
            }
            Spec::AnchorSize(a) => {
                let f = a.compute(c);
                let v = f.fallback.unwrap_or(Length::Auto);
                match p {
                    P::Width => s.width = v,
                    P::Height => s.height = v,
                    P::MinWidth => s.min_width = v,
                    P::MinHeight => s.min_height = v,
                    P::MaxWidth => s.max_width = if v == Length::Auto { Length::None } else { v },
                    P::MaxHeight => s.max_height = if v == Length::Auto { Length::None } else { v },
                    _ => return,
                }
                crate::anchor::set_size(p.idx(), s, Some(f));
            }
            Spec::Raw(r) if matches!(p, P::AnchorName | P::PositionAnchor | P::PositionTryFallbacks | P::ContainerName) => match p {
                P::AnchorName => crate::rare_set!(s.c1, anchor_name, Arc::new(r.as_deref().map(|r| crate::anchor::parse_anchor_names(r).unwrap_or_default()).unwrap_or_default())),
                P::PositionAnchor => crate::rare_set!(s.c1, position_anchor, r.clone()),
                P::ContainerName => crate::rare_set!(s.c1, container_name, Arc::new(r.as_deref().map(|r| r.split_whitespace().map(str::to_owned).collect()).unwrap_or_default())),
                _ => crate::rare_set!(s.c1, position_try, r.as_deref().and_then(crate::anchor::parse_try_fallbacks).unwrap_or_default()),
            },
            Spec::Len(ls) => {
                let v = c.length(ls);
                if s.c1.anchors.is_some() {
                    crate::anchor::clear_slot(p.idx(), s);
                }
                match p {
                    P::Top => s.top = v,
                    P::Right => s.right = v,
                    P::Bottom => s.bottom = v,
                    P::Left => s.left = v,
                    P::Width => s.width = v,
                    P::Height => s.height = v,
                    P::MinWidth => s.min_width = v,
                    P::MinHeight => s.min_height = v,
                    P::MaxWidth => s.max_width = if v == Length::Auto { Length::None } else { v }, // intrinsic keywords
                    P::MaxHeight => s.max_height = if v == Length::Auto { Length::None } else { v },
                    P::MarginTop => s.margin.top = v,
                    P::MarginRight => s.margin.right = v,
                    P::MarginBottom => s.margin.bottom = v,
                    P::MarginLeft => s.margin.left = v,
                    P::PaddingTop => s.padding.top = v,
                    P::PaddingRight => s.padding.right = v,
                    P::PaddingBottom => s.padding.bottom = v,
                    P::PaddingLeft => s.padding.left = v,
                    P::ScrollMarginTop => crate::rare_set!(s.c1, scroll_margin.top, v),
                    P::ScrollMarginRight => crate::rare_set!(s.c1, scroll_margin.right, v),
                    P::ScrollMarginBottom => crate::rare_set!(s.c1, scroll_margin.bottom, v),
                    P::ScrollMarginLeft => crate::rare_set!(s.c1, scroll_margin.left, v),
                    P::ScrollPaddingTop => crate::rare_set!(s.c1, scroll_padding.top, v),
                    P::ScrollPaddingRight => crate::rare_set!(s.c1, scroll_padding.right, v),
                    P::ScrollPaddingBottom => crate::rare_set!(s.c1, scroll_padding.bottom, v),
                    P::ScrollPaddingLeft => crate::rare_set!(s.c1, scroll_padding.left, v),
                    P::BorderTopWidth => s.border_width.top = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::BorderRightWidth => s.border_width.right = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::BorderBottomWidth => s.border_width.bottom = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::BorderLeftWidth => s.border_width.left = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::LetterSpacing => s.letter_spacing = c.of_font_size(ls).unwrap_or(0.0),
                    P::VerticalAlign => {
                        s.vertical_align = CssVerticalAlign::Length;
                        s.vertical_align_length = match v {
                            Length::Percent(_) | Length::Px(_) => v,
                            other => Length::Px(other.resolve(Some(0.0)).unwrap_or(0.0)),
                        };
                    }
                    P::FlexBasis => {
                        s.flex_basis =
                            if *ls == LenSpec::Content { CssFlexBasis::Content } else { CssFlexBasis::Length(v) }
                    }
                    P::RowGap => s.row_gap = v,
                    P::ColumnGap => s.column_gap = v,
                    P::StrokeWidth => crate::rare_set!(s.svg, stroke_width, v.resolve(Some(0.0)).unwrap_or(1.0)),
                    P::OutlineWidth => crate::rare_set!(s.fx, outline_width, v.resolve(Some(0.0)).unwrap_or(MEDIUM_LINE_WIDTH).max(0.0)),
                    P::OutlineOffset => crate::rare_set!(s.fx, outline_offset, v.resolve(Some(0.0)).unwrap_or(0.0)),
                    P::TextUnderlineOffset => crate::rare_set!(s.c1, text_underline_offset, v),
                    _ => {}
                }
            }
            Spec::Num(n) => match p {
                P::Opacity => s.opacity = *n,
                P::FillOpacity => crate::rare_set!(s.svg, fill_opacity, *n),
                P::StrokeOpacity => crate::rare_set!(s.svg, stroke_opacity, *n),
                P::FlexGrow => s.flex_grow = *n,
                P::FlexShrink => s.flex_shrink = *n,
                P::TabSize => crate::rare_set!(s.c1, tab_size, n.round().clamp(0.0, 64.0) as u8),
                _ => {}
            },
            Spec::Int(i) => {
                if p == P::WebkitLineClamp {
                    crate::rare_set!(s.c1, line_clamp, i.map(|n| n.clamp(1, i64::from(u32::MAX)) as u32));
                } else if p == P::ZIndex {
                    s.z_index = *i;
                } else if p == P::Order {
                    s.order = i.unwrap_or(0);
                }
            }
            Spec::Color(col) => {
                let v = col.resolve(s.color, s.color_scheme);
                match p {
                    P::BorderTopColor => s.border_color.top = v,
                    P::BorderRightColor => s.border_color.right = v,
                    P::BorderBottomColor => s.border_color.bottom = v,
                    P::BorderLeftColor => s.border_color.left = v,
                    P::BackgroundColor => s.background_color = if v.a == 0.0 { None } else { Some(v) },
                    // `currentcolor` stays None (follows `color`).
                    P::OutlineColor => crate::rare_set!(s.fx, outline_color, if matches!(col, crate::colors::ColorSpec::CurrentColor) { None } else { Some(v) }),
                    _ => {}
                }
            }
            Spec::Paint(col) => {
                let v = col.as_ref().map(|c| c.resolve(s.color, s.color_scheme));
                if p == P::Fill {
                    crate::rare_set!(s.svg, fill, v);
                } else if p == P::Stroke {
                    crate::rare_set!(s.svg, stroke, v);
                } else if p == P::AccentColor {
                    crate::rare_set!(s.fx, accent_color, v);
                }
            }
            Spec::Weight(w) => match w {
                WeightSpec::Value(v) => s.font_weight = *v,
                WeightSpec::Bolder => s.font_weight = resolve_relative_weight(parent.font_weight, true),
                WeightSpec::Lighter => s.font_weight = resolve_relative_weight(parent.font_weight, false),
            },
            Spec::LineHeight(lh) => match lh {
                LineHeightSpec::Normal => s.line_height = CssLineHeight::Normal,
                LineHeightSpec::Factor(f) => s.line_height = CssLineHeight::Factor(*f),
                LineHeightSpec::Len(ls) => {
                    s.line_height =
                        c.of_font_size(ls).map_or(CssLineHeight::Factor(1.2), CssLineHeight::Px)
                }
            },
            Spec::Tracks(t) => {
                let v: Vec<GridTrack> = t.iter().map(|x| grid_resolve(x, c)).collect();
                match p {
                    P::GridTemplateColumns => crate::rare_set!(s.grid, grid_template_columns, v),
                    P::GridAutoRows => crate::rare_set!(s.grid, grid_auto_rows, v),
                    P::GridAutoColumns => crate::rare_set!(s.grid, grid_auto_columns, v),
                    _ => crate::rare_set!(s.grid, grid_template_rows, v),
                }
            }
            Spec::GridLine(l) => match p {
                P::GridColumnStart => crate::rare_set!(s.grid, grid_column.start, l.clone()),
                P::GridColumnEnd => crate::rare_set!(s.grid, grid_column.end, l.clone()),
                P::GridRowStart => crate::rare_set!(s.grid, grid_row.start, l.clone()),
                P::GridRowEnd => crate::rare_set!(s.grid, grid_row.end, l.clone()),
                _ => {}
            },
            Spec::Areas(a) => crate::rare_set!(s.grid, grid_template_areas, a.clone().map(Arc::new)),
            Spec::Radius(h, v) => {
                let hv = c.length(h);
                let vv = c.length(v);
                match p {
                    P::BorderTopLeftRadius => {
                        s.border_radius.top_left = hv;
                        s.border_radius_vertical.top_left = vv;
                    }
                    P::BorderTopRightRadius => {
                        s.border_radius.top_right = hv;
                        s.border_radius_vertical.top_right = vv;
                    }
                    P::BorderBottomRightRadius => {
                        s.border_radius.bottom_right = hv;
                        s.border_radius_vertical.bottom_right = vv;
                    }
                    P::BorderBottomLeftRadius => {
                        s.border_radius.bottom_left = hv;
                        s.border_radius_vertical.bottom_left = vv;
                    }
                    _ => {}
                }
            }
            Spec::Decoration { underline, line_through, overline } => {
                s.text_decoration_underline = *underline;
                s.text_decoration_line_through = *line_through;
                s.text_decoration_overline = *overline;
            }
            Spec::FontVariantNumeric(v) => {
                crate::rare_set!(s.c1, font_variant_numeric, *v);
            }
            Spec::Raw(r) if matches!(p, P::BoxShadow | P::TextShadow | P::Filter | P::BackdropFilter) => {
                let current = s.color;
                let scheme = s.color_scheme;
                let len = |t: &str| lengths::parse_math_len(t).filter(|e| !e.has_pct()).map(|e| c.length_expr(&e).resolve(Some(0.0)).unwrap_or(0.0));
                let col = |t: &str| colors::parse(t).map(|cs| cs.resolve(current, scheme));
                match (p, r) {
                    // No host draws a `filter`. One that would draw is an invalid declaration, so it makes no
                    // stacking context either. One that changes no pixel does (Filter Effects 1, 5).
                    (P::Filter, Some(r)) => {
                        let v = if crate::effects::is_identity(r, &len) { crate::effects::filters(r, &len, &col, current) } else { None };
                        crate::rare_set!(s.fx, filter, v.unwrap_or_default());
                    }
                    (P::Filter, None) => crate::rare_set!(s.fx, filter, Vec::new()),
                    (P::BackdropFilter, Some(r)) => crate::rare_set!(s.fx, backdrop_filter, crate::effects::filters(r, &len, &col, current).unwrap_or_default()),
                    (P::BackdropFilter, None) => crate::rare_set!(s.fx, backdrop_filter, Vec::new()),
                    (_, Some(r)) => {
                        let v = crate::effects::shadows(r, p == P::BoxShadow, &len, &col, current).unwrap_or_default();
                        if p == P::BoxShadow { crate::rare_set!(s.fx, box_shadow, v) } else { crate::rare_set!(s.fx, text_shadow, v) }
                    }
                    (_, None) => {
                        if p == P::BoxShadow { crate::rare_set!(s.fx, box_shadow, Vec::new()) } else { crate::rare_set!(s.fx, text_shadow, Vec::new()) }
                    }
                }
            }
            Spec::Raw(Some(r)) if p == P::ClipPath => {
                crate::rare_set!(s.c1, clip_path_empty, crate::support::clip_path_is_empty_inset(r));
            }
            Spec::Raw(Some(r)) if matches!(p, P::ObjectFit | P::ObjectPosition | P::BackgroundSize | P::BackgroundPosition | P::BackgroundRepeat | P::MaskSize | P::MaskPosition | P::MaskRepeat) => {
                // Image properties: validated at parse time, computed here.
                use crate::images as im;
                let len = |t: &str| lengths::parse_math_len(t).map(|e| c.length_expr(&e));
                match p {
                    P::ObjectFit => crate::rare_set!(s.bg, object_fit, im::CssObjectFit::from_keyword(r).unwrap_or_default()),
                    P::ObjectPosition => crate::rare_set!(s.bg, object_position, im::parse_position(r, &len).unwrap_or(im::CssImagePosition::CENTER)),
                    P::BackgroundPosition => crate::rare_set!(s.bg, background_position, im::parse_position(r, &len).unwrap_or(im::CssImagePosition::TOP_LEFT)),
                    P::BackgroundSize => crate::rare_set!(s.bg, background_size, im::parse_background_size(r, &len).unwrap_or_default()),
                    P::BackgroundRepeat => crate::rare_set!(s.bg, background_repeat, im::parse_background_repeat(r).unwrap_or_default()),
                    P::MaskPosition => crate::rare_set!(s.bg, mask.position, im::parse_position(r, &len).unwrap_or(im::CssImagePosition::TOP_LEFT)),
                    P::MaskSize => crate::rare_set!(s.bg, mask.size, im::parse_background_size(r, &len).unwrap_or_default()),
                    _ => crate::rare_set!(s.bg, mask.repeat, im::parse_background_repeat(r).unwrap_or_default()),
                }
            }
            Spec::Raw(r) if p == P::MaskImage => {
                crate::rare_set!(s.bg, mask.image, r.clone());
                let current = s.color;
                let scheme = s.color_scheme;
                let g = r.as_ref().and_then(|r| {
                    gradients::any(
                        r,
                        &|t| lengths::lin(t).map(|l| c.length_lin(&l)),
                        &|t| colors::parse(t).map(|cs| cs.resolve(current, scheme)),
                    )
                });
                let (linear, radial, conic) = match g {
                    Some(gradients::AnyGradient::Linear(g)) => (Some(g), None, None),
                    Some(gradients::AnyGradient::Radial(g)) => (None, Some(g), None),
                    Some(gradients::AnyGradient::Conic(g)) => (None, None, Some(g)),
                    None => (None, None, None),
                };
                crate::rare_set!(s.bg, mask.gradient, linear);
                crate::rare_set!(s.bg, mask.radial, radial);
                crate::rare_set!(s.bg, mask.conic, conic);
            }
            // Validated at parse time; the declared map carries it (no motion longhand).
            Spec::Raw(_) if p == P::TransformOrigin => {}
            Spec::Raw(r) => {
                if p.idx() >= P::Transform.idx()
                    && let Some(r) = r
                {
                    if let Some(e) = s.motion_raw.iter_mut().find(|(k, _)| *k == p.idx()) {
                        e.1 = r.clone();
                    } else {
                        s.motion_raw.push((p.idx(), r.clone()));
                    }
                } else if p == P::BackgroundImage {
                    crate::rare_set!(s.bg, background_image, r.clone());
                    let current = s.color;
                    let scheme = s.color_scheme;
                    let g = r.as_ref().and_then(|r| {
                        gradients::any(
                            r,
                            &|t| lengths::parse_math_len(t).map(|e| c.length_expr(&e)),
                            &|t| colors::parse(t).map(|cs| cs.resolve(current, scheme)),
                        )
                    });
                    let (linear, radial, conic) = match g {
                        Some(gradients::AnyGradient::Linear(g)) => (Some(g), None, None),
                        Some(gradients::AnyGradient::Radial(g)) => (None, Some(g), None),
                        Some(gradients::AnyGradient::Conic(g)) => (None, None, Some(g)),
                        None => (None, None, None),
                    };
                    crate::rare_set!(s.bg, background_gradient, linear);
                    crate::rare_set!(s.bg, background_radial, radial);
                    crate::rare_set!(s.bg, background_conic, conic);
                }
            }
            Spec::Ratio(r, auto) => {
                crate::rare_set!(s.c1, aspect_ratio, r.map(|ratio| CssAspectRatio { ratio, auto: *auto }));
            }
            Spec::Content(c) => crate::rare_set!(s.c1, content, c.clone()),
            Spec::Families(_) | Spec::FontSize(_) | Spec::Scheme { .. } => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_font_weight_thresholds() {
        assert_eq!(resolve_relative_weight(100, true), 400);
        assert_eq!(resolve_relative_weight(349, true), 400);
        assert_eq!(resolve_relative_weight(350, true), 700);
        assert_eq!(resolve_relative_weight(549, true), 700);
        assert_eq!(resolve_relative_weight(550, true), 900);

        assert_eq!(resolve_relative_weight(549, false), 100);
        assert_eq!(resolve_relative_weight(550, false), 400);
        assert_eq!(resolve_relative_weight(749, false), 400);
        assert_eq!(resolve_relative_weight(750, false), 700);
    }

    #[test]
    fn match_parent_text_align_flips_start_end_for_rtl() {
        assert_eq!(resolve_match_parent_align(false, CssTextAlign::Start), CssTextAlign::Left);
        assert_eq!(resolve_match_parent_align(false, CssTextAlign::End), CssTextAlign::Right);
        assert_eq!(resolve_match_parent_align(true, CssTextAlign::Start), CssTextAlign::Right);
        assert_eq!(resolve_match_parent_align(true, CssTextAlign::End), CssTextAlign::Left);
        assert_eq!(resolve_match_parent_align(true, CssTextAlign::Center), CssTextAlign::Center);
    }
}
