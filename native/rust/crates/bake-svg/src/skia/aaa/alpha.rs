//! Analytic AA trapezoid/triangle coverage math and row blitting (`blit_trapezoid_row`).

use super::blitter::Blitter;
use super::fixed::{
    Fixed, MAX_S32, ONE, ceil_to_fixed, ceil_to_int, fixed_mul, floor_to_fixed, floor_to_int,
    int_to_fixed, round_to_int, sat_add,
};

fn trapezoid_to_alpha(l1: Fixed, l2: Fixed) -> u8 {
    let area = (l1 + l2) / 2;
    (area >> 8) as u8
}

fn partial_triangle_to_alpha(a: Fixed, b: Fixed) -> u8 {
    let area = (a >> 11).wrapping_mul(a >> 11).wrapping_mul(b >> 11);
    ((area >> 8) & 0xFF) as u8
}

pub(super) fn partial_alpha_fixed(alpha: u8, partial_height: Fixed) -> u8 {
    round_to_int((alpha as i32).wrapping_mul(partial_height)) as u8
}

fn partial_alpha(alpha: u8, full: u8) -> u8 {
    ((alpha as i32 * full as i32) >> 8) as u8
}

pub(super) fn fixed_to_alpha(f: Fixed) -> u8 {
    partial_alpha_fixed(0xFF, f)
}

fn approximate_intersection(mut l1: Fixed, mut r1: Fixed, mut l2: Fixed, mut r2: Fixed) -> Fixed {
    if l1 > r1 {
        core::mem::swap(&mut l1, &mut r1);
    }
    if l2 > r2 {
        core::mem::swap(&mut l2, &mut r2);
    }
    (l1.max(l2) + r1.min(r2)) / 2
}

fn compute_alpha_above_line(alphas: &mut [u8], l: Fixed, r: Fixed, dy: Fixed, full: u8) {
    let rr = ceil_to_int(r);
    if rr == 0 {
        return;
    } else if rr == 1 {
        alphas[0] = partial_alpha((((rr << 17) - l - r) >> 9) as u8, full);
    } else {
        let first = ONE - l;
        let last = r - ((rr - 1) << 16);
        let first_h = fixed_mul(first, dy);
        alphas[0] = (fixed_mul(first, first_h) >> 9) as u8;
        let mut alpha16 = sat_add(first_h, dy >> 1);
        for i in 1..(rr - 1) as usize {
            alphas[i] = (alpha16 >> 8) as u8;
            alpha16 = sat_add(alpha16, dy);
        }
        alphas[(rr - 1) as usize] = (full as i32 - partial_triangle_to_alpha(last, dy) as i32) as u8;
    }
}

fn compute_alpha_below_line(alphas: &mut [u8], l: Fixed, r: Fixed, dy: Fixed, full: u8) {
    let rr = ceil_to_int(r);
    if rr == 0 {
        return;
    } else if rr == 1 {
        alphas[0] = partial_alpha(trapezoid_to_alpha(l, r), full);
    } else {
        let first = ONE - l;
        let last = r - ((rr - 1) << 16);
        let last_h = fixed_mul(last, dy);
        alphas[(rr - 1) as usize] = (fixed_mul(last, last_h) >> 9) as u8;
        let mut alpha16 = sat_add(last_h, dy >> 1);
        let mut i = rr - 2;
        while i > 0 {
            alphas[i as usize] = ((alpha16 >> 8) & 0xFF) as u8;
            alpha16 = sat_add(alpha16, dy);
            i -= 1;
        }
        alphas[0] = (full as i32 - partial_triangle_to_alpha(first, dy) as i32) as u8;
    }
}

#[allow(clippy::too_many_arguments)]
fn blit_single_alpha<B: Blitter>(b: &mut B, y: i32, x: i32, alpha: u8, full: u8, no_real: bool) {
    if B::MASK {
        if full == 0xFF && !no_real {
            b.mask_set(x, y, alpha);
        } else {
            b.mask_add(x, y, partial_alpha(alpha, full), true);
        }
    } else if full == 0xFF && !no_real {
        b.real_v(x, y, 1, alpha);
    } else {
        b.anti_h1(x, y, partial_alpha(alpha, full));
    }
}

