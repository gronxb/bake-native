//! Pure premultiplied RGBA8 software canvas (`BackdropCanvas`) and capture-rect / blur-radius
//! geometry helpers for `backdrop-filter: blur(...)`.

use bake_core::style::Frame;
use bake_css::CssFilterOp;

use crate::images::straight_bgra;
use crate::scene::PaintRecord;

/// Extract the effective CSS `backdrop-filter: blur(<px>)` radius from `rec`, if any.
pub(crate) fn backdrop_blur_css_px(rec: &PaintRecord) -> Option<f32> {
    if !(rec.opacity > 0.001) {
        return None;
    }
    let mut radius = 0.0f32;
    for op in &rec.css_effects.backdrop_filter {
        if let CssFilterOp::Blur(r) = *op {
            let rf = r as f32;
            if rf.is_finite() && rf > 0.05 {
                radius = radius.hypot(rf);
            }
        }
    }
    (radius > 0.05).then_some(radius)
}

/// Maximum backdrop capture or target crop pixel area (8 MP, matching `bake-uikit`).
pub(crate) const MAX_BACKDROP_PIXELS: u64 = 8_388_608;

/// Clamp `target`'s border box strictly to `[0..viewport_w, 0..viewport_h]` in device pixels.
///
/// Per CSS Filter Effects Level 2 / Chromium `SkiaRenderer`, `backdrop-filter` samples only
/// pixels inside the element's own border box (intersected with the viewport) and reflects
/// out-of-bounds blur taps via `SkTileMode::kMirror`. Expanding the capture outside the element
/// pulls surrounding page background (typically white) into the blur kernel and washes out edges.
pub(crate) fn compute_capture_rect_px(
    target: Frame,
    viewport_w: f32,
    viewport_h: f32,
    scale: f32,
) -> Option<(i32, i32, u32, u32)> {
    if !(target.x.is_finite()
        && target.y.is_finite()
        && target.w.is_finite()
        && target.h.is_finite()
        && viewport_w.is_finite()
        && viewport_h.is_finite()
        && target.w > 0.0
        && target.h > 0.0
        && viewport_w > 0.0
        && viewport_h > 0.0)
    {
        return None;
    }
    let s = f64::from(scale.max(1.0));
    let vp_w_px = (f64::from(viewport_w) * s).round().max(1.0) as i64;
    let vp_h_px = (f64::from(viewport_h) * s).round().max(1.0) as i64;
    // Match `box_composite.rs` and `snapped_box` (`.round()` on both edges) so fractional CSS
    // coordinates never include a 1px sliver of the surrounding canvas background.
    let tx0 = (f64::from(target.x) * s).round() as i64;
    let ty0 = (f64::from(target.y) * s).round() as i64;
    let tx1 = ((f64::from(target.x) + f64::from(target.w)) * s).round() as i64;
    let ty1 = ((f64::from(target.y) + f64::from(target.h)) * s).round() as i64;
    let x0 = tx0.max(0);
    let y0 = ty0.max(0);
    let x1 = tx1.min(vp_w_px);
    let y1 = ty1.min(vp_h_px);
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let x0_i = i32::try_from(x0).ok()?;
    let y0_i = i32::try_from(y0).ok()?;
    let cw = u32::try_from(x1 - x0).ok()?;
    let ch = u32::try_from(y1 - y0).ok()?;
    if u64::from(cw).checked_mul(u64::from(ch))? > MAX_BACKDROP_PIXELS {
        return None;
    }
    Some((x0_i, y0_i, cw, ch))
}

