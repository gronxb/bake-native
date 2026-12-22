//! CSS shadow and filter lists. Shorter lists are padded with the other
//! function's identity. Incompatible pairs do not generate a transition.
use bake_css::{CssFilterOp as Filter, CssShadow, Rgba};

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

fn neutral(f: Filter) -> Filter {
    use Filter::*;
    match f {
        Blur(_) => Blur(0.),
        Brightness(_) => Brightness(1.),
        Contrast(_) => Contrast(1.),
        Grayscale(_) => Grayscale(0.),
        Opacity(_) => Opacity(1.),
        Saturate(_) => Saturate(1.),
        DropShadow(s) => DropShadow(transparent(s)),
        Unsupported => Unsupported,
    }
}

fn filter(a: Filter, b: Filter, t: f64) -> Option<Filter> {
    use Filter::*;
    let positive = |x, y| mix(x, y, t).max(0.);
    Some(match (a, b) {
        (Blur(x), Blur(y)) => Blur(positive(x, y)),
        (Brightness(x), Brightness(y)) => Brightness(positive(x, y)),
        (Contrast(x), Contrast(y)) => Contrast(positive(x, y)),
        (Grayscale(x), Grayscale(y)) => Grayscale(positive(x, y).min(1.)),
        (Opacity(x), Opacity(y)) => Opacity(positive(x, y).min(1.)),
        (Saturate(x), Saturate(y)) => Saturate(positive(x, y)),
        (DropShadow(x), DropShadow(y)) => DropShadow(shadow(x, y, t)?),
        _ => return None,
    })
}

// Reuse the node's uniquely owned effect list throughout a transition.
fn update<T: Copy + PartialEq>(
    out: &mut Vec<T>,
    a: &[T],
    b: &[T],
    t: f64,
    identity: fn(T) -> T,
    sample: fn(T, T, f64) -> Option<T>,
) -> Option<bool> {
    let len = a.len().max(b.len());
    let mut changed = out.len() != len;
    out.truncate(len);
    for i in 0..len {
        let x = a.get(i).copied().unwrap_or_else(|| identity(b[i]));
        let y = b.get(i).copied().unwrap_or_else(|| identity(a[i]));
        let next = sample(x, y, t)?;
        if let Some(old) = out.get_mut(i) {
            changed |= *old != next;
            *old = next;
        } else {
            out.push(next);
        }
    }
    Some(changed)
}

pub(super) fn update_shadows(
    out: &mut Vec<CssShadow>,
    a: &[CssShadow],
    b: &[CssShadow],
    t: f64,
) -> Option<bool> {
    update(out, a, b, t, transparent, shadow)
}
pub(super) fn update_filters(out: &mut Vec<Filter>, a: &[Filter], b: &[Filter], t: f64) -> Option<bool> {
    update(out, a, b, t, neutral, filter)
}
pub(super) fn shadows(a: &[CssShadow], b: &[CssShadow], t: f64) -> Option<Vec<CssShadow>> {
    let mut out = Vec::new();
    update_shadows(&mut out, a, b, t)?;
    Some(out)
}
pub(super) fn filters(a: &[Filter], b: &[Filter], t: f64) -> Option<Vec<Filter>> {
    let mut out = Vec::new();
    update_filters(&mut out, a, b, t)?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use Filter::*;
    #[test]
    fn identities_and_incompatible_lists() {
        assert_eq!(
            filters(&[], &[Blur(8.), Brightness(2.), Opacity(0.)], 0.5),
            Some(vec![Blur(4.), Brightness(1.5), Opacity(0.5)])
        );
        assert!(filters(&[Blur(3.)], &[Contrast(1.)], 0.5).is_none());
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
