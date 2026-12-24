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

/// The insets of the text in a field: top, right, bottom, left. A field without padding and border gets some.
pub fn field_insets(own: [f32; 4]) -> [f32; 4] {
    if own.iter().any(|&v| v > 0.0) {
        own
    } else {
        [6.0, 8.0, 6.0, 8.0]
    }
}

/// The distance from one line of a field to the next: the `line-height` that the core resolved, where 0 is
/// `normal`.
pub fn field_line_height(line_height: f32, font_size: f32) -> f32 {
    if line_height > 0.0 {
        line_height
    } else {
        field_text_height(font_size)
    }
}

/// The height of the text itself, whatever the line around it takes.
pub fn field_text_height(font_size: f32) -> f32 {
    (font_size * 1.25).ceil().max(1.0)
}

/// The part of the box `line` that its text fills. The space that `line-height` adds or takes is split above and
/// below it.
pub fn text_in_line(line: Rect, text_height: f32) -> Rect {
    Rect {
        y: line.y + (line.h - text_height) * 0.5,
        h: text_height,
        ..line
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_as_high_as_its_line_height_and_normal_follows_the_font() {
        assert_eq!(field_line_height(19.0, 12.0), 19.0);
        assert_eq!(field_line_height(14.0, 16.0), 14.0);
        assert_eq!(field_line_height(0.0, 16.0), 20.0);
    }

    #[test]
    fn text_is_in_the_middle_of_a_higher_and_of_a_lower_line() {
        let line = |h| Rect { x: 3.0, y: 40.0, w: 2.0, h };
        assert_eq!(text_in_line(line(32.0), 20.0), Rect { y: 46.0, ..line(20.0) });
        assert_eq!(text_in_line(line(14.0), 20.0), Rect { y: 37.0, ..line(20.0) });
        assert_eq!(text_in_line(line(20.0), 20.0), line(20.0));
    }
}
