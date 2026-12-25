//! Software backdrop compositor for CSS `backdrop-filter: blur(...)` in `bake-host-gpui`.
//!
//! Snapshots the paint records sitting behind a blurred overlay inside the clamped viewport
//! capture rect, applies `bake_core::paint_effects::blur_premul_rgba_mirror` (`SkTileMode::kMirror`,
//! matching Chromium `SkiaRenderer`), caches the resulting `RenderImage`, and paints it directly
//! underneath the overlay's own translucent background (e.g. `bg-black/10`).

mod box_composite;
mod canvas;
mod text_composite;

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

use bake_core::paint_effects::blur_premul_rgba_mirror;
use gpui::{App, Bounds, Corners, Pixels, RenderImage, Window, point, px, size};

use crate::drawn_text::{DrawnFonts, DrawnText};
use crate::element::{compute_object_fit_box, paint_with_opacity, snapped_box};
use crate::fonts::AppFontRegistry;
use crate::images::{DecodedMedia, SvgImageCache};
use crate::pictures::{Picture, Pictures};
use crate::scene::{PaintContent, PaintRecord};

pub(crate) use box_composite::shift_backdrop_records;
pub(crate) use canvas::{
    BackdropCanvas, backdrop_blur_css_px, compute_capture_rect_px, compute_target_crop_rect_px,
};

use box_composite::{composite_record_box, fingerprint_backdrop};
pub(crate) use text_composite::composite_record_text;

struct BackdropEntry {
    key: u64,
    picture: Picture,
    /// What was drawn into `picture`: a kept picture draws it again.
    drawn_text: DrawnText,
}

#[derive(Default)]
pub(crate) struct BackdropCache {
    entries: Vec<BackdropEntry>,
    pictures: Pictures,
}

impl BackdropCache {
    pub fn new(pictures: Pictures) -> Self {
        Self { entries: Vec::new(), pictures }
    }

    pub fn forget_unused(&mut self) {
        self.entries.retain(|entry| entry.picture.shown_in_last_frame());
    }

    fn get(&mut self, key: u64, frame: &mut DrawnText) -> Option<Arc<RenderImage>> {
        let entry = self.entries.iter_mut().find(|e| e.key == key)?;
        frame.add(&entry.drawn_text);
        Some(entry.picture.show())
    }

    fn insert(&mut self, key: u64, pixels: image::RgbaImage, drawn_text: DrawnText) -> Arc<RenderImage> {
        let mut picture = self.pictures.make(pixels);
        let image = picture.show();
        self.entries.push(BackdropEntry {
            key,
            picture,
            drawn_text,
        });
        image
    }
}

