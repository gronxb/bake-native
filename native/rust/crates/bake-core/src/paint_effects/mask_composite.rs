//! Pure software pixel compositing for CSS `mask-image` shared across native hosts.
//!
//! Zero dependency on GPUI, UIKit, Android Views, or OS APIs: handles alpha/luminance mask
//! extraction, mask tiling, bilinear raster mask and `background-image` sampling, per-side border
//! painting, and full `BoxEffectSpec` (`box-shadow`, `outline`, `filter`, borders, gradients,
//! `background-image`, and captured `effect_children`) masked compositing.

use bake_svg::{BoxCanvas, RoundedRect, Transform, clamp_border_radii};

use crate::style::AppliedBgImageSpec;

use super::box_pipeline::raster_box_effects_premul_rgba_inner;
use super::geometry::effects_outsets_for_spec;
use super::mask::{
    MaskTileLayout, compute_mask_tile_layout, mask_alpha_from_straight_rgba,
};
use super::{BoxEffectSpec, RasterizedBitmap};

/// Extracts a 0..=255 mask alpha value from one premultiplied RGBA8 pixel (`bake-svg` output).
#[inline]
pub fn mask_alpha_from_premul_rgba(pr: u8, pg: u8, pb: u8, a: u8, use_luminance: bool) -> u8 {
    if !use_luminance || a == 0 {
        return a;
    }
    // Exact identity: ((0.2126*r + 0.7152*g + 0.0722*b) * a / 255) == (0.2126*pr + 0.7152*pg + 0.0722*pb).
    (0.2126 * f32::from(pr) + 0.7152 * f32::from(pg) + 0.0722 * f32::from(pb))
        .round()
        .clamp(0.0, 255.0) as u8
}

/// Applies an alpha mask (`pw * ph`) in place to a straight BGRA8 surface buffer (`pw * ph * 4`).
pub fn apply_mask_to_straight_bgra(bgra: &mut [u8], mask_alpha: &[u8]) {
    for (pixel, &ma) in bgra.chunks_exact_mut(4).zip(mask_alpha.iter()) {
        if ma == 0 {
            pixel.fill(0);
        } else if ma < 255 {
            let out_a = ((u32::from(pixel[3]) * u32::from(ma) + 127) / 255) as u8;
            if out_a == 0 {
                pixel.fill(0);
            } else {
                pixel[3] = out_a;
            }
        }
    }
}

/// Modulates a premultiplied RGBA8 canvas (`canvas_w * canvas_h * 4`) by a border-box alpha mask
/// (`mask_w * mask_h`) placed at `(pad_x, pad_y)`. Pixels outside the border-box mask region are
/// clipped to transparent (CSS Masking Level 1 default `mask-clip: border-box`).
pub fn apply_mask_to_premul_rgba_with_offset(
    rgba: &mut [u8],
    canvas_w: u32,
    canvas_h: u32,
    pad_x: i32,
    pad_y: i32,
    mask_w: u32,
    mask_h: u32,
    mask_alpha: &[u8],
) {
    if rgba.len() < (canvas_w as usize) * (canvas_h as usize) * 4 {
        return;
    }
    let mw = mask_w as i32;
    let mh = mask_h as i32;
    let mask_valid = mask_alpha.len() >= (mask_w as usize) * (mask_h as usize);
    for cy in 0..canvas_h {
        let my = cy as i32 - pad_y;
        let row_off = (cy as usize) * (canvas_w as usize);
        if !mask_valid || my < 0 || my >= mh {
            let start = row_off * 4;
            let end = start + (canvas_w as usize) * 4;
            rgba[start..end].fill(0);
            continue;
        }
        let m_row = (my as usize) * (mask_w as usize);
        for cx in 0..canvas_w {
            let mx = cx as i32 - pad_x;
            let off = (row_off + cx as usize) * 4;
            if mx < 0 || mx >= mw {
                rgba[off..off + 4].fill(0);
                continue;
            }
            let ma = u32::from(mask_alpha[m_row + mx as usize]);
            if ma == 0 {
                rgba[off..off + 4].fill(0);
            } else if ma < 255 {
                for c in &mut rgba[off..off + 4] {
                    *c = ((u32::from(*c) * ma + 127) / 255) as u8;
                }
            }
        }
    }
}

