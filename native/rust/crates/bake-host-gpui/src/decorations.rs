//! Device-pixel CSS backgrounds reused across frames and equal-sized elements.
use bake_css::{BackgroundStyle, Rare};
use gpui::{RenderImage, Window};
use smallvec::smallvec;
use std::sync::Arc;

#[derive(PartialEq)]
pub(crate) enum Decoration {
    Gradient {
        bg: Rare<BackgroundStyle>,
        radii: [f32; 4],
        background: u32,
    },
    Rounded {
        radii: [f32; 4],
        widths: [f32; 4],
        border: u32,
        background: u32,
        padding_clip: bool,
        sub_x: u8,
        sub_y: u8,
    },
    Effects(Box<crate::effects::BoxEffectSpec>, u8, u8),
}

impl Decoration {
    pub(crate) fn raster(&self, w: u32, h: u32, scale: f32) -> Option<image::RgbaImage> {
        match self {
            Self::Gradient {
                bg,
                radii,
                background,
            } => {
                let mut img = crate::gradients::raster(bg, w, h, scale);
                let bg_a = ((background >> 24) & 0xFF) as u32;
                if bg_a > 0 {
                    let bg_r = ((background >> 16) & 0xFF) as u32;
                    let bg_g = ((background >> 8) & 0xFF) as u32;
                    let bg_b = (background & 0xFF) as u32;
                    let raw: &mut [u8] = img.as_mut();
                    for px in raw.chunks_exact_mut(4) {
                        let sa = px[3] as u32;
                        if sa == 255 {
                            continue;
                        }
                        let inv = 255 - sa;
                        let out_a = sa + (bg_a * inv + 127) / 255;
                        if out_a == 0 {
                            px.fill(0);
                            continue;
                        }
                        let blend = |sc: u32, dc: u32| -> u8 {
                            let premul = sc * sa + ((dc * bg_a + 127) / 255) * inv;
                            ((premul + out_a / 2) / out_a).min(255) as u8
                        };
                        px[0] = blend(px[0] as u32, bg_b);
                        px[1] = blend(px[1] as u32, bg_g);
                        px[2] = blend(px[2] as u32, bg_r);
                        px[3] = out_a as u8;
                    }
                }
                if radii.iter().any(|&r| r > 0.0) {
                    let mut canvas =
                        bake_svg::BoxCanvas::new(w, h, bake_svg::Transform::IDENTITY, (0, 0))?;
                    bake_svg::paint_plain_box(
                        &mut canvas,
                        w as f32,
                        h as f32,
                        radii.map(|r| r * scale),
                        [0.0; 4],
                        0,
                        0xFFFF_FFFF,
                    );
                    let mask = canvas.finish().data;
                    let raw: &mut [u8] = img.as_mut();
                    for (px, m) in raw.chunks_exact_mut(4).zip(mask.chunks_exact(4)) {
                        let ma = m[3] as u32;
                        if ma == 0 {
                            px.fill(0);
                        } else if ma < 255 {
                            px[3] = ((px[3] as u32 * ma + 127) / 255) as u8;
                        }
                    }
                }
                Some(img)
            }
            Self::Rounded {
                radii,
                widths,
                border,
                background,
                padding_clip,
                sub_x,
                sub_y,
            } => {
                let xform = if *sub_x > 0 || *sub_y > 0 {
                    bake_svg::Transform::translation(f64::from(*sub_x) * 0.25, f64::from(*sub_y) * 0.25)
                } else {
                    bake_svg::Transform::IDENTITY
                };
                let box_w = (w as f32 - if *sub_x > 0 { 1.0 } else { 0.0 }).max(1.0);
                let box_h = (h as f32 - if *sub_y > 0 { 1.0 } else { 0.0 }).max(1.0);
                let mut canvas = bake_svg::BoxCanvas::new(w, h, xform, (0, 0))?;
                if *padding_clip && widths.iter().any(|&b| b > 0.0) {
                    let [bt, br, bb, bl] = widths.map(|b| (b * scale).max(0.0));
                    let clamped = bake_svg::clamp_border_radii(
                        box_w as f64,
                        box_h as f64,
                        radii.map(|r| (r * scale) as f64),
                    )
                    .map(|v| v as f32);
                    let outer = bake_svg::RoundedRect::new(
                        0.0,
                        0.0,
                        box_w,
                        box_h,
                        clamped.map(|v| (v, v)),
                    );
                    let inner = bake_svg::RoundedRect::new(
                        bl,
                        bt,
                        (box_w - bl - br).max(0.0),
                        (box_h - bt - bb).max(0.0),
                        [
                            ((clamped[0] - bl).max(0.0), (clamped[0] - bt).max(0.0)),
                            ((clamped[1] - br).max(0.0), (clamped[1] - bt).max(0.0)),
                            ((clamped[2] - br).max(0.0), (clamped[2] - bb).max(0.0)),
                            ((clamped[3] - bl).max(0.0), (clamped[3] - bb).max(0.0)),
                        ],
                    );
                    let argb_to_svg = |argb: u32| {
                        bake_svg::SvgRgba::new(
                            ((argb >> 16) & 0xFF) as f64 / 255.0,
                            ((argb >> 8) & 0xFF) as f64 / 255.0,
                            (argb & 0xFF) as f64 / 255.0,
                            ((argb >> 24) & 0xFF) as f64 / 255.0,
                        )
                    };
                    if (*background >> 24) > 0 {
                        canvas.fill_rrect(&inner, argb_to_svg(*background));
                    }
                    if (*border >> 24) > 0 {
                        canvas.fill_ring(&outer, &inner, argb_to_svg(*border));
                    }
                } else {
                    // Paint the fill and border together. An opaque rounded border hides
                    // half its width of background, including along the antialiased arc.
                    bake_svg::paint_plain_box(
                        &mut canvas,
                        box_w,
                        box_h,
                        radii.map(|r| r * scale),
                        widths.map(|b| b * scale),
                        border.rotate_left(8),
                        background.rotate_left(8),
                    );
                }
                image::RgbaImage::from_raw(w, h, crate::images::straight_bgra(canvas.finish().data))
            }
            Self::Effects(spec, sx, sy) => crate::effects::raster_box_effects_subpixel(spec, scale, *sx, *sy),
        }
    }
}

