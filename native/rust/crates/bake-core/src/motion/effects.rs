//! Shorter box-shadow lists are padded with transparent shadows of matching inset.
use bake_css::{CssShadow, Rgba};

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

fn transparent(s: CssShadow) -> CssShadow {
    CssShadow {
        x: 0.,
        y: 0.,
        blur: 0.,
        spread: 0.,
        color: Rgba::TRANSPARENT,
        inset: s.inset,
    }
}

fn shadow(a: CssShadow, b: CssShadow, t: f64) -> Option<CssShadow> {
    if a.inset != b.inset {
        return None;
    }
    let alpha = mix(a.color.a, b.color.a, t);
    let channel = |x, y| {
        if alpha <= 0. {
            0.
        } else {
            mix(x * a.color.a, y * b.color.a, t) / alpha
        }
    };
    Some(CssShadow {
        x: mix(a.x, b.x, t),
        y: mix(a.y, b.y, t),
        blur: mix(a.blur, b.blur, t).max(0.),
        spread: mix(a.spread, b.spread, t),
        inset: a.inset,
        color: Rgba {
            r: channel(a.color.r, b.color.r),
            g: channel(a.color.g, b.color.g),
            b: channel(a.color.b, b.color.b),
            a: alpha.clamp(0., 1.),
        },
    })
}

// Reuse the node's uniquely owned effect list throughout a transition.
pub(super) fn update_shadows(
    out: &mut Vec<CssShadow>,
    a: &[CssShadow],
    b: &[CssShadow],
    t: f64,
) -> Option<bool> {
    let len = a.len().max(b.len());
    let mut changed = out.len() != len;
    out.truncate(len);
    for i in 0..len {
        let x = a.get(i).copied().unwrap_or_else(|| transparent(b[i]));
        let y = b.get(i).copied().unwrap_or_else(|| transparent(a[i]));
        let next = shadow(x, y, t)?;
        if let Some(old) = out.get_mut(i) {
            changed |= *old != next;
            *old = next;
        } else {
            out.push(next);
        }
    }
    Some(changed)
}

pub(super) fn shadows(a: &[CssShadow], b: &[CssShadow], t: f64) -> Option<Vec<CssShadow>> {
    let mut out = Vec::new();
    update_shadows(&mut out, a, b, t)?;
    Some(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identities_and_incompatible_lists() {
        let s = CssShadow {
            x: 2.,
            y: 4.,
            blur: 8.,
            spread: 1.,
            color: Rgba::WHITE,
            inset: true,
        };
        let half = shadows(&[], &[s], 0.5).unwrap()[0];
        assert_eq!((half.spread, half.color.r, half.color.a), (0.5, 1., 0.5));
        assert!(shadows(&[s], &[CssShadow { inset: false, ..s }], 0.5).is_none());
    }
}
