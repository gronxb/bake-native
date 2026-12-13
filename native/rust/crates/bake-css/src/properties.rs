//! Longhand properties, specified values and their parsers (port of `Values/Properties.swift`).

use std::collections::HashMap;
use std::sync::OnceLock;

use crate::colors::{self, ColorSpec};
use crate::gradients;
use crate::lengths::{self, LenCtx, LenOpts, LenSpec, Lin, NON_NEG, parse_number};
use crate::motion;
use crate::text::{self, parse_int, smax, smin};
use crate::types::*;

macro_rules! props {
    ($($variant:ident = $name:literal),+ $(,)?) => {
        /// Longhand properties the engine computes. The discriminant is the index into per-element arrays.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
        #[repr(u8)]
        pub(crate) enum Prop { $($variant),+ }
        impl Prop {
            pub const ALL: &'static [Prop] = &[$(Prop::$variant),+];
            pub const NAMES: &'static [&'static str] = &[$($name),+];
        }
    };
}

props! {
    ColorScheme = "color-scheme",
    FontFamily = "font-family",
    FontSize = "font-size",
    Direction = "direction",
    Color = "color",
    Display = "display",
    Position = "position",
    Top = "top",
    Right = "right",
    Bottom = "bottom",
    Left = "left",
    ZIndex = "z-index",
    BoxSizing = "box-sizing",
    Width = "width",
    Height = "height",
    MinWidth = "min-width",
    MinHeight = "min-height",
    MaxWidth = "max-width",
    MaxHeight = "max-height",
    MarginTop = "margin-top",
    MarginRight = "margin-right",
    MarginBottom = "margin-bottom",
    MarginLeft = "margin-left",
    PaddingTop = "padding-top",
    PaddingRight = "padding-right",
    PaddingBottom = "padding-bottom",
    PaddingLeft = "padding-left",
    BorderTopWidth = "border-top-width",
    BorderRightWidth = "border-right-width",
    BorderBottomWidth = "border-bottom-width",
    BorderLeftWidth = "border-left-width",
    BorderTopStyle = "border-top-style",
    BorderRightStyle = "border-right-style",
    BorderBottomStyle = "border-bottom-style",
    BorderLeftStyle = "border-left-style",
    BorderTopColor = "border-top-color",
    BorderRightColor = "border-right-color",
    BorderBottomColor = "border-bottom-color",
    BorderLeftColor = "border-left-color",
    BorderTopLeftRadius = "border-top-left-radius",
    BorderTopRightRadius = "border-top-right-radius",
    BorderBottomRightRadius = "border-bottom-right-radius",
    BorderBottomLeftRadius = "border-bottom-left-radius",
    OverflowX = "overflow-x",
    OverflowY = "overflow-y",
    BackgroundColor = "background-color",
    BackgroundImage = "background-image",
    Opacity = "opacity",
    Visibility = "visibility",
    FontWeight = "font-weight",
    FontStyle = "font-style",
    LineHeight = "line-height",
    LetterSpacing = "letter-spacing",
    TextAlign = "text-align",
    TextDecorationLine = "text-decoration-line",
    TextTransform = "text-transform",
    WhiteSpace = "white-space",
    ListStyleType = "list-style-type",
    Cursor = "cursor",
    FlexDirection = "flex-direction",
    FlexWrap = "flex-wrap",
    JustifyContent = "justify-content",
    AlignItems = "align-items",
    AlignSelf = "align-self",
    AlignContent = "align-content",
    JustifyItems = "justify-items",
    JustifySelf = "justify-self",
    FlexGrow = "flex-grow",
    FlexShrink = "flex-shrink",
    FlexBasis = "flex-basis",
    Order = "order",
    RowGap = "row-gap",
    ColumnGap = "column-gap",
    GridTemplateColumns = "grid-template-columns",
    GridTemplateRows = "grid-template-rows",
    GridColumnStart = "grid-column-start",
    GridColumnEnd = "grid-column-end",
    GridRowStart = "grid-row-start",
    GridRowEnd = "grid-row-end",
    Fill = "fill",
    Stroke = "stroke",
    StrokeWidth = "stroke-width",
    FillOpacity = "fill-opacity",
    StrokeOpacity = "stroke-opacity",
    Appearance = "appearance",
    Transform = "transform",
    TransitionProperty = "transition-property",
    TransitionDuration = "transition-duration",
    TransitionTimingFunction = "transition-timing-function",
    TransitionDelay = "transition-delay",
    AnimationName = "animation-name",
    AnimationDuration = "animation-duration",
    AnimationTimingFunction = "animation-timing-function",
    AnimationDelay = "animation-delay",
    AnimationIterationCount = "animation-iteration-count",
    AnimationDirection = "animation-direction",
    AnimationFillMode = "animation-fill-mode",
    AccentColor = "accent-color",
    FontSynthesisWeight = "font-synthesis-weight",
    FontSynthesisStyle = "font-synthesis-style",
    WebkitFontSmoothing = "-webkit-font-smoothing",
    VerticalAlign = "vertical-align",
    GridTemplateAreas = "grid-template-areas",
    GridAutoRows = "grid-auto-rows",
    GridAutoColumns = "grid-auto-columns",
    GridAutoFlow = "grid-auto-flow",
    AspectRatio = "aspect-ratio",
    TextOverflow = "text-overflow",
    WebkitLineClamp = "-webkit-line-clamp",
    WebkitBoxOrient = "-webkit-box-orient",
    WordBreak = "word-break",
    OverflowWrap = "overflow-wrap",
    PointerEvents = "pointer-events",
    UserSelect = "user-select",
    TouchAction = "touch-action",
    Isolation = "isolation",
    AnchorName = "anchor-name",
    PositionAnchor = "position-anchor",
    PositionTryFallbacks = "position-try-fallbacks",
    Content = "content",
    BoxShadow = "box-shadow",
    TextShadow = "text-shadow",
    OutlineStyle = "outline-style",
    OutlineWidth = "outline-width",
    OutlineColor = "outline-color",
    OutlineOffset = "outline-offset",
    Filter = "filter",
    ObjectFit = "object-fit",
    ObjectPosition = "object-position",
    BackgroundSize = "background-size",
    BackgroundPosition = "background-position",
    BackgroundRepeat = "background-repeat",
    BackgroundClip = "background-clip",
    Translate = "translate",
    Rotate = "rotate",
    Scale = "scale",
    UnicodeBidi = "unicode-bidi",
    TransformOrigin = "transform-origin",
    BorderCollapse = "border-collapse",
    CaptionSide = "caption-side",
    FieldSizing = "field-sizing",
    ContainerType = "container-type",
    ContainerName = "container-name",
    ScrollMarginTop = "scroll-margin-top",
    ScrollMarginRight = "scroll-margin-right",
    ScrollMarginBottom = "scroll-margin-bottom",
    ScrollMarginLeft = "scroll-margin-left",
    ScrollPaddingTop = "scroll-padding-top",
    ScrollPaddingRight = "scroll-padding-right",
    ScrollPaddingBottom = "scroll-padding-bottom",
    ScrollPaddingLeft = "scroll-padding-left",
    TabSize = "tab-size",
    ClipPath = "clip-path",
    TextIndent = "text-indent",
    FontFeatureSettings = "font-feature-settings",
    FontVariationSettings = "font-variation-settings",
    TextWrap = "text-wrap",
    BackdropFilter = "backdrop-filter"
}