struct Entry {
    key: (Decoration, u32, u32, f32),
    image: Arc<RenderImage>,
    used: bool,
}

#[derive(Default)]
pub(crate) struct DecorationCache(Vec<Entry>);

impl DecorationCache {
    pub fn begin_frame(&mut self, window: &mut Window) {
        self.0.retain_mut(|entry| {
            if std::mem::take(&mut entry.used) {
                return true;
            }
            let _ = window.drop_image(entry.image.clone());
            false
        });
    }

    pub fn get(
        &mut self,
        decoration: Decoration,
        w: f32,
        h: f32,
        scale: f32,
    ) -> Option<Arc<RenderImage>> {
        // Bound texture dimensions even for a background spanning a long page.
        let scale = match decoration {
            Decoration::Gradient { .. } => scale.min(4096.0 / w.max(h)),
            Decoration::Rounded { .. } | Decoration::Effects(..) => {
                // Keep oversize layers on the GPU instead of resampling a thin border.
                if w.max(h) * scale > 4096.0 || w * h * scale * scale > 2_097_152.0 {
                    return None;
                }
                scale
            }
        };
        let width = (w * scale).round().max(1.0) as u32;
        let height = (h * scale).round().max(1.0) as u32;
        let key = (decoration, width, height, scale);
        if let Some(entry) = self.0.iter_mut().find(|e| e.key == key) {
            entry.used = true;
            return Some(entry.image.clone());
        }
        let pixels = key.0.raster(width, height, scale)?;
        let image = Arc::new(RenderImage::new(smallvec![image::Frame::new(pixels)]));
        self.0.push(Entry {
            key,
            image: image.clone(),
            used: true,
        });
        Some(image)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounded_card_blends_its_border_once_over_the_inset_fill() {
        let card = Decoration::Rounded {
            radii: [14.0; 4],
            widths: [1.0; 4],
            border: 0xff1d1d1f,
            background: 0xfffde2e1,
            padding_clip: false,
            sub_x: 0,
            sub_y: 0,
        };
        let image = card.raster(120, 35, 1.0).unwrap();
        assert_eq!(image.get_pixel(0, 0)[3], 0);
        assert_eq!(image.get_pixel(60, 0).0, [31, 29, 29, 255]);
        assert_eq!(image.get_pixel(60, 1).0, [225, 226, 253, 255]);
        // Chromium's top edge over white, from the tablet layout card.
        for (x, expected) in [(9, 222u8), (11, 135), (13, 50)] {
            let [_, _, red, a] = image.get_pixel(x, 0).0;
            let blended = (red as f32 * a as f32 / 255.0).round() as u8 + (255 - a);
            assert!(blended.abs_diff(expected) <= 4, "{x}: {blended}");
        }
    }

    #[test]
    fn hollow_border_scales_with_device_pixels_and_keeps_its_inside_clear() {
        let ring = Decoration::Rounded {
            radii: [4.0; 4],
            widths: [1.0; 4],
            border: 0x80ff0000,
            background: 0,
            padding_clip: false,
            sub_x: 0,
            sub_y: 0,
        };
        let image = ring.raster(32, 32, 2.0).unwrap();
        assert_eq!(image.get_pixel(1, 1)[3], 0);
        assert_eq!(image.get_pixel(16, 1).0, [0, 0, 255, 128]);
        assert_eq!(image.get_pixel(16, 2)[3], 0);
    }

    #[test]
    fn rounded_gradient_masks_outer_corners_and_preserves_center() {
        let mut bg = Rare::<BackgroundStyle>::new();
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Angle(135.0),
            stops: vec![
                bake_css::GradientStop { color: bake_css::Rgba::BLACK, position: None },
                bake_css::GradientStop { color: bake_css::Rgba::WHITE, position: None },
            ],
        });
        let grad = Decoration::Gradient { bg, radii: [10.0; 4], background: 0 };
        let image = grad.raster(32, 32, 1.0).unwrap();
        assert_eq!(image.get_pixel(0, 0)[3], 0);
        assert_eq!(image.get_pixel(31, 0)[3], 0);
        assert_eq!(image.get_pixel(16, 16)[3], 255);
    }

    #[test]
    fn subpixel_half_px_y_blends_top_and_bottom_edges() {
        let box_dec = Decoration::Rounded {
            radii: [0.0; 4],
            widths: [0.0; 4],
            border: 0,
            background: 0xFF00_0000,
            padding_clip: false,
            sub_x: 0,
            sub_y: 2, // +0.5 device px vertical shift
        };
        let img = box_dec.raster(16, 9, 1.0).unwrap();
        // 8px tall box at y=+0.5 covers half of row 0, all of rows 1..7, and half of row 8.
        let top_a = img.get_pixel(8, 0)[3];
        let mid_a = img.get_pixel(8, 4)[3];
        let bot_a = img.get_pixel(8, 8)[3];
        assert!(top_a.abs_diff(128) <= 4, "expected ~50% top AA, got {top_a}");
        assert_eq!(mid_a, 255);
        assert!(bot_a.abs_diff(128) <= 4, "expected ~50% bottom AA, got {bot_a}");
    }
}
