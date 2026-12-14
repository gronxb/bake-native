//! Software backdrop compositor for CSS `backdrop-filter: blur(...)` in `bake-host-gpui`.
//!
//! Snapshots the paint records sitting behind a blurred overlay inside the clamped viewport
//! capture rect, applies `bake_core::paint_effects::blur_premul_rgba_mirror` (`SkTileMode::kMirror`,
//! matching Chromium `SkiaRenderer`), caches the resulting `RenderImage`, and paints it directly
//! underneath the overlay's own translucent background (e.g. `bg-black/10`).

use std::cell::RefCell;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::rc::Rc;
use std::sync::Arc;

use bake_core::paint_effects::{
    BoxEffectSpec, blur_premul_rgba_mirror, effects_outsets, has_box_effects,
    raster_box_effects_premul_rgba,
};
use bake_core::style::Frame;
use bake_css::CssFilterOp;
use gpui::{App, Bounds, Corners, Pixels, RenderImage, Window, point, px, size};
#[cfg(target_os = "macos")]
use gpui::{FontStyle, FontWeight, SharedString, TextRun};
use smallvec::smallvec;

use crate::decorations::Decoration;
use crate::element::{clamp_css_radii, preblend_argb_over_backdrop};
#[cfg(target_os = "macos")]
use crate::element::{
    argb_to_hsla, blink_aligned_paint_y, font_weight_from_u16, letter_spaced_glyph_x, raw_glyph_id,
};
use crate::fonts::AppFontRegistry;
use crate::host::wrap_text_lines_styled;
use crate::images::{SvgImageCache, straight_bgra};
use crate::scene::{PaintContent, PaintRecord};

/// Extract the effective CSS `backdrop-filter: blur(<px>)` radius from `rec`, if any.
pub(crate) fn backdrop_blur_css_px(rec: &PaintRecord) -> Option<f32> {
    let mut radius = 0.0f32;
    for op in &rec.css_effects.backdrop_filter {
        if let CssFilterOp::Blur(r) = *op {
            let rf = r as f32;
            if rf.is_finite() && rf > 0.05 {
                radius = rf;
            }
        }
    }
    (radius > 0.05).then_some(radius)
}

/// Expand `target` by `pad_css` and clamp strictly to `[0..viewport_w, 0..viewport_h]` in device
/// pixels so interior blurs sample real neighboring content while viewport-edge blurs reflect via
/// `SkTileMode::kMirror`.
pub(crate) fn compute_capture_rect_px(
    target: Frame,
    viewport_w: f32,
    viewport_h: f32,
    pad_css: f32,
    scale: f32,
) -> Option<(i32, i32, u32, u32)> {
    if !(target.w > 0.0 && target.h > 0.0 && viewport_w > 0.0 && viewport_h > 0.0) {
        return None;
    }
    let s = scale.max(1.0);
    let vp_w_px = (viewport_w * s).round().max(1.0) as i32;
    let vp_h_px = (viewport_h * s).round().max(1.0) as i32;
    let pad_px = (pad_css * s).ceil() as i32;
    let tx0 = (target.x * s).floor() as i32;
    let ty0 = (target.y * s).floor() as i32;
    let tx1 = ((target.x + target.w) * s).ceil() as i32;
    let ty1 = ((target.y + target.h) * s).ceil() as i32;
    let x0 = (tx0 - pad_px).max(0);
    let y0 = (ty0 - pad_px).max(0);
    let x1 = (tx1 + pad_px).min(vp_w_px);
    let y1 = (ty1 + pad_px).min(vp_h_px);
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    Some((x0, y0, (x1 - x0) as u32, (y1 - y0) as u32))
}

struct BackdropEntry {
    key: u64,
    image: Arc<RenderImage>,
    used: bool,
}

#[derive(Default)]
pub(crate) struct BackdropCache(Vec<BackdropEntry>);

impl BackdropCache {
    pub fn begin_frame(&mut self, window: &mut Window) {
        self.0.retain_mut(|entry| {
            if std::mem::take(&mut entry.used) {
                return true;
            }
            let _ = window.drop_image(entry.image.clone());
            false
        });
    }

    fn get(&mut self, key: u64) -> Option<Arc<RenderImage>> {
        let entry = self.0.iter_mut().find(|e| e.key == key)?;
        entry.used = true;
        Some(entry.image.clone())
    }

    fn insert(&mut self, key: u64, image: Arc<RenderImage>) {
        if self.0.len() >= 16 {
            self.0.remove(0);
        }
        self.0.push(BackdropEntry {
            key,
            image,
            used: true,
        });
    }
}

/// Premultiplied RGBA8 software canvas anchored at `(x0, y0)` in device pixels.
pub(crate) struct BackdropCanvas {
    pub(crate) x0: i32,
    pub(crate) y0: i32,
    pub(crate) w: u32,
    pub(crate) h: u32,
    pub(crate) rgba: Vec<u8>,
}

