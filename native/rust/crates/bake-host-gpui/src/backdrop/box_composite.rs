//! Backdrop cache fingerprinting and box/border/ring/effect software compositing.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use bake_core::paint_effects::{
    BoxEffectSpec, effects_outsets, has_box_effects, raster_box_effects_premul_rgba,
};

use super::canvas::BackdropCanvas;
use crate::decorations::Decoration;
use crate::element::clamp_css_radii;
use crate::scene::{PaintContent, PaintRecord};

pub(super) fn fingerprint_backdrop(
    records: &[PaintRecord],
    target: &PaintRecord,
    cap: (i32, i32, u32, u32),
    blur_css: f32,
    scale: f32,
    root_bg_argb: u32,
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
        if r.bounds.x + r.bounds.w + 32.0 < cap_l
            || r.bounds.x - 32.0 > cap_r
            || r.bounds.y + r.bounds.h + 32.0 < cap_t
            || r.bounds.y - 32.0 > cap_b
        {
            continue;
        }
        r.node_ptr.hash(&mut h);
        r.bounds.x.to_bits().hash(&mut h);
        r.bounds.y.to_bits().hash(&mut h);
        r.bounds.w.to_bits().hash(&mut h);
        r.bounds.h.to_bits().hash(&mut h);
        r.bg_argb.hash(&mut h);
        r.border_colors.hash(&mut h);
        r.ring_color_argb.hash(&mut h);
        r.opacity.to_bits().hash(&mut h);
        match &r.content {
            PaintContent::Text {
                text,
                color_argb,
                font_size,
                font_variant_numeric,
                underline_offset,
                ..
            } => {
                1u8.hash(&mut h);
                text.hash(&mut h);
                color_argb.hash(&mut h);
                font_size.to_bits().hash(&mut h);
                font_variant_numeric.hash(&mut h);
                underline_offset.map(f32::to_bits).hash(&mut h);
            }
            PaintContent::Svg { xml, color_argb } => {
                2u8.hash(&mut h);
                xml.len().hash(&mut h);
                color_argb.hash(&mut h);
            }
            PaintContent::Image { src, .. } => {
                3u8.hash(&mut h);
                src.hash(&mut h);
            }
            PaintContent::Control {
                checked,
                fraction,
                value,
                placeholder_color_argb,
                font_variant_numeric,
                ..
            } => {
                4u8.hash(&mut h);
                checked.hash(&mut h);
                fraction.to_bits().hash(&mut h);
                value.hash(&mut h);
                placeholder_color_argb.hash(&mut h);
                font_variant_numeric.hash(&mut h);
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
    let clamped_r = clamp_css_radii(rec.radius, bw, bh);
    let uniform_border = rec.uniform_border_color();
    let has_border = rec.has_visible_border();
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
            children: rec.effect_children.clone(),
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
    if (has_bg || (has_border && !rec.border_is_ring && uniform_border.is_some())) && any_radius {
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
            padding_clip: rec.padding_box(clamped_r).is_some(),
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
                    by0,
                    bx0 + bl,
                    by1,
                    rec.border_colors[3],
                    rec.opacity,
                    scissor,
                );
            }
            if br > 0 {
                canvas.fill_rect(
                    bx1 - br,
                    by0,
                    bx1,
                    by1,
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
        let spread = |rad: f32, wa: f32, wb: f32| {
            if rad > 0.0 { rad + wa.max(wb) } else { 0.0 }
        };
        let r_radii = [
            spread(clamped_r[0], t, l),
            spread(clamped_r[1], t, r),
            spread(clamped_r[2], b, r),
            spread(clamped_r[3], b, l),
        ];
        let r_x0 = ((rec.bounds.x - l) * scale).round() as i32;
        let r_y0 = ((rec.bounds.y - t) * scale).round() as i32;
        let r_w = (rw * scale).round().max(1.0) as u32;
        let r_h = (rh * scale).round().max(1.0) as u32;
        let dec = Decoration::Rounded {
            radii: r_radii,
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
