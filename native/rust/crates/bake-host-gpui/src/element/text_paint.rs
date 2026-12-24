//! Text painting for `BakeGpuiRootElement`: both the custom-face / `bake-text` rasterization
//! pipeline (Windows DirectWrite + macOS `@font-face` / RTL) and the GPUI text-system pipeline.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{
    App, BorderStyle, Bounds, Corners, Edges, FontStyle, Hsla, Pixels, SharedString,
    StrikethroughStyle, TextRun, Window, point, px, quad, size,
};

use crate::host::wrap_text_lines_styled;
use crate::images::SvgImageCache;
use crate::scene::PaintRecord;

mod raster;
#[cfg(test)]
pub(super) use raster::RasterLine;
use super::geometry::{
    argb_to_hsla, blink_aligned_paint_y, inset_bounds,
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
    /// The text is only the "…" a cut line ends in, placed by the core. The bake-text raster draws
    /// the glyph the core measured. The GPUI text system measures and draws it as any text.
    pub inserted_ellipsis: bool,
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
    pub ellipsis_cmap_glyph: Option<u32>,
    /// On top of the record's own opacity: a disabled field and a placeholder are paler.
    pub fade: f32,
    /// Whether our own text engine draws. `None`: the text decides, in [`uses_custom_faces`].
    pub own_engine: Option<bool>,
    /// What [`crate::fonts::AppFontRegistry::line_metrics`] says of this font, when the caller has asked already.
    pub line_metrics: Option<(f32, f32, f32)>,
}

impl<'a> TextPaintParams<'a> {
    pub(super) fn fragment(&self, fragment: &'a crate::scene::StyledFragment) -> Self {
        let run = &fragment.run;
        let f = fragment.frame;
        Self {
            bounds: Bounds::new(self.bounds.origin + point(px(f.x), px(f.y)), size(px(f.w), px(f.h))),
            text: &run.text,
            color_argb: run.argb,
            font_size: run.font_size,
            font_family: &fragment.families,
            font_weight: run.weight,
            italic: run.italic != 0,
            text_decoration: run.text_decoration,
            letter_spacing: run.letter_spacing,
            // Core has applied leading and alignment to this fragment's origin.
            line_height: f.h,
            text_align: 0,
            insets: [0.; 4],
            max_lines: 1,
            ellipsis: false,
            inserted_ellipsis: fragment.is_ellipsis,
            nowrap: true,
            preserve_spaces: true,
            rtl: fragment.rtl,
            default_font: fragment.families.first().map(String::as_str).or(self.default_font),
            ..*self
        }
    }

    fn colors(&self) -> (u32, u32, f32) {
        let group = self.rec.opacity_group.filter(|_| {
            self.rec.opacity_group_has_ancestor_bg || self.rec.bg_argb >> 24 != 0
        });
        if let Some(g) = group {
            let blend = |color| preblend_argb_over_backdrop(color, g.backdrop_argb, g.group_opacity);
            (blend(self.color_argb), blend(self.bg_argb), g.inner_opacity * self.fade)
        } else {
            (self.color_argb, self.bg_argb, self.rec.opacity * self.fade)
        }
    }

    /// Whether the text is one line however wide it is: [`wrap_text_lines_styled`] ends a line only for a second one,
    /// an ellipsis or a line feed.
    fn is_one_line(&self) -> bool {
        self.max_lines == 1 && !self.ellipsis && !self.text.contains('\n')
    }

    fn fits_single(&self, width: f32, w: f32, h: f32, lh: f32) -> bool {
        width <= w || (self.max_lines != 1 && h <= lh * 1.65 && width <= w + 8.0)
    }
}

