//! When a line fits its box. Whoever breaks a line, or asks whether one was broken, asks here.
use crate::layout::LAYOUT_UNIT;

/// Whether a line of `width` stays in a box of `room`: it can be one layout unit wider, as in LayoutNG
/// (`LineBreaker::AvailableWidthToFit` is `AvailableWidth().AddEpsilon()`). Both are in CSS px, and so is the unit here;
/// Chromium's is 1/64 device px (#1112). Android has the same rule for the lines it breaks, `FIT_STEPS`.
pub fn line_fits(width: f64, room: f64) -> bool {
    width <= room + LAYOUT_UNIT
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_can_be_one_unit_wider_than_its_box() {
        let fits = [-1.0, 0.0, 1.0, 1.5, 2.0].map(|units| line_fits(54.0 + units / 64.0, 54.0));
        assert_eq!(fits, [true, true, true, false, false]);
    }
}
