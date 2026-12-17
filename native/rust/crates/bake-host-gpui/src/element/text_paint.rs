//! Text painting for `BakeGpuiRootElement`: both the custom-face / `bake-text` rasterization
//! pipeline (Windows DirectWrite + macOS `@font-face` / RTL) and the GPUI text-system pipeline.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{
    App, BorderStyle, Bounds, Corners, Edges, FontStyle, FontWeight, Hsla, Pixels, SharedString,
    StrikethroughStyle, TextRun, Window, point, px, quad, size,
};

use crate::host::wrap_text_lines_styled;
use crate::images::SvgImageCache;
use crate::scene::PaintRecord;

use super::box_paint::paint_with_opacity;
use super::geometry::{
    argb_to_hsla, blink_aligned_paint_y, font_weight_for_gpui_family, inset_bounds,
    letter_spaced_glyph_x, light_on_dark_gamma_boost, preblend_argb_over_backdrop, raw_glyph_id,
};

pub(super) struct TextPaintParams<'a> {
    pub rec: &'a PaintRecord,
    pub bounds: Bounds<Pixels>,
    pub text: &'a str,
    pub color_argb: u32,
    pub font_size: f32,
    pub font_family: &'a std::sync::Arc<Vec<String>>,
    pub font_weight: u16,
    pub font_synthesis_weight: bool,
    pub font_synthesis_style: bool,
    pub smoothing: bake_css::CssFontSmoothing,
    pub italic: bool,
    pub line_height: f32,
    pub text_align: u8,
    pub max_lines: u8,
    pub ellipsis: bool,
    pub preserve_spaces: bool,
    pub nowrap: bool,
    pub word_break: u8,
    pub rtl: bool,
    pub bg_argb: u32,
    pub text_decoration: u8,
    pub font_variant_numeric: u8,
    pub underline_offset: Option<f32>,
    pub letter_spacing: f32,
    pub insets: [f32; 4],
    pub default_font: Option<&'a str>,
    pub single_face_font: bool,
    pub ellipsis_cmap_glyph: Option<u32>,
}

/// Paint a Chromium-exact snapped underline quad at `compute_underline_rect(baseline_y, font_size, underline_offset)`.
fn paint_underline_quad(
    window: &mut Window,
    x: f32,
    baseline_y: f32,
    width: f32,
    font_size: f32,
    underline_offset: Option<f32>,
    color: Hsla,
) {
    if width <= 0.5 {
        return;
    }
    let (uy, ul_h) = bake_core::text_extras::compute_underline_rect(baseline_y, font_size, underline_offset);
    window.paint_quad(quad(
        Bounds::new(point(px(x), px(uy)), size(px(width), px(ul_h))),
        Corners::all(px(0.0)),
        color,
        Edges::all(px(0.0)),
        gpui::transparent_black(),
        BorderStyle::Solid,
    ));
}

pub(super) fn paint_text_content(
    p: &TextPaintParams<'_>,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    if p.text.is_empty() {
        return;
    }
    let text_bounds = inset_bounds(p.bounds, p.insets);
    let content_w: f32 = text_bounds.size.width.into();
    let content_h: f32 = text_bounds.size.height.into();
    if content_w <= 0.5 || content_h <= 0.5 {
        return;
    }
    let use_bake_text_win = cfg!(target_os = "windows") && bake_text::TextSystem::installed().is_some();
    let use_custom_faces = use_bake_text_win
        || (cfg!(target_os = "macos")
            && app_fonts
                .borrow()
                .should_use_custom_faces(p.font_family, p.default_font, Some(p.text), p.rtl));

    if use_custom_faces {
        paint_custom_face_text(p, text_bounds, content_w, content_h, app_fonts, svg_cache, window, cx);
    } else {
        paint_gpui_text(p, text_bounds, content_w, content_h, svg_cache, window, cx);
    }
}

