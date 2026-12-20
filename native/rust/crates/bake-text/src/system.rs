//! The installed platform text system (the Swift `TextSystem` registry): a host installs its
//! backend once at startup, before any document is laid out.

use std::sync::{Arc, RwLock};

use crate::backend::TextBackend;
use crate::cache::{TextBlock, TextCache};
use crate::layout::{self, TextLayout};
use crate::style::{BlockStyle, TextRun, TextStyle};

static INSTALLED: RwLock<Option<Arc<dyn TextBackend>>> = RwLock::new(None);
/// The text cache over the installed backend (replaced with it: cache keys do not name a backend).
static CACHE: RwLock<Option<Arc<TextCache>>> = RwLock::new(None);
/// Bumped whenever measurements may change for the same inputs: a backend installed, the text
/// cache cleared (fonts registered, system text size changed).
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Marks every earlier measurement stale (see [`TextSystem::generation`]).
pub(crate) fn bump_generation() {
    GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

/// The device scale hosts draw text for ([`TextSystem::device_scale`]), as f64 bits (1.0).
static DEVICE_SCALE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0x3FF0_0000_0000_0000);

/// The process-wide text backend.
pub struct TextSystem;

impl TextSystem {
    /// Installs (or replaces) the backend, with a new empty [`TextCache`].
    pub fn install(backend: Arc<dyn TextBackend>) {
        let mut installed = INSTALLED.write().unwrap_or_else(|e| e.into_inner());
        *CACHE.write().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(TextCache::new(backend.clone())));
        *installed = Some(backend);
        bump_generation();
    }

    /// Measurement generation: changes when a backend is installed or the text cache is
    /// cleared, i.e. when a layout that remembers sizes across passes must measure again.
    pub fn generation() -> u64 {
        GENERATION.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Device px per CSS px the core lays text out for ([`TextStyle::scale`]), set by the core
    /// with its environment. Hosts build the text styles they draw with at this scale, so their
    /// lines sit on the baselines the core laid out (and share its cache entries).
    pub fn device_scale() -> f64 {
        f64::from_bits(DEVICE_SCALE.load(std::sync::atomic::Ordering::Relaxed))
    }

    /// Sets [`Self::device_scale`] (not finite or ≤ 0: 1).
    pub fn set_device_scale(scale: f64) {
        let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
        DEVICE_SCALE.store(scale.to_bits(), std::sync::atomic::Ordering::Relaxed);
    }

    /// The cache and its matching backend, read together across backend replacements.
    pub fn installed_cache() -> Option<Arc<TextCache>> {
        CACHE.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// The text cache over the installed backend. Panics when none is installed.
    pub fn cache() -> Arc<TextCache> {
        Self::installed_cache().expect("bake-text: no TextBackend installed (call TextSystem::install at startup)")
    }

    /// The process-wide cache's stats (None: no backend installed yet).
    pub fn cache_stats() -> Option<crate::CacheStats> {
        CACHE.read().unwrap_or_else(|e| e.into_inner()).as_ref().map(|c| c.stats())
    }

    /// A text block for inline `runs` in a block styled `block`, reusing a cached shaped layout
    /// when the text and its shaping style match (see [`TextCache`]).
    pub fn text_block(runs: Vec<TextRun>, block: BlockStyle) -> TextBlock {
        Self::cache().get(runs, block)
    }

    /// The installed backend, if any.
    pub fn installed() -> Option<Arc<dyn TextBackend>> {
        INSTALLED.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// The installed backend. Panics when none is installed: measuring text without the
    /// platform's text system would lay out with sizes that cannot be drawn.
    pub fn backend() -> Arc<dyn TextBackend> {
        Self::installed().expect("bake-text: no TextBackend installed (call TextSystem::install at startup)")
    }

    /// A text layout for inline `runs` in a block styled `block` (uncached; see
    /// [`TextSystem::text_block`]).
    pub fn layout(runs: Vec<TextRun>, block: BlockStyle) -> TextLayout {
        TextLayout::new(Self::backend(), runs, block)
    }

    /// The CSS line box height for `block` in px (`line-height`; `normal` from font metrics).
    pub fn line_height(block: &BlockStyle) -> f64 {
        layout::line_height(block, &Self::backend().device_font_metrics(&block.text))
    }

    /// Width in px of `text` on one line in `style`'s font (no wrapping, no letter-spacing).
    pub fn width(text: &str, style: &TextStyle) -> f64 {
        layout::single_line_width(&*Self::backend(), text, style)
    }

    /// The ellipsis truncation inserts in `style`'s font and its width, as Blink sets it up
    /// ([`crate::ellipsis`]).
    pub fn ellipsis(style: &TextStyle) -> (&'static str, f64) {
        Self::cache().ellipsis(style)
    }
}
