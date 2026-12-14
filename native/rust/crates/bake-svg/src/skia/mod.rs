//! A port of the parts of Skia (as Chromium builds it: `SK_SUPPORT_LEGACY_CONIC_CHOP`, no
//! `SK_RASTERIZE_EVEN_ROUNDING`) that decide which pixels an SVG shape covers on the CPU:
//! `SkPathBuilder` (the shapes Blink adds, the SVG `arcTo`), `SkStroke` (`stroke.rs`),
//! `SkGeometry` (`geometry.rs`) and analytic AA (`SkScan_AAAPath`, `SkAnalyticEdge`,
//! `SkEdgeBuilder`: `aaa.rs`). Everything is `f32` with Skia's order of operations, and fixed
//! point where Skia uses it, so the coverage is Chromium's to the bit.

// Without the rasterizer only Blink's geometry (paths, shapes) is used.
#![cfg_attr(not(feature = "raster"), allow(dead_code, unused_imports))]

#[cfg(feature = "raster")]
pub(crate) mod aaa;
pub(crate) mod blink;
mod convex;
#[cfg(feature = "raster")]
pub(crate) mod geometry;
mod math;
mod path;
#[cfg(feature = "raster")]
pub(crate) mod stroke;

pub(crate) use math::{Matrix, Pt, NEARLY_ZERO, ROOT2_OVER2, midpoint};
#[allow(unused_imports)]
pub(crate) use path::{Dir, FillType, Seg, Segs, SkPath, Verb};
