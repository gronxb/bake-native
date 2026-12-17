//! Pure CPU raster resampling, affine transform hashing, opacity modulation, and rounded-rect
//! alpha masking for BGRA8 image buffers.

use bake_core::style::Transform2D;

pub(super) fn transform_cache_hash(t: Option<Transform2D>) -> u64 {
    let Some(tr) = t else {
        return 0;
    };
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for v in [tr.a, tr.b, tr.c, tr.d, tr.tx, tr.ty] {
        // Quantize slightly to keep animation cache bounded
        let q = (v * 1000.0).round() as i64 as u64;
        h ^= q;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h
}

#[allow(clippy::too_many_arguments)]
pub(super) fn crop_rounded_hash(
    cw: f32,
    ch: f32,
    dx: f32,
    dy: f32,
    dw: f32,
    dh: f32,
    radii_px: [f32; 4],
    rep_x: bool,
    rep_y: bool,
) -> u64 {
    let mut h: u64 = 0x9e37_79b9_7f4a_7c15;
    for v in [
        cw,
        ch,
        dx,
        dy,
        dw,
        dh,
        radii_px[0],
        radii_px[1],
        radii_px[2],
        radii_px[3],
    ] {
        let bits = ((v * 100.0).round() as i64) as u64;
        h ^= bits;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h ^= ((rep_x as u64) << 1) | (rep_y as u64);
    h = h.wrapping_mul(0x100_0000_01b3);
    h
}

pub(super) fn resample_transformed_bgra(
    bgra_src: &[u8],
    src_w: u32,
    src_h: u32,
    ow: u32,
    oh: u32,
    linear_2x2: Transform2D,
) -> Option<Vec<u8>> {
    if src_w == 0 || src_h == 0 || ow == 0 || oh == 0 {
        return None;
    }
    if bgra_src.len() < (src_w as usize) * (src_h as usize) * 4 {
        return None;
    }
    let det = linear_2x2.a * linear_2x2.d - linear_2x2.b * linear_2x2.c;
    if det.abs() < 1e-6 {
        return None;
    }
    let inv_det = 1.0 / det;
    let ia = linear_2x2.d * inv_det;
    let ib = -linear_2x2.b * inv_det;
    let ic = -linear_2x2.c * inv_det;
    let id = linear_2x2.a * inv_det;

    let cx_out = (ow as f32) * 0.5;
    let cy_out = (oh as f32) * 0.5;
    let cx_src = (src_w as f32) * 0.5;
    let cy_src = (src_h as f32) * 0.5;

    let mut dst = vec![0u8; (ow as usize) * (oh as usize) * 4];
    let sw = src_w as i32;
    let sh = src_h as i32;

    for y in 0..oh {
        let dy = (y as f32 + 0.5) - cy_out;
        for x in 0..ow {
            let dx = (x as f32 + 0.5) - cx_out;
            let sx = ia * dx + ic * dy + cx_src - 0.5;
            let sy = ib * dx + id * dy + cy_src - 0.5;
            let x0 = sx.floor() as i32;
            let y0 = sy.floor() as i32;
            if x0 < -1 || y0 < -1 || x0 >= sw || y0 >= sh {
                continue;
            }
            let fx = sx - x0 as f32;
            let fy = sy - y0 as f32;
            let sample = |px: i32, py: i32| -> [f32; 4] {
                if px < 0 || py < 0 || px >= sw || py >= sh {
                    return [0.0; 4];
                }
                let off = ((py as usize) * (src_w as usize) + (px as usize)) * 4;
                [
                    bgra_src[off] as f32,
                    bgra_src[off + 1] as f32,
                    bgra_src[off + 2] as f32,
                    bgra_src[off + 3] as f32,
                ]
            };
            let p00 = sample(x0, y0);
            let p10 = sample(x0 + 1, y0);
            let p01 = sample(x0, y0 + 1);
            let p11 = sample(x0 + 1, y0 + 1);
            let w00 = (1.0 - fx) * (1.0 - fy);
            let w10 = fx * (1.0 - fy);
            let w01 = (1.0 - fx) * fy;
            let w11 = fx * fy;
            let off = ((y as usize) * (ow as usize) + (x as usize)) * 4;
            for c in 0..4 {
                let v = p00[c] * w00 + p10[c] * w10 + p01[c] * w01 + p11[c] * w11;
                dst[off + c] = v.round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    Some(dst)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn crop_rounded_bgra(
    bgra_src: &[u8],
    src_w: u32,
    src_h: u32,
    out_w: u32,
    out_h: u32,
    cw: f32,
    ch: f32,
    dx: f32,
    dy: f32,
    dw: f32,
    dh: f32,
    radii_px: [f32; 4],
) -> Option<Vec<u8>> {
    crop_rounded_tiled_bgra(
        bgra_src, src_w, src_h, out_w, out_h, cw, ch, dx, dy, dw, dh, radii_px, false, false,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn crop_rounded_tiled_bgra(
    bgra_src: &[u8],
    src_w: u32,
    src_h: u32,
    out_w: u32,
    out_h: u32,
    cw: f32,
    ch: f32,
    dx: f32,
    dy: f32,
    dw: f32,
    dh: f32,
    radii_px: [f32; 4],
    rep_x: bool,
    rep_y: bool,
) -> Option<Vec<u8>> {
    if bgra_src.len() < (src_w as usize) * (src_h as usize) * 4 || out_w == 0 || out_h == 0 {
        return None;
    }
    let mut canvas =
        bake_svg::BoxCanvas::new(out_w, out_h, bake_svg::Transform::IDENTITY, (0, 0))?;
    bake_svg::paint_plain_box(
        &mut canvas,
        out_w as f32,
        out_h as f32,
        radii_px,
        [0.0; 4],
        0,
        0xFFFF_FFFF,
    );
    let mask = canvas.finish().data;
    let mut dst = vec![0u8; (out_w as usize) * (out_h as usize) * 4];
    let sw = src_w as i32;
    let sh = src_h as i32;
    let sample = |px: i32, py: i32| -> [f32; 4] {
        let cx = if rep_x { px.rem_euclid(sw) } else { px.clamp(0, sw - 1) } as usize;
        let cy = if rep_y { py.rem_euclid(sh) } else { py.clamp(0, sh - 1) } as usize;
        let off = (cy * (src_w as usize) + cx) * 4;
        [
            bgra_src[off] as f32,
            bgra_src[off + 1] as f32,
            bgra_src[off + 2] as f32,
            bgra_src[off + 3] as f32,
        ]
    };
    for y in 0..out_h {
        let cy_css = (y as f32 + 0.5) * ch / (out_h as f32);
        let mut v = (cy_css - dy) / dh;
        if rep_y {
            v = v.rem_euclid(1.0);
        } else if !(0.0..=1.0).contains(&v) {
            continue;
        }
        let sy = v * (src_h as f32) - 0.5;
        let y0 = sy.floor() as i32;
        let fy = sy - y0 as f32;
        for x in 0..out_w {
            let off = ((y as usize) * (out_w as usize) + (x as usize)) * 4;
            let ma = mask[off + 3];
            if ma == 0 {
                continue;
            }
            let cx_css = (x as f32 + 0.5) * cw / (out_w as f32);
            let mut u = (cx_css - dx) / dw;
            if rep_x {
                u = u.rem_euclid(1.0);
            } else if !(0.0..=1.0).contains(&u) {
                continue;
            }
            let sx = u * (src_w as f32) - 0.5;
            let x0 = sx.floor() as i32;
            let fx = sx - x0 as f32;
            let p00 = sample(x0, y0);
            let p10 = sample(x0 + 1, y0);
            let p01 = sample(x0, y0 + 1);
            let p11 = sample(x0 + 1, y0 + 1);
            let w00 = (1.0 - fx) * (1.0 - fy);
            let w10 = fx * (1.0 - fy);
            let w01 = (1.0 - fx) * fy;
            let w11 = fx * fy;
            for c in 0..3 {
                let val = p00[c] * w00 + p10[c] * w10 + p01[c] * w01 + p11[c] * w11;
                dst[off + c] = val.round().clamp(0.0, 255.0) as u8;
            }
            let a = (p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11)
                .round()
                .clamp(0.0, 255.0) as u32;
            dst[off + 3] = ((a * (ma as u32) + 127) / 255) as u8;
        }
    }
    Some(dst)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transform_cache_hash_distinguishes_transforms() {
        assert_eq!(transform_cache_hash(None), 0);
        let id = Transform2D { a: 1.0, b: 0.0, c: 0.0, d: 1.0, tx: 0.0, ty: 0.0 };
        let rot = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 0.0, ty: 0.0 };
        assert_ne!(transform_cache_hash(Some(id)), transform_cache_hash(Some(rot)));
    }

    #[test]
    fn resample_transformed_bgra_identity_and_singular() {
        let src = vec![10, 20, 30, 255].repeat(4);
        let id = Transform2D { a: 1.0, b: 0.0, c: 0.0, d: 1.0, tx: 0.0, ty: 0.0 };
        let out = resample_transformed_bgra(&src, 2, 2, 2, 2, id).unwrap();
        assert_eq!(out, src);

        let singular = Transform2D { a: 0.0, b: 0.0, c: 0.0, d: 0.0, tx: 0.0, ty: 0.0 };
        assert!(resample_transformed_bgra(&src, 2, 2, 2, 2, singular).is_none());
    }

    #[test]
    fn crop_rounded_bgra_clips_corners_and_preserves_center() {
        let src = vec![255, 0, 0, 255].repeat(4 * 2);
        let out =
            crop_rounded_bgra(&src, 4, 2, 16, 16, 16.0, 16.0, -8.0, 0.0, 32.0, 16.0, [6.0; 4])
                .unwrap();
        let px = |x: usize, y: usize| &out[(y * 16 + x) * 4..(y * 16 + x) * 4 + 4];
        assert_eq!(px(0, 0)[3], 0);
        assert_eq!(px(15, 0)[3], 0);
        assert_eq!(px(0, 15)[3], 0);
        assert_eq!(px(15, 15)[3], 0);
        assert_eq!(px(8, 8), &[255, 0, 0, 255]);
    }

    #[test]
    fn crop_rounded_tiled_bgra_repeats_and_clips_corners() {
        let src = vec![0, 255, 0, 255].repeat(2 * 2);
        let out = crop_rounded_tiled_bgra(
            &src, 2, 2, 16, 16, 16.0, 16.0, 0.0, 0.0, 4.0, 4.0, [6.0; 4], true, true,
        )
        .unwrap();
        let px = |x: usize, y: usize| &out[(y * 16 + x) * 4..(y * 16 + x) * 4 + 4];
        assert_eq!(px(0, 0)[3], 0);
        assert_eq!(px(15, 15)[3], 0);
        assert_eq!(px(8, 8), &[0, 255, 0, 255]);
        assert_eq!(px(12, 8), &[0, 255, 0, 255]);
    }
}
