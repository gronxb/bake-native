//! Backdrop cache fingerprinting and box/border/ring/effect software compositing.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use bake_core::paint_effects::{
    BoxEffectSpec, effects_outsets, has_box_effects, raster_box_effects_premul_rgba,
};

use super::canvas::BackdropCanvas;
use crate::decorations::Decoration;
use crate::scene::{PaintContent, PaintRecord};
use crate::text_lines::PageLines;

pub(crate) fn shift_backdrop_records(records: &[PaintRecord], dx: f32, dy: f32) -> Vec<PaintRecord> {
    if dx.abs() <= 1e-4 && dy.abs() <= 1e-4 {
        return records.to_vec();
    }
    records
        .iter()
        .map(|rec| {
            let mut shifted = rec.clone();
            if shifted.has_general_transform() {
                shifted.transform.tx += dx;
                shifted.transform.ty += dy;
            } else {
                shifted.bounds.x += dx;
                shifted.bounds.y += dy;
            }
            if let Some(ref mut clip) = shifted.clip_rect {
                clip.x += dx;
                clip.y += dy;
            }
            if let Some(ref mut clip) = shifted.content_clip {
                clip.x += dx;
                clip.y += dy;
            }
            shifted
        })
        .collect()
}

pub(super) fn fingerprint_backdrop(
    records: &[PaintRecord],
    target: &PaintRecord,
    cap: (i32, i32, u32, u32),
    blur_css: f32,
    scale: f32,
    root_bg_argb: u32,
    page_lines: &PageLines,
    image_ready: &impl Fn(&str) -> Option<(u32, u32)>,
) -> u64 {
    let mut h = DefaultHasher::new();
    cap.hash(&mut h);
    blur_css.to_bits().hash(&mut h);
    scale.to_bits().hash(&mut h);
    root_bg_argb.hash(&mut h);
    target.bounds.x.to_bits().hash(&mut h);
    target.bounds.y.to_bits().hash(&mut h);
    target.bounds.w.to_bits().hash(&mut h);
    target.bounds.h.to_bits().hash(&mut h);
    records.len().hash(&mut h);
    let cap_l = cap.0 as f32 / scale;
    let cap_t = cap.1 as f32 / scale;
    let cap_r = (cap.0 + cap.2 as i32) as f32 / scale;
    let cap_b = (cap.1 + cap.3 as i32) as f32 / scale;
    for r in records {
        let wb = r.world_aabb();
        if wb.x + wb.w + 32.0 < cap_l
            || wb.x - 32.0 > cap_r
            || wb.y + wb.h + 32.0 < cap_t
            || wb.y - 32.0 > cap_b
        {
            continue;
        }
        r.node_ptr.hash(&mut h);
        r.bounds.x.to_bits().hash(&mut h);
        r.bounds.y.to_bits().hash(&mut h);
        r.bounds.w.to_bits().hash(&mut h);
        r.bounds.h.to_bits().hash(&mut h);
        r.transform.a.to_bits().hash(&mut h);
        r.transform.b.to_bits().hash(&mut h);
        r.transform.c.to_bits().hash(&mut h);
        r.transform.d.to_bits().hash(&mut h);
        r.transform.tx.to_bits().hash(&mut h);
        r.transform.ty.to_bits().hash(&mut h);
        if let Some(c) = r.clip_rect {
            1u8.hash(&mut h);
            c.x.to_bits().hash(&mut h);
            c.y.to_bits().hash(&mut h);
            c.w.to_bits().hash(&mut h);
            c.h.to_bits().hash(&mut h);
        } else {
            0u8.hash(&mut h);
        }
        if let Some(c) = r.content_clip {
            1u8.hash(&mut h);
            c.x.to_bits().hash(&mut h);
            c.y.to_bits().hash(&mut h);
            c.w.to_bits().hash(&mut h);
            c.h.to_bits().hash(&mut h);
        } else {
            0u8.hash(&mut h);
        }
        r.bg_argb.hash(&mut h);
        // A foreground filter on a box behind the target changes the sampled pixels.
        r.css_effects.filter.len().hash(&mut h);
        for op in &r.css_effects.filter {
            use bake_css::CssFilterOp::*;
            std::mem::discriminant(op).hash(&mut h);
            match *op {
                Blur(v) | Brightness(v) | Contrast(v) | Grayscale(v) | Opacity(v) | Saturate(v) => {
                    v.to_bits().hash(&mut h);
                }
                DropShadow(s) => {
                    let c = s.color;
                    [s.x, s.y, s.blur, s.spread, c.r, c.g, c.b, c.a].map(f64::to_bits).hash(&mut h);
                }
                Unsupported => {}
            }
        }
        r.border_colors.hash(&mut h);
        r.ring_color_argb.hash(&mut h);
        r.opacity.to_bits().hash(&mut h);
        match &r.content {
            PaintContent::Text {
                text,
                fragments,
                color_argb,
                font_size,
                font_weight,
                italic,
                font_variant_numeric,
                underline_offset,
                letter_spacing,
                ..
            } => {
                1u8.hash(&mut h);
                text.hash(&mut h);
                color_argb.hash(&mut h);
                font_size.to_bits().hash(&mut h);
                font_variant_numeric.hash(&mut h);
                underline_offset.map(f32::to_bits).hash(&mut h);
                letter_spacing.to_bits().hash(&mut h);
                (font_weight, italic).hash(&mut h);
                // Where the page broke the text, and where it put each line.
                for line in page_lines.of(r.node_ptr) {
                    (line.text.len(), line.ellipsis, line.x.to_bits()).hash(&mut h);
                }
                // Each piece is drawn in the place and the look of its own run.
                for piece in fragments {
                    let (f, run) = (piece.frame, &piece.run);
                    [f.x, f.y, f.w, f.h, run.font_size, run.letter_spacing].map(f32::to_bits).hash(&mut h);
                    (run.argb, run.weight, run.italic).hash(&mut h);
                }
            }
            PaintContent::Svg { xml, color_argb } => {
                2u8.hash(&mut h);
                xml.len().hash(&mut h);
                color_argb.hash(&mut h);
            }
            PaintContent::Image {
                src,
                object_fit,
                pos_x_pct,
                pos_x_px,
                pos_y_pct,
                pos_y_px,
                insets,
            } => {
                3u8.hash(&mut h);
                src.hash(&mut h);
                object_fit.hash(&mut h);
                pos_x_pct.to_bits().hash(&mut h);
                pos_x_px.to_bits().hash(&mut h);
                pos_y_pct.to_bits().hash(&mut h);
                pos_y_px.to_bits().hash(&mut h);
                for inset in insets {
                    inset.to_bits().hash(&mut h);
                }
                image_ready(src).hash(&mut h);
            }
            PaintContent::Control {
                checked,
                fraction,
                value,
                placeholder_color_argb,
                font_variant_numeric,
                face,
                scroll,
                ..
            } => {
                4u8.hash(&mut h);
                checked.hash(&mut h);
                fraction.to_bits().hash(&mut h);
                value.hash(&mut h);
                placeholder_color_argb.hash(&mut h);
                font_variant_numeric.hash(&mut h);
                face.families.hash(&mut h);
                face.italic.hash(&mut h);
                scroll.x.to_bits().hash(&mut h);
                scroll.y.to_bits().hash(&mut h);
            }
            _ => {}
        }
    }
    h.finish()
}

