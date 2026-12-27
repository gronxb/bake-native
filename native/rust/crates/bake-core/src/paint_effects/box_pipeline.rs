//! Offscreen box effects and text-shadow rasterization pipelines.

use bake_css::{CssFilterOp, CssShadow};
use bake_svg::{clamp_border_radii, BoxCanvas, RoundedRect, ShadowClip, Transform};

use super::border_sides::BorderSides;
use super::filters::{apply_color_filter, apply_drop_shadow, blur_premul_rgba};
use super::focus_ring::{focus_ring, focus_ring_colors, paint_focus_ring};
use super::geometry::{
    adjust_shadow_radius, argb_to_svg_rgba, composite_premul_over, effects_outsets_for_spec,
    make_rrect, needs_gradient_image, padding_rrect, svg_rgba,
};
use super::gradient::composite_gradient_into;
use super::mask_composite::{MaskedBgImageLayer, composite_bg_image_into_premul_rgba};
use super::outline::paint_outline;
use super::sided_box::paint_border_sides;
use super::{BoxEffectSpec, RasterizedBitmap};

/// Rasterize a box's CSS effects (shadows, background/gradient, inset shadows, border, optional
/// filtered children, outline, and CSS filter chain) into a premultiplied RGBA8 bitmap.
pub fn raster_box_effects_premul_rgba(spec: &BoxEffectSpec, scale: f32) -> Option<RasterizedBitmap> {
    raster_box_effects_premul_rgba_subpixel(spec, scale, 0, 0)
}

