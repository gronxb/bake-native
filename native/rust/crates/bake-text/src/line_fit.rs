//! The layout unit of a line, and when a line fits its box. Whoever breaks a line, or asks whether one was broken, asks
//! here.

/// A box is on the grid of the units, but its width comes as the difference of two places in CSS px, and the width of the
/// text as one more number, all `f32`. Together they are off the grid by less than this part of a unit up to scale 3, for a
/// box up to 4,000 px wide that starts up to 4,000 px from the left: at most 3.7e-4 px, and 1/8 unit is 6.5e-4 px.
const OFF_GRID: f64 = 1.0 / 8.0;

fn units_per_px(scale: f64) -> f64 {
    if scale > 0.0 { 64.0 * scale } else { 64.0 }
}

/// One layout unit in CSS px: 1/64 of a device px, as in Chromium, whose layout counts in device px.
pub fn layout_unit(scale: f64) -> f64 {
    1.0 / units_per_px(scale)
}

/// Whether a line of `width` stays in a box of `room`: it can be one layout unit wider, as in LayoutNG
/// (`LineBreaker::AvailableWidthToFit` is `AvailableWidth().AddEpsilon()`). Both are in CSS px. Android has the same
/// rule for the lines it breaks, `FIT_STEPS`.
pub fn line_fits(width: f64, room: f64, scale: f64) -> bool {
    width <= room + layout_unit(scale) * (1.0 + OFF_GRID)
}

/// `width` rounded up to the layout unit (`ShapeResult::SnappedWidth`). A width on the grid stays there, also when a host
/// sent it as `f32` in CSS px.
pub fn snapped_width(width: f64, scale: f64) -> f64 {
    let units = width * units_per_px(scale);
    (units - units.abs() * 2.0 * f64::from(f32::EPSILON)).ceil() / units_per_px(scale)
}

/// Whether one unit is 1/64 CSS px. A width on that grid is exact as `f32`, so nothing has to be allowed for.
fn on_css_px(scale: f64) -> bool {
    units_per_px(scale) == 64.0
}

/// `v` rounded up to the layout unit, for the lines that [`crate::TextLayout`] breaks.
pub fn ceil_px(v: f64, scale: f64) -> f64 {
    if on_css_px(scale) { (v * 64.0).ceil() / 64.0 } else { snapped_width(v, scale) }
}

/// How far a line may pass its box: what [`line_fits`] allows.
pub(crate) fn past_the_box(scale: f64) -> f64 {
    if on_css_px(scale) { layout_unit(scale) } else { layout_unit(scale) * (1.0 + OFF_GRID) }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCALES: [f64; 4] = [1.0, 2.0, 2.625, 3.0];

    #[test]
    fn a_line_can_be_one_unit_wider_than_its_box() {
        for scale in SCALES {
            for room in [54.0, 1000.0, 4000.0] {
                let fits = [-1.0, 0.0, 1.0, 1.5, 2.0].map(|units| {
                    let width = room + units / 64.0 / scale;
                    // As a host sends them.
                    line_fits((width as f32).into(), (room as f32).into(), scale)
                });
                assert_eq!(fits, [true, true, true, false, false], "{room} px at scale {scale}");
            }
        }
    }

    /// A layout has the two edges of a box as `f32`, and its width from them.
    #[test]
    fn the_rule_holds_for_a_box_far_from_the_left() {
        let mut seed = 7_u32;
        let mut up_to_4000 = |scale: f64| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (f64::from(seed >> 8) / f64::from(1 << 24) * 4000.0 * 64.0 * scale).floor()
        };
        for scale in SCALES {
            let px = |units: f64| (units / 64.0 / scale) as f32;
            let mut wrong = vec![];
            for _ in 0..10_000 {
                let (left, width) = (up_to_4000(scale), up_to_4000(scale));
                let room = px(left + width) - px(left);
                let fits = [0.0, 1.0, 1.5, 2.0].map(|more| line_fits(px(width + more).into(), room.into(), scale));
                if fits != [true, true, false, false] {
                    wrong.push((left, width, fits));
                }
            }
            assert!(wrong.is_empty(), "{} at scale {scale}: {:?}", wrong.len(), &wrong[..wrong.len().min(4)]);
        }
    }

    #[test]
    fn a_width_is_rounded_up_to_the_unit_of_the_device() {
        for scale in SCALES {
            let units = |units: f64| (snapped_width((units / 64.0 / scale) as f32 as f64, scale) * 64.0 * scale).round();
            for on_grid in [0.0, 1.0, 1001.0, 47_041.0] {
                let seen = [on_grid, on_grid + 0.25, on_grid + 0.75].map(units);
                assert_eq!(seen, [on_grid, on_grid + 1.0, on_grid + 1.0], "at scale {scale}");
            }
        }
    }

    #[test]
    fn a_scale_that_is_not_known_yet_is_one() {
        for scale in [0.0, -1.0, f64::NAN] {
            assert_eq!(layout_unit(scale), 1.0 / 64.0);
        }
    }
}
