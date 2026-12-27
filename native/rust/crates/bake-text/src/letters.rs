//! Which characters belong to the letter before them (UAX #29, extended grapheme clusters).

use crate::letter_marks::LETTER_MARKS;

/// Whether `c` belongs to the letter before it: a combining mark, a dependent vowel sign, a joiner, a variation selector,
/// an emoji modifier or tag, or a vowel or final consonant of a Hangul syllable.
pub(crate) fn extends(c: u32) -> bool {
    match c {
        // Latin, and the letters and syllables of Chinese, Japanese and Korean: no mark is among them.
        0..=0x02FF | 0x3400..=0x9FFF | 0xAC00..=0xD7AF => false,
        // Hangul vowels and finals. After a letter that is not Hangul they are letters by the standard, but such a text
        // has no meaning.
        0x1160..=0x11FF | 0xD7B0..=0xD7FF => true,
        _ => {
            let at = LETTER_MARKS.partition_point(|&(_, last)| last < c);
            LETTER_MARKS.get(at).is_some_and(|&(first, _)| first <= c)
        }
    }
}