impl Prop {
    pub const COUNT: usize = Prop::ALL.len();

    #[inline(always)]
    pub fn idx(self) -> usize {
        self as usize
    }

    #[inline(always)]
    pub fn name(self) -> &'static str {
        Prop::NAMES[self as usize]
    }

    /// Everything computed after color-scheme/font-family/font-size/direction/color.
    pub fn late() -> &'static [Prop] {
        &Prop::ALL[Prop::Color as usize + 1..]
    }

    pub fn by_name(name: &str) -> Option<Prop> {
        Self::names().get(name).copied()
    }

    pub fn names() -> &'static HashMap<&'static str, Prop> {
        static MAP: OnceLock<HashMap<&'static str, Prop>> = OnceLock::new();
        MAP.get_or_init(|| {
            let mut d: HashMap<&'static str, Prop> = HashMap::new();
            for &p in Prop::ALL {
                d.insert(p.name(), p);
            }
            // Aliases. Logical properties name their horizontal-tb / ltr side here; the
            // inline ones ([`inline_logical`]) are flipped per element when its `direction`
            // is rtl (resolver, `compute_matched_ex`).
            let aliases: &[(&'static str, Prop)] = &[
                ("margin-block-start", Prop::MarginTop), ("margin-block-end", Prop::MarginBottom),
                ("margin-inline-start", Prop::MarginLeft), ("margin-inline-end", Prop::MarginRight),
                ("padding-block-start", Prop::PaddingTop), ("padding-block-end", Prop::PaddingBottom),
                ("padding-inline-start", Prop::PaddingLeft), ("padding-inline-end", Prop::PaddingRight),
                ("scroll-margin-block-start", Prop::ScrollMarginTop), ("scroll-margin-block-end", Prop::ScrollMarginBottom),
                ("scroll-margin-inline-start", Prop::ScrollMarginLeft), ("scroll-margin-inline-end", Prop::ScrollMarginRight),
                ("scroll-padding-block-start", Prop::ScrollPaddingTop), ("scroll-padding-block-end", Prop::ScrollPaddingBottom),
                ("scroll-padding-inline-start", Prop::ScrollPaddingLeft), ("scroll-padding-inline-end", Prop::ScrollPaddingRight),
                ("-webkit-margin-before", Prop::MarginTop), ("-webkit-margin-after", Prop::MarginBottom),
                ("-webkit-margin-start", Prop::MarginLeft), ("-webkit-margin-end", Prop::MarginRight),
                ("-webkit-padding-start", Prop::PaddingLeft), ("-webkit-padding-end", Prop::PaddingRight),
                ("inset-block-start", Prop::Top), ("inset-block-end", Prop::Bottom),
                ("inset-inline-start", Prop::Left), ("inset-inline-end", Prop::Right),
                ("inline-size", Prop::Width), ("block-size", Prop::Height),
                ("min-inline-size", Prop::MinWidth), ("min-block-size", Prop::MinHeight),
                ("max-inline-size", Prop::MaxWidth), ("max-block-size", Prop::MaxHeight),
                ("border-block-start-width", Prop::BorderTopWidth), ("border-block-end-width", Prop::BorderBottomWidth),
                ("border-inline-start-width", Prop::BorderLeftWidth), ("border-inline-end-width", Prop::BorderRightWidth),
                ("border-block-start-style", Prop::BorderTopStyle), ("border-block-end-style", Prop::BorderBottomStyle),
                ("border-inline-start-style", Prop::BorderLeftStyle), ("border-inline-end-style", Prop::BorderRightStyle),
                ("border-block-start-color", Prop::BorderTopColor), ("border-block-end-color", Prop::BorderBottomColor),
                ("border-inline-start-color", Prop::BorderLeftColor), ("border-inline-end-color", Prop::BorderRightColor),
                ("border-start-start-radius", Prop::BorderTopLeftRadius), ("border-start-end-radius", Prop::BorderTopRightRadius),
                ("border-end-start-radius", Prop::BorderBottomLeftRadius), ("border-end-end-radius", Prop::BorderBottomRightRadius),
                ("grid-row-gap", Prop::RowGap), ("grid-column-gap", Prop::ColumnGap),
                ("-webkit-box-sizing", Prop::BoxSizing), ("-webkit-flex-direction", Prop::FlexDirection),
                ("-webkit-flex-wrap", Prop::FlexWrap), ("-webkit-justify-content", Prop::JustifyContent),
                ("-webkit-align-items", Prop::AlignItems), ("-webkit-align-self", Prop::AlignSelf),
                ("-webkit-flex-grow", Prop::FlexGrow), ("-webkit-flex-shrink", Prop::FlexShrink),
                ("-webkit-flex-basis", Prop::FlexBasis), ("-webkit-text-decoration-line", Prop::TextDecorationLine),
                ("-webkit-appearance", Prop::Appearance), ("-webkit-transform", Prop::Transform),
                ("word-wrap", Prop::OverflowWrap), ("-webkit-user-select", Prop::UserSelect),
                ("-webkit-backdrop-filter", Prop::BackdropFilter),
            ];
            for &(k, v) in aliases {
                d.insert(k, v);
            }
            d
        })
    }

    pub fn inherited(self) -> bool {
        matches!(
            self,
            Prop::ColorScheme
                | Prop::FontFamily
                | Prop::FontSize
                | Prop::Color
                | Prop::FontWeight
                | Prop::FontStyle
                | Prop::LineHeight
                | Prop::LetterSpacing
                | Prop::TextAlign
                | Prop::TextTransform
                | Prop::WhiteSpace
                | Prop::Visibility
                | Prop::ListStyleType
                | Prop::TabSize
                | Prop::TextIndent
                | Prop::FontFeatureSettings
                | Prop::FontVariationSettings
                | Prop::TextWrap
                | Prop::Cursor
                | Prop::Fill
                | Prop::Stroke
                | Prop::StrokeWidth
                | Prop::FillOpacity
                | Prop::StrokeOpacity
                | Prop::AccentColor
                | Prop::FontSynthesisWeight
                | Prop::FontSynthesisStyle
                | Prop::WebkitFontSmoothing
                | Prop::WordBreak
                | Prop::OverflowWrap
                | Prop::PointerEvents
                | Prop::TextShadow
                | Prop::Direction
                | Prop::BorderCollapse
                | Prop::CaptionSide
        )
    }

    /// The physical property an inline-logical declaration that names `self` (its ltr side)
    /// sets in a right-to-left element: left and right sides (and corners) swap.
    pub fn flipped_inline(self) -> Prop {
        use Prop as P;
        match self {
            P::MarginLeft => P::MarginRight,
            P::MarginRight => P::MarginLeft,
            P::PaddingLeft => P::PaddingRight,
            P::PaddingRight => P::PaddingLeft,
            P::ScrollMarginLeft => P::ScrollMarginRight,
            P::ScrollMarginRight => P::ScrollMarginLeft,
            P::ScrollPaddingLeft => P::ScrollPaddingRight,
            P::ScrollPaddingRight => P::ScrollPaddingLeft,
            P::Left => P::Right,
            P::Right => P::Left,
            P::BorderLeftWidth => P::BorderRightWidth,
            P::BorderRightWidth => P::BorderLeftWidth,
            P::BorderLeftStyle => P::BorderRightStyle,
            P::BorderRightStyle => P::BorderLeftStyle,
            P::BorderLeftColor => P::BorderRightColor,
            P::BorderRightColor => P::BorderLeftColor,
            P::BorderTopLeftRadius => P::BorderTopRightRadius,
            P::BorderTopRightRadius => P::BorderTopLeftRadius,
            P::BorderBottomLeftRadius => P::BorderBottomRightRadius,
            P::BorderBottomRightRadius => P::BorderBottomLeftRadius,
            p => p,
        }
    }
}

