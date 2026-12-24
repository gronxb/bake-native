//! Which font of a list draws which part of a text, without any font API.

use std::ops::Range;

/// A mark, joiner or modifier is drawn with the character before it: a break there would split a cluster.
fn joins_previous(ch: char) -> bool {
    ch.is_control()
        || matches!(u32::from(ch),
            0x00AD
            | 0x0300..=0x036F
            | 0x1AB0..=0x1AFF
            | 0x1DC0..=0x1DFF
            | 0x200B..=0x200F
            | 0x202A..=0x202E
            | 0x2060..=0x2064
            | 0x20D0..=0x20FF
            | 0x3099..=0x309A
            | 0xFE00..=0xFE0F
            | 0xFE20..=0xFE2F
            | 0xFEFF
            | 0x1F3FB..=0x1F3FF
            | 0xE0020..=0xE007F
            | 0xE0100..=0xE01EF)
}

const EMOJI_STYLE: char = '\u{FE0F}';
const JOINER: char = '\u{200D}';

/// Splits `text` into runs of one font each. `covers(i, ch)`: font `i` may draw `ch` (it loaded, and its
/// `unicode-range` has it). `has_glyph(i, ch)`: it has a glyph for it.
///
/// A character takes the first font with a glyph for it. One that no font has goes to the first font that
/// may draw it, and the system's fallback for that font finds a glyph.
pub(super) fn segment(
    text: &str,
    fonts: usize,
    covers: impl Fn(usize, char) -> bool,
    mut has_glyph: impl FnMut(usize, char) -> bool,
    mut run: impl FnMut(Range<usize>, usize),
) {
    let mut start = 0;
    let mut current: Option<usize> = None;
    let mut previous = '\0';
    let mut chars = text.char_indices().peekable();
    while let Some((at, ch)) = chars.next() {
        let before = std::mem::replace(&mut previous, ch);
        if current.is_some() && (joins_previous(ch) || before == JOINER) {
            continue;
        }
        // Emoji style asks for the system's emoji font, which no list names.
        let emoji = chars.peek().is_some_and(|&(_, next)| next == EMOJI_STYLE);
        let own = if emoji { None } else { (0..fonts).find(|&i| covers(i, ch) && has_glyph(i, ch)) };
        let Some(font) = own.or_else(|| (0..fonts).find(|&i| covers(i, ch))) else {
            continue;
        };
        match current {
            Some(same) if same == font => {}
            Some(other) => {
                run(start..at, other);
                start = at;
                current = Some(font);
            }
            None => current = Some(font),
        }
    }
    if let Some(font) = current {
        run(start..text.len(), font);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Font 0 has Latin letters and digits, font 1 also arrows, font 2 also `✂`. None has Hangul or emoji.
    fn runs(text: &str) -> Vec<(&str, usize)> {
        let has = |font: usize, ch: char| match ch {
            '→' => font >= 1,
            '✂' => font == 2,
            _ => ch.is_ascii(),
        };
        let mut out = Vec::new();
        segment(text, 3, |_, _| true, has, |range, font| out.push((&text[range], font)));
        out
    }

    #[test]
    fn a_character_the_first_font_lacks_goes_to_the_next_name() {
        assert_eq!(runs("abc"), [("abc", 0)]);
        assert_eq!(runs("a → b ✂"), [("a ", 0), ("→", 1), (" b ", 0), ("✂", 2)]);
    }

    #[test]
    fn what_no_font_has_stays_with_the_first_one_for_the_systems_fallback() {
        assert_eq!(runs("ab 한글 cd"), [("ab 한글 cd", 0)]);
        assert_eq!(runs("한글"), [("한글", 0)]);
    }

    #[test]
    fn a_cluster_is_never_split() {
        assert_eq!(runs("a→\u{301}b"), [("a", 0), ("→\u{301}", 1), ("b", 0)]);
        assert_eq!(runs("✂\u{FE0F}"), [("✂\u{FE0F}", 0)]);
        assert_eq!(runs("→\u{200D}a"), [("→\u{200D}a", 1)]);
        assert_eq!(runs("→\tb"), [("→\t", 1), ("b", 0)]);
    }

    #[test]
    fn a_font_draws_only_what_it_may() {
        let text = "a1b";
        let mut out = Vec::new();
        let covers = |font: usize, ch: char| font == 1 || ch.is_ascii_digit();
        segment(text, 2, covers, |_, _| true, |range, font| out.push((&text[range], font)));
        assert_eq!(out, [("a", 1), ("1", 0), ("b", 1)]);
    }

    #[test]
    fn an_empty_text_has_no_run() {
        assert_eq!(runs(""), []);
    }
}
