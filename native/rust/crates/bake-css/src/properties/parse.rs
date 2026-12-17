//! Longhand value parser dispatching each `Prop` to its context-free `Spec`.

use crate::colors;
use crate::gradients;
use crate::lengths::{self, LenOpts, LenSpec, Lin, NON_NEG, parse_number};
use crate::motion;
use crate::text::{self, parse_int, smax, smin};
use crate::types::*;

use super::font::{font_family, font_size, font_weight};
use super::grid::{grid_areas, grid_auto_flow, grid_line, grid_track_list};
use super::prop::Prop;
use super::spec::{LineHeightSpec, Spec, TrackSpec, wide};

fn display_map(t: &str) -> Option<&'static str> {
    Some(match t {
        "block" => "block",
        "inline" => "inline",
        "inline-block" => "inline-block",
        "flex" => "flex",
        "inline-flex" => "inline-flex",
        "grid" => "grid",
        "inline-grid" => "inline-grid",
        "list-item" => "list-item",
        "none" => "none",
        "contents" => "contents",
        "flow-root" => "block",
        "table" => "block",
        "inline-table" => "inline-block",
        "table-row" => "block",
        "table-cell" => "block",
        "table-row-group" => "block",
        "table-header-group" => "block",
        "table-footer-group" => "block",
        "table-column" => "none",
        "table-column-group" => "none",
        "table-caption" => "block",
        "-webkit-box" => "-webkit-box",
        "-webkit-inline-box" => "-webkit-inline-box",
        "-webkit-flex" => "flex",
        "-webkit-inline-flex" => "inline-flex",
        "ruby" => "inline",
        "ruby-text" => "inline",
        "block flow" => "block",
        "inline flow" => "inline",
        "inline flow-root" => "inline-block",
        "block flex" => "flex",
        "inline flex" => "inline-flex",
        "block grid" => "grid",
        "inline grid" => "inline-grid",
        "block flow list-item" => "list-item",
        "list-item block" => "list-item",
        _ => return None,
    })
}

pub(crate) const BORDER_STYLES: [&str; 10] =
    ["none", "hidden", "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset"];

/// A length-percentage token that parses (its value is irrelevant: parse-time validation).
fn probe_len(t: &str) -> Option<Length> {
    let l = lengths::lin(t)?;
    Some(if l.has_pct { Length::Percent(l.pct) } else { Length::Px(l.px) })
}

/// A background image native draws: `none`, one `linear-gradient()`, `radial-gradient()` or
/// `conic-gradient()`, or one `url()`.
pub(crate) fn is_supported_image(value: &str) -> bool {
    crate::images::background_url(value).is_some() || is_gradient_or_none(value)
}

fn is_gradient_or_none(value: &str) -> bool {
    text::lower(text::trim(value)) == "none"
        || gradients::any(
            value,
            &|t| lengths::lin(t).map(|l| if l.has_pct { Length::Percent(0.0) } else { Length::Px(0.0) }),
            &|t| if colors::parse(t).is_some() { Some(Rgba::rgb(0.0, 0.0, 0.0)) } else { None },
        )
        .is_some()
}

/// Validation resolvers for the effect parsers: any non-percentage length, any color.
fn any_len(t: &str) -> Option<f64> {
    lengths::lin(t).filter(|l| !l.has_pct).map(|_| 0.0)
}
fn any_color(t: &str) -> Option<Rgba> {
    colors::parse(t).map(|_| Rgba::rgb(0.0, 0.0, 0.0))
}

/// `outline-width` / `border-*-width` keywords and lengths, px (context-free part).
fn outline_width(t: &str) -> Option<LenSpec> {
    border_width(t)
}

const APPEARANCE_KEYWORDS: [&str; 15] = [
    "auto", "button", "textfield", "menulist", "menulist-button", "checkbox", "radio", "searchfield",
    "textarea", "push-button", "square-button", "listbox", "meter", "progress-bar", "slider-horizontal",
];

