//! On Windows the core's text measure is bake-text over DirectWrite (`bake-text-windows`):
//! Chromium's measure on Windows (natural, unhinted advances; `line-height: normal` from rounded
//! font metrics; CSS line breaking), the same in the desktop app, the parity5 host and the
//! headless check. Other targets keep GPUI's shaper until they have a bake-text backend.

use std::path::{Path, PathBuf};

/// The `.ttf` / `.otf` files in `<bundle>/fonts`, sorted (the fonts `bake build` bundles).
pub fn bundle_font_files(bundle: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(bundle.join("fonts"))
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "ttf" | "otf"))
        })
        .collect();
    files.sort();
    files
}

/// Installs the DirectWrite backend with the bundle's fonts searched before the system's
/// (replacing an earlier one). Not Windows: nothing.
pub fn install(bundle: Option<&Path>) {
    install_with_faces(bundle, bake_text::FontFaceSet::default());
}

/// Installs the DirectWrite backend with both the bundle's font files and its `@font-face`
/// rules from `manifest.json` (`WOFF2`, variable `wght`, `unicode-range`, `local()`).
pub fn install_with_faces(bundle: Option<&Path>, faces: bake_text::FontFaceSet) {
    #[cfg(windows)]
    {
        static INSTALLED: std::sync::Mutex<Option<FontSources>> = std::sync::Mutex::new(None);
        let sources = FontSources::new(bundle, faces);
        let mut installed = INSTALLED.lock().unwrap_or_else(|e| e.into_inner());
        // A second window of the same app: every open page would measure its texts again for the same fonts.
        if installed.as_ref() == Some(&sources) {
            return;
        }
        match bake_text_windows::DirectWriteBackend::with_fonts(&sources.files, sources.faces.clone()) {
            Ok(backend) => {
                bake_text::TextSystem::install(std::sync::Arc::new(backend));
                *installed = Some(sources);
            }
            Err(e) => eprintln!("bake-host-gpui: DirectWrite text backend unavailable: {e:?}"),
        }
    }
    #[cfg(not(windows))]
    let _ = (bundle, faces);
}

/// What the fonts of the process are made from. A file that was written again makes other ones.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
#[derive(PartialEq)]
struct FontSources {
    files: Vec<PathBuf>,
    faces: bake_text::FontFaceSet,
    written: Vec<Option<(u64, std::time::SystemTime)>>,
}

#[cfg_attr(not(any(windows, test)), allow(dead_code))]
impl FontSources {
    fn new(bundle: Option<&Path>, faces: bake_text::FontFaceSet) -> Self {
        let files = bundle.map(bundle_font_files).unwrap_or_default();
        let named = faces.faces().iter().flat_map(|face| &face.sources).filter_map(|source| match source {
            bake_text::FaceSource::File { path, .. } => Some(path),
            bake_text::FaceSource::Local(_) => None,
        });
        let written = files.iter().chain(named).map(|file| {
            let file = std::fs::metadata(file).ok()?;
            Some((file.len(), file.modified().ok()?))
        });
        Self { written: written.collect(), files, faces }
    }
}

/// `text` in `family` (default `system-ui`) at `font_size` / `weight`, wrapped at `max_w` (not
/// finite: one line per hard break) and clamped to `max_lines` (0: no clamp): (width, height) as
/// the core's measure callback reports them. None when no backend is installed.
pub fn measure(text: &str, family: Option<&str>, font_size: f32, weight: u16, max_lines: u8, max_w: f32) -> Option<(f32, f32)> {
    let cache = bake_text::TextSystem::installed_cache()?;
    Some(measure_cached(&cache, text, family, font_size, weight, max_lines, max_w, bake_text::TextSystem::device_scale()))
}

/// The block that this host measures and paints a text with. Both use the same one, so they share its shaped layout.
/// A word that is too wide is cut, as `wrap_text_lines` paints it. The core sees from the extra lines that a word does
/// not fit, and places the lines itself where no word may be cut.
pub(crate) fn block_style(text: bake_text::TextStyle, rtl: bool) -> bake_text::BlockStyle {
    bake_text::BlockStyle { text, rtl, overflow_wrap: bake_text::OverflowWrap::BreakWord, ..Default::default() }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn measure_cached(
    cache: &bake_text::TextCache, text: &str, family: Option<&str>, font_size: f32,
    weight: u16, max_lines: u8, max_w: f32, scale: f64,
) -> (f32, f32) {
    use bake_text::{TextRun, TextStyle};
    let style = TextStyle {
        font_family: std::sync::Arc::new(vec![family.unwrap_or("system-ui").to_owned()]),
        font_size: f64::from(font_size),
        font_weight: i64::from(weight),
        scale,
        ..TextStyle::default()
    };
    let block = block_style(style.clone(), false);
    let shaped = cache.get(vec![TextRun::new(text, style)], block);
    let layout = shaped.layout();
    let line_h = layout.line_height();
    if text.is_empty() {
        return (0.0, line_h as f32);
    }
    let wrap = max_w.is_finite().then_some(f64::from(max_w));
    let lines = shaped.lines(wrap);
    let units = layout.utf16();
    let soft_break = |l: &bake_text::Line| l.end < units.len() && units[l.end - 1] != 0x0A;
    let own = if let (Some(space), true) = (wrap, lines.iter().any(soft_break)) {
        // A part of the text is wider than the space.
        space
    } else {
        let widest = lines.iter().map(|l| l.width).fold(0.0, f64::max);
        // One line: the text's whole advance, trailing spaces included. The core lays a paragraph's
        // text runs side by side, so a run's space before the next run is part of the line (Chromium
        // puts "accent" in `Outer bold <Text>accent</Text>` after the space); `Line::width` leaves
        // out the whitespace that hangs at a line's end.
        let whole = if text.contains('\n') { widest } else { layout.piece_width(0, units.len()) };
        // Only the space at its end, which hangs, did not fit.
        if wrap.is_some() && whole > f64::from(bake_text::host_room(max_w, scale)) { widest } else { whole }
    };
    let count = if max_lines > 0 { lines.len().min(usize::from(max_lines)) } else { lines.len() };
    let width = crate::host::fit_content(bake_text::ceil_px(own, scale) as f32, max_w);
    (width, (count.max(1) as f64 * line_h) as f32)
}

/// The font `measure` lays `family` out in at `font_size` / `weight`: (ascent, descent,
/// `line-height: normal`), ascent and descent rounded to device px as Blink rounds them, for the
/// core's `font_metrics` callback. None when no backend is installed.
pub fn font_metrics(family: Option<&str>, font_size: f32, weight: u16) -> Option<(f32, f32, f32)> {
    use bake_text::{BlockStyle, TextStyle, TextSystem};
    let backend = TextSystem::installed()?;
    let scale = TextSystem::device_scale();
    let style = TextStyle {
        font_family: std::sync::Arc::new(vec![family.unwrap_or("system-ui").to_owned()]),
        font_size: f64::from(font_size),
        font_weight: i64::from(weight),
        scale,
        ..TextStyle::default()
    };
    let block = BlockStyle { text: style.clone(), ..BlockStyle::default() };
    let m = backend.device_font_metrics(&style);
    Some((
        bake_text::round_device(m.ascent, scale) as f32,
        bake_text::round_device(m.descent, scale) as f32,
        bake_text::line_height(&block, &m) as f32,
    ))
}