pub(super) fn spaced_width(text: &str, width: f32, spacing: f32) -> f32 {
    if spacing.abs() > 0.01 {
        (width + spacing * text.chars().count() as f32).max(0.0)
    } else {
        width
    }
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

/// Whether our own text engine draws `text`, and not GPUI's. GPUI draws every text in the default font. On Windows a
/// `<Text>` has our engine in any font, as the core lays it out with that one, and a `field` only for another font
/// than the default: GPUI keeps the letters it has drawn, so typing costs less.
pub(super) fn uses_custom_faces(
    app_fonts: &crate::fonts::AppFontRegistry,
    families: &[String],
    default_font: Option<&str>,
    text: &str,
    rtl: bool,
    field: bool,
) -> bool {
    // On macOS our engine knows only `@font-face` fonts, so it would draw every letter in one that stands behind the
    // system's font.
    #[cfg(target_os = "macos")]
    if field && app_fonts.starts_with_a_system_font(families) {
        return false;
    }
    if cfg!(target_os = "windows") {
        (!field || app_fonts.names_another_font(families, default_font, Some(text), rtl, true))
            && bake_text::TextSystem::installed().is_some()
    } else {
        cfg!(target_os = "macos") && app_fonts.should_use_custom_faces(families, default_font, Some(text), rtl)
    }
}

/// Returns the number of lines drawn, 0 when there is no text or no room for it.
pub(super) fn paint_text_content(
    p: &TextPaintParams<'_>,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) -> u32 {
    if p.text.is_empty() {
        return 0;
    }
    let text_bounds = inset_bounds(p.bounds, p.insets);
    let content_w: f32 = text_bounds.size.width.into();
    let content_h: f32 = text_bounds.size.height.into();
    if content_w <= 0.5 || content_h <= 0.5 {
        return 0;
    }
    let own = p.own_engine.unwrap_or_else(|| {
        uses_custom_faces(&app_fonts.borrow(), p.font_family, p.default_font, p.text, p.rtl, false)
    });
    if own {
        raster::paint_custom_face_text(p, text_bounds, content_w, content_h, app_fonts, svg_cache, window, cx)
    } else {
        paint_gpui_text(p, text_bounds, content_w, content_h, app_fonts, svg_cache, window, cx)
    }
}

#[allow(clippy::too_many_arguments)]
fn paint_gpui_text(
    p: &TextPaintParams<'_>,
    text_bounds: Bounds<Pixels>,
    content_w: f32,
    content_h: f32,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) -> u32 {
    let (eff_fg_argb, eff_bg_argb, opacity) = p.colors();
    let color = argb_to_hsla(eff_fg_argb, opacity);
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
    font.weight = app_fonts.borrow().gpui_weight(font.family.as_ref(), p.font_weight, p.italic);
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
        let s_w = spaced_width(s, base_w, ls);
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
                spaced_width(trimmed, t_base, ls)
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

    let fits_single = !p.text.contains('\n') && {
        let width = spaced_width(p.text, shape_single(p.text, window).width.into(), ls);
        p.fits_single(width, content_w, content_h, lh.into())
    };
    if fits_single {
        paint_line_str(p.text, false, text_bounds.origin.y, window, cx);
        1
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
                if s == "…" { base } else { spaced_width(s, base, ls) }
            },
        );
        for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
            if line.is_empty() && !*has_ell {
                continue;
            }
            let y_pos = text_bounds.origin.y + lh * (idx as f32);
            paint_line_str(line, *has_ell, y_pos, window, cx);
        }
        wrapped.len() as u32
    }
}

#[cfg(test)]
mod tests {
    use super::{spaced_width, wrap_text_lines_styled};

    /// The rule that [`super::TextPaintParams::is_one_line`] relies on.
    #[test]
    fn a_text_of_one_line_without_an_ellipsis_stays_whole_and_is_not_measured() {
        for text in ["a placeholder ", "  한국어 문장", "abc שלום עולם", "👨\u{200D}👩\u{200D}👧 x", " "] {
            for (preserve_spaces, nowrap) in [(true, true), (true, false), (false, true), (false, false)] {
                let measure = |s: &str| -> f32 { panic!("{s:?} is measured") };
                let lines = wrap_text_lines_styled(text, 1.0, 1, false, preserve_spaces, nowrap, 0, measure);
                assert_eq!(lines, [(text.to_owned(), false)]);
            }
        }
    }

    #[test]
    fn spacing_counts_characters_and_never_makes_a_negative_advance() {
        assert_eq!(spaced_width("a글", 10., 2.), 14.);
        assert_eq!(spaced_width("a글", 10., -6.), 0.);
        assert_eq!(spaced_width("abc", 10., 0.01), 10.);
    }
}
