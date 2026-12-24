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

/// The distance from one line of a field to the next.
pub fn field_line_height(font_size: f32) -> f32 {
    (font_size * 1.25).ceil().max(1.0)
}