#[allow(clippy::too_many_arguments)]
fn paint_custom_face_text(
    p: &TextPaintParams<'_>,
    text_bounds: Bounds<Pixels>,
    content_w: f32,
    content_h: f32,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let scale = window.scale_factor();
    let s = f64::from(scale).max(1.0);
    let (font_asc, font_desc, natural_lh) = app_fonts
        .borrow_mut()
        .line_metrics(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
        .unwrap_or((p.font_size * 0.8, p.font_size * 0.2, p.font_size * 1.2));
    let lh_f = if p.line_height > 0.0 { p.line_height } else { natural_lh };
    let lh = px(lh_f);
    let ls = p.letter_spacing;
    let has_ls = ls.abs() > 0.01;
    let single_w = if !p.text.contains('\n') {
        let base = app_fonts
            .borrow_mut()
            .measure_line_width_directed(
                p.text,
                p.font_family,
                p.default_font,
                p.font_size,
                p.font_weight,
                p.italic,
                p.rtl,
                p.font_variant_numeric,
            )
            .unwrap_or(0.0);
        if has_ls {
            (base + ls * (p.text.chars().count() as f32)).max(0.0)
        } else {
            base
        }
    } else {
        f32::INFINITY
    };
    let fits_single = !p.text.contains('\n')
        && !p.ellipsis
        && (content_w <= 0.0
            || single_w <= content_w
            || (p.max_lines != 1 && content_h <= lh_f * 1.65 && single_w <= content_w + 8.0));
    let wrapped = if fits_single {
        vec![(p.text.to_owned(), false)]
    } else {
        wrap_text_lines_styled(
            p.text,
            content_w,
            p.max_lines,
            p.ellipsis,
            p.preserve_spaces,
            p.nowrap,
            p.word_break,
            |seg| {
                if seg.is_empty() {
                    return 0.0;
                }
                if p.ellipsis && seg == "…" {
                    return app_fonts
                        .borrow_mut()
                        .ellipsis_width(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
                        .unwrap_or(0.0);
                }
                let base = app_fonts
                    .borrow_mut()
                    .measure_line_width_directed(
                        seg,
                        p.font_family,
                        p.default_font,
                        p.font_size,
                        p.font_weight,
                        p.italic,
                        p.rtl,
                        p.font_variant_numeric,
                    )
                    .unwrap_or(0.0);
                if has_ls {
                    (base + ls * (seg.chars().count() as f32)).max(0.0)
                } else {
                    base
                }
            },
        )
    };
    let center_y = matches!(
        p.rec.tag,
        bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
    );
    let total_h = lh * (wrapped.len() as f32);
    let y_start = if center_y && wrapped.len() <= 1 {
        ((text_bounds.size.height - total_h) * 0.5).max(px(0.0))
    } else {
        px(0.0)
    };
    let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
    let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
    let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
    let smooth_u8 = match p.smoothing {
        bake_css::CssFontSmoothing::Auto => 0,
        bake_css::CssFontSmoothing::Antialiased => 1,
        bake_css::CssFontSmoothing::SubpixelAntialiased => 2,
        bake_css::CssFontSmoothing::None => 3,
    };
    let own_bg_painted = ((p.rec.bg_argb >> 24) & 0xFF) > 0;
    let eff_argb = if let Some(grp) = p
        .rec
        .opacity_group
        .filter(|_| p.rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        preblend_argb_over_backdrop(p.color_argb, grp.backdrop_argb, grp.group_opacity)
    } else {
        p.color_argb
    };
    let eff_opacity = if let Some(grp) = p
        .rec
        .opacity_group
        .filter(|_| p.rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        grp.inner_opacity
    } else {
        p.rec.opacity
    };
    for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
        if line.is_empty() && !*has_ell {
            continue;
        }
        let align_str = if !*has_ell && (matches!(p.text_align, 1 | 2) || (p.rtl && !p.preserve_spaces)) {
            line.trim_end_matches(' ')
        } else {
            line.as_str()
        };
        let paint_str = crate::fonts::line_paint_slice(line.as_str(), p.text_align, *has_ell, p.preserve_spaces, p.rtl);
        let base_line_w = if align_str.is_empty() {
            0.0
        } else {
            app_fonts
                .borrow_mut()
                .measure_line_width_directed(
                    align_str,
                    p.font_family,
                    p.default_font,
                    p.font_size,
                    p.font_weight,
                    p.italic,
                    p.rtl,
                    p.font_variant_numeric,
                )
                .unwrap_or(0.0)
        };
        let ell_w = if *has_ell {
            app_fonts
                .borrow_mut()
                .ellipsis_width(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
                .unwrap_or(0.0)
        } else {
            0.0
        };
        let line_w = (if has_ls {
            (base_line_w + ls * (align_str.chars().count() as f32)).max(0.0)
        } else {
            base_line_w
        }) + ell_w;
        let x_off = match p.text_align {
            1 => ((content_w - line_w) * 0.5).max(0.0),
            2 => (content_w - line_w).max(0.0),
            _ => 0.0,
        };
        let x_pos = f32::from(text_bounds.origin.x) + x_off;
        let y_pos = f32::from(text_bounds.origin.y + y_start + lh * (idx as f32));
        let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
        let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
        if !p.rec.css_effects.text_shadow.is_empty() {
            for shadow in p.rec.css_effects.text_shadow.iter().rev() {
                let shadow_mask_argb = if shadow.blur > 0.0 {
                    p.color_argb
                } else {
                    let sr = (shadow.color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
                    let sg = (shadow.color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
                    let sb = (shadow.color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
                    0xFF00_0000 | (sr << 16) | (sg << 8) | sb
                };
                if let Some(rl) = app_fonts.borrow_mut().raster_line(
                    paint_str,
                    *has_ell,
                    p.font_family,
                    p.default_font,
                    p.font_size,
                    p.font_weight,
                    p.italic,
                    p.font_synthesis_weight,
                    p.font_synthesis_style,
                    0xFFFF_FFFF,
                    shadow_mask_argb,
                    p.smoothing,
                    scale,
                    quarter_x,
                    ls,
                    p.rtl,
                    p.font_variant_numeric,
                ) {
                    let cw = rl.image.width();
                    let ch = rl.image.height();
                    let combined: Vec<u8> = rl.image.pixels().map(|px_v| px_v[3]).collect();
                    if let Some((simg, ox, oy)) = crate::effects::raster_text_shadows(
                        &combined,
                        cw,
                        ch,
                        std::slice::from_ref(shadow),
                        scale,
                    ) {
                        let sw = simg.width() as f32 / scale;
                        let sh = simg.height() as f32 / scale;
                        let render_img = std::sync::Arc::new(gpui::RenderImage::new(
                            smallvec::smallvec![image::Frame::new(simg)],
                        ));
                        let min_x = (x_snapped.floor() + rl.offset_x * scale).round() as i32;
                        let min_y = ((target_baseline + rl.offset_y) * scale).round() as i32;
                        let s_bounds = Bounds {
                            origin: point(
                                px((min_x + ox) as f32 / scale),
                                px((min_y + oy) as f32 / scale),
                            ),
                            size: size(px(sw), px(sh)),
                        };
                        paint_with_opacity(eff_opacity, s_bounds, window, cx, |window, _cx| {
                            let _ = window.paint_image(
                                s_bounds,
                                Corners::all(px(0.0)),
                                render_img,
                                0,
                                false,
                            );
                        });
                    }
                }
            }
        }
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
            mask_argb: p.color_argb,
            smoothing: smooth_u8,
            scale_bits: scale.to_bits(),
            quarter_x,
            letter_spacing_bits: ls.to_bits(),
            rtl: p.rtl,
            font_variant_numeric: p.font_variant_numeric,
        };
        if let Some((img, ox, oy, iw, ih, _, _, _)) =
            svg_cache.borrow_mut().get_or_raster_font_line(key, || {
                app_fonts.borrow_mut().raster_line(
                    paint_str,
                    *has_ell,
                    p.font_family,
                    p.default_font,
                    p.font_size,
                    p.font_weight,
                    p.italic,
                    p.font_synthesis_weight,
                    p.font_synthesis_style,
                    eff_argb,
                    p.color_argb,
                    p.smoothing,
                    scale,
                    quarter_x,
                    ls,
                    p.rtl,
                    p.font_variant_numeric,
                )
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
                    x_pos,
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
                    Bounds::new(point(px(x_pos), px(sy)), size(px(line_w), px(thickness))),
                    Corners::all(px(0.0)),
                    deco_color,
                    Edges::all(px(0.0)),
                    gpui::transparent_black(),
                    BorderStyle::Solid,
                ));
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn paint_gpui_text(
    p: &TextPaintParams<'_>,
    text_bounds: Bounds<Pixels>,
    content_w: f32,
    content_h: f32,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let own_bg_painted = ((p.rec.bg_argb >> 24) & 0xFF) > 0;
    let (color, eff_fg_argb, eff_bg_argb) =
        if let Some(grp) = p.rec.opacity_group.filter(|_| p.rec.opacity_group_has_ancestor_bg || own_bg_painted) {
            let fg = preblend_argb_over_backdrop(p.color_argb, grp.backdrop_argb, grp.group_opacity);
            let bg = preblend_argb_over_backdrop(p.bg_argb, grp.backdrop_argb, grp.group_opacity);
            (argb_to_hsla(fg, grp.inner_opacity), fg, bg)
        } else {
            (argb_to_hsla(p.color_argb, p.rec.opacity), p.color_argb, p.bg_argb)
        };
    let gamma_boost = if cfg!(target_os = "macos")
        && matches!(
            p.smoothing,
            bake_css::CssFontSmoothing::Auto | bake_css::CssFontSmoothing::SubpixelAntialiased
        )
    {
        light_on_dark_gamma_boost(eff_fg_argb, eff_bg_argb)
    } else {
        0.0
    };
    let mut font = window.text_style().font();
    if let Some(fam) = p.default_font {
        font.family = SharedString::from(fam.to_owned());
    }
    font.weight = if p.single_face_font {
        FontWeight::NORMAL
    } else {
        font_weight_for_gpui_family(p.font_weight, font.family.as_ref())
    };
    font.style = if p.italic { FontStyle::Italic } else { FontStyle::Normal };
    font.features = crate::fonts::font_variant_numeric_to_gpui_features(p.font_variant_numeric);
    let scale = window.scale_factor();
    let (resolved_fid, font_asc, font_desc, natural_lh) = {
        let fid = window.text_system().resolve_font(&font);
        let asc: f32 = window.text_system().ascent(fid, px(p.font_size)).into();
        let desc: f32 = window.text_system().descent(fid, px(p.font_size)).into();
        let s = f64::from(scale).max(1.0);
        let nl = (bake_text::round_device(f64::from(asc.abs()), s)
            + bake_text::round_device(f64::from(desc.abs()), s))
        .max(1.0) as f32;
        (fid, asc.abs(), desc.abs(), nl)
    };
    let lh = px(if p.line_height > 0.0 { p.line_height } else { natural_lh });
    let ls = p.letter_spacing;
    let has_ls = ls.abs() > 0.01;
    let has_underline = (p.text_decoration & 1) != 0;
    let strikethrough = ((p.text_decoration & 2) != 0).then_some(StrikethroughStyle {
        thickness: px(1.0),
        color: Some(color),
    });

    let shape_single = |s: &str, window: &mut Window| {
        let run = TextRun {
            len: s.len(),
            font: font.clone(),
            color,
            background_color: None,
            // Underlines are painted manually via `paint_underline_quad` with Chromium-exact
            // `compute_underline_rect` (honoring `text-underline-offset`) so `shaped.paint` must
            // never double-draw a GPUI default underline.
            underline: None,
            strikethrough: strikethrough.clone(),
        };
        window.text_system().shape_line(
            SharedString::from(s.to_owned()),
            px(p.font_size),
            &[run],
            None,
        )
    };

    let paint_glyph = |window: &mut Window, pos, face, glyph, size| {
        #[cfg(target_os = "macos")]
        {
            let mut cache = svg_cache.borrow_mut();
            let SvgImageCache { glyphs, base_dir, .. } = &mut *cache;
            if glyphs
                .paint(window, base_dir.as_deref(), pos, face, glyph, size, color, p.smoothing)
                .is_some()
            {
                return;
            }
        }
        let _ = svg_cache;
        let _ = window.paint_glyph(pos, face, glyph, size, color);
        if gamma_boost > 0.01 {
            let _ = window.paint_glyph(pos, face, glyph, size, color.opacity(gamma_boost));
        }
    };
    let paint_segment = |seg_text: &str,
                         shaped: &gpui::ShapedLine,
                         seg_x: Pixels,
                         y_f: f32,
                         lh_f: f32,
                         apply_ls: bool,
                         seg_w: f32,
                         window: &mut Window,
                         cx: &mut App| {
        let draw_y = blink_aligned_paint_y(
            y_f,
            lh_f,
            font_asc,
            font_desc,
            f32::from(shaped.ascent),
            f32::from(shaped.descent),
            scale,
        );
        let baseline_y =
            draw_y + (lh_f + f32::from(shaped.ascent) - f32::from(shaped.descent)) * 0.5;
        if has_underline {
            paint_underline_quad(
                window,
                f32::from(seg_x),
                baseline_y,
                seg_w,
                p.font_size,
                p.underline_offset,
                color,
            );
        }
        if !apply_ls && !cfg!(target_os = "macos") {
            let _ = shaped.paint(point(seg_x, px(draw_y)), lh, window, cx);
        } else {
            if let Some(ref st) = strikethrough {
                let st_y = px(draw_y)
                    + ((shaped.ascent * 0.5) + px(baseline_y - draw_y)) * 0.5;
                window.paint_strikethrough(point(seg_x, st_y), px(seg_w), st);
            }
            #[cfg(target_os = "macos")]
            if !p.rec.css_effects.text_shadow.is_empty() {
                let mut masks: Vec<(i32, i32, u32, u32, Vec<u8>)> = Vec::new();
                let (mut min_x, mut min_y) = (i32::MAX, i32::MAX);
                let (mut max_x, mut max_y) = (i32::MIN, i32::MIN);
                {
                    let mut cache = svg_cache.borrow_mut();
                    let SvgImageCache { glyphs, base_dir, .. } = &mut *cache;
                    for run in &shaped.runs {
                        for glyph in &run.glyphs {
                            if glyph.is_emoji {
                                continue;
                            }
                            let gx = seg_x
                                + px(letter_spaced_glyph_x(
                                    seg_text,
                                    glyph.index,
                                    f32::from(glyph.position.x),
                                    ls,
                                ));
                            let pos = point(gx, px(baseline_y));
                            if let Some((lx, ty, gw, gh, alpha)) = glyphs.glyph_alpha(
                                window,
                                base_dir.as_deref(),
                                pos,
                                run.font_id,
                                glyph.id,
                                shaped.font_size,
                                p.smoothing,
                            ) {
                                min_x = min_x.min(lx);
                                min_y = min_y.min(ty);
                                max_x = max_x.max(lx + gw as i32);
                                max_y = max_y.max(ty + gh as i32);
                                masks.push((lx, ty, gw, gh, alpha));
                            }
                        }
                    }
                }
                if !masks.is_empty() && max_x > min_x && max_y > min_y {
                    let cw = (max_x - min_x) as u32;
                    let ch = (max_y - min_y) as u32;
                    let mut combined = vec![0u8; (cw as usize) * (ch as usize)];
                    for (lx, ty, gw, gh, alpha) in masks {
                        for row in 0..gh {
                            let dy = (ty - min_y) as u32 + row;
                            for col in 0..gw {
                                let dx = (lx - min_x) as u32 + col;
                                let dst_i = (dy * cw + dx) as usize;
                                let a = alpha[(row * gw + col) as usize];
                                if a > combined[dst_i] {
                                    combined[dst_i] = a;
                                }
                            }
                        }
                    }
                    if let Some((img, ox, oy)) = crate::effects::raster_text_shadows(
                        &combined,
                        cw,
                        ch,
                        &p.rec.css_effects.text_shadow,
                        scale,
                    ) {
                        let sw = img.width() as f32 / scale;
                        let sh = img.height() as f32 / scale;
                        let render_img = std::sync::Arc::new(gpui::RenderImage::new(
                            smallvec::smallvec![image::Frame::new(img)],
                        ));
                        let s_bounds = Bounds {
                            origin: point(
                                px((min_x + ox) as f32 / scale),
                                px((min_y + oy) as f32 / scale),
                            ),
                            size: size(px(sw), px(sh)),
                        };
                        let _ = window.paint_image(
                            s_bounds,
                            Corners::all(px(0.0)),
                            render_img,
                            0,
                            false,
                        );
                    }
                }
            }
            for run in &shaped.runs {
                for glyph in &run.glyphs {
                    let gx = seg_x
                        + px(letter_spaced_glyph_x(
                            seg_text,
                            glyph.index,
                            f32::from(glyph.position.x),
                            ls,
                        ));
                    let pos = point(gx, px(baseline_y));
                    if glyph.is_emoji {
                        let _ = window.paint_emoji(pos, run.font_id, glyph.id, shaped.font_size);
                    } else {
                        paint_glyph(window, pos, run.font_id, glyph.id, shaped.font_size);
                    }
                }
            }
        }
    };

    let paint_line_str = |s: &str,
                          has_ell: bool,
                          y_pos: Pixels,
                          window: &mut Window,
                          cx: &mut App| {
        let lh_f: f32 = lh.into();
        let y_f: f32 = y_pos.into();
        let shaped = shape_single(s, window);
        let base_w: f32 = shaped.width.into();
        let s_w = if has_ls {
            (base_w + ls * (s.chars().count() as f32)).max(0.0)
        } else {
            base_w
        };
        let raw_ell_gid = if cfg!(target_os = "macos") && has_ell {
            p.ellipsis_cmap_glyph
        } else {
            None
        };
        let ell_shaped = (has_ell && raw_ell_gid.is_none()).then(|| shape_single("…", window));
        let ell_w = if let Some(_gid) = raw_ell_gid {
            window
                .text_system()
                .advance(resolved_fid, px(p.font_size), '…')
                .map(|sz| f32::from(sz.width))
                .unwrap_or_else(|_| f32::from(shape_single("…", window).width))
        } else {
            ell_shaped.as_ref().map_or(0.0, |e| f32::from(e.width))
        };
        let align_w = if (p.text_align == 1 || p.text_align == 2) && !has_ell {
            let trimmed = s.trim_end_matches([' ', '\t']);
            if trimmed.len() < s.len() {
                let t_base: f32 = shape_single(trimmed, window).width.into();
                if has_ls {
                    (t_base + ls * (trimmed.chars().count() as f32)).max(0.0)
                } else {
                    t_base
                }
            } else {
                s_w
            }
        } else {
            s_w
        };
        let total_w = align_w + ell_w;
        let extra_w = (f32::from(text_bounds.size.width) - total_w).max(0.0);
        let x_off = match p.text_align {
            1 => px(extra_w * 0.5),
            2 => px(extra_w),
            _ => px(0.0),
        };
        if !s.is_empty() {
            paint_segment(
                s,
                &shaped,
                text_bounds.origin.x + x_off,
                y_f,
                lh_f,
                has_ls,
                s_w,
                window,
                cx,
            );
        }
        if let Some(gid) = raw_ell_gid {
            let draw_y = blink_aligned_paint_y(
                y_f,
                lh_f,
                font_asc,
                font_desc,
                font_asc,
                font_desc,
                scale,
            );
            let baseline_y = draw_y + (lh_f + font_asc - font_desc) * 0.5;
            let ell_x = text_bounds.origin.x + x_off + px(s_w);
            if has_underline {
                paint_underline_quad(
                    window,
                    f32::from(ell_x),
                    baseline_y,
                    ell_w,
                    p.font_size,
                    p.underline_offset,
                    color,
                );
            }
            let pos = point(ell_x, px(baseline_y));
            paint_glyph(window, pos, resolved_fid, raw_glyph_id(gid), px(p.font_size));
        } else if let Some(ref ell) = ell_shaped {
            paint_segment(
                "…",
                ell,
                text_bounds.origin.x + x_off + px(s_w),
                y_f,
                lh_f,
                false,
                ell_w,
                window,
                cx,
            );
        }
    };

    let single_shaped = if !p.text.contains('\n') {
        Some(shape_single(p.text, window))
    } else {
        None
    };
    let sw = single_shaped
        .as_ref()
        .map(|sh| {
            let base: f32 = sh.width.into();
            if has_ls {
                (base + ls * (p.text.chars().count() as f32)).max(0.0)
            } else {
                base
            }
        })
        .unwrap_or(f32::INFINITY);
    let fits_single = single_shaped.is_some()
        && (content_w <= 0.0
            || sw <= content_w
            || (p.max_lines != 1 && content_h <= f32::from(lh) * 1.65 && sw <= content_w + 8.0));

    let center_y = matches!(
        p.rec.tag,
        bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
    );
    if fits_single {
        let y_off = if center_y {
            (text_bounds.size.height - lh) * 0.5
        } else {
            px(0.0)
        };
        paint_line_str(p.text, false, text_bounds.origin.y + y_off, window, cx);
    } else {
        let text_sys = window.text_system().clone();
        let f_for_measure = font.clone();
        let fs_px = px(p.font_size);
        let wrapped = wrap_text_lines_styled(
            p.text,
            content_w,
            p.max_lines,
            p.ellipsis,
            p.preserve_spaces,
            p.nowrap,
            p.word_break,
            |s| {
                if s.is_empty() {
                    return 0.0;
                }
                let run = TextRun {
                    len: s.len(),
                    font: f_for_measure.clone(),
                    color,
                    background_color: None,
                    underline: None,
                    strikethrough: None,
                };
                let base = f32::from(
                    text_sys
                        .shape_line(SharedString::from(s.to_owned()), fs_px, &[run], None)
                        .width,
                );
                if has_ls && s != "…" {
                    (base + ls * (s.chars().count() as f32)).max(0.0)
                } else {
                    base
                }
            },
        );
        let total_h = lh * (wrapped.len() as f32);
        let y_start = if center_y && wrapped.len() <= 1 {
            ((text_bounds.size.height - total_h) * 0.5).max(px(0.0))
        } else {
            px(0.0)
        };
        for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
            if line.is_empty() && !*has_ell {
                continue;
            }
            let y_pos = text_bounds.origin.y + y_start + lh * (idx as f32);
            paint_line_str(line, *has_ell, y_pos, window, cx);
        }
    }
}