pub(super) fn composite_record_box(
    canvas: &mut BackdropCanvas,
    rec: &PaintRecord,
    scale: f32,
    scissor: [i32; 4],
) {
    let bw = rec.bounds.w;
    let bh = rec.bounds.h;
    if !(bw > 0.0 && bh > 0.0) || rec.opacity <= 0.001 {
        return;
    }
    let clamped_r = rec.radius;
    let uniform_border = rec.border.uniform;
    let has_border = rec.border.visible;
    let has_effects = !rec.has_general_transform()
        && (has_box_effects(&rec.css_effects, rec.border_is_ring)
            || crate::gradients::needs_image(&rec.css_background));

    if has_effects {
        let [ot, _or, _ob, ol] = effects_outsets(&rec.css_effects, scale);
        let spec = BoxEffectSpec {
            w: bw,
            h: bh,
            radii: clamped_r,
            border_widths: if has_border && !rec.border_is_ring {
                rec.border_widths
            } else {
                [0.0; 4]
            },
            border_color: if has_border && !rec.border_is_ring {
                uniform_border.unwrap_or(0)
            } else {
                0
            },
            bg_argb: rec.bg_argb,
            text_color_argb: rec.text_color_argb,
            background_clip: rec.background_clip,
            css_background: rec.css_background.clone(),
            css_effects: rec.css_effects.clone(),
            children: Vec::new(),
            clip_children: rec.content_clip.is_some(),
            ua_focus_ring: false,
        };
        if let Some(bmp) = raster_box_effects_premul_rgba(&spec, scale) {
            let dx = ((rec.bounds.x - ol) * scale).round() as i32;
            let dy = ((rec.bounds.y - ot) * scale).round() as i32;
            canvas.blit_premul_rgba(
                dx,
                dy,
                bmp.width,
                bmp.height,
                &bmp.premul_rgba,
                rec.opacity,
                scissor,
            );
        }
        return;
    }

    let has_bg = ((rec.bg_argb >> 24) & 0xFF) > 0;
    let bx0 = (rec.bounds.x * scale).round() as i32;
    let by0 = (rec.bounds.y * scale).round() as i32;
    let bx1 = ((rec.bounds.x + bw) * scale).round() as i32;
    let by1 = ((rec.bounds.y + bh) * scale).round() as i32;
    let px_w = (bx1 - bx0).max(1) as u32;
    let px_h = (by1 - by0).max(1) as u32;

    let any_radius = clamped_r.iter().any(|&r| r > 0.0);
    if let Some(shape) = rec.sided_box(rec.bg_argb) {
        let sided = Decoration::Sided { shape, sub: [0; 2], piece: None };
        if let Some(img) = sided.raster(px_w, px_h, scale) {
            let (w, h) = img.dimensions();
            canvas.blit_straight_bgra(bx0, by0, w, h, img.as_raw(), rec.opacity, scissor);
        }
    } else if (has_bg || (has_border && !rec.border_is_ring && uniform_border.is_some())) && any_radius {
        let dec = Decoration::Rounded {
            radii: clamped_r,
            widths: if has_border && !rec.border_is_ring {
                rec.border_widths
            } else {
                [0.0; 4]
            },
            border: if has_border && !rec.border_is_ring {
                uniform_border.unwrap_or(0)
            } else {
                0
            },
            background: rec.bg_argb,
            padding_clip: rec.border.padding.is_some(),
            sub_x: 0,
            sub_y: 0,
        };
        if let Some(img) = dec.raster(px_w, px_h, scale) {
            canvas.blit_straight_bgra(
                bx0,
                by0,
                img.width(),
                img.height(),
                img.as_raw(),
                rec.opacity,
                scissor,
            );
        }
    } else {
        if has_bg {
            canvas.fill_rect(bx0, by0, bx1, by1, rec.bg_argb, rec.opacity, scissor);
        }
        if has_border && !rec.border_is_ring {
            let [bt, br, bb, bl] = rec.border_widths.map(|w| (w * scale).round() as i32);
            // One color: the corners belong to the top and the bottom, so a translucent border is
            // not painted twice there.
            let (side_y0, side_y1) =
                if uniform_border.is_some() { (by0 + bt, by1 - bb) } else { (by0, by1) };
            if bt > 0 {
                canvas.fill_rect(
                    bx0,
                    by0,
                    bx1,
                    by0 + bt,
                    rec.border_colors[0],
                    rec.opacity,
                    scissor,
                );
            }
            if bb > 0 {
                canvas.fill_rect(
                    bx0,
                    by1 - bb,
                    bx1,
                    by1,
                    rec.border_colors[2],
                    rec.opacity,
                    scissor,
                );
            }
            if bl > 0 {
                canvas.fill_rect(
                    bx0,
                    side_y0,
                    bx0 + bl,
                    side_y1,
                    rec.border_colors[3],
                    rec.opacity,
                    scissor,
                );
            }
            if br > 0 {
                canvas.fill_rect(
                    bx1 - br,
                    side_y0,
                    bx1,
                    side_y1,
                    rec.border_colors[1],
                    rec.opacity,
                    scissor,
                );
            }
        }
    }

    // Outer spread-only ring (Tailwind `ring-*`)
    let draw_outer_ring = |canvas: &mut BackdropCanvas, widths: [f32; 4], color: u32| {
        if ((color >> 24) & 0xFF) == 0 || widths.iter().all(|&w| w <= 0.0) {
            return;
        }
        let [t, r, b, l] = widths.map(|w| w.max(0.0));
        let rw = bw + l + r;
        let rh = bh + t + b;
        let r_x0 = ((rec.bounds.x - l) * scale).round() as i32;
        let r_y0 = ((rec.bounds.y - t) * scale).round() as i32;
        let r_w = (rw * scale).round().max(1.0) as u32;
        let r_h = (rh * scale).round().max(1.0) as u32;
        let dec = Decoration::Rounded {
            radii: rec.ring_radii,
            widths,
            border: color,
            background: 0,
            padding_clip: false,
            sub_x: 0,
            sub_y: 0,
        };
        if let Some(img) = dec.raster(r_w, r_h, scale) {
            canvas.blit_straight_bgra(
                r_x0,
                r_y0,
                img.width(),
                img.height(),
                img.as_raw(),
                rec.opacity,
                scissor,
            );
        }
    };
    if rec.border_is_ring && has_border {
        draw_outer_ring(canvas, rec.border_widths, uniform_border.unwrap_or(0));
    }
    if rec.ring_width > 0.0 && ((rec.ring_color_argb >> 24) & 0xFF) > 0 {
        draw_outer_ring(canvas, [rec.ring_width; 4], rec.ring_color_argb);
    }
}