pub(crate) const LIST_STYLE_TYPES: [&str; 23] = [
    "disc", "circle", "square", "decimal", "decimal-leading-zero", "lower-roman", "upper-roman", "lower-greek",
    "lower-alpha", "lower-latin", "upper-alpha", "upper-latin", "armenian", "georgian", "none", "disclosure-open",
    "disclosure-closed", "hebrew", "cjk-ideographic", "hiragana", "katakana", "hiragana-iroha", "katakana-iroha",
];

fn align_keyword(t: &str) -> Option<String> {
    let mut words: Vec<&str> = text::split_spaces(t);
    words.retain(|w| *w != "safe" && *w != "unsafe" && *w != "legacy");
    if words == ["first", "baseline"] {
        return Some("baseline".to_owned());
    }
    if words == ["last", "baseline"] {
        return Some("last-baseline".to_owned());
    }
    if words.len() != 1 {
        return if t == "legacy" { Some("normal".to_owned()) } else { None };
    }
    let w = words[0];
    if CssAlign::from_keyword(w).is_some() { Some(w.to_owned()) } else { None }
}

fn len_opts(no_negative: bool, auto: bool, none: bool, normal: bool, intrinsic: bool) -> LenOpts {
    LenOpts { no_negative, auto, none, normal, intrinsic }
}

