//! Pure interpolation helpers for CSS motion transitions (`Dim`, `TransformOp`, premultiplied ARGB)
//! and height transition stepping.

use bake_css::TransformOp;

use crate::css_bridge::transform_from_css_ops;
use crate::motion::{Easing, MotionCompletion};
use crate::node::Node;
use crate::style::{Dim, Transform2D};

/// Active CSS `<length-percentage>` transition (currently used for `height`).
#[derive(Debug, Clone)]
pub struct ActiveDimTransition {
    pub node: *mut Node,
    pub prop_name: String,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    pub from: Dim,
    pub to: Dim,
}

/// Decompose a `<length-percentage>` `Dim` into `(px, percent)`. Returns `None` for non-interpolable
/// variants (`Dim::Auto`, `Dim::Math`) so callers fail closed rather than aliasing `Dim::Point(0.0)`.
#[inline]
fn dim_to_px_pct(dim: Dim) -> Option<(f32, f32)> {
    match dim {
        Dim::Point(px) => Some((px, 0.0)),
        Dim::Percent(pct) => Some((0.0, pct)),
        Dim::Calc(px, pct) => Some((px, pct)),
        Dim::Auto | Dim::Math(_) => None,
    }
}

/// Returns `true` when `dim` is a finite `<length-percentage>` that CSS Transitions can interpolate.
/// `Dim::Auto` (and non-finite values) are non-interpolable and fall back discretely.
#[inline]
pub fn is_interpolable_dim(dim: Dim) -> bool {
    dim_to_px_pct(dim).is_some_and(|(px, pct)| px.is_finite() && pct.is_finite())
}

/// Approximate equality for `<length-percentage>` `Dim` values (within `1e-4` in px and percent).
#[inline]
pub fn dim_approx_eq(a: Dim, b: Dim) -> bool {
    match (dim_to_px_pct(a), dim_to_px_pct(b)) {
        (Some((ax, ap)), Some((bx, bp))) => (ax - bx).abs() <= 1e-4 && (ap - bp).abs() <= 1e-4,
        (None, None) => a == b,
        _ => false,
    }
}

/// Interpolate two CSS `<length-percentage>` `Dim` values per CSS Values 4 §10.1.
/// Negative non-mixed results (and `Dim::Calc` when both terms are non-positive) clamp to `0.0`.
pub fn lerp_dim(from: Dim, to: Dim, eased: f32) -> Dim {
    match (from, to) {
        (Dim::Point(a), Dim::Point(b)) => Dim::Point((a + (b - a) * eased).max(0.0)),
        (Dim::Percent(a), Dim::Percent(b)) => Dim::Percent((a + (b - a) * eased).max(0.0)),
        _ => {
            let (Some((px0, pct0)), Some((px1, pct1))) = (dim_to_px_pct(from), dim_to_px_pct(to))
            else {
                return if eased >= 0.5 { to } else { from };
            };
            let px = px0 + (px1 - px0) * eased;
            let pct = pct0 + (pct1 - pct0) * eased;
            if px <= 0.0 && pct <= 0.0 {
                Dim::Point(0.0)
            } else if pct.abs() <= 1e-6 {
                Dim::Point(px.max(0.0))
            } else if px.abs() <= 1e-6 {
                Dim::Percent(pct.max(0.0))
            } else {
                Dim::Calc(px, pct)
            }
        }
    }
}

/// Advance all active `height` transitions to `now_ms`, mutating `node.computed.height` and
/// marking `DIRTY_LAYOUT` whenever the sampled dimension changes.
pub(crate) unsafe fn tick_height_transitions(
    active_heights: &mut Vec<ActiveDimTransition>,
    now_ms: f64,
    completions: &mut Vec<MotionCompletion>,
) {
    let mut remaining = Vec::with_capacity(active_heights.len());
    for mut tr in active_heights.drain(..) {
        if tr.node.is_null() || (*tr.node).removed {
            continue;
        }
        if tr.start_ms.is_nan() {
            tr.start_ms = now_ms;
        }
        let elapsed = now_ms - (tr.start_ms + tr.delay_ms);
        if elapsed < 0.0 {
            remaining.push(tr);
            continue;
        }
        let raw_t = if tr.duration_ms <= 0.0 {
            1.0
        } else {
            (elapsed / tr.duration_ms).clamp(0.0, 1.0) as f32
        };
        let next = if raw_t >= 1.0 {
            tr.to
        } else {
            lerp_dim(tr.from, tr.to, tr.easing.sample(raw_t))
        };
        let node = &mut *tr.node;
        if node.computed.height != next {
            node.computed.height = next;
            node.dirty |= crate::node::DIRTY_LAYOUT;
        }
        if raw_t >= 1.0 {
            completions.push(MotionCompletion {
                node: tr.node,
                is_animation: false,
                name: tr.prop_name,
                elapsed_ms: tr.duration_ms,
            });
        } else {
            remaining.push(tr);
        }
    }
    *active_heights = remaining;
}

