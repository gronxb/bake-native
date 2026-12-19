//! Software text compositing into `BackdropCanvas` (custom font faces on macOS, CoreText glyph
//! alpha masks on macOS, and cross-platform `bake_text::TextBackend::glyph_mask` on Windows).

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

use gpui::{Pixels, Window};
#[cfg(target_os = "macos")]
use gpui::{FontStyle, FontWeight, SharedString, TextRun, point, px};

use super::canvas::BackdropCanvas;
use crate::element::preblend_argb_over_backdrop;
#[cfg(target_os = "macos")]
use crate::element::{
    argb_to_hsla, blink_aligned_paint_y, font_weight_for_gpui_family, letter_spaced_glyph_x,
    raw_glyph_id,
};
use crate::fonts::AppFontRegistry;
use crate::host::wrap_text_lines_styled;
use crate::images::SvgImageCache;
use crate::scene::{PaintContent, PaintRecord};

#[allow(clippy::too_many_arguments)]
pub(crate) fn composite_record_text(
    canvas: &mut BackdropCanvas,
    rec: &PaintRecord,
    origin: gpui::Point<Pixels>,
    scale: f32,
    scissor: [i32; 4],
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
) {
    let PaintContent::Text {
        text,
        color_argb,
        font_size,
        font_family,
        font_weight,
        font_synthesis_weight,
        font_synthesis_style,
        smoothing,
        italic,
        line_height,
        text_align,
        max_lines,
        ellipsis,
        preserve_spaces,
        nowrap,
        word_break,
        rtl,
        font_variant_numeric,
        letter_spacing,
        insets,
        ..
    } = &rec.content
    else {
        return;
    };
    if text.is_empty() || rec.opacity <= 0.001 {
        return;
    }

    let content_x = rec.bounds.x + insets[3];
    let content_y = rec.bounds.y + insets[0];
    let content_w = (rec.bounds.w - insets[3] - insets[1]).max(0.0);
    let content_h = (rec.bounds.h - insets[0] - insets[2]).max(0.0);
    let own_bg_painted = ((rec.bg_argb >> 24) & 0xFF) > 0;
    let eff_argb = if let Some(grp) = rec
        .opacity_group
        .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        preblend_argb_over_backdrop(*color_argb, grp.backdrop_argb, grp.group_opacity)
    } else {
        *color_argb
    };
    let eff_opacity = if let Some(grp) = rec
        .opacity_group
        .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        grp.inner_opacity
    } else {
        rec.opacity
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
        let has_ls = ls.abs() > 0.01;
        let wrapped = wrap_text_lines_styled(
            text,
            content_w,
            *max_lines,
            *ellipsis,
            *preserve_spaces,
            *nowrap,
            *word_break,
            |seg| {
                let base = app_fonts
                    .borrow_mut()
                    .measure_line_width_directed(
                        seg,
                        font_family,
                        default_font,
                        *font_size,
                        *font_weight,
                        *italic,
                        *rtl,
                        *font_variant_numeric,
                    )
                    .unwrap_or(0.0);
                if has_ls && seg != "…" {
                    (base + ls * (seg.chars().count() as f32)).max(0.0)
                } else {
                    base
                }
            },
        );
        let center_y = matches!(
            rec.tag,
            bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
        );
        let y_start = if center_y && wrapped.len() <= 1 {
            ((content_h - lh_f * (wrapped.len() as f32)) * 0.5).max(0.0)
        } else {
            0.0
        };
        let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
        let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
        let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
        for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
            let full_line: std::borrow::Cow<'_, str> = if *has_ell {
                std::borrow::Cow::Owned(format!("{line}…"))
            } else {
                std::borrow::Cow::Borrowed(line.as_str())
            };
            if full_line.is_empty() {
                continue;
            }
            let align_str = if matches!(*text_align, 1 | 2) {
                full_line.trim_end_matches(' ')
            } else {
                full_line.as_ref()
            };
            let paint_str = crate::fonts::line_paint_slice(
                line.as_str(),
                *text_align,
                *has_ell,
                *preserve_spaces,
                *rtl,
            );
            let base_line_w = app_fonts
                .borrow_mut()
                .measure_line_width_directed(
                    align_str,
                    font_family,
                    default_font,
                    *font_size,
                    *font_weight,
                    *italic,
                    *rtl,
                    *font_variant_numeric,
                )
                .unwrap_or(0.0);
            let line_w = if has_ls {
                (base_line_w + ls * (align_str.chars().count() as f32)).max(0.0)
            } else {
                base_line_w
            };
            let x_off = match *text_align {
                1 => ((content_w - line_w) * 0.5).max(0.0),
                2 => (content_w - line_w).max(0.0),
                _ => 0.0,
            };
            let x_pos = content_x + x_off;
            let y_pos = content_y + y_start + lh_f * (idx as f32);
            let target_baseline =
                bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
            let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
            let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
            if let Some(rl) = app_fonts.borrow_mut().raster_line(
                paint_str,
                *has_ell,
                font_family,
                default_font,
                *font_size,
                *font_weight,
                *italic,
                *font_synthesis_weight,
                *font_synthesis_style,
                eff_argb,
                *color_argb,
                *smoothing,
                scale,
                quarter_x,
                ls,
                *rtl,
                *font_variant_numeric,
            ) {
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
        return;
    }

    #[cfg(target_os = "macos")]
    {
        let mut font = window.text_style().font();
        if let Some(fam) = default_font {
            font.family = SharedString::from(fam.to_owned());
        }
        font.weight = if single_face_font {
            FontWeight::NORMAL
        } else {
            font_weight_for_gpui_family(*font_weight, font.family.as_ref())
        };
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
        let has_ls = ls.abs() > 0.01;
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

        let origin_x_px = (f32::from(origin.x) * scale).round() as i32;
        let origin_y_px = (f32::from(origin.y) * scale).round() as i32;

        let blit_shaped = |canvas: &mut BackdropCanvas,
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
            let mut cache = svg_cache.borrow_mut();
            let SvgImageCache {
                glyphs, base_dir, ..
            } = &mut *cache;
            for run in &shaped.runs {
                for glyph in &run.glyphs {
                    if glyph.is_emoji {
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

        let mut blit_line = |line_str: &str, has_ell: bool, y_f: f32, window: &mut Window| {
            let shaped = shape_single(line_str, window);
            let base_w: f32 = shaped.width.into();
            let s_w = if has_ls {
                (base_w + ls * (line_str.chars().count() as f32)).max(0.0)
            } else {
                base_w
            };
            let ell_w = if has_ell {
                window
                    .text_system()
                    .advance(fid, px(*font_size), '…')
                    .map(|sz| f32::from(sz.width))
                    .unwrap_or_else(|_| f32::from(shape_single("…", window).width))
            } else {
                0.0
            };
            let align_w = if (*text_align == 1 || *text_align == 2) && !has_ell {
                let trimmed = line_str.trim_end_matches([' ', '\t']);
                if trimmed.len() < line_str.len() {
                    let tb: f32 = shape_single(trimmed, window).width.into();
                    if has_ls {
                        (tb + ls * (trimmed.chars().count() as f32)).max(0.0)
                    } else {
                        tb
                    }
                } else {
                    s_w
                }
            } else {
                s_w
            };
            let extra_w = (content_w - (align_w + ell_w)).max(0.0);
            let x_off = match *text_align {
                1 => extra_w * 0.5,
                2 => extra_w,
                _ => 0.0,
            };
            if !line_str.is_empty() {
                blit_shaped(canvas, line_str, &shaped, content_x + x_off, y_f, window);
            }
            if has_ell {
                if let Some(gid) = ellipsis_cmap_glyph {
                    let draw_y = blink_aligned_paint_y(y_f, lh_f, asc, desc, asc, desc, scale);
                    let baseline_y = draw_y + (lh_f + asc - desc) * 0.5;
                    let pos = point(
                        origin.x + px(content_x + x_off + s_w),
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
                    blit_shaped(canvas, "…", &ell, content_x + x_off + s_w, y_f, window);
                }
            }
        };

        let single_shaped = (!text.contains('\n')).then(|| shape_single(text, window));
        let sw = single_shaped
            .as_ref()
            .map(|sh| {
                let base: f32 = sh.width.into();
                if has_ls {
                    (base + ls * (text.chars().count() as f32)).max(0.0)
                } else {
                    base
                }
            })
            .unwrap_or(f32::INFINITY);
        let fits_single = single_shaped.is_some()
            && (content_w <= 0.0
                || sw <= content_w
                || (*max_lines != 1 && content_h <= lh_f * 1.65 && sw <= content_w + 8.0));
        let center_y = matches!(
            rec.tag,
            bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
        );
        if fits_single {
            let y_off = if center_y {
                (content_h - lh_f) * 0.5
            } else {
                0.0
            };
            blit_line(text, false, content_y + y_off, window);
        } else {
            let text_sys = window.text_system().clone();
            let f_measure = font.clone();
            let fs_px = px(*font_size);
            let wrapped = wrap_text_lines_styled(
                text,
                content_w,
                *max_lines,
                *ellipsis,
                *preserve_spaces,
                *nowrap,
                *word_break,
                |seg| {
                    let run = TextRun {
                        len: seg.len(),
                        font: f_measure.clone(),
                        color,
                        background_color: None,
                        underline: None,
                        strikethrough: None,
                    };
                    let base: f32 = text_sys
                        .shape_line(SharedString::from(seg.to_owned()), fs_px, &[run], None)
                        .width
                        .into();
                    if has_ls && seg != "…" {
                        (base + ls * (seg.chars().count() as f32)).max(0.0)
                    } else {
                        base
                    }
                },
            );
            let y_start = if center_y && wrapped.len() <= 1 {
                ((content_h - lh_f * (wrapped.len() as f32)) * 0.5).max(0.0)
            } else {
                0.0
            };
            for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
                blit_line(
                    line,
                    *has_ell,
                    content_y + y_start + lh_f * (idx as f32),
                    window,
                );
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (
            origin,
            single_face_font,
            ellipsis_cmap_glyph,
            svg_cache,
            window,
        );
        if let Some(backend) = bake_text::TextSystem::installed() {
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
                &*backend,
                text,
                &families,
                *font_size,
                *font_weight,
                *italic,
                *font_synthesis_weight,
                *font_synthesis_style,
                *line_height,
                *text_align,
                *max_lines,
                *ellipsis,
                *preserve_spaces,
                *nowrap,
                *word_break,
                *rtl,
                *font_variant_numeric,
                *letter_spacing,
                content_x,
                content_y,
                content_w,
                content_h,
                matches!(
                    rec.tag,
                    bake_core::tags::Tag::Button
                        | bake_core::tags::Tag::Td
                        | bake_core::tags::Tag::Th
                ),
                eff_argb,
                eff_opacity,
                scale,
                scissor,
            );
        }
    }
}

/// Cross-platform `bake_text::TextBackend::glyph_mask` software text compositor for backdrop blur
/// (used on Windows via `bake-text-windows` DirectWrite + Skia mask gamma table, and directly
/// unit-tested across all platforms).
#[allow(clippy::too_many_arguments)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn composite_text_with_bake_text(
    canvas: &mut BackdropCanvas,
    backend: &dyn bake_text::TextBackend,
    text: &str,
    families: &[String],
    font_size: f32,
    font_weight: u16,
    italic: bool,
    font_synthesis_weight: bool,
    font_synthesis_style: bool,
    line_height: f32,
    text_align: u8,
    max_lines: u8,
    ellipsis: bool,
    preserve_spaces: bool,
    nowrap: bool,
    word_break: u8,
    rtl: bool,
    font_variant_numeric: u8,
    letter_spacing: f32,
    content_x: f32,
    content_y: f32,
    content_w: f32,
    content_h: f32,
    center_y: bool,
    eff_argb: u32,
    eff_opacity: f32,
    scale: f32,
    scissor: [i32; 4],
) {
    if text.is_empty() || eff_opacity <= 0.001 {
        return;
    }
    let s = f64::from(scale).max(1e-3);
    let r = f64::from((eff_argb >> 16) & 0xFF) / 255.0;
    let g = f64::from((eff_argb >> 8) & 0xFF) / 255.0;
    let b = f64::from(eff_argb & 0xFF) / 255.0;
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
        color: bake_css::Rgba { r, g, b, a },
        scale: s,
        ..bake_text::TextStyle::default()
    };
    let fm = backend.device_font_metrics(&style);
    let asc_r = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc_r = bake_text::round_device(fm.descent.abs(), s) as f32;
    let natural_lh = (asc_r + desc_r).max(1.0);
    let lh_f = if line_height > 0.0 {
        line_height
    } else {
        natural_lh
    };
    let wrapped = wrap_text_lines_styled(
        text,
        content_w,
        max_lines,
        ellipsis,
        preserve_spaces,
        nowrap,
        word_break,
        |seg| {
            if rtl {
                let u16s: Vec<u16> = seg.encode_utf16().collect();
                if u16s.is_empty() {
                    0.0
                } else {
                    backend
                        .shape_directed(
                            &u16s,
                            &[bake_text::ShapeRun {
                                range: 0..u16s.len(),
                                style: &style,
                            }],
                            true,
                        )
                        .advances
                        .iter()
                        .sum::<f64>() as f32
                }
            } else {
                bake_text::single_line_width(backend, seg, &style) as f32
            }
        },
    );
    let y_start = if center_y && wrapped.len() <= 1 {
        ((content_h - lh_f * (wrapped.len() as f32)) * 0.5).max(0.0)
    } else {
        0.0
    };
    let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), scale.max(1e-3));
    let color_rgba = [r, g, b, a];

    for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
        let full_line: std::borrow::Cow<'_, str> = if *has_ell {
            std::borrow::Cow::Owned(format!("{line}…"))
        } else {
            std::borrow::Cow::Borrowed(line.as_str())
        };
        if full_line.is_empty() {
            continue;
        }
        let align_str = if matches!(text_align, 1 | 2) {
            full_line.trim_end_matches(' ')
        } else {
            full_line.as_ref()
        };
        let paint_str = crate::fonts::line_paint_slice(full_line.as_ref(), text_align, *has_ell, preserve_spaces, rtl);
        let line_w = if align_str.is_empty() {
            0.0
        } else if rtl {
            let align_u16: Vec<u16> = align_str.encode_utf16().collect();
            backend
                .shape_directed(
                    &align_u16,
                    &[bake_text::ShapeRun {
                        range: 0..align_u16.len(),
                        style: &style,
                    }],
                    true,
                )
                .advances
                .iter()
                .sum::<f64>() as f32
        } else {
            bake_text::single_line_width(backend, align_str, &style) as f32
        };
        let x_off = match text_align {
            1 => ((content_w - line_w) * 0.5).max(0.0),
            2 => (content_w - line_w).max(0.0),
            _ => 0.0,
        };
        let x_pos = content_x + x_off;
        let y_pos = content_y + y_start + lh_f * (idx as f32);
        let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        let utf16: Vec<u16> = paint_str.encode_utf16().collect();
        if utf16.is_empty() {
            continue;
        }
        let shaped = backend.shape_directed(
            &utf16,
            &[bake_text::ShapeRun {
                range: 0..utf16.len(),
                style: &style,
            }],
            rtl,
        );
        if let Some(masks) = backend.glyph_mask(
            &shaped.paragraph,
            (f64::from(x_pos) * s, f64::from(target_baseline) * s),
            s,
            color_rgba,
        ) {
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bake_text_backend_glyph_mask_blits_onto_backdrop_canvas() {
        struct MockMaskBackend;
        impl bake_text::TextBackend for MockMaskBackend {
            fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
                let s = style.font_size;
                bake_text::FontMetrics {
                    ascent: (0.8 * s).round(),
                    descent: (0.2 * s).round(),
                    leading: 0.0,
                    normal_line_height: s.round(),
                    space_advance: 0.5 * s,
                }
            }

            fn shape(&self, text: &[u16], _runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
                bake_text::Shaped {
                    advances: vec![8.0; text.len()],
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
                _color: [f64; 4],
            ) -> Option<Vec<bake_text::GlyphMask>> {
                Some(vec![bake_text::GlyphMask {
                    left: origin.0.round() as i32,
                    top: origin.1.round() as i32 - 4,
                    width: 4,
                    height: 4,
                    coverage: vec![255u8; 16],
                }])
            }
        }

        let mut canvas = BackdropCanvas::new(0, 0, 32, 32, 0xFFFF_FFFF);
        let sc = canvas.full_scissor();
        composite_text_with_bake_text(
            &mut canvas,
            &MockMaskBackend,
            "Hi",
            &["system-ui".to_owned()],
            10.0,
            400,
            false,
            false,
            false,
            10.0,
            0,
            0,
            false,
            false,
            false,
            0,
            false,
            0,
            0.0,
            4.0,
            6.0,
            24.0,
            12.0,
            false,
            0xFF00_0000,
            1.0,
            1.0,
            sc,
        );
        // Baseline = y(6) + ascent(8) = 14 -> mask covers x=[4..8), y=[10..14).
        let dark_off = (11 * 32 + 5) * 4;
        assert_eq!(
            canvas.rgba[dark_off], 0,
            "expected black glyph pixel inside mask"
        );
        let bg_off = (1 * 32 + 1) * 4;
        assert_eq!(
            canvas.rgba[bg_off], 255,
            "expected untouched white backdrop pixel"
        );
    }

    #[test]
    fn bake_text_backend_backdrop_forwards_rtl_and_trims_trailing_spaces() {
        use std::sync::Mutex;

        struct RecordingRtlBackend {
            calls: Mutex<Vec<(String, bool)>>,
        }
        impl bake_text::TextBackend for RecordingRtlBackend {
            fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
                bake_text::FontMetrics {
                    ascent: (0.8 * style.font_size).round(),
                    descent: (0.2 * style.font_size).round(),
                    leading: 0.0,
                    normal_line_height: style.font_size.round(),
                    space_advance: 4.0,
                }
            }
            fn shape(&self, text: &[u16], runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
                self.shape_directed(text, runs, false)
            }
            fn shape_directed(
                &self,
                text: &[u16],
                _runs: &[bake_text::ShapeRun<'_>],
                rtl: bool,
            ) -> bake_text::Shaped {
                let s = String::from_utf16_lossy(text);
                self.calls.lock().unwrap().push((s, rtl));
                bake_text::Shaped {
                    advances: vec![6.0; text.len()],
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
                origin: (f64, f64),
                _: f64,
                _: [f64; 4],
            ) -> Option<Vec<bake_text::GlyphMask>> {
                Some(vec![bake_text::GlyphMask {
                    left: origin.0.round() as i32,
                    top: origin.1.round() as i32 - 4,
                    width: 4,
                    height: 4,
                    coverage: vec![255u8; 16],
                }])
            }
        }

        let backend = RecordingRtlBackend {
            calls: Mutex::new(Vec::new()),
        };
        let mut canvas = BackdropCanvas::new(0, 0, 64, 32, 0xFFFF_FFFF);
        let sc = canvas.full_scissor();
        composite_text_with_bake_text(
            &mut canvas,
            &backend,
            "שלום ",
            &["system-ui".to_owned()],
            10.0,
            400,
            false,
            false,
            false,
            10.0,
            2, // right-aligned (RTL start)
            0,
            false,
            true, // preserve_spaces so trailing space reaches paint
            false,
            0,
            true, // rtl
            0,    // font_variant_numeric
            0.0,
            0.0,
            4.0,
            48.0,
            12.0,
            false,
            0xFF00_0000,
            1.0,
            1.0,
            sc,
        );
        let calls = backend.calls.lock().unwrap();
        assert_eq!(
            *calls,
            vec![
                ("שלום ".to_owned(), true),
                ("שלום".to_owned(), true),
                ("שלום".to_owned(), true),
            ],
            "expected wrapping, alignment measure, and paint calls to forward rtl=true with trimmed align/paint slices",
        );
    }
}
