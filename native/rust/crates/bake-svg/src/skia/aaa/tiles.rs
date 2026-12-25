//! Where a long shape is cut. An edge's coordinate goes through 14.18 fixed point, which ends
//! at 8,192 px. Skia draws a larger bitmap in tiles, each moved to its own origin
//! (`SkDrawTiler`: "8K is 1 too big"), and so does `fill_path`.

/// Skia's `kMaxDim`.
pub(super) const MAX: i32 = 8191;
/// The length of a tile that no curve makes longer.
const STEP: i32 = 4096;

/// Whether every coordinate between `from` and `to` can be an edge's.
pub(super) fn fits(from: i32, to: i32) -> bool {
    from >= -MAX && to <= MAX
}

/// The start of every tile from `from` to `to`, and `to`. A cut changes the steps in which
/// Skia walks a curve, so none is made inside one of `curves` (where each starts and ends),
/// unless the curve is longer than a tile can be.
pub(super) fn cuts(from: i32, to: i32, mut curves: Vec<(i32, i32)>) -> Vec<i32> {
    curves.sort_unstable();
    let mut curves = curves.into_iter().peekable();
    let mut cuts = vec![from];
    let mut at = from;
    while to - at > MAX {
        let mut cut = at + STEP;
        while let Some((_, end)) = curves.next_if(|&(start, _)| start < cut) {
            cut = cut.max(end);
        }
        at = cut.min(at + MAX);
        cuts.push(at);
    }
    cuts.push(to);
    cuts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tile_fits_and_together_they_are_the_whole() {
        for (from, to) in [(0, 1), (0, 8191), (0, 8192), (-3, 32_768), (40_000, 40_020), (-50_000, 50_000)] {
            for curves in [vec![], vec![(from, to)], vec![(from + 4000, from + 4200), (from + 100, from + 4100), (from + 4190, from + 12_000)]] {
                let cuts = cuts(from, to, curves);
                assert_eq!((cuts[0], cuts[cuts.len() - 1]), (from, to));
                assert!(cuts.windows(2).all(|w| w[0] < w[1] && w[1] - w[0] <= MAX), "{cuts:?}");
            }
        }
    }

    #[test]
    fn a_cut_moves_behind_a_curve() {
        assert_eq!(cuts(0, 10_000, vec![]), [0, 4096, 10_000]);
        assert_eq!(cuts(0, 10_000, vec![(4096, 5000), (3000, 4096)]), [0, 4096, 10_000]);
        // The second curve starts inside the first.
        assert_eq!(cuts(0, 10_000, vec![(4490, 4600), (4000, 4500)]), [0, 4600, 10_000]);
        assert_eq!(cuts(0, 20_000, vec![(0, 20_000)]), [0, 8191, 12_287, 20_000]);
    }
}
