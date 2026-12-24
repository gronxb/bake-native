//! CSS `@font-face` registry, matching, CoreText shaping, and glyph-line rasterization for GPUI.
//!
//! Uses `bake_text::FontFaceSet` for CSS Fonts 4 §5.2 matching (`font-weight`, `font-style`,
//! `font-stretch`, `unicode-range`, family fallthrough, and variable `wght` axis clamping) so
//! desktop GPUI picks the exact same face and variation axis as Chromium.

mod backend;
/// The functions of the text engine that other modules test with.
#[cfg(all(test, target_os = "windows"))]
pub(crate) mod testing {
    pub(crate) use super::backend::{measure_line_width_with_backend, raster_line_with_backend};
}
#[cfg(target_os = "macos")]
mod mac_ct;
#[cfg(any(target_os = "macos", test))]
mod raster_bounds;
mod types;
mod weight;

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use bake_css::CssFontSmoothing;
use bake_text::FontFaceSet;
#[cfg(any(test, target_os = "macos"))]
use bake_text::{ChainEntry, FontFace};

pub(crate) use backend::{line_advance, line_paint_slice, mask_block};
#[cfg(not(target_os = "macos"))]
use backend::{
    char_width_metrics_with_backend, ellipsis_spec_with_backend, line_metrics_with_backend,
    measure_line_width_directed_with_backend, measure_wrapped_with_backend,
    raster_line_with_backend,
};
pub(crate) use types::{
    FontLineKey, RasterizedLine, font_variant_numeric_to_gpui_features,
};

#[cfg(test)]
use types::FaceRun;
use types::extract_manifest_font_css;

/// Loaded app `@font-face` registry and platform native font handle cache.
#[derive(Default)]
pub(crate) struct AppFontRegistry {
    /// Another number for each set of fonts, 0 without any.
    id: u64,
    set: FontFaceSet,
    weights: weight::WeightCache,
    #[cfg(target_os = "macos")]
    mac: mac_ct::CtFaceCache,
}

fn next_id() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    LAST.fetch_add(1, Ordering::Relaxed) + 1
}

impl AppFontRegistry {
    /// Changes when a font is registered: the fonts of the process, and the fonts of this app.
    pub fn registered(&self) -> (u64, u64) {
        (bake_text::TextSystem::generation(), self.id)
    }

