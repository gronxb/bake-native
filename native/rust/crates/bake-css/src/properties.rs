//! Longhand properties, specified values and their parsers (port of `Values/Properties.swift`).

mod align;
mod font;
mod grid;
mod misc;
mod numeric;
mod parse;
mod prop;
mod spec;

pub use numeric::FontVariantNumeric;
pub use font::{InlineFontSize, inherited_keyword_factor, is_generic_family};
pub(crate) use font::{font_size, keyword_font_size};
pub(crate) use grid::grid_resolve;
pub(crate) use numeric::parse_font_variant_numeric;
pub(crate) use parse::{BORDER_STYLES, LIST_STYLE_TYPES, border_width, is_supported_image, parse};
pub(crate) use prop::{Prop, inline_logical};
pub(crate) use spec::{FontSizeSpec, LineHeightSpec, Spec, WeightSpec, Wide, wide};

// Preserved crate-level re-exports for parity with the original module surface.
#[allow(unused_imports)]
pub(crate) use font::font_family;
#[allow(unused_imports)]
pub(crate) use grid::{grid_areas, grid_auto_flow, grid_line, grid_track_list};
#[allow(unused_imports)]
pub(crate) use parse::parse_container_names;
#[allow(unused_imports)]
pub(crate) use spec::TrackSpec;
