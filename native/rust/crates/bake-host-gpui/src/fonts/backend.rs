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

/// Blink `SimpleFontData` `(avg_char_width, max_char_width)` from any [`bake_text::TextBackend`].
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn char_width_metrics_with_backend(
    backend: &dyn bake_text::TextBackend,
    families: &[String],
    default_font: Option<&str>,
    font_size: f32,
    weight: u16,
    italic: bool,
    scale: f64,
) -> Option<(f32, f32)> {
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
        s,
    );
    let (avg, max) = backend.char_width_metrics(&style)?;
    Some((avg as f32, max as f32))
}

/// Exact single-line advance width from any [`bake_text::TextBackend`] (without extra tracking;
/// callers apply `letter_spacing` consistently with macOS CoreText).
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn measure_line_width_with_backend(
    cache: &bake_text::TextCache,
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
        cache,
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
    cache: &bake_text::TextCache,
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
        scale,
    );
    line_advance(cache, line, &style, rtl)
}

// A glyph mask receives its color separately. Use one neutral paint for both consumers,
// retaining synthesis flags because DirectWrite selects the drawing face from them.
pub(crate) fn mask_block(
    cache: &bake_text::TextCache,
    line: &str,
    style: &bake_text::TextStyle,
    rtl: bool,
    has_ell: bool,
) -> bake_text::TextBlock {
    let block = bake_text::BlockStyle { text: style.clone(), rtl, ..Default::default() };
    let mut runs = vec![bake_text::TextRun::new(line, style.clone())];
    if has_ell {
        let (ellipsis, _) = cache.ellipsis(style);
        runs.push(bake_text::TextRun::new(ellipsis, bake_text::TextStyle {
            ellipsis: true, letter_spacing: 0.0, ..style.clone()
        }));
    }
    cache.get(runs, block)
}

pub(crate) fn line_advance(
    cache: &bake_text::TextCache,
    line: &str,
    style: &bake_text::TextStyle,
    rtl: bool,
) -> f32 {
    if line.is_empty() {
        return 0.0;
    }
    let block = mask_block(cache, line, style, rtl, false);
    let layout = block.layout();
    if rtl {
        layout.glyph_advance() as f32
    } else {
        layout.piece_width(0, layout.utf16().len()) as f32
    }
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
    cache: &bake_text::TextCache,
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
        scale,
    );
    let (s, w) = cache.ellipsis(&style);
    (s, w as f32)
}

/// Measure `text` wrapped to `max_w` and `max_lines` using [`bake_text::TextBackend`] advances
/// and `wrap_paragraph_pub` (exact match with `element.rs` paint-time line breaking, including
/// `word-break: break-all` / `keep-all` and unbreakable token splitting).
#[cfg_attr(target_os = "macos", allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn measure_wrapped_with_backend(
    cache: &bake_text::TextCache,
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
        cache.backend().as_ref(),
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
                cache,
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
                cache,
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
            cache,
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
    cache: &bake_text::TextCache,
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
        s,
    );
    let shaped = mask_block(cache, line, &style, rtl, has_ell);
    let fm = shaped.layout().metrics();
    let asc = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc = bake_text::round_device(fm.descent.abs(), s) as f32;
    let advance = shaped.layout().glyph_advance() as f32;
    let sub_x = f64::from(quarter_x.min(3)) * 0.25;
    let masks = cache.backend().glyph_mask(
        shaped.paragraph(),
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
    let fonts = crate::drawn_text::DrawnFonts::from_painter(|names| {
        *names = cache.backend().drawn_families(shaped.paragraph());
    });
    Some(RasterizedLine {
        fonts,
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
#[path = "backend_tests.rs"]
mod tests;
