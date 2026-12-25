//! Whether the core made the box of a text for unbroken lines, for a host that breaks lines itself. Such a host draws
//! the letters it shapes, and with `letter-spacing` or in several styles they can be a little wider than the core
//! measured them. Then the host would break a line that the core has no room for.
//!
//! It is one bit. When it is not set, the host decides by the width of the text: the core broke a line, or it has one
//! style and no spacing, so the host itself measured the letters that it draws and finds the same lines again.
use super::*;

/// Two widths of one box: computed in two ways, they differ by less than this. Boxes are on 1/64 device pixel.
const SAME_WIDTH: f32 = 0.002;

/// Whether only the text's own line breaks end the lines of `node` in a content box of `width`. It only reads what the
/// layout and the balancing have measured, so it costs no call.
pub(super) fn is_unbroken(node: &Node, width: f32) -> bool {
    width > f32::INFINITY
        && if node.balanced_text.is_some() {
            // The host gets these lines as the text's own.
            node.balanced_from <= width
        } else if let Some(paragraph) = &node.paragraph {
            paragraph.is_unbroken(width + SAME_WIDTH)
        } else {
            node.unbroken_from.get() <= width + SAME_WIDTH
        }
}

/// Whether the core broke a line. `ends` are the ends of the lines in the UTF-16 `text`. A line that ends with the
/// text's own line break is whole. `cut`: a clamp took the lines after them.
pub(super) fn soft_line_end(text: &[u16], ends: impl ExactSizeIterator<Item = usize>, cut: bool) -> bool {
    const NEWLINE: u16 = 0x0A;
    let ends_inside = if cut { ends.len() } else { ends.len().saturating_sub(1) };
    ends.take(ends_inside).any(|end| end == 0 || text.get(end - 1) != Some(&NEWLINE))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_line_that_ends_before_the_break_of_the_text_is_broken() {
        let text: Vec<u16> = "ab\ncd ef".encode_utf16().collect();
        for (ends, cut, broken) in [
            (vec![3, 8], false, false),
            (vec![3, 6, 8], false, true),
            (vec![2, 3, 8], false, true),
            (vec![3], true, false),
            (vec![3, 6], true, true),
            (vec![], false, false),
        ] {
            assert_eq!(soft_line_end(&text, ends.iter().copied(), cut), broken, "{ends:?}, cut {cut}");
        }
    }
}
