//! The width of the start of a word, from the advances that the host told in one call. Chromium cuts a line in the same
//! way (`ShapeResult::OffsetToFit`): the text is shaped once, as a whole, and the cut is between two groups of glyphs.

use std::cmp::Ordering;

/// How far a sum may be over a layout unit and still be that unit: the advances are `f32`.
const NOISE: f64 = 0.01;

pub(super) struct KnownWidths {
    /// The advance of each UTF-16 unit, without letter spacing. 0 for a unit that a glyph before it covers.
    advances: Vec<f32>,
    spacing: f32,
    /// Layout units in 1px.
    units: f64,
}

impl KnownWidths {
    pub fn new(advances: Vec<f32>, spacing: f32, dpr: f32) -> Self {
        Self { advances, spacing, units: 64. * f64::from(dpr) }
    }

    /// The width of the first characters of the word, up to the next layout unit. A start that ends inside a ligature is as
    /// wide as all of it, so either all of it fits or nothing of it.
    pub fn of(&self, start: &str) -> f32 {
        let known = self.advances.iter().take(start.encode_utf16().count()).filter(|&&advance| advance != 0.);
        let width: f64 = known.map(|&advance| f64::from(advance) + f64::from(self.spacing)).sum();
        ((width * self.units - NOISE).ceil() / self.units).max(0.) as f32
    }
}

/// What a cut depends on, for one text in one font.
#[derive(Clone, Copy, PartialEq)]
pub(super) struct CutBox {
    pub width: f32,
    pub ellipsis: f32,
    pub dpr: f32,
}

impl CutBox {
    /// Widths and rooms are whole layout units, so half a unit is only for the noise of `f32`.
    pub fn slack(self) -> f32 {
        0.5 / (64. * self.dpr)
    }
}

/// Where a word was cut: 24 bytes instead of an advance for each unit.
#[derive(Clone, Copy)]
pub(super) struct WordCut {
    pub in_box: CutBox,
    /// The bytes that stay, and their width.
    pub end: usize,
    pub width: f32,
}

pub(super) enum WordWidths {
    All(KnownWidths),
    Cut(WordCut),
}

impl WordWidths {
    /// The width of `start`. A known cut says of any other start only whether it fits.
    pub fn of(&self, start: &str) -> f32 {
        match self {
            Self::All(widths) => widths.of(start),
            Self::Cut(cut) => match start.len().cmp(&cut.end) {
                Ordering::Less => 0.,
                Ordering::Equal => cut.width,
                Ordering::Greater => f32::INFINITY,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{CutBox, KnownWidths, WordCut, WordWidths};

    #[test]
    fn a_start_is_as_wide_as_its_glyphs() {
        // "a", "ffi" as one glyph, an emoji of two units, "b".
        let widths = |spacing, dpr| KnownWidths::new(vec![5., 12.1, 0., 0., 20., 0., 6.], spacing, dpr);
        let starts = ["", "a", "af", "aff", "affi", "affi😀", "affi😀b"];
        let of = |spacing, dpr| starts.map(|start| widths(spacing, dpr).of(start));
        let up = |width: f32, units: f32| (width * units).ceil() / units;
        assert_eq!(of(0., 1.), [0., 5., up(17.1, 64.), up(17.1, 64.), up(17.1, 64.), up(37.1, 64.), up(43.1, 64.)]);
        assert_eq!(of(0., 3.)[2], up(17.1, 192.));
        // The spacing counts once for each glyph.
        assert_eq!(of(2., 1.), [0., 7., up(21.1, 64.), up(21.1, 64.), up(21.1, 64.), up(43.1, 64.), up(51.1, 64.)]);
        assert_eq!(of(-9., 1.)[1], 0.);
    }

    #[test]
    fn a_whole_unit_is_not_rounded_up_by_noise() {
        // The next `f32` after 7.734375. 88 of them are a little more than a whole number of units.
        let letters = KnownWidths::new(vec![f32::from_bits(7.734_375_f32.to_bits() + 1); 88], 0., 3.);
        assert_eq!(letters.of(&"a".repeat(88)), 680.625);
        assert_eq!(KnownWidths::new(vec![10.000_001], 0., 3.).of("a"), 10.);
    }

    #[test]
    fn a_known_cut_lets_no_other_start_be_the_longest_that_fits() {
        let in_box = CutBox { width: 100., ellipsis: 15., dpr: 3. };
        assert!(in_box.slack() > 0. && in_box.slack() < 1. / 192.);
        let cut = WordWidths::Cut(WordCut { in_box, end: 3, width: 84. });
        assert_eq!(["a", "ab", "abc", "abcd"].map(|start| cut.of(start)), [0., 0., 84., f32::INFINITY]);
    }
}
