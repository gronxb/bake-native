//! Software text compositing into `BackdropCanvas` (custom font faces on macOS, CoreText glyph
//! alpha masks on macOS, and cross-platform `bake_text::TextBackend::glyph_mask` on Windows).

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

use gpui::{Bounds, Pixels, Window, point, px, size};
#[cfg(target_os = "macos")]
use gpui::{FontStyle, SharedString, TextRun};

use super::canvas::BackdropCanvas;
use crate::drawn_text::DrawnFonts;
use crate::element::TextPaintParams;
#[cfg(target_os = "macos")]
use crate::element::{
    argb_to_hsla, blink_aligned_paint_y, letter_spaced_glyph_x,
    raw_glyph_id,
};
use crate::fonts::AppFontRegistry;
use crate::images::SvgImageCache;
use crate::scene::PaintRecord;
use crate::text_lines::{PageLine, PageLines};
#[cfg(target_os = "macos")]
use crate::text_lines::spaced_width;

/// Draws the text of `rec` in the pieces the core placed, else in the lines the page has drawn. It breaks, measures
/// and aligns nothing itself.
///
/// Returns the number of the page's lines it drew, 0 when it drew the core's pieces or nothing. Adds the faces
/// it drew with to `fonts`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn composite_record_text(
    canvas: &mut BackdropCanvas,
    rec: &PaintRecord,
    page_lines: &PageLines,
    origin: gpui::Point<Pixels>,
    scale: f32,
    scissor: [i32; 4],
    default_font: Option<&str>,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    fonts: &mut DrawnFonts,
) -> u32 {
    if rec.opacity <= 0.001 {
        return 0;
    }
    // In the space of the records. `origin` is only for the glyphs that macOS places in the window.
    let b = rec.bounds;
    let bounds = Bounds::new(point(px(b.x), px(b.y)), size(px(b.w), px(b.h)));
    let Some(whole) = TextPaintParams::of_record(rec, bounds, default_font, ellipsis_cmap_glyph) else {
        return 0;
    };
    if let Some(pieces) = whole.pieces() {
        for piece in pieces {
            let line = std::iter::once(PageLine { text: piece.text, ellipsis: false, x: 0.0 });
            composite_text(canvas, &piece, line, origin, scale, scissor, app_fonts, svg_cache, window, fonts);
        }
        return 0;
    }
    composite_text(canvas, &whole, page_lines.of(rec.node_ptr), origin, scale, scissor, app_fonts, svg_cache, window, fonts)
}