impl BackdropCanvas {
    pub(crate) fn new(x0: i32, y0: i32, w: u32, h: u32, bg_argb: u32) -> Self {
        let len = (w as usize) * (h as usize) * 4;
        let mut rgba = vec![0u8; len];
        let a = ((bg_argb >> 24) & 0xFF) as u32;
        if a > 0 {
            let r = ((((bg_argb >> 16) & 0xFF) as u32) * a + 127) / 255;
            let g = ((((bg_argb >> 8) & 0xFF) as u32) * a + 127) / 255;
            let b = (((bg_argb & 0xFF) as u32) * a + 127) / 255;
            let px = [r as u8, g as u8, b as u8, a as u8];
            for chunk in rgba.chunks_exact_mut(4) {
                chunk.copy_from_slice(&px);
            }
        }
        Self { x0, y0, w, h, rgba }
    }

    fn full_scissor(&self) -> [i32; 4] {
        [self.x0, self.y0, self.x0 + self.w as i32, self.y0 + self.h as i32]
    }

    fn intersect_scissor(&self, clip: Option<Frame>, scale: f32) -> Option<[i32; 4]> {
        let [mut l, mut t, mut r, mut b] = self.full_scissor();
        if let Some(c) = clip {
            l = l.max((c.x * scale).floor() as i32);
            t = t.max((c.y * scale).floor() as i32);
            r = r.min(((c.x + c.w) * scale).ceil() as i32);
            b = b.min(((c.y + c.h) * scale).ceil() as i32);
        }
        (r > l && b > t).then_some([l, t, r, b])
    }

