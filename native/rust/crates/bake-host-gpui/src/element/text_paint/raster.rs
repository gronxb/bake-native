//! Rasterize custom faces and DirectWrite lines, including shadows and decorations.
use super::{TextPaintParams, argb_to_hsla, paint_underline_quad, spaced_width};
use crate::element::box_paint::paint_with_opacity;
use crate::images::SvgImageCache;
use crate::text_shadows::{ShadowedText, TextMask};
use gpui::{App, BorderStyle, Bounds, Corners, Edges, Pixels, Window, point, px, quad, size};
use std::cell::RefCell;
use std::rc::Rc;

#[allow(clippy::too_many_arguments)]
pub(super) fn paint_custom_face_text(
    p: &TextPaintParams<'_>,
    text_bounds: Bounds<Pixels>,
    content_w: f32,
    content_h: f32,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) -> u32 {
    let scale = window.scale_factor();
    let s = f64::from(scale).max(1.0);
    let (font_asc, font_desc, natural_lh) = app_fonts
        .borrow_mut()
        .line_metrics(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
        .unwrap_or((p.font_size * 0.8, p.font_size * 0.2, p.font_size * 1.2));
    let lh_f = if p.line_height > 0.0 { p.line_height } else { natural_lh };
    let lh = px(lh_f);
    let ls = p.letter_spacing;
    let advance = |text: &str| {
        if text.is_empty() {
            return 0.;
        }
        app_fonts.borrow_mut().measure_line_width_directed(
            text, p.font_family, p.default_font, p.font_size, p.font_weight,
            p.italic, p.rtl, p.font_variant_numeric,
        ).unwrap_or(0.)
    };
    let measure = |text: &str| spaced_width(text, advance(text), ls);
    let ellipsis_width = || app_fonts.borrow_mut()
        .ellipsis_width(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
        .unwrap_or(0.);
    let wrapped = if p.inserted_ellipsis {
        // An empty line with an ellipsis: drawn with the glyph the core measured.
        vec![(String::new(), true)]
    } else if p.part.is_some() {
        vec![(p.text.to_owned(), false)]
    } else {
        p.line_rule().lines(p.text, [content_w, content_h], lh_f, advance, ellipsis_width)
    };
    // The line of the whole word starts left of the piece.
    let word_x = p.part.map_or(0.0, |part| {
        crate::joined_word::word_offset(p.text, part, content_w, ls, p.rtl, advance)
    });
    let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
    let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
    let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
    let smooth_u8 = match p.smoothing {
        bake_css::CssFontSmoothing::Auto => 0,
        bake_css::CssFontSmoothing::Antialiased => 1,
        bake_css::CssFontSmoothing::SubpixelAntialiased => 2,
        bake_css::CssFontSmoothing::None => 3,
    };
    let colors = p.rec.text_colors(p.color_argb);
    let (eff_argb, eff_opacity) = (colors.paint, colors.opacity);
    for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
        if line.is_empty() && !*has_ell {
            p.keep_line(svg_cache, "", false, 0.0);
            continue;
        }
        let align_str = if !*has_ell && (matches!(p.text_align, 1 | 2) || (p.rtl && !p.preserve_spaces)) {
            line.trim_end_matches(' ')
        } else {
            line.as_str()
        };
        let paint_str = crate::fonts::line_paint_slice(line.as_str(), p.text_align, *has_ell, p.preserve_spaces, p.rtl);
        let line_w = if p.part.is_some() {
            content_w
        } else {
            measure(align_str) + if *has_ell { ellipsis_width() } else { 0. }
        };
        let x_off = match p.text_align {
            1 => ((content_w - line_w) * 0.5).max(0.0),
            2 => (content_w - line_w).max(0.0),
            _ => 0.0,
        };
        p.keep_line(svg_cache, paint_str, *has_ell, x_off);
        let line_x = f32::from(text_bounds.origin.x) + x_off;
        let x_pos = line_x + word_x;
        let y_pos = f32::from(text_bounds.origin.y + lh * (idx as f32));
        let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
        let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
        let raster_line = |argb, mask_argb| app_fonts.borrow_mut().raster_line(
            crate::fonts::LineText { text: paint_str, part: p.part.cloned() }, *has_ell, p.font_family, p.default_font, p.font_size, p.font_weight,
            p.italic, p.font_synthesis_weight, p.font_synthesis_style, argb, mask_argb,
            p.smoothing, scale, quarter_x, ls, p.rtl, p.font_variant_numeric,
        );
        let key = crate::fonts::FontLineKey {
            text: paint_str.to_owned(),
            has_ell: *has_ell,
            families: p.font_family.as_ref().clone(),
            font_size_bits: p.font_size.to_bits(),
            weight: p.font_weight,
            italic: p.italic,
            font_synthesis_weight: p.font_synthesis_weight,
            font_synthesis_style: p.font_synthesis_style,
            argb: eff_argb,
            mask_argb: colors.ink,
            smoothing: smooth_u8,
            scale_bits: scale.to_bits(),
            quarter_x,
            letter_spacing_bits: ls.to_bits(),
            rtl: p.rtl,
            font_variant_numeric: p.font_variant_numeric,
            part: p.part.cloned(),
        };
        for shadow in p.rec.css_effects.text_shadow.iter().rev() {
            let shadow_mask_argb = if shadow.blur > 0.0 {
                p.color_argb
            } else {
                let sr = (shadow.color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
                let sg = (shadow.color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
                let sb = (shadow.color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
                0xFF00_0000 | (sr << 16) | (sg << 8) | sb
            };
            let text = ShadowedText::Line(crate::fonts::FontLineKey {
                argb: 0xFFFF_FFFF,
                mask_argb: shadow_mask_argb,
                ..key.clone()
            });
            let shadow = svg_cache
                .borrow_mut()
                .text_shadows
                .get(text, std::slice::from_ref(shadow), scale, || {
                    // macOS makes the edges of a shadow as strong as those of white letters.
                    let ink = if cfg!(target_os = "macos") { 0xFFFF_FFFF } else { shadow_mask_argb };
                    let line = raster_line(0xFFFF_FFFF, ink)?;
                    Some(TextMask {
                        alpha: line.image.pixels().map(|pixel| pixel[3]).collect(),
                        size: [line.image.width(), line.image.height()],
                        offset: [line.offset_x, line.offset_y],
                    })
                });
            if let Some(shadow) = shadow {
                let min_x = (x_snapped.floor() + shadow.mask_offset[0] * scale).round() as i32;
                let min_y = ((target_baseline + shadow.mask_offset[1]) * scale).round() as i32;
                let s_bounds = Bounds {
                    origin: point(
                        px((min_x + shadow.offset[0]) as f32 / scale),
                        px((min_y + shadow.offset[1]) as f32 / scale),
                    ),
                    size: size(px(shadow.size[0] as f32 / scale), px(shadow.size[1] as f32 / scale)),
                };
                paint_with_opacity(eff_opacity, s_bounds, window, cx, |window, _cx| {
                    let _ = window.paint_image(s_bounds, Corners::all(px(0.0)), shadow.image, 0, false);
                });
            }
        }
        if let Some((img, ox, oy, iw, ih, _, _, _)) =
            svg_cache.borrow_mut().get_or_raster_font_line(p.rec.node_ptr, key, || {
                raster_line(eff_argb, colors.ink)
            })
        {
            let img_bounds = Bounds {
                origin: point(
                    px(x_snapped.floor() / scale + ox),
                    px(target_baseline + oy),
                ),
                size: size(px(iw), px(ih)),
            };
            paint_with_opacity(eff_opacity, img_bounds, window, cx, |window, _cx| {
                let _ = window.paint_image(img_bounds, Corners::all(px(0.0)), img, 0, false);
            });
        }
        if (p.text_decoration & 3) != 0 && line_w > 0.5 {
            let deco_color = argb_to_hsla(eff_argb, eff_opacity);
            if (p.text_decoration & 1) != 0 {
                paint_underline_quad(
                    window,
                    line_x,
                    target_baseline,
                    line_w,
                    p.font_size,
                    p.underline_offset,
                    deco_color,
                );
            }
            if (p.text_decoration & 2) != 0 {
                let thickness = (1.0 / scale).max(1.0);
                let sy = target_baseline - asc_r * 0.35;
                window.paint_quad(quad(
                    Bounds::new(point(px(line_x), px(sy)), size(px(line_w), px(thickness))),
                    Corners::all(px(0.0)),
                    deco_color,
                    Edges::all(px(0.0)),
                    gpui::transparent_black(),
                    BorderStyle::Solid,
                ));
            }
        }
    }
    wrapped.len() as u32
}