pub(crate) fn interpolate_transform_ops(
    from: &[TransformOp],
    to: &[TransformOp],
    t: f32,
    box_w: f32,
    box_h: f32,
) -> Option<Transform2D> {
    if from.is_empty() && to.is_empty() {
        return None;
    }
    let t64 = t as f64;
    if from.is_empty() {
        let mut ops = Vec::with_capacity(to.len());
        for op in to {
            match *op {
                TransformOp::Translate(lx, ly) => {
                    let tx = lx.resolve(Some(box_w as f64)).unwrap_or(0.0) * t64;
                    let ty = ly.resolve(Some(box_h as f64)).unwrap_or(0.0) * t64;
                    ops.push(TransformOp::Translate(
                        bake_css::Length::Px(tx),
                        bake_css::Length::Px(ty),
                    ));
                }
                TransformOp::Scale(sx, sy) => {
                    ops.push(TransformOp::Scale(
                        1.0 + (sx - 1.0) * t64,
                        1.0 + (sy - 1.0) * t64,
                    ));
                }
                TransformOp::Rotate(deg) => {
                    ops.push(TransformOp::Rotate(deg * t64));
                }
            }
        }
        return Some(transform_from_css_ops(&ops, box_w, box_h));
    }
    if to.is_empty() {
        let mut ops = Vec::with_capacity(from.len());
        for op in from {
            match *op {
                TransformOp::Translate(lx, ly) => {
                    let tx = lx.resolve(Some(box_w as f64)).unwrap_or(0.0) * (1.0 - t64);
                    let ty = ly.resolve(Some(box_h as f64)).unwrap_or(0.0) * (1.0 - t64);
                    ops.push(TransformOp::Translate(
                        bake_css::Length::Px(tx),
                        bake_css::Length::Px(ty),
                    ));
                }
                TransformOp::Scale(sx, sy) => {
                    ops.push(TransformOp::Scale(
                        sx + (1.0 - sx) * t64,
                        sy + (1.0 - sy) * t64,
                    ));
                }
                TransformOp::Rotate(deg) => {
                    ops.push(TransformOp::Rotate(deg * (1.0 - t64)));
                }
            }
        }
        return Some(transform_from_css_ops(&ops, box_w, box_h));
    }
    if from.len() != to.len() {
        return None;
    }
    let mut ops = Vec::with_capacity(from.len());
    for (a, b) in from.iter().zip(to.iter()) {
        match (*a, *b) {
            (TransformOp::Translate(ax, ay), TransformOp::Translate(bx, by)) => {
                let x0 = ax.resolve(Some(box_w as f64)).unwrap_or(0.0);
                let y0 = ay.resolve(Some(box_h as f64)).unwrap_or(0.0);
                let x1 = bx.resolve(Some(box_w as f64)).unwrap_or(0.0);
                let y1 = by.resolve(Some(box_h as f64)).unwrap_or(0.0);
                ops.push(TransformOp::Translate(
                    bake_css::Length::Px(x0 + (x1 - x0) * t64),
                    bake_css::Length::Px(y0 + (y1 - y0) * t64),
                ));
            }
            (TransformOp::Scale(ax, ay), TransformOp::Scale(bx, by)) => {
                ops.push(TransformOp::Scale(
                    ax + (bx - ax) * t64,
                    ay + (by - ay) * t64,
                ));
            }
            (TransformOp::Rotate(ad), TransformOp::Rotate(bd)) => {
                ops.push(TransformOp::Rotate(ad + (bd - ad) * t64));
            }
            _ => return None,
        }
    }
    Some(transform_from_css_ops(&ops, box_w, box_h))
}

pub fn lerp_argb(a: u32, b: u32, t: f32) -> u32 {
    let t = t.clamp(0.0, 1.0);
    // Interpolate premultiplied channels, then return straight ARGB to the hosts.
    let wa = (a >> 24) as f32 * (1.0 - t);
    let wb = (b >> 24) as f32 * t;
    let alpha = wa + wb;
    if alpha == 0.0 {
        return 0;
    }
    let channel = |shift: u32| -> u32 {
        let ca = ((a >> shift) & 0xff) as f32;
        let cb = ((b >> shift) & 0xff) as f32;
        ((ca * wa + cb * wb) / alpha).round() as u32
    };
    ((alpha.round() as u32) << 24) | (channel(16) << 16) | (channel(8) << 8) | channel(0)
}