    /// Load `@font-face` rules from `<bundle_dir>/manifest.json` (`fonts[].css`).
    pub fn from_bundle_dir(bundle_dir: &Path) -> Self {
        let manifest_path = bundle_dir.join("manifest.json");
        let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
            return Self::default();
        };
        let bodies = extract_manifest_font_css(&raw);
        if bodies.is_empty() {
            return Self::default();
        }
        Self {
            id: next_id(),
            set: FontFaceSet::from_manifest_css(&bodies, bundle_dir),
            weights: Default::default(),
            #[cfg(target_os = "macos")]
            mac: mac_ct::CtFaceCache::default(),
        }
    }

    pub fn font_face_set(&self) -> &FontFaceSet {
        &self.set
    }

    /// The weight to ask GPUI for when it draws `family`.
    pub fn gpui_weight(&self, family: &str, weight: u16, italic: bool) -> gpui::FontWeight {
        self.weights.get(&self.set, family, weight, italic)
    }

    #[cfg(test)]
    pub fn from_manifest_css(bodies: &[String], dir: &Path) -> Self {
        Self {
            id: next_id(),
            set: FontFaceSet::from_manifest_css(bodies, dir),
            weights: Default::default(),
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
        !self.set.is_empty() && self.names_another_font(families, default_font, text, rtl, false)
    }

    /// Whether the list has a name that the system always has a font for, before any `@font-face`. A field asks this in
    /// each frame, so it allocates nothing.
    #[cfg(target_os = "macos")]
    pub fn starts_with_a_system_font(&self, families: &[String]) -> bool {
        let mut names = families.iter().map(|raw| bake_text::faces::family_name(raw));
        let first = names.find(|name| self.set.has_family(name) || bake_text::faces::is_generic(name));
        first.is_some_and(|name| !self.set.has_family(name))
    }

    /// The rule of [`Self::should_use_custom_faces`]. With `installed` a font of the system counts like an
    /// `@font-face`, and the names of the system's interface font mean the default one.
    /// A field asks this in each frame, so it allocates nothing.
    pub fn names_another_font(
        &self,
        families: &[String],
        default_font: Option<&str>,
        text: Option<&str>,
        rtl: bool,
        installed: bool,
    ) -> bool {
        let mut saw_default = false;
        for name in families.iter().map(|raw| bake_text::faces::family_name(raw)) {
            let declared = self.set.has_family(name);
            if default_font.is_some_and(|def| name.eq_ignore_ascii_case(def))
                || (installed && !declared && bake_text::faces::is_system_ui(name))
            {
                saw_default = true;
            } else if !saw_default && (declared || installed) {
                return true;
            } else if declared && (rtl || text.is_some_and(|t| !t.is_ascii())) {
                // An `@font-face` behind the default font (e.g. for Hebrew or Arabic) draws the letters that the
                // default font may not have.
                return true;
            }
        }
        false
    }

    #[cfg(test)]
    /// CSS Fonts 4 unicode-range segmentation for face-selection tests.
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
        let cache = bake_text::TextSystem::installed_cache()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(line_metrics_with_backend(
            cache.backend().as_ref(),
            families,
            default_font,
            font_size,
            weight,
            italic,
            scale,
        ))
    }

    /// Blink `SimpleFontData` `(avg_char_width, max_char_width)` in CSS px when supplied by the
    /// platform text backend (DirectWrite on Windows; Apple targets return `None` so core uses
    /// Blink's `#elif BUILDFLAG(IS_APPLE)` `'x'` advance + rounded ascent rule).
    #[cfg(target_os = "macos")]
    pub fn char_width_metrics(
        &mut self,
        _families: &[String],
        _default_font: Option<&str>,
        _font_size: f32,
        _weight: u16,
        _italic: bool,
    ) -> Option<(f32, f32)> {
        None
    }

    #[cfg(not(target_os = "macos"))]
    pub fn char_width_metrics(
        &mut self,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
    ) -> Option<(f32, f32)> {
        let cache = bake_text::TextSystem::installed_cache()?;
        let scale = bake_text::TextSystem::device_scale();
        char_width_metrics_with_backend(
            cache.backend().as_ref(),
            families,
            default_font,
            font_size,
            weight,
            italic,
            scale,
        )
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
    #[allow(clippy::too_many_arguments)]
    pub fn measure_line_width(
        &mut self,
        line: &str,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        font_variant_numeric: u8,
    ) -> Option<f32> {
        self.measure_line_width_directed(
            line,
            families,
            default_font,
            font_size,
            weight,
            italic,
            false,
            font_variant_numeric,
        )
    }

    #[cfg(target_os = "macos")]
    #[allow(clippy::too_many_arguments)]
    pub fn measure_line_width_directed(
        &mut self,
        line: &str,
        families: &[String],
        _default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        rtl: bool,
        font_variant_numeric: u8,
    ) -> Option<f32> {
        if line.is_empty() {
            return Some(0.0);
        }
        let runs = self.segment_runs_covered(line, families, weight, italic);
        if runs.is_empty() {
            return None;
        }
        self.mac
            .measure_runs_width_directed(&runs, font_size, weight, rtl, font_variant_numeric)
    }

    #[cfg(not(target_os = "macos"))]
    #[allow(clippy::too_many_arguments)]
    pub fn measure_line_width_directed(
        &mut self,
        line: &str,
        families: &[String],
        default_font: Option<&str>,
        font_size: f32,
        weight: u16,
        italic: bool,
        rtl: bool,
        font_variant_numeric: u8,
    ) -> Option<f32> {
        let cache = bake_text::TextSystem::installed_cache()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(measure_line_width_directed_with_backend(
            &cache,
            line,
            families,
            default_font,
            font_size,
            weight,
            italic,
            font_variant_numeric,
            scale,
            rtl,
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
        self.measure_line_width("…", families, default_font, font_size, weight, italic, 0)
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
        let cache = bake_text::TextSystem::installed_cache()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(
            ellipsis_spec_with_backend(
                &cache,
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
        font_variant_numeric: u8,
    ) -> Option<(f32, f32)> {
        let (_, _, line_h) =
            self.line_metrics(families, default_font, font_size, weight, italic)?;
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
                    .measure_line_width(
                        para,
                        families,
                        default_font,
                        font_size,
                        weight,
                        italic,
                        font_variant_numeric,
                    )
                    .unwrap_or(0.0)
                    <= clamp_w
            {
                lines.push(para.to_owned());
                continue;
            }
            let mut measure = |s: &str| -> f32 {
                self.measure_line_width(
                    s,
                    families,
                    default_font,
                    font_size,
                    weight,
                    italic,
                    font_variant_numeric,
                )
                .unwrap_or(0.0)
            };
            crate::host::wrap_paragraph_pub(
                para,
                clamp_w,
                false,
                word_break,
                &mut measure,
                &mut lines,
            );
        }
        if max_lines > 0 && lines.len() > max_lines as usize {
            lines.truncate(max_lines as usize);
        }
        for l in &lines {
            // A face that did not load gives no width: the caller then measures the default font.
            let w = self.measure_line_width(
                l,
                families,
                default_font,
                font_size,
                weight,
                italic,
                font_variant_numeric,
            )?;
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
        font_variant_numeric: u8,
    ) -> Option<(f32, f32)> {
        let cache = bake_text::TextSystem::installed_cache()?;
        let scale = bake_text::TextSystem::device_scale();
        Some(measure_wrapped_with_backend(
            &cache,
            text,
            families,
            default_font,
            font_size,
            weight,
            italic,
            max_lines,
            max_w,
            word_break,
            font_variant_numeric,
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
        font_variant_numeric: u8,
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
            font_variant_numeric,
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
        font_variant_numeric: u8,
    ) -> Option<RasterizedLine> {
        let cache = bake_text::TextSystem::installed_cache()?;
        raster_line_with_backend(
            &cache,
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
            font_variant_numeric,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_text::FaceSource;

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
        assert!(!reg.should_use_custom_faces(
            &["Bake Parity Sans".into()],
            Some("Bake Parity Sans"),
            Some("hello"),
            false
        ));
        assert!(reg.should_use_custom_faces(
            &["Bake Face".into()],
            Some("Bake Parity Sans"),
            Some("hello"),
            false
        ));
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
        assert!(matches!(
            &runs[0].face.sources[0],
            FaceSource::File { path, .. } if path.ends_with("Regular.ttf")
        ));
        assert!(matches!(
            &runs[1].face.sources[0],
            FaceSource::File { path, .. } if path.ends_with("Bold.ttf")
        ));
    }

    #[test]
    fn weight_matching_picks_400_for_500_and_700_for_600() {
        let reg = sample_registry();
        let r500 = reg.segment_runs_pure("A", &["Bake Face".into()], 500, false);
        let r600 = reg.segment_runs_pure("A", &["Bake Face".into()], 600, false);
        assert!(matches!(
            &r500[0].face.sources[0],
            FaceSource::File { path, .. } if path.ends_with("Regular.ttf")
        ));
        assert!(matches!(
            &r600[0].face.sources[0],
            FaceSource::File { path, .. } if path.ends_with("Bold.ttf")
        ));
    }
}
