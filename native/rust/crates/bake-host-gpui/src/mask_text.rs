//! Masked text compositing for GPUI desktop (`PaintContent::Text` with active CSS `mask-image`).
//!
//! Pure geometry, downscale clamping, decoration rect math, cache-key hashing, and layered
//! `text-shadow` + alpha-mask compositing live in standalone functions tested in isolation;
//! `paint_masked_text_content` is a thin GPUI adapter over `MaskCache` and `BackdropCanvas`.

use std::cell::RefCell;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::rc::Rc;
use std::sync::Arc;

use bake_core::paint_effects::{
    MAX_MASK_BITMAP_DIM, apply_mask_to_premul_rgba_with_offset, mask_layout_spec,
    raster_text_shadows_premul_rgba,
};
use bake_core::tags::Tag;
use bake_css::CssShadow;
use gpui::{Bounds, Corners, Pixels, Point, RenderImage, Window, px};
use smallvec::smallvec;

use crate::backdrop::{BackdropCanvas, composite_record_text};
use crate::element::preblend_argb_over_backdrop;
use crate::fonts::AppFontRegistry;
use crate::host::wrap_text_lines_styled;
use crate::images::{SvgImageCache, straight_bgra};
use crate::mask::{build_alpha_mask, hash_mask_alpha_key};
use crate::scene::{PaintContent, PaintRecord};

/// Bounded device-pixel canvas geometry for masked text rasterization, anchored to the
/// `paint_image(fx_src, ...)` destination box with aspect-preserving `MAX_MASK_BITMAP_DIM` clamp.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct MaskedTextCanvasMetrics {
    pub pw: u32,
    pub ph: u32,
    pub eff_scale: f32,
    pub x0: i32,
    pub y0: i32,
}

/// Computes bounded `(pw, ph)`, effective scale (`scale * downscale`), and scene-relative device
/// pixel origin `(x0, y0)` anchored to `fx_src.origin - origin` (matching `paint_image` bounds).
pub(crate) fn compute_masked_text_canvas_metrics(
    fx_x: f32,
    fx_y: f32,
    origin_x: f32,
    origin_y: f32,
    bw: f32,
    bh: f32,
    scale: f32,
) -> Option<MaskedTextCanvasMetrics> {
    if !(bw.is_finite()
        && bh.is_finite()
        && scale.is_finite()
        && fx_x.is_finite()
        && fx_y.is_finite()
        && origin_x.is_finite()
        && origin_y.is_finite()
        && bw > 0.5
        && bh > 0.5
        && scale > 0.0)
    {
        return None;
    }
    let scale = scale.max(1.0);
    let raw_w = (bw * scale).round().max(1.0);
    let raw_h = (bh * scale).round().max(1.0);
    let max_dim = raw_w.max(raw_h);
    let downscale = if max_dim > MAX_MASK_BITMAP_DIM as f32 {
        (MAX_MASK_BITMAP_DIM as f32) / max_dim
    } else {
        1.0
    };
    let eff_scale = scale * downscale;
    let pw = (raw_w * downscale)
        .round()
        .clamp(1.0, MAX_MASK_BITMAP_DIM as f32) as u32;
    let ph = (raw_h * downscale)
        .round()
        .clamp(1.0, MAX_MASK_BITMAP_DIM as f32) as u32;
    let rel_x = fx_x - origin_x;
    let rel_y = fx_y - origin_y;
    let x0 = (rel_x * eff_scale).round() as i32;
    let y0 = (rel_y * eff_scale).round() as i32;
    Some(MaskedTextCanvasMetrics {
        pw,
        ph,
        eff_scale,
        x0,
        y0,
    })
}

