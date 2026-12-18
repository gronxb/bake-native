//! Longhand `Prop` enum, canonical names, aliases, inheritance, and inline-logical flipping.

use std::collections::HashMap;
use std::sync::OnceLock;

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
    BackdropFilter = "backdrop-filter",
    TextUnderlineOffset = "text-underline-offset",
    FontVariantNumeric = "font-variant-numeric",
    MaskImage = "mask-image",
    MaskSize = "mask-size",
    MaskPosition = "mask-position",
    MaskRepeat = "mask-repeat",
    MaskMode = "mask-mode"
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
                ("-webkit-mask-image", Prop::MaskImage), ("-webkit-mask-size", Prop::MaskSize),
                ("-webkit-mask-position", Prop::MaskPosition), ("-webkit-mask-repeat", Prop::MaskRepeat),
                ("-webkit-mask-mode", Prop::MaskMode),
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
                | Prop::TextUnderlineOffset
                | Prop::FontVariantNumeric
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prop_indices_and_early_late_partition_are_consistent() {
        for (i, &p) in Prop::ALL.iter().enumerate() {
            assert_eq!(p.idx(), i);
            assert_eq!(Prop::by_name(p.name()), Some(p));
        }
        assert_eq!(Prop::late().first(), Some(&Prop::Display));
        assert_eq!(Prop::late().len(), Prop::COUNT - (Prop::Color.idx() + 1));
    }

    #[test]
    fn flipped_inline_is_an_involution_and_aliases_resolve() {
        for &p in Prop::ALL {
            assert_eq!(p.flipped_inline().flipped_inline(), p);
        }
        assert_eq!(Prop::by_name("margin-inline-start"), Some(Prop::MarginLeft));
        assert_eq!(Prop::by_name("margin-inline-start").unwrap().flipped_inline(), Prop::MarginRight);
        assert_eq!(Prop::by_name("-webkit-backdrop-filter"), Some(Prop::BackdropFilter));
        assert!(inline_logical("padding-inline-end"));
        assert!(!inline_logical("padding-block-start"));
        assert!(!inline_logical("inline-size"));
    }
}