pub(crate) fn parse(prop: Prop, raw: &str) -> Option<Spec> {
    let value = text::trim(raw);
    let t = text::lower(value);
    if let Some(w) = wide(&t) {
        return Some(Spec::Wide(w));
    }
    if value.is_empty() {
        return None;
    }
    let kw = |ok: bool| if ok { Some(Spec::Kw(t.clone())) } else { None };
    use Prop as P;
    match prop {
        P::Display => display_map(&text::split_spaces(&t).join(" ")).map(|k| Spec::Kw(k.to_owned())),
        P::Position => {
            if t == "-webkit-sticky" {
                return Some(Spec::Kw("sticky".to_owned()));
            }
            kw(CssPosition::from_keyword(&t).is_some())
        }
        P::Top | P::Right | P::Bottom | P::Left if t.contains("anchor(") => crate::anchor::parse_inset(&t).map(Spec::Anchor),
        P::Top | P::Right | P::Bottom | P::Left => {
            lengths::spec(value, len_opts(false, true, false, false, false)).map(Spec::Len)
        }
        P::Width | P::Height | P::MinWidth | P::MinHeight | P::MaxWidth | P::MaxHeight if t.contains("anchor-size(") => {
            crate::anchor::parse_size(&t).map(Spec::AnchorSize)
        }
        P::ZIndex => {
            if t == "auto" {
                return Some(Spec::Int(None));
            }
            parse_int(&t).map(|i| Spec::Int(Some(i)))
        }
        P::BoxSizing => kw(CssBoxSizing::from_keyword(&t).is_some()),
        P::BackgroundClip => kw(CssBackgroundClip::from_keyword(&t).is_some()),
        P::BorderCollapse => kw(CssBorderCollapse::from_keyword(&t).is_some()),
        P::CaptionSide => kw(CssCaptionSide::from_keyword(&t).is_some()),
        P::FieldSizing => kw(CssFieldSizing::from_keyword(&t).is_some()),
        P::ContainerType => kw(CssContainerType::from_keyword(&t).is_some()),
        P::ContainerName => parse_container_names(value).map(|v| Spec::Raw((!v.is_empty()).then(|| v.join(" ")))),
        P::Width | P::Height | P::MinWidth | P::MinHeight => {
            lengths::spec(value, len_opts(true, true, false, false, true)).map(Spec::Len)
        }
        P::MaxWidth | P::MaxHeight => lengths::spec(value, len_opts(true, false, true, false, true)).map(Spec::Len),
        P::MarginTop | P::MarginRight | P::MarginBottom | P::MarginLeft => {
            lengths::spec(value, len_opts(false, true, false, false, false)).map(Spec::Len)
        }
        P::PaddingTop | P::PaddingRight | P::PaddingBottom | P::PaddingLeft => {
            lengths::spec(value, NON_NEG).map(Spec::Len)
        }
        P::ScrollMarginTop | P::ScrollMarginRight | P::ScrollMarginBottom | P::ScrollMarginLeft => {
            lengths::spec(value, lengths::ANY)
                .filter(|ls| !matches!(ls, LenSpec::Lin(l) if l.has_pct) && !matches!(ls, LenSpec::Fn(_, args) if args.iter().any(|a| a.has_pct)))
                .map(Spec::Len)
        }
        P::ScrollPaddingTop | P::ScrollPaddingRight | P::ScrollPaddingBottom | P::ScrollPaddingLeft => {
            lengths::spec(value, len_opts(true, true, false, false, false)).map(Spec::Len)
        }
        P::TabSize => {
            if let Some(n) = parse_number(&t) {
                (n >= 0.0).then_some(Spec::Num(n))
            } else {
                lengths::spec(value, NON_NEG).map(Spec::Len)
            }
        }
        P::ClipPath => {
            if t == "none" {
                Some(Spec::Kw("none".into()))
            } else if text::function(&t).is_some_and(|(name, _)| {
                matches!(name.as_str(), "inset" | "circle" | "ellipse" | "polygon" | "path" | "rect" | "xywh" | "url")
            }) {
                Some(Spec::Raw(Some(t)))
            } else {
                None
            }
        }
        P::TextIndent => lengths::spec(value, lengths::ANY).map(Spec::Len),
        P::FontFeatureSettings | P::FontVariationSettings => {
            if t == "normal" {
                Some(Spec::Kw("normal".into()))
            } else if !t.is_empty() && (t.contains('"') || t.contains('\'')) {
                Some(Spec::Raw(Some(t)))
            } else {
                None
            }
        }
        P::TextWrap => kw(matches!(t.as_str(), "wrap" | "nowrap" | "balance" | "pretty" | "stable")),
        P::TextUnderlineOffset => {
            if t == "auto" {
                Some(Spec::Len(LenSpec::Auto))
            } else {
                lengths::spec(value, lengths::ANY).map(Spec::Len)
            }
        }
        P::FontVariantNumeric => super::parse_font_variant_numeric(value).map(Spec::FontVariantNumeric),
        P::BorderTopWidth | P::BorderRightWidth | P::BorderBottomWidth | P::BorderLeftWidth => {
            border_width(&t).map(Spec::Len)
        }
        P::BorderTopStyle | P::BorderRightStyle | P::BorderBottomStyle | P::BorderLeftStyle => {
            kw(BORDER_STYLES.contains(&t.as_str()))
        }
        P::BorderTopColor | P::BorderRightColor | P::BorderBottomColor | P::BorderLeftColor | P::Color => {
            colors::parse(value).map(Spec::Color)
        }
        P::BackgroundColor => colors::parse(value).map(Spec::Color),
        P::BorderTopLeftRadius | P::BorderTopRightRadius | P::BorderBottomRightRadius | P::BorderBottomLeftRadius => {
            let parts = text::components(value);
            if !(parts.len() == 1 || parts.len() == 2) {
                return None;
            }
            let h = lengths::spec(&parts[0], NON_NEG)?;
            let v = if parts.len() == 2 { lengths::spec(&parts[1], NON_NEG)? } else { h.clone() };
            Some(Spec::Radius(h, v))
        }
        P::OverflowX | P::OverflowY => {
            if t == "overlay" {
                return Some(Spec::Kw("auto".to_owned()));
            }
            if t == "-webkit-paged-x" || t == "-webkit-paged-y" {
                return Some(Spec::Kw("auto".to_owned()));
            }
            kw(CssOverflow::from_keyword(&t).is_some())
        }
        P::BackgroundImage => Some(Spec::Raw(if t == "none" { None } else { Some(value.to_owned()) })),
        // Kept raw, computed with the element's length context (images.rs).
        P::ObjectFit => crate::images::CssObjectFit::from_keyword(&t).map(|_| Spec::Raw(Some(t.clone()))),
        P::ObjectPosition | P::BackgroundPosition => {
            crate::images::parse_position(value, &probe_len).map(|_| Spec::Raw(Some(value.to_owned())))
        }
        // Kept raw (the declared map carries it): the core resolves it against the border box.
        // Viewport units are not resolved there: they fail the parse (and the lint).
        P::TransformOrigin => crate::images::parse_transform_origin(value, &|t: &str| {
            let l = lengths::lin(t)?;
            if l.vw != 0.0 || l.vh != 0.0 || l.vmin != 0.0 || l.vmax != 0.0 {
                return None;
            }
            Some(if l.has_pct { Length::Percent(l.pct) } else { Length::Px(l.px) })
        })
        .map(|_| Spec::Raw(Some(value.to_owned()))),
        P::BackgroundSize => crate::images::parse_background_size(value, &probe_len).map(|_| Spec::Raw(Some(value.to_owned()))),
        P::BackgroundRepeat => crate::images::parse_background_repeat(value).map(|_| Spec::Raw(Some(t.clone()))),
        P::Opacity | P::FillOpacity | P::StrokeOpacity => {
            if let Some(n) = t.strip_suffix('%')
                && let Some(n) = text::number(n)
            {
                return Some(Spec::Num(smin(1.0, smax(0.0, n / 100.0))));
            }
            parse_number(&t).map(|n| Spec::Num(smin(1.0, smax(0.0, n))))
        }
        P::Visibility => kw(CssVisibility::from_keyword(&t).is_some()),
        P::ColorScheme => {
            let words = text::split_spaces(&t);
            if words.is_empty() {
                return None;
            }
            let (mut light, mut dark) = (false, false);
            for w in words {
                match w {
                    "light" => light = true,
                    "dark" => dark = true,
                    _ => {} // normal, only and custom idents are allowed and ignored
                }
            }
            Some(Spec::Scheme { light, dark })
        }
        P::FontFamily => font_family(value).map(|f| Spec::Families(std::sync::Arc::new(f))),
        P::FontSize => font_size(value).map(Spec::FontSize),
        P::FontWeight => font_weight(&t).map(Spec::Weight),
        P::FontStyle => {
            if t == "normal" {
                return Some(Spec::Kw("normal".to_owned()));
            }
            if t == "italic" || t.starts_with("oblique") {
                return Some(Spec::Kw("italic".to_owned()));
            }
            None
        }
        P::LineHeight => {
            if t == "normal" {
                return Some(Spec::LineHeight(LineHeightSpec::Normal));
            }
            if let Some(n) = parse_number(&t) {
                return if n >= 0.0 { Some(Spec::LineHeight(LineHeightSpec::Factor(n))) } else { None };
            }
            lengths::spec(value, NON_NEG).map(|l| Spec::LineHeight(LineHeightSpec::Len(l)))
        }
        P::LetterSpacing => {
            if t == "normal" {
                return Some(Spec::Len(LenSpec::Normal));
            }
            lengths::spec(value, lengths::ANY).map(Spec::Len)
        }
        P::Direction => CssDirection::from_keyword(&t).map(|_| Spec::Kw(t.clone())),
        P::UnicodeBidi => CssUnicodeBidi::from_keyword(&t).map(|_| Spec::Kw(t.clone())),
        P::TextAlign => match t.as_str() {
            "start" | "end" | "left" | "right" | "center" | "justify" => Some(Spec::Kw(t.clone())),
            "-webkit-left" => Some(Spec::Kw("left".to_owned())),
            "-webkit-right" => Some(Spec::Kw("right".to_owned())),
            "-webkit-center" => Some(Spec::Kw("center".to_owned())),
            "-webkit-auto" | "auto" => Some(Spec::Kw("start".to_owned())),
            "match-parent" | "-internal-th-center" => Some(Spec::Kw("match-parent".to_owned())),
            _ => None,
        },
        P::TextDecorationLine => {
            if t == "none" {
                return Some(Spec::Decoration { underline: false, line_through: false, overline: false });
            }
            let (mut u, mut l, mut o) = (false, false, false);
            for w in text::split_spaces(&t) {
                match w {
                    "underline" => u = true,
                    "line-through" => l = true,
                    "overline" => o = true,
                    "blink" | "spelling-error" | "grammar-error" => {}
                    _ => return None,
                }
            }
            Some(Spec::Decoration { underline: u, line_through: l, overline: o })
        }
        P::VerticalAlign => {
            if CssVerticalAlign::from_keyword(&t).is_some_and(|k| k != CssVerticalAlign::Length) {
                return Some(Spec::Kw(t.clone()));
            }
            lengths::spec(value, lengths::ANY).map(Spec::Len)
        }
        P::TextTransform => {
            if t == "full-width" || t == "full-size-kana" {
                return Some(Spec::Kw("none".to_owned()));
            }
            kw(CssTextTransform::from_keyword(&t).is_some())
        }
        P::WhiteSpace => {
            if t == "-webkit-nowrap" {
                return Some(Spec::Kw("nowrap".to_owned()));
            }
            kw(CssWhiteSpace::from_keyword(&t).is_some())
        }
        P::ListStyleType => {
            if LIST_STYLE_TYPES.contains(&t.as_str()) {
                return Some(Spec::Kw(t.clone()));
            }
            if value.starts_with('"') || value.starts_with('\'') {
                return Some(Spec::Kw(text::unquote(value)));
            }
            if t.chars().all(|c| c.is_alphabetic() || c == '-') {
                return Some(Spec::Kw(t.clone()));
            }
            None
        }
        P::Transform => {
            let ok = motion::transform(value, &|s| if lengths::lin(s).is_some() { Some(Length::Px(0.0)) } else { None })
                .is_some();
            if ok { Some(Spec::Raw(Some(value.to_owned()))) } else { None }
        }
        P::Translate | P::Rotate | P::Scale => {
            let ok = match prop {
                P::Translate => {
                    motion::translate_property(value, &|s| if lengths::lin(s).is_some() { Some(Length::Px(0.0)) } else { None })
                        .is_some()
                }
                P::Rotate => motion::rotate_property(value).is_some(),
                _ => motion::scale_property(value).is_some(),
            };
            if ok { Some(Spec::Raw(Some(value.to_owned()))) } else { None }
        }
        P::TransitionProperty
        | P::TransitionDuration
        | P::TransitionTimingFunction
        | P::TransitionDelay
        | P::AnimationName
        | P::AnimationDuration
        | P::AnimationTimingFunction
        | P::AnimationDelay
        | P::AnimationIterationCount
        | P::AnimationDirection
        | P::AnimationFillMode => {
            if motion::valid_list(prop, value) { Some(Spec::Raw(Some(value.to_owned()))) } else { None }
        }
        P::Appearance => {
            if t == "none" {
                return Some(Spec::Kw("none".to_owned()));
            }
            if APPEARANCE_KEYWORDS.contains(&t.as_str()) { Some(Spec::Kw("auto".to_owned())) } else { None }
        }
        P::Cursor => {
            let parts = text::split_top_level(&t, b',');
            let last = parts.last()?;
            if last.is_empty() || last.contains('(') {
                return None;
            }
            Some(Spec::Kw(last.clone()))
        }
        P::FlexDirection => kw(CssFlexDirection::from_keyword(&t).is_some()),
        P::FlexWrap => kw(CssFlexWrap::from_keyword(&t).is_some()),
        P::JustifyContent | P::AlignItems | P::AlignSelf | P::AlignContent | P::JustifyItems | P::JustifySelf => {
            align_keyword(&t).map(Spec::Kw)
        }
        P::FlexGrow | P::FlexShrink => {
            let n = parse_number(&t)?;
            if n >= 0.0 { Some(Spec::Num(n)) } else { None }
        }
        P::FlexBasis => {
            if t == "content" {
                return Some(Spec::Len(LenSpec::Content));
            }
            lengths::spec(value, len_opts(true, true, false, false, true)).map(Spec::Len)
        }
        P::Order => parse_int(&t).map(|i| Spec::Int(Some(i))),
        P::RowGap | P::ColumnGap => lengths::spec(value, len_opts(true, false, false, true, false)).map(Spec::Len),
        P::GridTemplateColumns | P::GridTemplateRows => {
            if t == "none" {
                return Some(Spec::Tracks(Vec::new()));
            }
            grid_track_list(value).map(Spec::Tracks)
        }
        P::GridColumnStart | P::GridColumnEnd | P::GridRowStart | P::GridRowEnd => grid_line(value).map(Spec::GridLine),
        // `<track-size>+`: no repeat(), no line names.
        P::GridAutoRows | P::GridAutoColumns => {
            let list = grid_track_list(value)?;
            if list.iter().any(|t| {
                matches!(t, TrackSpec::LineNames(_) | TrackSpec::RepeatCount(..) | TrackSpec::RepeatAutoFill(_) | TrackSpec::RepeatAutoFit(_))
            }) {
                return None;
            }
            Some(Spec::Tracks(list))
        }
        P::GridAutoFlow => grid_auto_flow(&t).map(|f| Spec::Kw(f.as_str().to_owned())),
        P::GridTemplateAreas => {
            if t == "none" {
                return Some(Spec::Areas(None));
            }
            grid_areas(value).map(|a| Spec::Areas(Some(a)))
        }
        P::Fill | P::Stroke => {
            if t == "none" {
                return Some(Spec::Paint(None));
            }
            if t.starts_with("url(") {
                return crate::svg::parse_paint_url(value).map(Spec::Paint);
            }
            if t == "context-fill" || t == "context-stroke" {
                return Some(Spec::Paint(None));
            }
            colors::parse(value).map(|c| Spec::Paint(Some(c)))
        }
        P::FontSynthesisWeight | P::FontSynthesisStyle => match t.as_str() {
            "auto" | "none" => Some(Spec::Kw(t.clone())),
            _ => None,
        },
        P::WebkitFontSmoothing => crate::types::CssFontSmoothing::from_keyword(&t).map(|_| Spec::Kw(t.clone())),
        P::AccentColor => {
            if t == "auto" {
                return Some(Spec::Paint(None));
            }
            colors::parse(value).map(|c| Spec::Paint(Some(c)))
        }
        P::AspectRatio => aspect_ratio(&t),
        P::TextOverflow => kw(CssTextOverflow::from_keyword(&t).is_some()),
        P::WebkitLineClamp => {
            if t == "none" {
                return Some(Spec::Int(None));
            }
            let n = parse_int(&t)?;
            if n >= 1 { Some(Spec::Int(Some(n))) } else { None }
        }
        P::WebkitBoxOrient => match t.as_str() {
            "horizontal" | "inline-axis" => Some(Spec::Kw("horizontal".to_owned())),
            "vertical" | "block-axis" => Some(Spec::Kw("vertical".to_owned())),
            _ => None,
        },
        P::WordBreak => kw(CssWordBreak::from_keyword(&t).is_some()),
        P::OverflowWrap => kw(CssOverflowWrap::from_keyword(&t).is_some()),
        P::PointerEvents => kw(CssPointerEvents::from_keyword(&t).is_some()),
        P::UserSelect => kw(CssUserSelect::from_keyword(&t).is_some()),
        P::TouchAction => CssTouchAction::parse(&t).map(|v| Spec::Kw(v.as_str().to_owned())),
        P::Isolation => kw(CssIsolation::from_keyword(&t).is_some()),
        P::AnchorName => crate::anchor::parse_anchor_names(value).map(|v| Spec::Raw((!v.is_empty()).then(|| v.join(", ")))),
        P::PositionAnchor => crate::anchor::parse_position_anchor(value).map(Spec::Raw),
        P::PositionTryFallbacks => crate::anchor::parse_try_fallbacks(&t).map(|v| Spec::Raw((!v.is_empty()).then(|| crate::anchor::try_fallbacks_string(&v)))),
        P::Content => content(value).map(Spec::Content),
        // Effects: validated here, computed with the element's context in the cascade.
        P::BoxShadow | P::TextShadow => {
            crate::effects::shadows(value, prop == P::BoxShadow, &any_len, &any_color, Rgba::rgb(0.0, 0.0, 0.0))?;
            Some(Spec::Raw(if t == "none" { None } else { Some(value.to_owned()) }))
        }
        P::Filter | P::BackdropFilter => {
            crate::effects::filters(value, &any_len, &any_color, Rgba::rgb(0.0, 0.0, 0.0))?;
            Some(Spec::Raw(if t == "none" { None } else { Some(value.to_owned()) }))
        }
        P::OutlineStyle => kw(crate::effects::OUTLINE_STYLES.contains(&t.as_str())),
        P::OutlineWidth => outline_width(&t).map(Spec::Len),
        P::OutlineColor => {
            // `invert` is not supported by Chrome either.
            colors::parse(value).map(Spec::Color)
        }
        P::OutlineOffset => match lengths::spec(value, lengths::ANY)? {
            LenSpec::Lin(x) if !x.has_pct => Some(Spec::Len(LenSpec::Lin(x))),
            l @ LenSpec::Fn(..) => Some(Spec::Len(l)),
            _ => None,
        },
        P::StrokeWidth => {
            if let Some(n) = text::number(&t)
                && n >= 0.0
            {
                return Some(Spec::Len(LenSpec::Lin(Lin::px(n))));
            }
            lengths::spec(value, NON_NEG).map(Spec::Len)
        }
    }
}