#[cfg(test)]
mod tests {
    use super::{dim_approx_eq, is_interpolable_dim, lerp_argb, lerp_dim};
    use crate::style::Dim;

    #[test]
    fn fading_a_white_page_button_never_paints_gray_on_white() {
        for step in 0..=10 {
            let t = step as f32 / 10.0;
            for color in [lerp_argb(0, 0xffffffff, t), lerp_argb(0xffffffff, 0, t)] {
                if color >> 24 != 0 {
                    assert_eq!(color & 0xffffff, 0xffffff);
                }
            }
        }
        assert_eq!(lerp_argb(0x40ff0000, 0xc00000ff, 0.5), 0x804000bf);
        assert_eq!(lerp_argb(0, 0, 0.5), 0);
    }

    #[test]
    fn dim_interpolability_and_equality() {
        assert!(!is_interpolable_dim(Dim::Auto));
        assert!(!is_interpolable_dim(Dim::Point(f32::NAN)));
        assert!(!is_interpolable_dim(Dim::Percent(f32::INFINITY)));
        assert!(!is_interpolable_dim(Dim::Calc(10.0, f32::NAN)));
        assert!(is_interpolable_dim(Dim::Point(0.0)));
        assert!(is_interpolable_dim(Dim::Percent(50.0)));
        assert!(is_interpolable_dim(Dim::Calc(12.0, 25.0)));

        assert!(dim_approx_eq(Dim::Point(40.0), Dim::Point(40.00001)));
        assert!(dim_approx_eq(Dim::Point(0.0), Dim::Percent(0.0)));
        assert!(!dim_approx_eq(Dim::Point(40.0), Dim::Percent(40.0)));
        assert!(!dim_approx_eq(Dim::Auto, Dim::Point(0.0)));

        let math_id = bake_css::MathId::intern(bake_css::MathExpr::Min(vec![
            bake_css::MathExpr::Linear { px: 100.0, percent: 0.0 },
            bake_css::MathExpr::Linear { px: 0.0, percent: 50.0 },
        ]));
        assert!(!is_interpolable_dim(Dim::Math(math_id)));
        assert!(dim_approx_eq(Dim::Math(math_id), Dim::Math(math_id)));
        assert!(!dim_approx_eq(Dim::Math(math_id), Dim::Point(0.0)));
        assert_eq!(lerp_dim(Dim::Math(math_id), Dim::Point(100.0), 0.25), Dim::Math(math_id));
        assert_eq!(lerp_dim(Dim::Math(math_id), Dim::Point(100.0), 0.75), Dim::Point(100.0));
    }

    #[test]
    fn lerp_dim_handles_px_percent_mixed_and_negative_overshoot() {
        assert_eq!(lerp_dim(Dim::Point(40.0), Dim::Point(160.0), 0.25), Dim::Point(70.0));
        assert_eq!(lerp_dim(Dim::Percent(25.0), Dim::Percent(75.0), 0.5), Dim::Percent(50.0));
        assert_eq!(lerp_dim(Dim::Point(40.0), Dim::Percent(50.0), 0.5), Dim::Calc(20.0, 25.0));
        assert_eq!(lerp_dim(Dim::Point(40.0), Dim::Percent(50.0), 0.0), Dim::Point(40.0));
        assert_eq!(lerp_dim(Dim::Point(40.0), Dim::Percent(50.0), 1.0), Dim::Percent(50.0));
        assert_eq!(lerp_dim(Dim::Point(0.0), Dim::Percent(100.0), 0.25), Dim::Percent(25.0));
        // Negative easing overshoot clamps to 0
        assert_eq!(lerp_dim(Dim::Point(100.0), Dim::Point(0.0), 1.2), Dim::Point(0.0));
        assert_eq!(lerp_dim(Dim::Percent(50.0), Dim::Percent(0.0), 1.2), Dim::Percent(0.0));
        // Negative Calc overshoot where both px and pct are non-positive clamps to 0
        assert_eq!(lerp_dim(Dim::Calc(20.0, 40.0), Dim::Point(0.0), 1.25), Dim::Point(0.0));
        // Mixed-sign Calc (one term positive) is preserved so Taffy resolves against parent height
        assert_eq!(lerp_dim(Dim::Point(40.0), Dim::Percent(50.0), 1.25), Dim::Calc(-10.0, 62.5));
        // Non-interpolable Dim::Auto fails closed discretely without aliasing 0px
        assert_eq!(lerp_dim(Dim::Auto, Dim::Point(100.0), 0.25), Dim::Auto);
        assert_eq!(lerp_dim(Dim::Auto, Dim::Point(100.0), 0.75), Dim::Point(100.0));
    }
}