/// Like [`raster_box_effects_premul_rgba`], shifted by `(sub_x_q / 4, sub_y_q / 4)` device pixels
/// (with `+1` device pixel canvas padding along any shifted axis) for fractional CSS transforms.
pub fn raster_box_effects_premul_rgba_subpixel(
    spec: &BoxEffectSpec,
    scale: f32,
    sub_x_q: u8,
    sub_y_q: u8,
) -> Option<RasterizedBitmap> {
    raster_box_effects_premul_rgba_inner(spec, scale, sub_x_q, sub_y_q, None, None)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn raster_box_effects_premul_rgba_inner(
    spec: &BoxEffectSpec,
    scale: f32,
    sub_x_q: u8,
    sub_y_q: u8,
    per_side_borders: Option<([f32; 4], [u32; 4])>,
    bg_image: Option<&MaskedBgImageLayer<'_>>,
) -> Option<RasterizedBitmap> {
    if !(spec.w > 0.0 && spec.h > 0.0) {
        return None;
    }
    let fx = &spec.css_effects;
    let [ot, or, ob, ol] = effects_outsets_for_spec(spec, scale);
    let pad_x = u32::from(sub_x_q > 0);
    let pad_y = u32::from(sub_y_q > 0);
    let cw = ((spec.w + ol + or) * scale).round().max(1.0) as u32 + pad_x;
    let ch = ((spec.h + ot + ob) * scale).round().max(1.0) as u32 + pad_y;
    if cw > 4096 || ch > 4096 || (cw as u64) * (ch as u64) > 2_097_152 {
        return None;
    }

    let ox_px = (ol * scale).round() as f64 + f64::from(sub_x_q) * 0.25;
    let oy_px = (ot * scale).round() as f64 + f64::from(sub_y_q) * 0.25;
    let mut canvas = BoxCanvas::new(
        cw,
        ch,
        Transform::new(scale as f64, 0.0, 0.0, scale as f64, ox_px, oy_px),
        (0, 0),
    )?;

    let clamped_r = clamp_border_radii(spec.w as f64, spec.h as f64, spec.radii.map(f64::from))
        .map(|v| v as f32);
    let outer = RoundedRect::new(0.0, 0.0, spec.w, spec.h, clamped_r.map(|v| (v, v)));
    let inner = padding_rrect(0.0, 0.0, spec.w, spec.h, clamped_r, spec.border_widths);

    // 1. Outer box-shadows (back-to-front)
    for s in fx.box_shadow.iter().rev().filter(|s| !s.inset) {
        let sp = s.spread as f32;
        let sr = clamped_r.map(|r| adjust_shadow_radius(r, sp));
        let shape = make_rrect(-sp, -sp, spec.w + 2.0 * sp, spec.h + 2.0 * sp, sr);
        canvas.shadow(
            &shape,
            None,
            (s.blur * 0.5) as f32,
            (s.x as f32, s.y as f32),
            svg_rgba(s.color),
            ShadowClip::Outside(outer),
        );
    }

    // 2. Background (solid or CSS gradient).
    let has_border = spec.border_widths.iter().any(|&b| b > 0.0);
    let opaque_border = has_border && (spec.border_color >> 24) == 0xFF;
    let bg_shape = if spec.background_clip == 1 && has_border {
        inner
    } else if opaque_border {
        padding_rrect(
            0.0,
            0.0,
            spec.w,
            spec.h,
            clamped_r,
            spec.border_widths.map(|b| b * 0.5),
        )
    } else {
        outer
    };
    let has_grad = needs_gradient_image(&spec.css_background);
    if !has_grad && (spec.bg_argb >> 24) > 0 {
        canvas.fill_rrect(&bg_shape, argb_to_svg_rgba(spec.bg_argb));
    }
    let mut rgba = canvas.finish().data;
    if has_grad {
        let (ix, iy, ir, ib) = inner.rect;
        composite_gradient_into(
            &mut rgba,
            cw,
            ch,
            &spec.css_background,
            spec.bg_argb,
            ox_px,
            oy_px,
            (ix, iy, (ir - ix).max(0.0), (ib - iy).max(0.0)),
            &bg_shape,
            scale,
        );
    }
    if let Some(bg) = bg_image {
        composite_bg_image_into_premul_rgba(
            &mut rgba,
            cw,
            ch,
            ox_px,
            oy_px,
            spec.w,
            spec.h,
            scale,
            spec.radii,
            bg,
        );
    }

    // Resume on a fresh BoxCanvas for inset shadows, border, children, and outline.
    let mut top_canvas = BoxCanvas::new(
        cw,
        ch,
        Transform::new(scale as f64, 0.0, 0.0, scale as f64, ox_px, oy_px),
        (0, 0),
    )?;

    // 3. Inset box-shadows (back-to-front, clipped inside padding box)
    let (ix, iy, ir, ib) = inner.rect;
    let iw = (ir - ix).max(0.0);
    let ih = (ib - iy).max(0.0);
    for s in fx.box_shadow.iter().rev().filter(|s| s.inset) {
        let sp = s.spread as f32;
        let hole = RoundedRect::new(
            ix + sp,
            iy + sp,
            (iw - 2.0 * sp).max(0.0),
            (ih - 2.0 * sp).max(0.0),
            inner
                .radii
                .map(|(rx, ry)| (adjust_shadow_radius(rx, -sp), adjust_shadow_radius(ry, -sp))),
        );
        let pad = (s.blur as f32 * 1.5).ceil()
            + s.x.abs() as f32
            + s.y.abs() as f32
            + sp.abs()
            + 4.0;
        let ring = (ix - pad, iy - pad, ir + pad, ib + pad);
        top_canvas.shadow(
            &hole,
            Some(ring),
            (s.blur * 0.5) as f32,
            (s.x as f32, s.y as f32),
            svg_rgba(s.color),
            ShadowClip::Inside(inner),
        );
    }

    // 4. Border ring (or per-side colored borders)
    if let Some((widths @ [bt, br, bb, bl], bc)) = per_side_borders {
        let corners = spec.radii.map(|r| [r; 2]);
        if let Some(sides) = BorderSides::resolve(spec.w, spec.h, widths, [0; 4], corners) {
            paint_border_sides(&mut top_canvas, &sides, [spec.w, spec.h], bc, 1.0 / scale);
        } else {
            let sides = [
                (0.0, 0.0, spec.w, bt, bc[0]),
                ((spec.w - br).max(0.0), 0.0, br, spec.h, bc[1]),
                (0.0, (spec.h - bb).max(0.0), spec.w, bb, bc[2]),
                (0.0, 0.0, bl, spec.h, bc[3]),
            ];
            for (sx, sy, sw, sh, argb) in sides {
                if sw > 0.0 && sh > 0.0 && (argb >> 24) > 0 {
                    let rr = RoundedRect::new(sx, sy, sw, sh, [(0.0, 0.0); 4]);
                    top_canvas.fill_rrect(&rr, argb_to_svg_rgba(argb));
                }
            }
        }
    } else if spec.border_widths.iter().any(|&w| w > 0.0) && (spec.border_color >> 24) > 0 {
        top_canvas.fill_ring(&outer, &inner, argb_to_svg_rgba(spec.border_color));
    }

    // 5. Filtered subtree child boxes (e.g. `.p-blur > .p-dot`, `.p-drop > .p-dot`)
    if !spec.children.is_empty() {
        if spec.clip_children {
            top_canvas.begin_clip_layer(&inner);
        }
        for child in &spec.children {
            let c_r = clamp_border_radii(
                child.w as f64,
                child.h as f64,
                child.radii.map(f64::from),
            )
            .map(|v| v as f32);
            let c_outer = RoundedRect::new(child.x, child.y, child.w, child.h, c_r.map(|v| (v, v)));
            if (child.bg_argb >> 24) > 0 {
                top_canvas.fill_rrect(&c_outer, argb_to_svg_rgba(child.bg_argb));
            }
            if child.border_widths.iter().any(|&w| w > 0.0) && (child.border_color >> 24) > 0 {
                let c_inner =
                    padding_rrect(child.x, child.y, child.w, child.h, c_r, child.border_widths);
                top_canvas.fill_ring(&c_outer, &c_inner, argb_to_svg_rgba(child.border_color));
            }
        }
        if spec.clip_children {
            top_canvas.end_clip_layer();
        }
    }

    // 6. CSS outline
    let outline_rgba = fx
        .outline_color
        .map(svg_rgba)
        .unwrap_or_else(|| argb_to_svg_rgba(spec.text_color_argb));
    paint_outline(
        &mut top_canvas,
        spec.w,
        spec.h,
        clamped_r,
        fx.outline_style,
        fx.outline_width as f32,
        fx.outline_offset as f32,
        outline_rgba,
        scale,
    );
    if spec.ua_focus_ring {
        let lines = focus_ring(
            clamped_r,
            spec.border_widths,
            fx.outline_offset as f32,
            scale,
            focus_ring_colors(false, false),
        );
        paint_focus_ring(&mut top_canvas, [spec.w * scale, spec.h * scale], &lines);
    }

    let top_data = top_canvas.finish().data;
    composite_premul_over(&mut rgba, &top_data);

    // 6b. Pre-rasterized `<svg>` children inside a filtered container (source-over before filter).
    for child in &spec.children {
        let Some((sw, sh, ref pix)) = child.svg_rgba else {
            continue;
        };
        if sw == 0 || sh == 0 || pix.len() < (sw as usize) * (sh as usize) * 4 {
            continue;
        }
        let dst_x0 = (ox_px as f32 + child.x * scale).round() as i32;
        let dst_y0 = (oy_px as f32 + child.y * scale).round() as i32;
        for sy in 0..sh {
            let dy = dst_y0 + sy as i32;
            if dy < 0 || dy >= ch as i32 {
                continue;
            }
            for sx in 0..sw {
                let dx = dst_x0 + sx as i32;
                if dx < 0 || dx >= cw as i32 {
                    continue;
                }
                let si = ((sy * sw + sx) * 4) as usize;
                let sa = pix[si + 3] as u32;
                if sa == 0 {
                    continue;
                }
                let di = ((dy as u32 * cw + dx as u32) * 4) as usize;
                let inv = 255 - sa;
                for k in 0..4 {
                    rgba[di + k] = (pix[si + k] as u32 + (rgba[di + k] as u32 * inv + 127) / 255)
                        .min(255) as u8;
                }
            }
        }
    }

    // 7. CSS filter chain (in declared order)
    for &op in &fx.filter {
        match op {
            CssFilterOp::Blur(sigma) => {
                blur_premul_rgba(&mut rgba, cw, ch, (sigma as f32) * scale)
            }
            CssFilterOp::DropShadow(s) => apply_drop_shadow(&mut rgba, cw, ch, s, scale),
            CssFilterOp::Brightness(_)
            | CssFilterOp::Contrast(_)
            | CssFilterOp::Grayscale(_)
            | CssFilterOp::Opacity(_)
            | CssFilterOp::Saturate(_) => apply_color_filter(&mut rgba, op),
            CssFilterOp::Unsupported => {}
        }
    }

    Some(RasterizedBitmap {
        width: cw,
        height: ch,
        premul_rgba: rgba,
    })
}

/// Rasterize one or more CSS `text-shadow` layers from a line's combined A8 glyph coverage mask
/// (`gw × gh` device pixels). Returns `(premul_rgba_bitmap, offset_left_px, offset_top_px)`
/// relative to the input mask's top-left corner.
pub fn raster_text_shadows_premul_rgba(
    glyph_alpha: &[u8],
    gw: u32,
    gh: u32,
    shadows: &[CssShadow],
    scale: f32,
) -> Option<(RasterizedBitmap, i32, i32)> {
    if gw == 0
        || gh == 0
        || shadows.is_empty()
        || glyph_alpha.len() < (gw as usize) * (gh as usize)
    {
        return None;
    }
    let (mut pad_l, mut pad_t, mut pad_r, mut pad_b) = (0i32, 0i32, 0i32, 0i32);
    for s in shadows {
        let dx = (s.x as f32 * scale).round() as i32;
        let dy = (s.y as f32 * scale).round() as i32;
        let br = ((s.blur as f32 * 1.5) * scale).ceil() as i32 + 2;
        pad_l = pad_l.max(br - dx);
        pad_t = pad_t.max(br - dy);
        pad_r = pad_r.max(br + dx);
        pad_b = pad_b.max(br + dy);
    }
    let cw = gw + (pad_l + pad_r) as u32;
    let ch = gh + (pad_t + pad_b) as u32;
    if cw > 4096 || ch > 4096 {
        return None;
    }
    let mut canvas = BoxCanvas::new(cw, ch, Transform::IDENTITY, (0, 0))?;
    for s in shadows.iter().rev() {
        let dx = pad_l + (s.x as f32 * scale).round() as i32;
        let dy = pad_t + (s.y as f32 * scale).round() as i32;
        let sigma = (s.blur as f32 * 0.5) * scale;
        canvas.blurred_mask(glyph_alpha, gw, dx, dy, sigma, svg_rgba(s.color));
    }
    Some((
        RasterizedBitmap {
            width: cw,
            height: ch,
            premul_rgba: canvas.finish().data,
        },
        -pad_l,
        -pad_t,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paint_effects::{
        effects_outsets, needs_effects_or_complex_gradient, EffectChildBox,
    };
    use bake_css::{
        BackgroundStyle, ConicGradient, CssOutlineStyle, EffectsStyle, GradientStop, Length,
        RadialGradient, RadialShape, RadialSize, Rare, Rgba,
    };

    #[test]
    fn outline_solid_paints_outside_border_box_at_offset() {
        let mut fx = Rare::<EffectsStyle>::new();
        {
            let w = fx.write();
            w.outline_style = CssOutlineStyle::Solid;
            w.outline_width = 3.0;
            w.outline_offset = 4.0;
            w.outline_color = Some(Rgba {
                r: 0.0,
                g: 0.0,
                b: 1.0,
                a: 1.0,
            });
        }
        let spec = BoxEffectSpec {
            w: 40.0,
            h: 30.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFFFF_FFFF,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let outsets = effects_outsets(&spec.css_effects, 1.0);
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        let ox = outsets[3].round() as u32;
        let oy = outsets[0].round() as u32;
        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * bmp.width + x) * 4) as usize;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        assert_eq!(px(ox + 20, oy - 2)[3], 0);
        assert_eq!(px(ox + 20, oy - 5), [0, 0, 255, 255]);
        assert_eq!(px(ox + 20, oy + 15), [255, 255, 255, 255]);
    }

    #[test]
    fn inset_shadow_stays_inside_box() {
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().box_shadow.push(CssShadow {
            x: 0.0,
            y: 0.0,
            blur: 0.0,
            spread: 4.0,
            color: Rgba {
                r: 1.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
            inset: true,
        });
        let spec = BoxEffectSpec {
            w: 40.0,
            h: 30.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFFFF_FFFF,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * bmp.width + x) * 4) as usize;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        assert_eq!(px(20, 2), [255, 0, 0, 255]);
        assert_eq!(px(20, 15), [255, 255, 255, 255]);
    }

    #[test]
    fn radial_and_conic_gradients_trigger_effects_raster() {
        let center = (Length::Percent(50.0), Length::Percent(50.0));
        let stops = vec![
            GradientStop {
                color: Rgba::BLACK,
                position: None,
            },
            GradientStop {
                color: Rgba::WHITE,
                position: None,
            },
        ];
        let mut bg = Rare::<BackgroundStyle>::new();
        let fx = Rare::<EffectsStyle>::new();
        assert!(!needs_effects_or_complex_gradient(&bg, &fx, false));
        bg.write().background_radial = Some(RadialGradient {
            shape: RadialShape::Ellipse,
            size: RadialSize::ClosestSide,
            center,
            stops: stops.clone(),
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
        let spec = BoxEffectSpec {
            w: 20.0,
            h: 20.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: bg.clone(),
            css_effects: fx.clone(),
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        assert_eq!(bmp.width, 20);
        assert_eq!(bmp.height, 20);

        bg.write().background_radial = None;
        bg.write().background_conic = Some(ConicGradient {
            center,
            stops: stops.clone(),
            from: 45.0,
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));

        // Axis-aligned opaque linear gradients stay on the fast native path; diagonal and
        // semi-transparent linear gradients route through the shared CSS pixel-space rasterizer.
        bg.write().background_conic = None;
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Angle(180.0),
            stops: stops.clone(),
        });
        assert!(!needs_effects_or_complex_gradient(&bg, &fx, false));
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Angle(135.0),
            stops: stops.clone(),
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Corner { x: 1, y: 1 },
            stops,
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
    }

    #[test]
    fn dashed_outline_uses_blink_device_thickness_ratio() {
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().outline_style = CssOutlineStyle::Dashed;
        fx.write().outline_width = 2.0;
        fx.write().outline_offset = 2.0;
        fx.write().outline_color = Some(Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        });
        let spec = BoxEffectSpec {
            w: 80.0,
            h: 50.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFFFF_FFFF,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let count_top_runs = |scale: f32| -> usize {
            let outsets = effects_outsets(&spec.css_effects, scale);
            let bmp = raster_box_effects_premul_rgba(&spec, scale).unwrap();
            let y = ((outsets[0] - 3.0) * scale).round() as u32;
            let mut runs = 0;
            let mut in_run = false;
            for x in 0..bmp.width {
                let a = bmp.premul_rgba[((y * bmp.width + x) * 4 + 3) as usize];
                if a > 128 {
                    if !in_run {
                        runs += 1;
                        in_run = true;
                    }
                } else {
                    in_run = false;
                }
            }
            runs
        };
        // At 1x (2 device px < 3), Blink uses 3:2 -> 9 dashes across 88px;
        // at 2x/3x (>= 3 device px), Blink uses 2:1 -> 15 dashes across 88px.
        assert_eq!(count_top_runs(1.0), 9);
        assert_eq!(count_top_runs(2.0), 15);
        assert_eq!(count_top_runs(3.0), 15);
    }

    #[test]
    fn drop_shadow_projects_svg_child_bitmap_into_outset() {
        let mut fx: Rare<EffectsStyle> = Rare::new();
        fx.write().filter = vec![CssFilterOp::DropShadow(CssShadow {
            inset: false,
            x: 0.0,
            y: 30.0,
            blur: 0.0,
            spread: 0.0,
            color: Rgba {
                r: 0.0,
                g: 136.0 / 255.0,
                b: 1.0,
                a: 1.0,
            },
        })];
        // Solid opaque 10x4 orange SVG bitmap at (0, 0).
        let mut svg_pix = Vec::with_capacity(10 * 4 * 4);
        for _ in 0..(10 * 4) {
            svg_pix.extend_from_slice(&[255, 68, 0, 255]);
        }
        let spec = BoxEffectSpec {
            w: 10.0,
            h: 4.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: vec![EffectChildBox {
                x: 0.0,
                y: 0.0,
                w: 10.0,
                h: 4.0,
                radii: [0.0; 4],
                bg_argb: 0,
                border_widths: [0.0; 4],
                border_color: 0,
                css_background: Rare::new(),
                svg_rgba: Some((10, 4, svg_pix)),
            }],
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        let outsets = effects_outsets(&spec.css_effects, 1.0);
        // Original SVG pixel at (5, 2) stays orange; projected drop-shadow at (5, 32) is #0088ff.
        let ox = outsets[3].round() as u32;
        let oy = outsets[0].round() as u32;
        let i_src = (((oy + 2) * bmp.width + (ox + 5)) * 4) as usize;
        let i_sh = (((oy + 32) * bmp.width + (ox + 5)) * 4) as usize;
        assert_eq!(&bmp.premul_rgba[i_src..i_src + 4], &[255, 68, 0, 255]);
        assert_eq!(&bmp.premul_rgba[i_sh..i_sh + 4], &[0, 136, 255, 255]);
    }

    #[test]
    fn ua_focus_ring_paints_chromium_blue_and_white_halo_with_outsets() {
        let spec = BoxEffectSpec {
            w: 28.0,
            h: 28.0,
            radii: [6.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: Rare::new(),
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: true,
        };
        let outsets = effects_outsets_for_spec(&spec, 2.0);
        assert!(outsets.iter().all(|&o| o >= 2.0));
        let bmp = raster_box_effects_premul_rgba(&spec, 2.0).unwrap();
        let ox = (outsets[3] * 2.0).round() as usize;
        let oy = (outsets[0] * 2.0).round() as usize;
        // Mid-top edge straddling y = 0..2px: blue #005FCC at y = oy (border edge), white halo
        // outside at y = oy - 3 (1.5 CSS px outside).
        let px = |x: usize, y: usize| -> [u8; 4] {
            let i = (y * bmp.width as usize + x) * 4;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        assert_eq!(px(ox + 28, oy), [0, 95, 204, 255]);
        assert_eq!(px(ox + 28, oy - 3), [255, 255, 255, 255]);
        assert_eq!(px(ox + 28, oy + 28)[3], 0);
    }

    #[test]
    fn text_shadows_validate_inputs_and_offset_mask() {
        let mask = vec![255u8; 4 * 4];
        assert!(raster_text_shadows_premul_rgba(&mask, 0, 4, &[], 1.0).is_none());
        assert!(raster_text_shadows_premul_rgba(&mask, 4, 4, &[], 1.0).is_none());
        let shadows = [CssShadow {
            x: 3.0,
            y: 2.0,
            blur: 0.0,
            spread: 0.0,
            color: Rgba {
                r: 0.0,
                g: 1.0,
                b: 0.0,
                a: 1.0,
            },
            inset: false,
        }];
        let (bmp, ox, oy) = raster_text_shadows_premul_rgba(&mask, 4, 4, &shadows, 1.0).unwrap();
        assert!(ox <= 0 && oy <= 0);
        // Shifted shadow pixel at (3 - ox, 2 - oy) should be opaque green.
        let sx = (3 - ox) as u32;
        let sy = (2 - oy) as u32;
        let i = ((sy * bmp.width + sx) * 4) as usize;
        assert_eq!(&bmp.premul_rgba[i..i + 4], &[0, 255, 0, 255]);
    }
}