/// `aspect-ratio: auto || <ratio>` (`t` lowercased). `<ratio>` is `<number> [ / <number> ]?`,
/// both non-negative; a ratio with a zero term is degenerate (computes as `auto`).
fn aspect_ratio(t: &str) -> Option<Spec> {
    let spaced = t.replace('/', " / ");
    let words = text::split_spaces(&spaced);
    let autos = words.iter().filter(|w| **w == "auto").count();
    if autos > 1 {
        return None;
    }
    // `auto` first or last, never between the ratio's terms.
    let ratio: Vec<&str> = match words.iter().position(|w| *w == "auto") {
        None => words.clone(),
        Some(0) => words[1..].to_vec(),
        Some(i) if i == words.len() - 1 => words[..i].to_vec(),
        Some(_) => return None,
    };
    if ratio.is_empty() {
        return if autos == 1 { Some(Spec::Ratio(None, true)) } else { None };
    }
    let number = |w: &str| parse_number(w).filter(|n| *n >= 0.0 && n.is_finite());
    let (a, b) = match ratio.as_slice() {
        [a] => (number(a)?, 1.0),
        [a, "/", b] => (number(a)?, number(b)?),
        _ => return None,
    };
    let r = if a == 0.0 || b == 0.0 { None } else { Some(a / b) };
    Some(Spec::Ratio(r, autos == 1))
}