#[allow(clippy::too_many_arguments)]
fn blit_two_alphas<B: Blitter>(b: &mut B, y: i32, x: i32, a1: u8, a2: u8, full: u8, no_real: bool) {
    if B::MASK {
        b.mask_add(x, y, a1, true);
        b.mask_add(x + 1, y, a2, true);
    } else if full == 0xFF && !no_real {
        b.real_anti_h2(x, y, a1, a2);
    } else {
        b.anti_h1(x, y, a1);
        b.anti_h1(x + 1, y, a2);
    }
}

fn blit_full_alpha<B: Blitter>(b: &mut B, y: i32, x: i32, len: i32, full: u8, no_real: bool) {
    if B::MASK {
        for i in 0..len {
            b.mask_add(x + i, y, full, true);
        }
    } else if full == 0xFF && !no_real {
        b.real_h(x, y, len);
    } else {
        b.anti_hn(x, y, len, full);
    }
}

#[allow(clippy::too_many_arguments)]
fn blit_aaa_trapezoid_row<B: Blitter>(
    b: &mut B,
    y: i32,
    ul: Fixed,
    ur: Fixed,
    ll: Fixed,
    lr: Fixed,
    l_dy: Fixed,
    r_dy: Fixed,
    full: u8,
    no_real: bool,
) {
    let l = floor_to_int(ul);
    let r = ceil_to_int(lr);
    let len = r - l;
    if len == 1 {
        let alpha = trapezoid_to_alpha(ur - ul, lr - ll);
        blit_single_alpha(b, y, l, alpha, full, no_real);
        return;
    }
    if len <= 0 {
        return;
    }
    let n = len as usize;
    // `kQuickLen`: a row this short keeps its alphas on the stack.
    const QUICK: usize = 31;
    let mut quick = ([full; QUICK + 1], [0u8; QUICK + 2]);
    let mut long: (Vec<u8>, Vec<u8>);
    let (alphas, temp): (&mut [u8], &mut [u8]) = if n <= QUICK {
        (&mut quick.0[..n + 1], &mut quick.1[..n + 2])
    } else {
        long = (vec![full; n + 1], vec![0u8; n + 2]);
        (&mut long.0, &mut long.1)
    };
    let u_l = floor_to_int(ul);
    let l_l = ceil_to_int(ll);
    if u_l + 2 == l_l {
        let first = int_to_fixed(u_l) + ONE - ul;
        let second = ll - ul - first;
        let a1 = (full as i32 - partial_triangle_to_alpha(first, l_dy) as i32) as u8;
        let a2 = partial_triangle_to_alpha(second, l_dy);
        alphas[0] = if alphas[0] > a1 { alphas[0] - a1 } else { 0 };
        alphas[1] = if alphas[1] > a2 { alphas[1] - a2 } else { 0 };
    } else {
        let off = (u_l - l) as usize;
        compute_alpha_below_line(&mut temp[off..], ul - int_to_fixed(u_l), ll - int_to_fixed(u_l), l_dy, full);
        for i in u_l..l_l {
            let k = (i - l) as usize;
            if k < n {
                alphas[k] = if alphas[k] > temp[k] { alphas[k] - temp[k] } else { 0 };
            }
        }
    }
    let u_r = floor_to_int(ur);
    let l_r = ceil_to_int(lr);
    if u_r + 2 == l_r {
        let first = int_to_fixed(u_r) + ONE - ur;
        let second = lr - ur - first;
        let a1 = partial_triangle_to_alpha(first, r_dy);
        let a2 = (full as i32 - partial_triangle_to_alpha(second, r_dy) as i32) as u8;
        alphas[n - 2] = if alphas[n - 2] > a1 { alphas[n - 2] - a1 } else { 0 };
        alphas[n - 1] = if alphas[n - 1] > a2 { alphas[n - 1] - a2 } else { 0 };
    } else {
        let off = (u_r - l) as usize;
        temp.iter_mut().for_each(|t| *t = 0);
        compute_alpha_above_line(&mut temp[off..], ur - int_to_fixed(u_r), lr - int_to_fixed(u_r), r_dy, full);
        for i in u_r..l_r {
            let k = (i - l) as usize;
            if k < n {
                alphas[k] = if alphas[k] > temp[k] { alphas[k] - temp[k] } else { 0 };
            }
        }
    }
    if B::MASK {
        for i in 0..n {
            b.mask_add(l + i as i32, y, alphas[i], true);
        }
    } else if full == 0xFF && !no_real {
        b.real_anti_h(l, y, &alphas[..n]);
    } else {
        b.anti_h_arr(l, y, &alphas[..n]);
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn blit_trapezoid_row<B: Blitter>(
    b: &mut B,
    y: i32,
    mut ul: Fixed,
    mut ur: Fixed,
    mut ll: Fixed,
    mut lr: Fixed,
    l_dy: Fixed,
    r_dy: Fixed,
    full: u8,
    no_real: bool,
) {
    if ul > ur {
        return;
    }
    if ll > lr {
        let v = approximate_intersection(ul, ll, ur, lr);
        ll = v;
        lr = v;
    }
    if ul == ur && ll == lr {
        return;
    }
    if ul > ll {
        core::mem::swap(&mut ul, &mut ll);
    }
    if ur > lr {
        core::mem::swap(&mut ur, &mut lr);
    }
    let join_left = ceil_to_fixed(ll);
    let join_rite = floor_to_fixed(ur);
    if join_left <= join_rite {
        if ul < join_left {
            let len = ceil_to_int(join_left - ul);
            if len == 1 {
                let alpha = trapezoid_to_alpha(join_left - ul, join_left - ll);
                blit_single_alpha(b, y, ul >> 16, alpha, full, no_real);
            } else if len == 2 {
                let first = join_left - ONE - ul;
                let second = ll - ul - first;
                let a1 = partial_triangle_to_alpha(first, l_dy);
                let a2 = (full as i32 - partial_triangle_to_alpha(second, l_dy) as i32) as u8;
                blit_two_alphas(b, y, ul >> 16, a1, a2, full, no_real);
            } else {
                blit_aaa_trapezoid_row(b, y, ul, join_left, ll, join_left, l_dy, MAX_S32, full, no_real);
            }
        }
        if join_left < join_rite {
            blit_full_alpha(b, y, floor_to_int(join_left), floor_to_int(join_rite - join_left), full, no_real);
        }
        if lr > join_rite {
            let len = ceil_to_int(lr - join_rite);
            if len == 1 {
                let alpha = trapezoid_to_alpha(ur - join_rite, lr - join_rite);
                blit_single_alpha(b, y, join_rite >> 16, alpha, full, no_real);
            } else if len == 2 {
                let first = join_rite + ONE - ur;
                let second = lr - ur - first;
                let a1 = (full as i32 - partial_triangle_to_alpha(first, r_dy) as i32) as u8;
                let a2 = partial_triangle_to_alpha(second, r_dy);
                blit_two_alphas(b, y, join_rite >> 16, a1, a2, full, no_real);
            } else {
                blit_aaa_trapezoid_row(b, y, join_rite, ur, join_rite, lr, MAX_S32, r_dy, full, no_real);
            }
        }
    } else {
        blit_aaa_trapezoid_row(b, y, ul, ur, ll, lr, l_dy, r_dy, full, no_real);
    }
}

#[cfg(test)]
mod tests {
    use super::super::fixed::HALF;
    use super::*;

    #[test]
    fn trapezoid_and_fixed_alpha_math() {
        assert_eq!(fixed_to_alpha(0), 0);
        assert_eq!(fixed_to_alpha(ONE), 255);
        assert_eq!(fixed_to_alpha(HALF), 128);
        assert_eq!(trapezoid_to_alpha(HALF, HALF), 128);
        assert_eq!(approximate_intersection(0, ONE, HALF, 2 * ONE), (HALF + ONE) / 2);
    }
}
