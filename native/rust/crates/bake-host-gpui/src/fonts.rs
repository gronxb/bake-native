//! CSS `@font-face` registry, matching, CoreText shaping, and glyph-line rasterization for GPUI.
//!
//! Uses `bake_text::FontFaceSet` for CSS Fonts 4 §5.2 matching (`font-weight`, `font-style`,
//! `font-stretch`, `unicode-range`, family fallthrough, and variable `wght` axis clamping) so
//! desktop GPUI picks the exact same face and variation axis as Chromium.

use bake_css::CssFontSmoothing;
use bake_text::{ChainEntry, FaceSource, FontFace, FontFaceSet};
use bake_text::faces::used_weight;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// One contiguous run of text assigned to a single resolved `@font-face` rule.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FaceRun<'a> {
    pub text: &'a str,
    pub face: &'a FontFace,
}

/// Device-pixel rasterized line from CoreText `@font-face` shaping, ready to cache as a GPUI image.
#[derive(Clone)]
pub(crate) struct RasterizedLine {
    pub image: image::RgbaImage,
    /// Bounding box offset relative to the line's baseline origin `(0, 0)`, in CSS px.
    pub offset_x: f32,
    pub offset_y: f32,
    pub width: f32,
    pub height: f32,
    pub advance: f32,
    pub ascent: f32,
    pub descent: f32,
}

/// Key uniquely identifying a rasterized `@font-face` / `bake-text` line in `SvgImageCache`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct FontLineKey {
    pub text: String,
    pub has_ell: bool,
    pub families: Vec<String>,
    pub font_size_bits: u32,
    pub weight: u16,
    pub italic: bool,
    pub font_synthesis_weight: bool,
    pub font_synthesis_style: bool,
    pub argb: u32,
    pub mask_argb: u32,
    pub smoothing: u8,
    pub scale_bits: u32,
    pub quarter_x: u8,
    pub letter_spacing_bits: u32,
    pub rtl: bool,
}

/// Loaded app `@font-face` registry and platform native font handle cache.
#[derive(Default)]
pub(crate) struct AppFontRegistry {
    set: FontFaceSet,
    #[cfg(target_os = "macos")]
    mac: mac_ct::CtFaceCache,
}

impl AppFontRegistry {
    /// Load `@font-face` rules from `<bundle_dir>/manifest.json` (`fonts[].css`).
    pub fn from_bundle_dir(bundle_dir: &Path) -> Self {
        let manifest_path = bundle_dir.join("manifest.json");
        let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
            return Self::default();
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
            return Self::default();
        };
        let bodies: Vec<String> = val
            .get("fonts")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("css").and_then(|c| c.as_str()).map(ToOwned::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        if bodies.is_empty() {
            return Self::default();
        }
        Self {
            set: FontFaceSet::from_manifest_css(&bodies, bundle_dir),
            #[cfg(target_os = "macos")]
            mac: mac_ct::CtFaceCache::default(),
        }
    }

    pub fn font_face_set(&self) -> &FontFaceSet {
        &self.set
    }

    #[cfg(test)]
    pub fn from_manifest_css(bodies: &[String], dir: &Path) -> Self {
        Self {
            set: FontFaceSet::from_manifest_css(bodies, dir),
            #[cfg(target_os = "macos")]
            mac: mac_ct::CtFaceCache::default(),
        }
    }

    /// True when `families` resolves to a declared `@font-face` that differs from `default_font`
    /// (either as the primary family, or as a fallback `@font-face` needed for non-ASCII / RTL text
    /// such as `["Bake Parity Sans", "Bake Parity Hebrew"]`).
    pub fn should_use_custom_faces(
        &self,
        families: &[String],
        default_font: Option<&str>,
        text: Option<&str>,
        rtl: bool,
    ) -> bool {
        if self.set.is_empty() || families.is_empty() {
            return false;
        }
        let chain = self.set.chain(families, 400.0, false, 100.0);
        let mut saw_default = false;
        for entry in chain {
            match entry {
                ChainEntry::Face(f) => {
                    let is_def = default_font.is_some_and(|def| f.rule.family.eq_ignore_ascii_case(def));
                    if is_def {
                        saw_default = true;
                        continue;
                    }
                    if !saw_default {
                        return true;
                    }
                    // Secondary `@font-face` behind `default_font` (e.g. Hebrew/Arabic fallback):
                    // engage whenever the text has non-ASCII codepoints or RTL bidi layout.
                    if rtl || text.is_some_and(|t| !t.is_ascii()) {
                        return true;
                    }
                }
                ChainEntry::Platform(name) => {
                    if default_font.is_some_and(|def| name.eq_ignore_ascii_case(def)) {
                        saw_default = true;
                    }
                }
            }
        }
        false
    }

