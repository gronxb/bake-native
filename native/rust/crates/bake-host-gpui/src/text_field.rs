//! What a desktop text field shows: its text, the lines of it, and how far it is scrolled.
//! No GPUI and no document here. The caller brings the size of the field and a way to measure text.

pub mod kept;
pub mod lines;
pub mod pieces;
pub mod shown;
pub mod view;

pub use kept::{KeptPieces, LinePieces, PieceFont, TextPieces};
pub use lines::{FieldLine, FieldLines, FieldStyle, Rect, Scroll, kept_lines};
pub use pieces::{Longest, Piece, longest_piece, pieces, quarter_px};
pub use shown::ShownText;
pub use view::FieldView;

/// The part of the box `line` that its text fills. The space that `line-height` adds or takes is split above and
/// below it as the letters are: a whole number of device px above.
pub fn text_in_line(line: Rect, text_height: f32, scale: f32) -> Rect {
    Rect {
        y: line.y + bake_core::doc::half_leading_above(line.h - text_height, scale),
        h: text_height,
        ..line
    }
}

/// The top of the line of a one-line field, `y` in the window, on the whole device px where Chromium starts it: half
/// a px goes down. The sum is put on Blink's 1/64 px first, because thirds of a CSS px are not exact in `f32`: at
/// scale 1.5 a border of 1 device px and a padding of 7px end at 11.5 device px, which `f32` can hold as a little less.
pub fn line_on_device(y: f32, scale: f32) -> f32 {
    let scale = if scale > 0.0 && scale.is_finite() { f64::from(scale) } else { 1.0 };
    let device = (f64::from(y) * scale * 64.0).round() / 64.0;
    ((device + 0.5).floor() / scale) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_starts_on_the_device_px_where_chromium_starts_it() {
        // Between two device px: 1 / 1.5 + 7 is 11.5 of them, also when `f32` holds the sum as a step less.
        let half = 1.0f32 / 1.5 + 7.0;
        for y in [half, f32::from_bits(half.to_bits() - 1), f32::from_bits(half.to_bits() + 1)] {
            assert_eq!(line_on_device(y, 1.5), 8.0);
        }
        assert_eq!(line_on_device(8.5, 1.0), 9.0);
        assert_eq!(line_on_device(8.4, 1.0), 8.0);
        assert_eq!(line_on_device(-0.5, 1.0), 0.0);
        assert_eq!(line_on_device(8.5, 2.0), 8.5);
    }

    #[test]
    fn text_is_in_the_middle_of_a_higher_and_of_a_lower_line() {
        let line = |h| Rect { x: 3.0, y: 40.0, w: 2.0, h };
        assert_eq!(text_in_line(line(32.0), 20.0, 1.0), Rect { y: 46.0, ..line(20.0) });
        assert_eq!(text_in_line(line(14.0), 20.0, 1.0), Rect { y: 37.0, ..line(20.0) });
        assert_eq!(text_in_line(line(20.0), 20.0, 1.0), line(20.0));
        // Half of 1px is no whole device px at scale 1, and one at scale 2.
        assert_eq!(text_in_line(line(21.0), 20.0, 1.0), Rect { y: 40.0, ..line(20.0) });
        assert_eq!(text_in_line(line(21.0), 20.0, 2.0), Rect { y: 40.5, ..line(20.0) });
    }
}