/// `content`: `normal | none | [ <string> | attr(<ident>) ]+`. Counters, quotes, images
/// and alt text do not parse.
fn content(value: &str) -> Option<Option<std::sync::Arc<Vec<ContentItem>>>> {
    let t = text::lower(value);
    if t == "normal" || t == "none" {
        return Some(None);
    }
    let mut items = Vec::new();
    for c in text::components_ex(value, false) {
        if let Some(q) = c.chars().next().filter(|q| *q == '"' || *q == '\'') {
            if c.len() < 2 || !c.ends_with(q) {
                return None;
            }
            items.push(ContentItem::Text(text::unquote(&c)));
        } else if let Some((name, args)) = text::function(&c)
            && name == "attr"
        {
            let a = text::trim(args);
            if a.is_empty() || !a.chars().all(|ch| ch.is_alphanumeric() || ch == '-' || ch == '_') {
                return None;
            }
            items.push(ContentItem::Attr(text::lowercased(a)));
        } else {
            return None;
        }
    }
    if items.is_empty() { None } else { Some(Some(std::sync::Arc::new(items))) }
}

pub(crate) fn border_width(t: &str) -> Option<LenSpec> {
    match t {
        "thin" => Some(LenSpec::Lin(Lin::px(1.0))),
        "medium" => Some(LenSpec::Lin(Lin::px(3.0))),
        "thick" => Some(LenSpec::Lin(Lin::px(5.0))),
        _ => match lengths::spec(t, NON_NEG) {
            Some(LenSpec::Lin(l)) if !l.has_pct => Some(LenSpec::Lin(l)),
            Some(l @ LenSpec::Fn(..)) => Some(l),
            _ => None,
        },
    }
}

