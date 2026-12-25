//! The layout unit of a line, and when a line fits its box. Whoever breaks a line, or asks whether one was broken, asks
//! here.

/// A box is on the grid of the units. Its width as `f32` in CSS px, the difference of two places, is off it by less than
/// this part of a unit, for up to 4,000 px at scale 3.
const OFF_GRID: f64 = 1.0 / 16.0;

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
