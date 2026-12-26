//! Text painting for `BakeGpuiRootElement`: both the custom-face / `bake-text` rasterization
//! pipeline (Windows DirectWrite + macOS `@font-face` / RTL) and the GPUI text-system pipeline.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{
    App, BorderStyle, Bounds, Corners, Edges, FontStyle, Hsla, Pixels, SharedString,
    StrikethroughStyle, TextRun, Window, point, px, quad, size,
};

use crate::drawn_text::{gpui_fonts, painted_with};
use crate::fonts::AnotherFont;
use crate::host::wrap_text_lines_styled;
use crate::images::SvgImageCache;
use crate::scene::{PaintContent, PaintRecord};
use crate::text_lines::{LineRule, PageLine, fits_one_line, spaced_width};

#[cfg(target_os = "macos")]
mod glyph_shadow;
mod raster;
#[cfg(test)]
pub(super) use raster::RasterLine;
use super::geometry::{
    argb_to_hsla, blink_aligned_paint_y, inset_bounds,
    letter_spaced_glyph_x, light_on_dark_gamma_boost, raw_glyph_id,
};

pub(crate) struct TextPaintParams<'a> {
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
    /// A piece the core placed: a line of its own.
    pub placed: bool,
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
    /// Whether our own text engine draws. `None`: the text decides, in [`uses_custom_faces`].
    pub own_engine: Option<bool>,
    /// What [`crate::fonts::AppFontRegistry::line_metrics`] says of this font, when the caller has asked already.
    pub line_metrics: Option<(f32, f32, f32)>,
}

impl<'a> TextPaintParams<'a> {
    /// The whole text of `rec` with its box at `bounds`. `None`: the record has no text.
    pub(crate) fn of_record(
        rec: &'a PaintRecord,
        bounds: Bounds<Pixels>,
        default_font: Option<&'a str>,
        ellipsis_cmap_glyph: Option<u32>,
    ) -> Option<Self> {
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
            bg_argb,
            text_decoration,
            font_variant_numeric,
            underline_offset,
            letter_spacing,
            insets,
            ..
        } = &rec.content
        else {
            return None;
        };
        Some(Self {
            rec,
            bounds,
            text,
            color_argb: *color_argb,
            font_size: *font_size,
            font_family,
            font_weight: *font_weight,
            font_synthesis_weight: *font_synthesis_weight,
            font_synthesis_style: *font_synthesis_style,
            smoothing: *smoothing,
            italic: *italic,
            line_height: *line_height,
            text_align: *text_align,
            max_lines: *max_lines,
            ellipsis: *ellipsis,
            inserted_ellipsis: false,
            placed: false,
            preserve_spaces: *preserve_spaces,
            nowrap: *nowrap,
            word_break: *word_break,
            rtl: *rtl,
            bg_argb: *bg_argb,
            text_decoration: *text_decoration,
            font_variant_numeric: *font_variant_numeric,
            underline_offset: *underline_offset,
            letter_spacing: *letter_spacing,
            insets: *insets,
            default_font,
            ellipsis_cmap_glyph,
            own_engine: None,
            line_metrics: None,
        })
    }

    /// The pieces the core placed, or `None` where the painter breaks the text itself.
    pub(crate) fn pieces(&self) -> Option<impl Iterator<Item = Self> + '_> {
        let PaintContent::Text { fragments, inline_boxes, .. } = &self.rec.content else {
            return None;
        };
        let placed = !fragments.is_empty() || !inline_boxes.is_empty();
        placed.then(|| fragments.iter().map(|fragment| self.fragment(fragment)))
    }

    /// The rule for the lines of a text without pieces.
    pub(crate) fn line_rule(&self) -> LineRule {
        LineRule {
            max_lines: self.max_lines,
            ellipsis: self.ellipsis,
            preserve_spaces: self.preserve_spaces,
            nowrap: self.nowrap,
            word_break: self.word_break,
            letter_spacing: self.letter_spacing,
        }
    }

    /// Keeps a line that the page broke and drew `x` px into the content box, for the copy behind a blur.
    fn keep_line(&self, svg_cache: &RefCell<SvgImageCache>, text: &str, ellipsis: bool, x: f32) {
        if !self.placed {
            svg_cache.borrow_mut().page_lines.push(self.rec.node_ptr, PageLine { text, ellipsis, x });
        }
    }

    fn fragment(&self, fragment: &'a crate::scene::StyledFragment) -> Self {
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
            placed: true,
            nowrap: true,
            preserve_spaces: true,
            rtl: fragment.rtl,
            default_font: fragment.families.first().map(String::as_str).or(self.default_font),
            ..*self
        }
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

/// Which texts our own text engine draws, and not GPUI's. GPUI draws every text in the default font. On Windows a
/// `<Text>` has our engine in any font, as the core lays it out with that one, and a `field` only for another font
/// than the default: GPUI keeps the letters it has drawn, so typing costs less.
pub(super) fn uses_custom_faces(
    app_fonts: &crate::fonts::AppFontRegistry,
    families: &[String],
    default_font: Option<&str>,
    field: bool,
) -> AnotherFont {
    // On macOS our engine knows only `@font-face` fonts, so it would draw every letter in one that stands behind the
    // system's font.
    #[cfg(target_os = "macos")]
    if field && app_fonts.starts_with_a_system_font(families) {
        return AnotherFont::No;
    }
    if cfg!(target_os = "windows") {
        let another = if field { app_fonts.another_font(families, default_font, true) } else { AnotherFont::First };
        if another != AnotherFont::No && bake_text::TextSystem::installed().is_none() { AnotherFont::No } else { another }
    } else if cfg!(target_os = "macos") {
        app_fonts.another_font(families, default_font, false)
    } else {
        AnotherFont::No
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
    // A box without width still shows its text: only `overflow` cuts it off.
    if content_h <= 0.5 {
        return 0;
    }
    let own = p.own_engine.unwrap_or_else(|| {
        uses_custom_faces(&app_fonts.borrow(), p.font_family, p.default_font, false).is_needed(Some(p.text), p.rtl)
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
    let colors = p.rec.text_colors(p.color_argb);
    let color = argb_to_hsla(colors.paint, colors.opacity);
    let gamma_boost = if cfg!(target_os = "macos")
        && matches!(
            p.smoothing,
            bake_css::CssFontSmoothing::Auto | bake_css::CssFontSmoothing::SubpixelAntialiased
        )
    {
        light_on_dark_gamma_boost(colors.paint, p.rec.text_colors(p.bg_argb).paint)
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

    // By the way of `color`, which cuts channels off: without a faded parent the two must be equal.
    #[cfg(target_os = "macos")]
    let ink = u32::from(argb_to_hsla(colors.ink, 1.0).to_rgb()) >> 8;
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
                .paint(window, base_dir.as_deref(), pos, face, glyph, size, color, ink, p.smoothing)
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
        painted_with(svg_cache, p.rec.node_ptr, &gpui_fonts(window, shaped, resolved_fid));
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
                glyph_shadow::paint_glyph_shadow(p, seg_text, shaped, seg_x, baseline_y, svg_cache, window);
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
        p.keep_line(svg_cache, s, has_ell, x_off.into());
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
        fits_one_line(width, [content_w, content_h], lh.into(), p.max_lines)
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
                p.keep_line(svg_cache, "", false, 0.0);
                continue;
            }
            let y_pos = text_bounds.origin.y + lh * (idx as f32);
            paint_line_str(line, *has_ell, y_pos, window, cx);
        }
        wrapped.len() as u32
    }
}
