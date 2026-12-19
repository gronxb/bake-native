//! Parsed, context-free specified value types for CSS longhands.

use crate::colors::ColorSpec;
use crate::lengths::LenSpec;
use crate::types::{ContentItem, CssGridAreas, CssGridLine};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Wide {
    Inherit,
    Initial,
    Unset,
    Revert,
    RevertLayer,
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
    FontVariantNumeric(crate::properties::FontVariantNumeric),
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

pub(crate) fn wide(t: &str) -> Option<Wide> {
    match t {
        "inherit" => Some(Wide::Inherit),
        "initial" => Some(Wide::Initial),
        "unset" => Some(Wide::Unset),
        "revert" => Some(Wide::Revert),
        "revert-layer" => Some(Wide::RevertLayer),
        _ => None,
    }
}
