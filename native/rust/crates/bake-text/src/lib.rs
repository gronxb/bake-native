//! BakeNative text: the seam between the engine and a platform text system.
//!
//! - [`TextBackend`]: what a platform provides (font metrics, paragraph shaping into
//!   per-UTF-16 advances, optionally its own line-range width, the platform line-break
//!   iterator, drawing). Apple implements it in
//!   Swift on CoreText through the C ABI in [`ffi`]; [`FixedBackend`] is a deterministic one for
//!   tests.
//! - [`TextLayout`]: shared CSS line layout over any backend (soft wrap opportunities, greedy
//!   breaking, line boxes with half-leading, hanging whitespace, tab stops, `text-align`), so
//!   every platform breaks lines with the same algorithm.
//! - [`TextSystem`]: the process-wide installed backend (`layout`, `line_height`, `width`).
//! - [`TextCache`] / [`TextBlock`]: text block reuse. A restyle whose text and shaping style
//!   ([`TextKey`]: font, size, weight, italic, letter-spacing, block line-height and white-space)
//!   are unchanged reuses the shaped paragraph; paint (colour, decoration) and `text-align` are
//!   per block. Each layout caches its line breaking per width class
//!   ([`TextLayout::cached_lines`]), and drawing takes those lines.
//! - [`faces`]: `@font-face` matching (CSS Fonts 4) shared by every host: which app
//!   face draws a run, the per-character fallback chain over faces and `unicode-range`s.
//! - [`counters`]: always-on counters (layouts, shape calls, line-breaking passes, cache hits)
//!   for inspect and tests; [`set_caching`] switches both caches off for "before" numbers.
//!
//! ```
//! use std::sync::Arc;
//! use bake_text::*;
//! let style = TextStyle { font_size: 10.0, ..Default::default() };
//! let block = BlockStyle { text: style.clone(), ..Default::default() };
//! let t = TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new("one two", style)], block);
//! assert_eq!(t.measure(None), (35.0, 12.0));
//! assert_eq!(t.measure(Some(20.0)), (15.0, 24.0));
//! ```

mod backend;
mod breaks;
mod cache;
mod counters;
pub mod face_match;
pub mod faces;
pub mod ffi;
mod fixed;
pub mod inline;
mod layout;
mod letter_marks;
mod letters;
pub mod line_cache;
mod line_fit;
mod line_search;
mod style;
mod system;

pub use bake_css::FontVariantNumeric;
pub use cache::{BlockKey, CacheLimits, CacheStats, ENTRY_OVERHEAD, MAX_IDLE, MAX_PAINT_VARIANTS, PaintKey, ShapeKey, TextBlock, TextCache, TextKey, TextStyleKey};
pub use counters::{TextCounters, caching, counters, reset_counters, set_caching};
pub use backend::{FontMetrics, GlyphMask, LineBox, LineWidth, OutlineVerb, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend};
pub use faces::{ChainEntry, FaceSource, FontFace, FontFaceSet};
pub use fixed::FixedBackend;
pub use letters::{cluster_boundary, cluster_ends};
pub use line_fit::{ceil_px, host_room, layout_unit, line_fits, snapped_width};
#[doc(hidden)]
pub use line_search::advance_share;
pub use layout::{Line, TAB_SIZE, TextLayout, TruncPiece, ellipsis, hangs, line_height, single_line_width, soft_wrap_opportunities};
pub use style::{BlockStyle, LineHeight, OverflowWrap, TextAlign, TextRun, TextStyle, WhiteSpace, WordBreak, baseline_offset, line_breaking, round_device};
pub use system::TextSystem;
