//! How the pixels of a source lie in a cached picture. It is a part of the picture's key as the
//! numbers themselves: two pictures of one map must not meet in a hash.

use bake_core::style::Transform2D;

/// Steps in a device pixel for the corners of a turned picture, as in layout.
const TURNED_STEPS: f64 = 64.0;
const CROPPED_STEPS: f64 = 100.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum Placement {
    /// The whole source fills the picture.
    Stretched,
    /// Where the matrix moves half the source's width and half its height, and its translation.
    Turned([i64; 6]),
    /// The box, the drawn source's place and size, the radii, and whether it repeats in x and y.
    Cropped([i64; 10], [bool; 2]),
}

impl Placement {
    /// `matrix` leads from a source of `width` x `height` to device pixels. The rounding is on the
    /// screen, so a large source shown small gets the steps of a small one. `None` when a number is
    /// not finite: there is no such picture.
    pub fn turned(matrix: Transform2D, width: f32, height: f32) -> Option<Self> {
        let [x, y] = [width, height].map(|side| f64::from(side) * 0.5);
        let Transform2D { a, b, c, d, tx, ty } = matrix;
        let [a, b, c, d, tx, ty] = [a, b, c, d, tx, ty].map(f64::from);
        in_steps([a * x, b * x, c * y, d * y, tx, ty], TURNED_STEPS).map(Self::Turned)
    }

    /// `None` when a number is not finite.
    pub fn cropped(
        size: [f32; 2],
        place: [f32; 2],
        drawn: [f32; 2],
        radii_px: [f32; 4],
        repeat: [bool; 2],
    ) -> Option<Self> {
        let ([w, h], [x, y], [dw, dh], [r0, r1, r2, r3]) = (size, place, drawn, radii_px);
        let numbers = [w, h, x, y, dw, dh, r0, r1, r2, r3].map(f64::from);
        in_steps(numbers, CROPPED_STEPS).map(|numbers| Self::Cropped(numbers, repeat))
    }
}

/// A number beyond `i64` becomes the largest or the smallest one.
fn in_steps<const N: usize>(numbers: [f64; N], steps: f64) -> Option<[i64; N]> {
    let finite = numbers.iter().all(|number| number.is_finite());
    finite.then(|| numbers.map(|number| (number * steps).round() as i64))
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn matrix([a, b, c, d, tx, ty]: [f32; 6]) -> Transform2D {
        Transform2D { a, b, c, d, tx, ty }
    }

    /// Numbers from -512 to 512 in steps of 1/64, the same ones in each run.
    struct Numbers(u64);

    impl Numbers {
        fn next(&mut self) -> f32 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            ((self.0 >> 40) % 65_537) as f32 / 64.0 - 512.0
        }

        fn some<const N: usize>(&mut self) -> [f32; N] {
            std::array::from_fn(|_| self.next())
        }
    }

    #[test]
    fn matrices_a_step_apart_differ_and_so_does_each_change_of_sign() {
        let mut numbers = Numbers(1);
        // A source of 2 x 2, so an entry is the way of a corner.
        let key = |entries| Placement::turned(matrix(entries), 2.0, 2.0).unwrap();
        for _ in 0..2_000 {
            let entries: [f32; 6] = numbers.some();
            for at in 0..6 {
                let mut next = entries;
                next[at] += 1.0 / 64.0;
                assert_ne!(key(entries), key(next), "{entries:?} at {at}");
                for other in 0..6 {
                    let mut mirrored = entries;
                    mirrored[at] = -mirrored[at];
                    mirrored[other] = -mirrored[other];
                    let same = mirrored == entries;
                    assert_eq!(key(entries) == key(mirrored), same, "{entries:?} {at} {other}");
                }
            }
        }
    }

    #[test]
    fn the_steps_are_on_the_screen_whatever_the_size_of_the_source() {
        let shown = |side: f32, px: f32| {
            let scale = px / side;
            Placement::turned(matrix([scale, 0.0, 0.0, scale, 0.0, 0.0]), side, side)
        };
        for side in [2.0, 48.0, 4000.0] {
            assert_eq!(shown(side, 48.0), Some(Placement::Turned([1536, 0, 0, 1536, 0, 0])));
            assert_ne!(shown(side, 48.0), shown(side, 48.05), "{side}");
            assert_eq!(shown(side, 48.0), shown(side, 48.001), "{side}");
        }
    }

    #[test]
    fn crops_with_other_numbers_differ_and_none_is_a_turn() {
        let mut numbers = Numbers(2);
        let mut seen = HashMap::new();
        for _ in 0..2_000 {
            let [w, h, x, y, dw, dh, r0, r1, r2, r3] = numbers.some();
            for repeat in [[false, false], [false, true], [true, false], [true, true]] {
                for mirror in [1.0, -1.0] {
                    let place = [x * mirror, y];
                    let crop =
                        Placement::cropped([w, h], place, [dw, dh], [r0, r1, r2, r3], repeat);
                    let crop = crop.unwrap();
                    assert!(matches!(crop, Placement::Cropped(..)));
                    let input = ([w, h, x * mirror, y, dw, dh, r0, r1, r2, r3], repeat);
                    let first = *seen.entry(crop).or_insert(input);
                    assert_eq!(first, input);
                }
            }
        }
    }

    #[test]
    fn a_matrix_that_is_not_finite_has_no_key_and_one_that_is_too_large_has_the_largest() {
        for wrong in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            for at in 0..6 {
                let mut entries = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
                entries[at] = wrong;
                assert_eq!(Placement::turned(matrix(entries), 24.0, 24.0), None);
            }
            assert_eq!(Placement::turned(matrix([1.0; 6]), wrong, 24.0), None);
            let crop = |place| {
                Placement::cropped([1.0; 2], place, [1.0; 2], [0.0; 4], [false; 2])
            };
            assert_eq!(crop([wrong, 0.0]), None);
        }
        let key = |entry| Placement::turned(matrix([entry, 0.0, 0.0, -entry, 0.0, 0.0]), 24.0, 24.0);
        assert_eq!(key(0.0), Some(Placement::Turned([0; 6])), "a scale of 0");
        let largest = Some(Placement::Turned([i64::MAX, 0, 0, i64::MIN, 0, 0]));
        assert_eq!([key(1e30), key(f32::MAX)], [largest; 2]);
        assert_ne!(key(1e12), key(1.1e12), "far beyond any screen, and still two");
    }
}
