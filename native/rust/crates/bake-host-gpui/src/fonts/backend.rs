//! Cross-platform `bake_text::TextBackend` helpers for family fallback resolution, line metrics,
//! single-line measurement, Blink-matched ellipsis, wrapped measurement, and straight-BGRA8
//! glyph-mask rasterization.

use super::types::RasterizedLine;

/// Build an ordered CSS `font-family` stack with `default_font` appended as fallback.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn resolve_bake_text_families(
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
    font_variant_numeric: u8,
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
        font_variant_numeric,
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
        0,
        bake_css::Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        },
        s,
    );
    let fm = backend.device_font_metrics(&style);
    let asc = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc = bake_text::round_device(fm.descent.abs(), s) as f32;
    let normal = if fm.normal_line_height > 0.0 && fm.normal_line_height.is_finite() {
        fm.normal_line_height as f32
    } else {
        asc + desc
    };
    (asc, desc, normal.max(1.0))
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
    font_variant_numeric: u8,
    scale: f64,
) -> f32 {
    measure_line_width_directed_with_backend(
        backend,
        line,
        families,
        default_font,
        font_size,
        weight,
        italic,
        font_variant_numeric,
        scale,
        false,
    )
}

/// Exact single-line advance width shaped with explicit base direction `rtl` so RTL contextual
/// shaping / mirroring advances match [`raster_line_with_backend`].
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn measure_line_width_directed_with_backend(
    backend: &dyn bake_text::TextBackend,
    line: &str,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    font_variant_numeric: u8,
    scale: f64,
    rtl: bool,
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
        font_variant_numeric,
        bake_css::Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        },
        scale,
    );
    if !rtl {
        return bake_text::single_line_width(backend, line, &style) as f32;
    }
    let utf16: Vec<u16> = line.encode_utf16().collect();
    if utf16.is_empty() {
        return 0.0;
    }
    let shaped = backend.shape_directed(
        &utf16,
        &[bake_text::ShapeRun {
            range: 0..utf16.len(),
            style: &style,
        }],
        true,
    );
    shaped.advances.iter().sum::<f64>() as f32
}

