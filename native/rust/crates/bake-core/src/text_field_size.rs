//! The intrinsic (max-content) width of a single-line `<input>` content box, as Blink computes it.
//!
//! Source: Chromium 159.0.8154.6, under `third_party/blink/renderer/`:
//! - `core/layout/layout_box.cc`: `TextFieldIntrinsicInlineSize`
//! - `core/layout/forms/layout_text_control.cc`: `HasValidAvgCharWidth`, `GetAvgCharWidth`,
//!   `kFontFamiliesWithInvalidCharWidth`
//! - `platform/fonts/simple_font_data.cc`: `PlatformInit` (what the average and maximum are per OS)
//!
//! Pure math: the caller measures the font.

/// Families whose average character width Blink does not trust.
const INVALID_AVG_CHAR_WIDTH_FAMILIES: [&str; 34] = [
    "American Typewriter",
    "Arial Hebrew",
    "Chalkboard",
    "Cochin",
    "Corsiva Hebrew",
    "Courier",
    "Euphemia UCAS",
    "Geneva",
    "Gill Sans",
    "Hei",
    "Helvetica",
    "Hoefler Text",
    "InaiMathi",
    "Kai",
    "Lucida Grande",
    "Marker Felt",
    "Monaco",
    "Mshtakan",
    "New Peninim MT",
    "Osaka",
    "Raanana",
    "STHeiti",
    "Symbol",
    "Times",
    "Apple Braille",
    "Apple LiGothic",
    "Apple LiSung",
    "Apple Symbols",
    "AppleGothic",
    "AppleMyungjo",
    "#GungSeo",
    "#HeadLineA",
    "#PCMyungjo",
    "#PilGi",
];

/// The font measurements of one text field, in CSS px (`0.0`: unknown).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct CharWidths {
    /// `SimpleFontData::AvgCharWidth()`. Hosts must report it unrounded: an average already rounded to
    /// device px and converted back to CSS px would bring the extra pixel back.
    pub avg: f32,
    /// `SimpleFontData::MaxCharWidth()`.
    pub max: f32,
    /// Advance of `'0'` without letter-spacing.
    pub zero: f32,
    /// The field's `letter-spacing`. Blink adds it only when it falls back to the width of `'0'`.
    pub letter_spacing: f32,
}

impl CharWidths {
    /// Without an average for a family Blink does not trust (`HasValidAvgCharWidth`). The family is
    /// the first one the style names, whether or not it is installed, and Blink compares it
    /// case-sensitively. An empty name is the host's default font.
    pub fn for_family(self, primary_family: &str) -> Self {
        if INVALID_AVG_CHAR_WIDTH_FAMILIES.contains(&primary_family) { Self { avg: 0.0, ..self } } else { self }
    }
}

/// A field's default width, kept on its node: a commit that changes neither `size` nor the font
/// computes none. A style change drops it; new fonts or another scale make it stale.
#[derive(Clone, Copy, Debug)]
pub(crate) struct DefaultWidth {
    pub width: f32,
    pub dpr: f32,
    /// `CharWidthCache::generation` when it was computed.
    pub fonts: u32,
}

fn positive(v: f32) -> bool {
    v > 0.0 && v.is_finite()
}

/// The rest of `HasValidAvgCharWidth` ([`CharWidths::for_family`] is its family list).
fn has_valid_avg(w: CharWidths) -> bool {
    positive(w.avg) && !(positive(w.zero) && w.avg > w.zero * 1.7)
}

/// `TextFieldIntrinsicInlineSize`: `ceil(char * size + max(0, max - char))` in device px, where
/// `char` is `max(avg, round(avg))`, or the advance of `'0'` (and no `max`) without a valid average.
pub(crate) fn intrinsic_width(size: u32, w: CharWidths, dpr: f32) -> f32 {
    let scale = if positive(dpr) { dpr } else { 1.0 };
    let (char_width, max) = if has_valid_avg(w) {
        let avg = w.avg * scale;
        // `PlatformInit` rounds the maximum in device px. A host hands it over in CSS px, and 56 device
        // px at 3x come back as 56.000004, which `ceil` would make 57.
        (avg.max(avg.round()), if positive(w.max) { (w.max * scale).round() } else { 0.0 })
    } else {
        ((w.zero + w.letter_spacing).max(0.0) * scale, 0.0)
    };
    (char_width * size as f32 + (max - char_width).max(0.0)).ceil() / scale
}