/// Computes device-pixel `[x0, y0, x1, y1]` rectangles for underline (`bit 0`) and line-through
/// (`bit 1`) decorations matching `element/text_paint.rs`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn compute_decoration_rects(
    x_pos: f32,
    line_w: f32,
    baseline_y: f32,
    asc_r: f32,
    font_size: f32,
    text_decoration: u8,
    underline_offset: Option<f32>,
    eff_scale: f32,
) -> Vec<[i32; 4]> {
    let mut rects = Vec::new();
    if (text_decoration & 3) == 0 || line_w <= 0.5 || !(eff_scale > 0.0) {
        return rects;
    }
    let rx0 = (x_pos * eff_scale).round() as i32;
    let rx1 = ((x_pos + line_w) * eff_scale).round().max((rx0 + 1) as f32) as i32;
    if (text_decoration & 1) != 0 {
        let (uy, ul_h) =
            bake_core::text_extras::compute_underline_rect(baseline_y, font_size, underline_offset);
        let ry0 = (uy * eff_scale).round() as i32;
        let ry1 = ((uy + ul_h) * eff_scale).round().max((ry0 + 1) as f32) as i32;
        rects.push([rx0, ry0, rx1, ry1]);
    }
    if (text_decoration & 2) != 0 {
        let thickness = (1.0 / eff_scale).max(1.0);
        let sy = baseline_y - asc_r * 0.35;
        let ry0 = (sy * eff_scale).round() as i32;
        let ry1 = ((sy + thickness) * eff_scale)
            .round()
            .max((ry0 + 1) as f32) as i32;
        rects.push([rx0, ry0, rx1, ry1]);
    }
    rects
}

/// Composites optional CSS `text-shadow` layers behind the foreground glyph/decoration canvas,
/// then modulates the combined premultiplied RGBA8 buffer by `alpha_mask`.
pub(crate) fn composite_masked_text_layers(
    mut fg_canvas: BackdropCanvas,
    shadows: &[CssShadow],
    eff_scale: f32,
    alpha_mask: &[u8],
) -> Vec<u8> {
    let pw = fg_canvas.w;
    let ph = fg_canvas.h;
    if !shadows.is_empty() {
        let glyph_alpha: Vec<u8> = fg_canvas.rgba.chunks_exact(4).map(|p| p[3]).collect();
        if let Some((shadow_bmp, ox, oy)) =
            raster_text_shadows_premul_rgba(&glyph_alpha, pw, ph, shadows, eff_scale)
        {
            let mut combined = BackdropCanvas::new(fg_canvas.x0, fg_canvas.y0, pw, ph, 0);
            let scissor = combined.full_scissor();
            combined.blit_premul_rgba(
                fg_canvas.x0 + ox,
                fg_canvas.y0 + oy,
                shadow_bmp.width,
                shadow_bmp.height,
                &shadow_bmp.premul_rgba,
                1.0,
                scissor,
            );
            combined.blit_premul_rgba(
                fg_canvas.x0,
                fg_canvas.y0,
                pw,
                ph,
                &fg_canvas.rgba,
                1.0,
                scissor,
            );
            fg_canvas = combined;
        }
    }
    apply_mask_to_premul_rgba_with_offset(&mut fg_canvas.rgba, pw, ph, 0, 0, pw, ph, alpha_mask);
    fg_canvas.rgba
}

/// Computes a collision-free cache key for a masked `PaintContent::Text` image covering mask alpha,
/// tag vertical-centering rules, box dimensions, effective scale, `text-decoration`, `underline-offset`,
/// `text-shadow`, and all typography/opacity inputs.
pub(crate) fn hash_masked_text_key(
    alpha_key: u64,
    rec: &PaintRecord,
    metrics: MaskedTextCanvasMetrics,
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
) -> u64 {
    let mut h = DefaultHasher::new();
    0x5445_5854_4D41_534Bu64.hash(&mut h);
    alpha_key.hash(&mut h);
    (rec.tag as u8).hash(&mut h);
    rec.bounds.w.to_bits().hash(&mut h);
    rec.bounds.h.to_bits().hash(&mut h);
    metrics.pw.hash(&mut h);
    metrics.ph.hash(&mut h);
    metrics.eff_scale.to_bits().hash(&mut h);
    rec.opacity.to_bits().hash(&mut h);
    rec.bg_argb.hash(&mut h);
    rec.opacity_group_has_ancestor_bg.hash(&mut h);
    if let Some(g) = rec.opacity_group {
        g.backdrop_argb.hash(&mut h);
        g.group_opacity.to_bits().hash(&mut h);
        g.inner_opacity.to_bits().hash(&mut h);
    }
    default_font.hash(&mut h);
    single_face_font.hash(&mut h);
    ellipsis_cmap_glyph.hash(&mut h);
    rec.css_effects.text_shadow.len().hash(&mut h);
    for s in &rec.css_effects.text_shadow {
        s.x.to_bits().hash(&mut h);
        s.y.to_bits().hash(&mut h);
        s.blur.to_bits().hash(&mut h);
        s.color.r.to_bits().hash(&mut h);
        s.color.g.to_bits().hash(&mut h);
        s.color.b.to_bits().hash(&mut h);
        s.color.a.to_bits().hash(&mut h);
    }
    if let PaintContent::Text {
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
        text_decoration,
        font_variant_numeric,
        underline_offset,
        letter_spacing,
        insets,
        ..
    } = &rec.content
    {
        text.hash(&mut h);
        color_argb.hash(&mut h);
        font_size.to_bits().hash(&mut h);
        font_family.as_slice().hash(&mut h);
        font_weight.hash(&mut h);
        font_synthesis_weight.hash(&mut h);
        font_synthesis_style.hash(&mut h);
        (*smoothing as u8).hash(&mut h);
        italic.hash(&mut h);
        line_height.to_bits().hash(&mut h);
        text_align.hash(&mut h);
        max_lines.hash(&mut h);
        ellipsis.hash(&mut h);
        preserve_spaces.hash(&mut h);
        nowrap.hash(&mut h);
        word_break.hash(&mut h);
        rtl.hash(&mut h);
        text_decoration.hash(&mut h);
        font_variant_numeric.hash(&mut h);
        underline_offset.map(f32::to_bits).hash(&mut h);
        letter_spacing.to_bits().hash(&mut h);
        for v in insets {
            v.to_bits().hash(&mut h);
        }
    }
    h.finish()
}

