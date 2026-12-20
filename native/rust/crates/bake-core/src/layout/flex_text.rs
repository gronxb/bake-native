//! Alignment of an anonymous flex text item.
use crate::style::StyleComputed;

/// Both the host insets and the line baseline use the label's aligned position.
pub(crate) fn flex_text_offset(c: &StyleComputed, free_x: f32, free_y: f32) -> (f32, f32) {
    let row = matches!(c.flex_direction, 0 | 2);
    let rtl = c.inherited.direction == 1;
    let (main_free, cross_free) = if row { (free_x, free_y) } else { (free_y, free_x) };
    let main = match c.justify_content {
        1 => main_free,
        2 | 4 | 5 => main_free / 2.0,
        _ => 0.0,
    };
    let cross = match c.align_items {
        2 => cross_free,
        3 => cross_free / 2.0,
        _ => 0.0,
    };
    // Whether each axis runs from its far side: a reversed direction, and right to left.
    let main_reversed = matches!(c.flex_direction, 2 | 3) != (row && rtl);
    if row {
        (if main_reversed { free_x - main } else { main }, cross)
    } else {
        (
            if rtl { free_x - cross } else { cross },
            if main_reversed { free_y - main } else { main },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::{InheritedStyle, StyleSpecified};
    use crate::tags::Tag;

    fn default_computed() -> StyleComputed {
        StyleComputed::resolve(
            Tag::View,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        )
    }

    #[test]
    fn flex_text_offset_handles_row_column_reverse_and_rtl() {
        let mut s = default_computed();
        s.flex_direction = 0; // row
        s.justify_content = 2; // center
        s.align_items = 3; // center
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (20.0, 10.0));

        // row + flex-end in LTR vs RTL
        s.justify_content = 1;
        s.align_items = 0;
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (40.0, 0.0));
        s.inherited.direction = 1; // RTL flips main axis
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (0.0, 0.0));

        // column-reverse in RTL
        s.flex_direction = 3;
        s.justify_content = 0; // flex-start on reversed column -> bottom (free_y)
        s.align_items = 2; // flex-end on cross axis -> flipped by RTL to 0
        assert_eq!(flex_text_offset(&s, 40.0, 20.0), (0.0, 20.0));
    }
}