    /// Pure CSS Fonts 4 `unicode-range` run segmentation (used by unit tests and as the fallback
    /// matcher when platform glyph probing is unavailable).
    pub fn segment_runs_pure<'a>(
        &'a self,
        text: &'a str,
        families: &[String],
        weight: u16,
        italic: bool,
    ) -> Vec<FaceRun<'a>> {
        let chain = self.set.chain(families, f32::from(weight), italic, 100.0);
        let faces: Vec<&FontFace> = chain
            .into_iter()
            .filter_map(|e| match e {
                ChainEntry::Face(f) => Some(f),
                ChainEntry::Platform(_) => None,
            })
            .collect();
        if faces.is_empty() || text.is_empty() {
            return Vec::new();
        }
        let fallback_face = faces[0];
        let mut runs: Vec<FaceRun<'a>> = Vec::new();
        let mut cur_start = 0usize;
        let mut cur_face: Option<&FontFace> = None;
        for (idx, ch) in text.char_indices() {
            let cp = ch as u32;
            let chosen = faces
                .iter()
                .copied()
                .find(|f| f.covers(cp))
                .unwrap_or(fallback_face);
            match cur_face {
                None => {
                    cur_start = idx;
                    cur_face = Some(chosen);
                }
                Some(prev) if std::ptr::eq(prev, chosen) => {}
                Some(prev) => {
                    runs.push(FaceRun {
                        text: &text[cur_start..idx],
                        face: prev,
                    });
                    cur_start = idx;
                    cur_face = Some(chosen);
                }
            }
        }
        if let Some(prev) = cur_face {
            runs.push(FaceRun {
                text: &text[cur_start..],
                face: prev,
            });
        }
        runs
    }

    /// First available font's Blink-rounded `(ascent, descent, normal_line_height)` in CSS px.
    #[cfg(target_os = "macos")]
    pub fn line_metrics(
        &mut self,
        families: &[String],
        _default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<(f32, f32, f32)> {
        let chain = self.set.chain(families, f32::from(weight), italic, 100.0);
        // Pick the first declared `@font-face` covering U+0020 (CSS "first available font"),
        // skipping undeclared `Platform` fallthrough names like `"Not Declared"`.
        let face = chain
            .iter()
            .filter_map(|e| match e {
                ChainEntry::Face(f) => Some(*f),
                ChainEntry::Platform(_) => None,
            })
            .find(|f| f.covers(0x20))
            .or_else(|| {
                chain.iter().find_map(|e| match e {
                    ChainEntry::Face(f) => Some(*f),
                    ChainEntry::Platform(_) => None,
                })
            })?
            .clone();
        let scale = bake_text::TextSystem::device_scale();
        self.mac.face_line_metrics(&face, font_size, weight, scale)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn line_metrics(
        &mut self,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<(f32, f32, f32)> {
        let backend = bake_text::TextSystem::installed()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(line_metrics_with_backend(
            &*backend,
            families,
            default_font,
            font_size,
            weight,
            italic,
            scale,
        ))
    }

    /// Exact CoreText single-line advance width for `line` shaped with `@font-face` runs
    /// (checking both CSS `unicode-range` and each font's actual glyph `cmap` coverage).
    #[cfg(target_os = "macos")]
    fn segment_runs_covered(
        &mut self,
        text: &str,
        families: &[String],
        weight: u16,
        italic: bool,
    ) -> Vec<(String, FontFace)> {
        let faces: Vec<FontFace> = self
            .set
            .chain(families, f32::from(weight), italic, 100.0)
            .into_iter()
            .filter_map(|e| match e {
                ChainEntry::Face(f) => Some(f.clone()),
                ChainEntry::Platform(_) => None,
            })
            .collect();
        if faces.is_empty() || text.is_empty() {
            return Vec::new();
        }
        let mut runs: Vec<(String, FontFace)> = Vec::new();
        let mut cur_start = 0usize;
        let mut cur_idx: Option<usize> = None;
        for (idx, ch) in text.char_indices() {
            let cp = ch as u32;
            let chosen = faces
                .iter()
                .enumerate()
                .find(|(_, f)| f.covers(cp) && self.mac.face_has_glyph(f, ch, weight))
                .or_else(|| faces.iter().enumerate().find(|(_, f)| f.covers(cp)))
                .map(|(i, _)| i)
                .unwrap_or(0);
            match cur_idx {
                None => {
                    cur_start = idx;
                    cur_idx = Some(chosen);
                }
                Some(prev) if prev == chosen => {}
                Some(prev) => {
                    runs.push((text[cur_start..idx].to_owned(), faces[prev].clone()));
                    cur_start = idx;
                    cur_idx = Some(chosen);
                }
            }
        }
        if let Some(prev) = cur_idx {
            runs.push((text[cur_start..].to_owned(), faces[prev].clone()));
        }
        runs
    }

    #[cfg(target_os = "macos")]
    pub fn measure_line_width(
        &mut self,
        line: &str,
        families: &[String],
        _default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<f32> {
        if line.is_empty() {
            return Some(0.0);
        }
        let runs = self.segment_runs_covered(line, families, weight, italic);
        if runs.is_empty() {
            return None;
        }
        self.mac.measure_runs_width(&runs, font_size, weight)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn measure_line_width(
        &mut self,
        line: &str,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<f32> {
        let backend = bake_text::TextSystem::installed()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(measure_line_width_with_backend(
            &*backend,
            line,
            families,
            default_font,
            font_size,
            weight,
            italic,
            scale,
        ))
    }

    /// Blink-matched width of an inserted truncation ellipsis (`U+2026` or `"..."`), shaped in
    /// Common (`DFLT`) script without letter-spacing and ceiled to 1/64 px (`bake_text::ellipsis`).
    #[cfg(target_os = "macos")]
    pub fn ellipsis_width(
        &mut self,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<f32> {
        self.measure_line_width("…", families, default_font, font_size, weight, italic)
    }

    #[cfg(not(target_os = "macos"))]
    pub fn ellipsis_width(
        &mut self,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<f32> {
        let backend = bake_text::TextSystem::installed()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(
            ellipsis_spec_with_backend(
                &*backend,
                families,
                default_font,
                font_size,
                weight,
                italic,
                scale,
            )
            .1,
        )
    }

    /// Measure `text` wrapped to `max_w` and `max_lines` using `@font-face` faces.
    #[cfg(target_os = "macos")]
    #[allow(clippy::too_many_arguments)]
    pub fn measure_wrapped(
        &mut self,
        text: &str,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        max_lines: u8,
        max_w: f32,
        word_break: u8,
    ) -> Option<(f32, f32)> {
        let (_, _, line_h) = self.line_metrics(families, default_font, font_size, weight, italic)?;
        if text.is_empty() {
            return Some((0.0, line_h));
        }
        let mut max_line_w = 0.0f32;
        let mut line_count = 0usize;
        let clamp_w = if max_w.is_finite() && max_w > 0.0 {
            max_w
        } else {
            f32::INFINITY
        };
        let mut lines: Vec<String> = Vec::new();
        for para in text.split('\n') {
            if para.is_empty() {
                lines.push(String::new());
                continue;
            }
            if !clamp_w.is_finite()
                || self
                    .measure_line_width(para, families, default_font, font_size, weight, italic)
                    .unwrap_or(0.0)
                    <= clamp_w
            {
                lines.push(para.to_owned());
                continue;
            }
            let mut measure = |s: &str| -> f32 {
                self.measure_line_width(s, families, default_font, font_size, weight, italic)
                    .unwrap_or(0.0)
            };
            crate::host::wrap_paragraph_pub(para, clamp_w, false, word_break, &mut measure, &mut lines);
        }
        if max_lines > 0 && lines.len() > max_lines as usize {
            lines.truncate(max_lines as usize);
        }
        for l in &lines {
            let w = self
                .measure_line_width(l, families, default_font, font_size, weight, italic)
                .unwrap_or(0.0);
            if w > max_line_w {
                max_line_w = w;
            }
            line_count += 1;
        }
        let out_w = if clamp_w.is_finite() {
            max_line_w.min(clamp_w)
        } else {
            max_line_w
        };
        Some((out_w, (line_count.max(1) as f32) * line_h))
    }

    #[cfg(not(target_os = "macos"))]
    #[allow(clippy::too_many_arguments)]
    pub fn measure_wrapped(
        &mut self,
        text: &str,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        max_lines: u8,
        max_w: f32,
        word_break: u8,
    ) -> Option<(f32, f32)> {
        let backend = bake_text::TextSystem::installed()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(measure_wrapped_with_backend(
            &*backend,
            text,
            families,
            default_font,
            font_size,
            weight,
            italic,
            max_lines,
            max_w,
            word_break,
            scale,
        ))
    }

    /// Rasterize a single line of text with `@font-face` / `bake-text` runs into a straight-BGRA8 `RgbaImage`.
    #[cfg(target_os = "macos")]
    #[allow(clippy::too_many_arguments)]
    pub fn raster_line(
        &mut self,
        line: &str,
        has_ell: bool,
        families: &[String],
        _default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        _font_synthesis_weight: bool,
        _font_synthesis_style: bool,
        argb: u32,
        _mask_argb: u32,
        smoothing: CssFontSmoothing,
        scale: f32,
        quarter_x: u8,
        letter_spacing: f32,
        rtl: bool,
    ) -> Option<RasterizedLine> {
        let full: std::borrow::Cow<'_, str> = if has_ell {
            std::borrow::Cow::Owned(format!("{line}…"))
        } else {
            std::borrow::Cow::Borrowed(line)
        };
        let runs = self.segment_runs_covered(full.as_ref(), families, weight, italic);
        if runs.is_empty() {
            return None;
        }
        self.mac.raster_runs(
            &runs,
            font_size,
            weight,
            argb,
            smoothing,
            scale,
            quarter_x,
            letter_spacing,
            rtl,
        )
    }

    #[cfg(not(target_os = "macos"))]
    #[allow(clippy::too_many_arguments)]
    pub fn raster_line(
        &mut self,
        line: &str,
        has_ell: bool,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        font_synthesis_weight: bool,
        font_synthesis_style: bool,
        argb: u32,
        mask_argb: u32,
        _smoothing: CssFontSmoothing,
        scale: f32,
        quarter_x: u8,
        letter_spacing: f32,
        rtl: bool,
    ) -> Option<RasterizedLine> {
        let backend = bake_text::TextSystem::installed()?;
        raster_line_with_backend(
            &*backend,
            line,
            has_ell,
            families,
            default_font,
            font_size,
            weight,
            italic,
            font_synthesis_weight,
            font_synthesis_style,
            argb,
            mask_argb,
            scale,
            quarter_x,
            letter_spacing,
            rtl,
        )
    }
}

/// Build an ordered CSS `font-family` stack with `default_font` appended as fallback.
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn resolve_bake_text_families(
    families: &[String],
    default_font: Option<&str>,
) -> std::sync::Arc<Vec<String>> {
    let mut out = Vec::with_capacity(families.len() + 1);
    for f in families {
        if !f.is_empty() {
            out.push(f.clone());
        }
    }
    if let Some(def) = default_font.filter(|d| !d.is_empty()) {
        if !out.iter().any(|f| f.eq_ignore_ascii_case(def)) {
            out.push(def.to_owned());
        }
    }
    if out.is_empty() {
        out.push("system-ui".to_owned());
    }
    std::sync::Arc::new(out)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
fn bake_text_style(
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    font_synthesis_weight: bool,
    font_synthesis_style: bool,
    letter_spacing: f32,
    color: bake_css::Rgba,
    scale: f64,
) -> bake_text::TextStyle {
    bake_text::TextStyle {
        font_family: resolve_bake_text_families(families, default_font),
        font_size: f64::from(font_size),
        font_weight: i64::from(weight),
        italic,
        font_synthesis_weight,
        font_synthesis_style,
        letter_spacing: f64::from(letter_spacing),
        color,
        scale: scale.max(1.0),
        ..bake_text::TextStyle::default()
    }
}

/// Blink-rounded `(ascent, descent, normal_line_height)` from any [`bake_text::TextBackend`].
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn line_metrics_with_backend(
    backend: &dyn bake_text::TextBackend,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    scale: f64,
) -> (f32, f32, f32) {
    let s = scale.max(1.0);
    let style = bake_text_style(
        families,
        default_font,
        font_size,
        weight,
        italic,
        true,
        true,
        0.0,
        bake_css::Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        s,
    );
    let fm = backend.device_font_metrics(&style);
    let asc = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc = bake_text::round_device(fm.descent.abs(), s) as f32;
    (asc, desc, (asc + desc).max(1.0))
}

/// Exact single-line advance width from any [`bake_text::TextBackend`] (without extra tracking;
/// callers apply `letter_spacing` consistently with macOS CoreText).
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn measure_line_width_with_backend(
    backend: &dyn bake_text::TextBackend,
    line: &str,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    scale: f64,
) -> f32 {
    if line.is_empty() {
        return 0.0;
    }
    let style = bake_text_style(
        families,
        default_font,
        font_size,
        weight,
        italic,
        true,
        true,
        0.0,
        bake_css::Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        scale,
    );
    bake_text::single_line_width(backend, line, &style) as f32
}

/// Blink-matched inserted ellipsis string (`"…"` or `"..."`) and ceiled width from any
/// [`bake_text::TextBackend`] (`style.ellipsis = true`: Common `DFLT` script, no letter-spacing).
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn ellipsis_spec_with_backend(
    backend: &dyn bake_text::TextBackend,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    scale: f64,
) -> (&'static str, f32) {
    let style = bake_text_style(
        families,
        default_font,
        font_size,
        weight,
        italic,
        true,
        true,
        0.0,
        bake_css::Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 },
        scale,
    );
    let (s, w) = bake_text::ellipsis(backend, &style);
    (s, w as f32)
}

/// Measure `text` wrapped to `max_w` and `max_lines` using [`bake_text::TextBackend`] advances
/// and `wrap_paragraph_pub` (exact match with `element.rs` paint-time line breaking, including
/// `word-break: break-all` / `keep-all` and unbreakable token splitting).
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn measure_wrapped_with_backend(
    backend: &dyn bake_text::TextBackend,
    text: &str,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    max_lines: u8,
    max_w: f32,
    word_break: u8,
    scale: f64,
) -> (f32, f32) {
    let (_, _, line_h) = line_metrics_with_backend(backend, families, default_font, font_size, weight, italic, scale);
    if text.is_empty() {
        return (0.0, line_h);
    }
    let clamp_w = if max_w.is_finite() && max_w > 0.0 {
        max_w
    } else {
        f32::INFINITY
    };
    let mut lines: Vec<String> = Vec::new();
    for para in text.split('\n') {
        if para.is_empty() {
            lines.push(String::new());
            continue;
        }
        // Keep unwrapped paragraphs verbatim (preserving trailing spaces on inline runs like
        // `::before { content: "2. "; }` or `Outer bold <Text>accent</Text>`), matching
        // `text_measure::measure` and `wrap_text_lines_styled`.
        if !clamp_w.is_finite()
            || measure_line_width_with_backend(backend, para, families, default_font, font_size, weight, italic, scale)
                <= clamp_w
        {
            lines.push(para.to_owned());
            continue;
        }
        let mut measure = |s: &str| -> f32 {
            measure_line_width_with_backend(backend, s, families, default_font, font_size, weight, italic, scale)
        };
        crate::host::wrap_paragraph_pub(para, clamp_w, false, word_break, &mut measure, &mut lines);
    }
    if max_lines > 0 && lines.len() > max_lines as usize {
        lines.truncate(max_lines as usize);
    }
    let mut max_line_w = 0.0f32;
    for l in &lines {
        let w = measure_line_width_with_backend(backend, l, families, default_font, font_size, weight, italic, scale);
        if w > max_line_w {
            max_line_w = w;
        }
    }
    // Ceil single-line advances to Blink's 1/64 px LayoutUnit (matching `text_measure::measure`),
    // preventing fractional under-allocation that would trigger spurious wrapping at paint time.
    let ceiled_w = bake_text::ceil_px(f64::from(max_line_w)) as f32;
    let out_w = if clamp_w.is_finite() {
        if lines.len() > 1 { clamp_w } else { ceiled_w.min(clamp_w) }
    } else {
        ceiled_w
    };
    (out_w, (lines.len().max(1) as f32) * line_h)
}

/// Rasterize one line of text through [`bake_text::TextBackend::glyph_mask`] into a straight-BGRA8
/// [`RasterizedLine`] ready for GPUI `window.paint_image`.
///
/// On Windows, `bake-text-windows` produces `DWRITE_RENDERING_MODE1_NATURAL_SYMMETRIC` ClearType
/// coverage already passed through Skia's `SkTMaskGamma<3, 3, 3>` LUT, matching Chromium's ink
/// density, advances, `@font-face` WOFF2/variable weight, and `font-synthesis` across all colours.
///
/// - `has_ell`: appends Blink's inserted ellipsis as a separate `ShapeRun` with `ellipsis: true`
///   so it shapes in Common (`DFLT`) script without letter-spacing (avoiding Latin `locl` swaps).
/// - `mask_argb`: un-preblended text/shadow colour passed to `glyph_mask` so Skia's mask-gamma
///   bucket matches Chromium's offscreen layer colour (e.g., `opacity < 1` groups and `text-shadow`),
///   while `argb` supplies the output straight-BGRA8 pixel colour.
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn raster_line_with_backend(
    backend: &dyn bake_text::TextBackend,
    line: &str,
    has_ell: bool,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    font_synthesis_weight: bool,
    font_synthesis_style: bool,
    argb: u32,
    mask_argb: u32,
    scale: f32,
    quarter_x: u8,
    letter_spacing: f32,
    rtl: bool,
) -> Option<RasterizedLine> {
    if line.is_empty() && !has_ell {
        return None;
    }
    let s = f64::from(scale).max(1.0);
    let a_c = ((argb >> 24) & 0xFF) as u8;
    let r_c = ((argb >> 16) & 0xFF) as u8;
    let g_c = ((argb >> 8) & 0xFF) as u8;
    let b_c = (argb & 0xFF) as u8;
    let ma_c = ((mask_argb >> 24) & 0xFF) as u8;
    let mr_c = ((mask_argb >> 16) & 0xFF) as u8;
    let mg_c = ((mask_argb >> 8) & 0xFF) as u8;
    let mb_c = (mask_argb & 0xFF) as u8;
    let mask_color = bake_css::Rgba {
        r: f64::from(mr_c) / 255.0,
        g: f64::from(mg_c) / 255.0,
        b: f64::from(mb_c) / 255.0,
        a: f64::from(ma_c) / 255.0,
    };
    let style = bake_text_style(
        families,
        default_font,
        font_size,
        weight,
        italic,
        font_synthesis_weight,
        font_synthesis_style,
        letter_spacing,
        mask_color,
        s,
    );
    let mut utf16: Vec<u16> = line.encode_utf16().collect();
    let base_len = utf16.len();
    let ell_style = if has_ell {
        let (ell_str, _) = bake_text::ellipsis(backend, &style);
        utf16.extend(ell_str.encode_utf16());
        Some(bake_text::TextStyle {
            ellipsis: true,
            letter_spacing: 0.0,
            ..style.clone()
        })
    } else {
        None
    };
    if utf16.is_empty() {
        return None;
    }
    let fm = backend.device_font_metrics(&style);
    let asc = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc = bake_text::round_device(fm.descent.abs(), s) as f32;
    let mut shape_runs: Vec<bake_text::ShapeRun<'_>> = Vec::with_capacity(2);
    if base_len > 0 {
        shape_runs.push(bake_text::ShapeRun {
            range: 0..base_len,
            style: &style,
        });
    }
    if let Some(ref es) = ell_style {
        if utf16.len() > base_len {
            shape_runs.push(bake_text::ShapeRun {
                range: base_len..utf16.len(),
                style: es,
            });
        }
    }
    let shaped = backend.shape_directed(&utf16, &shape_runs, rtl);
    let advance: f32 = shaped.advances.iter().sum::<f64>() as f32;
    let sub_x = f64::from(quarter_x.min(3)) * 0.25;
    let masks = backend.glyph_mask(
        &shaped.paragraph,
        (sub_x, 0.0),
        s,
        [mask_color.r, mask_color.g, mask_color.b, mask_color.a],
    )?;
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;
    for m in &masks {
        if m.width == 0 || m.height == 0 || m.coverage.len() < (m.width as usize) * (m.height as usize) {
            continue;
        }
        min_x = min_x.min(m.left);
        min_y = min_y.min(m.top);
        max_x = max_x.max(m.left.saturating_add(m.width as i32));
        max_y = max_y.max(m.top.saturating_add(m.height as i32));
    }
    if min_x >= max_x || min_y >= max_y {
        return None;
    }
    let w = (max_x - min_x) as u32;
    let h = (max_y - min_y) as u32;
    if w > 8192 || h > 1024 {
        return None;
    }
    let mut alpha = vec![0u8; (w as usize) * (h as usize)];
    for m in &masks {
        if m.width == 0 || m.height == 0 || m.coverage.len() < (m.width as usize) * (m.height as usize) {
            continue;
        }
        let ox = (m.left - min_x) as u32;
        let oy = (m.top - min_y) as u32;
        for row in 0..m.height {
            let dst_row = ((oy + row) * w + ox) as usize;
            let src_row = (row * m.width) as usize;
            for col in 0..m.width as usize {
                let cov = m.coverage[src_row + col];
                if cov == 0 {
                    continue;
                }
                let d = &mut alpha[dst_row + col];
                if *d == 0 {
                    *d = cov;
                } else {
                    // Porter-Duff source-over for overlapping run masks.
                    let inv = 255u16 - u16::from(cov);
                    let blended = u16::from(cov) + ((u16::from(*d) * inv + 127) / 255);
                    *d = blended.min(255) as u8;
                }
            }
        }
    }
    let mut pixels = image::RgbaImage::new(w, h);
    for (p, cov) in pixels.pixels_mut().zip(alpha) {
        *p = image::Rgba([
            b_c,
            g_c,
            r_c,
            ((u16::from(a_c) * u16::from(cov) + 127) / 255) as u8,
        ]);
    }
    let sf = s as f32;
    Some(RasterizedLine {
        image: pixels,
        offset_x: (min_x as f32) / sf,
        offset_y: (min_y as f32) / sf,
        width: (w as f32) / sf,
        height: (h as f32) / sf,
        advance,
        ascent: asc,
        descent: desc,
    })
}

#[cfg(target_os = "macos")]
mod mac_ct {
    use super::*;
    use core_graphics::color_space::CGColorSpace;
    use core_graphics::context::CGContext;
    use core_graphics::geometry::{CGPoint, CGRect};
    use std::ffi::c_void;

    type CFTypeRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFDataRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFNumberRef = *const c_void;
    type CFMutableAttributedStringRef = *mut c_void;
    type CFAttributedStringRef = *const c_void;
    type CTFontDescriptorRef = *const c_void;
    type CTFontRef = *const c_void;
    type CTLineRef = *const c_void;
    type CTRunRef = *const c_void;
    type CTParagraphStyleRef = *const c_void;
    type CGContextRef = *mut c_void;
    type CGGlyph = u16;
    type CFIndex = isize;

    #[repr(C)]
    struct CTParagraphStyleSetting {
        spec: u32,
        value_size: usize,
        value: *const c_void,
    }
    const K_CT_PARAGRAPH_STYLE_SPECIFIER_BASE_WRITING_DIRECTION: u32 = 13;
    const K_CT_WRITING_DIRECTION_RIGHT_TO_LEFT: i8 = 1;

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CFRange {
        location: CFIndex,
        length: CFIndex,
    }

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_NUMBER_SINT32_TYPE: CFIndex = 3;
    const K_CF_NUMBER_FLOAT64_TYPE: CFIndex = 6;
    const K_CT_FONT_ORIENTATION_HORIZONTAL: u32 = 1;
    const WGHT_AXIS_TAG: i32 = 0x7767_6874; // 'wght'

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        fn CFRelease(cf: CFTypeRef);
        fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        fn CFDataCreate(alloc: CFAllocatorRef, bytes: *const u8, length: CFIndex) -> CFDataRef;
        fn CFArrayGetCount(arr: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(arr: CFArrayRef, idx: CFIndex) -> CFTypeRef;
        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external: u8,
        ) -> CFStringRef;
        fn CFNumberCreate(alloc: CFAllocatorRef, the_type: CFIndex, value_ptr: *const c_void) -> CFNumberRef;
        fn CFDictionaryCreate(
            alloc: CFAllocatorRef,
            keys: *const CFTypeRef,
            values: *const CFTypeRef,
            num_values: CFIndex,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFDictionaryRef;
        fn CFDictionaryGetValue(dict: CFDictionaryRef, key: CFTypeRef) -> CFTypeRef;
        fn CFAttributedStringCreateMutable(alloc: CFAllocatorRef, max_length: CFIndex) -> CFMutableAttributedStringRef;
        fn CFAttributedStringReplaceString(astr: CFMutableAttributedStringRef, range: CFRange, s: CFStringRef);
        fn CFAttributedStringSetAttribute(
            astr: CFMutableAttributedStringRef,
            range: CFRange,
            attr_name: CFStringRef,
            value: CFTypeRef,
        );
    }

    #[link(name = "CoreText", kind = "framework")]
    unsafe extern "C" {
        static kCTFontAttributeName: CFStringRef;
        static kCTFontVariationAttribute: CFStringRef;
        static kCTKernAttributeName: CFStringRef;
        static kCTParagraphStyleAttributeName: CFStringRef;
        fn CTParagraphStyleCreate(
            settings: *const CTParagraphStyleSetting,
            setting_count: usize,
        ) -> CTParagraphStyleRef;
        fn CTFontGetGlyphsForCharacters(
            font: CTFontRef,
            characters: *const u16,
            glyphs: *mut CGGlyph,
            count: CFIndex,
        ) -> bool;
        fn CTFontManagerCreateFontDescriptorsFromData(data: CFDataRef) -> CFArrayRef;
        fn CTFontDescriptorCreateCopyWithAttributes(
            original: CTFontDescriptorRef,
            attributes: CFDictionaryRef,
        ) -> CTFontDescriptorRef;
        fn CTFontCreateWithFontDescriptor(
            descriptor: CTFontDescriptorRef,
            size: f64,
            matrix: *const c_void,
        ) -> CTFontRef;
        fn CTFontGetAscent(font: CTFontRef) -> f64;
        fn CTFontGetDescent(font: CTFontRef) -> f64;
        fn CTFontGetBoundingRectsForGlyphs(
            font: CTFontRef,
            orientation: u32,
            glyphs: *const CGGlyph,
            bounding_rects: *mut CGRect,
            count: CFIndex,
        ) -> CGRect;
        fn CTFontDrawGlyphs(
            font: CTFontRef,
            glyphs: *const CGGlyph,
            positions: *const CGPoint,
            count: usize,
            context: CGContextRef,
        );
        fn CTLineCreateWithAttributedString(astr: CFAttributedStringRef) -> CTLineRef;
        fn CTLineGetTypographicBounds(
            line: CTLineRef,
            ascent: *mut f64,
            descent: *mut f64,
            leading: *mut f64,
        ) -> f64;
        fn CTLineGetGlyphRuns(line: CTLineRef) -> CFArrayRef;
        fn CTRunGetGlyphCount(run: CTRunRef) -> CFIndex;
        fn CTRunGetGlyphs(run: CTRunRef, range: CFRange, buffer: *mut CGGlyph);
        fn CTRunGetPositions(run: CTRunRef, range: CFRange, buffer: *mut CGPoint);
        fn CTRunGetAttributes(run: CTRunRef) -> CFDictionaryRef;
    }

    #[derive(Default)]
    pub(super) struct CtFaceCache {
        descriptors: HashMap<PathBuf, Option<CTFontDescriptorRef>>,
        fonts: HashMap<(PathBuf, u32, u32), Option<CTFontRef>>,
        glyph_coverage: HashMap<(PathBuf, u32), bool>,
    }

    impl Drop for CtFaceCache {
        fn drop(&mut self) {
            unsafe {
                for f in self.fonts.values().flatten() {
                    if !f.is_null() {
                        CFRelease(*f);
                    }
                }
                for d in self.descriptors.values().flatten() {
                    if !d.is_null() {
                        CFRelease(*d);
                    }
                }
            }
        }
    }

    fn face_file_path(face: &FontFace) -> Option<&PathBuf> {
        face.sources.iter().find_map(|s| match s {
            FaceSource::File { path, .. } if path.exists() => Some(path),
            _ => None,
        })
    }

    impl CtFaceCache {
        fn descriptor_for(&mut self, path: &PathBuf) -> Option<CTFontDescriptorRef> {
            if let Some(cached) = self.descriptors.get(path) {
                return *cached;
            }
            let loaded = std::fs::read(path).ok().and_then(|bytes| unsafe {
                let data = CFDataCreate(std::ptr::null(), bytes.as_ptr(), bytes.len() as CFIndex);
                if data.is_null() {
                    return None;
                }
                let arr = CTFontManagerCreateFontDescriptorsFromData(data);
                CFRelease(data);
                if arr.is_null() {
                    return None;
                }
                let out = if CFArrayGetCount(arr) > 0 {
                    let desc = CFArrayGetValueAtIndex(arr, 0);
                    if desc.is_null() {
                        None
                    } else {
                        Some(CFRetain(desc))
                    }
                } else {
                    None
                };
                CFRelease(arr);
                out
            });
            self.descriptors.insert(path.clone(), loaded);
            loaded
        }

        fn font_for(
            &mut self,
            face: &FontFace,
            point_size: f32,
            requested_weight: u16,
        ) -> Option<CTFontRef> {
            let path = face_file_path(face)?.clone();
            let is_variable = face.rule.weight.0 < face.rule.weight.1;
            let eff_weight = if is_variable {
                used_weight(face, f32::from(requested_weight))
            } else {
                0.0
            };
            let key = (path.clone(), point_size.to_bits(), eff_weight.to_bits());
            if let Some(cached) = self.fonts.get(&key) {
                return *cached;
            }
            let base_desc = self.descriptor_for(&path)?;
            let ct_font = unsafe {
                if is_variable {
                    let axis_tag = WGHT_AXIS_TAG;
                    let axis_val = f64::from(eff_weight);
                    let k_num = CFNumberCreate(
                        std::ptr::null(),
                        K_CF_NUMBER_SINT32_TYPE,
                        (&axis_tag as *const i32).cast(),
                    );
                    let v_num = CFNumberCreate(
                        std::ptr::null(),
                        K_CF_NUMBER_FLOAT64_TYPE,
                        (&axis_val as *const f64).cast(),
                    );
                    let var_keys = [k_num as CFTypeRef];
                    let var_vals = [v_num as CFTypeRef];
                    let var_dict = CFDictionaryCreate(
                        std::ptr::null(),
                        var_keys.as_ptr(),
                        var_vals.as_ptr(),
                        1,
                        &kCFTypeDictionaryKeyCallBacks,
                        &kCFTypeDictionaryValueCallBacks,
                    );
                    CFRelease(k_num);
                    CFRelease(v_num);
                    let attr_keys = [kCTFontVariationAttribute as CFTypeRef];
                    let attr_vals = [var_dict as CFTypeRef];
                    let attrs = CFDictionaryCreate(
                        std::ptr::null(),
                        attr_keys.as_ptr(),
                        attr_vals.as_ptr(),
                        1,
                        &kCFTypeDictionaryKeyCallBacks,
                        &kCFTypeDictionaryValueCallBacks,
                    );
                    CFRelease(var_dict);
                    let varied_desc = CTFontDescriptorCreateCopyWithAttributes(base_desc, attrs);
                    CFRelease(attrs);
                    let f = if varied_desc.is_null() {
                        CTFontCreateWithFontDescriptor(base_desc, f64::from(point_size), std::ptr::null())
                    } else {
                        let f = CTFontCreateWithFontDescriptor(
                            varied_desc,
                            f64::from(point_size),
                            std::ptr::null(),
                        );
                        CFRelease(varied_desc);
                        f
                    };
                    if f.is_null() { None } else { Some(f) }
                } else {
                    let f = CTFontCreateWithFontDescriptor(base_desc, f64::from(point_size), std::ptr::null());
                    if f.is_null() { None } else { Some(f) }
                }
            };
            self.fonts.insert(key, ct_font);
            ct_font
        }

        pub(super) fn face_has_glyph(&mut self, face: &FontFace, ch: char, weight: u16) -> bool {
            let Some(path) = face_file_path(face).cloned() else {
                return false;
            };
            let key = (path, ch as u32);
            if let Some(&cached) = self.glyph_coverage.get(&key) {
                return cached;
            }
            let covered = self.font_for(face, 16.0, weight).is_some_and(|ct_font| unsafe {
                let mut u16_buf = [0u16; 2];
                let slice = ch.encode_utf16(&mut u16_buf);
                let mut glyphs = [0u16; 2];
                CTFontGetGlyphsForCharacters(
                    ct_font,
                    slice.as_ptr(),
                    glyphs.as_mut_ptr(),
                    slice.len() as CFIndex,
                ) && glyphs[0] != 0
            });
            self.glyph_coverage.insert(key, covered);
            covered
        }

        pub(super) fn face_line_metrics(
            &mut self,
            face: &FontFace,
            font_size: f32,
            weight: u16,
            scale: f64,
        ) -> Option<(f32, f32, f32)> {
            let f = self.font_for(face, font_size, weight)?;
            let (asc, desc) = unsafe { (CTFontGetAscent(f).abs(), CTFontGetDescent(f).abs()) };
            let a = bake_text::round_device(asc, scale) as f32;
            let d = bake_text::round_device(desc, scale) as f32;
            Some((a, d, (a + d).max(1.0)))
        }

        fn build_line(
            &mut self,
            runs: &[(String, FontFace)],
            point_size: f32,
            weight: u16,
            letter_spacing_px: f32,
            rtl: bool,
        ) -> Option<CTLineRef> {
            let mut resolved: Vec<(&str, CTFontRef)> = Vec::with_capacity(runs.len());
            for (s, face) in runs {
                let f = self.font_for(face, point_size, weight)?;
                resolved.push((s.as_str(), f));
            }
            unsafe {
                let astr = CFAttributedStringCreateMutable(std::ptr::null(), 0);
                if astr.is_null() {
                    return None;
                }
                let mut utf16_offset: CFIndex = 0;
                for (seg, ct_font) in resolved {
                    let cf_s = CFStringCreateWithBytes(
                        std::ptr::null(),
                        seg.as_ptr(),
                        seg.len() as CFIndex,
                        K_CF_STRING_ENCODING_UTF8,
                        0,
                    );
                    if cf_s.is_null() {
                        continue;
                    }
                    let u16_len = seg.encode_utf16().count() as CFIndex;
                    CFAttributedStringReplaceString(
                        astr,
                        CFRange { location: utf16_offset, length: 0 },
                        cf_s,
                    );
                    CFRelease(cf_s);
                    let rng = CFRange { location: utf16_offset, length: u16_len };
                    CFAttributedStringSetAttribute(astr, rng, kCTFontAttributeName, ct_font);
                    if letter_spacing_px.abs() > 0.01 {
                        let kern = f64::from(letter_spacing_px);
                        let kn = CFNumberCreate(
                            std::ptr::null(),
                            K_CF_NUMBER_FLOAT64_TYPE,
                            (&kern as *const f64).cast(),
                        );
                        CFAttributedStringSetAttribute(astr, rng, kCTKernAttributeName, kn);
                        CFRelease(kn);
                    }
                    utf16_offset += u16_len;
                }
                if rtl && utf16_offset > 0 {
                    let dir = K_CT_WRITING_DIRECTION_RIGHT_TO_LEFT;
                    let setting = CTParagraphStyleSetting {
                        spec: K_CT_PARAGRAPH_STYLE_SPECIFIER_BASE_WRITING_DIRECTION,
                        value_size: std::mem::size_of::<i8>(),
                        value: (&dir as *const i8).cast(),
                    };
                    let ps = CTParagraphStyleCreate(&setting, 1);
                    if !ps.is_null() {
                        CFAttributedStringSetAttribute(
                            astr,
                            CFRange { location: 0, length: utf16_offset },
                            kCTParagraphStyleAttributeName,
                            ps,
                        );
                        CFRelease(ps);
                    }
                }
                let line = CTLineCreateWithAttributedString(astr);
                CFRelease(astr);
                if line.is_null() { None } else { Some(line) }
            }
        }

        pub(super) fn measure_runs_width(
            &mut self,
            runs: &[(String, FontFace)],
            font_size: f32,
            weight: u16,
        ) -> Option<f32> {
            let line = self.build_line(runs, font_size, weight, 0.0, false)?;
            unsafe {
                let (mut a, mut d, mut l) = (0.0f64, 0.0f64, 0.0f64);
                let w = CTLineGetTypographicBounds(line, &mut a, &mut d, &mut l);
                CFRelease(line);
                Some(w.max(0.0) as f32)
            }
        }

        #[allow(clippy::too_many_arguments)]
        pub(super) fn raster_runs(
            &mut self,
            runs: &[(String, FontFace)],
            font_size: f32,
            weight: u16,
            argb: u32,
            smoothing: CssFontSmoothing,
            scale: f32,
            quarter_x: u8,
            letter_spacing: f32,
            rtl: bool,
        ) -> Option<RasterizedLine> {
            let s = scale.max(1.0);
            let line = self.build_line(runs, font_size * s, weight, letter_spacing * s, rtl)?;
            let shift_x = f64::from(quarter_x) * 0.25;
            unsafe {
                let (mut asc_px, mut desc_px, mut lead_px) = (0.0f64, 0.0f64, 0.0f64);
                let adv_px = CTLineGetTypographicBounds(line, &mut asc_px, &mut desc_px, &mut lead_px);
                let glyph_runs = CTLineGetGlyphRuns(line);
                let run_count = if glyph_runs.is_null() {
                    0
                } else {
                    CFArrayGetCount(glyph_runs)
                };

                struct DrawnRun {
                    font: CTFontRef,
                    glyphs: Vec<CGGlyph>,
                    positions: Vec<CGPoint>,
                }
                let mut drawn: Vec<DrawnRun> = Vec::with_capacity(run_count as usize);
                let mut min_x = f64::INFINITY;
                let mut min_y = f64::INFINITY;
                let mut max_x = f64::NEG_INFINITY;
                let mut max_y = f64::NEG_INFINITY;

                for ri in 0..run_count {
                    let run = CFArrayGetValueAtIndex(glyph_runs, ri);
                    if run.is_null() {
                        continue;
                    }
                    let count = CTRunGetGlyphCount(run);
                    if count <= 0 {
                        continue;
                    }
                    let attrs = CTRunGetAttributes(run);
                    let font = if attrs.is_null() {
                        std::ptr::null()
                    } else {
                        CFDictionaryGetValue(attrs, kCTFontAttributeName as CFTypeRef)
                    };
                    if font.is_null() {
                        continue;
                    }
                    let mut glyphs = vec![0u16; count as usize];
                    let mut positions = vec![CGPoint::new(0.0, 0.0); count as usize];
                    let full = CFRange { location: 0, length: count };
                    CTRunGetGlyphs(run, full, glyphs.as_mut_ptr());
                    CTRunGetPositions(run, full, positions.as_mut_ptr());
                    let mut rects = vec![
                        CGRect::new(
                            &CGPoint::new(0.0, 0.0),
                            &core_graphics::geometry::CGSize::new(0.0, 0.0),
                        );
                        count as usize
                    ];
                    let _ = CTFontGetBoundingRectsForGlyphs(
                        font,
                        K_CT_FONT_ORIENTATION_HORIZONTAL,
                        glyphs.as_ptr(),
                        rects.as_mut_ptr(),
                        count,
                    );
                    for (pos, rect) in positions.iter().zip(rects.iter()) {
                        if rect.size.width <= 0.0 || rect.size.height <= 0.0 {
                            continue;
                        }
                        let gx0 = pos.x + shift_x + rect.origin.x;
                        let gy0 = pos.y + rect.origin.y;
                        let gx1 = gx0 + rect.size.width;
                        let gy1 = gy0 + rect.size.height;
                        if gx0 < min_x { min_x = gx0; }
                        if gy0 < min_y { min_y = gy0; }
                        if gx1 > max_x { max_x = gx1; }
                        if gy1 > max_y { max_y = gy1; }
                    }
                    drawn.push(DrawnRun { font, glyphs, positions });
                }

                if !(min_x.is_finite() && min_y.is_finite() && max_x > min_x && max_y > min_y) {
                    CFRelease(line);
                    return None;
                }
                let left = (min_x.floor() - 1.0).floor();
                let bottom = (min_y.floor() - 1.0).floor();
                let right = (max_x.ceil() + 1.0).ceil();
                let top = (max_y.ceil() + 1.0).ceil();
                let w = (right - left).max(1.0) as usize;
                let h = (top - bottom).max(1.0) as usize;
                if w > 8192 || h > 1024 {
                    CFRelease(line);
                    return None;
                }
                let mut alpha = vec![0u8; w * h];
                const ALPHA_ONLY: u32 = 7;
                let ctx = CGContext::create_bitmap_context(
                    Some(alpha.as_mut_ptr().cast()),
                    w,
                    h,
                    8,
                    w,
                    &CGColorSpace::create_device_gray(),
                    ALPHA_ONLY,
                );
                let smooth = matches!(
                    smoothing,
                    CssFontSmoothing::Auto | CssFontSmoothing::SubpixelAntialiased
                );
                ctx.set_allows_font_smoothing(smooth);
                ctx.set_should_smooth_fonts(smooth);
                ctx.set_should_antialias(smoothing != CssFontSmoothing::None);
                ctx.set_allows_font_subpixel_positioning(true);
                ctx.set_should_subpixel_position_fonts(true);
                ctx.set_allows_font_subpixel_quantization(false);
                ctx.set_should_subpixel_quantize_fonts(false);

                let raw_ctx: CGContextRef = std::mem::transmute::<&CGContext, *const CGContextRef>(&ctx)
                    .read();
                for r in &drawn {
                    let shifted: Vec<CGPoint> = r
                        .positions
                        .iter()
                        .map(|p| CGPoint::new(p.x + shift_x - left, p.y - bottom))
                        .collect();
                    CTFontDrawGlyphs(
                        r.font,
                        r.glyphs.as_ptr(),
                        shifted.as_ptr(),
                        r.glyphs.len(),
                        raw_ctx,
                    );
                }
                CFRelease(line);

                let a = ((argb >> 24) & 0xFF) as u8;
                let r_c = ((argb >> 16) & 0xFF) as u8;
                let g_c = ((argb >> 8) & 0xFF) as u8;
                let b_c = (argb & 0xFF) as u8;
                let lightness =
                    (0.2126 * r_c as f32 + 0.7152 * g_c as f32 + 0.0722 * b_c as f32) / 255.0;
                let mut pixels = image::RgbaImage::new(w as u32, h as u32);
                for (p, cov) in pixels.pixels_mut().zip(alpha) {
                    let cov = if smooth {
                        let t = cov as f32 / 255.0;
                        ((t + lightness * lightness * t * (1.0 - t)) * 255.0).round() as u8
                    } else {
                        cov
                    };
                    *p = image::Rgba([
                        b_c,
                        g_c,
                        r_c,
                        ((u16::from(a) * u16::from(cov) + 127) / 255) as u8,
                    ]);
                }
                Some(RasterizedLine {
                    image: pixels,
                    offset_x: (left as f32) / s,
                    offset_y: (-top as f32) / s,
                    width: (w as f32) / s,
                    height: (h as f32) / s,
                    advance: (adv_px as f32) / s,
                    ascent: (asc_px.abs() as f32) / s,
                    descent: (desc_px.abs() as f32) / s,
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_registry() -> AppFontRegistry {
        let bodies = vec![
            r#"font-family: "Bake Parity Sans"; src: url("fonts/BakeParitySans.ttf"); font-weight: 1 1000;"#.to_owned(),
            r#"font-family: "Bake Parity Hebrew"; src: url("fonts/BakeParityHebrew.ttf"); font-weight: 1 1000;"#.to_owned(),
            r#"font-family: "Bake Face"; src: url("fonts/Regular.ttf"); font-weight: 400;"#.to_owned(),
            r#"font-family: "Bake Face"; src: url("fonts/Bold.ttf"); font-weight: 700;"#.to_owned(),
            r#"font-family: "Bake Face Var"; src: url("fonts/Var.woff2"); font-weight: 100 900;"#.to_owned(),
            r#"font-family: "Bake Face Mixed"; src: url("fonts/Regular.ttf"); unicode-range: U+0-7F;"#.to_owned(),
            r#"font-family: "Bake Face Mixed"; src: url("fonts/Bold.ttf"); unicode-range: U+30-39;"#.to_owned(),
        ];
        AppFontRegistry::from_manifest_css(&bodies, Path::new("/tmp"))
    }

    #[test]
    fn custom_face_detection_skips_default_parity_font_and_handles_fallthrough() {
        let reg = sample_registry();
        assert!(!reg.should_use_custom_faces(&["Bake Parity Sans".into()], Some("Bake Parity Sans"), Some("hello"), false));
        assert!(reg.should_use_custom_faces(&["Bake Face".into()], Some("Bake Parity Sans"), Some("hello"), false));
        assert!(reg.should_use_custom_faces(
            &["Not Declared".into(), "Bake Face".into()],
            Some("Bake Parity Sans"),
            Some("hello"),
            false
        ));
        assert!(!reg.should_use_custom_faces(
            &["Bake Parity Sans".into(), "Bake Parity Hebrew".into()],
            Some("Bake Parity Sans"),
            Some("hello"),
            false
        ));
        assert!(reg.should_use_custom_faces(
            &["Bake Parity Sans".into(), "Bake Parity Hebrew".into()],
            Some("Bake Parity Sans"),
            Some("שלום"),
            true
        ));
        assert!(reg.should_use_custom_faces(
            &["Bake Parity Sans".into(), "Bake Parity Hebrew".into()],
            Some("Bake Parity Sans"),
            Some("4 + 5"),
            true
        ));
    }

    #[test]
    fn unicode_range_segments_digits_to_later_declared_bold_face() {
        let reg = sample_registry();
        let runs = reg.segment_runs_pure("order 123 of 45", &["Bake Face Mixed".into()], 400, false);
        assert_eq!(runs.len(), 4);
        assert_eq!(runs[0].text, "order ");
        assert_eq!(runs[1].text, "123");
        assert_eq!(runs[2].text, " of ");
        assert_eq!(runs[3].text, "45");
        assert!(matches!(&runs[0].face.sources[0], FaceSource::File { path, .. } if path.ends_with("Regular.ttf")));
        assert!(matches!(&runs[1].face.sources[0], FaceSource::File { path, .. } if path.ends_with("Bold.ttf")));
    }

    #[test]
    fn weight_matching_picks_400_for_500_and_700_for_600() {
        let reg = sample_registry();
        let r500 = reg.segment_runs_pure("A", &["Bake Face".into()], 500, false);
        let r600 = reg.segment_runs_pure("A", &["Bake Face".into()], 600, false);
        assert!(matches!(&r500[0].face.sources[0], FaceSource::File { path, .. } if path.ends_with("Regular.ttf")));
        assert!(matches!(&r600[0].face.sources[0], FaceSource::File { path, .. } if path.ends_with("Bold.ttf")));
    }

    #[test]
    fn bake_text_helpers_measure_wrap_and_rasterize_straight_bgra_with_synthesis_flags() {
        use std::sync::Mutex;

        struct RecordingBackend {
            seen_synth: Mutex<Vec<(bool, bool)>>,
            seen_runs: Mutex<Vec<Vec<(usize, usize, bool)>>>,
            seen_origins: Mutex<Vec<(f64, f64)>>,
            seen_mask_colors: Mutex<Vec<[f64; 4]>>,
        }

        impl bake_text::TextBackend for RecordingBackend {
            fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
                bake_text::FontMetrics {
                    ascent: style.font_size * 0.8,
                    descent: style.font_size * 0.2,
                    leading: 0.0,
                    normal_line_height: style.font_size,
                    space_advance: 6.0,
                }
            }

            fn shape(&self, text: &[u16], runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
                if let Some(r) = runs.first() {
                    self.seen_synth
                        .lock()
                        .unwrap()
                        .push((r.style.font_synthesis_weight, r.style.font_synthesis_style));
                }
                self.seen_runs.lock().unwrap().push(
                    runs.iter()
                        .map(|r| (r.range.start, r.range.end, r.style.ellipsis))
                        .collect(),
                );
                bake_text::Shaped {
                    advances: vec![10.0; text.len()],
                    paragraph: bake_text::Paragraph::none(),
                }
            }

            fn line_breaks(&self, _text: &[u16]) -> Vec<usize> {
                Vec::new()
            }

            fn draw(
                &self,
                _paragraph: &bake_text::Paragraph,
                _lines: &[bake_text::LineBox],
                _origin: (f64, f64),
                _target: bake_text::PaintTarget,
            ) {
            }

            fn glyph_mask(
                &self,
                _paragraph: &bake_text::Paragraph,
                origin: (f64, f64),
                _scale: f64,
                color: [f64; 4],
            ) -> Option<Vec<bake_text::GlyphMask>> {
                self.seen_origins.lock().unwrap().push(origin);
                self.seen_mask_colors.lock().unwrap().push(color);
                Some(vec![bake_text::GlyphMask {
                    left: 2,
                    top: -12,
                    width: 6,
                    height: 8,
                    coverage: vec![200u8; 48],
                }])
            }
        }

        let backend = RecordingBackend {
            seen_synth: Mutex::new(Vec::new()),
            seen_runs: Mutex::new(Vec::new()),
            seen_origins: Mutex::new(Vec::new()),
            seen_mask_colors: Mutex::new(Vec::new()),
        };

        // Family fallback appends default_font once without duplicating.
        let fams = resolve_bake_text_families(&["Bake Face".into()], Some("Bake Parity Sans"));
        assert_eq!(fams.as_slice(), &["Bake Face", "Bake Parity Sans"]);

        // Line metrics rounded to device px.
        let (asc, desc, lh) =
            line_metrics_with_backend(&backend, &["Bake Face".into()], Some("Bake Parity Sans"), 20.0, 600, false, 1.0);
        assert_eq!((asc, desc, lh), (16.0, 4.0, 20.0));

        // Unwrapped inline run keeps its trailing space width (e.g. `::before { content: "2. "; }`).
        let (w_space, h_space) = measure_wrapped_with_backend(
            &backend,
            "2. ",
            &["Bake Face".into()],
            Some("Bake Parity Sans"),
            20.0,
            400,
            false,
            0,
            240.0,
            0,
            1.0,
        );
        assert_eq!((w_space, h_space), (30.0, 20.0));

        // word-break: break-all wraps a 10-char unbreakable token (100px) across 3 lines inside 40px.
        let (w, h) = measure_wrapped_with_backend(
            &backend,
            "abcdefghij",
            &["Bake Face".into()],
            Some("Bake Parity Sans"),
            20.0,
            400,
            false,
            0,
            40.0,
            1,
            1.0,
        );
        assert_eq!(w, 40.0);
        assert_eq!(h, 60.0);

        // Rasterization splits inserted ellipsis into a Common-script (`ellipsis: true`) second run,
        // passes `mask_argb` to `glyph_mask` (preserving un-preblended mask-gamma bucket), and packs
        // `argb` into straight BGRA8 output pixels.
        let rl = raster_line_with_backend(
            &backend,
            "Hi",
            true,
            &["Bake Face".into()],
            Some("Bake Parity Sans"),
            20.0,
            600,
            true,
            false,
            false,
            0xFF11_2233,
            0xFF00_0000,
            2.0,
            3,
            0.0,
            false,
        )
        .expect("expected rasterized line");
        assert_eq!(rl.image.width(), 6);
        assert_eq!(rl.image.height(), 8);
        assert_eq!(rl.offset_x, 1.0);
        assert_eq!(rl.offset_y, -6.0);
        assert_eq!(rl.width, 3.0);
        assert_eq!(rl.height, 4.0);
        // Straight BGRA8 uses `argb`: [B=0x33, G=0x22, R=0x11, A=200]
        assert_eq!(rl.image.get_pixel(0, 0).0, [0x33, 0x22, 0x11, 200]);
        // Mask colour uses `mask_argb` (black, not preblended grey/argb).
        assert_eq!(*backend.seen_mask_colors.lock().unwrap().last().unwrap(), [0.0, 0.0, 0.0, 1.0]);
        // Two runs: "Hi" (`ellipsis: false`) + "…" (`ellipsis: true`).
        assert_eq!(
            *backend.seen_runs.lock().unwrap().last().unwrap(),
            vec![(0, 2, false), (2, 3, true)]
        );
        assert_eq!(*backend.seen_synth.lock().unwrap().last().unwrap(), (false, false));
        assert_eq!(*backend.seen_origins.lock().unwrap().last().unwrap(), (0.75, 0.0));
    }
}
