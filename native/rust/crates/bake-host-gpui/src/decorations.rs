//! Device-pixel CSS backgrounds reused across frames and equal-sized elements.
use crate::pictures::{Picture, Pictures};
use bake_css::{BackgroundStyle, Rare};
use gpui::RenderImage;
use std::sync::Arc;

mod sided;
pub(crate) use sided::{Area, frame_pieces};

/// A part of a box too large for one bitmap, in device pixels.
#[derive(Clone, Copy, PartialEq)]
pub(crate) struct Piece {
    pub full: [u32; 2],
    pub at: [u32; 2],
}

#[derive(PartialEq)]
pub(crate) enum Decoration {
    Gradient {
        bg: Rare<BackgroundStyle>,
        radii: [f32; 4],
        origin_insets: [f32; 4],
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
    /// A rounded box whose solid border sides have their own colors, in CSS px.
    Sided {
        shape: bake_core::paint_effects::sided_box::SidedBox,
        sub: [u8; 2],
        piece: Option<Piece>,
    },
    Effects(Box<crate::effects::BoxEffectSpec>, u8, u8),
}

impl Decoration {
    pub(crate) fn raster(&self, w: u32, h: u32, scale: f32) -> Option<image::RgbaImage> {
        match self {
            Self::Gradient {
                bg,
                radii,
                origin_insets,
                background,
            } => {
                let mut img = crate::gradients::raster_with_insets(bg, w, h, scale, *origin_insets);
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
            Self::Sided { shape, sub, piece } => {
                let Piece { full, at: [x, y] } = piece.unwrap_or(Piece { full: [w, h], at: [0, 0] });
                sided::raster(shape, *sub, full, [x, y, w, h], scale)
            }
            Self::Effects(spec, sx, sy) => crate::effects::raster_box_effects_subpixel(spec, scale, *sx, *sy),
        }
    }
}

struct Entry {
    key: (Decoration, u32, u32, f32),
    picture: Picture,
}

#[derive(Default)]
pub(crate) struct DecorationCache {
    entries: Vec<Entry>,
    pictures: Pictures,
}

impl DecorationCache {
    pub fn new(pictures: Pictures) -> Self {
        Self { entries: Vec::new(), pictures }
    }