/// Whether the property or shorthand `name` (lowercase) is inline-logical: it names the
/// inline-start / inline-end side, so which physical side it sets depends on the element's
/// `direction` ([`Prop::flipped_inline`]). Block-logical and size aliases (`margin-block-*`,
/// `inline-size`, ...) do not depend on it in horizontal-tb.
pub(crate) fn inline_logical(name: &str) -> bool {
    matches!(
        name,
        "margin-inline-start" | "margin-inline-end" | "padding-inline-start" | "padding-inline-end"
            | "-webkit-margin-start" | "-webkit-margin-end" | "-webkit-padding-start" | "-webkit-padding-end"
            | "inset-inline-start" | "inset-inline-end"
            | "border-inline-start-width" | "border-inline-end-width"
            | "border-inline-start-style" | "border-inline-end-style"
            | "border-inline-start-color" | "border-inline-end-color"
            | "border-start-start-radius" | "border-start-end-radius"
            | "border-end-start-radius" | "border-end-end-radius"
            | "margin-inline" | "padding-inline" | "inset-inline"
            | "scroll-margin-inline-start" | "scroll-margin-inline-end"
            | "scroll-padding-inline-start" | "scroll-padding-inline-end"
            | "scroll-margin-inline" | "scroll-padding-inline"
            | "border-inline-start" | "border-inline-end" | "border-inline"
            | "border-inline-width" | "border-inline-style" | "border-inline-color"
    )
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Wide {
    Inherit,
    Initial,
    Unset,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum FontSizeSpec {
    /// Factor of medium.
    Keyword(f64),
    Larger,
    Smaller,
    Len(LenSpec),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum WeightSpec {
    Value(i64),
    Bolder,
    Lighter,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum LineHeightSpec {
    Normal,
    Factor(f64),
    Len(LenSpec),
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum TrackSpec {
    Len(LenSpec),
    Fr(f64),
    Auto,
    MinContent,
    MaxContent,
    Minmax(Box<TrackSpec>, Box<TrackSpec>),
    FitContent(LenSpec),
    RepeatCount(i64, Vec<TrackSpec>),
    RepeatAutoFill(Vec<TrackSpec>),
    RepeatAutoFit(Vec<TrackSpec>),
    LineNames(Vec<String>),
}

/// A parsed, context-free specified value for one longhand.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Spec {
    Wide(Wide),
    Len(LenSpec),
    Num(f64),
    Int(Option<i64>),
    Color(ColorSpec),
    /// None == none.
    Paint(Option<ColorSpec>),
    Kw(String),
    Families(std::sync::Arc<Vec<String>>),
    FontSize(FontSizeSpec),
    Weight(WeightSpec),
    LineHeight(LineHeightSpec),
    Tracks(Vec<TrackSpec>),
    GridLine(CssGridLine),
    /// `grid-template-areas`; None == none.
    Areas(Option<CssGridAreas>),
    Radius(LenSpec, LenSpec),
    Decoration { underline: bool, line_through: bool, overline: bool },
    Scheme { light: bool, dark: bool },
    Raw(Option<String>),
    /// `aspect-ratio`: the ratio (None: auto or degenerate) and whether `auto` was given.
    Ratio(Option<f64>, bool),
    /// `content`: None == normal / none.
    Content(Option<std::sync::Arc<Vec<ContentItem>>>),
    /// `anchor()` in an inset (crate::anchor).
    Anchor(std::sync::Arc<crate::anchor::AnchorSpec<crate::anchor::AnchorSide>>),
    /// `anchor-size()` in a size.
    AnchorSize(std::sync::Arc<crate::anchor::AnchorSpec<crate::anchor::AnchorDim>>),
}

// MARK: - Longhand parsing

pub(crate) fn wide(t: &str) -> Option<Wide> {
    match t {
        "inherit" => Some(Wide::Inherit),
        "initial" => Some(Wide::Initial),
        "unset" | "revert" | "revert-layer" => Some(Wide::Unset),
        _ => None,
    }
}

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

/// The keyword factors of [`font_size_keyword`] (sizes at a 16px default), xx-small to
/// xxx-large.
const KEYWORD_FACTORS: [f64; 8] = [9.0 / 16.0, 10.0 / 16.0, 13.0 / 16.0, 1.0, 18.0 / 16.0, 24.0 / 16.0, 2.0, 3.0];

/// Chromium's keyword factors for a default font size outside its 9 to 16px table, xx-small to
/// xxx-large (`FontSizeFunctions::FontSizeForKeyword`).
const KEYWORD_SCALE: [f64; 8] = [0.60, 0.75, 0.89, 1.0, 1.2, 1.5, 2.0, 3.0];

/// The used size of a font-size keyword (`factor` from [`font_size_keyword`]) when `medium` is
/// the default font size (16px, or 13px for monospace, times the system text size). At 9 to 16px
/// the keyword's factor at 16px (Chromium's table row for 16px; the table's other rows are not
/// modeled). Above or below it, as Chromium: the keyword's scale factor of the default size, at
/// least 6px (its minimum logical font size). A factor derived from a keyword (`larger`, `em` of
/// a keyword size) is not a keyword: `factor * medium`.
pub(crate) fn keyword_font_size(factor: f64, medium: f64) -> f64 {
    match KEYWORD_FACTORS.iter().position(|&f| f == factor) {
        Some(k) if !(9.0..=16.0).contains(&medium) => (KEYWORD_SCALE[k] * medium).max(6.0),
        _ => factor * medium,
    }
}

fn font_size_keyword(t: &str) -> Option<f64> {
    Some(match t {
        "xx-small" => 9.0 / 16.0,
        "x-small" => 10.0 / 16.0,
        "small" => 13.0 / 16.0,
        "medium" => 1.0,
        "large" => 18.0 / 16.0,
        "x-large" => 24.0 / 16.0,
        "xx-large" => 2.0,
        "xxx-large" => 3.0,
        "-webkit-xxx-large" => 3.0,
        _ => return None,
    })
}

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
                let parts = text::components(value);
                if parts.len() >= 2
                    && let Some(c) = colors::parse(&parts[1])
                {
                    return Some(Spec::Paint(Some(c)));
                }
                return Some(Spec::Paint(None));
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

pub(crate) fn font_family(value: &str) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for part in text::split_top_level(value, b',') {
        if part.is_empty() {
            return None;
        }
        if part.starts_with('"') || part.starts_with('\'') {
            out.push(text::unquote(&part));
        } else {
            let words: Vec<String> = text::components_ex(&part, false).iter().map(|w| text::unescape(w)).collect();
            if words.is_empty()
                || !words.iter().all(|w| !w.contains('(') && !w.chars().next().map(|c| c.is_numeric()).unwrap_or(true))
            {
                return None;
            }
            out.push(words.join(" "));
        }
    }
    if out.is_empty() { None } else { Some(out) }
}

pub(crate) fn font_size(value: &str) -> Option<FontSizeSpec> {
    let t = text::lower(value);
    if let Some(k) = font_size_keyword(&t) {
        return Some(FontSizeSpec::Keyword(k));
    }
    if t == "larger" {
        return Some(FontSizeSpec::Larger);
    }
    if t == "smaller" {
        return Some(FontSizeSpec::Smaller);
    }
    lengths::spec(value, NON_NEG).map(FontSizeSpec::Len)
}

fn font_weight(t: &str) -> Option<WeightSpec> {
    match t {
        "normal" => Some(WeightSpec::Value(400)),
        "bold" => Some(WeightSpec::Value(700)),
        "bolder" => Some(WeightSpec::Bolder),
        "lighter" => Some(WeightSpec::Lighter),
        _ => {
            let n = parse_number(t)?;
            if !(n >= 1.0 && n <= 1000.0) {
                return None;
            }
            Some(WeightSpec::Value(n.round() as i64))
        }
    }
}

// MARK: - Grid

/// A `<custom-ident>` usable as a grid line name (`span` and `auto` excluded, case kept).
fn grid_ident(w: &str) -> Option<String> {
    let mut chars = w.chars();
    let f = chars.next()?;
    let second = chars.next();
    let starts = f.is_alphabetic()
        || f == '_'
        || !f.is_ascii()
        || f == '-' && second.is_some_and(|c| c.is_alphabetic() || c == '_' || c == '-' || !c.is_ascii());
    if !starts || !w.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_' || !c.is_ascii()) {
        return None;
    }
    let l = text::lowercased(w);
    if matches!(l.as_str(), "span" | "auto" | "default") || wide(&l).is_some() {
        return None;
    }
    Some(w.to_owned())
}

/// `grid-auto-flow: [row | column] || dense` (`t` lowercased).
pub(crate) fn grid_auto_flow(t: &str) -> Option<CssGridAutoFlow> {
    let words = text::split_spaces(t);
    let dense = words.iter().filter(|w| **w == "dense").count();
    let axis: Vec<&str> = words.iter().copied().filter(|w| *w != "dense").collect();
    if words.is_empty() || words.len() > 2 || axis.len() > 1 || dense > 1 {
        return None;
    }
    let column = match axis.first().copied() {
        None | Some("row") => false,
        Some("column") => true,
        _ => return None,
    };
    Some(match (column, dense == 1) {
        (false, false) => CssGridAutoFlow::Row,
        (true, false) => CssGridAutoFlow::Column,
        (false, true) => CssGridAutoFlow::RowDense,
        (true, true) => CssGridAutoFlow::ColumnDense,
    })
}

/// `[name ...]`.
fn line_names(c: &str) -> Option<Vec<String>> {
    let inner = c.strip_prefix('[')?.strip_suffix(']')?;
    text::split_spaces(inner).iter().map(|w| grid_ident(w)).collect()
}

pub(crate) fn grid_track_list(value: &str) -> Option<Vec<TrackSpec>> {
    let mut out: Vec<TrackSpec> = Vec::new();
    for c in text::components_ex(value, false) {
        if c.starts_with('[') {
            // Two adjacent `[...]` do not parse (as in browsers).
            if matches!(out.last(), Some(TrackSpec::LineNames(_))) {
                return None;
            }
            let names = line_names(&c)?;
            out.push(TrackSpec::LineNames(names));
            continue;
        }
        if c == "," {
            return None;
        }
        if text::lowercased(&c).starts_with("repeat(")
            && let Some((_, args)) = text::function(&c)
        {
            let parts = text::split_top_level(args, b',');
            if parts.len() != 2 {
                return None;
            }
            let inner = grid_track_list(&parts[1])?;
            if inner.iter().any(|t| matches!(t, TrackSpec::RepeatCount(..) | TrackSpec::RepeatAutoFill(_) | TrackSpec::RepeatAutoFit(_))) {
                return None;
            }
            match text::lowercased(&parts[0]).as_str() {
                "auto-fill" => out.push(TrackSpec::RepeatAutoFill(inner)),
                "auto-fit" => out.push(TrackSpec::RepeatAutoFit(inner)),
                _ => {
                    let n = parse_int(&parts[0])?;
                    if n <= 0 {
                        return None;
                    }
                    out.push(TrackSpec::RepeatCount(n, inner));
                }
            }
            continue;
        }
        out.push(grid_track(&c)?);
    }
    if out.iter().all(|t| matches!(t, TrackSpec::LineNames(_))) { None } else { Some(out) }
}

/// `grid-template-areas: "a a b" ". c c"`: every row a string of the same number of
/// cells, each named area a rectangle; anything else does not parse (as in browsers).
pub(crate) fn grid_areas(value: &str) -> Option<CssGridAreas> {
    let mut rows: Vec<Vec<Option<String>>> = Vec::new();
    for c in text::components_ex(value, false) {
        let q = c.chars().next()?;
        if !(q == '"' || q == '\'') || c.len() < 2 || !c.ends_with(q) {
            return None;
        }
        let s = text::unquote(&c);
        let mut cells: Vec<Option<String>> = Vec::new();
        let chars: Vec<char> = s.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            let ch = chars[i];
            if ch.is_whitespace() {
                i += 1;
            } else if ch == '.' {
                while i < chars.len() && chars[i] == '.' {
                    i += 1;
                }
                cells.push(None);
            } else if ch.is_alphanumeric() || ch == '-' || ch == '_' || !ch.is_ascii() {
                let start = i;
                while i < chars.len() && (chars[i].is_alphanumeric() || chars[i] == '-' || chars[i] == '_' || !chars[i].is_ascii()) {
                    i += 1;
                }
                cells.push(Some(chars[start..i].iter().collect()));
            } else {
                return None; // a trash token
            }
        }
        if cells.is_empty() || rows.first().is_some_and(|r| r.len() != cells.len()) {
            return None;
        }
        rows.push(cells);
    }
    if rows.is_empty() || rows.len() > 1000 || rows[0].len() > 1000 {
        return None;
    }
    let mut areas: Vec<CssGridArea> = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        for (c, cell) in row.iter().enumerate() {
            let Some(name) = cell else { continue };
            if areas.iter().any(|a| &a.name == name) {
                continue;
            }
            // The rectangle starting at its first (top-left) cell.
            let mut w = 1;
            while c + w < row.len() && row[c + w].as_ref() == Some(name) {
                w += 1;
            }
            let mut h = 1;
            while r + h < rows.len() && rows[r + h][c].as_ref() == Some(name) {
                h += 1;
            }
            // Exactly that rectangle carries the name.
            for (rr, rrow) in rows.iter().enumerate() {
                for (cc, x) in rrow.iter().enumerate() {
                    let inside = rr >= r && rr < r + h && cc >= c && cc < c + w;
                    if (x.as_ref() == Some(name)) != inside {
                        return None;
                    }
                }
            }
            areas.push(CssGridArea {
                name: name.clone(),
                row_start: r as u16 + 1,
                row_end: (r + h) as u16 + 1,
                column_start: c as u16 + 1,
                column_end: (c + w) as u16 + 1,
            });
        }
    }
    Some(CssGridAreas { rows: rows.len() as u16, columns: rows[0].len() as u16, areas })
}

