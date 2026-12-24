//! Rasterize custom faces and DirectWrite lines, including shadows and decorations.
use super::{TextPaintParams, argb_to_hsla, paint_underline_quad, spaced_width, wrap_text_lines_styled};
use crate::element::box_paint::paint_with_opacity;
use crate::fonts::{AppFontRegistry, FontLineKey, RasterizedLine};
use crate::images::{FontLinePicture, SvgImageCache};
use gpui::{App, BorderStyle, Bounds, Corners, Edges, Pixels, Window, point, px, quad, size};
use std::cell::{LazyCell, RefCell};
use std::rc::Rc;

/// One line that our own engine draws, at a place that is known to a quarter of a device px.
pub(in crate::element) struct RasterLine<'a> {
    pub params: &'a TextPaintParams<'a>,
    pub text: &'a str,
    pub has_ell: bool,
    pub scale: f32,
    pub quarter_x: u8,
}

impl RasterLine<'_> {
    fn raster(&self, argb: u32, mask_argb: u32, app_fonts: &RefCell<AppFontRegistry>) -> Option<RasterizedLine> {
        let p = self.params;
        app_fonts.borrow_mut().raster_line(
            self.text, self.has_ell, p.font_family, p.default_font, p.font_size, p.font_weight,
            p.italic, p.font_synthesis_weight, p.font_synthesis_style, argb, mask_argb,
            p.smoothing, self.scale, self.quarter_x, p.letter_spacing, p.rtl, p.font_variant_numeric,
        )
    }

    /// Everything the picture of the line depends on, drawn in the color `argb`.
    pub fn key(&self, argb: u32, app_fonts: &RefCell<AppFontRegistry>) -> FontLineKey {
        let p = self.params;
        FontLineKey {
            text: self.text.to_owned(),
            has_ell: self.has_ell,
            families: p.font_family.clone(),
            registered: app_fonts.borrow().registered(),
            font_size_bits: p.font_size.to_bits(),
            weight: p.font_weight,
            italic: p.italic,
            font_synthesis_weight: p.font_synthesis_weight,
            font_synthesis_style: p.font_synthesis_style,
            argb,
            mask_argb: p.color_argb,
            smoothing: match p.smoothing {
                bake_css::CssFontSmoothing::Auto => 0,
                bake_css::CssFontSmoothing::Antialiased => 1,
                bake_css::CssFontSmoothing::SubpixelAntialiased => 2,
                bake_css::CssFontSmoothing::None => 3,
            },
            scale_bits: self.scale.to_bits(),
            quarter_x: self.quarter_x,
            letter_spacing_bits: p.letter_spacing.to_bits(),
            rtl: p.rtl,
            font_variant_numeric: p.font_variant_numeric,
        }
    }

    /// The picture of the line, the kept one when nothing of it has changed.
    pub fn picture(
        &self,
        argb: u32,
        app_fonts: &RefCell<AppFontRegistry>,
        pictures: &RefCell<SvgImageCache>,
    ) -> Option<FontLinePicture> {
        let key = self.key(argb, app_fonts);
        pictures.borrow_mut().get_or_raster_font_line(key, || self.raster(argb, self.params.color_argb, app_fonts))
    }
}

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
    let (font_asc, font_desc, natural_lh) = p
        .line_metrics
        .or_else(|| {
            app_fonts.borrow_mut().line_metrics(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
        })
        .unwrap_or((p.font_size * 0.8, p.font_size * 0.2, p.font_size * 1.2));
    let lh_f = if p.line_height > 0.0 { p.line_height } else { natural_lh };
    let lh = px(lh_f);
    let ls = p.letter_spacing;
    let measure = |text: &str| {
        if text.is_empty() {
            return 0.;
        }
        let base = app_fonts.borrow_mut().measure_line_width_directed(
            text, p.font_family, p.default_font, p.font_size, p.font_weight,
            p.italic, p.rtl, p.font_variant_numeric,
        ).unwrap_or(0.);
        spaced_width(text, base, ls)
    };
    let ellipsis_width = || app_fonts.borrow_mut()
        .ellipsis_width(p.font_family, p.default_font, p.font_size, p.font_weight, p.italic)
        .unwrap_or(0.);
    let fits_single = p.is_one_line() || !p.ellipsis && !p.text.contains('\n')
        && p.fits_single(measure(p.text), content_w, content_h, lh_f);
    let wrapped = if p.inserted_ellipsis {
        // An empty line with an ellipsis: drawn with the glyph the core measured.
        vec![(String::new(), true)]
    } else if fits_single {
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
            |seg| if p.ellipsis && seg == "…" { ellipsis_width() } else { measure(seg) },
        )
    };
    let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
    let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
    let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
    let (eff_argb, _, eff_opacity) = p.colors();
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
        // Only a line that is not at the left edge, or has a decoration, needs its width.
        let line_w = LazyCell::new(|| measure(align_str) + if *has_ell { ellipsis_width() } else { 0. });
        let x_off = match p.text_align {
            1 => ((content_w - *line_w) * 0.5).max(0.0),
            2 => (content_w - *line_w).max(0.0),
            _ => 0.0,
        };
        let x_pos = f32::from(text_bounds.origin.x) + x_off;
        let y_pos = f32::from(text_bounds.origin.y + lh * (idx as f32));
        let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
        let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
        let raster_line = RasterLine { params: p, text: paint_str, has_ell: *has_ell, scale, quarter_x };
        for shadow in p.rec.css_effects.text_shadow.iter().rev() {
            let shadow_mask_argb = if shadow.blur > 0.0 {
                p.color_argb
            } else {
                let sr = (shadow.color.r.clamp(0.0, 1.0) * 255.0).round() as u32;
                let sg = (shadow.color.g.clamp(0.0, 1.0) * 255.0).round() as u32;
                let sb = (shadow.color.b.clamp(0.0, 1.0) * 255.0).round() as u32;
                0xFF00_0000 | (sr << 16) | (sg << 8) | sb
            };
            if let Some(rl) = raster_line.raster(0xFFFF_FFFF, shadow_mask_argb, app_fonts) {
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
        if let Some((img, ox, oy, iw, ih, _, _, _)) = raster_line.picture(eff_argb, app_fonts, svg_cache) {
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
        if (p.text_decoration & 3) != 0 && *line_w > 0.5 {
            let deco_color = argb_to_hsla(eff_argb, eff_opacity);
            if (p.text_decoration & 1) != 0 {
                paint_underline_quad(
                    window,
                    x_pos,
                    target_baseline,
                    *line_w,
                    p.font_size,
                    p.underline_offset,
                    deco_color,
                );
            }
            if (p.text_decoration & 2) != 0 {
                let thickness = (1.0 / scale).max(1.0);
                let sy = target_baseline - asc_r * 0.35;
                window.paint_quad(quad(
                    Bounds::new(point(px(x_pos), px(sy)), size(px(*line_w), px(thickness))),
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
