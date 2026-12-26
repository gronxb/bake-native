//! A piece of text inside a word of a joined script. A letter takes its form from the letters beside it, also when
//! those have another color or are on another line, so such a piece is shaped as a part of the whole word.
use bake_text::inline::InlineParagraph;
use std::ops::Range;

/// The text from `start` to `end` of run `index` with the units before and after it that the core says shape its letters,
/// and the part of it that is the piece, all in UTF-16 units. Both can reach into the runs beside it. `None` when the
/// runs do not have them.
pub(crate) fn piece_in_word<'a>(
    runs: impl Fn(usize) -> Option<&'a str>, index: usize, start: usize, end: usize, [before, after]: [usize; 2],
) -> Option<(String, Range<usize>)> {
    let length = |text: &str| text.encode_utf16().count();
    let (mut run, mut from) = (index, start);
    while from < before {
        run = run.checked_sub(1)?;
        from += length(runs(run)?);
    }
    from -= before;
    let part = before..before + end.checked_sub(start)?;
    let mut text = String::new();
    let mut missing = part.end + after;
    while missing > 0 {
        let next = runs(run)?;
        let rest = &next[utf8_part(next, &(from..from)).start..];
        let taken = &rest[..utf8_part(rest, &(missing..missing)).start];
        text.push_str(taken);
        missing -= length(taken);
        (run, from) = (run + 1, 0);
    }
    Some((text, part))
}

/// The byte range of a UTF-16 range of `text`.
pub(crate) fn utf8_part(text: &str, part: &Range<usize>) -> Range<usize> {
    let at = |unit: usize| {
        let mut units = 0;
        let after = |(_, c): &(usize, char)| {
            let here = units >= unit;
            units += c.len_utf16();
            here
        };
        text.char_indices().find(after).map_or(text.len(), |(byte, _)| byte)
    };
    at(part.start)..at(part.end)
}

/// Where the line of the whole word starts, from the left edge of the piece, which the core placed and made `width`
/// wide. The text before the piece is measured as the core measures it: with a joiner behind it, so that its last
/// letter has the form it has inside the word. `advance`: the width of a line without `spacing`.
///
/// The spacing stands behind each letter, and not behind a mark, as in the core.
pub(crate) fn word_offset(
    word: &str, part: &Range<usize>, width: f32, spacing: f32, rtl: bool, mut advance: impl FnMut(&str) -> f32,
) -> f32 {
    let spaces = |text: &str| text.chars().filter(|&c| !InlineParagraph::is_mark_or_joiner(c)).count() as f32 * spacing;
    let (before, after) = word.split_at(utf8_part(word, part).start);
    let before = match before {
        "" => 0.,
        _ if InlineParagraph::joins_between(before, after) => advance(&format!("{before}\u{200D}")) + spaces(before),
        _ => advance(before) + spaces(before),
    };
    if rtl { width + before - advance(word) - spaces(word) } else { -before }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORD: &str = "\u{645}\u{62D}\u{645}\u{62F}";

    const RUNS: &[&str] = &["a", "abc 12 \u{645}", "", "\u{62D}\u{645}", "\u{62F} c"];

    fn piece(index: usize, start: usize, end: usize, around: [usize; 2]) -> Option<(String, Range<usize>)> {
        piece_in_word(|i| RUNS.get(i).copied(), index, start, end, around)
    }

    #[test]
    fn a_piece_has_exactly_the_units_around_it_that_the_core_names() {
        for (index, start, end, around, want) in
            [(1, 7, 8, [0, 3], 0..1), (3, 0, 2, [1, 1], 1..3), (3, 1, 2, [2, 1], 2..3), (4, 0, 1, [3, 0], 3..4)]
        {
            assert_eq!(piece(index, start, end, around), Some((WORD.to_owned(), want)));
        }
    }

    #[test]
    fn a_piece_can_end_in_the_next_run_and_not_behind_the_last() {
        assert_eq!(piece(1, 7, 9, [0, 1]), Some(("\u{645}\u{62D}\u{645}".to_owned(), 0..2)));
        assert_eq!(piece(4, 0, 3, [0, 1]), None);
        assert_eq!(piece(0, 0, 1, [1, 0]), None);
    }

    #[test]
    fn bytes_and_units_are_told_apart() {
        assert_eq!(utf8_part(WORD, &(1..3)), 2..6);
        assert_eq!(utf8_part("a😀b", &(1..3)), 1..5);
        assert_eq!(utf8_part("a😀b", &(3..4)), 5..6);
    }

    /// 12px for a letter that joins the next one and 8px for the last: the word is 44px wide.
    #[test]
    fn the_word_stands_so_that_the_piece_is_in_its_place() {
        let advance = |text: &str| {
            let letters = text.chars().filter(|&c| c != '\u{200D}').count() as f32;
            letters * 12. - if text.ends_with('\u{200D}') { 0. } else { 4. }
        };
        let offset = |part, width, spacing, rtl| word_offset(WORD, &part, width, spacing, rtl, advance);
        // From the left: 8, 12, 12, 12.
        assert_eq!(offset(0..1, 12., 0., true), -32.);
        assert_eq!(offset(1..3, 24., 0., true), -8.);
        assert_eq!(offset(3..4, 8., 0., true), 0.);
        assert_eq!(offset(1..3, 28., 2., true), -10.);
        assert_eq!(offset(1..3, 24., 0., false), -12.);
    }
}