fn composite_text_decorations(
    canvas: &mut BackdropCanvas,
    rec: &PaintRecord,
    eff_scale: f32,
    scissor: [i32; 4],
    default_font: Option<&str>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
) {
    let PaintContent::Text {
        text,
        color_argb,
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
    if (*text_decoration & 3) == 0 || text.is_empty() {
        return;
    }
    let content_x = rec.bounds.x + insets[3];
    let content_y = rec.bounds.y + insets[0];
    let content_w = (rec.bounds.w - insets[3] - insets[1]).max(0.0);
    let content_h = (rec.bounds.h - insets[0] - insets[2]).max(0.0);
    if content_w <= 0.5 || content_h <= 0.5 {
        return;
    }

    let own_bg_painted = ((rec.bg_argb >> 24) & 0xFF) > 0;
    let (eff_argb, eff_opacity) = if let Some(grp) = rec
        .opacity_group
        .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        (
            preblend_argb_over_backdrop(*color_argb, grp.backdrop_argb, grp.group_opacity),
            grp.inner_opacity,
        )
    } else {
        (*color_argb, rec.opacity)
    };

    let s = f64::from(eff_scale).max(1.0);
    let (font_asc, font_desc, natural_lh) = app_fonts
        .borrow_mut()
        .line_metrics(font_family, default_font, *font_size, *font_weight, *italic)
        .unwrap_or((*font_size * 0.8, *font_size * 0.2, *font_size * 1.2));
    let lh_f = if *line_height > 0.0 {
        *line_height
    } else {
        natural_lh
    };
    let ls = *letter_spacing;
    let has_ls = ls.abs() > 0.01;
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
    let center_y = matches!(rec.tag, Tag::Button | Tag::Td | Tag::Th);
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
        let x_pos = content_x + x_off;
        let y_pos = content_y + y_start + lh_f * (idx as f32);
        let baseline_y = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        for rect in compute_decoration_rects(
            x_pos,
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
                eff_argb,
                eff_opacity,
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
        let mut fg_canvas = BackdropCanvas::new(metrics.x0, metrics.y0, metrics.pw, metrics.ph, 0);
        let scissor = fg_canvas.full_scissor();
        composite_record_text(
            &mut fg_canvas,
            rec,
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
            rec,
            metrics.eff_scale,
            scissor,
            default_font,
            app_fonts,
        );
        let masked_rgba = composite_masked_text_layers(
            fg_canvas,
            &rec.css_effects.text_shadow,
            metrics.eff_scale,
            &alpha_mask,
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    use bake_core::doc::{Doc, HostCallbacks};
    use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
    use bake_core::tags::VIEW_KIND_TEXT;
    use bake_css::{CssFontSmoothing, Rgba};

    use crate::images::DecodedMedia;
    use crate::scene::build_scene_frame;

    fn sample_text_record(tag: Tag, w: f32, h: f32) -> PaintRecord {
        PaintRecord {
            node_ptr: 1,
            tag,
            bounds: Frame { x: 10.0, y: 20.0, w, h },
            transform: Transform2D::IDENTITY,
            clip_rect: None,
            content_clip: None,
            bg_argb: 0xFF2563EB,
            bg_image: None,
            gradient: GradientSpec::default(),
            css_background: bake_css::Rare::new(),
            css_effects: bake_css::Rare::new(),
            text_color_argb: 0xFFFF_FFFF,
            effect_children: Vec::new(),
            radius: [0.0; 4],
            border_widths: [0.0; 4],
            border_colors: [0; 4],
            border_style: 0,
            border_is_ring: false,
            ring_width: 0.0,
            ring_color_argb: 0,
            background_clip: 0,
            opacity: 1.0,
            opacity_group: None,
            opacity_group_has_ancestor_bg: false,
            shadow: ShadowSpec::default(),
            handlers: 0,
            focus_visible: false,
            dark_mode: false,
            subpixel_transform: false,
            content: PaintContent::Text {
                text: "HI".to_owned(),
                color_argb: 0xFFFF_FFFF,
                font_size: 16.0,
                font_family: Arc::new(Vec::new()),
                font_weight: 400,
                font_synthesis_weight: true,
                font_synthesis_style: true,
                smoothing: CssFontSmoothing::Auto,
                italic: false,
                line_height: 20.0,
                text_align: 0,
                max_lines: 0,
                ellipsis: false,
                preserve_spaces: false,
                nowrap: false,
                word_break: 0,
                rtl: false,
                bg_argb: 0xFF2563EB,
                text_decoration: 1,
                font_variant_numeric: 0,
                underline_offset: None,
                letter_spacing: 0.0,
                insets: [0.0; 4],
            },
        }
    }

    #[test]
    fn canvas_metrics_anchors_to_fx_src_and_downscales_past_max_dim() {
        let normal = compute_masked_text_canvas_metrics(112.5, 50.0, 100.0, 40.0, 48.0, 24.0, 2.0)
            .expect("valid metrics");
        assert_eq!((normal.pw, normal.ph), (96, 48));
        assert!((normal.eff_scale - 2.0).abs() < 1e-4);
        assert_eq!((normal.x0, normal.y0), (25, 20));

        // 4000x2000 at 3x = 12000x6000 -> downscaled proportionally to 4096x2048.
        let clamped =
            compute_masked_text_canvas_metrics(120.0, 40.0, 100.0, 20.0, 4000.0, 2000.0, 3.0)
                .expect("clamped metrics");
        assert_eq!(clamped.pw, MAX_MASK_BITMAP_DIM);
        assert_eq!(clamped.ph, 2048);
        let expected_scale = 3.0 * (MAX_MASK_BITMAP_DIM as f32 / 12000.0);
        assert!((clamped.eff_scale - expected_scale).abs() < 1e-4);
        assert_eq!(clamped.x0, (20.0 * expected_scale).round() as i32);
        assert_eq!(clamped.y0, (20.0 * expected_scale).round() as i32);

        assert!(compute_masked_text_canvas_metrics(0.0, 0.0, 0.0, 0.0, 0.0, 48.0, 2.0).is_none());
        assert!(compute_masked_text_canvas_metrics(0.0, 0.0, 0.0, 0.0, f32::NAN, 48.0, 2.0).is_none());
    }

    #[test]
    fn masked_text_cache_key_distinguishes_tag_bounds_underline_offset_and_shadow() {
        let metrics = compute_masked_text_canvas_metrics(10.0, 20.0, 0.0, 0.0, 48.0, 48.0, 1.0).unwrap();
        let base = sample_text_record(Tag::Span, 48.0, 48.0);
        let base_key = hash_masked_text_key(7, &base, metrics, None, false, None);

        let btn = sample_text_record(Tag::Button, 48.0, 48.0);
        assert_ne!(base_key, hash_masked_text_key(7, &btn, metrics, None, false, None));

        let wider = sample_text_record(Tag::Span, 64.0, 48.0);
        assert_ne!(base_key, hash_masked_text_key(7, &wider, metrics, None, false, None));

        let mut offset = sample_text_record(Tag::Span, 48.0, 48.0);
        if let PaintContent::Text { ref mut underline_offset, .. } = offset.content {
            *underline_offset = Some(4.0);
        }
        assert_ne!(base_key, hash_masked_text_key(7, &offset, metrics, None, false, None));

        let mut shadowed = sample_text_record(Tag::Span, 48.0, 48.0);
        shadowed.css_effects.write().text_shadow.push(CssShadow {
            x: 2.0,
            y: 3.0,
            blur: 0.0,
            spread: 0.0,
            inset: false,
            color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
        });
        assert_ne!(base_key, hash_masked_text_key(7, &shadowed, metrics, None, false, None));
    }

    #[test]
    fn decorations_shadows_and_span_scene_record_are_clipped_by_alpha_mask() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let span = doc.create_node(Tag::Span);
            doc.set_attr(
                span,
                "style",
                Some(
                    "display: inline-block; width: 48px; height: 48px; background-color: #2563eb; color: #ffffff; mask-image: url(\"data:image/svg+xml,%3Csvg/%3E\"); mask-size: contain; mask-position: center; mask-repeat: no-repeat;",
                ),
            );
            doc.set_text(span, "HI");
            doc.insert_node(doc.root, span, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            assert_eq!((*span).effective_view_kind(), VIEW_KIND_TEXT);
            let scene = build_scene_frame(&doc, &HashMap::new(), &HashMap::new());
            let rec = scene
                .records
                .iter()
                .find(|r| r.tag == Tag::Span)
                .expect("span paint record");
            assert!(rec.css_background.mask.is_active());
            assert!(matches!(&rec.content, PaintContent::Text { text, .. } if text == "HI"));

            let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="black"/></svg>"#;
            let media = DecodedMedia::Svg { xml: svg.to_owned(), natural_w: 24.0, natural_h: 24.0 };
            let alpha = build_alpha_mask(
                48.0,
                48.0,
                48,
                48,
                1.0,
                &rec.css_background.mask,
                &mask_layout_spec(&rec.css_background.mask),
                Some(&media),
            )
            .unwrap();

            // Underline + strikethrough rects cover the full width, then mask clips corners while keeping center ink.
            let rects = compute_decoration_rects(0.0, 48.0, 24.0, 12.0, 16.0, 3, Some(2.0), 1.0);
            assert_eq!(rects.len(), 2);
            let mut fg = BackdropCanvas::new(0, 0, 48, 48, 0);
            let scissor = fg.full_scissor();
            fg.fill_rect(0, 0, 48, 48, 0xFF00_00FF, 1.0, scissor);
            for r in &rects {
                fg.fill_rect(r[0], r[1], r[2], r[3], 0xFFFF_FFFF, 1.0, scissor);
            }
            let shadow = CssShadow {
                x: 4.0,
                y: 4.0,
                blur: 0.0,
                spread: 0.0,
                inset: false,
                color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
            };
            let out = composite_masked_text_layers(fg, &[shadow], 1.0, &alpha);
            // Corner pixel (0,0) is outside the circle mask -> fully transparent despite fill + shadow.
            assert_eq!(out[3], 0);
            // Center pixel (24,24) stays opaque inside the circle mask.
            assert_eq!(out[(24 * 48 + 24) * 4 + 3], 255);

            // Text-shadow renders behind text inside the mask (a small centered glyph casts shadow at +4,+4).
            let mut glyph_only = BackdropCanvas::new(0, 0, 48, 48, 0);
            glyph_only.fill_rect(20, 20, 24, 24, 0xFFFF_FFFF, 1.0, scissor);
            let shadowed_out = composite_masked_text_layers(glyph_only, &[shadow], 1.0, &alpha);
            let s_idx = (25 * 48 + 25) * 4;
            assert!(shadowed_out[s_idx] > 200 && shadowed_out[s_idx + 1] == 0 && shadowed_out[s_idx + 3] == 255);
            // Shadow outside the circle mask (shifted from corner) is clipped to transparent.
            let mut corner_glyph = BackdropCanvas::new(0, 0, 48, 48, 0);
            corner_glyph.fill_rect(0, 0, 4, 4, 0xFFFF_FFFF, 1.0, scissor);
            let clipped_shadow = composite_masked_text_layers(corner_glyph, &[shadow], 1.0, &alpha);
            assert_eq!(clipped_shadow[(2 * 48 + 2) * 4 + 3], 0);
        }
    }
}