/// Paint the blurred backdrop behind `target` (which sits at `records.len()` in paint order).
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_backdrop_blur(
    behind: &[PaintRecord],
    target: &PaintRecord,
    blur_css: f32,
    root_bg_argb: u32,
    viewport_bounds: Bounds<Pixels>,
    origin: gpui::Point<Pixels>,
    default_font: Option<&str>,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    if !(target.opacity > 0.001) {
        return;
    }
    let scale = window.scale_factor().max(1.0);
    let vp_w: f32 = viewport_bounds.size.width.into();
    let vp_h: f32 = viewport_bounds.size.height.into();
    let Some(cap) = compute_capture_rect_px(target.bounds, vp_w, vp_h, scale) else {
        return;
    };
    let Some((tx0, ty0, tw, th)) = compute_target_crop_rect_px(target.bounds, scale) else {
        return;
    };
    let (cx0, cy0, cw, ch) = cap;

    let key = {
        let cache = svg_cache.borrow();
        fingerprint_backdrop(behind, target, cap, blur_css, scale, root_bg_argb, &cache.page_lines, &|src| {
            cache.media_dimensions_if_ready(src)
        })
    };
    let cached = {
        let mut cache = svg_cache.borrow_mut();
        let SvgImageCache { backdrops, drawn_text, .. } = &mut *cache;
        backdrops.get(key, drawn_text)
    };
    let img = if let Some(cached) = cached {
        cached
    } else {
        let mut canvas = BackdropCanvas::new(cx0, cy0, cw, ch, root_bg_argb);
        let mut drawn_text = DrawnText::default();
        // The page has painted all of `behind` in this frame. Out of the cache while the painters below borrow it.
        let page_lines = std::mem::take(&mut svg_cache.borrow_mut().page_lines);
        for bg in behind {
            let Some(scissor) = canvas.intersect_scissor(bg.clip_rect, scale) else {
                continue;
            };
            composite_record_box(&mut canvas, bg, scale, scissor);
            let content_scissor = canvas
                .intersect_scissor(bg.content_clip.or(bg.clip_rect), scale)
                .unwrap_or(scissor);
            match &bg.content {
                PaintContent::Text { .. } => {
                    let mut fonts = DrawnFonts::default();
                    let lines = composite_record_text(
                        &mut canvas,
                        bg,
                        &page_lines,
                        origin,
                        scale,
                        content_scissor,
                        default_font,
                        ellipsis_cmap_glyph,
                        app_fonts,
                        svg_cache,
                        window,
                        &mut fonts,
                    );
                    drawn_text.fonts(bg.node_ptr, &fonts);
                    if lines > 0 {
                        drawn_text.lines(bg.node_ptr, lines);
                    }
                }
                PaintContent::Svg { xml, color_argb } => {
                    let sw = (bg.bounds.w * scale).round().max(1.0) as u32;
                    let sh = (bg.bounds.h * scale).round().max(1.0) as u32;
                    if let Some((rw, rh, bgra)) = svg_cache.borrow_mut().raster_svg_bgra(
                        xml,
                        bg.bounds.w,
                        bg.bounds.h,
                        sw,
                        sh,
                        *color_argb,
                    ) {
                        let dx = (bg.bounds.x * scale).round() as i32;
                        let dy = (bg.bounds.y * scale).round() as i32;
                        canvas.blit_straight_bgra(
                            dx,
                            dy,
                            rw,
                            rh,
                            &bgra,
                            bg.opacity,
                            content_scissor,
                        );
                    }
                }
                PaintContent::Image {
                    src,
                    object_fit,
                    pos_x_pct,
                    pos_x_px,
                    pos_y_pct,
                    pos_y_px,
                    insets,
                } if bg.opacity > 0.001 => {
                    let content_x = bg.bounds.x + insets[3];
                    let content_y = bg.bounds.y + insets[0];
                    let content_w = (bg.bounds.w - insets[3] - insets[1]).max(0.0);
                    let content_h = (bg.bounds.h - insets[0] - insets[2]).max(0.0);
                    if content_w > 0.5 && content_h > 0.5 {
                        let media = svg_cache
                            .borrow_mut()
                            .media_for_paint(src, || window.request_animation_frame());
                        if let Some(media) = media {
                            let (nat_w, nat_h) = match &media {
                                DecodedMedia::Raster { width, height, .. } => {
                                    ((*width).max(1) as f32, (*height).max(1) as f32)
                                }
                                DecodedMedia::Svg {
                                    natural_w,
                                    natural_h,
                                    ..
                                } => (*natural_w, *natural_h),
                            };
                            let (raw_dx, raw_dy, raw_dw, raw_dh) = compute_object_fit_box(
                                nat_w,
                                nat_h,
                                content_w,
                                content_h,
                                *object_fit,
                                *pos_x_pct,
                                *pos_x_px,
                                *pos_y_pct,
                                *pos_y_px,
                            );
                            let box_l = (content_x * scale).floor() as i32;
                            let box_t = (content_y * scale).floor() as i32;
                            let box_r = ((content_x + content_w) * scale).ceil() as i32;
                            let box_b = ((content_y + content_h) * scale).ceil() as i32;
                            let img_scissor = [
                                content_scissor[0].max(box_l),
                                content_scissor[1].max(box_t),
                                content_scissor[2].min(box_r),
                                content_scissor[3].min(box_b),
                            ];
                            if img_scissor[2] > img_scissor[0] && img_scissor[3] > img_scissor[1] {
                                let dx_px = ((content_x + raw_dx) * scale).round() as i32;
                                let dy_px = ((content_y + raw_dy) * scale).round() as i32;
                                let dw_px = (raw_dw * scale).round().max(1.0) as u32;
                                let dh_px = (raw_dh * scale).round().max(1.0) as u32;
                                match media {
                                    DecodedMedia::Raster {
                                        bgra_pixels,
                                        width,
                                        height,
                                        ..
                                    } => {
                                        canvas.blit_straight_bgra_scaled(
                                            dx_px,
                                            dy_px,
                                            dw_px,
                                            dh_px,
                                            width,
                                            height,
                                            &bgra_pixels,
                                            bg.opacity,
                                            img_scissor,
                                        );
                                    }
                                    DecodedMedia::Svg { xml, .. } => {
                                        if let Some((rw, rh, bgra)) = svg_cache
                                            .borrow_mut()
                                            .raster_svg_bgra(
                                                &xml,
                                                raw_dw,
                                                raw_dh,
                                                dw_px,
                                                dh_px,
                                                0xFF00_0000,
                                            )
                                        {
                                            canvas.blit_straight_bgra(
                                                dx_px,
                                                dy_px,
                                                rw,
                                                rh,
                                                &bgra,
                                                bg.opacity,
                                                img_scissor,
                                            );
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        svg_cache.borrow_mut().page_lines = page_lines;
        blur_premul_rgba_mirror(&mut canvas.rgba, cw, ch, blur_css * scale);
        let Some(cropped) = canvas.crop_to_straight_bgra(tx0, ty0, tw, th) else {
            return;
        };
        let mut cache = svg_cache.borrow_mut();
        cache.drawn_text.add(&drawn_text);
        cache.backdrops.insert(key, cropped, drawn_text)
    };

    let clamped_r = target.radius;
    let raw_paint_bounds = Bounds {
        origin: point(origin.x + px(target.bounds.x), origin.y + px(target.bounds.y)),
        size: size(px(target.bounds.w), px(target.bounds.h)),
    };
    let paint_bounds = if target.has_general_transform() {
        raw_paint_bounds
    } else {
        snapped_box(raw_paint_bounds, scale)
    };
    let corners = Corners {
        top_left: px(clamped_r[0]),
        top_right: px(clamped_r[1]),
        bottom_right: px(clamped_r[2]),
        bottom_left: px(clamped_r[3]),
    };
    let draw_blur = |window: &mut Window, cx: &mut App| {
        paint_with_opacity(target.opacity, paint_bounds, window, cx, |window, _cx| {
            let _ = window.paint_image(paint_bounds, corners, img, 0, false);
        });
    };
    if let Some(c) = target.clip_rect {
        let mask_bounds = Bounds {
            origin: point(origin.x + px(c.x), origin.y + px(c.y)),
            size: size(px(c.w.max(0.0)), px(c.h.max(0.0))),
        };
        window.with_content_mask(Some(gpui::ContentMask { bounds: mask_bounds }), |window| {
            draw_blur(window, cx);
        });
    } else {
        draw_blur(window, cx);
    }
}
