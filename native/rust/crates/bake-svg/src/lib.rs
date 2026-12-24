//! Platform-independent parsing and drawing of BakeNative inline SVG.
#![forbid(unsafe_code)]

#[cfg(feature = "json")]
mod aux_data;
#[cfg(feature = "raster")]
mod boxes;
mod color;
#[cfg(feature = "raster")]
mod coverage;
mod css;
mod element;
mod geometry;
mod number;
mod path;
#[cfg(feature = "raster")]
mod raster;
#[cfg(feature = "raster")]
mod raster_cache;
mod renderer;
pub(crate) mod skia;
mod text;
mod xml;

#[cfg(feature = "raster")]
pub use boxes::{BoxCanvas, RingHole, RingPart, RoundedRect, ShadowClip, paint_plain_box};
pub use color::{SvgPaint, SvgRgba, parse_color, parse_paint};
pub use css::{
    CssIssue, PROPERTIES as CSS_PROPERTIES, SvgCss, UNSUPPORTED_PROPERTIES as UNSUPPORTED_CSS_PROPERTIES, lint_sheet,
    lint_style_attribute, unsupported_in_style,
};
pub use element::SvgElement;
pub use geometry::{Point, Rect, Size, Transform, clamp_border_radii};
pub use path::{Path, PathCommand, PathParseError, parse_path, parse_path_partial};
#[cfg(feature = "raster")]
pub use raster::{Raster, RasterCanvas, Surface, rasterize, rasterize_at, rasterize_into};
#[cfg(feature = "raster")]
pub use raster_cache::{
    DEFAULT_RASTER_CACHE_BYTES, RasterCacheStats, raster_cache_stats, rasterize_into_cached, rasterize_into_cached_while, set_raster_cache_budget,
};
pub use renderer::{
    FillRule, Gradient, GradientKind, GradientStop, LineCap, LineJoin, MaskKind, Paint,
    LAYOUT_SIZE_ATTRIBUTE, SpreadMethod, StrokeStyle, SvgCanvas, TextGlyphs, aspect_ratio,
    aspect_ratio_from_attributes, draw, image_viewport, intrinsic_size, rect_path,
};
