//! The size of a text with `letter-spacing`, from a host that measures the letters without it.
use super::text_breaks::split_hard_breaks;

/// The spacing that counts: a tiny one is none.
pub(super) fn counted(spacing: f32) -> f32 {
    if spacing.abs() <= 0.001 { 0.0 } else { spacing }
}

/// The width that `spacing` adds to the line with the most letters.
fn added(text: &str, spacing: f32) -> f32 {
    let spacing = counted(spacing);
    if spacing == 0.0 {
        return 0.0;
    }
    let letters = split_hard_breaks(text).map(|line| line.chars().count()).max().unwrap_or(0);
    letters as f32 * spacing
}

/// `host` measures the text without spacing in a box of the width it is given. Without spacing it is asked for `room`
/// and its answer is the size.
///
/// With spacing it is asked for the whole lines first. When they do not fit, the text breaks where it would without
/// spacing in a box that is narrower by the share that the spacing has of a line, so the host is asked once more. That
/// is exact for letters of one width. For others a line can end a word earlier or later than in the browser.
pub(super) fn spaced_size(
    text: &str,
    spacing: f32,
    max_lines: u8,
    room: f32,
    scale: f32,
    mut host: impl FnMut(f32) -> Option<(f32, f32)>,
) -> Option<(f32, f32)> {
    let added = added(text, spacing);
    if added == 0.0 {
        return host(room);
    }
    let (plain, height) = host(f32::INFINITY)?;
    if plain <= 0.0 {
        return Some((plain, height));
    }
    let spaced = (plain + added).max(0.0);
    // A width of 0 is a width like any other.
    if !room.is_finite() {
        return Some((spaced, height));
    }
    if bake_text::line_fits(spaced.into(), room.into(), scale.into()) {
        return Some((spaced.min(room), height));
    }
    // A text that breaks fills its box, and one that is cut to one line is one line high.
    if max_lines == 1 {
        return Some((room, height));
    }
    // A host can keep a line that is one unit wider than its box, but this one breaks.
    let breaks = plain - 2.0 * bake_text::layout_unit(scale.into()) as f32;
    let (_, height) = host((room * plain / spaced).min(breaks).max(0.0))?;
    Some((room, height))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Letters of 10 px that break anywhere, and lines of 20 px. Returns the size and the rooms that were asked for.
    fn size(text: &str, spacing: f32, max_lines: u8, room: f32) -> ((f32, f32), Vec<f32>) {
        let mut asked = vec![];
        let size = spaced_size(text, spacing, max_lines, room, 1.0, |room| {
            asked.push(room);
            let widths = || text.split('\n').map(|line| line.chars().count() as f32 * 10.0);
            let lines = widths().map(|w| (w / room).ceil().max(1.0)).sum::<f32>();
            let lines = if max_lines > 0 { lines.min(f32::from(max_lines)) } else { lines };
            Some((widths().fold(0.0, f32::max).min(room), lines * 20.0))
        });
        (size.unwrap(), asked)
    }

    #[test]
    fn a_text_without_spacing_is_what_the_host_says() {
        assert_eq!(size("abcdefgh", 0.0, 0, 50.0), ((50.0, 40.0), vec![50.0]));
        assert_eq!(size("abcdefgh", 0.0, 0, f32::INFINITY), ((80.0, 20.0), vec![f32::INFINITY]));
        assert_eq!(size("", 2.0, 0, 50.0), ((0.0, 20.0), vec![50.0]));
    }

    #[test]
    fn a_text_that_fits_with_its_spacing_is_measured_once() {
        for (spacing, room, width) in [(2.0, 96.0, 96.0), (2.0, f32::INFINITY, 96.0), (-2.0, 64.0, 64.0), (-20.0, 50.0, 0.0)] {
            assert_eq!(size("abcdefgh", spacing, 0, room), ((width, 20.0), vec![f32::INFINITY]), "{spacing} px in {room} px");
        }
    }

    /// 40 letters of 12 px in 120 px are 4 lines, as 40 of 10 px in 100 px; with 8 px each they are 3 lines.
    #[test]
    fn a_text_that_does_not_fit_breaks_by_its_spaced_letters() {
        let text = "a".repeat(40);
        assert_eq!(size(&text, 2.0, 0, 120.0), ((120.0, 80.0), vec![f32::INFINITY, 100.0]));
        assert_eq!(size(&text, -2.0, 0, 120.0), ((120.0, 60.0), vec![f32::INFINITY, 150.0]));
    }

    /// Android keeps a line that is one step of 1/64 device px wider than its box. The share of the spacing makes two steps too
    /// many into one, so the host would put the text on the line that has no room for it.
    #[test]
    fn a_text_that_does_not_fit_breaks_in_a_host_that_keeps_one_step() {
        for scale in [1.0, 2.0, 2.625, 3.0] {
            let step = 1.0 / 64.0 / scale;
            let host = |room: f32| Some((80.0_f32.min(room), if 80.0 <= room + step * 1.01 { 20.0 } else { 40.0 }));
            for (steps, height) in [(0.0, 20.0), (1.0, 20.0), (2.0, 40.0), (3.0, 40.0)] {
                let room = 160.0 - steps * step;
                let size = spaced_size("abcdefgh", 10.0, 0, room, scale, host);
                assert_eq!(size, Some((room, height)), "{steps} steps at scale {scale}");
            }
        }
    }

    /// `word-break: break-all` in a box without width: the host puts each letter on a line of its own.
    #[test]
    fn a_box_without_width_is_no_box_without_a_limit() {
        for (max_lines, height, rooms) in [(0, 80.0, vec![f32::INFINITY, 0.0]), (1, 20.0, vec![f32::INFINITY])] {
            let mut asked = vec![];
            let size = spaced_size("abcd", 2.0, max_lines, 0.0, 1.0, |room| {
                asked.push(room);
                Some(if room.is_finite() { (room, 80.0) } else { (40.0, 20.0) })
            });
            assert_eq!((size, asked), (Some((0.0, height)), rooms), "at most {max_lines} lines");
        }
    }

    #[test]
    fn a_text_cut_to_one_line_is_measured_once() {
        assert_eq!(size(&"a".repeat(40), 2.0, 1, 120.0), ((120.0, 20.0), vec![f32::INFINITY]));
    }

    #[test]
    fn each_line_has_the_spacing_of_its_own_letters() {
        assert_eq!(size("abcd\nabcd", 2.0, 0, 50.0), ((48.0, 40.0), vec![f32::INFINITY]));
        assert_eq!(size("abcd\nabcd", 2.0, 0, 24.0), ((24.0, 80.0), vec![f32::INFINITY, 20.0]));
    }
}