/// Composites a single tile's alpha buffer (`tile_w * tile_h`) across `(pw, ph)` according to `layout`.
pub fn tile_alpha_mask(
    pw: u32,
    ph: u32,
    scale: f32,
    layout: &MaskTileLayout,
    tile_w: u32,
    tile_h: u32,
    tile_alpha: &[u8],
) -> Vec<u8> {
    let mut out = vec![0u8; (pw as usize) * (ph as usize)];
    if tile_w == 0 || tile_h == 0 || tile_alpha.len() < (tile_w as usize) * (tile_h as usize) {
        return out;
    }
    let draw_w_px = layout.draw_w * scale;
    let draw_h_px = layout.draw_h * scale;
    if !(draw_w_px > 0.0 && draw_h_px > 0.0) {
        return out;
    }

    for row in layout.row_start..=layout.row_end {
        let ty0 = (layout.origin_y + (row as f32) * layout.draw_h) * scale;
        let ty1 = ty0 + draw_h_px;
        let y_start = (ty0.floor() as i32).max(0) as u32;
        let y_end = (ty1.ceil() as i32).min(ph as i32).max(0) as u32;
        if y_start >= y_end {
            continue;
        }
        for col in layout.col_start..=layout.col_end {
            let tx0 = (layout.origin_x + (col as f32) * layout.draw_w) * scale;
            let tx1 = tx0 + draw_w_px;
            let x_start = (tx0.floor() as i32).max(0) as u32;
            let x_end = (tx1.ceil() as i32).min(pw as i32).max(0) as u32;
            if x_start >= x_end {
                continue;
            }
            for y in y_start..y_end {
                let v = ((y as f32 + 0.5) - ty0) / draw_h_px;
                if !(0.0..=1.0).contains(&v) {
                    continue;
                }
                let sy = ((v * (tile_h as f32) - 0.5).clamp(0.0, (tile_h - 1) as f32)).round() as u32;
                let dst_row = (y as usize) * (pw as usize);
                let src_row = (sy as usize) * (tile_w as usize);
                for x in x_start..x_end {
                    let u = ((x as f32 + 0.5) - tx0) / draw_w_px;
                    if !(0.0..=1.0).contains(&u) {
                        continue;
                    }
                    let sx = ((u * (tile_w as f32) - 0.5).clamp(0.0, (tile_w - 1) as f32)).round() as u32;
                    let a = tile_alpha[src_row + sx as usize];
                    if a > 0 {
                        let di = dst_row + x as usize;
                        let prev = u32::from(out[di]);
                        out[di] = if prev == 0 {
                            a
                        } else {
                            (u32::from(a) + (prev * (255 - u32::from(a)) + 127) / 255).min(255) as u8
                        };
                    }
                }
            }
        }
    }
    out
}