/// Slice of a wrapped line passed to rasterization so trailing spaces stripped from alignment
/// measurement (or collapsible trailing spaces on wrapped RTL lines under any alignment) do not
/// land on the visual left of an RTL line and shift visible glyphs right.
pub(crate) fn line_paint_slice(
    line: &str,
    text_align: u8,
    has_ell: bool,
    preserve_spaces: bool,
    rtl: bool,
) -> &str {
    if rtl && !has_ell && (!preserve_spaces || matches!(text_align, 1 | 2)) {
        line.trim_end_matches(' ')
    } else {
        line
    }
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
        0,
        bake_css::Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        },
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
    font_variant_numeric: u8,
    scale: f64,
) -> (f32, f32) {
    let (_, _, line_h) = line_metrics_with_backend(
        backend,
        families,
        default_font,
        font_size,
        weight,
        italic,
        scale,
    );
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
            || measure_line_width_with_backend(
                backend,
                para,
                families,
                default_font,
                font_size,
                weight,
                italic,
                font_variant_numeric,
                scale,
            ) <= clamp_w
        {
            lines.push(para.to_owned());
            continue;
        }
        let mut measure = |s: &str| -> f32 {
            measure_line_width_with_backend(
                backend,
                s,
                families,
                default_font,
                font_size,
                weight,
                italic,
                font_variant_numeric,
                scale,
            )
        };
        crate::host::wrap_paragraph_pub(para, clamp_w, false, word_break, &mut measure, &mut lines);
    }
    if max_lines > 0 && lines.len() > max_lines as usize {
        lines.truncate(max_lines as usize);
    }
    let mut max_line_w = 0.0f32;
    for l in &lines {
        let w = measure_line_width_with_backend(
            backend,
            l,
            families,
            default_font,
            font_size,
            weight,
            italic,
            font_variant_numeric,
            scale,
        );
        if w > max_line_w {
            max_line_w = w;
        }
    }
    // Ceil single-line advances to Blink's 1/64 px LayoutUnit (matching `text_measure::measure`),
    // preventing fractional under-allocation that would trigger spurious wrapping at paint time.
    let ceiled_w = bake_text::ceil_px(f64::from(max_line_w)) as f32;
    let out_w = if clamp_w.is_finite() {
        if lines.len() > 1 {
            clamp_w
        } else {
            ceiled_w.min(clamp_w)
        }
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
    font_variant_numeric: u8,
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
        font_variant_numeric,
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
        if m.width == 0
            || m.height == 0
            || m.coverage.len() < (m.width as usize) * (m.height as usize)
        {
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
        if m.width == 0
            || m.height == 0
            || m.coverage.len() < (m.width as usize) * (m.height as usize)
        {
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn resolve_bake_text_families_deduplicates_default_and_falls_back_to_system_ui() {
        assert_eq!(
            resolve_bake_text_families(&[], None).as_slice(),
            &["system-ui"]
        );
        assert_eq!(
            resolve_bake_text_families(&["inter".into()], Some("Inter")).as_slice(),
            &["inter"]
        );
        assert_eq!(
            resolve_bake_text_families(&["".into(), "Mono".into()], Some("Sans")).as_slice(),
            &["Mono", "Sans"]
        );
    }

    #[test]
    fn bake_text_helpers_measure_wrap_and_rasterize_straight_bgra_with_synthesis_flags() {
        struct RecordingBackend {
            seen_synth: Mutex<Vec<(bool, bool)>>,
            seen_fvn: Mutex<Vec<u8>>,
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
                    self.seen_fvn
                        .lock()
                        .unwrap()
                        .push(r.style.font_variant_numeric);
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
            seen_fvn: Mutex::new(Vec::new()),
            seen_runs: Mutex::new(Vec::new()),
            seen_origins: Mutex::new(Vec::new()),
            seen_mask_colors: Mutex::new(Vec::new()),
        };

        let fams = resolve_bake_text_families(&["Bake Face".into()], Some("Bake Parity Sans"));
        assert_eq!(fams.as_slice(), &["Bake Face", "Bake Parity Sans"]);

        let (asc, desc, lh) = line_metrics_with_backend(
            &backend,
            &["Bake Face".into()],
            Some("Bake Parity Sans"),
            20.0,
            600,
            false,
            1.0,
        );
        assert_eq!((asc, desc, lh), (16.0, 4.0, 20.0));

        let tnum_zero = bake_css::FontVariantNumeric::TABULAR_NUMS.bits()
            | bake_css::FontVariantNumeric::SLASHED_ZERO.bits();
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
            tnum_zero,
            1.0,
        );
        assert_eq!((w_space, h_space), (30.0, 20.0));
        assert_eq!(*backend.seen_fvn.lock().unwrap().last().unwrap(), tnum_zero);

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
            0,
            1.0,
        );
        assert_eq!(w, 40.0);
        assert_eq!(h, 60.0);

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
            tnum_zero,
        )
        .expect("expected rasterized line");
        assert_eq!(*backend.seen_fvn.lock().unwrap().last().unwrap(), tnum_zero);
        assert_eq!(rl.image.width(), 6);
        assert_eq!(rl.image.height(), 8);
        assert_eq!(rl.offset_x, 1.0);
        assert_eq!(rl.offset_y, -6.0);
        assert_eq!(rl.width, 3.0);
        assert_eq!(rl.height, 4.0);
        assert_eq!(rl.image.get_pixel(0, 0).0, [0x33, 0x22, 0x11, 200]);
        assert_eq!(
            *backend.seen_mask_colors.lock().unwrap().last().unwrap(),
            [0.0, 0.0, 0.0, 1.0]
        );
        assert_eq!(
            *backend.seen_runs.lock().unwrap().last().unwrap(),
            vec![(0, 2, false), (2, 3, true)]
        );
        assert_eq!(
            *backend.seen_synth.lock().unwrap().last().unwrap(),
            (false, false)
        );
        assert_eq!(
            *backend.seen_origins.lock().unwrap().last().unwrap(),
            (0.75, 0.0)
        );
    }

    #[test]
    fn line_metrics_preserves_normal_line_height_with_leading() {
        struct LeadingBackend;
        impl bake_text::TextBackend for LeadingBackend {
            fn font_metrics(&self, _style: &bake_text::TextStyle) -> bake_text::FontMetrics {
                bake_text::FontMetrics {
                    ascent: 21.0,
                    descent: 5.0,
                    leading: 1.0,
                    normal_line_height: 27.0,
                    space_advance: 6.0,
                }
            }
            fn primary_has_char(&self, _: &bake_text::TextStyle, _: char) -> bool {
                true
            }
            fn shape(&self, utf16: &[u16], _: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
                bake_text::Shaped {
                    advances: vec![10.0; utf16.len()],
                    paragraph: bake_text::Paragraph::none(),
                }
            }
            fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
                Vec::new()
            }
            fn draw(&self, _: &bake_text::Paragraph, _: &[bake_text::LineBox], _: (f64, f64), _: bake_text::PaintTarget) {}
        }
        let (asc, desc, lh) =
            line_metrics_with_backend(&LeadingBackend, &["Times New Roman".into()], None, 24.0, 700, false, 1.0);
        assert_eq!((asc, desc, lh), (21.0, 5.0, 27.0));
    }

    #[test]
    fn directed_measure_and_raster_forward_rtl_and_trim_aligned_trailing_spaces() {
        struct DirectedBackend {
            seen_rtl: Mutex<Vec<bool>>,
        }
        impl bake_text::TextBackend for DirectedBackend {
            fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
                bake_text::FontMetrics {
                    ascent: style.font_size * 0.8,
                    descent: style.font_size * 0.2,
                    leading: 0.0,
                    normal_line_height: style.font_size,
                    space_advance: 5.0,
                }
            }
            fn shape(&self, utf16: &[u16], runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
                self.shape_directed(utf16, runs, false)
            }
            fn shape_directed(
                &self,
                utf16: &[u16],
                _runs: &[bake_text::ShapeRun<'_>],
                rtl: bool,
            ) -> bake_text::Shaped {
                self.seen_rtl.lock().unwrap().push(rtl);
                let adv = if rtl { 11.0 } else { 9.0 };
                bake_text::Shaped {
                    advances: vec![adv; utf16.len()],
                    paragraph: bake_text::Paragraph::none(),
                }
            }
            fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
                Vec::new()
            }
            fn draw(&self, _: &bake_text::Paragraph, _: &[bake_text::LineBox], _: (f64, f64), _: bake_text::PaintTarget) {}
            fn glyph_mask(
                &self,
                _: &bake_text::Paragraph,
                _: (f64, f64),
                _: f64,
                _: [f64; 4],
            ) -> Option<Vec<bake_text::GlyphMask>> {
                Some(vec![bake_text::GlyphMask {
                    left: 0,
                    top: -10,
                    width: 4,
                    height: 6,
                    coverage: vec![255u8; 24],
                }])
            }
        }

        let backend = DirectedBackend {
            seen_rtl: Mutex::new(Vec::new()),
        };
        let w_rtl = measure_line_width_directed_with_backend(
            &backend,
            "שלום",
            &["system-ui".into()],
            None,
            16.0,
            400,
            false,
            0,
            1.0,
            true,
        );
        assert_eq!(w_rtl, 44.0);
        let rl = raster_line_with_backend(
            &backend,
            "שלום",
            false,
            &["system-ui".into()],
            None,
            16.0,
            400,
            false,
            true,
            true,
            0xFF00_0000,
            0xFF00_0000,
            1.0,
            0,
            0.0,
            true,
            0,
        )
        .expect("RTL rasterized line");
        assert_eq!(rl.advance, 44.0);
        assert_eq!(*backend.seen_rtl.lock().unwrap(), vec![true, true]);

        // Trailing spaces are trimmed for RTL lines without ellipsis (all alignments when spaces
        // collapse, and center/right when spaces are preserved to match `align_str`).
        assert_eq!(line_paint_slice("שלום  ", 2, false, false, true), "שלום");
        assert_eq!(line_paint_slice("שלום  ", 1, false, false, true), "שלום");
        assert_eq!(line_paint_slice("שלום  ", 0, false, false, true), "שלום");
        assert_eq!(line_paint_slice("שלום  ", 0, false, true, true), "שלום  ");
        assert_eq!(line_paint_slice("שלום  ", 2, false, true, true), "שלום");
        assert_eq!(line_paint_slice("שלום  ", 2, true, false, true), "שלום  ");
        assert_eq!(line_paint_slice("Hello ", 2, false, false, false), "Hello ");
    }
}