    pub fn forget_unused(&mut self) {
        // A translating box revisits the same quarter-pixel phases on nonconsecutive
        // frames. Keep those pictures under the window's shared unused-pixel budget.
        // Limit the extra linear search cost even for tiny decorations.
        if self.entries.len() > 128 || self.pictures.too_many_unused() {
            self.entries.retain(|entry| entry.picture.shown_in_last_frame());
        }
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
            Decoration::Rounded { .. } | Decoration::Sided { .. } | Decoration::Effects(..) => {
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
        if let Some(entry) = self.entries.iter_mut().find(|e| e.key == key) {
            return Some(entry.picture.show());
        }
        let pixels = key.0.raster(width, height, scale)?;
        let mut picture = self.pictures.make(pixels);
        let image = picture.show();
        self.entries.push(Entry { key, picture });
        Some(image)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moving_box_rasterizes_once_per_phase_and_releases_unused_variants_under_pressure() {
        let pictures = Pictures::default();
        let mut cache = DecorationCache::new(pictures.clone());
        let mut made = 0;
        for frame in 0..60 {
            cache.forget_unused();
            pictures.next_frame(|_| {});
            let before = pictures.live();
            let decoration = Decoration::Rounded {
                radii: [4.0; 4],
                widths: [0.0; 4],
                border: 0,
                background: 0xffff_ffff,
                padding_clip: false,
                sub_x: frame % 4,
                sub_y: 0,
            };
            cache.get(decoration, 60., 40., 1.).unwrap();
            made += pictures.live() - before;
        }
        assert_eq!(made, 4);
        pictures.next_frame(|_| {});
        for width in 1..=129 {
            let decoration = Decoration::Rounded {
                radii: [1.; 4], widths: [0.; 4], border: 0, background: 0xff00_0000,
                padding_clip: false, sub_x: 0, sub_y: 0,
            };
            cache.get(decoration, width as f32, 4., 1.).unwrap();
        }
        cache.forget_unused();
        pictures.next_frame(|_| {});
        assert_eq!(pictures.live(), 129, "keep all visible decorations");
        cache.forget_unused();
        pictures.next_frame(|_| {});
        assert_eq!(pictures.live(), 0);
    }

    #[test]
    fn a_box_with_sided_borders_is_drawn_once_while_nothing_changes() {
        let shape = bake_core::paint_effects::sided_box::SidedBox {
            w: 100.0,
            h: 60.0,
            corners: [[12.0, 8.0]; 4],
            widths: [3.0, 1.0, 0.0, 5.0],
            colors: [0xFFE1_1D48, 0xFF16_A34A, 0, 0xFF25_63EB],
            background: 0xFFFF_FFFF,
            padding_clip: false,
        };
        let mut recolored = shape;
        recolored.colors[3] = 0xFF25_63EC;
        let piece = Some(Piece {
            full: [100, 200],
            at: [0, 0],
        });
        let mut cache = DecorationCache::default();
        let mut paint = |shape, sub, piece, w, h, scale| {
            cache
                .get(Decoration::Sided { shape, sub, piece }, w, h, scale)
                .expect("a bitmap")
        };
        let first = paint(shape, [0; 2], None, 100.0, 60.0, 1.0);
        let others = [
            ("a color", paint(recolored, [0; 2], None, 100.0, 60.0, 1.0)),
            ("the size", paint(shape, [0; 2], None, 101.0, 60.0, 1.0)),
            ("the shift", paint(shape, [1, 0], None, 100.0, 60.0, 1.0)),
            // As many device pixels as before.
            ("the scale", paint(shape, [0; 2], None, 50.0, 30.0, 2.0)),
            ("the piece", paint(shape, [0; 2], piece, 100.0, 60.0, 1.0)),
        ];
        for (what, other) in others {
            assert!(!Arc::ptr_eq(&first, &other), "{what} does not count");
        }
        // Found again behind all of them.
        let again = paint(shape, [0; 2], None, 100.0, 60.0, 1.0);
        assert!(Arc::ptr_eq(&first, &again), "drawn a second time");
    }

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
        let grad = Decoration::Gradient { bg, radii: [10.0; 4], origin_insets: [0.0; 4], background: 0 };
        let image = grad.raster(32, 32, 1.0).unwrap();
        assert_eq!(image.get_pixel(0, 0)[3], 0);
        assert_eq!(image.get_pixel(31, 0)[3], 0);
        assert_eq!(image.get_pixel(16, 16)[3], 255);
    }

    #[test]
    fn sized_bottom_gradient_decoration_paints_only_4px_strip_over_background_color() {
        let mut bg = Rare::<BackgroundStyle>::new();
        {
            let w = bg.write();
            w.background_gradient = Some(bake_css::LinearGradient {
                direction: bake_css::GradientDirection::Angle(90.0),
                stops: vec![
                    bake_css::GradientStop {
                        color: bake_css::Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
                        position: None,
                    },
                    bake_css::GradientStop {
                        color: bake_css::Rgba { r: 0.0, g: 0.0, b: 1.0, a: 1.0 },
                        position: None,
                    },
                ],
            });
            w.background_size =
                bake_css::CssBackgroundSize::Explicit(bake_css::Length::Percent(100.0), bake_css::Length::Px(4.0));
            w.background_position = bake_css::CssImagePosition {
                x: bake_css::Length::Percent(0.0),
                y: bake_css::Length::Percent(100.0),
            };
            w.background_repeat = bake_css::CssBackgroundRepeat { x: false, y: false };
        }
        let grad = Decoration::Gradient {
            bg,
            radii: [0.0; 4],
            origin_insets: [0.0; 4],
            background: 0xFFF1_F5F9,
        };
        let image = grad.raster(80, 40, 1.0).unwrap();
        // Straight BGRA8: #f1f5f9 => [0xF9, 0xF5, 0xF1, 0xFF].
        assert_eq!(image.get_pixel(40, 10).0, [0xF9, 0xF5, 0xF1, 0xFF]);
        assert_eq!(image.get_pixel(40, 35).0, [0xF9, 0xF5, 0xF1, 0xFF]);
        // Bottom 4px band (y=36..40): left is red (B<25, R>230), right is blue (B>230, R<25).
        let bl = image.get_pixel(1, 38).0;
        let br = image.get_pixel(78, 38).0;
        assert!(bl[2] > 230 && bl[0] < 25 && bl[3] == 255, "expected red at bottom-left, got {bl:?}");
        assert!(br[0] > 230 && br[2] < 25 && br[3] == 255, "expected blue at bottom-right, got {br:?}");
    }

    #[test]
    fn transparent_border_insets_padding_box_gradient_origin_to_y_4_8() {
        use std::collections::HashMap;
        use bake_core::doc::Doc;
        use crate::native_host::GpuiNativeHost;
        use bake_core::tags::Tag;

        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        unsafe {
            doc.load_stylesheet(
                ".tborder { box-sizing: border-box; width: 80px; height: 40px; \
                 border: 4px solid transparent; background-color: #f1f5f9; \
                 background-image: linear-gradient(90deg, #ff0000, #0000ff); \
                 background-size: 100% 4px; background-position: top; background-repeat: no-repeat; }",
            );
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, "tborder");
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            let scene = crate::scene::build_scene_frame(&doc, &HashMap::new());
            let rec = scene
                .records
                .iter()
                .find(|r| r.css_background.background_gradient.is_some())
                .expect("gradient paint record");
            assert!(!rec.border.visible, "transparent border is not visible");
            let origin_insets = rec.border.origin;
            assert_eq!(origin_insets, [4.0; 4]);

            // 1. Direct GPUI Decoration::Gradient path: 4px strip sits at y=4..8, not y=0..4.
            let grad = Decoration::Gradient {
                bg: rec.css_background.clone(),
                radii: [0.0; 4],
                origin_insets,
                background: rec.bg_argb,
            };
            let image = grad.raster(80, 40, 1.0).unwrap();
            let slate_bgra = [0xF9u8, 0xF5, 0xF1, 0xFF];
            assert_eq!(image.get_pixel(6, 2).0, slate_bgra, "y=0..4 under transparent border must stay slate");
            let strip_left = image.get_pixel(6, 6).0;
            let strip_right = image.get_pixel(73, 6).0;
            assert!(strip_left[2] > 230 && strip_left[0] < 25, "expected red at (6,6), got {strip_left:?}");
            assert!(strip_right[0] > 230 && strip_right[2] < 25, "expected blue at (73,6), got {strip_right:?}");
            assert_eq!(image.get_pixel(40, 20).0, slate_bgra, "body below y=8 must stay slate");

            // 2. GPUI BoxEffectSpec path (e.g. with box-shadow): border_widths preserves [4.0; 4] with border_color = 0.
            let fx_spec = crate::effects::BoxEffectSpec {
                w: 80.0,
                h: 40.0,
                radii: [0.0; 4],
                border_widths: origin_insets,
                border_color: 0,
                bg_argb: rec.bg_argb,
                text_color_argb: rec.text_color_argb,
                background_clip: rec.background_clip,
                css_background: rec.css_background.clone(),
                css_effects: rec.css_effects.clone(),
                ua_focus_ring: false,
            };
            let fx_img = crate::effects::raster_box_effects_subpixel(&fx_spec, 1.0, 0, 0).unwrap();
            assert_eq!(fx_img.get_pixel(6, 2).0, slate_bgra);
            let fx_left = fx_img.get_pixel(6, 6).0;
            assert!(fx_left[2] > 230 && fx_left[0] < 25, "expected red in effects path at (6,6), got {fx_left:?}");
            assert_eq!(fx_img.get_pixel(40, 20).0, slate_bgra);
        }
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
