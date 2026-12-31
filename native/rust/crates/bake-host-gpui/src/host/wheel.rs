//! A wheel burst may include trackpad momentum after the fingers lift.
//! GPUI supplies no momentum-end phase. A quiet period also covers mice
//! that report neither a start nor an end.
pub(super) const QUIET_MS: f64 = 120.;

pub(super) struct Wheel {
    pub id: u64,
    pub due: f64,
    pub dragging: bool,
    pub offset: (f32, f32),
}

pub(super) fn interval(raw: Option<&str>, paging: bool, viewport: f32) -> Option<f32> {
    raw.and_then(|s| s.parse::<f32>().ok())
        .filter(|v| v.is_finite() && *v > 0.)
        .or_else(|| (paging && viewport > 0.).then_some(viewport))
}

pub(super) fn snap(offset: f32, max: f32, step: f32) -> f32 {
    // The last page can be shorter. Compare distances to the actual stops.
    let lower = (offset / step).floor() * step;
    let upper = (lower + step).min(max);
    if offset - lower < upper - offset {
        lower
    } else {
        upper
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paging_is_the_fallback_for_invalid_intervals() {
        assert_eq!(interval(Some("75"), true, 200.), Some(75.));
        for raw in [None, Some("NaN"), Some("inf"), Some("0"), Some("-1")] {
            assert_eq!(interval(raw, true, 200.), Some(200.));
            assert_eq!(interval(raw, false, 200.), None);
        }
    }

    #[test]
    fn partial_last_page_can_be_reached_and_left() {
        assert_eq!(snap(330., 350., 150.), 350.);
        assert_eq!(snap(320., 350., 150.), 300.);
        assert_eq!(snap(75., 350., 150.), 150.);
    }
}