/// Returns the number of lines drawn, 0 when there is nothing to draw them with.
#[allow(clippy::too_many_arguments)]
fn composite_text<'l>(
    canvas: &mut BackdropCanvas,
    p: &TextPaintParams<'_>,
    lines: impl Iterator<Item = PageLine<'l>>,
    origin: gpui::Point<Pixels>,
    scale: f32,
    scissor: [i32; 4],
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    fonts: &mut DrawnFonts,
) -> u32 {
    let (rec, text, font_family) = (p.rec, p.text, p.font_family);
    let (default_font, ellipsis_cmap_glyph) = (p.default_font, p.ellipsis_cmap_glyph);
    let TextPaintParams {
        color_argb,
        font_size,
        font_weight,
        font_synthesis_weight,
        font_synthesis_style,
        smoothing,
        italic,
        line_height,
        rtl,
        font_variant_numeric,
        letter_spacing,
        insets,
        ..
    } = p;
    let content_x = f32::from(p.bounds.origin.x) + insets[3];
    let content_y = f32::from(p.bounds.origin.y) + insets[0];
    let colors = rec.text_colors(*color_argb);
    let (eff_argb, eff_opacity) = (colors.paint, colors.opacity);

    // The page draws the "…" the core placed with the glyph the core measured, except with the GPUI text system.
    let raster_line = |line: PageLine<'l>| {
        if p.inserted_ellipsis { PageLine { text: "", ellipsis: true, ..line } } else { line }
    };

    // A piece of a joined word: the line of the whole word starts left of it.
    let word_x = |advance: &dyn Fn(&str) -> f32| {
        p.part.map_or(0.0, |part| {
            crate::joined_word::word_offset(text, part, p.bounds.size.width.into(), *letter_spacing, *rtl, advance)
        })
    };
    let face_advance = |text: &str| {
        let mut faces = app_fonts.borrow_mut();
        faces
            .measure_line_width_directed(
                text, font_family, default_font, *font_size, *font_weight, *italic, *rtl, *font_variant_numeric,
            )
            .unwrap_or(0.0)
    };
    let use_custom = cfg!(target_os = "macos")
        && app_fonts
            .borrow()
            .should_use_custom_faces(font_family, default_font, Some(text), *rtl);
    if use_custom {
        let s = f64::from(scale).max(1e-3);
        let (font_asc, font_desc, natural_lh) = app_fonts
            .borrow_mut()
            .line_metrics(font_family, default_font, *font_size, *font_weight, *italic)
            .unwrap_or((*font_size * 0.8, *font_size * 0.2, (*font_size * 1.2).ceil()));
        let lh_f = if *line_height > 0.0 {
            *line_height
        } else {
            natural_lh
        };
        let ls = *letter_spacing;
        let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
        let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
        let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
        let mut count = 0u32;
        for line in lines.map(raster_line) {
            let y_pos = content_y + lh_f * (count as f32);
            count += 1;
            if line.text.is_empty() && !line.ellipsis {
                continue;
            }
            let x_pos = content_x + line.x + word_x(&face_advance);
            let target_baseline =
                bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
            let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
            let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
            if let Some(rl) = app_fonts.borrow_mut().raster_line(
                crate::fonts::LineText { text: line.text, part: p.part.cloned() },
                line.ellipsis,
                font_family,
                default_font,
                *font_size,
                *font_weight,
                *italic,
                *font_synthesis_weight,
                *font_synthesis_style,
                eff_argb,
                colors.ink,
                *smoothing,
                scale,
                quarter_x,
                ls,
                *rtl,
                *font_variant_numeric,
            ) {
                fonts.add(&rl.fonts);
                let dx = (x_snapped.floor() + rl.offset_x * scale).round() as i32;
                let dy = ((target_baseline + rl.offset_y) * scale).round() as i32;
                canvas.blit_straight_bgra(
                    dx,
                    dy,
                    rl.image.width(),
                    rl.image.height(),
                    rl.image.as_raw(),
                    eff_opacity,
                    scissor,
                );
            }
        }
        return count;
    }

    #[cfg(target_os = "macos")]
    {
        let mut font = window.text_style().font();
        if let Some(fam) = default_font {
            font.family = SharedString::from(fam.to_owned());
        }
        font.weight = app_fonts.borrow().gpui_weight(font.family.as_ref(), *font_weight, *italic);
        font.style = if *italic {
            FontStyle::Italic
        } else {
            FontStyle::Normal
        };
        font.features = crate::fonts::font_variant_numeric_to_gpui_features(*font_variant_numeric);
        let fid = window.text_system().resolve_font(&font);
        let asc: f32 = f32::from(window.text_system().ascent(fid, px(*font_size))).abs();
        let desc: f32 = f32::from(window.text_system().descent(fid, px(*font_size))).abs();
        let s = f64::from(scale).max(1e-3);
        let natural_lh = (bake_text::round_device(f64::from(asc), s)
            + bake_text::round_device(f64::from(desc), s))
        .max(1.0) as f32;
        let lh_f = if *line_height > 0.0 {
            *line_height
        } else {
            natural_lh
        };
        let ls = *letter_spacing;
        let color = argb_to_hsla(eff_argb, eff_opacity);
        let shape_single = |seg: &str, window: &mut Window| {
            let run = TextRun {
                len: seg.len(),
                font: font.clone(),
                color,
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            window.text_system().shape_line(
                SharedString::from(seg.to_owned()),
                px(*font_size),
                &[run],
                None,
            )
        };

        let own = p.part.map(|part| crate::joined_word::utf8_part(text, part));
        let origin_x_px = (f32::from(origin.x) * scale).round() as i32;
        let origin_y_px = (f32::from(origin.y) * scale).round() as i32;

        let mut blit_shaped = |canvas: &mut BackdropCanvas,
                               seg_text: &str,
                               shaped: &gpui::ShapedLine,
                               seg_x: f32,
                               y_f: f32,
                               window: &mut Window| {
            let draw_y = blink_aligned_paint_y(
                y_f,
                lh_f,
                asc,
                desc,
                f32::from(shaped.ascent),
                f32::from(shaped.descent),
                scale,
            );
            let baseline_y =
                draw_y + (lh_f + f32::from(shaped.ascent) - f32::from(shaped.descent)) * 0.5;
            fonts.add(&crate::drawn_text::gpui_fonts(window, shaped, fid));
            let mut cache = svg_cache.borrow_mut();
            let SvgImageCache {
                glyphs, base_dir, ..
            } = &mut *cache;
            for run in &shaped.runs {
                for glyph in &run.glyphs {
                    if glyph.is_emoji || own.as_ref().is_some_and(|own| !own.contains(&glyph.index)) {
                        continue;
                    }
                    let gx = seg_x
                        + letter_spaced_glyph_x(
                            seg_text,
                            glyph.index,
                            f32::from(glyph.position.x),
                            ls,
                        );
                    let pos = point(origin.x + px(gx), origin.y + px(baseline_y));
                    if let Some((lx, ty, gw, gh, alpha)) = glyphs.glyph_alpha_at_scale(
                        window,
                        base_dir.as_deref(),
                        pos,
                        run.font_id,
                        glyph.id,
                        shaped.font_size,
                        *smoothing, scale,
                    ) {
                        canvas.blit_alpha_mask(
                            lx - origin_x_px,
                            ty - origin_y_px,
                            gw,
                            gh,
                            &alpha,
                            eff_argb,
                            eff_opacity,
                            scissor,
                        );
                    }
                }
            }
        };

        let mut count = 0u32;
        for line in lines {
            let y_f = content_y + lh_f * (count as f32);
            count += 1;
            let line_x = content_x + line.x + match p.part {
                Some(part) => {
                    let advance = |text: &str| f32::from(shape_single(text, window).width);
                    let width = p.bounds.size.width.into();
                    crate::joined_word::word_offset(text, part, width, ls, *rtl, advance)
                }
                None => 0.0,
            };
            let mut ellipsis_x = line_x;
            if !line.text.is_empty() {
                let shaped = shape_single(line.text, window);
                let mut text_x = line_x;
                if line.ellipsis && *rtl {
                    // The sign is at the left end of the line.
                    let glyph = ellipsis_cmap_glyph
                        .and_then(|_| window.text_system().advance(fid, px(*font_size), '…').ok());
                    text_x += f32::from(glyph.map_or_else(|| shape_single("…", window).width, |size| size.width));
                } else {
                    ellipsis_x += spaced_width(line.text, shaped.width.into(), ls);
                }
                blit_shaped(canvas, line.text, &shaped, text_x, y_f, window);
            }
            if line.ellipsis {
                if let Some(gid) = ellipsis_cmap_glyph {
                    let draw_y = blink_aligned_paint_y(y_f, lh_f, asc, desc, asc, desc, scale);
                    let baseline_y = draw_y + (lh_f + asc - desc) * 0.5;
                    let pos = point(
                        origin.x + px(ellipsis_x),
                        origin.y + px(baseline_y),
                    );
                    let mut cache = svg_cache.borrow_mut();
                    let SvgImageCache {
                        glyphs, base_dir, ..
                    } = &mut *cache;
                    if let Some((lx, ty, gw, gh, alpha)) = glyphs.glyph_alpha_at_scale(
                        window,
                        base_dir.as_deref(),
                        pos,
                        fid,
                        raw_glyph_id(gid),
                        px(*font_size),
                        *smoothing, scale,
                    ) {
                        canvas.blit_alpha_mask(
                            lx - origin_x_px,
                            ty - origin_y_px,
                            gw,
                            gh,
                            &alpha,
                            eff_argb,
                            eff_opacity,
                            scissor,
                        );
                    }
                } else {
                    let ell = shape_single("…", window);
                    blit_shaped(canvas, "…", &ell, ellipsis_x, y_f, window);
                }
            }
        }
        count
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (
            origin,
            ellipsis_cmap_glyph,
            svg_cache,
            window,
        );
        if let Some(cache) = bake_text::TextSystem::installed_cache() {
            let mut families: Vec<String> = (**font_family).clone();
            if let Some(def) = default_font {
                if !families.iter().any(|f| f.eq_ignore_ascii_case(def)) {
                    families.push(def.to_owned());
                }
            }
            if families.is_empty() {
                families.push("system-ui".to_owned());
            }
            composite_text_with_bake_text(
                canvas,
                &cache,
                lines.map(raster_line),
                &families,
                *font_size,
                *font_weight,
                *italic,
                *font_synthesis_weight,
                *font_synthesis_style,
                *line_height,
                *rtl,
                *font_variant_numeric,
                *letter_spacing,
                p.part,
                content_x + word_x(&face_advance),
                content_y,
                eff_argb,
                colors.ink,
                eff_opacity,
                scale,
                scissor,
                fonts,
            )
        } else {
            0
        }
    }
}