/// Compute the rounded device-pixel crop rect `(tx0, ty0, tw, th)` for `target`, rejecting
/// non-finite, `i32`-overflowing, or oversized (`> MAX_BACKDROP_PIXELS`) off-screen targets before
/// `crop_to_straight_bgra` allocates an output buffer.
pub(crate) fn compute_target_crop_rect_px(
    target: Frame,
    scale: f32,
) -> Option<(i32, i32, u32, u32)> {
    if !(target.x.is_finite()
        && target.y.is_finite()
        && target.w.is_finite()
        && target.h.is_finite()
        && target.w > 0.0
        && target.h > 0.0)
    {
        return None;
    }
    let s = f64::from(scale.max(1.0));
    let tx0 = (f64::from(target.x) * s).round() as i64;
    let ty0 = (f64::from(target.y) * s).round() as i64;
    let tx1 = ((f64::from(target.x) + f64::from(target.w)) * s).round() as i64;
    let ty1 = ((f64::from(target.y) + f64::from(target.h)) * s).round() as i64;
    let tx0_i = i32::try_from(tx0).ok()?;
    let ty0_i = i32::try_from(ty0).ok()?;
    let tw = u32::try_from(tx1.checked_sub(tx0)?.max(1)).ok()?;
    let th = u32::try_from(ty1.checked_sub(ty0)?.max(1)).ok()?;
    if u64::from(tw).checked_mul(u64::from(th))? > MAX_BACKDROP_PIXELS {
        return None;
    }
    Some((tx0_i, ty0_i, tw, th))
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

    pub(crate) fn full_scissor(&self) -> [i32; 4] {
        [
            self.x0,
            self.y0,
            self.x0 + self.w as i32,
            self.y0 + self.h as i32,
        ]
    }

    pub(crate) fn intersect_scissor(&self, clip: Option<Frame>, scale: f32) -> Option<[i32; 4]> {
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
        let Some(req) = (sw as usize)
            .checked_mul(sh as usize)
            .and_then(|n| n.checked_mul(4))
        else {
            return;
        };
        if !(op > 0.001) || sw == 0 || sh == 0 || src.len() < req {
            return;
        }
        let dx64 = i64::from(dx);
        let dy64 = i64::from(dy);
        let x0 = i64::from(self.x0);
        let y0 = i64::from(self.y0);
        let x1 = x0 + i64::from(self.w);
        let y1 = y0 + i64::from(self.h);
        let l = dx64.max(i64::from(scissor[0])).max(x0);
        let t = dy64.max(i64::from(scissor[1])).max(y0);
        let r = (dx64 + i64::from(sw)).min(i64::from(scissor[2])).min(x1);
        let b = (dy64 + i64::from(sh)).min(i64::from(scissor[3])).min(y1);
        if r <= l || b <= t {
            return;
        }
        let op_u = (op * 255.0).round() as u32;
        let stride = self.w as usize;
        let s_stride = sw as usize;
        for y in t..b {
            let sy = (y - dy64) as usize;
            let row = ((y - y0) as usize) * stride;
            let s_row = sy * s_stride;
            for x in l..r {
                let sx = (x - dx64) as usize;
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
                let off = (row + (x - x0) as usize) * 4;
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

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn blit_straight_bgra_scaled(
        &mut self,
        dx: i32,
        dy: i32,
        dw: u32,
        dh: u32,
        src_w: u32,
        src_h: u32,
        src: &[u8],
        opacity: f32,
        scissor: [i32; 4],
    ) {
        if dw == src_w && dh == src_h {
            self.blit_straight_bgra(dx, dy, src_w, src_h, src, opacity, scissor);
            return;
        }
        let op = opacity.clamp(0.0, 1.0);
        let Some(req) = (src_w as usize)
            .checked_mul(src_h as usize)
            .and_then(|n| n.checked_mul(4))
        else {
            return;
        };
        if !(op > 0.001) || dw == 0 || dh == 0 || src_w == 0 || src_h == 0 || src.len() < req {
            return;
        }
        let dx64 = i64::from(dx);
        let dy64 = i64::from(dy);
        let x0 = i64::from(self.x0);
        let y0 = i64::from(self.y0);
        let x1 = x0 + i64::from(self.w);
        let y1 = y0 + i64::from(self.h);
        let l = dx64.max(i64::from(scissor[0])).max(x0);
        let t = dy64.max(i64::from(scissor[1])).max(y0);
        let r = (dx64 + i64::from(dw)).min(i64::from(scissor[2])).min(x1);
        let b = (dy64 + i64::from(dh)).min(i64::from(scissor[3])).min(y1);
        if r <= l || b <= t {
            return;
        }
        let op_u = (op * 255.0).round() as u32;
        let stride = self.w as usize;
        let s_stride = src_w as usize;
        let sx_scale = src_w as f32 / dw as f32;
        let sy_scale = src_h as f32 / dh as f32;
        let max_sx = (src_w - 1) as usize;
        let max_sy = (src_h - 1) as usize;
        for y in t..b {
            let sy = ((((y - dy64) as f32 + 0.5) * sy_scale).floor().max(0.0) as usize).min(max_sy);
            let row = ((y - y0) as usize) * stride;
            let s_row = sy * s_stride;
            for x in l..r {
                let sx =
                    ((((x - dx64) as f32 + 0.5) * sx_scale).floor().max(0.0) as usize).min(max_sx);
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
                let off = (row + (x - x0) as usize) * 4;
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
    fn capture_rect_clamps_strictly_to_target_and_viewport_without_bleed() {
        // Full-viewport scrim clamps to viewport.
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 0.0, y: 0.0, w: 390.0, h: 844.0 },
                390.0,
                844.0,
                2.0
            ),
            Some((0, 0, 780, 1688))
        );
        // Interior glass element stays strictly within its own border box (no outward expansion).
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 50.0, y: 60.0, w: 100.0, h: 40.0 },
                390.0,
                844.0,
                2.0
            ),
            Some((100, 120, 200, 80))
        );
        // Subpixel coordinates round identically to box_composite.rs (`round` on both edges).
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 10.3, y: 20.6, w: 50.0, h: 30.0 },
                390.0,
                844.0,
                2.0
            ),
            Some((21, 41, 100, 60))
        );
        // Partially off-screen element clamps strictly to the visible viewport intersection.
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: -20.0, y: 10.0, w: 100.0, h: 40.0 },
                390.0,
                844.0,
                2.0
            ),
            Some((0, 20, 160, 80))
        );
        // Degenerate or completely off-screen elements return None.
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: 0.0, y: 0.0, w: 0.0, h: 10.0 },
                100.0,
                100.0,
                1.0
            ),
            None
        );
        assert_eq!(
            compute_capture_rect_px(
                Frame { x: -120.0, y: 10.0, w: 100.0, h: 40.0 },
                100.0,
                100.0,
                1.0
            ),
            None
        );
    }

    #[test]
    fn backdrop_capture_over_dark_box_on_white_root_has_zero_white_edge_bleed() {
        let scale = 2.0f32;
        let target = Frame { x: 40.3, y: 40.6, w: 60.0, h: 24.0 };
        let (cx0, cy0, cw, ch) = compute_capture_rect_px(target, 390.0, 844.0, scale).unwrap();
        let mut canvas = BackdropCanvas::new(cx0, cy0, cw, ch, 0xFFFF_FFFF);
        let sc = canvas.full_scissor();
        // Paint the underlying #1d4ed8 box using the same `.round()` edges as `box_composite.rs`.
        let bx0 = (target.x * scale).round() as i32;
        let by0 = (target.y * scale).round() as i32;
        let bx1 = ((target.x + target.w) * scale).round() as i32;
        let by1 = ((target.y + target.h) * scale).round() as i32;
        canvas.fill_rect(bx0, by0, bx1, by1, 0xFF1D_4ED8, 1.0, sc);
        blur_premul_rgba_mirror(&mut canvas.rgba, cw, ch, 20.0 * scale);
        let cropped = canvas
            .crop_to_straight_bgra(bx0, by0, (bx1 - bx0) as u32, (by1 - by0) as u32)
            .unwrap();
        // Every pixel (edges, corners, center) must stay exact #1d4ed8 (BGRA: 0xD8, 0x4E, 0x1D, 0xFF).
        for px in cropped.as_raw().chunks_exact(4) {
            assert_eq!(px, &[0xD8, 0x4E, 0x1D, 0xFF], "white edge bleed detected: {px:?}");
        }
    }

    #[test]
    fn backdrop_capture_partial_offscreen_dark_box_edge_clamps_without_white_bleed() {
        let scale = 2.0f32;
        let target = Frame { x: -10.0, y: 0.0, w: 50.0, h: 20.0 };
        let (cx0, cy0, cw, ch) = compute_capture_rect_px(target, 200.0, 200.0, scale).unwrap();
        assert_eq!((cx0, cy0, cw, ch), (0, 0, 80, 40));
        let mut canvas = BackdropCanvas::new(cx0, cy0, cw, ch, 0xFFFF_FFFF);
        let sc = canvas.full_scissor();
        canvas.fill_rect(0, 0, 80, 40, 0xFF1E_293B, 1.0, sc);
        blur_premul_rgba_mirror(&mut canvas.rgba, cw, ch, 16.0 * scale);
        let cropped = canvas.crop_to_straight_bgra(-20, 0, 100, 40).unwrap();
        // Both off-screen edge-clamped pixels and on-screen edge pixels stay solid #1e293b.
        for px in cropped.as_raw().chunks_exact(4) {
            assert_eq!(px, &[0x3B, 0x29, 0x1E, 0xFF], "off-screen edge bleed detected: {px:?}");
        }
    }

    #[test]
    fn target_crop_rect_guards_overflow_and_oversized_offscreen_targets() {
        assert_eq!(
            compute_target_crop_rect_px(Frame { x: 10.3, y: 20.6, w: 50.0, h: 30.0 }, 2.0),
            Some((21, 41, 100, 60))
        );
        // Oversized off-screen target (> 8 MP at 2x scale) must be rejected before allocation.
        assert_eq!(
            compute_target_crop_rect_px(Frame { x: 0.0, y: -5000.0, w: 2000.0, h: 5100.0 }, 2.0),
            None
        );
        // Extreme i32-overflowing coordinates and non-finite inputs must return None.
        assert_eq!(
            compute_target_crop_rect_px(Frame { x: -1.0e12, y: 0.0, w: 2.0e12, h: 100.0 }, 2.0),
            None
        );
        assert_eq!(
            compute_target_crop_rect_px(Frame { x: f32::NAN, y: 0.0, w: 100.0, h: 100.0 }, 1.0),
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

    #[test]
    fn backdrop_canvas_blits_scaled_straight_bgra_with_opacity_and_scissor() {
        let mut c = BackdropCanvas::new(0, 0, 8, 8, 0xFF00_0000);
        // 2x1 straight BGRA image: left pixel red (0, 0, 255, 255), right pixel blue (255, 0, 0, 255).
        let src = [0u8, 0, 255, 255, 255, 0, 0, 255];
        // Scale to 4x4 at (2, 2), clipped to x in [2..5) so rightmost column stays black.
        c.blit_straight_bgra_scaled(2, 2, 4, 4, 2, 1, &src, 0.5, [2, 2, 5, 6]);
        let left = c.crop_to_straight_bgra(2, 3, 1, 1).unwrap();
        let right_clipped = c.crop_to_straight_bgra(5, 3, 1, 1).unwrap();
        let right_inner = c.crop_to_straight_bgra(4, 3, 1, 1).unwrap();
        // Straight BGRA output: left has R≈128 over black; right_inner has B≈128; clipped stays black.
        assert!(left.as_raw()[2] > 100 && left.as_raw()[0] < 10);
        assert!(right_inner.as_raw()[0] > 100 && right_inner.as_raw()[2] < 10);
        assert_eq!(right_clipped.as_raw(), &[0, 0, 0, 255]);
    }

    #[test]
    fn backdrop_canvas_blit_handles_nan_opacity_oob_unclamped_scissor_and_zero_rects() {
        let mut c = BackdropCanvas::new(10, 20, 4, 4, 0xFF00_0000);
        let src = [0u8, 0, 255, 255, 255, 0, 0, 255];
        let unclamped = [i32::MIN, i32::MIN, i32::MAX, i32::MAX];

        // NaN opacity must be a safe no-op for both 1:1 and scaled blits.
        c.blit_straight_bgra(10, 20, 2, 1, &src, f32::NAN, unclamped);
        c.blit_straight_bgra_scaled(10, 20, 4, 4, 2, 1, &src, f32::NAN, unclamped);
        assert_eq!(c.crop_to_straight_bgra(10, 20, 1, 1).unwrap().as_raw(), &[0, 0, 0, 255]);

        // Zero dimensions, extreme overflow coordinates, and oversized src dimensions must not panic.
        c.blit_straight_bgra_scaled(10, 20, 0, 4, 2, 1, &src, 1.0, unclamped);
        c.blit_straight_bgra_scaled(10, 20, 4, 0, 2, 1, &src, 1.0, unclamped);
        c.blit_straight_bgra_scaled(i32::MAX - 1, i32::MAX - 1, 100, 100, 2, 1, &src, 1.0, unclamped);
        c.blit_straight_bgra_scaled(i32::MIN + 1, i32::MIN + 1, 100, 100, 2, 1, &src, 1.0, unclamped);
        c.blit_straight_bgra(i32::MAX - 1, i32::MAX - 1, 100, 100, &src, 1.0, unclamped);
        c.blit_straight_bgra_scaled(10, 20, 4, 4, u32::MAX, u32::MAX, &src, 1.0, unclamped);

        // Negative/OOB origin extending partially onto the canvas with unclamped scissor clamps cleanly.
        c.blit_straight_bgra_scaled(8, 18, 4, 4, 2, 1, &src, 1.0, unclamped);
        // (10, 20) corresponds to x-dx=2 in dw=4 -> right half of 2x1 src (blue).
        assert_eq!(c.crop_to_straight_bgra(10, 20, 1, 1).unwrap().as_raw(), &[255, 0, 0, 255]);
        assert_eq!(c.crop_to_straight_bgra(13, 23, 1, 1).unwrap().as_raw(), &[0, 0, 0, 255]);
    }
}