/// Bilinearly samples straight BGRA8 raster image pixels (`src_w * src_h`) into a `(pw * ph)` alpha mask.
#[allow(clippy::too_many_arguments)]
pub fn raster_bgra_to_alpha_mask(
    pw: u32,
    ph: u32,
    scale: f32,
    layout: &MaskTileLayout,
    src_w: u32,
    src_h: u32,
    src_bgra: &[u8],
    use_luminance: bool,
) -> Vec<u8> {
    let mut out = vec![0u8; (pw as usize) * (ph as usize)];
    if src_w == 0 || src_h == 0 || src_bgra.len() < (src_w as usize) * (src_h as usize) * 4 {
        return out;
    }
    let draw_w_px = layout.draw_w * scale;
    let draw_h_px = layout.draw_h * scale;
    if !(draw_w_px > 0.0 && draw_h_px > 0.0) {
        return out;
    }

    let sample_alpha = |ix: u32, iy: u32| -> f32 {
        let off = ((iy as usize) * (src_w as usize) + (ix as usize)) * 4;
        let b = src_bgra[off];
        let g = src_bgra[off + 1];
        let r = src_bgra[off + 2];
        let a = src_bgra[off + 3];
        f32::from(mask_alpha_from_straight_rgba(r, g, b, a, use_luminance))
    };

    for row in layout.row_start..=layout.row_end {
        let ty0 = (layout.origin_y + (row as f32) * layout.draw_h) * scale;
        let ty1 = ty0 + draw_h_px;
        let y_start = (ty0.floor() as i32).max(0) as u32;
        let y_end = (ty1.ceil() as i32).min(ph as i32).max(0) as u32;
        if y_start >= y_end {
            continue;
        }
        for col in layout.col_start..=layout.col_end {
            let tx0 = (layout.origin_x + (col as f32) * layout.draw_w) * scale;
            let tx1 = tx0 + draw_w_px;
            let x_start = (tx0.floor() as i32).max(0) as u32;
            let x_end = (tx1.ceil() as i32).min(pw as i32).max(0) as u32;
            if x_start >= x_end {
                continue;
            }
            for y in y_start..y_end {
                let v = ((y as f32 + 0.5) - ty0) / draw_h_px;
                if !(0.0..=1.0).contains(&v) {
                    continue;
                }
                let fy = (v * (src_h as f32) - 0.5).clamp(0.0, (src_h - 1) as f32);
                let y0 = fy.floor() as u32;
                let y1 = (y0 + 1).min(src_h - 1);
                let wy = fy - (y0 as f32);
                let dst_row = (y as usize) * (pw as usize);
                for x in x_start..x_end {
                    let u = ((x as f32 + 0.5) - tx0) / draw_w_px;
                    if !(0.0..=1.0).contains(&u) {
                        continue;
                    }
                    let fx = (u * (src_w as f32) - 0.5).clamp(0.0, (src_w - 1) as f32);
                    let x0 = fx.floor() as u32;
                    let x1 = (x0 + 1).min(src_w - 1);
                    let wx = fx - (x0 as f32);

                    let a00 = sample_alpha(x0, y0);
                    let a10 = sample_alpha(x1, y0);
                    let a01 = sample_alpha(x0, y1);
                    let a11 = sample_alpha(x1, y1);
                    let top = a00 + (a10 - a00) * wx;
                    let bot = a01 + (a11 - a01) * wx;
                    let a = (top + (bot - top) * wy).round().clamp(0.0, 255.0) as u8;
                    if a > 0 {
                        let di = dst_row + x as usize;
                        let prev = u32::from(out[di]);
                        out[di] = if prev == 0 {
                            a
                        } else {
                            (u32::from(a) + (prev * (255 - u32::from(a)) + 127) / 255).min(255) as u8
                        };
                    }
                }
            }
        }
    }
    out
}

/// Optional decoded `background-image: url(...)` layer in straight BGRA8 for masked box compositing.
pub struct MaskedBgImageLayer<'a> {
    pub spec: &'a AppliedBgImageSpec,
    pub src_w: u32,
    pub src_h: u32,
    pub natural_w: f32,
    pub natural_h: f32,
    pub straight_bgra: &'a [u8],
}