    pub(crate) fn fill_rect(
        &mut self,
        rx0: i32,
        ry0: i32,
        rx1: i32,
        ry1: i32,
        argb: u32,
        opacity: f32,
        scissor: [i32; 4],
    ) {
        let sa = ((((argb >> 24) & 0xFF) as f32) * opacity.clamp(0.0, 1.0)).round() as u32;
        if sa == 0 {
            return;
        }
        let l = rx0.max(scissor[0]);
        let t = ry0.max(scissor[1]);
        let r = rx1.min(scissor[2]);
        let b = ry1.min(scissor[3]);
        if r <= l || b <= t {
            return;
        }
        let sr = ((((argb >> 16) & 0xFF) as u32) * sa + 127) / 255;
        let sg = ((((argb >> 8) & 0xFF) as u32) * sa + 127) / 255;
        let sb = (((argb & 0xFF) as u32) * sa + 127) / 255;
        let inv = 255 - sa;
        let stride = self.w as usize;
        for y in t..b {
            let row = ((y - self.y0) as usize) * stride;
            for x in l..r {
                let off = (row + (x - self.x0) as usize) * 4;
                if sa == 255 {
                    self.rgba[off] = sr as u8;
                    self.rgba[off + 1] = sg as u8;
                    self.rgba[off + 2] = sb as u8;
                    self.rgba[off + 3] = 255;
                } else {
                    self.rgba[off] = (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 1] = (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 2] = (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 3] = (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
                }
            }
        }
    }

    pub(crate) fn blit_premul_rgba(
        &mut self,
        dx: i32,
        dy: i32,
        sw: u32,
        sh: u32,
        src: &[u8],
        opacity: f32,
        scissor: [i32; 4],
    ) {
        let op = opacity.clamp(0.0, 1.0);
        if op <= 0.001 || sw == 0 || sh == 0 || src.len() < (sw as usize) * (sh as usize) * 4 {
            return;
        }
        let l = dx.max(scissor[0]);
        let t = dy.max(scissor[1]);
        let r = (dx + sw as i32).min(scissor[2]);
        let b = (dy + sh as i32).min(scissor[3]);
        if r <= l || b <= t {
            return;
        }
        let op_u = (op * 255.0).round() as u32;
        let stride = self.w as usize;
        let s_stride = sw as usize;
        for y in t..b {
            let sy = (y - dy) as usize;
            let row = ((y - self.y0) as usize) * stride;
            let s_row = sy * s_stride;
            for x in l..r {
                let sx = (x - dx) as usize;
                let si = (s_row + sx) * 4;
                let mut sa = src[si + 3] as u32;
                if sa == 0 {
                    continue;
                }
                let (mut sr, mut sg, mut sb) = (src[si] as u32, src[si + 1] as u32, src[si + 2] as u32);
                if op_u < 255 {
                    sr = (sr * op_u + 127) / 255;
                    sg = (sg * op_u + 127) / 255;
                    sb = (sb * op_u + 127) / 255;
                    sa = (sa * op_u + 127) / 255;
                    if sa == 0 {
                        continue;
                    }
                }
                let off = (row + (x - self.x0) as usize) * 4;
                if sa == 255 {
                    self.rgba[off] = sr as u8;
                    self.rgba[off + 1] = sg as u8;
                    self.rgba[off + 2] = sb as u8;
                    self.rgba[off + 3] = 255;
                } else {
                    let inv = 255 - sa;
                    self.rgba[off] = (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 1] = (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 2] = (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 3] = (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
                }
            }
        }
    }

    pub(crate) fn blit_straight_bgra(
        &mut self,
        dx: i32,
        dy: i32,
        sw: u32,
        sh: u32,
        src: &[u8],
        opacity: f32,
        scissor: [i32; 4],
    ) {
        let op = opacity.clamp(0.0, 1.0);
        if op <= 0.001 || sw == 0 || sh == 0 || src.len() < (sw as usize) * (sh as usize) * 4 {
            return;
        }
        let l = dx.max(scissor[0]);
        let t = dy.max(scissor[1]);
        let r = (dx + sw as i32).min(scissor[2]);
        let b = (dy + sh as i32).min(scissor[3]);
        if r <= l || b <= t {
            return;
        }
        let op_u = (op * 255.0).round() as u32;
        let stride = self.w as usize;
        let s_stride = sw as usize;
        for y in t..b {
            let sy = (y - dy) as usize;
            let row = ((y - self.y0) as usize) * stride;
            let s_row = sy * s_stride;
            for x in l..r {
                let sx = (x - dx) as usize;
                let si = (s_row + sx) * 4;
                let mut sa = src[si + 3] as u32;
                if sa == 0 {
                    continue;
                }
                if op_u < 255 {
                    sa = (sa * op_u + 127) / 255;
                    if sa == 0 {
                        continue;
                    }
                }
                let sr = (src[si + 2] as u32 * sa + 127) / 255;
                let sg = (src[si + 1] as u32 * sa + 127) / 255;
                let sb = (src[si] as u32 * sa + 127) / 255;
                let off = (row + (x - self.x0) as usize) * 4;
                if sa == 255 {
                    self.rgba[off] = sr as u8;
                    self.rgba[off + 1] = sg as u8;
                    self.rgba[off + 2] = sb as u8;
                    self.rgba[off + 3] = 255;
                } else {
                    let inv = 255 - sa;
                    self.rgba[off] = (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 1] = (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 2] = (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 3] = (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
                }
            }
        }
    }

    pub(crate) fn blit_alpha_mask(
        &mut self,
        dx: i32,
        dy: i32,
        sw: u32,
        sh: u32,
        alpha: &[u8],
        argb: u32,
        opacity: f32,
        scissor: [i32; 4],
    ) {
        let base_a = ((((argb >> 24) & 0xFF) as f32) * opacity.clamp(0.0, 1.0)).round() as u32;
        if base_a == 0 || sw == 0 || sh == 0 || alpha.len() < (sw as usize) * (sh as usize) {
            return;
        }
        let l = dx.max(scissor[0]);
        let t = dy.max(scissor[1]);
        let r = (dx + sw as i32).min(scissor[2]);
        let b = (dy + sh as i32).min(scissor[3]);
        if r <= l || b <= t {
            return;
        }
        let cr = ((argb >> 16) & 0xFF) as u32;
        let cg = ((argb >> 8) & 0xFF) as u32;
        let cb = (argb & 0xFF) as u32;
        let stride = self.w as usize;
        let s_stride = sw as usize;
        for y in t..b {
            let sy = (y - dy) as usize;
            let row = ((y - self.y0) as usize) * stride;
            let s_row = sy * s_stride;
            for x in l..r {
                let cov = alpha[s_row + (x - dx) as usize] as u32;
                if cov == 0 {
                    continue;
                }
                let sa = (cov * base_a + 127) / 255;
                if sa == 0 {
                    continue;
                }
                let sr = (cr * sa + 127) / 255;
                let sg = (cg * sa + 127) / 255;
                let sb = (cb * sa + 127) / 255;
                let inv = 255 - sa;
                let off = (row + (x - self.x0) as usize) * 4;
                self.rgba[off] = (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                self.rgba[off + 1] = (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                self.rgba[off + 2] = (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                self.rgba[off + 3] = (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
            }
        }
    }

    pub(crate) fn crop_to_straight_bgra(
        &self,
        tx0: i32,
        ty0: i32,
        tw: u32,
        th: u32,
    ) -> Option<image::RgbaImage> {
        if tw == 0 || th == 0 {
            return None;
        }
        let mut out = vec![0u8; (tw as usize) * (th as usize) * 4];
        let stride = self.w as usize;
        for row in 0..th {
            let sy = (ty0 + row as i32 - self.y0).clamp(0, self.h as i32 - 1) as usize;
            let dst_row = (row as usize) * (tw as usize);
            let src_row = sy * stride;
            for col in 0..tw {
                let sx = (tx0 + col as i32 - self.x0).clamp(0, self.w as i32 - 1) as usize;
                let si = (src_row + sx) * 4;
                let di = (dst_row + col as usize) * 4;
                out[di..di + 4].copy_from_slice(&self.rgba[si..si + 4]);
            }
        }
        image::RgbaImage::from_raw(tw, th, straight_bgra(out))
    }
}

fn fingerprint_backdrop(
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
            PaintContent::Text { text, color_argb, font_size, .. } => {
                1u8.hash(&mut h);
                text.hash(&mut h);
                color_argb.hash(&mut h);
                font_size.to_bits().hash(&mut h);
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
            PaintContent::Control { checked, fraction, value, .. } => {
                4u8.hash(&mut h);
                checked.hash(&mut h);
                fraction.to_bits().hash(&mut h);
                value.hash(&mut h);
            }
            _ => {}
        }
    }
    h.finish()
}

fn composite_record_box(canvas: &mut BackdropCanvas, rec: &PaintRecord, scale: f32, scissor: [i32; 4]) {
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
            canvas.blit_premul_rgba(dx, dy, bmp.width, bmp.height, &bmp.premul_rgba, rec.opacity, scissor);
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
            canvas.blit_straight_bgra(bx0, by0, img.width(), img.height(), img.as_raw(), rec.opacity, scissor);
        }
    } else {
        if has_bg {
            canvas.fill_rect(bx0, by0, bx1, by1, rec.bg_argb, rec.opacity, scissor);
        }
        if has_border && !rec.border_is_ring {
            let [bt, br, bb, bl] = rec.border_widths.map(|w| (w * scale).round() as i32);
            if bt > 0 {
                canvas.fill_rect(bx0, by0, bx1, by0 + bt, rec.border_colors[0], rec.opacity, scissor);
            }
            if bb > 0 {
                canvas.fill_rect(bx0, by1 - bb, bx1, by1, rec.border_colors[2], rec.opacity, scissor);
            }
            if bl > 0 {
                canvas.fill_rect(bx0, by0, bx0 + bl, by1, rec.border_colors[3], rec.opacity, scissor);
            }
            if br > 0 {
                canvas.fill_rect(bx1 - br, by0, bx1, by1, rec.border_colors[1], rec.opacity, scissor);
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
        let spread = |rad: f32, wa: f32, wb: f32| if rad > 0.0 { rad + wa.max(wb) } else { 0.0 };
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
            canvas.blit_straight_bgra(r_x0, r_y0, img.width(), img.height(), img.as_raw(), rec.opacity, scissor);
        }
    };
    if rec.border_is_ring && has_border {
        draw_outer_ring(canvas, rec.border_widths, uniform_border.unwrap_or(0));
    }
    if rec.ring_width > 0.0 && ((rec.ring_color_argb >> 24) & 0xFF) > 0 {
        draw_outer_ring(canvas, [rec.ring_width; 4], rec.ring_color_argb);
    }
}

#[allow(clippy::too_many_arguments)]
fn composite_record_text(
    canvas: &mut BackdropCanvas,
    rec: &PaintRecord,
    origin: gpui::Point<Pixels>,
    scale: f32,
    scissor: [i32; 4],
    default_font: Option<&str>,
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
) {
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
        letter_spacing,
        insets,
        ..
    } = &rec.content
    else {
        return;
    };
    if text.is_empty() || rec.opacity <= 0.001 {
        return;
    }

    let content_x = rec.bounds.x + insets[3];
    let content_y = rec.bounds.y + insets[0];
    let content_w = (rec.bounds.w - insets[3] - insets[1]).max(0.0);
    let content_h = (rec.bounds.h - insets[0] - insets[2]).max(0.0);
    let own_bg_painted = ((rec.bg_argb >> 24) & 0xFF) > 0;
    let eff_argb = if let Some(grp) = rec
        .opacity_group
        .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        preblend_argb_over_backdrop(*color_argb, grp.backdrop_argb, grp.group_opacity)
    } else {
        *color_argb
    };
    let eff_opacity = if let Some(grp) = rec
        .opacity_group
        .filter(|_| rec.opacity_group_has_ancestor_bg || own_bg_painted)
    {
        grp.inner_opacity
    } else {
        rec.opacity
    };

    let use_custom = cfg!(target_os = "macos")
        && app_fonts
            .borrow()
            .should_use_custom_faces(font_family, default_font, Some(text), *rtl);
    if use_custom {
        let s = f64::from(scale).max(1.0);
        let (font_asc, font_desc, natural_lh) = app_fonts
            .borrow_mut()
            .line_metrics(font_family, default_font, *font_size, *font_weight, *italic)
            .unwrap_or((*font_size * 0.8, *font_size * 0.2, (*font_size * 1.2).ceil()));
        let lh_f = if *line_height > 0.0 { *line_height } else { natural_lh };
        let ls = *letter_spacing;
        let has_ls = ls.abs() > 0.01;
        let wrapped = wrap_text_lines_styled(
            text,
            content_w,
            *max_lines,
            *ellipsis,
            *preserve_spaces,
            *nowrap,
            *word_break,
            |seg| {
                let base = app_fonts
                    .borrow_mut()
                    .measure_line_width(seg, font_family, default_font, *font_size, *font_weight, *italic)
                    .unwrap_or(0.0);
                if has_ls && seg != "…" {
                    (base + ls * (seg.chars().count() as f32)).max(0.0)
                } else {
                    base
                }
            },
        );
        let center_y = matches!(
            rec.tag,
            bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
        );
        let y_start = if center_y && wrapped.len() <= 1 {
            ((content_h - lh_f * (wrapped.len() as f32)) * 0.5).max(0.0)
        } else {
            0.0
        };
        let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
        let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
        let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), s as f32);
        for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
            let full_line: std::borrow::Cow<'_, str> = if *has_ell {
                std::borrow::Cow::Owned(format!("{line}…"))
            } else {
                std::borrow::Cow::Borrowed(line.as_str())
            };
            if full_line.is_empty() {
                continue;
            }
            let align_str = if matches!(*text_align, 1 | 2) {
                full_line.trim_end_matches(' ')
            } else {
                full_line.as_ref()
            };
            let base_line_w = app_fonts
                .borrow_mut()
                .measure_line_width(align_str, font_family, default_font, *font_size, *font_weight, *italic)
                .unwrap_or(0.0);
            let line_w = if has_ls {
                (base_line_w + ls * (align_str.chars().count() as f32)).max(0.0)
            } else {
                base_line_w
            };
            let x_off = match *text_align {
                1 => ((content_w - line_w) * 0.5).max(0.0),
                2 => (content_w - line_w).max(0.0),
                _ => 0.0,
            };
            let x_pos = content_x + x_off;
            let y_pos = content_y + y_start + lh_f * (idx as f32);
            let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
            let x_snapped = (x_pos * scale * 4.0).round() * 0.25;
            let quarter_x = ((x_snapped - x_snapped.floor()) * 4.0).floor() as u8;
            if let Some(rl) = app_fonts.borrow_mut().raster_line(
                line.as_str(),
                *has_ell,
                font_family,
                default_font,
                *font_size,
                *font_weight,
                *italic,
                *font_synthesis_weight,
                *font_synthesis_style,
                eff_argb,
                *color_argb,
                *smoothing,
                scale,
                quarter_x,
                ls,
                *rtl,
            ) {
                let dx = (x_snapped.floor() + rl.offset_x * scale).round() as i32;
                let dy = ((target_baseline + rl.offset_y) * scale).round() as i32;
                canvas.blit_straight_bgra(
                    dx,
                    dy,
                    rl.image.width(),
                    rl.image.height(),
                    rl.image.as_raw(),
                    eff_opacity,
                    scissor,
                );
            }
        }
        return;
    }

    #[cfg(target_os = "macos")]
    {
        let mut font = window.text_style().font();
        if let Some(fam) = default_font {
            font.family = SharedString::from(fam.to_owned());
        }
        font.weight = if single_face_font {
            FontWeight::NORMAL
        } else {
            font_weight_from_u16(*font_weight)
        };
        font.style = if *italic { FontStyle::Italic } else { FontStyle::Normal };
        let fid = window.text_system().resolve_font(&font);
        let asc: f32 = f32::from(window.text_system().ascent(fid, px(*font_size))).abs();
        let desc: f32 = f32::from(window.text_system().descent(fid, px(*font_size))).abs();
        let s = f64::from(scale).max(1.0);
        let natural_lh = (bake_text::round_device(f64::from(asc), s)
            + bake_text::round_device(f64::from(desc), s))
        .max(1.0) as f32;
        let lh_f = if *line_height > 0.0 { *line_height } else { natural_lh };
        let ls = *letter_spacing;
        let has_ls = ls.abs() > 0.01;
        let color = argb_to_hsla(eff_argb, eff_opacity);
        let shape_single = |seg: &str, window: &mut Window| {
            let run = TextRun {
                len: seg.len(),
                font: font.clone(),
                color,
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            window.text_system().shape_line(
                SharedString::from(seg.to_owned()),
                px(*font_size),
                &[run],
                None,
            )
        };

        let origin_x_px = (f32::from(origin.x) * scale).round() as i32;
        let origin_y_px = (f32::from(origin.y) * scale).round() as i32;

        let blit_shaped = |canvas: &mut BackdropCanvas,
                           seg_text: &str,
                           shaped: &gpui::ShapedLine,
                           seg_x: f32,
                           y_f: f32,
                           window: &mut Window| {
            let draw_y = blink_aligned_paint_y(
                y_f,
                lh_f,
                asc,
                desc,
                f32::from(shaped.ascent),
                f32::from(shaped.descent),
                scale,
            );
            let baseline_y =
                draw_y + (lh_f + f32::from(shaped.ascent) - f32::from(shaped.descent)) * 0.5;
            let mut cache = svg_cache.borrow_mut();
            let SvgImageCache { glyphs, base_dir, .. } = &mut *cache;
            for run in &shaped.runs {
                for glyph in &run.glyphs {
                    if glyph.is_emoji {
                        continue;
                    }
                    let gx = seg_x
                        + letter_spaced_glyph_x(seg_text, glyph.index, f32::from(glyph.position.x), ls);
                    let pos = point(origin.x + px(gx), origin.y + px(baseline_y));
                    if let Some((lx, ty, gw, gh, alpha)) = glyphs.glyph_alpha(
                        window,
                        base_dir.as_deref(),
                        pos,
                        run.font_id,
                        glyph.id,
                        shaped.font_size,
                        *smoothing,
                    ) {
                        canvas.blit_alpha_mask(
                            lx - origin_x_px,
                            ty - origin_y_px,
                            gw,
                            gh,
                            &alpha,
                            eff_argb,
                            eff_opacity,
                            scissor,
                        );
                    }
                }
            }
        };

        let mut blit_line = |line_str: &str, has_ell: bool, y_f: f32, window: &mut Window| {
            let shaped = shape_single(line_str, window);
            let base_w: f32 = shaped.width.into();
            let s_w = if has_ls {
                (base_w + ls * (line_str.chars().count() as f32)).max(0.0)
            } else {
                base_w
            };
            let ell_w = if has_ell {
                window
                    .text_system()
                    .advance(fid, px(*font_size), '…')
                    .map(|sz| f32::from(sz.width))
                    .unwrap_or_else(|_| f32::from(shape_single("…", window).width))
            } else {
                0.0
            };
            let align_w = if (*text_align == 1 || *text_align == 2) && !has_ell {
                let trimmed = line_str.trim_end_matches([' ', '\t']);
                if trimmed.len() < line_str.len() {
                    let tb: f32 = shape_single(trimmed, window).width.into();
                    if has_ls {
                        (tb + ls * (trimmed.chars().count() as f32)).max(0.0)
                    } else {
                        tb
                    }
                } else {
                    s_w
                }
            } else {
                s_w
            };
            let extra_w = (content_w - (align_w + ell_w)).max(0.0);
            let x_off = match *text_align {
                1 => extra_w * 0.5,
                2 => extra_w,
                _ => 0.0,
            };
            if !line_str.is_empty() {
                blit_shaped(canvas, line_str, &shaped, content_x + x_off, y_f, window);
            }
            if has_ell {
                if let Some(gid) = ellipsis_cmap_glyph {
                    let draw_y = blink_aligned_paint_y(y_f, lh_f, asc, desc, asc, desc, scale);
                    let baseline_y = draw_y + (lh_f + asc - desc) * 0.5;
                    let pos = point(origin.x + px(content_x + x_off + s_w), origin.y + px(baseline_y));
                    let mut cache = svg_cache.borrow_mut();
                    let SvgImageCache { glyphs, base_dir, .. } = &mut *cache;
                    if let Some((lx, ty, gw, gh, alpha)) = glyphs.glyph_alpha(
                        window,
                        base_dir.as_deref(),
                        pos,
                        fid,
                        raw_glyph_id(gid),
                        px(*font_size),
                        *smoothing,
                    ) {
                        canvas.blit_alpha_mask(
                            lx - origin_x_px,
                            ty - origin_y_px,
                            gw,
                            gh,
                            &alpha,
                            eff_argb,
                            eff_opacity,
                            scissor,
                        );
                    }
                } else {
                    let ell = shape_single("…", window);
                    blit_shaped(canvas, "…", &ell, content_x + x_off + s_w, y_f, window);
                }
            }
        };

        let single_shaped = (!text.contains('\n')).then(|| shape_single(text, window));
        let sw = single_shaped
            .as_ref()
            .map(|sh| {
                let base: f32 = sh.width.into();
                if has_ls {
                    (base + ls * (text.chars().count() as f32)).max(0.0)
                } else {
                    base
                }
            })
            .unwrap_or(f32::INFINITY);
        let fits_single = single_shaped.is_some()
            && (content_w <= 0.0
                || sw <= content_w
                || (*max_lines != 1 && content_h <= lh_f * 1.65 && sw <= content_w + 8.0));
        let center_y = matches!(
            rec.tag,
            bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
        );
        if fits_single {
            let y_off = if center_y { (content_h - lh_f) * 0.5 } else { 0.0 };
            blit_line(text, false, content_y + y_off, window);
        } else {
            let text_sys = window.text_system().clone();
            let f_measure = font.clone();
            let fs_px = px(*font_size);
            let wrapped = wrap_text_lines_styled(
                text,
                content_w,
                *max_lines,
                *ellipsis,
                *preserve_spaces,
                *nowrap,
                *word_break,
                |seg| {
                    let run = TextRun {
                        len: seg.len(),
                        font: f_measure.clone(),
                        color,
                        background_color: None,
                        underline: None,
                        strikethrough: None,
                    };
                    let base: f32 = text_sys
                        .shape_line(SharedString::from(seg.to_owned()), fs_px, &[run], None)
                        .width
                        .into();
                    if has_ls && seg != "…" {
                        (base + ls * (seg.chars().count() as f32)).max(0.0)
                    } else {
                        base
                    }
                },
            );
            let y_start = if center_y && wrapped.len() <= 1 {
                ((content_h - lh_f * (wrapped.len() as f32)) * 0.5).max(0.0)
            } else {
                0.0
            };
            for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
                blit_line(line, *has_ell, content_y + y_start + lh_f * (idx as f32), window);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (origin, single_face_font, ellipsis_cmap_glyph, svg_cache, window);
        if let Some(backend) = bake_text::TextSystem::installed() {
            let mut families: Vec<String> = (**font_family).clone();
            if let Some(def) = default_font {
                if !families.iter().any(|f| f.eq_ignore_ascii_case(def)) {
                    families.push(def.to_owned());
                }
            }
            if families.is_empty() {
                families.push("system-ui".to_owned());
            }
            composite_text_with_bake_text(
                canvas,
                &*backend,
                text,
                &families,
                *font_size,
                *font_weight,
                *italic,
                *font_synthesis_weight,
                *font_synthesis_style,
                *line_height,
                *text_align,
                *max_lines,
                *ellipsis,
                *preserve_spaces,
                *nowrap,
                *word_break,
                *rtl,
                *letter_spacing,
                content_x,
                content_y,
                content_w,
                content_h,
                matches!(
                    rec.tag,
                    bake_core::tags::Tag::Button | bake_core::tags::Tag::Td | bake_core::tags::Tag::Th
                ),
                eff_argb,
                eff_opacity,
                scale,
                scissor,
            );
        }
    }
}

/// Cross-platform `bake_text::TextBackend::glyph_mask` software text compositor for backdrop blur
/// (used on Windows via `bake-text-windows` DirectWrite + Skia mask gamma table, and directly
/// unit-tested across all platforms).
#[allow(clippy::too_many_arguments)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn composite_text_with_bake_text(
    canvas: &mut BackdropCanvas,
    backend: &dyn bake_text::TextBackend,
    text: &str,
    families: &[String],
    font_size: f32,
    font_weight: u16,
    italic: bool,
    font_synthesis_weight: bool,
    font_synthesis_style: bool,
    line_height: f32,
    text_align: u8,
    max_lines: u8,
    ellipsis: bool,
    preserve_spaces: bool,
    nowrap: bool,
    word_break: u8,
    rtl: bool,
    letter_spacing: f32,
    content_x: f32,
    content_y: f32,
    content_w: f32,
    content_h: f32,
    center_y: bool,
    eff_argb: u32,
    eff_opacity: f32,
    scale: f32,
    scissor: [i32; 4],
) {
    if text.is_empty() || eff_opacity <= 0.001 {
        return;
    }
    let s = f64::from(scale).max(1.0);
    let r = f64::from((eff_argb >> 16) & 0xFF) / 255.0;
    let g = f64::from((eff_argb >> 8) & 0xFF) / 255.0;
    let b = f64::from(eff_argb & 0xFF) / 255.0;
    let a = (f64::from((eff_argb >> 24) & 0xFF) / 255.0) * f64::from(eff_opacity.clamp(0.0, 1.0));
    let style = bake_text::TextStyle {
        font_family: Arc::new(families.to_vec()),
        font_size: f64::from(font_size),
        font_weight: i64::from(font_weight),
        italic,
        font_synthesis_weight,
        font_synthesis_style,
        letter_spacing: f64::from(letter_spacing),
        color: bake_css::Rgba { r, g, b, a },
        scale: s,
        ..bake_text::TextStyle::default()
    };
    let fm = backend.device_font_metrics(&style);
    let asc_r = bake_text::round_device(fm.ascent.abs(), s) as f32;
    let desc_r = bake_text::round_device(fm.descent.abs(), s) as f32;
    let natural_lh = (asc_r + desc_r).max(1.0);
    let lh_f = if line_height > 0.0 { line_height } else { natural_lh };
    let wrapped = wrap_text_lines_styled(
        text,
        content_w,
        max_lines,
        ellipsis,
        preserve_spaces,
        nowrap,
        word_break,
        |seg| bake_text::single_line_width(backend, seg, &style) as f32,
    );
    let y_start = if center_y && wrapped.len() <= 1 {
        ((content_h - lh_f * (wrapped.len() as f32)) * 0.5).max(0.0)
    } else {
        0.0
    };
    let above = bake_core::doc::half_leading_above(lh_f - (asc_r + desc_r), scale.max(1.0));
    let color_rgba = [r, g, b, a];

    for (idx, (line, has_ell)) in wrapped.iter().enumerate() {
        let full_line: std::borrow::Cow<'_, str> = if *has_ell {
            std::borrow::Cow::Owned(format!("{line}…"))
        } else {
            std::borrow::Cow::Borrowed(line.as_str())
        };
        if full_line.is_empty() {
            continue;
        }
        let align_str = if matches!(text_align, 1 | 2) {
            full_line.trim_end_matches(' ')
        } else {
            full_line.as_ref()
        };
        let line_w = bake_text::single_line_width(backend, align_str, &style) as f32;
        let x_off = match text_align {
            1 => ((content_w - line_w) * 0.5).max(0.0),
            2 => (content_w - line_w).max(0.0),
            _ => 0.0,
        };
        let x_pos = content_x + x_off;
        let y_pos = content_y + y_start + lh_f * (idx as f32);
        let target_baseline = bake_text::round_device(f64::from(y_pos + above + asc_r), s) as f32;
        let utf16: Vec<u16> = full_line.encode_utf16().collect();
        if utf16.is_empty() {
            continue;
        }
        let shaped = backend.shape_directed(
            &utf16,
            &[bake_text::ShapeRun {
                range: 0..utf16.len(),
                style: &style,
            }],
            rtl,
        );
        if let Some(masks) = backend.glyph_mask(
            &shaped.paragraph,
            (f64::from(x_pos) * s, f64::from(target_baseline) * s),
            s,
            color_rgba,
        ) {
            for m in masks {
                canvas.blit_alpha_mask(
                    m.left,
                    m.top,
                    m.width,
                    m.height,
                    &m.coverage,
                    eff_argb,
                    eff_opacity,
                    scissor,
                );
            }
        }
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
    single_face_font: bool,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    _cx: &mut App,
) {
    let scale = window.scale_factor().max(1.0);
    let vp_w: f32 = viewport_bounds.size.width.into();
    let vp_h: f32 = viewport_bounds.size.height.into();
    let pad_css = (blur_css * 3.0).ceil();
    let Some(cap) = compute_capture_rect_px(target.bounds, vp_w, vp_h, pad_css, scale) else {
        return;
    };
    let (cx0, cy0, cw, ch) = cap;
    let tx0 = (target.bounds.x * scale).round() as i32;
    let ty0 = (target.bounds.y * scale).round() as i32;
    let tw = (target.bounds.w * scale).round().max(1.0) as u32;
    let th = (target.bounds.h * scale).round().max(1.0) as u32;
    if (cw as u64) * (ch as u64) > 8_388_608 {
        return;
    }

    let key = fingerprint_backdrop(behind, target, cap, blur_css, scale, root_bg_argb);
    let img = if let Some(cached) = svg_cache.borrow_mut().backdrops.get(key) {
        cached
    } else {
        let mut canvas = BackdropCanvas::new(cx0, cy0, cw, ch, root_bg_argb);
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
                    composite_record_text(
                        &mut canvas,
                        bg,
                        origin,
                        scale,
                        content_scissor,
                        default_font,
                        single_face_font,
                        ellipsis_cmap_glyph,
                        app_fonts,
                        svg_cache,
                        window,
                    );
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
                        canvas.blit_straight_bgra(dx, dy, rw, rh, &bgra, bg.opacity, content_scissor);
                    }
                }
                _ => {}
            }
        }
        blur_premul_rgba_mirror(&mut canvas.rgba, cw, ch, blur_css * scale);
        let Some(cropped) = canvas.crop_to_straight_bgra(tx0, ty0, tw, th) else {
            return;
        };
        let render_img = Arc::new(RenderImage::new(smallvec![image::Frame::new(cropped)]));
        svg_cache.borrow_mut().backdrops.insert(key, render_img.clone());
        render_img
    };

    let clamped_r = clamp_css_radii(target.radius, target.bounds.w, target.bounds.h);
    let paint_bounds = Bounds {
        origin: point(origin.x + px(target.bounds.x), origin.y + px(target.bounds.y)),
        size: size(px(target.bounds.w), px(target.bounds.h)),
    };
    let corners = Corners {
        top_left: px(clamped_r[0]),
        top_right: px(clamped_r[1]),
        bottom_right: px(clamped_r[2]),
        bottom_left: px(clamped_r[3]),
    };
    let _ = window.paint_image(paint_bounds, corners, img, 0, false);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_rect_clamps_to_viewport_and_pads_interior() {
        assert_eq!(
            compute_capture_rect_px(Frame { x: 0.0, y: 0.0, w: 390.0, h: 844.0 }, 390.0, 844.0, 12.0, 2.0),
            Some((0, 0, 780, 1688))
        );
        assert_eq!(
            compute_capture_rect_px(Frame { x: 50.0, y: 60.0, w: 100.0, h: 40.0 }, 390.0, 844.0, 12.0, 2.0),
            Some((76, 96, 248, 128))
        );
    }

    #[test]
    fn backdrop_canvas_composites_rect_and_mirror_blurs() {
        let mut c = BackdropCanvas::new(0, 0, 16, 16, 0xFFFF_FFFF);
        let sc = c.full_scissor();
        c.fill_rect(0, 0, 8, 16, 0xFF00_0000, 1.0, sc);
        blur_premul_rgba_mirror(&mut c.rgba, 16, 16, 2.0);
        // Far left stays dark, far right stays bright, seam at x=8 is smoothly blended.
        assert!(c.rgba[0] < 20);
        assert!(c.rgba[15 * 4] > 235);
        let seam = c.rgba[8 * 4];
        assert!(seam > 80 && seam < 200, "expected blended seam, got {seam}");
    }

    #[test]
    fn bake_text_backend_glyph_mask_blits_onto_backdrop_canvas() {
        struct MockMaskBackend;
        impl bake_text::TextBackend for MockMaskBackend {
            fn font_metrics(&self, style: &bake_text::TextStyle) -> bake_text::FontMetrics {
                let s = style.font_size;
                bake_text::FontMetrics {
                    ascent: (0.8 * s).round(),
                    descent: (0.2 * s).round(),
                    leading: 0.0,
                    normal_line_height: s.round(),
                    space_advance: 0.5 * s,
                }
            }

            fn shape(&self, text: &[u16], _runs: &[bake_text::ShapeRun<'_>]) -> bake_text::Shaped {
                bake_text::Shaped {
                    advances: vec![8.0; text.len()],
                    paragraph: bake_text::Paragraph::none(),
                }
            }

            fn line_breaks(&self, _text: &[u16]) -> Vec<usize> {
                Vec::new()
            }

            fn draw(
                &self,
                _paragraph: &bake_text::Paragraph,
                _lines: &[bake_text::LineBox],
                _origin: (f64, f64),
                _target: bake_text::PaintTarget,
            ) {
            }

            fn glyph_mask(
                &self,
                _paragraph: &bake_text::Paragraph,
                origin: (f64, f64),
                _scale: f64,
                _color: [f64; 4],
            ) -> Option<Vec<bake_text::GlyphMask>> {
                Some(vec![bake_text::GlyphMask {
                    left: origin.0.round() as i32,
                    top: origin.1.round() as i32 - 4,
                    width: 4,
                    height: 4,
                    coverage: vec![255u8; 16],
                }])
            }
        }

        let mut canvas = BackdropCanvas::new(0, 0, 32, 32, 0xFFFF_FFFF);
        let sc = canvas.full_scissor();
        composite_text_with_bake_text(
            &mut canvas,
            &MockMaskBackend,
            "Hi",
            &["system-ui".to_owned()],
            10.0,
            400,
            false,
            false,
            false,
            10.0,
            0,
            0,
            false,
            false,
            false,
            0,
            false,
            0.0,
            4.0,
            6.0,
            24.0,
            12.0,
            false,
            0xFF00_0000,
            1.0,
            1.0,
            sc,
        );
        // Baseline = y(6) + ascent(8) = 14 -> mask covers x=[4..8), y=[10..14).
        let dark_off = (11 * 32 + 5) * 4;
        assert_eq!(canvas.rgba[dark_off], 0, "expected black glyph pixel inside mask");
        let bg_off = (1 * 32 + 1) * 4;
        assert_eq!(canvas.rgba[bg_off], 255, "expected untouched white backdrop pixel");
    }
}
