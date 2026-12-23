//! DirectWrite as the bake-text backend on Windows.
//!
//! [`DirectWriteBackend`] implements [`bake_text::TextBackend`]:
//! - fonts: app `@font-face` faces (matched by `bake_text::faces`, loaded app-scoped per
//!   face, WOFF2 unpacked, variable faces at the used `wght`), then CSS `font-family` lists resolve against an optional custom font collection (font
//!   files loaded with an `IDWriteFontSetBuilder1`) and then the system collection; characters
//!   the resolved face lacks go through the system `IDWriteFontFallback`;
//! - shaping: `IDWriteTextAnalyzer` script and bidi analysis, then `GetGlyphs` and
//!   `GetGlyphPlacements` per run of equal font, script and bidi level (natural, unhinted
//!   advances), so the per-UTF-16 advances sum to the line width;
//! - line breaks: `IDWriteTextAnalyzer::AnalyzeLineBreakpoints` (UAX #14), tailored by the
//!   shared layout;
//! - drawing: on the `ID2D1RenderTarget` passed as the [`bake_text::PaintTarget`], each glyph
//!   run as Chromium's Skia rasterizes it (a DirectWrite coverage mask through Skia's mask gamma
//!   table, `mask.rs`); colour glyphs and rotated targets with Direct2D `DrawGlyphRun`.
//!
//! The shared CSS line layout in `bake-text` decides where lines break; this crate only shapes,
//! measures and draws. On other platforms the crate is empty.

mod bidi;

#[cfg(windows)]
mod analysis;
#[cfg(windows)]
mod backend;
#[cfg(windows)]
mod draw;
#[cfg(windows)]
mod faces;
#[cfg(windows)]
mod font;
#[cfg(windows)]
mod mask;
#[cfg(windows)]
mod outline;
#[cfg(windows)]
mod text_props;

#[cfg(windows)]
pub use backend::{DirectWriteBackend, LineWidthMode};