/// Composites a straight-BGRA8 `background-image: url(...)` layer over a premultiplied RGBA8 canvas
/// clipped to the element's rounded border/padding box.
#[allow(clippy::too_many_arguments)]
pub fn composite_bg_image_into_premul_rgba(
    dst_rgba: &mut [u8],
    canvas_w: u32,
    canvas_h: u32,
    ox_px: f64,
    oy_px: f64,
    box_w: f32,
    box_h: f32,
    scale: f32,
    radii: [f32; 4],
    layer: &MaskedBgImageLayer<'_>,
) {
    if layer.src_w == 0
        || layer.src_h == 0
        || layer.straight_bgra.len() < (layer.src_w as usize) * (layer.src_h as usize) * 4
    {
        return;
    }
    let Some(layout) =
        compute_mask_tile_layout(box_w, box_h, layer.natural_w, layer.natural_h, layer.spec)
    else {
        return;
    };
    let clamped_r = clamp_border_radii(box_w as f64, box_h as f64, radii.map(f64::from))
        .map(|v| v as f32);
    let clip_mask = if clamped_r.iter().any(|&r| r > 0.0) {
        BoxCanvas::new(
            canvas_w,
            canvas_h,
            Transform::new(scale as f64, 0.0, 0.0, scale as f64, ox_px, oy_px),
            (0, 0),
        )
        .map(|mut c| {
            let rr = RoundedRect::new(0.0, 0.0, box_w, box_h, clamped_r.map(|v| (v, v)));
            c.fill_rrect(&rr, super::geometry::argb_to_svg_rgba(0xFFFF_FFFF));
            c.finish().data
        })
    } else {
        None
    };

    let draw_w_px = layout.draw_w * scale;
    let draw_h_px = layout.draw_h * scale;
    if !(draw_w_px > 0.0 && draw_h_px > 0.0) {
        return;
    }
    let bx0 = (ox_px.floor() as i32).max(0) as u32;
    let by0 = (oy_px.floor() as i32).max(0) as u32;
    let bx1 = ((ox_px + f64::from(box_w * scale)).ceil() as i32)
        .min(canvas_w as i32)
        .max(0) as u32;
    let by1 = ((oy_px + f64::from(box_h * scale)).ceil() as i32)
        .min(canvas_h as i32)
        .max(0) as u32;

    for row in layout.row_start..=layout.row_end {
        let ty0 = oy_px as f32 + (layout.origin_y + (row as f32) * layout.draw_h) * scale;
        let ty1 = ty0 + draw_h_px;
        let y_start = (ty0.floor() as i32).max(by0 as i32) as u32;
        let y_end = (ty1.ceil() as i32).min(by1 as i32).max(0) as u32;
        if y_start >= y_end {
            continue;
        }
        for col in layout.col_start..=layout.col_end {
            let tx0 = ox_px as f32 + (layout.origin_x + (col as f32) * layout.draw_w) * scale;
            let tx1 = tx0 + draw_w_px;
            let x_start = (tx0.floor() as i32).max(bx0 as i32) as u32;
            let x_end = (tx1.ceil() as i32).min(bx1 as i32).max(0) as u32;
            if x_start >= x_end {
                continue;
            }
            for y in y_start..y_end {
                let v = ((y as f32 + 0.5) - ty0) / draw_h_px;
                if !(0.0..=1.0).contains(&v) {
                    continue;
                }
                let sy = ((v * (layer.src_h as f32) - 0.5)
                    .clamp(0.0, (layer.src_h - 1) as f32))
                    .round() as u32;
                let dst_row = (y as usize) * (canvas_w as usize);
                let src_row = (sy as usize) * (layer.src_w as usize);
                for x in x_start..x_end {
                    let u = ((x as f32 + 0.5) - tx0) / draw_w_px;
                    if !(0.0..=1.0).contains(&u) {
                        continue;
                    }
                    let sx = ((u * (layer.src_w as f32) - 0.5)
                        .clamp(0.0, (layer.src_w - 1) as f32))
                        .round() as u32;
                    let si = (src_row + sx as usize) * 4;
                    let mut sa = u32::from(layer.straight_bgra[si + 3]);
                    if sa == 0 {
                        continue;
                    }
                    let di = (dst_row + x as usize) * 4;
                    if let Some(ref cm) = clip_mask {
                        let ca = u32::from(cm[di + 3]);
                        if ca == 0 {
                            continue;
                        }
                        sa = (sa * ca + 127) / 255;
                    }
                    let sr = (u32::from(layer.straight_bgra[si + 2]) * sa + 127) / 255;
                    let sg = (u32::from(layer.straight_bgra[si + 1]) * sa + 127) / 255;
                    let sb = (u32::from(layer.straight_bgra[si]) * sa + 127) / 255;
                    let inv = 255 - sa;
                    dst_rgba[di] = (sr + (u32::from(dst_rgba[di]) * inv + 127) / 255).min(255) as u8;
                    dst_rgba[di + 1] =
                        (sg + (u32::from(dst_rgba[di + 1]) * inv + 127) / 255).min(255) as u8;
                    dst_rgba[di + 2] =
                        (sb + (u32::from(dst_rgba[di + 2]) * inv + 127) / 255).min(255) as u8;
                    dst_rgba[di + 3] =
                        (sa + (u32::from(dst_rgba[di + 3]) * inv + 127) / 255).min(255) as u8;
                }
            }
        }
    }
}

