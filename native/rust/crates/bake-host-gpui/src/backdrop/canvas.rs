//! Pure premultiplied RGBA8 software canvas (`BackdropCanvas`) and capture-rect / blur-radius
//! geometry helpers for `backdrop-filter: blur(...)`.

use bake_core::style::Frame;
use bake_css::CssFilterOp;

use crate::images::straight_bgra;
use crate::scene::PaintRecord;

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

    pub(super) fn full_scissor(&self) -> [i32; 4] {
        [
            self.x0,
            self.y0,
            self.x0 + self.w as i32,
            self.y0 + self.h as i32,
        ]
    }

    pub(super) fn intersect_scissor(&self, clip: Option<Frame>, scale: f32) -> Option<[i32; 4]> {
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
                    self.rgba[off] =
                        (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 1] =
                        (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 2] =
                        (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 3] =
                        (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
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
                let (mut sr, mut sg, mut sb) =
                    (src[si] as u32, src[si + 1] as u32, src[si + 2] as u32);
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
                    self.rgba[off] =
                        (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 1] =
                        (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 2] =
                        (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 3] =
                        (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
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
                    self.rgba[off] =
                        (sr + (self.rgba[off] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 1] =
                        (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 2] =
                        (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                    self.rgba[off + 3] =
                        (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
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
                self.rgba[off + 1] =
                    (sg + (self.rgba[off + 1] as u32 * inv + 127) / 255).min(255) as u8;
                self.rgba[off + 2] =
                    (sb + (self.rgba[off + 2] as u32 * inv + 127) / 255).min(255) as u8;
                self.rgba[off + 3] =
                    (sa + (self.rgba[off + 3] as u32 * inv + 127) / 255).min(255) as u8;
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

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::paint_effects::blur_premul_rgba_mirror;

    #[test]
    fn capture_rect_clamps_to_viewport_and_pads_interior() {
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 0.0, y: 0.0, w: 390.0, h: 844.0 },
                390.0,
                844.0,
                12.0,
                2.0
            ),
            Some((0, 0, 780, 1688))
        );
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 50.0, y: 60.0, w: 100.0, h: 40.0 },
                390.0,
                844.0,
                12.0,
                2.0
            ),
            Some((76, 96, 248, 128))
        );
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 0.0, y: 0.0, w: 0.0, h: 10.0 },
                100.0,
                100.0,
                4.0,
                1.0
            ),
            None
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
    fn backdrop_canvas_blits_straight_bgra_and_crops() {
        let mut c = BackdropCanvas::new(10, 20, 4, 4, 0xFF00_0000);
        let sc = c.full_scissor();
        // Straight BGRA: B=10, G=20, R=30, A=255
        let src = [10u8, 20, 30, 255];
        c.blit_straight_bgra(11, 21, 1, 1, &src, 1.0, sc);
        let cropped = c.crop_to_straight_bgra(11, 21, 1, 1).unwrap();
        assert_eq!(cropped.as_raw(), &[10, 20, 30, 255]);
    }
}