/// CSS `container-name`: `none` or one or more `<custom-ident>`s (excluding `none`, `and`, `or`, `not`).
pub(crate) fn parse_container_names(value: &str) -> Option<Vec<String>> {
    let trimmed = text::trim(value);
    if trimmed.is_empty() {
        return None;
    }
    if text::lower(trimmed) == "none" {
        return Some(Vec::new());
    }
    let mut out = Vec::new();
    for tok in trimmed.split_whitespace() {
        let lt = text::lower(tok);
        if matches!(
            lt.as_str(),
            "none" | "and" | "or" | "not" | "initial" | "inherit" | "unset" | "revert" | "revert-layer" | "default"
        ) {
            return None;
        }
        let b = tok.as_bytes();
        let valid = !b.is_empty()
            && !b[0].is_ascii_digit()
            && b.iter().all(|&c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_' || c >= 0x80);
        if !valid {
            return None;
        }
        out.push(tok.to_owned());
    }
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::properties::Wide;

    #[test]
    fn aspect_ratio_and_content_edge_cases() {
        assert_eq!(aspect_ratio("auto"), Some(Spec::Ratio(None, true)));
        assert_eq!(aspect_ratio("16 / 9"), Some(Spec::Ratio(Some(16.0 / 9.0), false)));
        assert_eq!(aspect_ratio("auto 4/3"), Some(Spec::Ratio(Some(4.0 / 3.0), true)));
        assert_eq!(aspect_ratio("0 / 1"), Some(Spec::Ratio(None, false)));
        assert_eq!(aspect_ratio("16 auto / 9"), None);
        assert_eq!(aspect_ratio("auto auto"), None);

        assert_eq!(content("none"), Some(None));
        assert_eq!(content("normal"), Some(None));
        let parsed = content(r#""hi" attr(Data-Label)"#).unwrap().unwrap();
        assert_eq!(*parsed, vec![ContentItem::Text("hi".into()), ContentItem::Attr("data-label".into())]);
        assert_eq!(content("counter(x)"), None);
    }

    #[test]
    fn container_names_align_and_longhand_guards() {
        assert_eq!(parse_container_names("none"), Some(vec![]));
        assert_eq!(parse_container_names("sidebar card"), Some(vec!["sidebar".into(), "card".into()]));
        assert_eq!(parse_container_names("sidebar and"), None);
        assert_eq!(parse_container_names("1bad"), None);

        assert_eq!(align_keyword("safe center"), Some("center".into()));
        assert_eq!(align_keyword("first baseline"), Some("baseline".into()));
        assert_eq!(align_keyword("last baseline"), Some("last-baseline".into()));
        assert_eq!(align_keyword("legacy"), Some("normal".into()));

        assert_eq!(parse(Prop::Opacity, "inherit"), Some(Spec::Wide(Wide::Inherit)));
        assert_eq!(parse(Prop::Opacity, "150%"), Some(Spec::Num(1.0)));
        assert_eq!(parse(Prop::ScrollMarginTop, "10%"), None);
        assert_eq!(parse(Prop::TransformOrigin, "10vw 50%"), None);
        assert!(parse(Prop::TransformOrigin, "10px 50%").is_some());
    }
}
