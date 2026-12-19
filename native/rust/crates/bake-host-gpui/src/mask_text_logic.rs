//! Pure geometry, downscale clamping, decoration rect math, cache-key hashing, and layered
//! `text-shadow` + alpha-mask + uniform-opacity compositing for masked GPUI text.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use bake_core::paint_effects::{
    MAX_MASK_BITMAP_DIM, apply_mask_to_premul_rgba_with_offset, raster_text_shadows_premul_rgba,
};
use bake_css::CssShadow;

use crate::backdrop::BackdropCanvas;
use crate::element::preblend_argb_over_backdrop;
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

/// Resolves effective foreground color and layer opacity matching `text_paint.rs` / `text_composite.rs`.
pub(crate) fn resolve_masked_text_color_and_opacity(rec: &PaintRecord, color_argb: u32) -> (u32, f32) {
    let own_bg_painted = ((rec.bg_argb >> 24) & 0xFF) > 0;
    if let Some(grp) = rec
        .opacity_group
        .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        (
            preblend_argb_over_backdrop(color_argb, grp.backdrop_argb, grp.group_opacity),
            grp.inner_opacity,
        )
    } else {
        (color_argb, rec.opacity)
    }
}

/// Clones `rec` with `opacity = 1.0` and no opacity-group attenuation so `composite_record_text`
/// rasterizes glyphs at full layer opacity (allowing `eff_opacity` to be applied once after
/// shadow + foreground + mask compositing). When `override_color_argb` is `Some(c)`, replaces
/// text color (e.g. `0xFFFF_FFFF` for an opaque `text-shadow` coverage pass).
pub(crate) fn make_unmodulated_text_record(
    rec: &PaintRecord,
    override_color_argb: Option<u32>,
) -> PaintRecord {
    let mut cloned = rec.clone();
    cloned.opacity = 1.0;
    cloned.opacity_group = None;
    cloned.opacity_group_has_ancestor_bg = false;
    if let PaintContent::Text {
        ref mut color_argb, ..
    } = cloned.content
    {
        *color_argb = override_color_argb.unwrap_or_else(|| {
            resolve_masked_text_color_and_opacity(rec, *color_argb).0
        });
    }
    cloned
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

/// Scales a premultiplied RGBA8 buffer uniformly by `opacity` (`0.0..=1.0`).
pub(crate) fn apply_uniform_opacity_to_premul_rgba(rgba: &mut [u8], opacity: f32) {
    let op_u = (opacity.clamp(0.0, 1.0) * 255.0).round() as u32;
    if op_u >= 255 {
        return;
    }
    if op_u == 0 {
        rgba.fill(0);
        return;
    }
    for ch in rgba.iter_mut() {
        *ch = ((u32::from(*ch) * op_u + 127) / 255) as u8;
    }
}

/// Composites optional CSS `text-shadow` layers (from opaque `shadow_coverage_alpha`) behind
/// `fg_canvas` at full opacity, modulates the combined layer by `alpha_mask`, and applies
/// `eff_opacity` once so translucent or transparent text and `opacity < 1` match Web/iOS/Android.
pub(crate) fn composite_masked_text_layers(
    mut fg_canvas: BackdropCanvas,
    shadow_coverage_alpha: Option<&[u8]>,
    shadows: &[CssShadow],
    eff_scale: f32,
    alpha_mask: &[u8],
    eff_opacity: f32,
) -> Vec<u8> {
    let pw = fg_canvas.w;
    let ph = fg_canvas.h;
    if !shadows.is_empty() {
        if let Some(cov) = shadow_coverage_alpha {
            if let Some((shadow_bmp, ox, oy)) =
                raster_text_shadows_premul_rgba(cov, pw, ph, shadows, eff_scale)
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
    }
    apply_mask_to_premul_rgba_with_offset(&mut fg_canvas.rgba, pw, ph, 0, 0, pw, ph, alpha_mask);
    apply_uniform_opacity_to_premul_rgba(&mut fg_canvas.rgba, eff_opacity);
    fg_canvas.rgba
}

/// Computes a collision-free cache key for a masked `PaintContent::Text` image covering mask alpha,
/// tag vertical-centering rules, box dimensions, effective scale, `text-decoration`,
/// `underline-offset`, `text-shadow`, and all typography/opacity inputs.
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Arc;

    use bake_core::doc::{Doc, HostCallbacks};
    use bake_core::paint_effects::mask_layout_spec;
    use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
    use bake_core::tags::{Tag, VIEW_KIND_TEXT};
    use bake_css::{CssFontSmoothing, Rgba};

    use crate::images::DecodedMedia;
    use crate::mask::build_alpha_mask;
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
    fn canvas_metrics_anchors_to_fx_src_and_downscales_below_one() {
        let normal = compute_masked_text_canvas_metrics(112.5, 50.0, 100.0, 40.0, 48.0, 24.0, 2.0)
            .expect("valid metrics");
        assert_eq!((normal.pw, normal.ph), (96, 48));
        assert!((normal.eff_scale - 2.0).abs() < 1e-4);
        assert_eq!((normal.x0, normal.y0), (25, 20));

        // 8192x4096 at 1x -> downscaled to 4096x2048 with eff_scale = 0.5 (< 1.0).
        let sub_one =
            compute_masked_text_canvas_metrics(120.0, 40.0, 100.0, 20.0, 8192.0, 4096.0, 1.0)
                .expect("sub-1 eff_scale metrics");
        assert_eq!((sub_one.pw, sub_one.ph), (MAX_MASK_BITMAP_DIM, 2048));
        assert!((sub_one.eff_scale - 0.5).abs() < 1e-4);
        assert_eq!((sub_one.x0, sub_one.y0), (10, 10));

        let rects = compute_decoration_rects(10.0, 80.0, 24.0, 12.0, 16.0, 3, Some(2.0), 0.5);
        assert_eq!(rects.len(), 2);
        assert_eq!((rects[0][0], rects[0][2]), (5, 45));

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
    fn transparent_text_casts_full_masked_shadow_and_opacity_applies_once() {
        let full_mask = vec![255u8; 48 * 48];
        let shadow = CssShadow {
            x: 4.0,
            y: 4.0,
            blur: 0.0,
            spread: 0.0,
            inset: false,
            color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
        };

        // Case 1: `color: transparent` -> empty foreground canvas, opaque shadow coverage still casts full red shadow.
        let fg_transparent = BackdropCanvas::new(0, 0, 48, 48, 0);
        let mut cov_canvas = BackdropCanvas::new(0, 0, 48, 48, 0);
        let scissor = cov_canvas.full_scissor();
        cov_canvas.fill_rect(16, 16, 24, 24, 0xFFFF_FFFF, 1.0, scissor);
        let cov_alpha: Vec<u8> = cov_canvas.rgba.chunks_exact(4).map(|p| p[3]).collect();

        let trans_out =
            composite_masked_text_layers(fg_transparent, Some(&cov_alpha), &[shadow], 1.0, &full_mask, 1.0);
        // Unshifted interior (17, 17) stays transparent; shifted shadow pixel (21, 21) is opaque red.
        assert_eq!(trans_out[(17 * 48 + 17) * 4 + 3], 0);
        let s_off = (21 * 48 + 21) * 4;
        assert_eq!(&trans_out[s_off..s_off + 4], &[255, 0, 0, 255]);

        // Case 2: `opacity: 0.5` with overlapping opaque foreground + shadow yields uniform alpha ~128, not ~191.
        let mut fg_opaque = BackdropCanvas::new(0, 0, 48, 48, 0);
        fg_opaque.fill_rect(16, 16, 24, 24, 0xFFFF_FFFF, 1.0, scissor);
        let overlap_out =
            composite_masked_text_layers(fg_opaque, Some(&cov_alpha), &[shadow], 1.0, &full_mask, 0.5);
        // (21, 21) is covered by both glyph and shifted shadow -> must have alpha ~128 (within ±1).
        let ov_alpha = overlap_out[(21 * 48 + 21) * 4 + 3];
        assert!((ov_alpha as i32 - 128).abs() <= 1, "expected uniform opacity alpha ~128, got {ov_alpha}");
        // (25, 25) is shadow-only -> also alpha ~128.
        let sh_alpha = overlap_out[(25 * 48 + 25) * 4 + 3];
        assert!((sh_alpha as i32 - 128).abs() <= 1, "expected shadow-only alpha ~128, got {sh_alpha}");

        // Verify unmodulated record helper strips opacity & replaces color for shadow coverage pass.
        let mut half_rec = sample_text_record(Tag::Span, 48.0, 48.0);
        half_rec.opacity = 0.5;
        if let PaintContent::Text { ref mut color_argb, .. } = half_rec.content {
            *color_argb = 0x0011_2233;
        }
        let cov_rec = make_unmodulated_text_record(&half_rec, Some(0xFFFF_FFFF));
        assert_eq!(cov_rec.opacity, 1.0);
        assert!(matches!(cov_rec.content, PaintContent::Text { color_argb: 0xFFFF_FFFF, .. }));
    }

    #[test]
    fn span_scene_record_and_decorations_are_clipped_by_circle_mask() {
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
            let rec = scene.records.iter().find(|r| r.tag == Tag::Span).expect("span record");
            assert!(rec.css_background.mask.is_active());
            assert!(matches!(&rec.content, PaintContent::Text { text, .. } if text == "HI"));

            let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="black"/></svg>"#;
            let media = DecodedMedia::Svg { xml: svg.to_owned(), natural_w: 24.0, natural_h: 24.0 };
            let alpha = build_alpha_mask(
                48.0, 48.0, 48, 48, 1.0,
                &rec.css_background.mask,
                &mask_layout_spec(&rec.css_background.mask),
                Some(&media),
            ).unwrap();

            let mut fg = BackdropCanvas::new(0, 0, 48, 48, 0);
            let scissor = fg.full_scissor();
            fg.fill_rect(0, 0, 48, 48, 0xFFFF_FFFF, 1.0, scissor);
            let out = composite_masked_text_layers(fg, None, &[], 1.0, &alpha, 1.0);
            assert_eq!(out[3], 0);
            assert_eq!(out[(24 * 48 + 24) * 4 + 3], 255);
        }
    }
}
