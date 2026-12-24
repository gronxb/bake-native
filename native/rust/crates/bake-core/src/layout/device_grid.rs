//! Taffy lays out in device pixels, as Blink does. Here every length crosses between CSS and device pixels.
//!
//! Blink keeps a length as a `LayoutUnit`, a whole number of 1/64 device pixels. In device pixels each of
//! them is exact in `f32`, so `(content + padding) - padding` is the content again. In CSS pixels at a
//! scale of 3 one unit is 1/192, which `f32` cannot hold.

const UNITS: f64 = 64.0;

/// The device pixels of one CSS pixel.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct DeviceGrid {
    scale: f64,
    /// `1 / scale`: every box goes back to CSS pixels after each layout, and a division costs more.
    inverse: f64,
}

/// The whole number that `units` stands for when an `f32` calculation left it `steps` steps beside one.
fn near(units: f64, steps: f64) -> Option<f64> {
    let whole = units.round();
    ((units - whole).abs() <= units.abs() * f64::from(f32::EPSILON) * steps).then_some(whole)
}

/// Blink's `LayoutUnit(float)` cuts toward zero.
fn cut_units(units: f64) -> f32 {
    (near(units, 1.0).unwrap_or_else(|| units.trunc()) / UNITS) as f32
}

impl DeviceGrid {
    pub(crate) const ONE: Self = Self { scale: 1.0, inverse: 1.0 };

    pub(crate) fn new(scale: f32) -> Self {
        let scale = f64::from(if scale > 0.0 && scale.is_finite() { scale } else { 1.0 });
        Self { scale, inverse: 1.0 / scale }
    }

    /// A CSS length in device pixels, not cut: part of a sum that is cut as a whole.
    pub(crate) fn device(self, css: f32) -> f32 {
        (f64::from(css) * self.scale) as f32
    }

    /// A fixed CSS length as Blink stores it.
    pub(super) fn cut(self, css: f32) -> f32 {
        cut_units(f64::from(css) * self.scale * UNITS)
    }

    /// A length already in device pixels, such as one side of a picture from the other.
    pub(super) fn cut_device(self, device: f32) -> f32 {
        cut_units(f64::from(device) * UNITS)
    }

    /// A measured size. The measurer already puts it on the grid or gives an exact size of its own, so
    /// only the noise of its `f32` calculation goes.
    pub(super) fn measured(self, css: f32) -> f32 {
        let units = f64::from(css) * self.scale * UNITS;
        (near(units, 4.0).unwrap_or(units) / UNITS) as f32
    }

    /// The size that a control has by itself: Blink cuts it. One that the host measured can lie beside the grid.
    pub(super) fn natural(self, css: f32, by_host: bool) -> f32 {
        if by_host { self.measured(css) } else { self.cut(css) }
    }

    /// The natural size of a picture. Blink rounds it, unlike every other length.
    pub(super) fn picture(self, css: f32) -> f32 {
        ((f64::from(css) * self.scale * UNITS).round() / UNITS) as f32
    }

    /// Back to CSS pixels. Equal lengths give equal bits, and [`Self::cut`] gives the device length again.
    pub(super) fn css(self, device: f32) -> f32 {
        self.exact(device.into()) as f32
    }

    /// Back to CSS pixels, for a sum of device pixels or as a part of one more calculation.
    pub(crate) fn exact(self, device: f64) -> f64 {
        device * self.inverse
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCALES: [f32; 6] = [1.0, 1.5, 2.0, 2.625, 3.0, 3.5];

    /// `margin-left` and `width` in Chromium 159.0.8154.6, in 1/64 device px, each scale started with
    /// `--force-device-scale-factor=<scale>`.
    #[test]
    fn a_fixed_length_is_cut_where_chromium_cuts_it() {
        for (css, expected) in [
            (7.2, [460, 691, 921, 1209, 1382, 1612]),
            (2.4, [153, 230, 307, 403, 460, 537]),
            (-2.4, [-153, -230, -307, -403, -460, -537]),
            (0.7, [44, 67, 89, 117, 134, 156]),
            (0.35, [22, 33, 44, 58, 67, 78]),
            // One step of `f32` below a third: a whole unit at 1.5, 2.625 and 3.
            (33.333_333, [2133, 3200, 4266, 5600, 6400, 7466]),
            (33.33, [2133, 3199, 4266, 5599, 6399, 7465]),
            (100.0, [6400, 9600, 12800, 16800, 19200, 22400]),
            (100.3, [6419, 9628, 12838, 16850, 19257, 22467]),
        ] {
            for (scale, expected) in SCALES.into_iter().zip(expected) {
                let device = DeviceGrid::new(scale).cut(css);
                assert_eq!(device * 64.0, expected as f32, "{css}px at {scale}");
            }
        }
    }

    #[test]
    fn the_way_to_css_pixels_and_back_keeps_every_unit() {
        for scale in SCALES.into_iter().chain([1.25, 2.55, 2.75, 2.812_5]) {
            let grid = DeviceGrid::new(scale);
            for unit in (0..400_000).step_by(7) {
                let device = unit as f32 / 64.0;
                let css = grid.css(device);
                assert_eq!((grid.cut(css), grid.measured(css)), (device, device), "{unit} units at {scale}");
                assert_eq!(grid.cut(-css), -device);
            }
        }
    }

    /// The bits of the division, for every length and not only for whole units: a quotient of two `f32` is at
    /// least 2^-49 of itself away from where the rounding to `f32` changes, and the product is at most 2^-52 off.
    #[test]
    fn the_stored_inverse_gives_the_bits_of_a_division() {
        for scale in SCALES.into_iter().chain([1.25, 2.55, 2.75, 2.812_5]) {
            let grid = DeviceGrid::new(scale);
            let check = |device: f32| {
                let divided = (f64::from(device) / f64::from(scale)) as f32;
                assert_eq!(grid.css(device).to_bits(), divided.to_bits(), "{device} at {scale}");
            };
            // Every `f32` from 1024 to 2048. Another power of two has the same digits.
            for bits in 1024_f32.to_bits()..2048_f32.to_bits() {
                check(f32::from_bits(bits));
            }
            // Every whole unit up to 20,000 device px, to both sides.
            for unit in 0..=20_000 * 64 {
                check(unit as f32 / 64.0);
                check(-unit as f32 / 64.0);
            }
            for device in [0.0, 0.1, 1.0 / 3.0, 1e-30, 16_777_215.0, 33_554_432.0, 1e30, f32::MAX, f32::INFINITY] {
                check(device);
                check(-device);
            }
        }
    }

    #[test]
    fn a_whole_css_length_comes_back_without_noise() {
        for scale in SCALES {
            let grid = DeviceGrid::new(scale);
            for css in 0..4000 {
                assert_eq!(grid.css(grid.cut(css as f32)), css as f32, "{css}px at {scale}");
            }
        }
    }

    #[test]
    fn a_measured_size_off_the_grid_is_kept() {
        let size = DeviceGrid::new(1.0).measured(19.2);
        assert_eq!(size, 19.2);
        // Three lines of 13 units at a scale of 3, summed in `f32` CSS pixels.
        let grid = DeviceGrid::new(3.0);
        let line = grid.css(13.0 / 64.0);
        assert_eq!(grid.measured(line + line + line), 39.0 / 64.0);
    }

    #[test]
    fn a_scale_that_is_no_scale_is_one() {
        for scale in [0.0, -1.0, f32::NAN, f32::INFINITY] {
            assert_eq!(DeviceGrid::new(scale), DeviceGrid::ONE);
        }
    }
}
