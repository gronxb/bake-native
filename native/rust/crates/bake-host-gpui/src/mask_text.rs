//! Thin GPUI adapter for masked `PaintContent::Text` compositing (`<span>`, `<p>`, `<Text>`).
//!
//! Pure geometry, downscaling, decoration rect math, cache-key hashing, and shadow/mask/opacity
//! pixel compositing live in [`crate::mask_text_logic`].

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

use bake_core::paint_effects::mask_layout_spec;
use bake_core::tags::Tag;
#[cfg(target_os = "macos")]
use gpui::{FontStyle, FontWeight, SharedString, TextRun};
use gpui::{Bounds, Corners, Pixels, Point, RenderImage, Window, px};
use smallvec::smallvec;

use crate::backdrop::{BackdropCanvas, composite_record_text};
#[cfg(target_os = "macos")]
use crate::element::{argb_to_hsla, blink_aligned_paint_y, font_weight_for_gpui_family};
use crate::fonts::AppFontRegistry;
use crate::host::wrap_text_lines_styled;
use crate::images::{SvgImageCache, straight_bgra};
use crate::mask::{build_alpha_mask, hash_mask_alpha_key};
use crate::mask_text_logic::{
    composite_masked_text_layers, compute_decoration_rects, compute_masked_text_canvas_metrics,
    hash_masked_text_key, make_unmodulated_text_record, resolve_masked_text_color_and_opacity,
};
use crate::scene::{PaintContent, PaintRecord};