/// Cross-platform `bake_text::TextBackend::glyph_mask` software text compositor for backdrop blur
/// (used on Windows via `bake-text-windows` DirectWrite + Skia mask gamma table, and directly
/// unit-tested across all platforms).
#[allow(clippy::too_many_arguments)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn composite_text_with_bake_text<'l>(
    canvas: &mut BackdropCanvas,
    cache: &bake_text::TextCache,
    lines: impl Iterator<Item = PageLine<'l>>,
    families: &[String],
    font_size: f32,
    font_weight: u16,
    italic: bool,
    font_synthesis_weight: bool,
    font_synthesis_style: bool,
    line_height: f32,
    rtl: bool,
    font_variant_numeric: u8,
    letter_spacing: f32,
    part: Option<&std::ops::Range<usize>>,
    content_x: f32,
    content_y: f32,
    eff_argb: u32,
    ink_argb: u32,
    eff_opacity: f32,
    scale: f32,
    scissor: [i32; 4],
    fonts: &mut DrawnFonts,
) -> u32 {
    if eff_opacity <= 0.001 {
        return 0;
    }
    let s = f64::from(scale).max(1e-3);
    let r = f64::from((ink_argb >> 16) & 0xFF) / 255.0;
    let g = f64::from((ink_argb >> 8) & 0xFF) / 255.0;
    let b = f64::from(ink_argb & 0xFF) / 255.0;
    let a = (f64::from((eff_argb >> 24) & 0xFF) / 255.0) * f64::from(eff_opacity.clamp(0.0, 1.0));
    let style = bake_text::TextStyle {
        font_family: Arc::new(families.to_vec()),
        font_size: f64::from(font_size),
        font_weight: i64::from(font_weight),
        italic,
        font_synthesis_weight,
        font_synthesis_style,
        font_variant_numeric,
        letter_spacing: f64::from(letter_spacing),
        color: bake_css::Rgba::BLACK,
        scale: s,
        ..bake_text::TextStyle::default()
    };
    let fm = cache.backend().device_font_metrics(&style);
    let asc_r = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc_r = bake_text::round_device(fm.descent.abs(), s) as f32;
    let natural_lh = (asc_r + desc_r).max(1.0);
    let lh_f = if line_height > 0.0 {
        line_height
    } else {
        natural_lh
    };
    let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), scale.max(1e-3));
    let color_rgba = [r, g, b, a];

    let mut count = 0u32;
    for line in lines {
        let y_pos = content_y + lh_f * (count as f32);
        count += 1;
        if line.text.is_empty() && !line.ellipsis {
            continue;
        }
        let x_pos = content_x + line.x;
        let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        let shaped = crate::fonts::mask_block(cache, line.text, &style, rtl, line.ellipsis);
        let at = (f64::from(x_pos) * s, f64::from(target_baseline) * s);
        let masks = match part {
            Some(part) => cache.backend().glyph_mask_of(shaped.paragraph(), part.clone(), at, s, color_rgba),
            None => cache.backend().glyph_mask(shaped.paragraph(), at, s, color_rgba),
        };
        if let Some(masks) = masks {
            fonts.add(&DrawnFonts::from_painter(|names| {
                *names = cache.backend().drawn_families(shaped.paragraph());
            }));
            for m in masks {
                canvas.blit_alpha_mask(
                    m.left,
                    m.top,
                    m.width,
                    m.height,
                    &m.coverage,
                    eff_argb,
                    eff_opacity,
                    scissor,
                );
            }
        }
    }
    count
}

#[cfg(test)]
mod tests;
