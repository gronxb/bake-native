//! The Gaussian blur of `backdrop-filter` (W3C Filter Effects 2).

#[inline]
fn mirror_index(i: i32, len: i32) -> usize {
    if len <= 1 {
        return 0;
    }
    let period = len * 2;
    let m = i.rem_euclid(period);
    if m < len {
        m as usize
    } else {
        (period - 1 - m) as usize
    }
}

/// Separable Gaussian blur on premultiplied RGBA8 with `SkTileMode::kMirror` boundary reflection,
/// matching Chromium `SkiaRenderer` CSS `backdrop-filter: blur(...)` at viewport edges.
pub fn blur_premul_rgba_mirror(rgba: &mut [u8], w: u32, h: u32, sigma_px: f32) {
    if sigma_px <= 0.05 || w == 0 || h == 0 {
        return;
    }
    let sigma = sigma_px.min(64.0) as f64;
    let radius = (3.0 * sigma).ceil() as i32;
    let mut kernel = Vec::with_capacity((2 * radius + 1) as usize);
    let mut sum = 0.0f64;
    let inv2s2 = 1.0 / (2.0 * sigma * sigma);
    for i in -radius..=radius {
        let v = (-((i * i) as f64) * inv2s2).exp();
        kernel.push(v as f32);
        sum += v;
    }
    let inv_sum = (1.0 / sum) as f32;
    for k in &mut kernel {
        *k *= inv_sum;
    }

    let (wi, hi) = (w as i32, h as i32);
    let mut tmp = vec![0.0f32; (w as usize) * (h as usize) * 4];
    for y in 0..hi {
        let row = (y as usize) * (w as usize);
        for x in 0..wi {
            let mut acc = [0.0f32; 4];
            for (ki, &kw) in kernel.iter().enumerate() {
                let sx = x + (ki as i32) - radius;
                let ux = mirror_index(sx, wi);
                let off = (row + ux) * 4;
                acc[0] += rgba[off] as f32 * kw;
                acc[1] += rgba[off + 1] as f32 * kw;
                acc[2] += rgba[off + 2] as f32 * kw;
                acc[3] += rgba[off + 3] as f32 * kw;
            }
            let dst = (row + x as usize) * 4;
            tmp[dst..dst + 4].copy_from_slice(&acc);
        }
    }
    for y in 0..hi {
        let row = (y as usize) * (w as usize);
        for x in 0..wi {
            let mut acc = [0.0f32; 4];
            for (ki, &kw) in kernel.iter().enumerate() {
                let sy = y + (ki as i32) - radius;
                let uy = mirror_index(sy, hi);
                let off = (uy * (w as usize) + x as usize) * 4;
                acc[0] += tmp[off] * kw;
                acc[1] += tmp[off + 1] * kw;
                acc[2] += tmp[off + 2] * kw;
                acc[3] += tmp[off + 3] * kw;
            }
            let dst = (row + x as usize) * 4;
            let a = acc[3].round().clamp(0.0, 255.0) as u8;
            rgba[dst] = acc[0].round().clamp(0.0, a as f32) as u8;
            rgba[dst + 1] = acc[1].round().clamp(0.0, a as f32) as u8;
            rgba[dst + 2] = acc[2].round().clamp(0.0, a as f32) as u8;
            rgba[dst + 3] = a;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirror_index_reflects_at_both_boundaries() {
        assert_eq!(mirror_index(-1, 1), 0);
        assert_eq!(mirror_index(-1, 4), 0);
        assert_eq!(mirror_index(-2, 4), 1);
        assert_eq!(mirror_index(4, 4), 3);
        assert_eq!(mirror_index(5, 4), 2);
        assert_eq!(mirror_index(8, 4), 0);
    }

    #[test]
    fn blur_premul_rgba_mirror_preserves_uniform_field_and_reflects_edges() {
        let mut uniform = vec![0u8; 8 * 8 * 4];
        for px in uniform.chunks_exact_mut(4) {
            px.copy_from_slice(&[200, 150, 100, 255]);
        }
        blur_premul_rgba_mirror(&mut uniform, 8, 8, 4.0);
        for px in uniform.chunks_exact(4) {
            assert_eq!(px, &[200, 150, 100, 255]);
        }

        // Single-column bright stripe at x=0 mirrors across x=0 (`-1 -> 0`, `-2 -> 1`, ...),
        // keeping x=0 brighter than zero-padded blur.
        let mut mir = vec![0u8; 8 * 4 * 4];
        // The same picture in the middle of a transparent one, further from its edges than the blur reaches.
        let (zw, zh, pad) = (32usize, 28usize, 12usize);
        let mut zero = vec![0u8; zw * zh * 4];
        for y in 0..4 {
            for x in 0..8 {
                let v = if x == 0 { 240 } else { 40 };
                let i = (y * 8 + x) * 4;
                mir[i..i + 4].copy_from_slice(&[v, v, v, 255]);
                let i = ((y + pad) * zw + x + pad) * 4;
                zero[i..i + 4].copy_from_slice(&[v, v, v, 255]);
            }
        }
        blur_premul_rgba_mirror(&mut mir, 8, 4, 2.0);
        blur_premul_rgba_mirror(&mut zero, zw as u32, zh as u32, 2.0);
        let zero = &zero[(pad * zw + pad) * 4..];
        assert!(
            mir[0] > zero[0] + 30,
            "mirrored edge {} should stay much brighter than zero-pad {}",
            mir[0],
            zero[0]
        );
        assert_eq!(mir[3], 255);
    }
}