#[allow(clippy::too_many_arguments)]
fn composite_text_decorations(
    canvas: &mut BackdropCanvas,
    rec: &PaintRecord,
    color_argb: u32,
    opacity: f32,
    eff_scale: f32,
    scissor: [i32; 4],
    default_font: Option<&str>,
    single_face_font: bool,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    window: &mut Window,
) {
    let PaintContent::Text {
        text,
        font_size,
        font_family,
        font_weight,
        italic,
        line_height,
        text_align,
        max_lines,
        ellipsis,
        preserve_spaces,
        nowrap,
        word_break,
        rtl,
        text_decoration,
        font_variant_numeric,
        underline_offset,
        letter_spacing,
        insets,
        ..
    } = &rec.content
    else {
        return;
    };
    if (*text_decoration & 3) == 0 || text.is_empty() || opacity <= 0.001 {
        return;
    }
    let content_x = rec.bounds.x + insets[3];
    let content_y = rec.bounds.y + insets[0];
    let content_w = (rec.bounds.w - insets[3] - insets[1]).max(0.0);
    let content_h = (rec.bounds.h - insets[0] - insets[2]).max(0.0);
    if content_w <= 0.5 || content_h <= 0.5 {
        return;
    }

    let center_y = matches!(rec.tag, Tag::Button | Tag::Td | Tag::Th);
    let ls = *letter_spacing;
    let has_ls = ls.abs() > 0.01;
    let s = f64::from(eff_scale).max(1e-3);

    #[cfg(target_os = "macos")]
    {
        let use_custom = app_fonts
            .borrow()
            .should_use_custom_faces(font_family, default_font, Some(text), *rtl);
        if !use_custom {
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
            font.features =
                crate::fonts::font_variant_numeric_to_gpui_features(*font_variant_numeric);
            let fid = window.text_system().resolve_font(&font);
            let asc: f32 = f32::from(window.text_system().ascent(fid, px(*font_size))).abs();
            let desc: f32 = f32::from(window.text_system().descent(fid, px(*font_size))).abs();
            let natural_lh = (bake_text::round_device(f64::from(asc), s)
                + bake_text::round_device(f64::from(desc), s))
            .max(1.0) as f32;
            let lh_f = if *line_height > 0.0 {
                *line_height
            } else {
                natural_lh
            };
            let color = argb_to_hsla(color_argb, opacity);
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

            let mut fill_line = |line_str: &str, has_ell: bool, y_f: f32, window: &mut Window| {
                if line_str.is_empty() && !has_ell {
                    return;
                }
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
                let line_w = align_w + ell_w;
                let extra_w = (content_w - line_w).max(0.0);
                let x_off = match *text_align {
                    1 => extra_w * 0.5,
                    2 => extra_w,
                    _ => 0.0,
                };
                let draw_y = blink_aligned_paint_y(
                    y_f,
                    lh_f,
                    asc,
                    desc,
                    f32::from(shaped.ascent),
                    f32::from(shaped.descent),
                    eff_scale,
                );
                let baseline_y =
                    draw_y + (lh_f + f32::from(shaped.ascent) - f32::from(shaped.descent)) * 0.5;
                for rect in compute_decoration_rects(
                    content_x + x_off,
                    line_w,
                    baseline_y,
                    asc,
                    *font_size,
                    *text_decoration,
                    *underline_offset,
                    eff_scale,
                ) {
                    canvas.fill_rect(
                        rect[0],
                        rect[1],
                        rect[2],
                        rect[3],
                        color_argb,
                        opacity,
                        scissor,
                    );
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
            if fits_single {
                let y_off = if center_y {
                    (content_h - lh_f) * 0.5
                } else {
                    0.0
                };
                fill_line(text, false, content_y + y_off, window);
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
                    fill_line(
                        line,
                        *has_ell,
                        content_y + y_start + lh_f * (idx as f32),
                        window,
                    );
                }
            }
            return;
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (single_face_font, window);

    let (font_asc, font_desc, natural_lh) = app_fonts
        .borrow_mut()
        .line_metrics(font_family, default_font, *font_size, *font_weight, *italic)
        .unwrap_or((*font_size * 0.8, *font_size * 0.2, *font_size * 1.2));
    let lh_f = if *line_height > 0.0 {
        *line_height
    } else {
        natural_lh
    };
    let measure_seg = |seg: &str| -> f32 {
        if seg.is_empty() {
            return 0.0;
        }
        if *ellipsis && seg == "…" {
            return app_fonts
                .borrow_mut()
                .ellipsis_width(font_family, default_font, *font_size, *font_weight, *italic)
                .unwrap_or(0.0);
        }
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
        if has_ls {
            (base + ls * (seg.chars().count() as f32)).max(0.0)
        } else {
            base
        }
    };
    let wrapped = wrap_text_lines_styled(
        text,
        content_w,
        *max_lines,
        *ellipsis,
        *preserve_spaces,
        *nowrap,
        *word_break,
        measure_seg,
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
        if line.is_empty() && !*has_ell {
            continue;
        }
        let align_str =
            if !*has_ell && (matches!(*text_align, 1 | 2) || (*rtl && !*preserve_spaces)) {
                line.trim_end_matches(' ')
            } else {
                line.as_str()
            };
        let mut line_w = measure_seg(align_str);
        if *has_ell {
            line_w += app_fonts
                .borrow_mut()
                .ellipsis_width(font_family, default_font, *font_size, *font_weight, *italic)
                .unwrap_or(0.0);
        }
        let x_off = match *text_align {
            1 => ((content_w - line_w) * 0.5).max(0.0),
            2 => (content_w - line_w).max(0.0),
            _ => 0.0,
        };
        let y_pos = content_y + y_start + lh_f * (idx as f32);
        let baseline_y = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        for rect in compute_decoration_rects(
            content_x + x_off,
            line_w,
            baseline_y,
            asc_r,
            *font_size,
            *text_decoration,
            *underline_offset,
            eff_scale,
        ) {
            canvas.fill_rect(
                rect[0],
                rect[1],
                rect[2],
                rect[3],
                color_argb,
                opacity,
                scissor,
            );
        }
    }
}

/// Paints text content of a `PaintContent::Text` node (such as a text-bearing `<span>`) modulated
/// by its active CSS `mask-image` alpha mask, including `text-decoration` and `text-shadow`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_masked_text_content(
    rec: &PaintRecord,
    origin: Point<Pixels>,
    content_bounds: Bounds<Pixels>,
    box_bounds: Bounds<Pixels>,
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
) {
    let PaintContent::Text { color_argb, .. } = &rec.content else {
        return;
    };
    let (eff_argb, eff_opacity) = resolve_masked_text_color_and_opacity(rec, *color_argb);
    if eff_opacity <= 0.001 {
        return;
    }
    let fx_src = if rec.subpixel_transform {
        content_bounds
    } else {
        box_bounds
    };
    let bw: f32 = fx_src.size.width.into();
    let bh: f32 = fx_src.size.height.into();
    let Some(metrics) = compute_masked_text_canvas_metrics(
        fx_src.origin.x.into(),
        fx_src.origin.y.into(),
        origin.x.into(),
        origin.y.into(),
        bw,
        bh,
        window.scale_factor(),
    ) else {
        return;
    };

    let mask = &rec.css_background.mask;
    let layout_spec = mask_layout_spec(mask);
    let media = if mask.has_gradient() {
        None
    } else {
        let Some(url) = mask.url() else { return };
        match svg_cache
            .borrow_mut()
            .media_for_paint(&url, || window.request_animation_frame())
        {
            Some(decoded) => Some(decoded),
            None => return,
        }
    };

    let alpha_key = hash_mask_alpha_key(
        metrics.pw,
        metrics.ph,
        metrics.eff_scale,
        mask,
        &layout_spec,
    );
    let alpha_mask = {
        let mut cache = svg_cache.borrow_mut();
        cache.masks.get_or_insert_alpha(alpha_key, || {
            build_alpha_mask(
                bw,
                bh,
                metrics.pw,
                metrics.ph,
                metrics.eff_scale,
                mask,
                &layout_spec,
                media.as_ref(),
            )
        })
    };
    let Some(alpha_mask) = alpha_mask else { return };

    let text_key = hash_masked_text_key(
        alpha_key,
        rec,
        metrics,
        default_font,
        single_face_font,
        ellipsis_cmap_glyph,
    );
    let cached = svg_cache.borrow_mut().masks.get_cached_image(text_key);
    let image = if let Some(hit) = cached {
        Some(hit)
    } else {
        let fg_rec = make_unmodulated_text_record(rec, None);
        let mut fg_canvas = BackdropCanvas::new(metrics.x0, metrics.y0, metrics.pw, metrics.ph, 0);
        let scissor = fg_canvas.full_scissor();
        composite_record_text(
            &mut fg_canvas,
            &fg_rec,
            origin,
            metrics.eff_scale,
            scissor,
            default_font,
            single_face_font,
            ellipsis_cmap_glyph,
            app_fonts,
            svg_cache,
            window,
        );
        composite_text_decorations(
            &mut fg_canvas,
            &fg_rec,
            eff_argb,
            1.0,
            metrics.eff_scale,
            scissor,
            default_font,
            single_face_font,
            app_fonts,
            window,
        );

        let shadow_coverage = if rec.css_effects.text_shadow.is_empty() {
            None
        } else {
            let cov_rec = make_unmodulated_text_record(rec, Some(0xFFFF_FFFF));
            let mut cov_canvas =
                BackdropCanvas::new(metrics.x0, metrics.y0, metrics.pw, metrics.ph, 0);
            composite_record_text(
                &mut cov_canvas,
                &cov_rec,
                origin,
                metrics.eff_scale,
                scissor,
                default_font,
                single_face_font,
                ellipsis_cmap_glyph,
                app_fonts,
                svg_cache,
                window,
            );
            composite_text_decorations(
                &mut cov_canvas,
                &cov_rec,
                0xFFFF_FFFF,
                1.0,
                metrics.eff_scale,
                scissor,
                default_font,
                single_face_font,
                app_fonts,
                window,
            );
            Some(cov_canvas.rgba.chunks_exact(4).map(|p| p[3]).collect::<Vec<u8>>())
        };

        let masked_rgba = composite_masked_text_layers(
            fg_canvas,
            shadow_coverage.as_deref(),
            &rec.css_effects.text_shadow,
            metrics.eff_scale,
            &alpha_mask,
            eff_opacity,
        );
        let bgra = straight_bgra(masked_rgba);
        image::RgbaImage::from_raw(metrics.pw, metrics.ph, bgra).map(|pixels| {
            let img = Arc::new(RenderImage::new(smallvec![image::Frame::new(pixels)]));
            svg_cache
                .borrow_mut()
                .masks
                .insert_image(text_key, img, window)
        })
    };
    if let Some(img) = image {
        let _ = window.paint_image(fx_src, Corners::all(px(0.0)), img, 0, false);
    }
}
