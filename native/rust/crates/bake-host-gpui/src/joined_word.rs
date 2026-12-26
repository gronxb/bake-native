//! A piece of text inside a word of a joined script. A letter takes its form from the letters beside it, also when
//! those have another color or are on another line, so such a piece is shaped as a part of the whole word.
use bake_text::inline::InlineParagraph;
use std::ops::Range;

/// The text from `start` to `end` of run `index` with the letters that join it on both sides, and the part of it that
/// is the piece, in UTF-16 units. `runs`: the text of each run and whether it joins the one before. The end can be in
/// the next run: a mark, or the second letter of a ligature, is drawn with the letter before it. `None` when no letter
/// of another piece joins this one: it is then a text of its own.
pub(crate) fn joined_part<'a>(
    runs: impl Fn(usize) -> Option<(&'a str, bool)>, index: usize, start: usize, end: usize,
) -> Option<(String, Range<usize>)> {
    let joins = |i: usize| runs(i).is_some_and(|(_, joins)| joins);
    let mut first = index;
    while first > 0 && joins(first) {
        first -= 1;
    }
    let mut last = index;
    while joins(last + 1) {
        last += 1;
    }
    if first == last || start >= end {
        return None;
    }
    let mut word = String::new();
    let mut before = 0;
    for i in first..=last {
        if i == index {
            before = word.encode_utf16().count();
        }
        word.push_str(runs(i)?.0);
    }
    if before + end > word.encode_utf16().count() {
        return None;
    }
    // Only the letters that join the piece: the rest of the runs can have another direction.
    let own = utf8_part(&word, &(before + start..before + end));
    let joined = |c: &char| InlineParagraph::in_joined_word(*c);
    let left: usize = word[..own.start].chars().rev().take_while(joined).map(char::len_utf8).sum();
    let right: usize = word[own.end..].chars().take_while(joined).map(char::len_utf8).sum();
    // The rest of a ligature and the marks of the last letter are in the piece: what follows it is not drawn.
    if left == 0 && right == 0 && end <= runs(index)?.0.encode_utf16().count() {
        return None;
    }
    let skipped = word[own.start - left..own.start].encode_utf16().count();
    let text = word[own.start - left..own.end + right].to_owned();
    Some((text, skipped..skipped + end - start))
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

    fn part(runs: &[(&'static str, bool)], index: usize, start: usize, end: usize) -> Option<(String, Range<usize>)> {
        joined_part(|i| runs.get(i).copied(), index, start, end)
    }

    #[test]
    fn a_piece_is_a_part_of_the_whole_word() {
        let runs = [("a", false), ("b \u{645}", false), ("\u{62D}\u{645}", true), ("\u{62F} c", true), ("d", false)];
        for (index, start, end, want) in [(1, 2, 3, 0..1), (2, 0, 2, 1..3), (2, 1, 2, 2..3), (3, 0, 1, 3..4)] {
            assert_eq!(part(&runs, index, start, end), Some((WORD.to_owned(), want)));
        }
        assert_eq!(part(&runs, 0, 0, 1), None);
        assert_eq!(part(&runs, 4, 0, 1), None);
        assert_eq!(part(&runs, 1, 0, 1), None, "another word of the same run");
        assert_eq!(part(&runs, 3, 2, 3), None);
    }

    #[test]
    fn a_piece_can_end_in_the_next_run_and_not_behind_the_word() {
        let runs = [("\u{645}", false), ("\u{64F}", true), ("\u{62D}", true)];
        assert_eq!(part(&runs, 0, 0, 2), Some(("\u{645}\u{64F}\u{62D}".to_owned(), 0..2)));
        assert_eq!(part(&runs, 0, 0, 4), None);
        assert_eq!(part(&runs[..2], 0, 0, 2), Some(("\u{645}\u{64F}".to_owned(), 0..2)), "all of the word");
        assert_eq!(part(&runs, 1, 1, 1), None);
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