/// The width when no host measures text: the fixed test font's proportions (average 0.6em,
/// ascent 0.8em).
pub(crate) fn fallback_width(size: u32, font_size: f32, dpr: f32) -> f32 {
    let avg = font_size * 0.6;
    let w = CharWidths { avg, max: font_size * 0.8, zero: avg, letter_spacing: 0.0 };
    intrinsic_width(size, w, dpr)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bake Parity Sans: 2048 units per em, 'x' 1020, '0' 1137, glyph box 6086, ascent 2376.
    fn parity(font_size: f32, dpr: f32, windows: bool) -> CharWidths {
        let px = |units: f32| font_size * units / 2048.0;
        let max = if windows { (px(6086.0) * dpr).round() / dpr } else { px(2376.0).round() };
        CharWidths { avg: px(1020.0), max, zero: px(1137.0), letter_spacing: 0.0 }
    }

    fn width(size: u32, w: CharWidths, dpr: f32) -> f32 {
        intrinsic_width(size, w.for_family("Bake Parity Sans"), dpr)
    }

    #[test]
    fn matches_widths_measured_in_chromium_on_windows() {
        // (font-size, width at size=1, width at size=20), measured in Chromium 159.
        for (fs, one, twenty) in [
            (13.0, 39.0, 163.0),
            (13.333333, 40.0, 173.0),
            (14.0, 42.0, 175.0),
            (15.0, 45.0, 187.0),
            (16.0, 48.0, 200.0),
        ] {
            assert_eq!(width(1, parity(fs, 1.0, true), 1.0), one, "size=1 at {fs}px");
            assert_eq!(width(20, parity(fs, 1.0, true), 1.0), twenty, "size=20 at {fs}px");
        }
        // --force-device-scale-factor=2 rounds in device px.
        for (fs, one, twenty) in [(13.0, 38.5, 162.0), (13.333333, 39.5, 166.0), (15.0, 44.5, 187.0)] {
            assert_eq!(width(1, parity(fs, 2.0, true), 2.0), one, "size=1 at {fs}px, 2x");
            assert_eq!(width(20, parity(fs, 2.0, true), 2.0), twenty, "size=20 at {fs}px, 2x");
        }
    }

    #[test]
    fn uses_the_ascent_as_the_maximum_on_apple() {
        // Chromium on macOS: 148px of content, 156px with the UA padding and border.
        assert_eq!(width(20, parity(13.333333, 1.0, false), 1.0), 148.0);
    }

    #[test]
    fn a_maximum_of_whole_device_pixels_adds_no_pixel_of_its_own() {
        // 16px at 3x with `size=1`, the ascent as UIKit hands it over (`BakeTextMeasure.cssPx`):
        // 24 + (56 - 24) = 56 device px, as in Chromium (18.667px).
        let ascent = 56.0 * (1.0 / 3.0_f32);
        assert!(ascent * 3.0 > 56.0, "calibration: this ascent comes back too large");
        assert_eq!(width(1, CharWidths { max: ascent, ..parity(16.0, 3.0, false) }, 3.0), 56.0 / 3.0);

        for scale in [1.0, 1.5, 2.0, 2.625, 2.75, 3.0, 3.5, 4.0_f32] {
            for device in 4..=400 {
                let device = device as f32;
                for max in [device * (1.0 / scale), device / scale] {
                    let w = CharWidths { avg: 1.0 / scale, max, zero: 0.0, letter_spacing: 0.0 };
                    assert_eq!(width(1, w, scale), device / scale, "{device} device px at {scale}x");
                }
            }
        }
    }

    #[test]
    fn falls_back_to_the_zero_glyph_with_letter_spacing() {
        // Arial metrics at 13.333333px, measured in Chromium 159 on Windows.
        let arial = CharWidths { avg: 6.6667, max: 36.0, zero: 7.4154, letter_spacing: 0.0 };
        let spaced = CharWidths { letter_spacing: 5.0, ..arial };
        assert_eq!(intrinsic_width(20, arial.for_family("Arial"), 1.0), 169.0);
        assert_eq!(intrinsic_width(20, spaced.for_family("Arial"), 1.0), 169.0);
        assert_eq!(intrinsic_width(20, arial.for_family("Helvetica"), 1.0), 149.0);
        assert_eq!(intrinsic_width(20, spaced.for_family("Helvetica"), 1.0), 249.0);
        // Blink's list is case-sensitive.
        assert_eq!(intrinsic_width(20, arial.for_family("helvetica"), 1.0), 169.0);
    }

    #[test]
    fn rejects_an_average_wider_than_1_7_zeros() {
        let cjk = CharWidths { avg: 16.0, max: 32.0, zero: 7.0, letter_spacing: 0.0 };
        assert_eq!(width(20, cjk, 1.0), 140.0);
    }

    #[test]
    fn fallback_scales_with_size_and_font_size() {
        assert_eq!(fallback_width(10, 10.0, 1.0), 62.0);
        assert_eq!(fallback_width(20, 10.0, 1.0), 122.0);
        assert_eq!(fallback_width(20, 20.0, 1.0), 244.0);
    }
}