fn grid_track(raw: &str) -> Option<TrackSpec> {
    let t = text::lower(raw);
    match t.as_str() {
        "auto" => return Some(TrackSpec::Auto),
        "min-content" => return Some(TrackSpec::MinContent),
        "max-content" => return Some(TrackSpec::MaxContent),
        _ => {}
    }
    if let Some((v, u)) = text::dimension(&t)
        && u == "fr"
    {
        return if v >= 0.0 { Some(TrackSpec::Fr(v)) } else { None };
    }
    if let Some((name, args)) = text::function(raw) {
        if name == "minmax" {
            let p = text::split_top_level(args, b',');
            if p.len() != 2 {
                return None;
            }
            let a = grid_track(&p[0])?;
            let b = grid_track(&p[1])?;
            return Some(TrackSpec::Minmax(Box::new(a), Box::new(b)));
        }
        if name == "fit-content" {
            return lengths::spec(args, NON_NEG).map(TrackSpec::FitContent);
        }
    }
    lengths::spec(raw, NON_NEG).map(TrackSpec::Len)
}

/// `grid-row-start` etc.: `auto | <custom-ident> | [<integer> && <custom-ident>?] |
/// [span && [<integer> || <custom-ident>]]`. Names keep their case.
pub(crate) fn grid_line(value: &str) -> Option<CssGridLine> {
    let words = text::split_spaces(value);
    if words.len() == 1 && text::lowercased(words[0]) == "auto" {
        return Some(CssGridLine::Auto);
    }
    if words.is_empty() || words.len() > 3 {
        return None;
    }
    let mut span = false;
    let mut int: Option<i64> = None;
    let mut name: Option<String> = None;
    for w in &words {
        if text::lowercased(w) == "span" {
            if span {
                return None;
            }
            span = true;
        } else if let Some(n) = parse_int(w) {
            if int.is_some() {
                return None;
            }
            int = Some(n);
        } else if let Some(id) = grid_ident(w) {
            if name.is_some() {
                return None;
            }
            name = Some(id);
        } else {
            return None;
        }
    }
    // `span` is first or last (`span 2 a`, `a 2 span`), never between the integer and the name.
    if span && words.len() == 3 && text::lowercased(words[1]) == "span" {
        return None;
    }
    match (span, int, name) {
        (true, Some(n), None) if n > 0 => Some(CssGridLine::Span(n)),
        (true, n, Some(id)) if n.is_none_or(|n| n > 0) => Some(CssGridLine::NamedSpan(id, n.unwrap_or(1))),
        (false, Some(n), None) if n != 0 => Some(CssGridLine::Line(n)),
        // 0: no integer (the name may then be an area: `hd` is `hd-start` / `hd-end`).
        (false, n, Some(id)) if n != Some(0) => Some(CssGridLine::Named(id, n.unwrap_or(0))),
        _ => None,
    }
}

pub(crate) fn grid_resolve(t: &TrackSpec, c: &LenCtx) -> GridTrack {
    match t {
        TrackSpec::Len(l) => GridTrack::Length(c.length(l)),
        TrackSpec::Fr(v) => GridTrack::Fr(*v),
        TrackSpec::Auto => GridTrack::Auto,
        TrackSpec::MinContent => GridTrack::MinContent,
        TrackSpec::MaxContent => GridTrack::MaxContent,
        TrackSpec::Minmax(a, b) => GridTrack::Minmax(Box::new(grid_resolve(a, c)), Box::new(grid_resolve(b, c))),
        TrackSpec::FitContent(l) => GridTrack::FitContent(c.length(l)),
        TrackSpec::RepeatCount(n, l) => GridTrack::RepeatCount(*n, l.iter().map(|x| grid_resolve(x, c)).collect()),
        TrackSpec::RepeatAutoFill(l) => GridTrack::RepeatAutoFill(l.iter().map(|x| grid_resolve(x, c)).collect()),
        TrackSpec::RepeatAutoFit(l) => GridTrack::RepeatAutoFit(l.iter().map(|x| grid_resolve(x, c)).collect()),
        TrackSpec::LineNames(n) => GridTrack::LineNames(n.clone()),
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