#[cfg(test)]
#[path = "box_composite_side_tests.rs"]
mod side_tests;

#[cfg(test)]
#[path = "text_key_tests.rs"]
mod text_key_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backdrop::backdrop_blur_css_px;
    use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
    use bake_core::tags::Tag;

    pub(super) fn sample_record(bounds: Frame, opacity: f32, content: PaintContent) -> PaintRecord {
        PaintRecord {
            node_ptr: 1,
            tag: Tag::View,
            bounds,
            transform: Transform2D::IDENTITY,
            clip_rect: Some(Frame { x: 0.0, y: 0.0, w: 400.0, h: 400.0 }),
            content_clip: None,
            bg_argb: 0xFFFF_0000,
            bg_image: None,
            gradient: GradientSpec::default(),
            css_background: bake_css::Rare::new(),
            css_effects: bake_css::Rare::new(),
            text_color_argb: 0xFF00_0000,
            radius: [0.0; 4],
            radius_y: None,
            border: Default::default(),
            border_widths: [0.0; 4],
            border_colors: [0; 4],
            border_styles: [0; 4],
            border_is_ring: false,
            ring_width: 0.0,
            ring_radii: [0.; 4],
            ring_color_argb: 0,
            background_clip: 0,
            opacity,
            opacity_group: None,
            opacity_group_has_ancestor_bg: false,
            shadow: ShadowSpec::default(),
            shadow_spread: 0.,
            shadow_inset: false,
            handlers: 0,
            focus_visible: false,
            dark_mode: false,
            subpixel_transform: false,
            content,
        }
    }

    #[test]
    fn filtered_pixels_are_sampled_and_blurred_across_the_background_edge() {
        let mut rec = sample_record(Frame { x: 0.0, y: 0.0, w: 8.0, h: 8.0 }, 1.0, PaintContent::Box);
        let key = |r: &PaintRecord| {
            fingerprint_backdrop(std::slice::from_ref(r), r, (0, 0, 16, 8), 2.0, 1.0, 0xFF00_0000, &PageLines::default(), &|_| None)
        };
        let raw = key(&rec);
        rec.css_effects.write().filter.push(bake_css::CssFilterOp::Grayscale(1.0));
        assert_ne!(raw, key(&rec));
        let mut canvas = BackdropCanvas::new(0, 0, 16, 8, 0xFF00_0000);
        composite_record_box(&mut canvas, &rec, 1.0, [0, 0, 16, 8]);
        let gray = canvas.rgba[0];
        assert!(gray > 0 && gray < 255);
        assert_eq!(&canvas.rgba[..4], &[gray, gray, gray, 255]);
        let edge = 8 * 4;
        assert_eq!(canvas.rgba[edge], 0);
        bake_core::paint_effects::blur_premul_rgba_mirror(&mut canvas.rgba, 16, 8, 2.0);
        assert!(canvas.rgba[edge] > 0 && canvas.rgba[edge] < gray);
    }

    #[test]
    fn fingerprint_tracks_opacity_transform_and_image_ready_transitions() {
        let target = sample_record(Frame { x: 0.0, y: 0.0, w: 200.0, h: 200.0 }, 1.0, PaintContent::Box);
        let cap = (0, 0, 200, 200);

        let mut behind = sample_record(Frame { x: 20.0, y: 20.0, w: 100.0, h: 100.0 }, 0.0, PaintContent::Box);
        let k_op0 = fingerprint_backdrop(&[behind.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| None);
        behind.opacity = 0.5;
        let k_op05 = fingerprint_backdrop(&[behind.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| None);
        behind.opacity = 1.0;
        let k_op1 = fingerprint_backdrop(&[behind.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| None);
        assert_ne!(k_op0, k_op05);
        assert_ne!(k_op05, k_op1);

        // General transform transition changes fingerprint even when local bounds stay fixed.
        let mut xformed = sample_record(Frame { x: 0.0, y: 0.0, w: 80.0, h: 80.0 }, 1.0, PaintContent::Box);
        xformed.transform = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 100.0, ty: 20.0 };
        let k_rot0 = fingerprint_backdrop(&[xformed.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| None);
        xformed.transform.tx = 120.0;
        let k_rot1 = fingerprint_backdrop(&[xformed], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| None);
        assert_ne!(k_rot0, k_rot1);

        // Async image finishing decode and inset/content_clip changes invalidate the backdrop fingerprint.
        let mut img_rec = sample_record(
            Frame { x: 10.0, y: 10.0, w: 80.0, h: 80.0 },
            1.0,
            PaintContent::Image {
                src: "asset://hero.png".to_owned(),
                object_fit: 0,
                pos_x_pct: 0.5,
                pos_x_px: 0.0,
                pos_y_pct: 0.5,
                pos_y_px: 0.0,
                insets: [0.0; 4],
            },
        );
        let k_pending = fingerprint_backdrop(&[img_rec.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| None);
        let k_ready = fingerprint_backdrop(&[img_rec.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| Some((64, 64)));
        assert_ne!(k_pending, k_ready);
        if let PaintContent::Image { ref mut insets, .. } = img_rec.content {
            *insets = [4.0, 4.0, 4.0, 4.0];
        }
        let k_insets = fingerprint_backdrop(&[img_rec.clone()], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| Some((64, 64)));
        assert_ne!(k_ready, k_insets);
        img_rec.content_clip = Some(Frame { x: 14.0, y: 14.0, w: 72.0, h: 72.0 });
        let k_cclip = fingerprint_backdrop(&[img_rec], &target, cap, 8.0, 1.0, 0xFFFF_FFFF, &PageLines::default(), &|_| Some((64, 64)));
        assert_ne!(k_insets, k_cclip);
    }

    #[test]
    fn backdrop_blur_css_px_skips_fully_transparent_target_and_restores_on_fade_in() {
        let mut target = sample_record(Frame { x: 0.0, y: 0.0, w: 100.0, h: 100.0 }, 0.0, PaintContent::Box);
        target.css_effects.write().backdrop_filter.push(bake_css::CssFilterOp::Blur(8.0));
        assert_eq!(backdrop_blur_css_px(&target), None);
        target.opacity = 0.25;
        assert_eq!(backdrop_blur_css_px(&target), Some(8.0));
        target.opacity = 1.0;
        assert_eq!(backdrop_blur_css_px(&target), Some(8.0));
    }

    #[test]
    fn shift_backdrop_records_offsets_normal_transformed_and_clip_rects() {
        let normal = sample_record(Frame { x: 10.0, y: 20.0, w: 50.0, h: 30.0 }, 1.0, PaintContent::Box);
        let mut xformed = sample_record(Frame { x: 0.0, y: 0.0, w: 40.0, h: 40.0 }, 1.0, PaintContent::Box);
        xformed.transform = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 50.0, ty: 10.0 };
        xformed.content_clip = Some(Frame { x: 5.0, y: 6.0, w: 20.0, h: 20.0 });

        let shifted = shift_backdrop_records(&[normal, xformed], 0.0, 34.0);
        assert_eq!(shifted[0].bounds.y, 54.0);
        assert_eq!(shifted[0].clip_rect.unwrap().y, 34.0);
        assert_eq!(shifted[1].bounds.y, 0.0);
        assert_eq!(shifted[1].transform.ty, 44.0);
        assert_eq!(shifted[1].content_clip.unwrap().y, 40.0);
    }
}