/// Rasterizes a complete CSS box (preserving `box-shadow`, `outline`, `filter`, uniform or per-side
/// borders, gradients, `background-image: url(...)`, and captured `effect_children`) and applies
/// the `(mask_w * mask_h)` border-box alpha mask.
#[allow(clippy::too_many_arguments)]
pub fn raster_masked_box_effects_premul_rgba(
    spec: &BoxEffectSpec,
    scale: f32,
    sub_x_q: u8,
    sub_y_q: u8,
    per_side_borders: Option<([f32; 4], [u32; 4])>,
    bg_image: Option<&MaskedBgImageLayer<'_>>,
    mask_w: u32,
    mask_h: u32,
    mask_alpha: &[u8],
) -> Option<RasterizedBitmap> {
    let [ot, _or, _ob, ol] = effects_outsets_for_spec(spec, scale);
    let ox_px = (ol * scale).round() as f64 + f64::from(sub_x_q) * 0.25;
    let oy_px = (ot * scale).round() as f64 + f64::from(sub_y_q) * 0.25;

    let mut bmp = raster_box_effects_premul_rgba_inner(
        spec,
        scale,
        sub_x_q,
        sub_y_q,
        per_side_borders,
        bg_image,
    )?;
    apply_mask_to_premul_rgba_with_offset(
        &mut bmp.premul_rgba,
        bmp.width,
        bmp.height,
        ox_px.round() as i32,
        oy_px.round() as i32,
        mask_w,
        mask_h,
        mask_alpha,
    );
    Some(bmp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paint_effects::EffectChildBox;
    use bake_css::{BackgroundStyle, CssShadow, EffectsStyle, Rare, Rgba};

    #[test]
    fn masked_box_preserves_inset_shadow_border_bg_image_and_child_box_under_mask() {
        // 40x40 box with blue bg, red border, inset shadow, green child dot in center, and
        // a centered 20x20 square mask (pixels 10..30 opaque, corners transparent).
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().box_shadow.push(CssShadow {
            x: 0.0,
            y: 0.0,
            blur: 2.0,
            spread: 0.0,
            color: Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.5 },
            inset: true,
        });
        let child = EffectChildBox {
            x: 16.0,
            y: 16.0,
            w: 8.0,
            h: 8.0,
            radii: [0.0; 4],
            bg_argb: 0xFF22C55E, // bright green child inside masked center
            border_widths: [0.0; 4],
            border_color: 0,
            css_background: Rare::<BackgroundStyle>::new(),
            svg_rgba: None,
        };
        let outer_child = EffectChildBox {
            x: 2.0,
            y: 2.0,
            w: 6.0,
            h: 6.0,
            radii: [0.0; 4],
            bg_argb: 0xFFFACC15, // yellow child in masked-out corner -> must be clipped to 0 alpha
            border_widths: [0.0; 4],
            border_color: 0,
            css_background: Rare::<BackgroundStyle>::new(),
            svg_rgba: None,
        };
        let spec = BoxEffectSpec {
            w: 40.0,
            h: 40.0,
            radii: [0.0; 4],
            border_widths: [2.0; 4],
            border_color: 0xFFEF4444,
            bg_argb: 0xFF2563EB,
            text_color_argb: 0xFF000000,
            background_clip: 0,
            css_background: Rare::<BackgroundStyle>::new(),
            css_effects: fx,
            children: vec![child, outer_child],
            clip_children: false,
            ua_focus_ring: false,
        };

        let mut mask = vec![0u8; 40 * 40];
        for y in 10..30 {
            for x in 10..30 {
                mask[y * 40 + x] = 255;
            }
        }

        let bmp = raster_masked_box_effects_premul_rgba(
            &spec, 1.0, 0, 0, None, None, 40, 40, &mask,
        )
        .unwrap();
        let px_at = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * bmp.width + x) * 4) as usize;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };

        // Corner child (2,2..8,8) is outside the mask -> completely clipped to transparent!
        assert_eq!(px_at(4, 4), [0, 0, 0, 0]);
        // Center child (16,16..24,24) is inside the mask -> renders green!
        let center = px_at(20, 20);
        assert_eq!(center[3], 255);
        assert!(center[1] > 180 && center[0] < 60, "expected green child at center, got {center:?}");
        // Background inside mask (12, 12) -> renders blue!
        let bg = px_at(12, 12);
        assert_eq!(bg[3], 255);
        assert!(bg[2] > 200 && bg[0] < 60, "expected blue bg at (12,12), got {bg:?}");
    }

    #[test]
    fn masked_box_composites_background_image_and_per_side_borders() {
        let spec = BoxEffectSpec {
            w: 20.0,
            h: 20.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFF000000,
            text_color_argb: 0xFF000000,
            background_clip: 0,
            css_background: Rare::<BackgroundStyle>::new(),
            css_effects: Rare::<EffectsStyle>::new(),
            children: vec![],
            clip_children: false,
            ua_focus_ring: false,
        };
        // Solid cyan 4x4 straight-BGRA8 background image: [b=255, g=255, r=0, a=255]
        let mut bg_bgra = Vec::with_capacity(4 * 4 * 4);
        for _ in 0..16 {
            bg_bgra.extend_from_slice(&[255, 255, 0, 255]);
        }
        let bg_spec = AppliedBgImageSpec {
            size_mode: 2, // contain
            repeat_mode: 0,
            width_auto: 1,
            height_auto: 1,
            width_pct: 0.0,
            width_px: 0.0,
            height_pct: 0.0,
            height_px: 0.0,
            pos_x_pct: 0.5,
            pos_x_px: 0.0,
            pos_y_pct: 0.5,
            pos_y_px: 0.0,
        };
        let bg_layer = MaskedBgImageLayer {
            spec: &bg_spec,
            src_w: 4,
            src_h: 4,
            natural_w: 4.0,
            natural_h: 4.0,
            straight_bgra: &bg_bgra,
        };
        let full_mask = vec![255u8; 20 * 20];
        let bmp = raster_masked_box_effects_premul_rgba(
            &spec,
            1.0,
            0,
            0,
            Some(([2.0, 0.0, 0.0, 0.0], [0xFFFF0000, 0, 0, 0])), // red top border only
            Some(&bg_layer),
            20,
            20,
            &full_mask,
        )
        .unwrap();
        let px_at = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * bmp.width + x) * 4) as usize;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        // Top border (y=0) is red!
        assert_eq!(px_at(10, 0), [255, 0, 0, 255]);
        // Center (y=10) is cyan from background-image!
        assert_eq!(px_at(10, 10), [0, 255, 255, 255]);
    }
}
