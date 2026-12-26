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

#[cfg(test)]
mod tests {
    use super::*;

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
